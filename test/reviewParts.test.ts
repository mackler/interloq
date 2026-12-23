import assert from "node:assert/strict";
import { test } from "node:test";
import { Result } from "effect";
import fc from "fast-check";
import * as prompts from "../src/prompts.ts";
import { partCollisionValidation } from "../src/round.ts";
import type { Review } from "../src/schema.ts";
import * as S from "../src/schema.ts";
import { mergePartReviews } from "../src/review.ts";
import { EARLIER_ROOT, issue, TEST_ROOT, workExecution } from "./helpers.ts";
import { recordPath } from "../src/artifacts.ts";

// Issue #252, S2: the prompts of a code review's parts, their id forms, and the validation that keeps a cycle's new ids
// unique across its parts, from one source.

const WHOLE: prompts.ReviewPart = { _tag: "Whole" };
// Issue #281: a step's part carries the test-first record of the phase that did it, here phase 1 for a code review 2.
const RECORD: prompts.StepRecord = { run: prompts.THIS_RUN, phase: 1, testFirst: [{ step: "S1", tests: [{ test: "test/x.test.ts", observed: "an assertion: 1 !== 2" }], refactor: "nothing needed it" }] };
const stepOf = (id: string, text = `the text of ${id}`, record: prompts.StepRecord | null = RECORD): prompts.StageStep => ({ id, label: `label of ${id}`, text, record });
// Issue #282: a code review's part is a stage of the plan with its steps recorded done.
const stage = (number: number, ...steps: [prompts.StageStep, ...prompts.StageStep[]]): prompts.ReviewPart => ({ _tag: "Stage", number, title: `title of stage ${number}`, steps });
const step = (id: string, text = `the text of ${id}`, record: prompts.StepRecord | null = RECORD): prompts.ReviewPart => stage(1, stepOf(id, text, record));
const prompt = (part: prompts.ReviewPart, round = 1, thread: "continued" | "new" = "continued", since: prompts.SinceReview = null): string =>
  prompts.workReviewPrompt(TEST_ROOT, 2, round, false, thread, part, since);
/** The sentence of the removed check criterion (issue #281), as it stood before. */
const CHECK_CRITERION = "that its reported checks do not include";

test("S2: every part's prompt opens with its marker and states its own id form, in every round and thread", () => {
  for (const part of [WHOLE, step("S1")]) {
    for (const [round, thread] of [[1, "continued"], [2, "continued"], [2, "new"]] as const) {
      const text = prompt(part, round, thread);
      assert.ok(text.startsWith(prompts.reviewPartLine(part)), `${prompts.reviewPartKey(part)} ${round} ${thread}`);
      assert.ok(text.includes(`${prompts.idForm("W2", round, part)}1`), `${prompts.reviewPartKey(part)} ${round} ${thread}`);
    }
  }
});

test("S2: the whole work's id form is the code review's form before issue #252", () => {
  assert.equal(prompts.idForm("W2", 3, WHOLE), "W2-R3-");
  assert.equal(prompts.idForm("W2", 3, stage(4, stepOf("S9"))), "W2-R3-4-");
});

test("issue #281: a step's part carries its text, its record named by its phase, the named-tests and lifecycle checks, and no checks", () => {
  for (const [round, thread] of [[1, "continued"], [3, "new"]] as const) {
    const text = prompt(step("S1", "Write test/x.test.ts first."), round, thread);
    assert.ok(text.includes("Write test/x.test.ts first."));
    assert.ok(text.includes("The tests execution phase 1 reported as first failing for step S1"), text);
    assert.ok(text.includes("`test/x.test.ts` first failed: an assertion: 1 !== 2"));
    assert.ok(text.includes(prompts.NAMED_TESTS_CHECK));
    assert.ok(text.includes(prompts.TEST_FIRST_WORK_CRITERION));
    assert.ok(text.includes(prompts.LIFECYCLE_CHECK));
    assert.ok(text.includes(prompts.completenessDemand("work")));
    assert.ok(!text.includes(CHECK_CRITERION));
    assert.ok(!text.includes("The check commands execution phase"));
  }
});

test("issue #282: a stage's part names its number and title and each of its steps with its text and record, and asks each criterion of each step", () => {
  const other: prompts.StepRecord = { run: prompts.THIS_RUN, phase: 2, testFirst: [{ step: "S2", tests: [{ test: "test/y.test.ts", observed: "SECOND-FAILURE" }], refactor: "r" }] };
  const part = stage(3, stepOf("S1", "TEXT-ONE"), stepOf("S2", "TEXT-TWO", other), stepOf("S3", "TEXT-THREE", null));
  for (const [round, thread] of [[1, "continued"], [3, "new"]] as const) {
    const text = prompt(part, round, thread);
    assert.ok(text.startsWith("Interloq review part: stage-3."), text.slice(0, 80));
    assert.ok(text.includes("stage 3 (title of stage 3)"));
    for (const t of ["TEXT-ONE", "TEXT-TWO", "TEXT-THREE"]) assert.ok(text.includes(t), t);
    assert.ok(text.includes("The tests execution phase 1 reported as first failing for step S1"));
    assert.ok(text.includes("The tests execution phase 2 reported as first failing for step S2") && text.includes("SECOND-FAILURE"));
    assert.ok(text.includes("No execution phase reported a test-first record for step S3."));
    assert.ok(text.includes(prompts.STAGE_STEPS_SENTENCE));
    assert.ok(text.includes(prompts.TEST_FIRST_WORK_CRITERION) && text.includes(prompts.NAMED_TESTS_CHECK));
    assert.ok(text.includes(`${prompts.idForm("W2", round, part)}1`));
  }
});

