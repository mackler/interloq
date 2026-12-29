import assert from "node:assert/strict";
import { test } from "node:test";
import { Result } from "effect";
import { amendmentValidation, amendmentValidationWith, DRAFT_CHARACTER_LIMIT, quoterOf, type Quoter, type RecurringCorrections } from "../src/amendment.ts";
import { AMENDMENT_DECISIONS_QUOTE_SENTENCE, amendmentApplyDecisionsPrompt, amendmentDraftPrompt, amendmentRespondPrompt, amendmentReviewPrompt, NO_PROJECT_QUOTES, QUESTION_RULES } from "../src/prompts.ts";
import { bothValidations, userQuestionsValidation, type Validation } from "../src/review.ts";
import type * as S from "../src/schema.ts";
import { TEST_ROOT } from "./helpers.ts";

// Issue #296: the draft's prompt and the validation of its reply, in one test (the rules for changes).
const recurring: RecurringCorrections = { corrections: [{ id: "W2-R1-1", review: 2, cycle: 1, problem: "a defect", rationale: "accepted" }] };
const draftOf = (rule: S.AmendedRule, reason = "It failed."): S.AmendmentReply => ({ draft: { rule, reason, decided_behaviors: ["behavior 7"] } });
const validate = amendmentValidation<S.AmendmentReply>(null);
const kinds = (r: ReturnType<typeof validate>): readonly string[] => (Result.isFailure(r) ? (r.failure.error as unknown as { problems: readonly { kind: string }[] }).problems.map((p) => p.kind) : []);

test("the draft prompt names the rule forms the validation accepts, and the validation accepts and refuses accordingly", () => {
  const prompt = amendmentDraftPrompt(TEST_ROOT, recurring, "/opt/interloq", true);
  assert.match(prompt, /\/opt\/interloq\/src\/prompts\.ts/);
  assert.match(prompt, /\/opt\/interloq\/CLAUDE\.md/);
  assert.match(prompt, /QUESTION_RULES\.<id>/);
  assert.match(prompt, /W2-R1-1/);
  const questionRule = `QUESTION_RULES.${QUESTION_RULES[0]!.id}`;
  for (const name of ["TEST_FIRST_RULE", questionRule]) assert.ok(Result.isSuccess(validate(draftOf({ kind: "existing", name, amended_wording: "New words." }))), name);
  assert.ok(Result.isSuccess(validate(draftOf({ kind: "none", new_rule: "A rule that should exist." }))));
  const unknown = validate(draftOf({ kind: "existing", name: "NO_SUCH_RULE", amended_wording: "w" }));
  assert.deepEqual(kinds(unknown), ["unknownRule"]);
  assert.ok(Result.isFailure(unknown) && unknown.failure.repair.includes("NO_SUCH_RULE") && unknown.failure.budget === "shared");
  assert.deepEqual(kinds(validate(draftOf({ kind: "none", new_rule: "r" }, "  "))), ["blank"]);
});

test("a draft rendered past the limit is refused, by its text and by many short behaviors alike", () => {
  const long = validate({ draft: { rule: { kind: "none", new_rule: "x".repeat(DRAFT_CHARACTER_LIMIT + 1) }, reason: "r", decided_behaviors: [] } });
  assert.deepEqual(kinds(long), ["tooLong"]);
  const many = validate({ draft: { rule: { kind: "none", new_rule: "r" }, reason: "r", decided_behaviors: Array.from({ length: 10_000 }, () => "b") } });
  assert.deepEqual(kinds(many), ["tooLong"]);
});

test("with the project's records as sources, a reason copying eight of their words is refused", () => {
  const source = "the retention period of the ledger entries must be ninety days exactly";
  const quoting = amendmentValidation<S.AmendmentReply>([source]);
  assert.deepEqual(kinds(quoting(draftOf({ kind: "none", new_rule: "A rule." }, "Because THE retention  period of the ledger entries must be kept."))), ["quotesProject"]);
  assert.ok(Result.isSuccess(quoting(draftOf({ kind: "none", new_rule: "A rule." }, "Because the retention period of seven words."))));
});

test("an accepted response keeps its dispositions and questions, composed with the questions' validation", () => {
  const both: Validation<S.AmendmentResponse> = bothValidations(userQuestionsValidation<S.AmendmentResponse>(), amendmentValidation<S.AmendmentResponse>(null));
  const response: S.AmendmentResponse = {
    dispositions: [{ id: "A-R1-1", action: "accepted", rationale: "yes", duplicate_of: "", reverses: "", concern: "", remedy: "", resolution: null }],
    self_corrections: [],
    reviewer_feedback: "",
    questions_for_user: [],
    draft: draftOf({ kind: "none", new_rule: "r" }).draft,
  };
  const result = both(response);
  assert.ok(Result.isSuccess(result));
  assert.deepEqual(result.success.value, response);
});

