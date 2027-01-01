// Issue #309: a revision that rewords a recorded kept passage beyond its allowance no longer halts the run: after its
// repair turn it is accepted, and the next review's prompt names the correction and its recorded passage for the reviewer
// to verify; a correction actually lost is raised again as an ordinary issue.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect } from "effect";
import { planTexts, questionListTexts } from "../src/keptCorrections.ts";
import { nearPassage } from "../src/nearPassage.ts";
import { prepareQuestionList } from "../src/gatherRequirements.ts";
import { program } from "../src/program.ts";
import * as prompts from "../src/prompts.ts";
import * as S from "../src/schema.ts";
import { Store } from "../src/services.ts";
import type { SubjectId } from "../src/artifacts.ts";
import { entryOf, finished, issue, presentedQuestions, questionOf, respond, runTask, scriptedStart, tempRepo, testLayer, testWiring } from "./helpers.ts";

const keptOf = async (probe: { loadLog: (s?: SubjectId) => Promise<readonly S.LogEntry[]> }, id: string, subject?: SubjectId) => {
  const entry = (await probe.loadLog(subject)).filter((e) => e.id === id && !e.superseded).at(-1);
  return entry === undefined || entry.source === "user" ? null : entry.kept_passages;
};
const logOf = (dir: string) => (JSON.parse(fs.readFileSync(path.join(dir, "issue-log.json"), "utf8")) as { entries: S.LogEntry[] }).entries;
const keptIn = (dir: string, id: string) => {
  const e = logOf(dir).filter((x) => x.id === id && !x.superseded).at(-1);
  return e === undefined || e.source === "user" ? null : e.kept_passages;
};

// The replay of run 2026-12-21T12-23-17-314Z-implementation-274: round 2 accepts P1-R2-3 with this passage, and round 3's
// response and its repair both carry the reworded sentence, four character edits away where the allowance is two.
const RECORDED = "the emptied run never entering `continues`";
const REWORDED = "The emptied run never enters `continues`.";
const planOf = (s1: string, s2: string): S.Plan => ({ stages: [{ number: 1, title: "Plan", steps: [{ id: "S1", number: 1, label: "Queue", text: s1 }, { id: "S2", number: 2, label: "Log", text: s2 }] }] });
const answer = (id: string, passages: string[], p: S.Plan) => ({ ...respond([[id, "accepted"]]), [S.CORRECTION_PASSAGES_FIELD]: [{ id, passages }], plan: p });
const round3Plan = planOf(`The queue is read once. ${REWORDED}`, "Each try is logged.");
const note274: prompts.UnverifiedCorrections = { fileLabel: "plan.json", heading: "Planning phase 1", round: 3, corrections: [{ id: "P1-R2-3", passages: [RECORDED] }] };

