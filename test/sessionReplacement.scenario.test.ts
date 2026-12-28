// Issue #285 (requirement 1): a Claude Code planning request refused as too long after its session's first request is
// made again at once in a new session of the same phase, given what it relied on from the old one; nothing is asked.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect } from "effect";
import { program } from "../src/program.ts";
import * as prompts from "../src/prompts.ts";
import * as S from "../src/schema.ts";
import type { SuiteResult } from "../src/suite.ts";
import { fakeTrackerOf, finished, issue, respond, scriptedItem, scriptedStart, type PlanningStep, type ScriptedAnswer, type TestOptions, tempRepo, testWiring, type WiringProbe } from "./helpers.ts";

const TOO_LONG = "Prompt is too long";
const noQuestions = { questions_for_user: [] };
const read = (dir: string, name: string): string => fs.readFileSync(path.join(dir, name), "utf8");
const run = (options: TestOptions) => {
  const { wiring, probe } = testWiring(tempRepo(), options);
  return { probe, code: Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))) };
};
const renewed = (probe: WiringProbe, n = 1): readonly string[] => probe.planner.history.get(`renewed-${n}`) ?? [];
/** The session whose prompts include the one given, other than a renewed one. */
const sessionOf = (probe: WiringProbe, prompt: string): string => [...probe.planner.history.entries()].find(([s, ps]) => !s.startsWith("renewed-") && ps.includes(prompt))![0];
const inOrder = (text: string, parts: readonly string[]): void => {
  let at = -1;
  for (const part of parts) {
    const found = text.indexOf(part, at + 1);
    assert.ok(found > at, `${part.slice(0, 80)}…`);
    at = found;
  }
};
/** A plan whose two steps share an id: the first plan's validation refuses it and asks for a repair. */
const duplicated: S.Plan = { stages: [{ number: 1, title: "Plan", steps: [{ id: "S1", number: 1, label: "Step", text: "a" }, { id: "S1", number: 2, label: "Step", text: "b" }] }] };

