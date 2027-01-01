// Issue #232: the rule that keeps accepted corrections and the check that holds a response to it come from one source,
// and one test exercises both, as test/stepCheckRule.test.ts does for the step checks.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pathOf, recordPath } from "../src/artifacts.ts";
import { appendUserDecision } from "../src/issueLog.ts";
import * as K from "../src/keptCorrections.ts";
import * as prompts from "../src/prompts.ts";
import * as S from "../src/schema.ts";
import type { LogEntry } from "../src/schema.ts";
import { TEST_ROOT } from "./helpers.ts";
import { Result } from "effect";

const logs = {
  plan: pathOf({ kind: "log", subject: { plan: 1 } }),
  questions: pathOf({ kind: "log", subject: "questions" }),
  terms: pathOf({ kind: "log", subject: "terms" }),
  decision: pathOf({ kind: "log", subject: { decision: 1 } }),
};
const count = (text: string, part: string) => text.split(part).length - 1;

test("the four responses that rewrite their file carry the rule once, naming the log their loop reads", () => {
  const responds = {
    plan: prompts.planRespondPrompt(TEST_ROOT, 1, 2, S.NO_STEP_CHECKS),
    questions: prompts.questionRespondPrompt(TEST_ROOT, 2),
    terms: prompts.termsRespondPrompt(TEST_ROOT, 2),
    decision: prompts.decisionRespondPrompt(TEST_ROOT, 1, 2),
  };
  for (const [subject, text] of Object.entries(responds)) {
    const rule = prompts.keepCorrectionsRule(TEST_ROOT, logs[subject as keyof typeof logs]);
    assert.equal(count(text, rule), 1, subject);
    assert.ok(rule.includes(`${recordPath(TEST_ROOT, { kind: "log", subject: subject === "plan" ? { plan: 1 } : subject === "decision" ? { decision: 1 } : (subject as "questions" | "terms") })}`), subject);
  }
  for (const text of [prompts.requirementsRespondPrompt(TEST_ROOT, 2), prompts.planApplyDecisionsPrompt(TEST_ROOT, S.NO_STEP_CHECKS)]) assert.ok(!text.includes(prompts.KEEP_CORRECTIONS_SENTENCES.correctionMissing));
  const applies = { plan: prompts.planApplyDecisionsPrompt(TEST_ROOT, S.NO_STEP_CHECKS, 1), questions: prompts.questionApplyDecisionsPrompt(TEST_ROOT), terms: prompts.termsApplyDecisionsPrompt(TEST_ROOT), decision: prompts.decisionApplyDecisionsPrompt(TEST_ROOT, 1) };
  for (const [subject, text] of Object.entries(applies)) assert.equal(count(text, prompts.keepCorrectionsApplyRule(TEST_ROOT, logs[subject as keyof typeof logs])), 1, subject);
  assert.ok(prompts.correctivePrompt(TEST_ROOT, "plan.json", 1, ["P1-R1-1"]).includes(S.CORRECTION_PASSAGES_FIELD));
  assert.ok(prompts.planReviewPrompt(TEST_ROOT, 1, 1, false, S.NO_STEP_CHECKS, "continued").includes(S.KEPT_PASSAGES_FIELD));
});

test("the rule names both fields and has one sentence for every kind of problem the check reports", () => {
  const rule = prompts.keepCorrectionsRule(TEST_ROOT, logs.plan);
  assert.ok(rule.includes(S.CORRECTION_PASSAGES_FIELD) && rule.includes(S.KEPT_PASSAGES_FIELD));
  for (const kind of prompts.KEPT_CORRECTION_PROBLEM_KINDS) assert.equal(count(rule, prompts.KEEP_CORRECTIONS_SENTENCES[kind]), 1, kind);
});