test("the review and response prompts of another project forbid quoting its records, and Interloq's own do not", () => {
  const thread = "continued" as const;
  const quotes = /quot/;
  assert.match(amendmentReviewPrompt(TEST_ROOT, 1, thread, false, "/opt/interloq"), quotes);
  assert.match(amendmentRespondPrompt(TEST_ROOT, 1, false), quotes);
  assert.doesNotMatch(amendmentReviewPrompt(TEST_ROOT, 1, thread, true, "/opt/interloq"), /nothing of the project's/);
  assert.doesNotMatch(amendmentRespondPrompt(TEST_ROOT, 1, true), /nothing of the project's/);
  assert.match(amendmentReviewPrompt(TEST_ROOT, 1, thread, true, "/opt/interloq"), /A-R1-/);
});

test("a rule name padded with whitespace is refused as given, for the drafting reply, a response and an applied decision", () => {
  for (const name of ["\nTEST_FIRST_RULE\n", " TEST_FIRST_RULE"]) {
    const d = draftOf({ kind: "existing", name, amended_wording: "w" }).draft;
    const response: S.AmendmentResponse = { dispositions: [], self_corrections: [], reviewer_feedback: "", questions_for_user: [], draft: d };
    const results = [amendmentValidation<S.AmendmentReply>(null)({ draft: d }), amendmentValidation<S.AmendmentResponse>(null)(response), amendmentValidation<S.AmendmentApplied>(null)({ draft: d })];
    for (const r of results) {
      assert.deepEqual(kinds(r), ["unknownRule"], JSON.stringify(name));
      assert.ok(Result.isFailure(r) && r.failure.repair.includes(name), JSON.stringify(name));
    }
  }
});

test("every review prompt of the amendment names Interloq's installed rules and decided behaviors", () => {
  for (const own of [true, false])
    for (const [round, thread] of [[1, "continued"], [2, "continued"], [3, "new"]] as const) {
      const prompt = amendmentReviewPrompt(TEST_ROOT, round, thread, own, "/opt/interloq");
      assert.ok(prompt.includes("/opt/interloq/src/prompts.ts"), `${round} ${thread} ${own}`);
      assert.ok(prompt.includes("/opt/interloq/CLAUDE.md"), `${round} ${thread} ${own}`);
    }
});

test("code review 2 (W2-R3-1): each of the four prompts states the quotation rule in another project and none in Interloq's own", () => {
  const thread = "continued" as const;
  const prompts = (own: boolean) => [amendmentDraftPrompt(TEST_ROOT, recurring, "/opt/interloq", own), amendmentReviewPrompt(TEST_ROOT, 1, thread, own, "/opt/interloq"), amendmentRespondPrompt(TEST_ROOT, 1, own), amendmentApplyDecisionsPrompt(TEST_ROOT, own)];
  for (const p of prompts(false)) assert.ok(p.includes(NO_PROJECT_QUOTES), p);
  for (const p of prompts(true)) assert.ok(!p.includes(NO_PROJECT_QUOTES), p);
  assert.ok(amendmentApplyDecisionsPrompt(TEST_ROOT, false).includes(AMENDMENT_DECISIONS_QUOTE_SENTENCE));
  assert.ok(!amendmentApplyDecisionsPrompt(TEST_ROOT, true).includes(AMENDMENT_DECISIONS_QUOTE_SENTENCE));
});

test("code review 2 (W2-R3-1-1): the repair prompt names the quotation rule only where the validation checks quotation", () => {
  const repairOf = (r: ReturnType<typeof validate>) => (Result.isFailure(r) ? r.failure.repair : "");
  const source = "one two three four five six seven eight nine ten";
  assert.doesNotMatch(repairOf(validate(draftOf({ kind: "existing", name: "TEST_FIRST_RULE", amended_wording: "w" }, " "))), /Quote nothing/);
  const quoting = amendmentValidation<S.AmendmentReply>([source]);
  assert.match(repairOf(quoting(draftOf({ kind: "existing", name: "TEST_FIRST_RULE", amended_wording: "w" }, source))), /Quote nothing/);
});

test("code review 6 (W6-R1-7-1): one quoter, built once, serves the response's and the application's validations", () => {
  const phrase = "the retention period of the ledger entries must be ninety days exactly";
  const asked: string[] = [];
  const built = quoterOf([phrase]);
  const recording: Quoter = (text) => {
    asked.push(text);
    return built(text);
  };
  const copying = `Because ${phrase}.`;
  const draft = draftOf({ kind: "none", new_rule: "A rule." }, copying).draft;
  const response: S.AmendmentResponse = { dispositions: [], self_corrections: [], reviewer_feedback: "", questions_for_user: [], draft };
  const responded = amendmentValidationWith<S.AmendmentResponse>(recording)(response);
  const applied = amendmentValidationWith<S.AmendmentApplied>(recording)({ draft });
  assert.deepEqual(kinds(responded as ReturnType<typeof validate>), ["quotesProject"]);
  assert.deepEqual(kinds(applied as ReturnType<typeof validate>), ["quotesProject"]);
  assert.equal(asked.filter((t) => t === copying).length, 2);
  const own = amendmentValidationWith<S.AmendmentReply>(null);
  assert.ok(Result.isSuccess(own(draftOf({ kind: "none", new_rule: "A rule." }, copying))));
  const blank = own(draftOf({ kind: "none", new_rule: "A rule." }, " "));
  assert.ok(Result.isFailure(blank));
  assert.doesNotMatch(blank.failure.repair, /Quote nothing/);
});
