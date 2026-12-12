// Issue #285: the session a review loop's responses run on. A code review's response starts a new session every time,
// its prompt carrying everything its answer needs (requirement 2); a plan review's, a verdict's and a decision's continue
// the phase's session and, refused there as too long, are made again in a new one given the opening, this cycle's review,
// the log and the reviewed file (requirement 1); the refinement's subjects keep their session, and a refusal halts.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect } from "effect";
import { decisionLoop } from "../src/decision.ts";
import { program } from "../src/program.ts";
import * as prompts from "../src/prompts.ts";
import type * as S from "../src/schema.ts";
import { type DecisionQuestion, Store } from "../src/services.ts";
import { entryOf, finished, issue, refinementFails, respond, scriptedStart, tempRepo, type TestOptions, testLayer, testWiring, type WiringProbe } from "./helpers.ts";

const TOO_LONG = "Prompt is too long";
const noQuestions = { questions_for_user: [] };
const read = (dir: string, name: string): string => fs.readFileSync(path.join(dir, name), "utf8");
const run = async (options: TestOptions) => {
  const { wiring, probe } = testWiring(tempRepo(), options);
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)));
  return { code, probe };
};
const renewed = (probe: Pick<WiringProbe, "planner">, n = 1): readonly string[] => probe.planner.history.get(`renewed-${n}`) ?? [];
const inOrder = (text: string, parts: readonly string[]): void => {
  let at = -1;
  for (const part of parts) {
    const found = text.indexOf(part, at + 1);
    assert.ok(found > at, `not found in order: ${part.slice(0, 100)}`);
    at = found;
  }
};
const sessionsWith = (probe: Pick<WiringProbe, "planner">, prompt: string): readonly (readonly string[])[] => [...probe.planner.history.values()].filter((ps) => ps.includes(prompt));

test("(a) a code review of two cycles: each response runs on a session of its own, holding that one prompt; the run ends 0", async () => {
  const { code, probe } = await run({
    steps: [{ output: noQuestions, plan: "v1" }, { output: respond([["W1-R1-1", "rejected"]]) }, { output: respond([["W1-R2-1", "rejected"]]) }],
    reviews: [{ issues: [] }, { issues: [issue("W1-R1-1")] }, { issues: [issue("W1-R2-1")] }, { issues: [] }],
    execs: [finished],
    config: { maxIdleRounds: 9 },
  });
  assert.equal(code, 0, read(probe.dir, "conversation.md").slice(-2000));
  const responses = probe.planner.prompts.slice(1);
  assert.equal(responses.length, 2);
  const holders = responses.map((p) => sessionsWith(probe, p));
  for (const [i, h] of holders.entries()) assert.deepEqual(h, [[responses[i]]], `response ${i + 1} alone on its session`);
});

