// Issue #269: the call that makes a code review's records, check and trivial corrections in place: the prompt that asks
// for it and the validation that checks what comes back, written and tested together (Rules for changes).
import assert from "node:assert/strict";
import { test } from "node:test";
import { Result } from "effect";
import fc from "fast-check";
import { recordPath } from "../src/artifacts.ts";
import type { CollectedIssue } from "../src/correctionScope.ts";
import * as prompts from "../src/prompts.ts";
import type { IssueId } from "../src/round.ts";
import * as S from "../src/schema.ts";
import { inPlaceValidation } from "../src/subjects.ts";
import { TEST_ROOT } from "./helpers.ts";

const collected = (id: string, scope: S.CorrectionScope, round = 1): CollectedIssue => ({ id: id as IssueId, round, scope, made: null, withoutReview: false });
const outcome: S.ExecOutcome = { status: "finished", summary: "the rail is labeled", question: "", remainingWork: "", userInput: null, checks: [], testFirst: [] };
const entry = (id: string): S.LogEntry =>
  ({ id, phase: 1, round: 1, source: "review", severity: "minor", location: "S1", problem: `problem of ${id}`, evidence: `evidence of ${id}`, action: "accepted", rationale: `rationale of ${id}`, duplicate_of: null, reverses: null, reviewer_position: null, planner_position: null, resolution: null, investigations: [], superseded: false, task_dispute: false, work_effects: null, kept_passages: [], file_change: null }) as unknown as S.LogEntry;
const issues = [collected("W1-R1-S1-1", "check"), collected("W1-R1-S1-2", "trivial"), collected("W1-R2-1", "records", 2)];
const prompt = prompts.inPlaceCorrectionPrompt(TEST_ROOT, 1, 3, issues, issues.map((i) => entry(i.id)), outcome, S.NO_STEP_CHECKS);

test("the prompt names each id with its kind, every log entry of it, the report's path, and asks no question", () => {
  for (const i of issues) assert.ok(prompt.includes(`${i.id} (${i.scope}`), `${i.id}: ${prompt.slice(0, 600)}`);
  for (const i of issues) assert.ok(prompt.includes(`problem of ${i.id}`), i.id);
  assert.ok(prompt.includes(recordPath(TEST_ROOT, { kind: "execution", phase: 1 })));
  for (const kind of ["records", "check", "trivial", "notMade"]) assert.ok(prompt.includes(`"${kind}"`), kind);
  assert.match(prompt, /git status/);
  assert.match(prompt, /ask no question/i);
  assert.match(prompt, /commit/);
});

const ok = (scope: S.CorrectionScope): S.InPlaceOutcome =>
  scope === "records" ? { kind: "records", text: "t" } : scope === "check" ? { kind: "check", command: "npm test", passed: true, result: "1 passed" } : { kind: "trivial", change: "c", commit: "abc1234" };

test("a reply missing an id, with an unknown id, a wrong kind or a blank field fails with InPlaceCorrectionInvalid and a repair naming it", () => {
  const validate = inPlaceValidation(issues);
  assert.ok(Result.isSuccess(validate({ corrections: issues.map((i) => ({ id: i.id, outcome: ok(i.scope) })) })));
  const cases: readonly (readonly [S.InPlaceCorrection, prompts.InPlaceProblemKind])[] = [
    [{ corrections: issues.slice(1).map((i) => ({ id: i.id, outcome: ok(i.scope) })) }, "missing"],
    [{ corrections: [...issues.map((i) => ({ id: i.id, outcome: ok(i.scope) })), { id: "X", outcome: ok("records") }] }, "unknown"],
    [{ corrections: issues.map((i) => ({ id: i.id, outcome: i.scope === "check" ? ok("trivial") : ok(i.scope) })) }, "wrongKind"],
    [{ corrections: issues.map((i) => ({ id: i.id, outcome: i.scope === "records" ? { kind: "records" as const, text: " " } : ok(i.scope) })) }, "blank"],
  ];
  for (const [reply, kind] of cases) {
    const refused = validate(reply);
    assert.ok(Result.isFailure(refused), kind);
    const error = refused.failure.error as unknown as { _tag: string; problems: readonly { kind: string; id: string }[] };
    assert.equal(error._tag, "InPlaceCorrectionInvalid");
    assert.deepEqual(error.problems.map((p) => p.kind), [kind]);
    assert.ok(refused.failure.repair.includes(prompts.inPlaceProblemText(error.problems[0] as never)), kind);
    assert.ok(prompts.inPlaceProblemText(error.problems[0] as never).includes(error.problems[0]!.id), kind);
  }
  assert.ok(prompts.inPlaceCorrectionInvalidText([{ kind: "missing", id: "W1-R1-S1-1" }]).includes(prompts.inPlaceProblemText({ kind: "missing", id: "W1-R1-S1-1" })));
});

test("a reply built from the prompt's ids and kinds, or notMade, passes (property)", () => {
  const kind = fc.constantFrom<S.CorrectionScope>("records", "check", "trivial");
  fc.assert(
    fc.property(fc.array(kind, { minLength: 1, maxLength: 5 }), fc.array(fc.boolean(), { minLength: 5, maxLength: 5 }), (kinds, notMade) => {
      const batch = kinds.map((k, n) => collected(`W1-R1-${n + 1}`, k));
      const text = prompts.inPlaceCorrectionPrompt(TEST_ROOT, 1, 2, batch, [], outcome, S.NO_STEP_CHECKS);
      const named = batch.filter((i) => text.includes(`${i.id} (${i.scope}`));
      assert.equal(named.length, batch.length);
      const reply = { corrections: named.map((i, n) => ({ id: i.id, outcome: notMade[n]! ? ({ kind: "notMade", reason: "r" } as const) : ok(i.scope) })) };
      assert.ok(Result.isSuccess(inPlaceValidation(batch)(reply)));
    }),
    { numRuns: 200 },
  );
});

// Issue #269, S12: the observation after a batch, as an identical-content line names it.
test("S12: observedAfterBatch names the corrections made in place and the cycle", () => {
  const text = prompts.observedAfterBatch(2);
  assert.ok(text.includes("corrections made in place") && text.includes("cycle 2"), text);
});

// Issue #285: the in-place call is made again in a new session with its prompt unchanged, so the prompt alone carries
// every correction's id and kind, each log entry of it, and the execution's report.
test("issue #285: the in-place prompt is self-contained: each id with its kind, its log entries, and the report's summary", () => {
  for (const i of issues) for (const part of [`${i.id} (${i.scope}`, `problem of ${i.id}`, `evidence of ${i.id}`, `rationale of ${i.id}`]) assert.ok(prompt.includes(part), part);
  assert.ok(prompt.includes(outcome.summary));
});
