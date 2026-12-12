// Issue #267: the amendment of an execution's report that a records-only correction of the code review is applied by:
// the prompt that asks for it and the validation that checks what comes back, written and tested together.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Result } from "effect";
import fc from "fast-check";
import { recordPath } from "../src/artifacts.ts";
import type { CollectedIssue } from "../src/correctionScope.ts";
import * as prompts from "../src/prompts.ts";
import type { IssueId } from "../src/round.ts";
import type { ExecOutcome, LogEntry } from "../src/schema.ts";
import * as S from "../src/schema.ts";
import { recordsAmendmentValidation } from "../src/subjects.ts";
import { TEST_ROOT } from "./helpers.ts";

const collected = (id: string, round = 1): CollectedIssue => ({ id: id as IssueId, round, scope: "records", made: null, withoutReview: false });
const outcome: ExecOutcome = {
  status: "finished",
  summary: "the navigation rail is labeled",
  question: "",
  remainingWork: "",
  userInput: null,
  checks: [{ step: "S1", command: "npm run test:web", seconds: 41, selection: true, counts: { passed: 3, failed: 0, skipped: 0 } }],
  testFirst: [{ step: "S1", tests: [{ test: "rail.test.ts", observed: "expected the name Notes" }], refactor: "nothing needed it" }],
};
const entry = (id: string): LogEntry =>
  ({ id, phase: 1, round: 1, source: "review", severity: "minor", location: "S1", problem: `problem of ${id}`, evidence: `evidence of ${id}`, action: "partially_accepted", rationale: `rationale of ${id}`, duplicate_of: null, reverses: null, reviewer_position: null, planner_position: null, resolution: { text: `resolution of ${id}`, changes: [] }, investigations: [], superseded: false, task_dispute: false, work_effects: null, kept_passages: [], file_change: null }) as unknown as LogEntry;
const prompt = prompts.recordsAmendmentPrompt(TEST_ROOT, 1, [collected("W1-R1-S1-1"), collected("W1-R2-2", 2)], [entry("W1-R1-S1-1"), entry("W1-R2-2")], outcome);

test("the prompt names every id, result.json's path, each field of the schema, and that no file may change", () => {
  for (const id of ["W1-R1-S1-1", "W1-R2-2"]) assert.ok(prompt.includes(id), id);
  assert.ok(prompt.includes(recordPath(TEST_ROOT, { kind: "execution", phase: 1 })));
  for (const field of ["amendments", "id", "text"]) assert.ok(prompt.includes(field), field);
  assert.deepEqual(Object.keys(S.RecordsAmendment.fields), ["amendments"]);
  assert.match(prompt, /cannot modify any file/);
});

test("the prompt carries the report: its summary, its checks without seconds, its test-first record, and each issue as the log holds it", () => {
  assert.ok(prompt.includes(outcome.summary));
  assert.ok(prompt.includes("npm run test:web"));
  assert.ok(!prompt.includes("41"), "the checks are shown without their seconds");
  assert.ok(prompt.includes("rail.test.ts") && prompt.includes("expected the name Notes"));
  for (const id of ["W1-R1-S1-1", "W1-R2-2"]) for (const part of ["problem", "evidence", "rationale", "resolution"]) assert.ok(prompt.includes(`${part} of ${id}`), `${part} of ${id}`);
});

const reply = (...amendments: readonly (readonly [string, string])[]) => ({ amendments: amendments.map(([id, text]) => ({ id, text })) });

test("the validation accepts exactly one non-blank amendment per collected id, and refuses each problem with a repair naming it", () => {
  const validate = recordsAmendmentValidation(["A", "B"]);
  assert.ok(Result.isSuccess(validate(reply(["A", "a"], ["B", "b"]))));
  const refused = validate(reply(["A", "a"], ["A", "again"], ["C", "c"], ["B", "  "]));
  assert.ok(Result.isFailure(refused));
  const error = refused.failure.error as unknown as { _tag: string; problems: readonly { kind: string; id: string }[] };
  assert.equal(error._tag, "RecordsAmendmentInvalid");
  assert.deepEqual(error.problems.map((p) => [p.kind, p.id]), [["unknown", "C"], ["duplicate", "A"], ["blank", "B"]]);
  const missing = validate(reply(["A", "a"]));
  assert.ok(Result.isFailure(missing));
  assert.deepEqual((missing.failure.error as unknown as { problems: readonly { kind: string; id: string }[] }).problems, [{ kind: "missing", id: "B" }]);
  for (const kind of ["unknown", "duplicate", "blank"]) assert.ok(refused.failure.repair.includes(prompts.amendmentProblemText({ kind: kind as "blank", id: kind === "unknown" ? "C" : kind === "duplicate" ? "A" : "B" })), kind);
  assert.ok(missing.failure.repair.includes(prompts.amendmentProblemText({ kind: "missing", id: "B" })));
});

