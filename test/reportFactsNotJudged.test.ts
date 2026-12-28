// Issue #298: the code review does not judge whether the execution's report records a fact a step asked it to record,
// so every part of it, the batch request and the response say so, from one source.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Result } from "effect";
import * as prompts from "../src/prompts.ts";
import * as S from "../src/schema.ts";
import { TEST_ROOT, workExecution } from "./helpers.ts";

const stage: prompts.ReviewPart = { _tag: "Stage", number: 1, title: "the work", steps: [{ id: "S1", label: "Change a.txt", text: "Change a.txt. Record in the execution's report the reference files read.", record: null }] };
const parts: readonly prompts.ReviewPart[] = [{ _tag: "Whole" }, stage];
const occurrences = (text: string, sentence: string): number => text.split(sentence).length - 1;
const record: S.InPlaceCorrectionFile = { version: 2, phase: 1, round: 2, corrections: [{ id: "W1-R1-2", round: 1, outcome: { kind: "trivial", change: "the typo corrected", commit: "abc1234" } }] };
const checks: S.StepChecks = Result.getOrThrow(S.stepChecksOf({ checkCommands: [], suiteCommand: "npm test", endToEndCommand: null }));
const guard = (...sentences: readonly string[]): void => { for (const s of sentences) assert.ok(s.length > 0); };

test("(a) the clauses differ from the step checks' and both scope rules carry the sentence", () => {
  guard(prompts.REPORT_FACTS_NOT_JUDGED, prompts.REPORT_FACTS_REVIEW_CLAUSE, prompts.REPORT_FACTS_RESPONSE_CLAUSE);
  assert.notEqual(prompts.REPORT_FACTS_RESPONSE_CLAUSE, prompts.STEP_CHECKS_RESPONSE_CLAUSE);
  assert.notEqual(prompts.REPORT_FACTS_REVIEW_CLAUSE, prompts.STEP_CHECKS_REVIEW_CLAUSE);
  for (const clause of [prompts.REPORT_FACTS_REVIEW_CLAUSE, prompts.REPORT_FACTS_RESPONSE_CLAUSE]) assert.ok(clause.includes("the execution's report lacks a fact"));
  assert.ok(prompts.REPORT_FACTS_REVIEW_CLAUSE.includes('state its work_effect as { "kind": "none" }'));
  assert.ok(prompts.REPORT_FACTS_RESPONSE_CLAUSE.includes("no_change_needed"));
  assert.ok(prompts.REPORT_FACTS_RESPONSE_CLAUSE.includes('state your work_effect as { "kind": "none" }'));
  assert.ok(prompts.correctionScopeReviewRule.includes(prompts.REPORT_FACTS_NOT_JUDGED));
  assert.ok(prompts.CORRECTION_SCOPE_RESPONSE_RULE.includes(prompts.REPORT_FACTS_NOT_JUDGED));
});

test("(b) every part of the code review and the batch request state the sentence and the review clause once", () => {
  guard(prompts.REPORT_FACTS_NOT_JUDGED, prompts.REPORT_FACTS_REVIEW_CLAUSE);
  const texts: (readonly [string, string])[] = [];
  for (const part of parts) for (const [round, thread] of [[1, "continued"], [2, "new"]] as const) for (const detail of ["embedded", "byReference"] as const) {
    texts.push([`${part._tag} round ${round} ${detail}`, prompts.workReviewPrompt(TEST_ROOT, 1, round, false, thread, part, null, detail)]);
  }
  texts.push(["batch", prompts.batchReviewPrompt(TEST_ROOT, 1, 3, record, "diff --git a/a.md b/a.md\n+a\n")]);
  for (const [label, text] of texts) {
    assert.equal(occurrences(text, prompts.REPORT_FACTS_NOT_JUDGED), 1, label);
    assert.equal(occurrences(text, prompts.REPORT_FACTS_REVIEW_CLAUSE), 1, label);
  }
});

test("(c) the response states the response clause once, and each rule carries its own clause alone", () => {
  guard(prompts.REPORT_FACTS_RESPONSE_CLAUSE, prompts.REPORT_FACTS_REVIEW_CLAUSE);
  const context = { review: { issues: [] }, log: [], records: { changes: "", requirements: null, decisions: "" } };
  const respond = prompts.workRespondPrompt(TEST_ROOT, 1, 1, context, workExecution, "t");
  assert.equal(occurrences(respond, prompts.REPORT_FACTS_RESPONSE_CLAUSE), 1);
  assert.equal(occurrences(respond, prompts.STEP_CHECKS_RESPONSE_CLAUSE), 1);
  assert.ok(prompts.CORRECTION_SCOPE_RESPONSE_RULE.includes(prompts.REPORT_FACTS_RESPONSE_CLAUSE));
  assert.ok(!prompts.CORRECTION_SCOPE_RESPONSE_RULE.includes(prompts.REPORT_FACTS_REVIEW_CLAUSE));
  assert.ok(prompts.correctionScopeReviewRule.includes(prompts.REPORT_FACTS_REVIEW_CLAUSE));
  assert.ok(!prompts.correctionScopeReviewRule.includes(prompts.REPORT_FACTS_RESPONSE_CLAUSE));
});

test("(d) the plan review and its response carry none of the code review's clauses", () => {
  guard(prompts.REPORT_FACTS_NOT_JUDGED, prompts.REPORT_FACTS_REVIEW_CLAUSE, prompts.REPORT_FACTS_RESPONSE_CLAUSE);
  for (const text of [prompts.planReviewPrompt(TEST_ROOT, 1, 1, false, checks, "continued"), prompts.planRespondPrompt(TEST_ROOT, 1, 1, checks)]) {
    for (const s of [prompts.REPORT_FACTS_NOT_JUDGED, prompts.REPORT_FACTS_REVIEW_CLAUSE, prompts.REPORT_FACTS_RESPONSE_CLAUSE]) assert.ok(!text.includes(s));
  }
});