test("(1) the replay of run #274: the reworded passage is accepted, round 4's review is told to verify it, and the run ends 0", async () => {
  assert.equal(nearPassage(RECORDED, planTexts(round3Plan)).kind, "none", "the fixture's rewording is beyond its allowance");
  const { wiring, probe } = testWiring(tempRepo(), {
    steps: [
      { output: { questions_for_user: [], plan: planOf("The queue is read.", "Nothing is logged.") } },
      { output: answer("P1-R1-1", ["read once"], planOf("The queue is read once.", "Nothing is logged.")) },
      { output: answer("P1-R2-3", [RECORDED], planOf(`The queue is read once, ${RECORDED}.`, "Nothing is logged.")) },
      { output: answer("P1-R3-1", ["Each try is logged."], round3Plan) },
      { output: answer("P1-R3-1", ["Each try is logged."], round3Plan) },
    ],
    reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [issue("P1-R2-3")] }, { issues: [issue("P1-R3-1")] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
  const noteText = prompts.unverifiedCorrectionsReviewNote(note274);
  assert.ok(probe.reviewer.prompts[3]?.includes(noteText), probe.reviewer.prompts[3]);
  for (const p of probe.reviewer.prompts.slice(0, 3)) assert.ok(!p.includes(noteText));
  const conversation = fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8");
  assert.ok(conversation.includes(prompts.unverifiedCorrectionsLine(note274)), conversation.slice(-3000));
  assert.ok(!conversation.includes("Halted"));
  assert.deepEqual(keptIn(probe.dir, "P1-R2-3"), []);
});

const planRetry = (s1: string) => ({ stages: [{ number: 1, title: "Plan", steps: [{ id: "S1", number: 1, label: "Retry", text: s1 }, { id: "S2", number: 2, label: "Log", text: "We log each try." }] }] });

test("(2) a lost correction is raised again after the note, accepted and restored, and the run asks the developer nothing", async () => {
  const lost = { ...answer("P1-R2-1", ["log each try"], planRetry("The call is retried.")) };
  const { layer, probe } = testLayer(tempRepo(), {
    steps: [
      { output: { questions_for_user: [], plan: planRetry("The call fails at once.") } },
      { output: answer("P1-R1-1", ["retry twice"], planRetry("The call will retry twice.")) },
      { output: lost },
      { output: lost },
      { output: answer("P1-R1-1", ["retry twice"], planRetry("The call will retry twice.")) },
    ],
    reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [issue("P1-R2-1")] }, { issues: [issue("P1-R1-1")] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  assert.equal(await runTask(layer), 1);
  assert.ok(probe.reviewer.prompts[2]?.includes(prompts.unverifiedCorrectionsReviewNote({ fileLabel: "plan.json", heading: "Planning phase 1", round: 2, corrections: [{ id: "P1-R1-1", passages: ["retry twice"] }] })), probe.reviewer.prompts[2]);
  assert.deepEqual(presentedQuestions(probe.ui), []);
  assert.deepEqual(await keptOf(probe, "P1-R1-1"), ["retry twice"]);
});

test("(3) the question list: a correction dropped by a response and by its repair is sent to the next question review", async () => {
  const q = (id: string, context: string): S.QuestionEntry => entryOf({ id, context, question: `question ${id}?`, reason: "r", proposed_answers: [{ label: "A", description: "a" }, { label: "B", description: "b" }], default_answer: "A" });
  const list = (context: string, more: S.QuestionEntry[] = []) => [q("Q1", context), ...more];
  const respondQ = (d: [string, "accepted"][], passages: [string, string[]][], questions: S.QuestionEntry[]) => ({ ...respond(d), [S.CORRECTION_PASSAGES_FIELD]: passages.map(([id, ps]) => ({ id, passages: ps })), questions });
  const dropped = list("The store is a file.", [q("Q2", "c")]);
  const { layer, probe } = testLayer(tempRepo(), {
    mode: "refinement",
    steps: [
      { output: { questions: list("The store is a file.") } },
      { output: respondQ([["Q-R1-1", "accepted"]], [["Q-R1-1", ["kept in memory"]]], list("The store is kept in memory.")) },
      { output: respondQ([["Q-R2-1", "accepted"]], [["Q-R2-1", []]], dropped) },
      { output: respondQ([["Q-R2-1", "accepted"]], [["Q-R2-1", []]], dropped) },
    ],
    reviews: [{ issues: [issue("Q-R1-1")] }, { issues: [issue("Q-R2-1")] }, { issues: [] }, { issues: [] }],
  });
  assert.equal(nearPassage("kept in memory", questionListTexts(dropped)).kind, "none");
  const exit = await Effect.runPromiseExit(Effect.gen(function* () {
    yield* (yield* Store).init("task");
    return yield* prepareQuestionList("task", "onRequest");
  }).pipe(Effect.provide(layer)));
  assert.equal(exit._tag, "Success", String(exit));
  // The third question review, the one after the response and its repair, names the correction to verify.
  assert.ok(probe.reviewer.prompts[2]?.includes(`- Q-R1-1: ${JSON.stringify("kept in memory")}`), probe.reviewer.prompts[2]);
  assert.ok(!probe.reviewer.prompts[1]?.includes("- Q-R1-1: "));
});

test("(4) an application of the developer's decision that drops a correction clears it and names it in the next review", async () => {
  const question = questionOf({ context: "c", question: "Which way should the log go?", terms: [], options: [{ label: "One", description: "d1" }, { label: "Two", description: "d2" }] });
  const { layer, probe } = testLayer(tempRepo(), {
    answers: ["1"],
    steps: [
      { output: { questions_for_user: [], plan: planRetry("The call fails at once.") } },
      { output: answer("P1-R1-1", ["retry twice"], planRetry("The call will retry twice.")) },
      { output: { ...answer("P1-R2-1", ["log each try"], planRetry("The call will retry twice.")), questions_for_user: [question] } },
      // The application of the developer's answer rewrites the step and drops the correction.
      { output: { questions_for_user: [], plan: planRetry("The call is retried.") } },
    ],
    reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [issue("P1-R2-1")] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  assert.equal(await runTask(layer), 1);
  const u = { fileLabel: "plan.json", heading: "Planning phase 1", round: 2, corrections: [{ id: "P1-R1-1", passages: ["retry twice"] }] } as const;
  assert.ok(probe.reviewer.prompts[2]?.includes(prompts.unverifiedCorrectionsReviewNote(u)), probe.reviewer.prompts[2]);
  const conversation = fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8");
  assert.ok(conversation.includes(prompts.unverifiedCorrectionsLine(u)), conversation.slice(-3000));
  assert.deepEqual(await keptOf(probe, "P1-R1-1"), []);
  assert.ok(!probe.planner.prompts.some((p) => p.includes(prompts.CLOSEST_TEXT_SENTENCE)), "no kept-corrections repair after the application");
});
