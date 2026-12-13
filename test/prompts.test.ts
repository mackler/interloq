import { NO_STEP_CHECKS } from "../src/schema.ts";
import { COMPLETED, ENDINGS, HALTED, SENT_BACK_PARKED } from "./endingFixtures.ts";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { test } from "node:test";
import fc from "fast-check";
import { Result, Schema } from "effect";
import { planReviewPrompt, questionReviewPrompt } from "../src/prompts.ts";
import * as prompts from "../src/prompts.ts";
import { blocksMarkdown } from "../src/pieces.ts";
import { attachedOf } from "../src/question.ts";
import { EARLIER_ROOT, para, plain, workExecution , TEST_ROOT } from "./helpers.ts";
/** A tool's input as conversation.md records it (S34): its blocks as Markdown, without the heading. */
const inputLines = (input: unknown): string => blocksMarkdown(prompts.toolInputBlocks(input));
import { appendRound } from "../src/issueLog.ts";
import type { IssueId } from "../src/round.ts";
import * as S from "../src/schema.ts";

// Decision Q5: the prompts describe the version-2 issue log (an object with entries; three sources; null references).
test("the log rules name the entries list, the three sources and null references", () => {
  for (const text of [planReviewPrompt(TEST_ROOT, 1, 1, false, NO_STEP_CHECKS, "continued"), questionReviewPrompt(TEST_ROOT, 1, "continued")]) {
    assert.match(text, /'entries'/);
    assert.match(text, /source 'review'/);
    assert.match(text, /source 'self_correction'/);
    assert.match(text, /source 'user'/);
    assert.match(text, /duplicate_of .*null|null .*duplicate_of/);
  }
});

// Issue #31 (the seam of S7): every key the log rules name for the measurement is a key of an entry appendRound writes,
// and the rules name the field by the schema's constant. The rules are in round 1's prompt; later rounds refer to them in the same thread.
test("the log rules explain file_change with the keys the log entries carry", () => {
  const [entry] = appendRound([], { phase: 1, round: 1, review: { issues: [{ id: "P1-R1-1" as IssueId, severity: "major", location: "l", problem: "p", evidence: "e", workEffect: null, position: null, correctionScope: null }] }, dispositions: [{ id: "P1-R1-1" as IssueId, action: "accepted", rationale: "r", duplicateOf: null, reverses: null, taskDispute: false, workEffect: null, position: null, resolution: null, correctionScope: null }], selfCorrections: [], notes: [], reviewerFeedback: "", questionsForUser: [], correctionPassages: [] }, { changed: true, added: 1, removed: 0 });
  const serialized = JSON.parse(JSON.stringify(entry)) as Record<string, Record<string, unknown>>;
  for (const text of [planReviewPrompt(TEST_ROOT, 1, 1, false, NO_STEP_CHECKS, "continued"), questionReviewPrompt(TEST_ROOT, 1, "continued"), prompts.requirementsReviewPrompt(TEST_ROOT, 1, "continued"), prompts.decisionReviewPrompt(TEST_ROOT, "f", 1, 1, "continued"), prompts.workReviewPrompt(TEST_ROOT, 1, 1, true, "continued", { _tag: "Whole" }, null)]) {
    assert.ok(text.includes(`${S.FILE_CHANGE_FIELD}:`), "the rules do not explain the field");
    for (const key of ["changed", "added", "removed"]) {
      assert.match(text, new RegExp(`\\b${key}\\b`));
      assert.ok(key in serialized[S.FILE_CHANGE_FIELD]!, `the entry lacks ${key}`);
    }
  }
});

// S16 and S18: the clarification asks for a question's parts in current_question under the rules of every question; an
// agreed question of questions.json is named by its id alone, since the program shows it as it was reviewed.
test("the clarification prompts ask for the current question's parts under the rules, and for an agreed question its id alone", () => {
  const texts = [prompts.clarificationTurnOpenPrompt(TEST_ROOT), prompts.followUpClarificationPrompt(TEST_ROOT, "plan-review/requirements-review/review-1.json", [{ id: "G-R1-1", kind: "unresolved" }])];
  for (const text of texts) {
    assert.ok(text.includes(prompts.questionWritingRules()));
    assert.match(text, /For an agreed question of plan-review\/runs\/[^/\s]+\/questions\.json, give only its id/);
    assert.match(text, /For any other question, give its context, its history, its text, its explanations and its options/);
    assert.doesNotMatch(text, /show each proposed answer on its own line/);
  }
});

// Plan step 2.6: the prompts of the work review and the revision of the plan after an execution phase.
test("the work review prompt names the change record, the plan, the requirements, the log and the ids", () => {
  const first = prompts.workReviewPrompt(TEST_ROOT, 2, 1, true, "continued", { _tag: "Whole" }, null);
  assert.match(first, /plan-review\/runs\/[^/\s]+\/work-review-2\/changes\.diff/);
  assert.match(first, /plan-review\/runs\/[^/\s]+\/plan\.json/);
  assert.match(first, /plan-review\/runs\/[^/\s]+\/requirements\.md/);
  assert.match(first, /plan-review\/runs\/[^/\s]+\/work-review-log\.json/);
  assert.match(first, /W2-R1-1/);
  assert.match(first, /Missing work of a step with another status is not an issue/);
  assert.doesNotMatch(prompts.workReviewPrompt(TEST_ROOT, 2, 1, false, "continued", { _tag: "Whole" }, null), /requirements\.md/);
  const later = prompts.workReviewPrompt(TEST_ROOT, 2, 3, true, "continued", { _tag: "Whole" }, null);
  assert.match(later, /W2-R3-1/);
  assert.match(later, /changes\.diff has been rewritten/);
});

test("the work response prompt forbids any file change and defers the corrections", () => {
  const text = prompts.workRespondPrompt(TEST_ROOT, 2, 1, { review: { issues: [] }, log: [], records: { changes: "", requirements: null, decisions: "" } }, workExecution, "t");
  assert.match(text, /plan-review\/runs\/[^/\s]+\/work-review-2\/review-1\.json/);
  assert.match(text, /later execution phase after the plan has been revised/);
  assert.match(text, /Do not modify any file\./);
});

// Stage A, decision Q1: a read-only work response gets the review, its phase's log entries and the diff in the prompt.
test("the work response prompt carries the review, the log entries of its phase only, and the diff verbatim", () => {
  const review = { issues: [{ id: "W2-R2-1", severity: "major" as const, location: "src/a.ts:3", problem: "the parser drops the last line", evidence: "a.ts reads lines.slice(0, -1)", concern: "c", remedy: "r" }] };
  const entry = (phase: number, id: string) => ({ id, phase, round: 1, problem: `problem of ${id}`, rationale: `rationale of ${id}`, superseded: false, source: "review" as const, severity: "minor" as const, location: "x", evidence: "e", action: "rejected" as const, duplicate_of: null, reverses: null, reviewer_position: null, planner_position: null, resolution: null, investigations: [] });
  const log = [entry(1, "W1-R1-1"), entry(2, "W2-R1-1")] as unknown as Parameters<typeof prompts.workRespondPrompt>[3]["log"];
  const diff = "diff --git a/src/a.ts b/src/a.ts\n+const lines = text.split(\"\\n\");\n";
  const text = prompts.workRespondPrompt(TEST_ROOT, 2, 2, { review, log, records: { changes: diff, requirements: null, decisions: "" } }, workExecution, "t");
  assert.ok(text.includes("the parser drops the last line"), "the review");
  assert.ok(text.includes("rationale of W2-R1-1"), "the phase's log entry");
  assert.ok(!text.includes("W1-R1-1"), "another phase's log entry");
  assert.ok(text.includes(diff), "the diff, verbatim");
  assert.match(text, /Do not modify any file\./);
  assert.match(text, /cannot use any tool/);
});