test("(b) a plan review's round-2 response refused is made again after the opening, review 2, the log and plan.json; the run ends 0", async () => {
  const { code, probe } = await run({
    steps: [
      { output: noQuestions, plan: "v1" },
      { output: respond([["P1-R1-1", "accepted"]]), plan: "v2" },
      { sessionTooLong: TOO_LONG },
      { output: respond([["P1-R2-1", "accepted"]]), plan: "v3" },
    ],
    reviews: [{ issues: [issue("P1-R1-1", "first point")] }, { issues: [issue("P1-R2-1", "second point")] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  assert.equal(code, 0, read(probe.dir, "conversation.md").slice(-2000));
  const [opening, , refused] = probe.planner.prompts;
  inOrder(renewed(probe)[0] ?? "", [prompts.FRESH_SESSION_SENTENCE, prompts.SESSION_OPENING_HEADING, opening!, prompts.REPLAYED_REVIEW_HEADING, "second point", prompts.REPLAYED_LOG_HEADING, "first point", "plan.json as it now stands", "v2", prompts.REQUEST_NOW_HEADING, refused!]);
  assert.ok(probe.ui.said.some((l) => l.includes("was too long (Prompt is too long)")));
  assert.deepEqual(probe.ui.asked, []);
});

test("(c) a plan review's corrective turn refused is made again after the response and its recorded reply", async () => {
  const { code, probe } = await run({
    steps: [
      { output: noQuestions, plan: "v1" },
      { output: respond([["P1-R1-1", "accepted"]]) },
      { sessionTooLong: TOO_LONG },
      { output: respond([["P1-R1-1", "accepted"]]), plan: "v2" },
    ],
    reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  assert.equal(code, 0, read(probe.dir, "conversation.md").slice(-2000));
  const [, response, corrective] = probe.planner.prompts;
  inOrder(renewed(probe)[0] ?? "", [prompts.FRESH_SESSION_SENTENCE, prompts.EARLIER_REQUEST_HEADING, response!, prompts.EARLIER_REPLY_HEADING, '"P1-R1-1"', prompts.REQUEST_NOW_HEADING, corrective!]);
});

test("(d) an investigation turn refused is made again after the response it follows and that response's reply", async () => {
  const ID = "P1-R1-1";
  const disputing = { ...respond([["P1-R2-1", "accepted"]]), self_corrections: [{ id: ID, new_action: "rejected" as const, explanation: "the correction was wrong", concern: "the step must stay", remedy: "restore it", resolution: null }] };
  const investigated = { ...respond([["P1-R2-1", "accepted"]]), self_corrections: [{ id: ID, new_action: "accepted" as const, explanation: "the correction stands with a flag", concern: "restore the step", remedy: "keep it behind a flag", resolution: { text: "keep the step behind a flag", changes: [] } }] };
  const { code, probe } = await run({
    steps: [{ output: noQuestions, plan: "v1" }, { output: respond([[ID, "accepted"]]), plan: "v2" }, { output: disputing, plan: "v3" }, { sessionTooLong: TOO_LONG }, { output: investigated, plan: "v4 flagged step" }, { output: respond([]) }],
    reviews: [{ issues: [issue(ID)] }, { issues: [issue("P1-R2-1")] }, { issues: [] }, { issues: [] }, { issues: [] }],
    execs: [finished],
    config: { maxIdleRounds: 5 },
  });
  assert.equal(code, 0, read(probe.dir, "conversation.md").slice(-2000));
  const [, , response, investigation] = probe.planner.prompts;
  inOrder(renewed(probe)[0] ?? "", [prompts.FRESH_SESSION_SENTENCE, response!, prompts.EARLIER_REPLY_HEADING, "the correction was wrong", prompts.REQUEST_NOW_HEADING, investigation!]);
});

// A decision's analysis and its review loop (src/decision.ts): the analysis opens the decision's session.
const el = (text = "t") => ({ text, counterarguments: [] });
const entry = (id: string, title = `title ${id}`) => ({ id, title, comparative_condition: el("c"), starting_cause: el(), intermediate_steps: el(), threshold: el(), effect_on_persons: el(), reason_the_effect_matters: el(), extent: { per_person: el(), persons_affected: el(), likelihood: el(), timing: el() } });
const analysis = (title: string): S.DecisionAnalysis => ({
  decision: "Which database?",
  columns: [
    { kind: "argued", option: "SQLite", advantages: [entry("E1", title)], disadvantages: [] },
    { kind: "argued", option: "PostgreSQL", advantages: [], disadvantages: [entry("E2")] },
  ],
  recommendation: { option: "", reason: "" },
}) as S.DecisionAnalysis;
const question: DecisionQuestion = { phase: { kind: "planning", n: 1 }, label: "Planning", question: "Which database?", options: [{ label: "SQLite", description: "a file" }, { label: "PostgreSQL", description: "a server" }] };

test("(e) a decision's response refused in its round 2 is made again after the analysis prompt; the decision completes", async () => {
  const { layer, probe } = testLayer(tempRepo(), {
    steps: [{ output: analysis("first") }, { output: { ...respond([["D1-R1-1", "accepted"]]), analysis: analysis("second") } }, { sessionTooLong: TOO_LONG }, { output: { ...respond([["D1-R2-1", "accepted"]]), analysis: analysis("third") } }],
    reviews: [{ issues: [issue("D1-R1-1")] }, { issues: [issue("D1-R2-1")] }, { issues: [] }],
  });
  const end = await Effect.runPromise(Effect.gen(function* () {
    yield* (yield* Store).init("the task");
    return yield* decisionLoop("FORMAT", "the task", question);
  }).pipe(Effect.provide(layer)));
  assert.equal(end.result, "converged");
  inOrder(renewed(probe)[0] ?? "", [prompts.FRESH_SESSION_SENTENCE, prompts.SESSION_OPENING_HEADING, probe.planner.prompts[0]!, prompts.REQUEST_NOW_HEADING, probe.planner.prompts[2]!]);
});

test("(f) a question-list response refused on the refinement's continued session still halts", async () => {
  const entryQ = entryOf({ id: "Q1", context: "A context.", question: "Which?", reason: "it is open", proposed_answers: [{ label: "A", description: "a" }, { label: "B", description: "b" }], default_answer: "A" });
  const { layer } = testLayer(tempRepo(), { mode: "refinement", steps: [{ output: { questions: [entryQ] } }, { sessionTooLong: TOO_LONG }], reviews: [{ issues: [issue("Q-R1-1")] }] });
  await refinementFails(layer, "ClaudeSessionTooLong");
});

const MISSING = "The requirements do not say whether a deleted note can be restored.";
const notRefined: S.ExecOutcome = { status: "not_refined", summary: "S1 done", question: MISSING, remainingWork: "S2", userInput: null, checks: [], testFirst: [] };

test("(h) an execution's verdict whose first response fails its validation, and whose repair is refused, is made again after that response and its reply", async () => {
  const { code, probe } = await run({
    steps: [{ output: noQuestions, plan: "v1" }, { output: { ...respond([["V1-R1-1", "rejected"]]), missing: "" } }, { sessionTooLong: TOO_LONG }, { output: { ...respond([["V1-R1-1", "rejected"]]), missing: MISSING } }],
    reviews: [{ issues: [] }, { issues: [issue("V1-R1-1", "the requirements settle it")] }, { issues: [] }],
    execs: [notRefined],
  });
  assert.equal(code, 0, read(probe.dir, "conversation.md").slice(-2000));
  const [, response, repair] = probe.planner.prompts;
  const invalid = fs.readdirSync(path.join(probe.dir, "invalid-replies")).map((f) => read(path.join(probe.dir, "invalid-replies"), f));
  inOrder(renewed(probe)[0] ?? "", [prompts.FRESH_SESSION_SENTENCE, response!, prompts.EARLIER_REPLY_HEADING, invalid[0]!, prompts.REQUEST_NOW_HEADING, repair!]);
});