const baseline = [{ id: "P1-R1-1", passages: ["retry twice"] }];
const restatable = new Set(["P1-R1-1"]);
const accepted = (id: string) => ({ id: id as S.IssueId, action: "accepted" as const, reverses: null });
const rejected = (id: string, reverses: string | null) => ({ id: id as S.IssueId, action: "rejected" as const, reverses: reverses as S.IssueId | null });
/** A reply built as the rule describes passes; a reply that breaks one sentence gives that sentence's kind. */
const cases: readonly [string, K.KeptCorrectionsInput, readonly (typeof prompts.KEPT_CORRECTION_PROBLEM_KINDS)[number][]][] = [
  ["kept, reflowed", { baseline, restatable, dispositions: [accepted("P1-R2-1")], entries: [{ id: "P1-R2-1", passages: ["log each try"] }], texts: ["retry\n twice, and log each  try"] }, []],
  ["restated", { baseline, restatable, dispositions: [], entries: [{ id: "P1-R1-1", passages: ["make two retry attempts"] }], texts: ["make two retry attempts"] }, []],
  ["reversed", { baseline, restatable, dispositions: [rejected("P1-R2-1", "P1-R1-1")], entries: [], texts: [""] }, []],
  ["no entry for an accepted issue", { baseline: [], restatable, dispositions: [accepted("P1-R2-1")], entries: [], texts: [] }, ["entryMissing"]],
  ["two entries", { baseline: [], restatable, dispositions: [accepted("P1-R2-1")], entries: [{ id: "P1-R2-1", passages: [] }, { id: "P1-R2-1", passages: [] }], texts: [] }, ["entryDuplicate"]],
  ["an entry for an issue not accepted", { baseline: [], restatable, dispositions: [rejected("P1-R2-1", null)], entries: [{ id: "P1-R2-1", passages: [] }], texts: [] }, ["entryNotAccepted"]],
  ["a blank passage", { baseline: [], restatable, dispositions: [accepted("P1-R2-1")], entries: [{ id: "P1-R2-1", passages: [" "] }], texts: [] }, ["passageBlank"]],
  ["a passage not in the file", { baseline: [], restatable, dispositions: [accepted("P1-R2-1")], entries: [{ id: "P1-R2-1", passages: ["absent"] }], texts: ["present"] }, ["passageNotInReply"]],
  ["a correction dropped", { baseline, restatable, dispositions: [], entries: [], texts: ["rewritten"] }, ["correctionMissing"]],
  ["a reversal of its own id does not count", { baseline, restatable, dispositions: [rejected("P1-R1-1", null)], entries: [], texts: ["rewritten"] }, ["correctionMissing"]],
];

test("a reply as the rule describes passes the check, and one that breaks a sentence gives that sentence's kind", () => {
  for (const [name, input, kinds] of cases) assert.deepEqual(K.keptCorrectionProblems(input).map((p) => p.kind), kinds, name);
});

test("for every kind, the repair prompt names the problem's id and passage, with its sentence", () => {
  for (const kind of prompts.KEPT_CORRECTION_PROBLEM_KINDS) {
    const problem = { kind, id: "P1-R7-3", passage: kind === "passageNotInReply" || kind === "correctionMissing" ? "the passage" : "" };
    const repair = prompts.keptCorrectionsRepairPrompt([problem], []);
    assert.ok(repair.includes(problem.id), `${kind}: ${repair}`);
    if (problem.passage !== "") assert.ok(repair.includes(problem.passage), kind);
    assert.ok(repair.includes(prompts.KEEP_CORRECTIONS_SENTENCES[kind]), kind);
  }
});

// Issue #309: the rule says what the check does once its repair turn is spent, and the check does it.
test("the rule says a reply still missing a recorded passage is accepted with no passage for that correction, as the check does", () => {
  const rule = prompts.keepCorrectionsRule(TEST_ROOT, logs.plan);
  assert.equal(count(rule, prompts.KEPT_CORRECTIONS_UNKEPT_SENTENCE), 1, rule);
  const check = K.keptCorrectionsValidation<{ text: string; entries: readonly S.CorrectionPassages[] }>(
    { baseline, restatable, dispositionsOf: () => [] },
    (r) => [r.text],
    (r) => r.entries,
    (r, entries) => ({ ...r, entries }),
  );
  const failed = check({ text: "rewritten", entries: [] });
  assert.ok(Result.isFailure(failed) && failed.failure.budget === "keptCorrections");
  if (Result.isFailure(failed) && failed.failure.budget === "keptCorrections") assert.deepEqual(failed.failure.accept.value.entries, [{ id: baseline[0]!.id, passages: [] }]);
});

