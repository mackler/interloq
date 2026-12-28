// Issue #267: what both agents are told to state of where an accepted correction of the code review lands, and the
// validation that keeps what they return, written and tested together (Rules for changes).
import assert from "node:assert/strict";
import { test } from "node:test";
import { Result, Schema } from "effect";
import * as prompts from "../src/prompts.ts";
import { validateReview, validateRound } from "../src/round.ts";
import * as S from "../src/schema.ts";
import { TEST_ROOT, issue, workExecution } from "./helpers.ts";

const SCOPES = S.CorrectionScope.literals;
const step: prompts.ReviewPart = { _tag: "Stage", number: 1, title: "t", steps: [{ id: "S1", label: "the label", text: "the text", record: null }] };
const work = (round: number, thread: "continued" | "new", part: prompts.ReviewPart) => prompts.workReviewPrompt(TEST_ROOT, 1, round, false, thread, part, null);
const context = { review: { issues: [] }, log: [], records: { changes: "", requirements: null, decisions: "" } };
const respondText = prompts.workRespondPrompt(TEST_ROOT, 1, 1, context, workExecution, "t");

test("both rules name the field and every kind as the schema has them, that both agents must state it, and the default where in doubt", () => {
  assert.deepEqual([...SCOPES], ["work", "records", "trivial"]);
  for (const rule of [prompts.correctionScopeReviewRule, prompts.CORRECTION_SCOPE_RESPONSE_RULE]) {
    assert.ok(rule.includes(S.CORRECTION_SCOPE_FIELD), rule);
    for (const scope of SCOPES) assert.ok(rule.includes(`"${scope}"`), `${scope}: ${rule}`);
    assert.match(rule, /both/);
    assert.match(rule, /where in doubt/i);
    // Issue #269: the corrections are made in place where none is work, and severity decides none of it.
    assert.match(rule, /made in place in this review's session, with no new plan\. .*are reviewed in the next cycle/);
    assert.match(rule, /severity/);
  }
});

test("the code review's first round and a new thread carry the review rule for every part; the plan review does not", () => {
  for (const part of [{ _tag: "Whole" } as const, step]) for (const text of [work(1, "continued", part), work(3, "new", part)]) assert.ok(text.includes(prompts.correctionScopeReviewRule));
  assert.ok(!prompts.planReviewPrompt(TEST_ROOT, 1, 1, false, S.NO_STEP_CHECKS, "continued").includes(prompts.correctionScopeReviewRule));
  assert.ok(!prompts.planRespondPrompt(TEST_ROOT, 1, 1, S.NO_STEP_CHECKS).includes(prompts.CORRECTION_SCOPE_RESPONSE_RULE));
});

test("the work response carries the response rule and states both cases, no longer that every correction waits for an execution phase", () => {
  assert.ok(respondText.includes(prompts.CORRECTION_SCOPE_RESPONSE_RULE));
  assert.ok(!respondText.includes("Every correction, including one that a self-correction calls for, is made in a later execution phase"));
  assert.match(respondText, /made in place in this review's session, with no new plan/);
  assert.match(respondText, /later execution phase after the plan has been revised/);
});

test("the corrective prompt and its repair name the field", () => {
  assert.ok(prompts.correctivePrompt(TEST_ROOT, "plan.json", 1, ["A"]).includes(S.CORRECTION_SCOPE_FIELD));
  assert.ok(prompts.correctionRepairPrompt({ changedIds: ["A"], other: [] }, ["A"]).includes(S.CORRECTION_SCOPE_FIELD));
});

test("a reply with the field decodes through the work's schemas and keeps its scope through the validation", () => {
  const decode = <T extends Schema.Top>(schema: T, value: unknown) => Schema.decodeUnknownSync(schema as unknown as Schema.Decoder<unknown>)(value) as T["Type"];
  const review = decode(S.WorkReview, { issues: [{ ...issue("W1-R1-S1-1"), [S.WORK_EFFECT_FIELD]: { kind: "none" }, [S.CORRECTION_SCOPE_FIELD]: "records" }] });
  const validated = validateReview(review);
  assert.ok(Result.isSuccess(validated));
  const response = decode(S.WorkResponse, { dispositions: [{ id: "W1-R1-S1-1", action: "partially_accepted", rationale: "r", duplicate_of: "", reverses: "", concern: "c", remedy: "m", resolution: null, [S.WORK_EFFECT_FIELD]: { kind: "none" }, [S.CORRECTION_SCOPE_FIELD]: "records" }], self_corrections: [], reviewer_feedback: "", questions_for_user: [] });
  const round = validateRound(validated.success, response, [], 1, 1, "W");
  assert.ok(Result.isSuccess(round));
  assert.deepEqual([validated.success.issues[0]!.correctionScope, round.success.dispositions[0]!.correctionScope], ["records", "records"]);
});

// Issue #273: both scope rules say which records corrections are made without a further review, from one constant.
test("both scope rules carry the sentence on corrections made without review", () => {
  assert.ok(prompts.WITHOUT_REVIEW_SENTENCE.length > 0);
  assert.ok(prompts.correctionScopeReviewRule.includes(prompts.WITHOUT_REVIEW_SENTENCE));
  assert.ok(prompts.CORRECTION_SCOPE_RESPONSE_RULE.includes(prompts.WITHOUT_REVIEW_SENTENCE));
  assert.ok(!prompts.correctionScopeReviewRule.includes("reviewed in the next cycle;"));
});

// Issue #273, W1-R1-1-1: the work response no longer says every correction made in place is reviewed in the next cycle.
test("the work response defers to the without-review rule on which in-place corrections the next cycle reviews", () => {
  assert.ok(!respondText.includes("and reviewed in its next cycle"));
  assert.ok(respondText.includes("the next cycle reviews each of them except those the rule above makes without a further review"));
  assert.ok(respondText.includes(prompts.WITHOUT_REVIEW_SENTENCE));
});

// Issue #293: the code review judges no step's checks, so no scope rule or in-place prompt offers a correction of kind check.
test("no scope rule, work response or in-place prompt offers a check to run as a correction", () => {
  const collected = [{ id: "W1-R1-1", round: 1, scope: "trivial", made: null, withoutReview: false }] as const;
  const outcome = { status: "finished", summary: "s", remaining: "", question: "", missing: "", checks: [], testFirst: [] } as unknown as S.ExecOutcome;
  const record = { version: 2, phase: 1, round: 1, corrections: [{ id: "W1-R1-1", round: 1, outcome: { kind: "trivial", change: "c", commit: "abc" } }] } as unknown as S.InPlaceCorrectionFile;
  const texts = [
    prompts.correctionScopeReviewRule,
    prompts.CORRECTION_SCOPE_RESPONSE_RULE,
    respondText,
    prompts.inPlaceCorrectionPrompt(TEST_ROOT, 1, 1, collected as never, [], outcome, S.NO_STEP_CHECKS),
    prompts.IN_PLACE_RULE,
    prompts.batchReviewPrompt(TEST_ROOT, 1, 2, record, ""),
  ];
  for (const text of texts) {
    assert.ok(!text.includes('"check"'), text);
    assert.ok(!text.includes("was not run or its result was not reported"), text);
  }
  for (const rule of [prompts.correctionScopeReviewRule, prompts.CORRECTION_SCOPE_RESPONSE_RULE]) assert.match(rule, /one of three kinds/);
});

test("issue #300: the without-review sentence names a records-only batch made without review and the batch reviewed alone", () => {
  assert.match(prompts.WITHOUT_REVIEW_SENTENCE, /a batch whose corrections are all "records" corrections/);
  assert.match(prompts.WITHOUT_REVIEW_SENTENCE, /one request over the batch alone/);
});