test("issue #281: a step with no record says no phase reported one", () => {
  assert.ok(prompt(step("S2", "t", null)).includes("No execution phase reported a test-first record for step S2."));
});

test("issue #281: the whole part carries no checks and no check criterion, but the lifecycle check and the demand", () => {
  const text = prompt(WHOLE);
  assert.ok(!text.includes(CHECK_CRITERION));
  assert.ok(!text.includes(prompts.NAMED_TESTS_CHECK));
  assert.ok(!text.includes("The check commands execution phase"));
  assert.ok(!text.includes("its own checks are judged"));
  assert.ok(text.includes(prompts.LIFECYCLE_CHECK));
  assert.ok(text.includes(prompts.completenessDemand("work")));
});

test("issue #281: the work response lists no checks", () => {
  const text = prompts.workRespondPrompt(TEST_ROOT, 1, 1, { review: { issues: [] }, log: [], records: { changes: "", requirements: null, decisions: "" } }, workExecution, "task");
  assert.ok(!text.includes("Check commands run, per step"));
});

test("S2: the change since the last code review is named for {review: 1} and absent for null", () => {
  const named = prompts.sincePreviousText(TEST_ROOT, 2, { review: 1 });
  assert.ok(named.includes("work-review-2/since-previous.diff"));
  assert.ok(named.includes("code review 1"));
  assert.equal(prompts.sincePreviousText(TEST_ROOT, 2, null), "");
  for (const part of [WHOLE, step("S1")]) {
    assert.ok(prompt(part, 1, "continued", { review: 1 }).includes(named));
    assert.ok(!prompt(part).includes("since-previous.diff"));
  }
});

const review = (...ids: string[]): Review => ({ issues: ids.map((id) => issue(id)) });

test("S2: partCollisionValidation passes ids no earlier part raised, and refuses a shared one with its repair prompt", () => {
  const form = prompts.idForm("W2", 1, step("S1"));
  const validation = partCollisionValidation(new Set(["W2-R1-1"]), form);
  assert.ok(Result.isSuccess(validation(review("W2-R1-1-1"))));
  const failed = validation(review("W2-R1-1", "W2-R1-1-1"));
  assert.ok(Result.isFailure(failed));
  if (Result.isFailure(failed)) {
    assert.equal(failed.failure.error._tag, "RoundInvalid");
    assert.equal(failed.failure.repair, prompts.partCollisionRepairPrompt(["W2-R1-1"], form));
    assert.ok(failed.failure.repair.includes("W2-R1-1"));
    assert.ok(failed.failure.repair.includes(`${form}1`));
  }
});

test("issue #282 (property): distinct stage numbers have distinct part keys of the form stage-<n>, none the whole's", () => {
  fc.assert(
    fc.property(fc.integer({ min: 1, max: 10_000 }), fc.integer({ min: 1, max: 10_000 }), (a, b) => {
      fc.pre(a !== b);
      const ka = prompts.reviewPartKey(stage(a, stepOf("S1")));
      const kb = prompts.reviewPartKey(stage(b, stepOf("S1")));
      return ka !== kb && /^stage-[0-9]+$/.test(ka) && /^stage-[0-9]+$/.test(kb) && ka !== prompts.reviewPartKey(WHOLE);
    }),
    { numRuns: 500 },
  );
  assert.equal(prompts.reviewPartKey(stage(12, stepOf("S1"))), "stage-12");
});

test("issue #282 (property): a stage's id form never equals a generated self-correction id's prefix, nor the whole's form", () => {
  fc.assert(
    fc.property(fc.integer({ min: 1, max: 99 }), fc.integer({ min: 1, max: 99 }), fc.integer({ min: 1, max: 99 }), (phase, round, n) => {
      const form = prompts.idForm(`W${phase}`, round, stage(n, stepOf("S1")));
      return !form.startsWith(`W${phase}-S`) && form !== prompts.idForm(`W${phase}`, round, WHOLE);
    }),
    { numRuns: 300 },
  );
});