// Work review 1 of issue #232 (W1-R1-1): the rules name only the entries the check reads, the current entries of this review.
test("both rules state the scope the check reads, once each, and never ask for every entry of the log", () => {
  for (const rule of [prompts.keepCorrectionsRule(TEST_ROOT, logs.plan), prompts.keepCorrectionsApplyRule(TEST_ROOT, logs.plan)]) {
    assert.equal(count(rule, prompts.KEPT_CORRECTIONS_SCOPE_SENTENCE), 1, rule);
    assert.ok(!rule.includes("every entry of the log"), rule);
  }
});

const kept = (phase: number) =>
  ({ id: "P1-R1-1" as S.IssueId, phase, round: 1, source: "review", severity: "major", location: "l", problem: "p", evidence: "e", action: "accepted", rationale: "r", duplicate_of: null, reverses: null, reviewer_position: null, planner_position: null, resolution: null, investigations: [], superseded: false, file_change: null, task_dispute: false, work_effects: null, kept_passages: ["retry twice"] }) as LogEntry;
const missingOf = (log: readonly LogEntry[], phase: number) =>
  K.keptCorrectionProblems({ baseline: K.keptBaselineOf(log, phase), restatable: K.restatable(log, phase), dispositions: [], entries: [], texts: ["rewritten"] }).filter((p) => p.kind === "correctionMissing");

test("the scope the sentence states is the check's: a user's decision and an earlier review end the protection", () => {
  const decided = appendUserDecision([kept(1)], "P1-R1-1" as S.IssueId, "do it another way", 1, 2);
  assert.deepEqual(K.keptBaselineOf(decided, 1), []);
  assert.deepEqual(missingOf(decided, 1), []);
  assert.deepEqual(missingOf([kept(1)], 2), []);
  assert.equal(missingOf([kept(1)], 1).length, 1);
});

// Issue #286: for each passage not found, the repair prompt names the closest text of the file the reply returns.
const context285 = "Interloq copies the whole diff of the change (the list of every line the execution added or removed, kept in the file `changes.diff`).";
const misquote285 = "the diff of the change (the list of every line the execution added or removed, kept in the file";
const whole285 = "the whole diff of the change (the list of every line the execution added or removed, kept in the file";

test("the repair prompt of run #285's misquote names the context's text with \"whole\" and how to use it", () => {
  const problem = { kind: "passageNotInReply" as const, id: "Q-R1-3", passage: misquote285 };
  const repair = prompts.keptCorrectionsRepairPrompt([problem], [context285]);
  assert.ok(repair.includes(JSON.stringify(whole285)), repair);
  assert.ok(repair.includes(prompts.CLOSEST_TEXT_SENTENCE), repair);
});

test("a missing passage that resembles nothing is said to resemble no text of the file", () => {
  const repair = prompts.keptCorrectionsRepairPrompt([{ kind: "correctionMissing", id: "P1-R1-1", passage: "retry twice" }], ["The call fails at once."]);
  assert.ok(repair.includes("no text of the file resembles it"), repair);
  assert.ok(repair.includes(prompts.CLOSEST_TEXT_SENTENCE), repair);
});

// Issue #297: run #285's misquote is now within its allowance and taken from the file, so this case misquotes further.
const farMisquote285 = "the diff of a change (the list of each line the execution added or removed, kept in the file";

test("a reply refused for a misquote, repaired by copying the first named text, passes the check", () => {
  const validation = K.keptCorrectionsValidation<{ passage: string }>(
    { baseline: [], restatable: new Set(), dispositionsOf: () => [accepted("Q-R1-3")] },
    () => [context285],
    (r) => [{ id: "Q-R1-3", passages: [r.passage] }],
    (r, entries) => ({ passage: entries[0]!.passages[0]! }),
  );
  const refused = validation({ passage: farMisquote285 });
  assert.ok(Result.isFailure(refused));
  const named = /the closest texts? of the file(?:, equally close,)? (?:is|are) ("(?:[^"\\]|\\.)*")/u.exec(refused.failure.repair);
  assert.ok(named !== null, refused.failure.repair);
  assert.ok(Result.isSuccess(validation({ passage: JSON.parse(named[1]!) as string })));
});