test("the validation (property) accepts iff the reply's ids equal the collected set, once each, none blank", () => {
  const id = fc.constantFrom("A", "B", "C", "D");
  fc.assert(
    fc.property(fc.uniqueArray(id, { minLength: 1 }), fc.array(fc.tuple(id, fc.constantFrom("", " ", "text"))), (ids, amendments) => {
      const got = amendments.map(([i]) => i);
      const expected = got.length === ids.length && new Set(got).size === got.length && ids.every((i) => got.includes(i)) && amendments.every(([, t]) => t.trim() !== "");
      assert.equal(Result.isSuccess(recordsAmendmentValidation(ids)(reply(...amendments))), expected);
    }),
    { numRuns: 300 },
  );
});

// Issue #267, S10 (W1-R1-S3-1): the amendment prompt lists every entry of each collected id, superseded ones included,
// in the log's order, over logs appendRound and appendUserDecision wrote.
import { logOf } from "./correctionScopeFixtures.ts";

const lineOf = (text: string, needle: string): string => text.split("\n").find((l) => l.includes(needle)) ?? "";

test("amendment prompt lists every entry of each id with its cycle and action, cycle 1's accepted part included where cycle 2 rejected it", () => {
  const log = logOf([{ issues: [["A", "partially_accepted"], ["B", "accepted"]] }, { issues: [["A", "partially_accepted"], ["B", "rejected"]] }]);
  const text = prompts.recordsAmendmentPrompt(TEST_ROOT, 1, [collected("A"), collected("B")], log, outcome);
  for (const [needle, cycle, action] of [["r A 1", 1, "partially_accepted"], ["r A 2", 2, "partially_accepted"], ["r B 1", 1, "accepted"], ["r B 2", 2, "rejected"]] as const) {
    const line = lineOf(text, needle);
    assert.ok(line.includes(`Cycle ${cycle}`) && line.includes(action), `${needle}: ${line}`);
  }
  assert.ok(text.indexOf("r B 1") < text.indexOf("r B 2"), "in the log's order");
});

test("amendment prompt shows a rejected self-correction as a withdrawal and a decision of the developer", () => {
  const log = logOf([{ issues: [["A", "accepted"]] }, { issues: [["Z", "rejected"]], selfs: [["A", "rejected"]], user: "A" }]);
  const text = prompts.recordsAmendmentPrompt(TEST_ROOT, 1, [collected("A")], log, outcome);
  assert.match(lineOf(text, "x A 2"), /Cycle 2.*withdr/);
  assert.match(lineOf(text, "kept Claude Code's position"), /Cycle 2.*developer/);
});

test("amendment prompt labels a self-correction overridden by its cycle's disposition as overridden, not as a withdrawal", () => {
  const log = logOf([{ issues: [["A", "partially_accepted"]] }, { issues: [["A", "rejected"]], selfs: [["A", "rejected"]] }]);
  const text = prompts.recordsAmendmentPrompt(TEST_ROOT, 1, [collected("A")], log, outcome);
  const line = lineOf(text, "x A 2");
  assert.match(line, /overridden/);
  assert.doesNotMatch(line, /withdr/);
  assert.ok(lineOf(text, "r A 1").includes("Cycle 1"), "cycle 1's accepted part is carried");
  assert.match(text, /overridden by the same cycle's disposition has no effect/);
});

// Issue #285: the amendment is made again in a new session with its prompt unchanged, so the prompt alone carries it.
test("issue #285: the amendment prompt is self-contained: every id, each log entry of it, and the report", () => {
  for (const id of ["W1-R1-S1-1", "W1-R2-2"]) for (const part of [id, `problem of ${id}`, `rationale of ${id}`]) assert.ok(prompt.includes(part), part);
  assert.ok(prompt.includes(outcome.summary) && prompt.includes("rail.test.ts"));
});