test("(a) a first plan's validation repair refused on its continued session is made again in a new session; the phase continues there and the run ends 0", async () => {
  const { probe, code } = run({
    steps: [{ output: { ...noQuestions, plan: duplicated } }, { sessionTooLong: TOO_LONG }, { output: noQuestions, plan: "v1" }, { output: respond([["P1-R1-1", "accepted"]]), plan: "v2" }],
    reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  assert.equal(await code, 0, read(probe.dir, "conversation.md").slice(-2000));
  const [planning, repair] = probe.planner.prompts;
  const fresh = renewed(probe)[0] ?? "";
  const invalid = fs.readdirSync(path.join(probe.dir, "invalid-replies")).map((f) => read(path.join(probe.dir, "invalid-replies"), f));
  assert.equal(invalid.length, 1);
  inOrder(fresh, [prompts.FRESH_SESSION_SENTENCE, planning!, invalid[0]!, repair!]);
  const line = prompts.sessionReplacedLine(sessionOf(probe, planning!), TOO_LONG);
  assert.ok(probe.ui.said.includes(line), probe.ui.said.join("\n"));
  assert.ok(read(probe.dir, "conversation.md").includes(line));
  assert.equal(renewed(probe).length, 2, "the plan review's response runs on the new session");
  assert.deepEqual(probe.ui.asked, []);
});

test("(b) the replayed request refused again halts with 1 (role names)", async () => {
  const { probe, code } = run({ steps: [{ output: { ...noQuestions, plan: duplicated } }, { sessionTooLong: TOO_LONG }, { sessionTooLong: TOO_LONG }] });
  assert.equal(await code, 1);
  assert.ok(probe.ui.said.some((l) => l.includes(`HALTED: ${prompts.sessionTooLongText("claude", TOO_LONG)}`)), probe.ui.said.join("\n"));
});

const passed: SuiteResult = { _tag: "Passed", output: "ok\n", ms: 1 };
// Issue #287: major, since a code review counts a minor issue only in its first cycle and these tests concern how later
// cycles end for other reasons; with countMinor true a minor issue counted as a major one does before issue #287.
const scoped = (id: string, scope: S.CorrectionScope) => ({ ...issue(id), severity: "major" as const, location: "S1", [S.CORRECTION_SCOPE_FIELD]: scope });
const disposition = (id: string, scope: S.CorrectionScope) => ({ id, action: "accepted", rationale: `right (${id})`, duplicate_of: "", reverses: "", [S.CORRECTION_SCOPE_FIELD]: scope }) as never;
const response = (...dispositions: readonly never[]): PlanningStep => ({ output: respond([], { dispositions }) });
const empty = () => ({ issues: [] });

test("(d) a second batch's in-place call refused on the code review's continued session is made again, its prompt unchanged, in a new session", async () => {
  const A = "W1-R1-1-1", D = "W1-R1-1-2", B = "W1-R3-1-1";
  const { probe, code } = run({
    tracker: fakeTrackerOf([scriptedItem]),
    config: { suiteCommand: "script/test --all", endToEndCommand: "script/e2e --all" },
    suite: [passed, passed, passed, passed],
    execs: [{ ...finished, summary: "s" }, finished],
    execScripts: [{ reports: [["S1", "started"], ["S1", "done"]] }, {}],
    steps: [
      { output: noQuestions, plan: "v1" },
      response(disposition(A, "records"), disposition(D, "trivial")),
      { output: { corrections: [{ id: A, outcome: { kind: "records", text: "t" } }, { id: D, outcome: { kind: "trivial", change: "a typo", commit: "abc1234" } }] } },
      response(disposition(B, "trivial")),
      { sessionTooLong: TOO_LONG },
      { output: { corrections: [{ id: B, outcome: { kind: "trivial", change: "c", commit: "abc" } }] } },
    ],
    reviews: [empty(), empty(), empty(), empty(), empty(), empty()],
    // Issue #300: cycle 3, after the first batch, is the batch request alone, which raises B.
    partReviews: { "stage-1": [{ issues: [scoped(A, "records"), scoped(D, "trivial")] }, empty(), empty(), empty()], batch: [{ issues: [scoped(B, "trivial")] }] },
  });
  assert.equal(await code, 0, read(probe.dir, "conversation.md").slice(-2000));
  const refused = probe.planner.prompts.at(-2)!;
  assert.deepEqual(renewed(probe), [refused]);
  assert.ok(probe.ui.said.includes(prompts.sessionReplacedLine(sessionOf(probe, refused), TOO_LONG)));
});

test("(e) an answer after the plan review applied in a refused continued session is made again after the phase's opening; the run ends 0", async () => {
  let release = () => {};
  const converged = new Promise<void>((r) => (release = r));
  const answers: readonly ScriptedAnswer[] = [{ beside: "1", when: () => converged }];
  const { probe, code } = run({
    answers,
    steps: [
      { output: noQuestions, plan: "v1" },
      { output: respond([["B", "rejected"]]) },
      { output: respond([["B", "rejected"]]) },
      { output: respond([["B", "rejected"]]) },
      { sessionTooLong: TOO_LONG },
      { output: noQuestions, plan: "v2" },
    ],
    reviews: [{ issues: [issue("B")] }, { issues: [issue("B")] }, { issues: [issue("B")] }, { issues: [] }, { issues: [] }, { issues: [] }],
    config: { maxIdleRounds: 9 },
    execs: [finished],
    store: (store) => ({ ...store, converse: (markdown) => (markdown.includes("The review of plan.json has converged") ? Effect.sync(release).pipe(Effect.andThen(store.converse(markdown))) : store.converse(markdown)) }),
  });
  assert.equal(await code, 0, read(probe.dir, "conversation.md").slice(-2000));
  const fresh = renewed(probe)[0] ?? "";
  inOrder(fresh, [prompts.FRESH_SESSION_SENTENCE, prompts.SESSION_OPENING_HEADING, probe.planner.prompts[0]!, "user-decisions.md has new entries"]);
});