// Issue #297: the rule still asks for passages verbatim, and the check takes a passage within its allowance from the file
// with the note passageReplacedNote gives, while one beyond it gets the repair prompt the check derives.
test("a passage within its allowance passes with its note; one beyond it gets the repair prompt", () => {
  assert.ok(prompts.KEEP_CORRECTIONS_SENTENCES.passageNotInReply.includes("verbatim"));
  const step = "The call is retried twice with a backoff of five seconds between the tries.";
  const near = step.replace("five", "fiwe");
  const far = "The token is loaded from a file on the disk every single time.";
  const validation = K.keptCorrectionsValidation<{ passage: string }>(
    { baseline: [], restatable: new Set(), dispositionsOf: () => [accepted("P1-R1-1")] },
    () => [step],
    (r) => [{ id: "P1-R1-1", passages: [r.passage] }],
    (r, entries) => ({ passage: entries[0]!.passages[0]! }),
  );
  const ok = validation({ passage: near });
  assert.ok(Result.isSuccess(ok));
  assert.deepEqual(ok.success, { value: { passage: step }, notes: [prompts.passageReplacedNote({ kind: "named", id: "P1-R1-1", named: near, kept: step, edits: 1 })] });
  assert.ok(ok.success.notes[0]!.includes(prompts.PASSAGE_TAKEN_HEADING));
  const refused = validation({ passage: far });
  assert.ok(Result.isFailure(refused));
  assert.equal(refused.failure.repair, prompts.keptCorrectionsRepairPrompt([{ kind: "passageNotInReply", id: "P1-R1-1", passage: far }], [step]));
});

// Issue #308: a passage recorded earlier in the loop is held to the same tolerance; the rule still asks for it verbatim,
// and the named note keeps its wording.
test("a recorded passage within its allowance passes with the recorded note; one beyond it gets the repair prompt", () => {
  assert.ok(prompts.KEEP_CORRECTIONS_SENTENCES.correctionMissing.includes("verbatim"));
  const step = "The call is retried twice with a backoff of five seconds between the tries.";
  const near = step.replace("five", "fiwe");
  const far = "The token is loaded from a file on the disk every single time.";
  const validation = K.keptCorrectionsValidation<{ text: string; entries: readonly S.CorrectionPassages[] }>(
    { baseline: [{ id: "P1-R1-1", passages: [step] }], restatable: new Set(["P1-R1-1"]), dispositionsOf: () => [] },
    (r) => [r.text],
    (r) => r.entries,
    (r, entries) => ({ ...r, entries }),
  );
  const ok = validation({ text: near, entries: [] });
  assert.ok(Result.isSuccess(ok));
  assert.deepEqual(ok.success, {
    value: { text: near, entries: [{ id: "P1-R1-1", passages: [near] }] },
    notes: [prompts.passageReplacedNote({ kind: "recorded", id: "P1-R1-1", recorded: step, kept: near, edits: 1 })],
  });
  assert.ok(ok.success.notes[0]!.includes(prompts.PASSAGE_TAKEN_HEADING));
  const refused = validation({ text: far, entries: [] });
  assert.ok(Result.isFailure(refused));
  assert.equal(refused.failure.repair, prompts.keptCorrectionsRepairPrompt([{ kind: "correctionMissing", id: "P1-R1-1", passage: step }], [far]));
});

test("the note of a named passage keeps its wording", () => {
  assert.equal(
    prompts.passageReplacedNote({ kind: "named", id: "P1-R1-1", named: "a b", kept: "a c", edits: 1 }),
    "**Passage taken from the file:** The implementer named `a b` for P1-R1-1; the file holds `a c`, 1 character apart, which is recorded as the passage the correction is kept by.\n\n",
  );
});