test("the revision prompt after an execution phase names the stop and the work review's outcome", () => {
  const stopOnly = prompts.revisePlanAfterExecutionPrompt(TEST_ROOT, "t", false, 1, { _tag: "ExecutionEnded", stop: { _tag: "Answered" }, workReview: "converged" }, NO_STEP_CHECKS);
  assert.match(stopOnly, /^Execution phase 1 has ended\./);
  assert.match(stopOnly, /last entry of plan-review\/runs\/[^/\s]+\/user-decisions\.md/);
  assert.match(stopOnly, /Work review 1 found no issue in the work so far/);
  const revise = prompts.revisePlanAfterExecutionPrompt(TEST_ROOT, "t", false, 2, { _tag: "ExecutionEnded", stop: null, workReview: { revisedInRound: 3, made: [], pending: [] } }, NO_STEP_CHECKS);
  assert.doesNotMatch(revise, /last entry of plan-review\/runs\/[^/\s]+\/user-decisions\.md contains the user's input for this stop/);
  assert.match(revise, /Work review 2 ended after cycle 3/);
  assert.match(revise, /plan-review\/runs\/[^/\s]+\/work-review-2\/round-3\.json/);
  assert.match(revise, /plan-review\/runs\/[^/\s]+\/work-review-2\/round-1\.json/, "issue #252: every round of the collecting review");
  assert.match(revise, /Correct every issue accepted in those cycles/);
  // Issue #269, S20: with nothing made in place the revision is told nothing of corrections made in place.
  assert.doesNotMatch(revise, /in-place/);
  assert.doesNotMatch(revise, /made in place/);
  assert.match(revise, /plan-review\/runs\/[^/\s]+\/work-review-log\.json/);
  // S20 (W2-R1-1): the corrections still made at the review's end are named by id with their cycles, and no other.
  const made = prompts.revisePlanAfterExecutionPrompt(TEST_ROOT, "t", false, 2, { _tag: "ExecutionEnded", stop: null, workReview: { revisedInRound: 3, made: [{ id: "W1-R1-1", round: 2 }], pending: [] } }, NO_STEP_CHECKS);
  assert.ok(made.includes("W1-R1-1 (made at the end of cycle 2)"), made);
  assert.match(made, /were made in place in this review and not accepted again since/);
  assert.match(made, /plan-review\/runs\/[^/\s]+\/work-review-2\/in-place-\*\.json/);
  assert.match(made, /plan-review\/runs\/[^/\s]+\/execution-2\/report-amendment\.json/);
  assert.match(made, /do not make them again/);
  assert.match(made, /Every other issue accepted in those cycles, one accepted again after an earlier correction in place included, is corrected in this revision/);
  assert.ok(revise.includes(prompts.planIdRule(TEST_ROOT)));
  const both = prompts.revisePlanAfterExecutionPrompt(TEST_ROOT, "t", false, 1, { _tag: "ExecutionEnded", stop: { _tag: "Answered" }, workReview: { revisedInRound: 1, made: [], pending: [] } }, NO_STEP_CHECKS);
  assert.match(both, /user's input for this stop/);
  assert.match(both, /Work review 1 ended after cycle 1/);
  // Issue #269, S26 (W3-R1-S19-4): the corrections pending at the review's end are named by id with their cycles.
  const pending = prompts.revisePlanAfterExecutionPrompt(TEST_ROOT, "t", false, 2, { _tag: "ExecutionEnded", stop: null, workReview: { revisedInRound: 3, made: [], pending: [{ id: "W1-R3-1", round: 3 }] } }, NO_STEP_CHECKS);
  assert.ok(pending.includes("The accepted corrections W1-R3-1 (first accepted in cycle 3) are to be made in this revision."), pending);
  assert.doesNotMatch(revise, /are to be made in this revision/, "S26: no sentence where nothing is pending");
});

test("S26: every pending id and its cycle appear in the revision, and no made id in its pending sentence", () => {
  const ids = fc.uniqueArray(fc.integer({ min: 1, max: 40 }), { maxLength: 6 });
  fc.assert(fc.property(ids, ids, fc.integer({ min: 1, max: 9 }), (pendingNs, madeNs, cycle) => {
    const pending = pendingNs.map((n) => ({ id: `W2-R1-P${n}`, round: cycle }));
    const made = madeNs.map((n) => ({ id: `W2-R1-M${n}`, round: cycle }));
    const text = prompts.revisePlanAfterExecutionPrompt(TEST_ROOT, "t", false, 2, { _tag: "ExecutionEnded", stop: null, workReview: { revisedInRound: 3, made, pending } }, NO_STEP_CHECKS);
    for (const p of pending) assert.ok(text.includes(`${p.id} (first accepted in cycle ${p.round})`), text);
    const sentence = /The accepted corrections [^.]*? are to be made in this revision\./.exec(text)?.[0] ?? "";
    assert.equal(sentence !== "", pending.length > 0);
    for (const m of made) assert.ok(!sentence.includes(m.id));
  }), { numRuns: 100 });
});

// W2-R1-4: the page's help and notice texts live here, with the other texts the user reads.
test("the page's hint, notices, progress line and badge", () => {
  assert.equal(prompts.answerHint("line"), "Enter sends.");
  assert.equal(prompts.answerHint("message"), "Enter sends; Shift+Enter starts a new line.");
  assert.equal(prompts.draftWithdrawnNotice("my text"), "This question was answered in another tab; your unsent text was discarded: «my text»");
  assert.equal(prompts.SERVER_CLOSED_NOTICE, "The server has ended. The page reconnects when it is started again.");
  assert.equal(prompts.FELL_BEHIND_NOTICE, "This tab fell too far behind the run; it is reconnecting to receive it again.");
  assert.equal(prompts.NOTICES_LABEL, "Messages");
  assert.equal(prompts.DISMISS_NOTICE, "Dismiss");
  assert.equal(prompts.notSentNotice("answer", "ended"), "Your answer was not sent: the run has ended.");
  assert.equal(prompts.notSentNotice("stop", "ended"), "Stop was not sent: the run has ended.");
  assert.equal(prompts.notSentNotice("answer", "restarted"), "Your answer was not sent: the server has been restarted since.");
  assert.equal(prompts.notSentNotice("stop", "restarted"), "Stop was not sent: the server has been restarted since.");
  assert.equal(prompts.progressLine(null, null), "Progress: no phase has begun");
  assert.equal(prompts.progressLine("Planning 1", null), "Progress: Planning 1");
  assert.equal(prompts.progressLine("Planning 1", "cycle 2"), "Progress: Planning 1, cycle 2");
  assert.equal(prompts.progressLine("Gather Requirements — Clarification", "3 of 7 answered"), "Progress: Gather Requirements — Clarification, 3 of 7 answered");
  assert.equal(prompts.unseenBadge(3), "· 3 new");
});

// Defect B of docs/page-question-phase-defects.md: the notices of a frame the page cannot read and of the failed page.
test("the protocol error's notice carries the reason, cut to 200 characters", () => {
  assert.equal(prompts.protocolErrorNotice("Expected no excess property"), "The page could not read a message from the server; reconnecting. Reason: Expected no excess property");
  const long = "x".repeat(500);
  assert.equal(prompts.protocolErrorNotice(long), `The page could not read a message from the server; reconnecting. Reason: ${"x".repeat(200)}…`);
  assert.equal(prompts.protocolErrorNotice("y".repeat(200)), `The page could not read a message from the server; reconnecting. Reason: ${"y".repeat(200)}`);
  assert.match(prompts.CONNECTION_FAILED_NOTICE, /stopped reconnecting/);
  assert.match(prompts.CONNECTION_FAILED_NOTICE, /[Rr]eload the page/);
  assert.equal(prompts.UNSENT_HEADING, "Not sent");
});

test("an action not sent because the page is no longer connected, with the answer's text quoted or in the field", () => {
  assert.equal(prompts.notSentNotice("answer", "disconnected"), "Your answer was not sent: the page is no longer connected to the server. Its text is still in the answer field.");
  assert.equal(prompts.notSentNotice("answer", "disconnected", "my text"), "Your answer was not sent: the page is no longer connected to the server. Its text is kept under “Not sent”: «my text»");
  assert.equal(prompts.notSentNotice("stop", "disconnected"), "Stop was not sent: the page is no longer connected to the server.");
  assert.equal(prompts.notSentNotice("start", "disconnected"), "The start of the run was not sent: the page is no longer connected to the server.");
  assert.equal(prompts.notSentNotice("items", "disconnected"), "The request for the tab's items was not sent: the page is no longer connected to the server.");
});

// Issue #14: the user reads "cycle", never "round", at the limit; the agents' prompts and the records keep "round".
// S8: the counts are in the question (limitQuestion), the hint says only how to answer.
test("the cycle limit's question and hints, in the hints and in the page, speak of cycles (role names)", () => {
  assert.equal(prompts.limitQuestion("Planning phase 1", 5), "Planning phase 1 has completed 5 cycles and the reviewer still raises points. The review goes on meanwhile; your answer applies when the current cycle ends. How do you want the run to continue?");
  assert.match(prompts.limitPrompt, /more cycles/);
  assert.match(prompts.limitNoProceedPrompt, /more cycles/);
  assert.doesNotMatch(prompts.limitPrompt + prompts.limitNoProceedPrompt, /round/);
  assert.equal(prompts.pagePromptText("limit", prompts.limitPrompt), "Proceed without convergence, add cycles, or stop the run.");
  assert.equal(prompts.pagePromptText("limitNoProceed", prompts.limitNoProceedPrompt), "Add cycles, or stop the run.");
});

test("the status lines of the phases name Gather Requirements and Implementation (role names)", () => {
  assert.equal(prompts.questionListLine, "Gather Requirements: the implementer formulates the question list ...");
  assert.equal(prompts.implementationBeganLine("Implementation 2", "auto"), "\nImplementation 2: the implementer implements the plan (permission mode auto) ...");
  assert.equal(prompts.implementationEndedLine("Implementation", "finished"), "\nImplementation ended with status: finished");
  assert.equal(prompts.planningBeganLine("Planning", true), "Planning: requesting the initial plan from the implementer ...");
  assert.equal(prompts.planningBeganLine("Planning 2", false), "\nPlanning 2: the implementer revises the plan ...");
  assert.equal(prompts.workReviewBeganLine("Work review"), "\nWork review: the reviewer reviews the changes to the project since the run began ...");
  assert.equal(prompts.taskFinishedLine(3), "\nThe implementer reports that the task is finished after 3 implementation phase(s).");
  assert.equal(prompts.IMPLEMENTATION_STOPPED_LINE, "\nThe implementer has stopped implementation with a question.");
});

// The Q5 follow-up of issue #21: the user reads "You Decide" where the records say "clarification".
test("the clarification's headings and help", () => {
  assert.equal(prompts.clarificationHeading("first"), prompts.USER_DECISIONS);
  assert.equal(prompts.clarificationHeading("followUp"), "More for you to decide");
  assert.equal(prompts.clarificationHelp(prompts.USER_DECISIONS), `${prompts.USER_DECISIONS}. /done ends the clarification, /quit ends the run; Shift+Enter starts a new line.`);
  assert.equal(prompts.END_CLARIFICATION, "Finish clarification and start planning");
});

// Issue #14 (Q1, Q2, G-R1-1): a cycle's line and a finished loop's line; no limit anywhere.
test("the cycle lines and the finished loop's line", () => {
  assert.equal(prompts.cycleLine(2, null, null), "cycle 2");
  assert.equal(prompts.cycleLine(2, 3, 3), "cycle 2: 3 issues");
  assert.equal(prompts.cycleLine(1, 1, 1), "cycle 1: 1 issue");
  assert.equal(prompts.cycleLine(3, 0, 0), "cycle 3: 0 issues");
  assert.equal(prompts.cycleLine(2, 3, 1), "cycle 2: 3 issues (1 counted)");
});

// Issue #28: "n issues resolved in m cycles", singular and plural on both numbers, in every branch.
test("a finished loop's line reads n issues resolved in m cycles", () => {
  const table: readonly (readonly [number, number, "converged" | "proceed" | "revise", string])[] = [
    [1, 0, "converged", "0 issues resolved in 1 cycle"],
    [1, 1, "converged", "1 issue resolved in 1 cycle"],
    [2, 2, "converged", "2 issues resolved in 2 cycles"],
    [2, 1, "proceed", "1 issue resolved in 2 cycles, proceeded without convergence"],
    [1, 0, "proceed", "0 issues resolved in 1 cycle, proceeded without convergence"],
    [5, 2, "proceed", "2 issues resolved in 5 cycles, proceeded without convergence"],
    [1, 0, "revise", "0 corrections due after 1 cycle"],
    [1, 2, "revise", "2 corrections due after 1 cycle"],
    [2, 1, "revise", "1 correction due after 2 cycles"],
  ];
  for (const [cycles, corrections, result, expected] of table) assert.equal(prompts.loopSummary(cycles, corrections, result), expected);
});

// Issue #33: the first step of Gather Requirements identifies the choices; the other steps keep their names.
test("the steps of Gather Requirements", () => {
  assert.equal(prompts.stepLabel("formulate"), "Searching for Unanswered Questions");
  // Issue #205: a search that ended with an empty agreed list says so.
  assert.equal(prompts.NO_UNANSWERED_QUESTIONS, "No Unanswered Questions Found");
  assert.notEqual(prompts.NO_UNANSWERED_QUESTIONS, prompts.stepLabel("formulate"));
  assert.equal(prompts.stepLabel("clarification"), prompts.USER_DECISIONS);
  assert.equal(prompts.stepLabel("terms"), "Define terms");
});

// Issue #110: the name of a row that opens and closes says its state in words, and not whether it is open: aria-expanded
// carries that, so the name is the same open or closed.
test("a rail row's name states its state, its condition and its running step, and not whether it is open", () => {
  const name = prompts.railToggleName("Stage 1: t", prompts.RAIL_CONDITION_LABEL.partial, null, "Step 2: x");
  assert.equal(name, `Stage 1: t, ${prompts.RAIL_CONDITION_LABEL.partial}, working on Step 2: x`);
  assert.doesNotMatch(name, /expanded|collapsed/);
  assert.equal(prompts.railToggleName("Planning", prompts.TIMELINE_STATE_LABEL.done, prompts.RAIL_CONDITION_LABEL.completed, null), `Planning, ${prompts.TIMELINE_STATE_LABEL.done}, ${prompts.RAIL_CONDITION_LABEL.completed}`);
});

// Issue #113: "more" names questions an intervening phase separates from the first ones; a further question asked inside
// the conversation is not one of them, so its origin line keeps its own words.
test("a further question's origin line does not borrow \"more\"", () => {
  assert.doesNotMatch(prompts.originLine({ kind: "followUp", id: "F1" }, null), /\bmore\b/i);
});

// Issue #21 (Q6 follow-up): Claude reports every question asked, follow-ups with ids of their own, and the answered ones.
test("the clarification rules define asked_ids with follow-up ids, and answered_ids over both", () => {
  for (const text of [prompts.clarificationTurnOpenPrompt(TEST_ROOT), prompts.followUpClarificationPrompt(TEST_ROOT, "plan-review/requirements-review/review-1.json", [{ id: "G-R1-1", kind: "unresolved" }])]) {
    assert.match(text, /asked_ids: the ids of every question you have asked so far: the agreed questions you have asked, and an id F1, F2, … that you assign to each follow-up question/);
    assert.match(text, /answered_ids: the ids of the questions, agreed or follow-up, that the user has answered so far/);
  }
  assert.match(prompts.followUpClarificationPrompt(TEST_ROOT, "r.json", [{ id: "G-R1-1", kind: "unresolved" }]), /use the issue ids in asked_ids and answered_ids/);
});

// W1-R1-1: the error texts the user reads at a halt are in src/prompts.ts too.
test("the texts of an invalid cycle and of the stop at the cycle limit", () => {
  assert.equal(prompts.cycleInvalidText(["a", "b"]), "the cycle is invalid: a; b");
  assert.equal(prompts.cycleLimitStopText("Planning phase 1"), "stopped by the user at the cycle limit of Planning phase 1");
});

// Decision Q1 of the decision-support task: every prompt that may put a question to the user says how to fill its options.
test("every prompt that may return questions_for_user says how to fill a question's options", () => {
  const texts = [
    prompts.planRespondPrompt(TEST_ROOT, 1, 1, NO_STEP_CHECKS),
    prompts.requirementsRespondPrompt(TEST_ROOT, 1),
    prompts.questionRespondPrompt(TEST_ROOT, 1),
    prompts.workRespondPrompt(TEST_ROOT, 1, 1, { review: { issues: [] }, log: [], records: null }, workExecution, "t"),
    prompts.revisePlanAfterExecutionPrompt(TEST_ROOT, "t", false, 1, { _tag: "ExecutionEnded", stop: null, workReview: "converged" }, NO_STEP_CHECKS),
  ];
  for (const text of texts) {
    assert.ok(text.includes(prompts.QUESTION_OPTIONS_RULE), text.slice(0, 80));
    assert.match(prompts.QUESTION_OPTIONS_RULE, /two or more mutually exclusive options/);
    assert.match(prompts.QUESTION_OPTIONS_RULE, /empty options array/);
  }
});

// Decision support, plan step 2.2 (D7): the prompts carry docs/decision-making.md verbatim.
const FORMAT = fs.readFileSync(new URL("../docs/decision-making.md", import.meta.url), "utf8");
const decisionQuestion = { phase: { kind: "planning" as const, n: 2 }, label: "Planning 2", question: "Which database?", options: [{ label: "SQLite", description: "one file" }, { label: "PostgreSQL", description: "a server" }] };

test("the analysis prompt carries the format byte for byte, the binding sentence, the question, the options in order and the context", () => {
  const text = prompts.decisionAnalysisPrompt(TEST_ROOT, FORMAT, decisionQuestion, { task: "Build it.", requirements: "# R\nreq text", plan: null });
  assert.ok(text.includes(FORMAT), "the format is not in the prompt verbatim");
  assert.ok(text.includes(prompts.DECISION_FORMAT_AUTHORITY));
  assert.match(prompts.DECISION_FORMAT_AUTHORITY, /authority for the content and layout/);
  assert.ok(text.indexOf("SQLite") < text.indexOf("PostgreSQL"), "the options are not in the question's order");
  assert.match(text, /Which database\?/);
  assert.match(text, /Build it\./);
  assert.match(text, /req text/);
  assert.match(text, /plan-review\/runs\/[^/\s]+\/plan\.md does not exist yet/);
  assert.match(text, /Planning 2/);
  assert.match(text, /equivalent_to/);
  assert.match(text, /Disadvantages:/);
});

test("the decision review prompt carries the format in its first round, names the analysis and the question, and the ids D<k>-R<n>-<i>", () => {
  const first = prompts.decisionReviewPrompt(TEST_ROOT, FORMAT, 3, 1, "continued");
  assert.ok(first.includes(FORMAT), "the format is not in the first review prompt verbatim");
  assert.match(first, /plan-review\/runs\/[^/\s]+\/decision-3\/analysis\.json/);
  assert.match(first, /plan-review\/runs\/[^/\s]+\/decision-3\/question\.json/);
  assert.match(first, /D3-R1-1/);
  assert.match(first, /recommendation/);
  assert.match(first, /ids begin with D3-/);
  const later = prompts.decisionReviewPrompt(TEST_ROOT, FORMAT, 3, 2, "continued");
  assert.match(later, /D3-R2-1/);
  assert.match(later, /plan-review\/runs\/[^/\s]+\/decision-3\/analysis\.json/);
});

test("the decision respond and apply-decisions prompts ask for the complete analysis and forbid file changes", () => {
  const respond = prompts.decisionRespondPrompt(TEST_ROOT, 3, 2);
  assert.match(respond, /plan-review\/runs\/[^/\s]+\/decision-3\/review-2\.json/);
  assert.match(respond, /complete analysis/);
  assert.match(respond, /Do not modify any file/);
  const apply = prompts.decisionApplyDecisionsPrompt(TEST_ROOT, 3);
  assert.match(apply, /user-decisions\.md/);
  assert.match(apply, /complete analysis/);
});

// Issue #25, one line: only the first word of a button label is capitalized, and the offer line names the
// button's label, built from the same constant.
test("the offer's label reads Help me decide, and the offer line carries that label", () => {
  assert.equal(prompts.HELP_ME_DECIDE, "Help me decide");
  assert.ok(prompts.OFFER_LINE.includes(`/decide = ${prompts.HELP_ME_DECIDE}:`), prompts.OFFER_LINE);
});

// Issue #35 (Q5, Q6): the ids the question list and clarification prompts assign. S6: the user reads the run's number, not the id.
test("the ids the prompts assign to agreed and follow-up questions", () => {
  const agreed = `${prompts.AGREED_QUESTION_PREFIX}1, ${prompts.AGREED_QUESTION_PREFIX}2, and so on`;
  assert.ok(prompts.questionListPrompt("t").includes(`id: ${agreed}`), "the question list prompt assigns other ids");
  const rules = [prompts.clarificationTurnOpenPrompt(TEST_ROOT), prompts.followUpClarificationPrompt(TEST_ROOT, "f", [{ id: "G-R1-1", kind: "unresolved" }])];
  for (const text of rules) {
    assert.ok(text.includes(`${prompts.FOLLOW_UP_PREFIX}1, ${prompts.FOLLOW_UP_PREFIX}2, …`), "the clarification rules assign other follow-up ids");
    assert.match(text, /current_question: the question this message asks the user to answer now/);
  }
});

// Issue #35: the prompts of a decision follow the amended docs/decision-making.md ("Also,", both headings and the
// labels placed by the program, the unclear option), and contradict it nowhere.
test("the analysis prompt maps the amended format: Also, sequences, headings and labels left to the program, unclear columns", () => {
  const text = prompts.decisionAnalysisPrompt(TEST_ROOT, FORMAT, decisionQuestion, { task: "t", requirements: null, plan: null });
  assert.match(text, /first counterargument at an element begins with "But," and each further one at that element with "Also,"/);
  assert.match(text, /first defense of a counterargument begins with "On the other hand," and each further one with "Also,"/);
  assert.match(text, /first counterargument to a defense begins with "Then again," and each further one with "Also,"/);
  assert.doesNotMatch(text, /Begin the text of a counterargument with "But", of a defense with/);
  for (const placed of ['"Advantages:"', '"Disadvantages:"', '"Advantage 1:"', '"Disadvantage 1:"']) assert.ok(text.includes(placed), placed);
  assert.match(text, /the program places the headings, the labels of the entries and the symbols/);
  assert.match(text, /kind: "argued"/);
  assert.match(text, /kind: "unclear"/);
  assert.match(text, /unclear: what is unclear about the option and which readings are possible/);
});

test("the decision review prompt says the program places both headings and the labels, and how an unclear option is represented", () => {
  const first = prompts.decisionReviewPrompt(TEST_ROOT, FORMAT, 3, 1, "continued");
  assert.match(first, /places the headings "Advantages:" and "Disadvantages:" and the labels of the entries \("Advantage 1:", "Disadvantage 1:"\)/);
  assert.match(first, /kind "unclear"/);
  assert.match(first, /"Also,"/);
});

// Issue #6 (F1, G-R1-1): every call that creates or changes the plan returns it whole in 'plan' and keeps the ids; the
// prompt's rule and the validation that enforces it are tested together, and the repair turn repeats the rule.
const planProducing = () => [
  prompts.initialPlanPrompt(TEST_ROOT, "t", false, NO_STEP_CHECKS),
  prompts.revisePlanAfterExecutionPrompt(TEST_ROOT, "t", false, 1, { _tag: "ExecutionEnded", stop: { _tag: "Answered" }, workReview: "converged" }, NO_STEP_CHECKS),
  prompts.planApplyDecisionsPrompt(TEST_ROOT, NO_STEP_CHECKS),
  prompts.earlierPlanPrompt(TEST_ROOT, "t", false, EARLIER_ROOT, NO_STEP_CHECKS),
  prompts.planRespondPrompt(TEST_ROOT, 1, 1, NO_STEP_CHECKS),
];
// Issue #78, rewritten by issue #162: no step of a plan may end with a command expected to outlast one shell command,
// each step names its check, the check runs only the touched tests within STEP_CHECK_LIMIT_MS, and no step runs the
// whole suite; the project's own commands are quoted where it lists them.
const listedChecks = (): S.StepChecks =>
  Result.getOrThrow(S.stepChecksOf({ checkCommands: [{ change: "the program's modules", command: "npm run test:unit" }, { change: "one end-to-end scenario", command: "E2E_SCENARIOS=tabs npx playwright test e2e/run.spec.ts -g '\\(7\\)'" }], suiteCommand: "npm test", endToEndCommand: null }));
const planProducingWith = (checks: S.StepChecks) => [
  prompts.initialPlanPrompt(TEST_ROOT, "t", false, checks),
  prompts.revisePlanAfterExecutionPrompt(TEST_ROOT, "t", false, 1, { _tag: "ExecutionEnded", stop: { _tag: "Answered" }, workReview: "converged" }, checks),
  prompts.planApplyDecisionsPrompt(TEST_ROOT, checks),
  prompts.earlierPlanPrompt(TEST_ROOT, "t", false, EARLIER_ROOT, checks),
  prompts.planRespondPrompt(TEST_ROOT, 1, 1, checks),
];
test("every prompt that asks for the whole plan states the step check rule, in minutes of COMMAND_CEILING_MS and STEP_CHECK_LIMIT_MS", async () => {
  const minutes = prompts.COMMAND_CEILING_MS / 60_000;
  const rule = prompts.planStepCheckRule(S.NO_STEP_CHECKS);
  assert.match(rule, new RegExp(`\\b${minutes} minutes\\b`));
  assert.match(rule, new RegExp(`\\b${prompts.STEP_CHECK_LIMIT_MS / 60_000} minutes\\b`));
  for (const text of planProducing()) assert.ok(text.includes(rule), text.slice(0, 80));
  // Every prompt that carries planFormat carries the rule beside it, so that a sixth one added later is not missed.
  const source = fs.readFileSync(new URL("../src/prompts.ts", import.meta.url), "utf8");
  const uses = source.split("${planFormat(root)}").length - 1;
  assert.ok(uses >= 4);
  assert.equal(source.split("${planFormat(root)}\n${planStepCheckRule(checks)}").length - 1, uses, "a prompt carries planFormat without the step check rule");
  // Issue #117: the same prompts tell the plan writer that each execution phase begins a session that has not seen the planning.
  for (const text of planProducing()) assert.ok(text.includes(prompts.planStepSelfContainedRule(TEST_ROOT)), text.slice(0, 80));
  assert.equal(source.split("${planFormat(root)}\n${planStepCheckRule(checks)}\n${planStepSelfContainedRule(root)}").length - 1, uses, "a prompt carries planFormat without the self-contained step rule");
  // The seam with the environment of every call: the same ceiling.
  const { claudeEnv } = await import("../src/claude.ts");
  assert.equal(claudeEnv({}, prompts.COMMAND_CEILING_MS).BASH_MAX_TIMEOUT_MS, String(prompts.COMMAND_CEILING_MS));
});

test("issue #162: the planning prompts and the execution prompt quote the project's commands and its suite command", () => {
  const checks = listedChecks();
  for (const text of [...planProducingWith(checks), prompts.executePrompt(TEST_ROOT, "t", true, checks)]) {
    for (const entry of checks.commands) assert.ok(text.includes(entry.command) && text.includes(entry.change), entry.command);
    assert.ok(text.includes(`\`${checks.suite}\``), text.slice(0, 80));
    assert.ok(text.includes(`${prompts.STEP_CHECK_LIMIT_MS / 60_000} minutes`));
    for (const sentence of [prompts.STEP_CHECK_NAMED, prompts.STEP_CHECK_TOUCHED_ONLY, prompts.STEP_CHECK_NO_SUITE]) assert.ok(text.includes(sentence), sentence);
  }
});

test("issue #162: without a list or a suite command, the prompts name no command and still state the rule", () => {
  const listed = listedChecks();
  for (const text of [...planProducingWith(S.NO_STEP_CHECKS), prompts.executePrompt(TEST_ROOT, "t", true, S.NO_STEP_CHECKS)]) {
    for (const entry of listed.commands) assert.ok(!text.includes(entry.command), entry.command);
    assert.ok(!text.includes("Interloq runs the whole suite"));
    for (const sentence of [prompts.STEP_CHECK_TOUCHED_ONLY, prompts.STEP_CHECK_NO_SUITE]) assert.ok(text.includes(sentence), sentence);
  }
});

test("the execution prompt states the ceiling for a foreground command and says to wait for a long suite in the background without editing", () => {
  assert.ok(prompts.executePrompt(TEST_ROOT, "t", true, NO_STEP_CHECKS).includes(prompts.BACKGROUND_SUITE_SENTENCE));
  assert.ok(prompts.BACKGROUND_SUITE_SENTENCE.includes(`timeout set to ${prompts.COMMAND_CEILING_MS}`), prompts.BACKGROUND_SUITE_SENTENCE);
  assert.match(prompts.BACKGROUND_SUITE_SENTENCE, /in the background/);
  assert.match(prompts.BACKGROUND_SUITE_SENTENCE, /do not edit/);
});

test("every prompt that produces the plan asks for it whole as data and states the id rule", () => {
  for (const text of planProducing()) {
    assert.ok(text.includes(prompts.planFormat(TEST_ROOT)), text.slice(0, 80));
    assert.ok(text.includes(prompts.planIdRule(TEST_ROOT)), text.slice(0, 80));
    assert.doesNotMatch(text, /(Write|amend|Revise) plan-review\/runs\/[^/\s]+\/plan\.md/);
  }
  assert.match(prompts.planFormat(TEST_ROOT), /'plan'/);
  assert.match(prompts.planFormat(TEST_ROOT), /do not write either file/);
});

test("each clause of the id rule is enforced by validatePlan, and the repair prompt states the rule", async () => {
  const { validatePlan } = await import("../src/plan.ts");
  const { Result } = await import("effect");
  const step = (id: string, text = `t ${id}`) => ({ id, number: 1, label: `l ${id}`, text });
  const plan = (...steps: ReturnType<typeof step>[]) => ({ stages: [{ number: 1, title: "s", steps: steps.map((st, i) => ({ ...st, number: i + 1 })) }] });
  const previous = { stages: [{ number: 1, title: "s", steps: [{ ...step("S1"), status: "done" as const }, { ...step("S2"), number: 2, status: "pending" as const }] }] };
  const clauses: readonly [RegExp, ReturnType<typeof plan>][] = [
    [/unique across the plan/, plan(step("S1"), step("S1"))],
    [/every step has an id/i, plan(step("S1"), step(""))],
    [/'done' stays in the plan/, plan(step("S2"))],
    [/with its id, label and text unchanged/, plan(step("S1", "rewritten"), step("S2"))],
  ];
  for (const [clause, reply] of clauses) {
    assert.match(prompts.planIdRule(TEST_ROOT), clause);
    const r = validatePlan(previous, reply);
    assert.ok(Result.isFailure(r), String(clause));
    const repair = prompts.planRepairPrompt(TEST_ROOT, r.failure);
    assert.ok(repair.includes(prompts.planIdRule(TEST_ROOT)));
    for (const line of prompts.planProblemLines(r.failure)) assert.ok(repair.includes(line));
  }
});

test("the plan review and the work review read plan.json with its statuses", () => {
  for (const text of [prompts.planReviewPrompt(TEST_ROOT, 1, 1, false, NO_STEP_CHECKS, "continued"), prompts.workReviewPrompt(TEST_ROOT, 1, 1, false, "continued", { _tag: "Whole" }, null)]) {
    assert.match(text, /plan-review\/runs\/[^/\s]+\/plan\.json/);
    assert.match(text, /status 'done'/);
    assert.doesNotMatch(text, /plan-review\/runs\/[^/\s]+\/plan\.md/);
  }
  assert.match(prompts.planReviewPrompt(TEST_ROOT, 1, 2, false, NO_STEP_CHECKS, "continued"), /plan-review\/runs\/[^/\s]+\/plan\.json/);
});

// Issue #6 (numbering): a kind with one instance in the run carries no number; with two or more, every one does.
test("phaseLabel numbers a phase only when the run holds more than one of its kind", () => {
  assert.deepEqual([prompts.phaseLabel("planning", 1, 1), prompts.phaseLabel("execution", 1, 1), prompts.phaseLabel("work", 1, 1)], ["Planning", "Implementation", "Code review"]);
  assert.deepEqual([prompts.phaseLabel("planning", 1, 2), prompts.phaseLabel("execution", 2, 2), prompts.phaseLabel("work", 2, 3)], ["Planning 1", "Implementation 2", "Code review 2"]);
  assert.equal(prompts.phaseLabel("questions", 0, 1), "Gather Requirements");
});

// Issue #42 (Q7): the busy indicator asserts only that an agent works, beside the measured time of the call.
test("runningFor gives m:ss, and h:mm:ss from one hour on; elapsedMs is clamped at 0", async () => {
  const { elapsedMs } = await import("../web/src/time.ts");
  assert.equal(prompts.runningFor(0), "running for 0:00");
  assert.equal(prompts.runningFor(65_999), "running for 1:05");
  assert.equal(prompts.runningFor(3_599_000), "running for 59:59");
  assert.equal(prompts.runningFor(3_600_000 + 62_000), "running for 1:01:02");
  assert.equal(elapsedMs("2026-09-28T12:00:00.000Z", Date.parse("2026-09-28T12:01:30.000Z")), 90_000);
  assert.equal(elapsedMs("2026-09-28T12:00:10.000Z", Date.parse("2026-09-28T12:00:00.000Z")), 0);
  assert.equal(elapsedMs("not a time", 0), 0);
});

// Issue #50 (Q2): the durations of the rail share one format; the running step's indicator names its state and the work.
test("durationText, runningFor, phaseTook and phaseElapsed share one format", () => {
  assert.equal(prompts.durationText(0), "0:00");
  assert.equal(prompts.durationText(59_999), "0:59");
  assert.equal(prompts.durationText(61_000), "1:01");
  assert.equal(prompts.durationText(3_723_000), "1:02:03");
  for (const ms of [0, 61_000, 3_723_000]) {
    assert.equal(prompts.runningFor(ms), `running for ${prompts.durationText(ms)}`);
    assert.equal(prompts.phaseTook(ms), `took ${prompts.durationText(ms)}`);
    assert.equal(prompts.phaseElapsed(ms), `${prompts.durationText(ms)} so far`);
  }
});

test("stepWorkingLabel names the step's state as its mark says it and that an agent is working", () => {
  const phaseStep = prompts.stepWorkingLabel("phaseStep");
  const planStep = prompts.stepWorkingLabel("planStep");
  assert.ok(phaseStep.includes(prompts.TIMELINE_STATE_LABEL.active), phaseStep);
  assert.ok(planStep.includes(prompts.PLAN_STEP_STATE_LABEL.current), planStep);
  for (const label of [phaseStep, planStep]) assert.ok(label.toLowerCase().includes(prompts.AGENT_WORKING_LABEL.toLowerCase()), label);
});

// S34 (W1-R1-2, P2-R1-2): a tool's input as the user reads it.
test("toolInputBlocks labels the known fields in plain words and keeps each unknown field's own name; toolInputExplanations explains those", () => {
  const known = { file_path: "/a", old_string: "x", new_string: "y", replace_all: true, content: "c", command: "ls", description: "d", pattern: "p", path: "/p", url: "https://e" };
  const lines = inputLines(known);
  // No key is shown as an identifier ("file_path: …" or its quoted name); a label may use an English word such as "command".
  for (const key of Object.keys(known)) assert.ok(!new RegExp(`(^|\\n)\\s*- ${key}:`).test(lines) && !lines.includes(`"${key}"`), `${key} in ${lines}`);
  for (const key of ["file_path", "old_string", "new_string", "replace_all"]) assert.ok(!lines.includes(key), key);
  assert.deepEqual(prompts.toolInputExplanations(known), []);
  assert.notEqual(inputLines({ overwrite: true }), inputLines({ dry_run: true }));
  assert.match(inputLines({ overwrite: true }), /`overwrite`/);
  assert.deepEqual(prompts.toolInputExplanations({ overwrite: true, edits: [{ old_string: "a", mode: "m" }] }).map((t) => t.term), ["overwrite", "mode"]);
  assert.ok(prompts.unknownSettingExplanation.trim() !== "");
  // A multi-line value stays readable, and nested fields are labeled too.
  assert.ok(!inputLines({ edits: [{ old_string: "a", new_string: "b" }] }).includes("old_string"));
});

// S45 (P4-R1-1): the code span of a single-line value: its delimiter one backtick longer than the value's longest run,
// padded on both sides only where CommonMark would otherwise strip or merge an edge.
test("codeSpan pads symmetrically where an edge is a backtick or a space, and never a value of spaces alone", () => {
  assert.equal(prompts.codeSpan("abc"), "`abc`");
  assert.equal(prompts.codeSpan("a`b"), "``a`b``");
  assert.equal(prompts.codeSpan("`x"), "`` `x ``");
  assert.equal(prompts.codeSpan("x`"), "`` x` ``");
  assert.equal(prompts.codeSpan(" v "), "`  v  `");
  assert.equal(prompts.codeSpan(" x"), "`  x `");
  assert.equal(prompts.codeSpan(""), prompts.emptyTextPhrase);
  assert.equal(prompts.codeSpan("  "), prompts.spacesPhrase(2));
  assert.equal(prompts.codeFence("a\n```\nb"), "````");
});

// S48 (W3-R1-2 of work review 4, P5-R1-1, P5-R1-2): whitespace alone is named as its runs in order; a character a code
// span or the browser would change or hide is written as a visible escape, with the note once per field.
test("codeSpan names whitespace-only values as ordered runs, so that values with equal counts never look alike", () => {
  assert.equal(prompts.codeSpan("\t"), "(1 tab)");
  assert.equal(prompts.codeSpan("\u00a0"), "(1 non-breaking space)");
  assert.equal(prompts.codeSpan("\t  "), "(1 tab, then 2 spaces)");
  assert.equal(prompts.codeSpan("  \t"), "(2 spaces, then 1 tab)");
  assert.notEqual(prompts.codeSpan("\t  "), prompts.codeSpan("  \t"));
  assert.equal(prompts.codeSpan("   "), prompts.spacesPhrase(3));
});

test("codeSpan escapes carriage returns, controls, invisible characters and special spaces at an edge, with ASCII escapes", () => {
  const bs = "\\";
  assert.equal(prompts.codeSpan("before\rafter"), `\`before${bs}rafter\``);
  assert.equal(prompts.codeSpan("end\r"), `\`end${bs}r\``);
  assert.equal(prompts.codeSpan("a\u200bb"), `\`a${bs}u200Bb\``);
  assert.equal(prompts.codeSpan("bell\u0007"), `\`bell${bs}u0007\``);
  assert.equal(prompts.codeSpan("\u00a0x"), `\`${bs}u00A0x\``);
  // A backslash of the value is doubled only where the value is shown with escapes.
  assert.equal(prompts.codeSpan("c:\\dir\r"), `\`c:${bs}${bs}dir${bs}r\``);
  assert.equal(prompts.codeSpan("c:\\dir"), "`c:\\dir`");
  // Ordinary spaces and tabs inside printable text stay literal, as does an inner non-breaking space.
  assert.equal(prompts.codeSpan("a\tb c"), "`a\tb c`");
  assert.equal(prompts.codeSpan("a\u00a0b"), "`a\u00a0b`");
});

test("an escaped field carries ESCAPED_VALUE_NOTE once, in the lines conversation.md records; a literal one none", () => {
  const escaped = inputLines({ old_string: "a\rb", new_string: "c\u200b" });
  assert.equal(escaped.split(prompts.ESCAPED_VALUE_NOTE).length - 1, 2);
  assert.ok(!escaped.includes("\r") && !escaped.includes("\u200b"));
  assert.ok(!inputLines({ new_string: "plain" }).includes(prompts.ESCAPED_VALUE_NOTE));
  const block = inputLines({ content: "line 1\r\nline 2" });
  assert.ok(block.includes("line 1\\r\nline 2"), block);
  assert.equal(block.split(prompts.ESCAPED_VALUE_NOTE).length - 1, 1);
});

// S37: a plain piece never carries code, so the escapes' note writes each escape it explains as a code piece of its own,
// derived from ESCAPED_VALUE_NOTE, whose Markdown it still is.
test("S37: the escapes' note is pieces, each escape it explains a code piece, written as ESCAPED_VALUE_NOTE", () => {
  const blocks = prompts.toolInputBlocks({ "a\nb": "c\r", content: "x\r\ny" });
  const pieces = blocks.flatMap((b) => (b.kind === "paragraph" ? b.pieces : b.kind === "list" ? b.items.flatMap((i) => i.pieces) : []));
  const explained = [...prompts.ESCAPED_VALUE_NOTE.matchAll(/`([^`]*)`/g)].map((m) => m[1]);
  assert.ok(explained.length > 0);
  const code = pieces.filter((p) => p.code).map((p) => p.text);
  for (const e of explained) assert.ok(code.includes(e), `the escape ${e} is a code piece`);
  assert.ok(pieces.every((p) => p.code || !p.text.includes("`")), "no plain piece holds a backtick");
  assert.equal(blocksMarkdown(blocks).split(prompts.ESCAPED_VALUE_NOTE).length - 1, 3);
});

// S49 (W4-R1-1): the permission question names the action and points at the input shown with it; its length does not
// depend on the input, so that a long command cannot push the answers out of view.
test("permissionQuestion names neither the command, nor the file, nor the address, and its length does not depend on the input", () => {
  const long = "echo step;\n".repeat(300);
  const inputs = [{ command: "ls" }, { command: long }, { file_path: "/tmp/config" }, { file_path: `/tmp/${"d/".repeat(500)}f` }, { url: "https://example.org/x" }];
  for (const input of inputs) {
    const q = prompts.permissionQuestion("Bash", input);
    for (const value of Object.values(input)) assert.ok(!q.includes(value), q);
    assert.ok(q.endsWith("?"));
  }
  assert.equal(prompts.permissionQuestion("Bash", { command: "ls" }).length, prompts.permissionQuestion("Bash", { command: long }).length);
  assert.equal(prompts.permissionQuestion("Edit", { file_path: "/a" }).length, prompts.permissionQuestion("Edit", { file_path: `/${"b".repeat(3000)}` }).length);
  assert.ok(prompts.permissionQuestion("Bash", { command: "ls" }).includes(prompts.attachedHeading("request")));
});

// S52 (W5-R1-1): every question the program composes has a length independent of its inputs. An argument is either free
// text of an agent or an SDK (the fault, the stop description), which no question embeds, or a short name the program
// chooses at the call site: a heading (subjectHeading: "Planning phase 1", "Decision 2"…), a file label (the subjects'
// fileLabel: "plan.json"…), an agent, a kind of call (transportWhat, transportReviewWhat over a heading), a count.
test("the questions the program composes embed no agent-written or SDK-written text", () => {
  const short = "x";
  const long = "y".repeat(3000);
  // The fault is no longer an argument of the question at all.
  assert.equal(prompts.transportExhaustedQuestion.length, 2);
  for (const q of [prompts.transportExhaustedQuestion("claude", prompts.transportWhat("planning"))]) assert.ok(!q.includes(long) && !q.includes(short + short));
  // The program-chosen names, bounded by the program's own vocabulary.
  const headings = ["Question review", "Terms review", "Requirements review", "Planning phase 12", "Work review 3", "Decision 7"];
  const files = ["questions.json", "terms.json", "requirements.md", "plan.json", "analysis.json", "changes.diff"];
  for (const heading of headings) {
    assert.ok(prompts.limitQuestion(heading, 5).length < 250, heading);
    for (const file of files) assert.ok(prompts.unchangedQuestion(heading, file).length < 300, `${heading} ${file}`);
  }
});
test("the transport pause's details hold the attempts and the whole fault; the fallback context points to them", () => {
  const fault = `read ECONNRESET ${"z".repeat(2500)}`;
  const details = blocksMarkdown(prompts.transportDetails(4, fault));
  assert.ok(details.includes("4"));
  assert.ok(details.includes(fault));
  const context = prompts.fallbackContext({ kind: "transport", agent: "codex", what: "the review", attempts: 4, fault });
  assert.ok(!context.includes(fault), "the fallback paragraph embeds the fault");
  assert.ok(context.length < 1000);
});
// S54: conversation.md carries the edge line breaks as escapes, as the page does.
test("a multi-line value's edge line breaks are escaped in the record", async () => {
  const { renderQuestionRecord } = await import("../src/render.ts");
  const lines = inputLines({ content: "a\nb\n" });
  assert.ok(lines.includes("a\nb\\n"), lines);
  assert.ok(lines.includes(prompts.ESCAPED_VALUE_NOTE));
  assert.ok(prompts.ESCAPED_VALUE_NOTE.includes("`\\n`"));
  assert.notEqual(inputLines({ content: "a\nb" }), lines);
  const record = renderQuestionRecord({ number: 1, origin: { kind: "relayed" }, context: { blocks: para("c"), by: "agent" }, history: [], explanations: [], question: plain("Q?"), options: [], attached: attachedOf("request", prompts.toolInputBlocks({ content: "a\nb\n" })), decision: null });
  assert.ok(record.includes("a\nb\\n"));
});

// S55 (W6-R1-1, P7-R1-1): the label table is looked up by own properties; an unknown name is shown as code, its line
// breaks escaped, in conversation.md.
test("an unknown field's name is shown literally and looked up by own properties only", async () => {
  const { renderQuestionRecord } = await import("../src/render.ts");
  const own = (key: string) => Object.defineProperty({}, key, { value: 1, enumerable: true });
  for (const key of ["constructor", "toString", "__proto__"]) {
    const lines = inputLines(own(key));
    assert.ok(lines.includes(prompts.unknownSettingLabel(key)), lines);
    assert.doesNotMatch(lines, /function|native code/);
  }
  assert.equal(prompts.unknownSettingLabel("**mode**"), "The tool's setting named `**mode**`");
  assert.ok(inputLines(own("a\nb")).includes("`a\\nb`"));
  const record = renderQuestionRecord({ number: 1, origin: { kind: "relayed" }, context: { blocks: para("c"), by: "agent" }, history: [], explanations: [], question: plain("Q?"), options: [], attached: attachedOf("request", prompts.toolInputBlocks(own("<target>"))), decision: null });
  assert.ok(record.includes("`<target>`"));
});

// S57 (W6-R1-1 of work review 7, P8-R1-1): distinct field names never display alike, each keeps its own term, and an
// escaped name carries the escape note. Keys and expected texts are built from character codes, not escapes in source.
const BS = String.fromCharCode(92);
const LF = String.fromCharCode(10);
const TAB = String.fromCharCode(9);
const SP = String.fromCharCode(32);
const withKeys = (keys: readonly string[]) => {
  const input: Record<string, unknown> = {};
  for (const k of keys) Object.defineProperty(input, k, { value: 1, enumerable: true, configurable: true, writable: true });
  return input;
};
const NAME_GROUPS: readonly (readonly string[])[] = [
  [`a${LF}b`, `a${BS}nb`],
  [`a${BS}b`, `a${BS}${BS}b`],
  ["", "(empty text)", "(empty name)"],
  [SP, "(1 space)", `${BS}u0020`],
  [TAB, "(1 tab)", `${BS}u0009`],
];
test("S57: the names of each group display differently, each non-empty one with its own non-blank term", () => {
  for (const group of NAME_GROUPS) {
    const input = withKeys(group);
    const shown = group.filter((k) => k !== "").map((k) => prompts.shownName(k).text);
    assert.equal(new Set(shown).size, shown.length, JSON.stringify(group));
    const labels = group.map((k) => prompts.unknownSettingLabel(k));
    assert.equal(new Set(labels).size, labels.length, JSON.stringify(group));
    const lines = inputLines(input);
    for (const label of labels) assert.ok(lines.includes(label), label);
    const terms = prompts.toolInputExplanations(input);
    assert.equal(terms.length, group.filter((k) => k !== "").length, JSON.stringify(group));
    assert.equal(new Set(terms.map((t) => t.term)).size, terms.length);
    for (const t of terms) {
      assert.ok(t.term.trim() !== "", JSON.stringify(t));
      assert.ok(labels.some((l) => l.includes(t.term)), t.term);
    }
  }
  assert.equal(prompts.shownName(SP).text, `${BS}u0020`);
  assert.equal(prompts.shownName(`${BS}u0020`).text, `${BS}${BS}u0020`);
  assert.equal(prompts.shownName(TAB).text, `${BS}u0009`);
  assert.equal(prompts.unknownSettingLabel(""), prompts.EMPTY_NAME_LABEL);
  assert.ok(prompts.unknownSettingLabel(`a${LF}b`).includes(prompts.ESCAPED_VALUE_NOTE));
  assert.ok(prompts.unknownSettingLabel(`a${BS}nb`).includes(prompts.ESCAPED_VALUE_NOTE));
  assert.ok(!prompts.unknownSettingLabel("mode").includes(prompts.ESCAPED_VALUE_NOTE));
});

test("S57: shownName is one-to-one over non-empty names, never blank, and the empty name's label is unlike any other", async () => {
  const fc = (await import("fast-check")).default;
  const chars = fc.constantFrom("a", "b", BS, LF, TAB, SP, "n", "u", "0", "2", String.fromCharCode(13), String.fromCharCode(0x200b));
  const names = fc.array(chars, { minLength: 1, maxLength: 6 }).map((cs) => cs.join(""));
  fc.assert(fc.property(names, names, (a, b) => a === b || prompts.shownName(a).text !== prompts.shownName(b).text), { numRuns: 20000, examples: [[`a${LF}b`, `a${BS}nb`], [SP, `${BS}u0020`]] });
  fc.assert(fc.property(names, (a) => prompts.shownName(a).text.trim() !== "" && prompts.unknownSettingLabel(a) !== prompts.unknownSettingLabel("")));
});

test("S57: conversation.md carries the labels and notes of escaped names", async () => {
  const { renderQuestionRecord } = await import("../src/render.ts");
  const details = prompts.toolInputBlocks(withKeys([`a${BS}nb`, SP]));
  const record = renderQuestionRecord({ number: 1, origin: { kind: "relayed" }, context: { blocks: para("c"), by: "agent" }, history: [], explanations: [], question: plain("Q?"), options: [], attached: attachedOf("request", details), decision: null });
  assert.ok(record.includes(prompts.unknownSettingLabel(`a${BS}nb`)));
  assert.ok(record.includes(prompts.unknownSettingLabel(SP)));
});

// S60 (W8-R1-2): an empty list, an empty object and an input with no fields are named by fixed phrases, so that they
// never display alike.
test("S60: empty lists, empty objects, the empty text and null display differently, nested too; no fields has its phrase", async () => {
  const { renderQuestionRecord } = await import("../src/render.ts");
  const inputs = [{ settings: [] }, { settings: {} }, { settings: "" }, { settings: null }];
  const lines = inputs.map((i) => inputLines(i));
  assert.equal(new Set(lines).size, inputs.length, JSON.stringify(lines));
  const facts = inputs.map((i) => prompts.permissionFacts("T", i));
  assert.equal(new Set(facts).size, inputs.length, JSON.stringify(facts));
  assert.ok(lines[0].includes(prompts.EMPTY_LIST_PHRASE));
  assert.ok(lines[1].includes(prompts.EMPTY_OBJECT_PHRASE));
  assert.ok(facts[0].includes(prompts.EMPTY_LIST_PHRASE));
  assert.ok(facts[1].includes(prompts.EMPTY_OBJECT_PHRASE));
  const nested = [{ edits: [{}] }, { edits: [[]] }];
  assert.notEqual(inputLines(nested[0]), inputLines(nested[1]));
  assert.notEqual(prompts.permissionFacts("T", nested[0]), prompts.permissionFacts("T", nested[1]));
  assert.equal(inputLines({}), prompts.NO_INPUT_PHRASE);
  assert.ok(prompts.permissionFacts("T", {}).includes(prompts.NO_INPUT_PHRASE));
  const record = renderQuestionRecord({ number: 1, origin: { kind: "relayed" }, context: { blocks: para("c"), by: "agent" }, history: [], explanations: [], question: plain("Q?"), options: [], attached: attachedOf("request", prompts.toolInputBlocks(inputs[0])), decision: null });
  assert.ok(record.includes(prompts.EMPTY_LIST_PHRASE));
});

// S17 of the task of issue #36 (issue #59): every question the program composes asks what the user wants, and ends with
// its question mark; its options' descriptions state only how they differ, so none repeats what the others share.
test("S17: every question Interloq composes names the user as the one who decides and ends with a question mark", () => {
  const pauses = [
    { pause: "reraised", id: "A" },
    { pause: "secondClarification", id: "A" },
    { pause: "reversal", id: "A", reverses: "B" },
    { pause: "repeatedUnderNewId", id: "A", repeats: "B" },
    { pause: "disputedSelfCorrection", id: "A" },
    { pause: "idle", idle: 2 },
  ] as const;
  const questions = [
    ...pauses.map((p) => prompts.pauseQuestion(p, "review")),
    prompts.limitQuestion("Planning phase 1", 5),
    prompts.unchangedQuestion("Planning phase 1", "plan.json"),
    prompts.transportExhaustedQuestion("codex", "the review"),
    prompts.permissionQuestion("Bash", { command: "ls" }),
    prompts.permissionQuestion("Edit", { file_path: "/a" }),
    prompts.REPLY_QUESTION,
  ];
  for (const q of questions) {
    assert.match(q, /\?$/, q);
    assert.match(q.slice(q.lastIndexOf(". ") + 1), /\byou\b/i, `the question sentence does not name the user: ${q}`);
    assert.doesNotMatch(q, /How should the run continue|Should it be allowed|Should .* stand\?/, q);
  }
});

test("S17: the options Interloq composes do not repeat what they share (option descriptions lower case) (role names)", () => {
  const groups = [
    [prompts.PERMISSION_ALLOW_DESCRIPTION, prompts.PERMISSION_DENY_DESCRIPTION],
    Object.values(prompts.unchangedOptionDescriptions(false, "review")),
    Object.values(prompts.unchangedOptionDescriptions(true, "review")),
    Object.values(prompts.limitOptionDescriptions("proceed to implementation with the plan as it is")),
    Object.values(prompts.transportOptionDescriptions()),
  ];
  for (const group of groups) {
    // Every description reads after the preamble: it starts in lower case and is a clause, not a sentence of its own.
    for (const d of group) assert.match(d, /^[a-z]/, d);
    // What every option shares is described in none: "continues" for Claude Code, and the records kept apart from Stop.
    assert.ok(!group.every((d) => /continues/.test(d)), group.join(" | "));
  }
});

// W2-R1-1 and P3-R1-1 (S26): a multi-line value is a code block, and a value that needs escapes is followed by the
// escapes note; neither ends the tool's input as a list. They sit inside the item of their setting, and the settings after
// them keep their nesting: the inner timeout under `outer`, the outer one at the top level.
test("a multi-line value and its escapes note keep the nesting of the settings after them", () => {
  const timeout = "The time limit in milliseconds";
  assert.equal(
    inputLines({ outer: { command: "a\nb", timeout: 12 }, timeout: 34 }),
    `- The tool's setting named \`outer\`:\n  - The command:\n\n    \`\`\`\n    a\n    b\n    \`\`\`\n\n  - ${timeout}: \`12\`\n- ${timeout}: \`34\``,
  );
  assert.equal(
    inputLines({ outer: { command: "a\nb\r", timeout: 12 }, timeout: 34 }),
    `- The tool's setting named \`outer\`:\n  - The command:\n\n    \`\`\`\n    a\n    b\\r\n    \`\`\`\n\n    ${prompts.ESCAPED_VALUE_NOTE}\n\n  - ${timeout}: \`12\`\n- ${timeout}: \`34\``,
  );
});

// S1, moved here from test/questionRules.test.ts on 5 Oct 2026 (the requirements name this file): the one list of the
// ids of QUESTION_RULES, with the seven of issues #59, #91, #92 and #93, explainedKnowledge of issue #111 and
// sameWorkOptions of issue #183, and headingAlone, programWords and oneReading of issue #166.
const RULE_IDS = ["whetherToAsk", "sameWorkOptions", "explainedKnowledge", "selfContained", "nameThings", "noIdentifiers", "noLiterals", "kindBeforeNumber", "oneWord", "noInternalTerms", "questionLast", "headingAlone", "context", "contextNoAnnouncement", "contextBearsOnChoice", "historyApart", "purposeOwner", "askWhatUserWants", "askOutcome", "determinateOptions", "optionDifferences", "readerConsequence", "pictureForVisual", "statedWarrant", "developmentFacts", "readerInstructions", "namedActor", "programWords", "oneReading", "terms"];

test("QUESTION_RULES holds one entry per rule, with unique ids and a rule and a criterion each", () => {
  assert.deepEqual(prompts.QUESTION_RULES.map((r) => r.id), RULE_IDS);
  for (const r of prompts.QUESTION_RULES) {
    assert.ok(r.rule.trim().length > 0, r.id);
    assert.ok(r.criterion.trim().length > 0, r.id);
  }
});

test("the writer's rendering carries every rule, and the reviewer's every criterion, from the one array", () => {
  const writing = prompts.questionWritingRules();
  const review = prompts.questionReviewCriteria();
  for (const r of prompts.QUESTION_RULES) {
    assert.ok(writing.includes(r.rule), `the writing rules lack ${r.id}`);
    assert.ok(review.includes(r.criterion), `the review criteria lack ${r.id}`);
  }
});

test("no rule restates another: no two entries of QUESTION_RULES or QUESTION_FORMAT share an id or a text", () => {
  const ids = [...prompts.QUESTION_RULES.map((r) => r.id), ...prompts.QUESTION_FORMAT.map((c) => c.id)];
  assert.equal(new Set(ids).size, ids.length);
  const texts = [...prompts.QUESTION_RULES.flatMap((r) => [r.rule, r.criterion]), ...prompts.QUESTION_FORMAT.flatMap((c) => [c.text, c.criterion])].filter((x) => x !== "");
  assert.equal(new Set(texts).size, texts.length);
});

// Issue #95 (S5): whether to ask is stated once, in QUESTION_RULES; no prompt that asks for a question states an inclusion
// test of its own beside it, as questionListPrompt and questionReviewPrompt once did.
test("no prompt that asks for a question states an inclusion test of its own", () => {
  const own = [/only if its answer/, /only questions that/, /is unnecessary because/, /determines (it|the answer)/, /user alone can answer/];
  const texts: Readonly<Record<string, string>> = {
    questionListPrompt: prompts.questionListPrompt("t"),
    questionReviewPrompt: prompts.questionReviewPrompt(TEST_ROOT, 1, "continued"),
    questionRespondPrompt: prompts.questionRespondPrompt(TEST_ROOT, 1),
    initialPlanPrompt: prompts.initialPlanPrompt(TEST_ROOT, "t", true, NO_STEP_CHECKS),
    revisePlanAfterExecutionPrompt: prompts.revisePlanAfterExecutionPrompt(TEST_ROOT, "t", false, 1, { _tag: "ExecutionEnded", stop: { _tag: "Answered" }, workReview: "converged" }, NO_STEP_CHECKS),
    earlierPlanPrompt: prompts.earlierPlanPrompt(TEST_ROOT, "t", true, EARLIER_ROOT, NO_STEP_CHECKS),
    planRespondPrompt: prompts.planRespondPrompt(TEST_ROOT, 1, 1, NO_STEP_CHECKS),
    clarificationTurnOpenPrompt: prompts.clarificationTurnOpenPrompt(TEST_ROOT),
    followUpClarificationPrompt: prompts.followUpClarificationPrompt(TEST_ROOT, "r.json", [{ id: "G-R1-1", kind: "unresolved" }]),
    termsPrompt: prompts.termsPrompt(TEST_ROOT, "t"),
    executePrompt: prompts.executePrompt(TEST_ROOT, "t", true, NO_STEP_CHECKS),
  };
  for (const [name, text] of Object.entries(texts)) {
    const outside = text.split(prompts.questionWritingRules()).join("").split(prompts.questionReviewCriteria()).join("");
    for (const pattern of own) assert.doesNotMatch(outside, pattern, `${name} states its own inclusion test`);
  }
});

// Issue #112: the review and response prompts of the question list and the terms say why their disputes are not put to
// the user; the plan's do not, since its disputes stay the user's.
test("issue #112: WORDING_DISPUTES reaches the question list's and the terms' review and response prompts, and not the plan's", () => {
  for (const round of [1, 2]) {
    for (const p of [prompts.questionReviewPrompt(TEST_ROOT, round, "continued"), prompts.questionRespondPrompt(TEST_ROOT, round), prompts.termsReviewPrompt(TEST_ROOT, round, "continued"), prompts.termsRespondPrompt(TEST_ROOT, round)]) assert.ok(p.includes(prompts.WORDING_DISPUTES));
    for (const p of [prompts.planReviewPrompt(TEST_ROOT, 1, round, true, NO_STEP_CHECKS, "continued"), prompts.planRespondPrompt(TEST_ROOT, 1, round, NO_STEP_CHECKS)]) assert.ok(!p.includes(prompts.WORDING_DISPUTES));
  }
  for (const reason of ["cannot judge", "same rules", "time"]) assert.ok(prompts.WORDING_DISPUTES.includes(reason), reason);
});

// Issue #112: the format clause that tells an agent what an explanation holds, and the validation that checks it, agree:
// one or more senses, none blank. An explanation built as the clause says passes; one that breaks it does not.
test("issue #112: the explanations clause states the senses that questionProblems checks", async () => {
  const { questionProblems } = await import("../src/question.ts");
  const clause = prompts.QUESTION_FORMAT.find((c) => c.id === "explanations")!;
  for (const words of ["senses", "one or more", "non-empty", "in the order given"]) assert.ok(clause.text.includes(words), words);
  const rule = prompts.QUESTION_RULES.find((r) => r.id === "terms")!;
  for (const text of [rule.rule, rule.criterion]) assert.match(text, /sense/);
  const question = (senses: readonly string[]) => ({
    history: [],
    context: [{ kind: "paragraph" as const, pieces: [{ text: "Interloq asks this.", ref: "", code: false }] }],
    question: [{ text: "Should ", ref: "", code: false }, { text: "zod", ref: "z", code: false }, { text: " be declared?", ref: "", code: false }],
    explanations: [{ id: "z", term: "zod", senses }],
    options: [],
  });
  assert.deepEqual(questionProblems(question(["A library.", "In this program, the SDK's input library."])), []);
  assert.deepEqual(questionProblems(question([])).map((p) => p.kind), ["noSense"]);
  assert.deepEqual(questionProblems(question(["A library.", ""])).map((p) => p.kind), ["blankSense"]);
  for (const kind of ["noSense", "blankSense"] as const) assert.ok(prompts.questionRepairPrompt([{ where: "Q1", problems: [{ kind, subject: "zod" }] }]).includes(clause.text) || prompts.questionRepairPrompt([{ where: "Q1", problems: [{ kind, subject: "zod" }] }]).includes(rule.rule), kind);
});

// Issue #117: each execution phase runs in a session of its own, which has not seen the planning, so its prompt names the
// task, the requirements where the question phase ran, and the user's decisions.
test("issue #117: executePrompt names the task, the requirements where they exist, and user-decisions.md", async () => {
  const { scriptedTask } = await import("./helpers.ts");
  const withRequirements = prompts.executePrompt(TEST_ROOT, scriptedTask, true, NO_STEP_CHECKS);
  assert.ok(withRequirements.includes(`Task: ${scriptedTask}`), withRequirements);
  assert.ok(withRequirements.includes(prompts.requirementsSentence(TEST_ROOT)));
  assert.ok(prompts.initialPlanPrompt(TEST_ROOT, scriptedTask, true, NO_STEP_CHECKS).includes(prompts.requirementsSentence(TEST_ROOT)), "the planning and the execution name the requirements alike");
  assert.ok(withRequirements.includes(prompts.userDecisionsSentence(TEST_ROOT)));
  const without = prompts.executePrompt(TEST_ROOT, scriptedTask, false, NO_STEP_CHECKS);
  assert.ok(without.includes(`Task: ${scriptedTask}`));
  assert.ok(!without.includes(prompts.requirementsSentence(TEST_ROOT)));
  assert.ok(!prompts.initialPlanPrompt(TEST_ROOT, scriptedTask, false, NO_STEP_CHECKS).includes(prompts.requirementsSentence(TEST_ROOT)));
  assert.ok(without.includes(prompts.userDecisionsSentence(TEST_ROOT)));
});

// Issue #117: the work response runs in the main session, the execution in a session of its own, so the response's
// prompt carries the execution's report and the plan instead of saying they are in its context.
test("issue #117: workRespondPrompt carries the execution's report and the plan, and does not say they are in its context", () => {
  const execution = { outcome: { status: "needs_input" as const, summary: "the summary of S1", question: "A or B?", remainingWork: "S2 and S3", userInput: "B", checks: [], testFirst: [] }, plan: "# The plan\n\nS1 done\n" };
  const text = prompts.workRespondPrompt(TEST_ROOT, 1, 1, { review: { issues: [] }, log: [], records: null }, execution, "t");
  for (const part of [execution.outcome.summary, execution.outcome.remainingWork, execution.outcome.question, execution.outcome.status, execution.plan]) assert.ok(text.includes(part), part);
  assert.doesNotMatch(text, /in your context/);
});

test("refinementInProgressText names the item and how to go on (issue #191)", () => {
  assert.equal(prompts.refinementInProgressText("131"), "item 131 is already being refined; open its run's tab or wait for its end");
});

test("runInProgressText: the article follows the mode (issue #120, S18)", () => {
  assert.equal(prompts.runInProgressText("implementation"), "an implementation run is in progress; stop it or wait for its end");
  assert.equal(prompts.runInProgressText("refinement"), "a refinement run is in progress; stop it or wait for its end");
});

// Issue #122 (G-R1-1): the work response runs in its work review's own session and can read no file, so its prompt
// carries the task, requirements.md where the run has one, and user-decisions.md.
test("issue #122: workRespondPrompt embeds the task, the requirements and the user's decisions", () => {
  const records = { changes: "the diff", requirements: "# Requirements\n\nThe confirmed requirement R1.", decisions: "## Stop in execution phase 1\n\nPostgreSQL" };
  const text = prompts.workRespondPrompt(TEST_ROOT, 1, 1, { review: { issues: [] }, log: [], records }, workExecution, "The task text of item 1");
  for (const part of ["The task text of item 1", records.requirements, records.decisions, records.changes]) assert.ok(text.includes(part), part);
  assert.match(text, /requirements\.md/);
  const without = prompts.workRespondPrompt(TEST_ROOT, 1, 1, { review: { issues: [] }, log: [], records: { ...records, requirements: null } }, workExecution, "The task text of item 1");
  assert.doesNotMatch(without, /requirements\.md/);
  assert.ok(without.includes(records.decisions));
});

// Issue #122: a planning phase runs in a session of its own, so the prompts that start one name what the main session
// used to carry: the task, requirements.md where the run has one, and user-decisions.md.
test("issue #122: the initial plan prompt names user-decisions.md", () => {
  assert.ok(prompts.initialPlanPrompt(TEST_ROOT, "t", false, NO_STEP_CHECKS).includes(prompts.userDecisionsSentence(TEST_ROOT)));
  assert.ok(prompts.initialPlanPrompt(TEST_ROOT, "t", true, NO_STEP_CHECKS).includes(prompts.userDecisionsSentence(TEST_ROOT)));
});

test("issue #122: the revision prompt carries the task and names requirements.md, only with requirements, and user-decisions.md", () => {
  const end = { _tag: "ExecutionEnded", stop: null, workReview: "converged" } as const;
  const withReq = prompts.revisePlanAfterExecutionPrompt(TEST_ROOT, "The task text of item 1", true, 1, end, NO_STEP_CHECKS);
  assert.ok(withReq.includes("The task text of item 1"));
  assert.ok(withReq.includes(prompts.requirementsSentence(TEST_ROOT)));
  assert.ok(withReq.includes(prompts.userDecisionsSentence(TEST_ROOT)));
  assert.match(withReq, /session of its own/);
  const without = prompts.revisePlanAfterExecutionPrompt(TEST_ROOT, "The task text of item 1", false, 1, end, NO_STEP_CHECKS);
  assert.ok(!without.includes(prompts.requirementsSentence(TEST_ROOT)));
  assert.ok(without.includes(prompts.userDecisionsSentence(TEST_ROOT)));
  assert.match(without, /^Execution phase 1 has ended\./);
});

// Issue #137 (Q1): each kind of attached material has a heading of its own, the one source of every reader's heading.
test("attachedHeading: a distinct, non-blank heading per kind; the reason's is the developer's name", async () => {
  const { ATTACHED_KINDS } = await import("../src/question.ts");
  const headings = ATTACHED_KINDS.map((k) => prompts.attachedHeading(k));
  assert.ok(headings.every((h) => h.trim() !== ""), headings.join(" | "));
  assert.equal(new Set(headings).size, headings.length);
  assert.equal(prompts.attachedHeading("reason"), "Why You're Being Asked This");
});

// Issue #137: the material now follows the question on the page and precedes it in conversation.md, so a question
// names it by its heading and says neither "above" nor "below".
test("the questions and facts that point at attached material name it by its heading, without a direction", () => {
  const texts: readonly (readonly [string, string])[] = [
    [prompts.permissionQuestion("Bash", { command: "ls" }), prompts.attachedHeading("request")],
    [prompts.permissionQuestion("Edit", { file_path: "/x" }), prompts.attachedHeading("request")],
    [prompts.permissionQuestion("WebFetch", { url: "https://x" }), prompts.attachedHeading("request")],
    [prompts.permissionQuestion("Other", { a: 1 }), prompts.attachedHeading("request")],
    [prompts.permissionFacts("Bash", { command: "ls" }), prompts.attachedHeading("request")],
    [prompts.transportExhaustedQuestion("codex", "the review"), prompts.attachedHeading("fault")],
  ];
  for (const [text, heading] of texts) {
    assert.ok(text.includes(heading), `${heading} in ${text}`);
    assert.ok(!/\b(above|below)\b/.test(text), text);
  }
});

// Issue #133: the decision page's heading is the question after "Your Choice:", and an equivalence link says what it names.
test("decisionRegionName is YOUR_CHOICE and the question; equivalenceLinkName names the mark and the entry", () => {
  assert.equal(prompts.YOUR_CHOICE, "Your Choice:");
  assert.equal(prompts.decisionRegionName("Which database should the service use?"), "Your Choice: Which database should the service use?");
  assert.equal(prompts.equivalenceLinkName("†", "Advantage 2:", "One file."), "†: the same point as Advantage 2: One file.");
});

// Issue #157: the texts of a stop after a process ending name the ending and the steps recorded.
test("the texts of a process ending name the ending, the attempts and the steps, or say that there are none", () => {
  const bus = { kind: "signal" as const, signal: "SIGBUS" };
  assert.equal(prompts.processEndText(bus), "killed by signal SIGBUS");
  assert.equal(prompts.processEndText({ kind: "exit", code: 1 }), "exited with code 1");
  const question = prompts.processEndedQuestion(bus, 4);
  assert.ok(question.includes("killed by signal SIGBUS") && question.includes("4"), question);
  const done = [{ id: "S1", label: "Write the parser" }];
  const unfinished = [{ id: "S2", label: "Test the\nparser" }];
  assert.ok(prompts.processEndedSummary(done).includes("S1 (Write the parser)"));
  assert.ok(prompts.processEndedRemaining(unfinished).includes("S2 (Test the parser)"), "a label is written on one line");
  assert.notEqual(prompts.processEndedSummary([]), "");
  assert.notEqual(prompts.processEndedRemaining([]), "");
});

// Issue #156: the rule that tells Claude Code when to mark a disagreement and the validation that reads the mark agree:
// the rule names the field the question list's and the terms' schemas carry, and the round reads it as the rule says.
test("issue #156: TASK_DISPUTE_RULE names the mark the two response schemas carry, and the round reads it as the rule says", async () => {
  const { validateReview, validateRound } = await import("../src/round.ts");
  const { respond, issue } = await import("./helpers.ts");
  const { Result } = await import("effect");
  for (const round of [1, 2]) {
    for (const p of [prompts.questionRespondPrompt(TEST_ROOT, round), prompts.termsRespondPrompt(TEST_ROOT, round)]) assert.ok(p.includes(prompts.TASK_DISPUTE_RULE));
    for (const p of [prompts.planRespondPrompt(TEST_ROOT, 1, round, NO_STEP_CHECKS), prompts.decisionRespondPrompt(TEST_ROOT, 1, round), prompts.requirementsRespondPrompt(TEST_ROOT, round), prompts.workRespondPrompt(TEST_ROOT, 1, round, { review: { issues: [] }, log: [], records: null }, workExecution, "t")]) {
      assert.ok(!p.includes(prompts.TASK_DISPUTE_RULE));
    }
  }
  assert.ok(prompts.TASK_DISPUTE_RULE.includes(S.TASK_DISPUTE_FIELD));
  assert.ok(S.TASK_DISPUTE_FIELD in S.MarkedDisposition.fields);
  for (const schema of [S.QuestionListResponse, S.TermsResponse]) {
    const decoded = Schema.decodeUnknownSync(schema)({ ...respond([["A", "rejected", true]]), correction_passages: [], questions: [], entries: [] });
    assert.equal((decoded.dispositions[0] as Record<string, unknown>)[S.TASK_DISPUTE_FIELD], true);
  }
  const reviewed = Result.getOrThrow(validateReview({ issues: [issue("A"), issue("B")] }));
  const r = Result.getOrThrow(validateRound(reviewed, respond([["A", "rejected", true], ["B", "accepted", true]]), [], 0, 1, "Q"));
  assert.deepEqual(r.dispositions.map((d) => d.taskDispute), [true, false]);
});

test("issue #156: WORDING_DISPUTES says a marked disagreement is put to the user; the settled line claims no wording", () => {
  assert.ok(prompts.WORDING_DISPUTES.includes(S.TASK_DISPUTE_FIELD) || prompts.WORDING_DISPUTES.includes("marks"), prompts.WORDING_DISPUTES);
  assert.match(prompts.WORDING_DISPUTES, /what the task requires/);
  assert.match(prompts.WORDING_DISPUTES, /raises the issue again/);
  const line = prompts.unmarkedDisputeLine({ pause: "reraised", id: "Q-R1-1" }, "Question review");
  assert.ok(!/concerns how a question to the user is worded/.test(line), line);
  assert.match(line, /did not mark this disagreement as one about what the task requires/);
  assert.match(line, /settle it between themselves/);
});

test("issue #156: the log rules name the mark", () => {
  assert.ok(prompts.questionReviewPrompt(TEST_ROOT, 1, "continued").includes(`${S.TASK_DISPUTE_FIELD} is true where`));
});

// P1-R1-2: the corrective prompt and its repair name the mark among what may differ for the correctable ids, and the
// validation accepts a change of a correctable disposition's action and mark and refuses a change of another's mark.
test("issue #156: the corrective prompt names the mark, and correctiveValidation accepts exactly the changes it allows", async () => {
  const { correctiveValidation } = await import("../src/round.ts");
  const { respond } = await import("./helpers.ts");
  const { Result } = await import("effect");
  const prompt = prompts.correctivePrompt(TEST_ROOT, "questions.json", 1, ["A"]);
  assert.match(prompt, new RegExp(`Only the action, the rationale, ${S.CONCERN_FIELD}, ${S.REMEDY_FIELD}, ${S.RESOLUTION_FIELD} and, where your response carries them, ${S.TASK_DISPUTE_FIELD}, ${S.WORK_EFFECT_FIELD} and ${S.CORRECTION_SCOPE_FIELD} of A may differ`));
  assert.ok(prompts.correctionRepairPrompt({ changedIds: ["B"], other: [] }, ["A"]).includes(S.TASK_DISPUTE_FIELD));
  const previous = respond([["A", "accepted"], ["B", "rejected"]]);
  const validate = correctiveValidation(previous, ["A"]);
  assert.ok(Result.isSuccess(validate(respond([["A", "rejected", true], ["B", "rejected"]]))));
  const refused = validate(respond([["A", "accepted"], ["B", "rejected", true]]));
  assert.ok(Result.isFailure(refused));
  assert.deepEqual((refused.failure.error as { changedIds: readonly string[] }).changedIds, ["B"]);
});

// Issue #165 (requirements Q1): a round in a new Codex thread gets the first round's whole instructions for that round,
// preceded by newThreadSentence; a round in the continued thread keeps the later-round text; round 1 is unchanged.
{
  const SAME_RULES = "under the same rules as before";
  const cases: ReadonlyArray<[string, (round: number, thread: "continued" | "new") => string, string, string]> = [
    ["question list", (r, t) => prompts.questionReviewPrompt(TEST_ROOT, r, t), "Q", "questions-log.json"],
    ["terms", (r, t) => prompts.termsReviewPrompt(TEST_ROOT, r, t), "T", "terms-log.json"],
    ["requirements", (r, t) => prompts.requirementsReviewPrompt(TEST_ROOT, r, t), "G", "requirements-log.json"],
    ["plan", (r, t) => prompts.planReviewPrompt(TEST_ROOT, 1, r, true, NO_STEP_CHECKS, t), "P1", "issue-log.json"],
    // Issue #252: the part's marker line opens the code review's prompt; the thread rule governs what follows it.
    ["work", (r, t) => prompts.workReviewPrompt(TEST_ROOT, 1, r, true, t, { _tag: "Whole" }, null).slice(prompts.reviewPartLine({ _tag: "Whole" }).length + 1), "W1", "work-review-log.json"],
    ["decision", (r, t) => prompts.decisionReviewPrompt(TEST_ROOT, "the format", 2, r, t), "D2", "decision-log.json"],
  ];
  for (const [name, prompt, prefix, log] of cases) {
    test(`the ${name} review: a new thread's round carries the first round's instructions, a continued one the later-round text`, () => {
      const continued = prompt(3, "continued");
      const fresh = prompt(3, "new");
      assert.ok(continued.includes(SAME_RULES), "the continued round lost its later-round text");
      assert.ok(!fresh.includes(SAME_RULES), "the new thread is told to follow rules it has not seen");
      assert.ok(fresh.startsWith(prompts.newThreadSentence(TEST_ROOT, log, 3)), "the new thread's prompt does not open with the new-thread sentence");
      // The first round's instructions, built for round 3: the log rules with round 3's id form.
      const firstRoundBody = prompt(1, "new").replace(/-R1-1, (\S+)-R1-2/u, `-R3-1, $1-R3-2`);
      // Issue #269, S22: the code review's later round in a new thread ends with the made-in-place reraise clause.
      const reraise = `\n${prompts.MADE_IN_PLACE_RERAISE}`;
      if (name === "work") assert.ok(fresh.endsWith(reraise), "the code review's new thread lacks the reraise clause");
      const body = name === "work" ? fresh.slice(0, -reraise.length) : fresh;
      assert.ok(body.endsWith(firstRoundBody), "the new thread's prompt is not the first round's instructions for its round");
      assert.ok(fresh.includes(`${prefix}-R3-1`));
      assert.ok(fresh.includes(log));
      assert.equal(prompt(1, "new"), prompt(1, "continued"), "round 1 depends on the thread");
      assert.ok(!prompt(1, "new").includes(prompts.newThreadSentence(TEST_ROOT, log, 1)));
    });
  }
  test("the decision review's new thread names the entries of its own decision", () => {
    assert.match(prompts.decisionReviewPrompt(TEST_ROOT, "f", 2, 3, "new"), /ids begin with D2-/u);
  });
  test("the plan review's new thread carries the step check criterion", () => {
    assert.ok(prompts.planReviewPrompt(TEST_ROOT, 1, 3, false, NO_STEP_CHECKS, "new").includes(prompts.STEP_CHECK_REVIEW_CRITERION));
  });
  test("threadRestartLine names the heading, the round, the turn's input, the limit and the setting (role names)", () => {
    const line = prompts.threadRestartLine("Plan review", 4, 826_111, 500_000, "codex");
    for (const part of ["Plan review", "826,111", "500,000", "reviewTurnInputLimit", "round 4"]) assert.ok(line.includes(part), `the line lacks ${part}`);
  });
}

// Issue #180 (Q2, Q5): a plan taken from an earlier run is revised before its review, in a session of its own, for the
// project and the requirements as they stand now; the prompt names the earlier run's directory and ends with the task.
test("issue #180: the earlier plan's prompt names the earlier run's directory, the requirements only with requirements, and ends with the task", () => {
  const withReq = prompts.earlierPlanPrompt(TEST_ROOT, "The task text of item 1", true, EARLIER_ROOT, NO_STEP_CHECKS);
  assert.ok(withReq.includes(`plan-review/${EARLIER_ROOT}/`));
  assert.ok(withReq.includes(prompts.requirementsSentence(TEST_ROOT)));
  assert.ok(withReq.includes(prompts.userDecisionsSentence(TEST_ROOT)));
  assert.match(withReq, /session of its own/);
  assert.match(withReq, /Task: The task text of item 1$/);
  assert.doesNotMatch(withReq, /Execution phase \d+ has ended/);
  const without = prompts.earlierPlanPrompt(TEST_ROOT, "The task text of item 1", false, EARLIER_ROOT, NO_STEP_CHECKS);
  assert.ok(!without.includes(prompts.requirementsSentence(TEST_ROOT)));
  assert.match(without, /Task: The task text of item 1$/);
});

test("issue #180: the lines of a taken plan and of one set aside name the earlier run's directory", () => {
  for (const line of [prompts.earlierPlanTakenLine(EARLIER_ROOT), prompts.earlierPlanSetAsideLine(EARLIER_ROOT)]) assert.ok(line.includes(`plan-review/${EARLIER_ROOT}`), line);
  assert.notEqual(prompts.earlierPlanTakenLine(EARLIER_ROOT), prompts.earlierPlanSetAsideLine(EARLIER_ROOT));
  assert.match(prompts.earlierPlanSetAsideLine(EARLIER_ROOT), /from nothing/);
});

// Issue #191: the Refinement tab's second row.
test("the second row's texts: the items' tab, its name, a run's tab named by its item, the in-progress mark and Close", () => {
  assert.equal(prompts.LIST_TAB, "Items");
  assert.equal(prompts.RUN_TABS_LABEL, "Refinement runs");
  // Issue #144: the Implementation tab's second row.
  assert.equal(prompts.IMPLEMENTATION_RUN_TABS_LABEL, "Implementation run");
  assert.equal(prompts.runTabsLabel("refinement"), prompts.RUN_TABS_LABEL);
  assert.equal(prompts.runTabsLabel("implementation"), prompts.IMPLEMENTATION_RUN_TABS_LABEL);
  assert.equal(prompts.ITEM_IN_PROGRESS, "being refined");
  assert.equal(prompts.CLOSE_RUN_TAB, "Close this run");
  assert.equal(prompts.runTabName({ id: "131", title: "short" }), prompts.itemHeadline("131", "short"));
  const long = prompts.runTabName({ id: "131", title: "a title much longer than any tab label should be" });
  assert.equal(long.length, prompts.RUN_TAB_NAME_LENGTH);
  assert.ok(long.endsWith("…"));
  assert.ok(prompts.itemHeadline("131", "a title much longer than any tab label should be").startsWith(long.slice(0, -1)));
});

// Issue #185 (F1): the revision of a parked run's plan says what the merge of its branch did; a plan taken as issue #180
// takes one says neither.
test("earlierPlanPrompt carries the sentence of its merge, and neither without one", () => {
  for (const merge of ["merged", "conflicted"] as const) {
    const text = prompts.earlierPlanPrompt(TEST_ROOT, "t", false, EARLIER_ROOT, NO_STEP_CHECKS, merge);
    assert.ok(text.includes(prompts.PARKED_MERGE_SENTENCES[merge]));
    assert.ok(!text.includes(prompts.PARKED_MERGE_SENTENCES[merge === "merged" ? "conflicted" : "merged"]));
  }
  const plain = prompts.earlierPlanPrompt(TEST_ROOT, "t", false, EARLIER_ROOT, NO_STEP_CHECKS);
  for (const sentence of Object.values(prompts.PARKED_MERGE_SENTENCES)) assert.ok(!plain.includes(sentence));
});

// Work review 2 of issue #185 (W2-R1-2): a later run that finds the repository not clean merges nothing and says why.
test("parkedMergeRefusedText names the branch and its own case, says nothing was changed, and never says give up", () => {
  const branch = "interloq/halted/1/earlier";
  const cases = [
    [{ _tag: "State", state: { _tag: "Detached" } }, "detached HEAD"],
    [{ _tag: "State", state: { _tag: "InProgress", operation: "merge" } }, "git merge is in progress"],
    [{ _tag: "State", state: { _tag: "InProgress", operation: "rebase" } }, "git rebase is in progress"],
    [{ _tag: "Unmerged" }, "unresolved conflicts"],
  ] as const;
  for (const [refusal, words] of cases) {
    const text = prompts.parkedMergeRefusedText(branch, refusal);
    assert.ok(text.includes(branch) && text.includes(words), text);
    assert.ok(text.includes("changed nothing"), text);
    assert.ok(!/give up/i.test(text), text);
  }
});

// Issue #209: the end marks among the other marks; issue #44: a run tab's name carries its ending's own mark.
test("endedTabName: the ending's mark in front of the name, distinct from the other marks", () => {
  const marks = new Set([prompts.TITLE_ENDED_MARK, prompts.TITLE_UNFINISHED_MARK, prompts.TITLE_WAITING_MARK, prompts.RUNNING_MARK, prompts.LIMIT_PAUSED_MARK]);
  assert.equal(marks.size, 5);
  for (const e of ENDINGS) assert.equal(prompts.endedTabName("x", e), `${prompts.endingMarkOf(e)} x`);
  assert.equal(prompts.endedTabName("x", SENT_BACK_PARKED), "↩ x");
});

// Issue #163 (decision Q1): the line under the choice of terms names the button the question page shows.
test("the terms-on-request note names EXPLAIN_TERMS", () => {
  assert.ok(prompts.TERMS_ON_REQUEST_NOTE.includes(prompts.EXPLAIN_TERMS));
  assert.equal(prompts.TERMS_ON_REQUEST_NOTE, "Each question will offer an Explain the terms button.");
});

// Issue #139: when a usage-limit pause ends, as a tab shows it.
test("limitPauseText: until or next try, the day only where it differs", () => {
  const from = Date.parse("2026-11-03T10:00:00Z");
  assert.equal(prompts.limitPauseText(from, Date.parse("2026-11-03T23:11:30Z"), true), "until 23:11 UTC");
  assert.equal(prompts.limitPauseText(from, Date.parse("2026-11-03T10:05:00Z"), false), "next try 10:05 UTC");
  assert.equal(prompts.limitPauseText(from, Date.parse("2026-11-04T08:00:00Z"), true), "until 4 Nov 08:00 UTC");
  assert.equal(prompts.limitPauseText(from, Date.parse("2026-12-10T00:30:00Z"), false), "next try 10 Dec 00:30 UTC");
});
test("the state texts of a run", () => {
  assert.equal(prompts.runEndedText(COMPLETED), "a run completed");
  assert.equal(prompts.runEndedText(HALTED), "a run halted");
  assert.equal(prompts.runEndedText(SENT_BACK_PARKED), "a run sent back");
  assert.ok(prompts.runLimitPausedText("until 23:11 UTC").endsWith("until 23:11 UTC"));
});

// Issue #24: the prompts call the asking before planning clarification; none names a clarification.
test("issue #24: no prompt of Gather Requirements or of planning names the old word for it", () => {
  const texts: Readonly<Record<string, string>> = {
    questionListPrompt: prompts.questionListPrompt("t"),
    clarificationTurnOpenPrompt: prompts.clarificationTurnOpenPrompt(TEST_ROOT),
    followUpClarificationPrompt: prompts.followUpClarificationPrompt(TEST_ROOT, "r.json", [{ id: "G-R1-1", kind: "unresolved" }]),
    clarificationDonePrompt: prompts.clarificationDonePrompt,
    firstClarificationOpenPrompt: prompts.firstClarificationOpenPrompt(TEST_ROOT),
    requirementsReviewPrompt: prompts.requirementsReviewPrompt(TEST_ROOT, 1, "continued"),
    requirementsRespondPrompt: prompts.requirementsRespondPrompt(TEST_ROOT, 1),
    requirementsSentence: prompts.requirementsSentence(TEST_ROOT),
    transportWhat: prompts.transportWhat("clarification"),
    unchangedRetry: prompts.unchangedOptionDescriptions(true, "review").retry,
    findingLine: prompts.requirementsFindingLine({ id: "C", kind: "unresolved" }),
  };
  for (const [name, text] of Object.entries(texts)) assert.doesNotMatch(text, /interview/i, name);
  assert.match(texts.followUpClarificationPrompt!, /Conduct a follow-up clarification with the user/);
  assert.match(texts.firstClarificationOpenPrompt!, /^Take part in clarifying the requirements with the user\./);
});

test("phaseBandLabel opens with Begin (issue #23)", () => {
  assert.equal(prompts.phaseBandLabel("Planning 1", "06:33:39 PM"), "Begin Planning 1 · 06:33:39 PM");
});