// Issue #267: a logged id raised by several parts is records-only in the merged review only where every part said so.
const scopedIssue = (id: string, scope: S.CorrectionScope): S.WorkIssue => ({ ...(issue(id) as S.EffectIssue), [S.CORRECTION_SCOPE_FIELD]: scope });

test("issue #267: merging a logged id stated records by one part and work by another gives work", () => {
  const merged = mergePartReviews(new Set(["A"]), [
    { key: "stage-1", review: { issues: [scopedIssue("A", "records")] } },
    { key: "whole", review: { issues: [scopedIssue("A", "work")] } },
  ]);
  assert.deepEqual(merged.issues.map((i) => [i.id, i[S.CORRECTION_SCOPE_FIELD]]), [["A", "work"]]);
});

test("issue #267 (property): the merged scope of a logged id is records iff every part stated records", () => {
  fc.assert(
    fc.property(fc.array(fc.constantFrom<S.CorrectionScope>("work", "records"), { minLength: 1, maxLength: 6 }), (scopes) => {
      const merged = mergePartReviews(new Set(["A"]), scopes.map((scope, k) => ({ key: `part-${k}`, review: { issues: [scopedIssue("A", scope)] } })));
      assert.equal(merged.issues.length, 1);
      assert.equal(merged.issues[0]![S.CORRECTION_SCOPE_FIELD], scopes.every((s) => s === "records") ? "records" : "work");
    }),
    { numRuns: 200 },
  );
});

// Issue #269: a logged id raised by several parts keeps their common kind, and is work where they differ.
test("issue #269: two parts stating trivial merge to trivial; records and trivial merge to work", () => {
  const merge = (a: S.CorrectionScope, b: S.CorrectionScope) =>
    mergePartReviews(new Set(["A"]), [{ key: "stage-1", review: { issues: [scopedIssue("A", a)] } }, { key: "whole", review: { issues: [scopedIssue("A", b)] } }]).issues[0]![S.CORRECTION_SCOPE_FIELD];
  assert.equal(merge("trivial", "trivial"), "trivial");
  assert.equal(merge("records", "records"), "records");
  assert.equal(merge("records", "trivial"), "work");
});

// Issue #273: a logged id raised by several parts keeps Codex's statement that nothing in the work would differ only
// where every part stated it, else the first difference.
test("mergePartReviews keeps work_effect none only where every part stated none", () => {
  const stated = (effect: S.WorkEffectReply): S.WorkIssue => ({ ...scopedIssue("A", "records"), [S.WORK_EFFECT_FIELD]: effect });
  const none = { kind: "none" } as const;
  const differs = { kind: "differs", difference: "the report would list more" } as const;
  const merge = (a: S.WorkEffectReply, b: S.WorkEffectReply) => mergePartReviews(new Set(["A"]), [{ key: "stage-1", review: { issues: [stated(a)] } }, { key: "whole", review: { issues: [stated(b)] } }]).issues[0]![S.WORK_EFFECT_FIELD];
  assert.deepEqual(merge(none, none), none);
  assert.deepEqual(merge(none, differs), differs);
  assert.deepEqual(merge(differs, none), differs);
});

// Issue #292: a step done by the earlier run whose plan this run took carries that run's record, named by its directory.
const EARLIER: prompts.StepRecord = { run: { _tag: "EarlierRun", root: EARLIER_ROOT }, phase: 2, testFirst: [{ step: "S1", tests: [{ test: "test/e.test.ts", observed: "EARLIER-FAILURE" }], refactor: "none" }] };

test("issue #292: an earlier run's record names that run's directory and phase in the embedded request", () => {
  const text = prompt(step("S1", "t", EARLIER));
  assert.ok(text.includes(`The tests execution phase 2 of the earlier run recorded in ${prompts.runDir(EARLIER_ROOT)} reported as first failing for step S1, and its refactor:\n- \`test/e.test.ts\` first failed: EARLIER-FAILURE`), text);
  assert.ok(!text.includes("No execution phase reported"));
});

test("issue #292: an earlier run's record is named by that run's report path in the by-reference request", () => {
  const text = prompts.workReviewPrompt(TEST_ROOT, 2, 1, false, "continued", step("S1", "t", EARLIER), null, "byReference");
  assert.ok(text.includes(`the entry for step S1 in testFirst of ${recordPath(EARLIER_ROOT, { kind: "execution", phase: 2 })}`), text);
});

test("issue #292: this run's record keeps its wording", () => {
  const text = prompt(step("S1"));
  assert.ok(text.includes("The tests execution phase 1 reported as first failing for step S1, and its refactor:"));
  assert.ok(text.includes(`the entry for step S1 in testFirst of ${recordPath(TEST_ROOT, { kind: "execution", phase: 1 })}`) === false);
  assert.ok(prompts.workReviewPrompt(TEST_ROOT, 2, 1, false, "continued", step("S1"), null, "byReference").includes(`the entry for step S1 in testFirst of ${recordPath(TEST_ROOT, { kind: "execution", phase: 1 })}`));
});
