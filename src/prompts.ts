// Prompt texts. All paths are relative to the project directory.

import type { ContextFullStep } from "./contextFull.ts";
import type { PreparationCause } from "./preparedComments.ts";
import type { PreparationStatus } from "./preparationSwitch.ts";
import { pathOf, RECORDS_DIR, recordPath, type RunRoot, type SubjectId, subjectDir } from "./artifacts.ts";
import { type GitState, type MergeRefusal, PARK_NO_VERIFY, type ParkedRecord, parkTrailerOf, rootName } from "./park.ts";
import type { AbandonLabel, ChainEndReason, ChainEntry, ChainState, ParkNote, SkipReason } from "./chain.ts";
import type { ChainSource } from "./chainQueue.ts";
import type { ParkedEnding } from "./runEnding.ts";
import type { CompletedWork, Ending, ItemReturn } from "./ending.ts";
import { type StepTestFirst, CONCERN_FIELD, REMEDY_FIELD, RESOLUTION_FIELD, CORRECTION_PASSAGES_FIELD, KEPT_PASSAGES_FIELD, FILE_CHANGE_FIELD, FIRST_PLAN_KINDS, finalCommandsOf, type FinalCommand, TASK_DISPUTE_FIELD, WORK_EFFECT_FIELD, CORRECTION_SCOPE_FIELD, CorrectionScope, type WorkEffect, type WorkEffectReply, type WorkEffects, type Resolution, type Block, type CommandLine, type StepChecks, type StepCheckRun, type ExecOutcome, type InPlaceCorrectionFile, type InPlaceOutcome, type Explanation, type LogEntry, type Piece, type PieceOption, type Review, type TermsMode } from "./schema.ts";
import type { ShownBlock } from "./pieces.ts";
import { type ClosestText, closestText } from "./closestText.ts";
import type { ClarificationStage } from "./uiEvents.ts";
import type { AttachedKind, PassNoun, PauseOrigin, QuestionOrigin } from "./question.ts";
export type { PassNoun } from "./question.ts";
import type { Skipped, SkipProblem, TurnProblem } from "./premises.ts";
import type { RunMode } from "./runMode.ts";
import type { FindingProblem, ClarificationFinding, WrittenFinding } from "./requirementsFindings.ts";
import { type AmendmentProblem, type CollectedIssue, type InPlaceProblem, type MadeInPlace, overriddenSelfCorrection, type PendingCorrection, type Repetition } from "./correctionScope.ts";
import type { ItemState } from "./tracker.ts";
import type { NamedEnd } from "./claudeEvents.ts";
import type { NetworkCode, ProcessEnd } from "./transport.ts";
import type { ManifestProblem } from "./manifestCheck.ts";
import type { CommandReport, CommandScope, Fall, SuitePart, TestCounts } from "./testCounts.ts";
import { checksByStep } from "./stepChecks.ts";
import { FIGURE_SVG_LIMIT_BYTES } from "./figure.ts";
import { programWordsText } from "./vocabulary.ts";
import { type OutsideStop, SUITE_TAIL_LINES, type SuiteFailure, type SuiteOutcome, type SuiteStop, type WorkFailure } from "./suite.ts";
import type { ProcessStatus } from "./liveOutput.ts";
import type { ReviewThread } from "./reviewThread.ts";
import type { RecurringCorrection, RecurringCorrections } from "./amendment.ts";
import type { NonEmptyPaths } from "./commitCheck.ts";
import type { ColorMode, ColorScheme } from "./colorScheme.ts";
import type { WriteCheck } from "./errors.ts";
import type { GuardedCall } from "./guardedCall.ts";
import type { TrackerOperation } from "./trackerRetry.ts";
import { AGENT_DISPLAY, AGENTS, type Agent, type ClaudeAgent, ROLE_DISPLAY, roleName, roleAndAgent, theRoleAndAgent } from "./agents.ts";
import { CODEX_CAPACITY_TYPE, CODEX_QUOTA_TYPE, CODEX_RATE_LIMIT_TYPE, CODEX_USAGE_LIMIT_TYPE, type LimitWaitBasis, USAGE_LIMIT_RETRY_SECONDS } from "./limitReset.ts";
import { TRACKER_RATE_LIMIT_FALLBACK_SECONDS } from "./trackerRateLimit.ts";

/** Issue #280: the roles as Interloq's texts name them, from ROLE_DISPLAY of src/agents.ts: inside a sentence, at its start, and as a heading. */
const IMPLEMENTER = ROLE_DISPLAY.implementer.phrase;
const REVIEWER = ROLE_DISPLAY.reviewer.phrase;
const IMPLEMENTER_AT_START = IMPLEMENTER.charAt(0).toUpperCase() + IMPLEMENTER.slice(1);
const REVIEWER_AT_START = REVIEWER.charAt(0).toUpperCase() + REVIEWER.slice(1);
const REVIEWER_NAME = ROLE_DISPLAY.reviewer.name;
/** Issue #280: the heading of the implementer's part of a round record. */
export const IMPLEMENTER_NAME = ROLE_DISPLAY.implementer.name;
export { REVIEWER_NAME };

/**
 * The run's records directory as the prompts name it, relative to the project: plan-review/<root> (issue #120). Every
 * prompt that names a record takes the run's root, so that one run's agents read and write their own run's records.
 */
export const runDir = (root: RunRoot): string => `${RECORDS_DIR}/${root}`;

const SEVERITY = `Severity: blocking = the work cannot succeed with the file as written; major = the file as written will produce a defect or omits something required; minor = everything else.`;

/**
 * Issue #38: Codex states its concern apart from its remedy on every issue, and reviews a resolution of both concerns the
 * planner gives; every first-round review prompt carries it inside logRules. validateReview refuses a blank concern or remedy.
 */
export const POSITION_REVIEW_RULE = `Every issue states ${CONCERN_FIELD}, what is at stake, independent of how it is fixed, and ${REMEDY_FIELD}, the change you propose; neither is blank, so that a different remedy can meet the same concern.
An entry of the log with source 'review' also has reviewer_position, your ${CONCERN_FIELD} and ${REMEDY_FIELD} on that issue, and planner_position, the planner's, each null where none was given; an entry with source 'review' or 'self_correction' has ${RESOLUTION_FIELD}, a resolution the planner proposes to meet both concerns (its text, and in changes each requirement, decision of the user or decided behavior it would change), or null; and investigations, the disagreements on that id that the planner was already asked to resolve before the user is asked.
Where an entry carries a planner's ${RESOLUTION_FIELD}, review it: if it does not meet your concern, raise the id again and state in the evidence why; if it does, do not raise the id. A resolution that would change a requirement or a decision of the user's is never accepted by you alone: the user decides it.`;
/**
 * Issue #38: Claude Code states its concern apart from its remedy wherever it does not accept an issue in full, and
 * looks for a resolution that meets both concerns; every response prompt carries it inside respondRules. carriesPosition
 * and validateRound in src/round.ts check what it returns.
 */
export const POSITION_RESPONSE_RULE = `On every disposition other than 'accepted', state ${CONCERN_FIELD}, the concern your position rests on, apart from ${REMEDY_FIELD}, what you do instead, both not blank, and look for a resolution that meets both your concern and Codex's (the ${CONCERN_FIELD} of its issue) within the requirements of the task, the decisions in user-decisions.md and the decided behavior of the program:
- where a resolution exists that changes none of them, carry it out as you carry out an accepted issue, set the action to 'partially_accepted', and give it in ${RESOLUTION_FIELD} with its text and an empty changes list;
- where it would change a requirement, a decision of the user or decided behavior, do not carry it out: keep your position, and give it in ${RESOLUTION_FIELD}, naming each such change in changes; the user is offered it;
- otherwise set ${RESOLUTION_FIELD} to null and say in the rationale why no resolution exists.
On a self-correction with new_action 'rejected', state ${CONCERN_FIELD} and ${REMEDY_FIELD} likewise, and look for a resolution that meets your concern and the concern behind the accepted correction: where one changes none of the user's requirements, decisions or decided behavior, carry it out and report that self-correction with new_action 'accepted', keeping the correction as amended, with the resolution in ${RESOLUTION_FIELD}; where it would change one, keep 'rejected' and give the resolution with its changes; otherwise set ${RESOLUTION_FIELD} to null.
Wherever you give a resolution, whatever the action, state ${CONCERN_FIELD} and ${REMEDY_FIELD} with it, since Codex reviews a resolution against the concern it meets. Elsewhere give ${CONCERN_FIELD} and ${REMEDY_FIELD} as empty strings and ${RESOLUTION_FIELD} as null.`;
/** Rules for the use of an issue log. They are the same for every reviewed file. */
function logRules(root: RunRoot, logFile: string, idPrefix: string, round: number, part: ReviewPart | null = null): string {
  const form = idForm(idPrefix, round, part ?? WHOLE_PART);
  return `${runDir(root)}/${logFile} is a JSON object whose 'entries' list every issue raised in earlier rounds with the planner's disposition and rationale, in order.
Every entry has id, phase, round, source, problem, action, rationale and superseded. An entry with superseded = true has been replaced by a later entry with the same id; use the later entry.
An entry with source 'review' is an issue you raised: it also has severity, location, evidence, the planner's action ('accepted', 'partially_accepted', 'rejected', 'no_change_needed' or 'clarification_requested'), and duplicate_of and reverses, each the id of an earlier issue or null. ${TASK_DISPUTE_FIELD} is true where the planner marked its disagreement with the issue as about what the task requires, not about how a question is worded; false otherwise. work_effects holds your and the planner's statements of the issue's effect on the work in that round (reviewer and planner, each ${WORK_EFFECT_FIELD} as you and the planner gave it); null where the review carries none or the planner accepted the issue.
An entry with source 'self_correction' records a correction that the planner made to its own earlier work (action 'accepted', 'plan_error' or 'correction_disputed').
Every entry with source 'review' or 'self_correction' also has ${FILE_CHANGE_FIELD}: what the program measured in the reviewed file during the planner's response in that round, for all of that round's entries together: changed (true or false), and the numbers of lines added and removed; null where nothing was measured. It is the program's measurement, not the planner's claim. If an 'accepted' or 'partially_accepted' entry's rationale describes amendments that ${FILE_CHANGE_FIELD} does not bear out, raise it as an issue.
Every entry with source 'review' or 'self_correction' also has ${KEPT_PASSAGES_FIELD}: the passages of the reviewed file that carry its correction, as the planner named them; the program requires every later response of this review to keep them, so a correction recorded there is still in the file.
${POSITION_REVIEW_RULE}
An entry with source 'user' (action 'decided_by_user') contains a decision of the user on that issue, which must be followed.
The rationale of every entry is addressed to you; read it irrespective of the action.
${runDir(root)}/reviewer-feedback.md contains feedback from the planner that concerns no single issue; take it into account.
For an entry with action 'clarification_requested', the rationale contains a question to you: if the issue is valid, raise it again under the same id and answer the question in the evidence field; if the question shows the issue to be mistaken, omit the issue.
${runDir(root)}/user-decisions.md contains input and decisions by the user, which must be followed; do not raise an issue that contradicts them.
Do not repeat an issue whose action is 'accepted' unless the file still contains the defect.
Do not repeat an issue whose action is 'rejected', 'no_change_needed', or 'partially_accepted', under the same or a different wording, unless you can state a specific error in the rationale; in that case reuse the original id and state the error in the evidence field.
Do not raise an issue whose correction would undo the correction made for an accepted issue in the log; if you consider an accepted correction wrong, reuse the id of that issue and state the error in the evidence field.
${SEVERITY}
Return an empty issues array when no issue is found.
New issues receive ids of the form ${form}1, ${form}2, and so on.`;
}

function laterRound(root: RunRoot, file: string, logFile: string, idPrefix: string, round: number, part: ReviewPart | null = null): string {
  const form = idForm(idPrefix, round, part ?? WHOLE_PART);
  return `The planner has answered your issues; the answers are in ${runDir(root)}/${logFile}, and ${runDir(root)}/${file} may have been amended.
Read both files again and review ${runDir(root)}/${file} again under the same rules as before. New issues receive ids of the form ${form}1, ${form}2, and so on.`;
}

/**
 * Issue #281: a step's test-first entries, from the latest execution phase whose report has an entry for that step, and
 * that phase's number, which the step's part of a code review is given in place of the checks it reported.
 */
export type StepRecord = Readonly<{ run: RecordRun; phase: number; testFirst: readonly StepTestFirst[] }>;
/**
 * Issue #292: the run whose execution reports hold a step's record: this run, or the earlier run whose plan this run
 * took (issue #180) or whose parked branch it merged (issue #185), named by its records directory.
 */
export type RecordRun = Readonly<{ _tag: "ThisRun" }> | Readonly<{ _tag: "EarlierRun"; root: RunRoot }>;
export const THIS_RUN: RecordRun = { _tag: "ThisRun" };
/** Issue #282: a step recorded done, as its stage's part of a code review gives it, with its record (issue #281). */
export type StageStep = Readonly<{ id: string; label: string; text: string; record: StepRecord | null }>;
/**
 * Issue #252 (requirements Q2): a part of a code review's cycle, one Codex request each: the whole work, or, since issue
 * #282 (the developer's decision of 11 Dec 2026), one stage of the plan with the steps of it recorded done, never none.
 */
export type ReviewPart =
  | Readonly<{ _tag: "Whole" }>
  | Readonly<{ _tag: "Stage"; number: number; title: string; steps: readonly [StageStep, ...StageStep[]] }>
  /** Issue #300: the batch made in place at the end of cycle `round`, reviewed alone by the next cycle's one request. */
  | Readonly<{ _tag: "Batch"; round: number }>;
export const WHOLE_PART: ReviewPart = { _tag: "Whole" };
/** Issue #252: the earlier code review whose last-read tree work-review-<k>/since-previous.diff starts from, or none. */
export type SinceReview = Readonly<{ review: number }> | null;
/** The first line of a part's review prompt, by which the scripted reviewer routes a request to its part. */
export const REVIEW_PART_MARKER = "Interloq review part:";
/** A part's key, used in file names and to route a part's requests: `whole`, or `stage-` and the stage's number (issue #282). */
export const reviewPartKey = (part: ReviewPart): string => (part._tag === "Stage" ? `stage-${part.number}` : part._tag === "Whole" ? "whole" : "batch");
export const reviewPartLine = (part: ReviewPart): string => `${REVIEW_PART_MARKER} ${reviewPartKey(part)}.`;
/**
 * The form of a part's new issue ids: `<prefix>-R<round>-` for the whole work (the code review's form before issue #252)
 * and `<prefix>-R<round>-<stage number>-` for a stage (issue #282), which cannot equal a generated self-correction id
 * (`<prefix>-S<round>-<k>`).
 */
export const idForm = (prefix: string, round: number, part: ReviewPart): string => (part._tag === "Stage" ? `${prefix}-R${round}-${part.number}-` : `${prefix}-R${round}-`);

/**
 * The opening of a later round's prompt in a new Codex thread (issue #165, requirements Q1): the thread has not seen the
 * earlier rounds, so the issue log, which carries them, is named, and the first round's instructions follow.
 */
export const newThreadSentence = (root: RunRoot, logFile: string, round: number): string =>
  `This is round ${round} of this review. Its earlier rounds were held in another conversation, which you cannot see; every issue raised in them, with the planner's disposition and rationale, is in ${runDir(root)}/${logFile}, and the reviewed file may have been amended since. Review the file again in full under the instructions below, taking that log into account.`;

/**
 * A review prompt by its round and thread (issue #165): round 1 is the first round's instructions; a later round in the
 * loop's continued thread is the later-round text, which refers to the instructions the thread holds; a later round in a
 * new thread is `newThreadSentence` and then the first round's instructions built for that round.
 */
const byThread = (round: number, thread: ReviewThread, logFile: string, root: RunRoot, later: () => string, first: () => string): string =>
  round === 1 ? first() : thread === "continued" ? later() : `${newThreadSentence(root, logFile, round)}\n${first()}`;

/** The part a line about a code review's thread names after its heading, or nothing for a loop of one thread. */
const partSuffix = (part: ReviewPart | null): string =>
  part === null ? "" : ` (${part._tag === "Stage" ? `stage ${part.number}` : part._tag === "Whole" ? "the whole work" : "the batch made in place"})`;
/**
 * The line said on the page and written to conversation.md when a review loop's next round starts a new session of the
 * reviewer (Codex's thread or a Claude Code reviewer's session) after a turn passed `reviewTurnInputLimit` (issue #165,
 * the requirements' open point).
 */
export const threadRestartLine = (heading: string, round: number, inputTokens: number, limit: number, agent: Agent, part: ReviewPart | null = null): string =>
  `${heading}${partSuffix(part)}: the last turn of ${theRoleAndAgent(agent)} took ${inputTokens.toLocaleString("en-US")} input tokens, more than the ${limit.toLocaleString("en-US")} set by reviewTurnInputLimit; round ${round} starts a new session of ${REVIEWER}, which reads the issue log instead of the earlier conversation.`;

/**
 * Issue #262: the line said and written when Codex could not resume a review thread, and the round's turn is repeated on
 * a new thread.
 */
export const threadResumeFailedLine = (heading: string, round: number, thread: string, message: string, part: ReviewPart | null = null): string =>
  `${heading}${partSuffix(part)}: ${theRoleAndAgent("codex")} could not resume thread ${thread} (${message.trim()}); round ${round} starts a new thread of ${theRoleAndAgent("codex")}, which reads the issue log instead of the earlier conversation.`;
/**
 * Issue #268 (W1-R1-1, W1-R1-3-1): the line said and written when a part's thread cannot be resumed after its loop fell
 * back to the fallback reviewer: the round goes to the fallback, not to a new Codex thread.
 */
export const resumeRefusedToFallbackLine = (heading: string, round: number, thread: string, message: string, part: ReviewPart | null = null): string =>
  `${heading}${partSuffix(part)}: ${theRoleAndAgent("codex")} could not resume thread ${thread} (${message.trim()}); round ${round} goes to the fallback reviewer.`;
/**
 * Issue #268: the line said and written when a Codex turn is refused because its thread's context window is full, naming
 * the escalation's step the round takes (`contextFullStep` of src/contextFull.ts); `thread` null for a new thread's
 * first request.
 */
const CONTEXT_FULL_CLAUSES: Readonly<Record<Exclude<ContextFullStep, "halt">, string>> = {
  newThread: `starts a new thread of ${theRoleAndAgent("codex")}, which reads the issue log instead of the earlier conversation.`,
  anotherThread: "tries once more in another new thread with the same request.",
  shorterRequest: `tries a new thread with a shorter request, which names the stage's steps by id for ${theRoleAndAgent("codex")} to read in the plan and the run's records.`,
  fallback: "goes to the fallback reviewer.",
};
export const contextFullLine = (heading: string, round: number, thread: string | null, message: string, step: Exclude<ContextFullStep, "halt">, part: ReviewPart | null = null): string =>
  `${heading}${partSuffix(part)}: the context window of ${thread === null ? "a new thread" : `thread ${thread}`} of ${theRoleAndAgent("codex")} is full (${message.trim()}); round ${round} ${CONTEXT_FULL_CLAUSES[step]}`;
/** Issue #268: the halt's text where the escalation ends: Codex's message and the count of new threads refused on their first request. */
export const contextFullHaltText = (message: string, firstRefusals: number): string =>
  `${message.trim()} (the context window was full on the first request of ${firstRefusals} new ${firstRefusals === 1 ? "thread" : "threads"} of ${theRoleAndAgent("codex")}, and no fallback reviewer could take the review)`;
/**
 * Issue #276 (requirements Q1): Codex declined a request of a check or review for a limit, and the fallback reviewer
 * makes the rest of it; the next check or review starts with Codex again.
 */
export const fallbackReviewerLine = (heading: string, round: number, declined: string, model: string, pass: PassNoun): string =>
  `${heading}, cycle ${round}: ${theRoleAndAgent("codex")} declined (${declined.trim() === "" ? "a limit" : declined.trim()}); ${ROLE_DISPLAY.reviewer.phrase} (${AGENT_DISPLAY.claudeReviewer.program}, ${model}) makes the rest of this ${pass}, and the next one starts with ${theRoleAndAgent("codex")} again.`;
/**
 * Issue #276: a Claude Code reviewer's session refused as too long after its first turn: the round goes on in a new
 * session, which reads the issue log instead of the earlier conversation.
 */
export const reviewSessionTooLongLine = (heading: string, round: number, session: string, message: string, part: ReviewPart | null = null): string =>
  `${heading}${partSuffix(part)}: the session ${session} of ${theRoleAndAgent("claudeReviewer")} is too long (${message.trim()}); round ${round} goes on in a new session, which reads the issue log instead of the earlier conversation.`;

/** The heading of the explanations of terms: in conversation.md (decision Q6) and in a relayed question's text (S13). */
export const TERMS_HEADING = "Terms:";
/**
 * The words an option's description must follow correctly (issue #59, S16 of the task of issue #36); never displayed.
 * The rule for writing an option and the reviewer's criterion both quote it.
 */
export const OPTION_DIFFERENCE_PREAMBLE = "This choice differs from the others, because if you make this choice, then unlike any other choices, ...";
/** One rule for a question put to the user: its id, the writer's imperative, and the reviewer's criterion (S1). */
export type QuestionRule = Readonly<{ id: string; rule: string; criterion: string }>;
/**
 * The one statement of the rules for every question put to the user (issues #34, #36, #58, #59; requirements items 2 and
 * 3). The prompt that asks an agent for a question carries `questionWritingRules()`, and the review that approves one
 * carries `questionReviewCriteria()`, both rendered from this array; `validateQuestion` in src/question.ts checks the
 * mechanical part under the same ids.
 */
/** Issue #183 (the developer's instruction of 20 Oct 2026): each option's time cost, where the records allow it to be measured. */
export const OPTION_TIME_COST = "State in each option's description its time cost in minutes where the records Interloq keeps of the earlier runs in this project allow it to be measured, and say that it cannot be measured where they do not.";
/** Issue #294: the phrase every statement of the closed-check rule shares. */
export const CLOSED_SET_PHRASE = "a closed set of allowed forms that fails closed";
/** Issue #294: why a check over an open set of code forms cannot be met, and its remedy; shared by the plan's and the refinement's statements of the rule. */
export const CLOSED_CHECK_SENTENCE = `No check can recognize every way code can express something: a value can reach what the check looks for through any number of aliases, spreads, arguments and imports, so a check over an open set of forms has no natural end, and each review can find a form it misses. Such a check is stated instead as ${CLOSED_SET_PHRASE}: it allows the forms it names and refuses every other, and a case it refuses is rewritten in an allowed form rather than taught to the check.`;
/** Issue #294: the question list's concern for a check the task requires, an entry of TASK_CONCERNS. */
export const CLOSED_CHECK_CONCERN = `checks over closed sets: a check the task requires stated as ${CLOSED_SET_PHRASE}, never as one that must recognize every way code can express something`;
/** Issue #294: the requirements review's criterion, in its first round after the line of what to raise. */
export const CLOSED_CHECK_REQUIREMENTS_CRITERION = `Raise an issue for a requirement whose check must recognize every way code can express something, naming as its remedy the requirement restated as ${CLOSED_SET_PHRASE}. ${CLOSED_CHECK_SENTENCE}`;
/**
 * The concerns through which a question list is discovered (the developer's instruction of 29 Oct 2026). They are
 * lenses for finding what the task's success depends on, not a checklist that owes a question each, and the inventory
 * does not claim to hold every concern a task can raise. `TASK_INVESTIGATION` gives them to the writer of the list and
 * `questionReviewPrompt` gives them to its reviewer, from this one source.
 */
export const TASK_CONCERNS: readonly string[] = [
  "correctness",
  "completeness and scope",
  "usability and accessibility",
  "security",
  "privacy and confidentiality",
  "data integrity and preservation",
  "reliability and resilience",
  "availability",
  "performance and efficiency",
  "scalability and capacity",
  "compatibility and interoperability",
  "maintainability",
  "testability and verifiability",
  CLOSED_CHECK_CONCERN,
  "operability and observability",
  "deployability and change safety",
  "portability and environmental fitness",
  "cost and resource stewardship, the user's own time and attention included",
  "safety and harm prevention",
  "legal, contractual and policy compliance",
  "consistency and predictability",
  "simplicity and proportionality",
  "adaptability and reversibility",
  "trust and transparency",
];
/** The concerns as one sentence of a prompt, from `TASK_CONCERNS` alone. */
export const taskConcernsText = (): string => `Consider at least these concerns, as lenses for finding what the task's success depends on and not as a checklist that owes a question each: ${TASK_CONCERNS.join("; ")}. The inventory is not exhaustive; consider any other concern the task or this project raises, and pass over a concern the task does not touch.`;
/**
 * How the writer of the question list finds its questions (the developer's instruction of 29 Oct 2026): from the task
 * and what accomplishing it requires, not from a survey of choices that would change a plan. The named practices are
 * examples that may bear on a choice and settle none by themselves.
 */
export const TASK_INVESTIGATION = `Understand the task and what accomplishing it requires. Work out what its success depends on, and investigate the uncertainties and the choices you find in it: its intended outcome first, what the user wants to be true once the work is done, and then the concerns below.
${taskConcernsText()}
Investigate each uncertainty or choice you find with the task, the codebase, this project's documentation, the conventions the codebase already follows, the practices that apply, and your own engineering judgment. Practices that may bear on a choice include the Twelve-Factor App, continuous delivery as Humble and Farley describe it, and test-driven development as Beck describes it; apply one where it fits, and treat none of them as settling a choice by itself.
Let each question come out of that investigation. Do not survey the choices the task contains, write a question for each and then remove the ones that do not qualify: a question exists because the investigation reached a point that needs the user, and for no other reason. You may reason about the work and about what it would cause without writing an implementation plan.`;
export const QUESTION_RULES: readonly QuestionRule[] = [
  {
    // Issues #95 and #99 (6 Oct 2026): the one statement of whether to ask, and of the premise a question's options share.
    id: "whetherToAsk",
    rule: "Ask the user only where you need the user's knowledge or decision: to establish what the task is to accomplish, or to resolve an uncertainty or choice whose consequences you cannot responsibly carry yourself. That the options would lead to different plans or different work does not establish the need, since almost every choice in a task does. Ask only if all three hold: the user's knowledge or decision is needed in that sense; nothing available settles it, neither the task text, the codebase, the project documentation, the conventions the codebase already follows, a practice that applies, nor an answer the user has already given; and a difference the reader can act on, as stated below for each option, can be named between its options. Weigh the default you would otherwise assume: a default that the codebase's conventions or a sound practice support is evidence that you may proceed without asking, and is not conclusive, so judge how well it is supported and what would follow if it were wrong. Where a wrong choice would cost the user little to correct, choose the behavior the conventions or the practice support and do not ask. Where any of the three fails, do not ask: settle the matter yourself and say what you settled. The user's time and attention are scarce, and a question spends them. Before asking, state the premise the options share, what is true if any of them is chosen. If the same sources do not settle that premise, the premise is the question, and it is asked first; a question whose options all rest on an unsettled premise is not asked until the premise is.",
    criterion: "a question is asked although the user's knowledge or decision is not needed for it, because the task text, the codebase, the project documentation, a convention the codebase already follows, an applicable practice or an earlier answer of the user settles it (name the file, the convention or the answer); or a question is asked whose stated reason shows only that the answer would change the plan or the work, with no account of what the task's success depends on here; or a question is asked whose default the codebase's conventions or a sound practice support and whose reason does not show that a wrong default would cost the user more than the question costs (name the convention or practice that supports the default); or a question is asked whose options differ in nothing the reader can act on; or every proposed answer of a question assumes a premise that none of those sources establishes (name the premise and the files that would have settled it), and the premise is not asked first.",
  },
  {
    // Issue #183 (the developer's instruction of 19 Oct 2026): an option that costs only time or usage is no choice.
    id: "sameWorkOptions",
    rule: "An option that leads to the same work as another option (the same code, tests, files committed and delivered behavior; for a question about requirements, the same requirements) and differs from it only in time or usage is not an option and is not offered. A question all of whose options lead to the same work is not asked: settle it with the option that costs least, and say what you settled.",
    criterion: "a question offers an option that leads to the same work as another option and differs from it only in time or usage, or is asked although all of its options lead to the same work.",
  },
  {
    // Issue #111 (8 Oct 2026): beside whetherToAsk, whose second clause it sharpens. The explanations exist so that a
    // reader who has never seen the code can understand a question; a question that asks him for that knowledge defeats them.
    id: "explainedKnowledge",
    rule: "Never ask the reader for knowledge that the question's own explanations exist to give him: not what a term means or should mean, and not whether a term needs explaining. Either he holds that knowledge, and the explanation is unnecessary for him, or he does not, and he cannot answer. Where a term means something particular in this program, the code settles its meaning, so read the codebase and do not ask, as the second condition of whether to ask requires. A question about which of two wordings helps the reader is not this: there the options differ in how they read, not in what they claim, and he chooses between two texts he can see.",
    criterion: "a question asks the reader what a term means or should mean, or whether a term needs explaining to him, including a term whose meaning in this program the codebase settles; a question that offers two wordings for the reader to choose between, differing in how they read and not in what they claim, is not this.",
  },
  {
    id: "selfContained",
    rule: "Make every question self-contained: it depends on nothing outside itself and its own options. Use no 'also', 'that', 'the above', 'as discussed' or other pointer to earlier material; where the question depends on an earlier decision, state that decision in its own words.",
    criterion: "a question depends on something outside itself and its own options: an 'also', 'that', 'the above' or 'as discussed', or an earlier decision pointed at instead of stated.",
  },
  {
    id: "nameThings",
    rule: "Name every thing the question is about at its first mention: not 'the file', 'the response', 'the reviewer' or 'the call' where the reader cannot know which one is meant, but 'the file being reviewed, the plan' or 'Claude Code's response to a review'.",
    criterion: "a question leaves a thing unnamed at its first mention ('the file', 'the response', 'the call') where the reader cannot know which one is meant.",
  },
  {
    id: "noIdentifiers",
    rule: "Do not use an identifier of a program (a tool name, a field name, a type, a file name, a status value, a function) without explaining it in ordinary words in the text itself.",
    criterion: "a question uses an identifier of a program (a tool name, a field name, a type, a file name, a status value, a function) without explaining it in ordinary words.",
  },
  {
    id: "noLiterals",
    rule: "Do not use a literal from the code where a word of English is meant: write 'running', not 'started'.",
    criterion: "a question uses a literal from the code where a word of English is meant, such as 'started' for 'running'.",
  },
  {
    id: "kindBeforeNumber",
    rule: "Never refer to an issue, a question, an option, a decision, a phase, a cycle or a commit by its number alone: the kind comes first and the identifier second ('Issue #6', 'phase 2', 'commit 44d39a9'). Where the reader cannot follow a reference, say what it is instead of pointing at it.",
    criterion: "a question refers to an issue, a question, an option, a decision, a phase, a cycle or a commit by its number alone, without the kind before it, or points at a reference the reader cannot follow instead of saying what it is.",
  },
  {
    id: "oneWord",
    rule: "Use one word for one thing within a question.",
    criterion: "a question uses two different words for one thing.",
  },
  {
    id: "noInternalTerms",
    // Issue #166: the program's verbs beside its nouns ("raise a step", 14 Oct 2026).
    rule: "Do not use a term of the program's internals, a noun (a report, a refusal, a disposition, a cycle, a phase, a session, a call) or a verb (raise, accept, dispose, revise, or any verb other than agree for two agents ceasing to disagree), as though it were ordinary English. Where the program's behavior is the subject, state it in ordinary words: Codex objects to a step, not Codex raises a step.",
    criterion: "a question uses a term of the program's internals, a noun (a report, a refusal, a disposition, a cycle, a phase, a session, a call) or a verb (raise, accept, dispose, revise, or a verb other than agree for two agents ceasing to disagree), as though it were ordinary English.",
  },
  {
    id: "questionLast",
    rule: "Put what the reader needs first and the question last: the interrogative sentence is the last sentence, the one the reader reaches immediately before the options, and it ends with a question mark.",
    criterion: "the interrogative sentence of a question is not its last sentence, immediately before the options.",
  },
  {
    // Issue #166 (requirements Q1): the page shows the last sentence alone, as the question's heading.
    id: "headingAlone",
    rule: "Write the interrogative sentence, the last one, so that it makes sense read alone, without the context or anything else in the question: the page shows it as the question's heading before the reader opens anything else. Name in it what it asks about, in words the reader knows, and point at nothing it does not itself state.",
    criterion: "the question's last sentence, read alone, does not make sense: it names a thing only the context identifies, uses a term only the context defines, or points at material outside itself.",
  },
  {
    id: "context",
    rule: "Precede every question with a context paragraph that states: the software components involved, each named with a description of one to three words; what each does, or could do, in the situation the question and its options describe; where in the application they are; when, during the operation of the program, they act or would act; and the purpose of that behavior, in computing terms and in human terms.",
    criterion: "a question's context paragraph is missing, or omits one of its five points: the software components involved, each with a description of one to three words; what each does, or could do, in the situation the question and its options describe; where in the application they are; when, during the operation of the program, they act or would act; the purpose of that behavior, in computing terms and in human terms.",
  },
  {
    id: "contextNoAnnouncement",
    rule: "The context paragraph begins with the first thing it describes; never open it by counting or classifying what follows ('Two parts are involved', 'Three components take part'). An opening sentence is right when it says what kind of thing these are and how they concern the reader, as 'Interloq has two interfaces and you may use either' does.",
    criterion: "a context paragraph opens by counting or classifying what follows ('Two parts are involved') instead of with the first thing it describes.",
  },
  {
    // Issue #91 (5 Oct 2026): the context states the situation and what turns on the choice.
    id: "contextBearsOnChoice",
    rule: "The context paragraph states the present situation and what turns on the choice. It includes the five points required of a context paragraph only as far as they serve that, and leaves out a point that does not bear on the choice; where the two rules disagree, this one governs. It does not recount how the situation was learned (a test run, what was measured, what was tried first); it states a decision taken elsewhere as part of the situation and offers no evidence for it; and it shows no code, file contents or instruction unless the reader is deciding what that text says. Keep a sentence only if it would be different were the reader to choose another option, or if the reader needs it to tell the options apart.",
    criterion: "a sentence of the context neither would differ under another option nor helps the reader tell the options apart: it recounts how the situation was learned, argues for a decision taken elsewhere instead of stating it, shows code, a file's contents or an instruction the reader is not deciding about, or states a point that does not bear on the choice. Where this and the criterion of the five points of a context paragraph disagree, this one governs: a point of the five left out because it does not bear on the choice is not an issue.",
  },
  {
    // Issue #133, decision Q1 (12 Oct 2026): the history is written apart from the context, and each page shows it under a heading of its own.
    id: "historyApart",
    rule: "Write the history apart from the context. The context states the present situation and the technical background the choice turns on. The history (the field `history`) states what happened before that led to the question: the reader's earlier decisions with their dates, earlier runs or issues, and what was tried; it is empty when there is none. Neither repeats the other. The rule against recounting how the situation was learned applies to the context, not to the history.",
    criterion: "a question's history is written in the context (an earlier decision, run, issue or attempt that led to the question), its background is in the history (the present situation or the technical facts the choice turns on), or one repeats the other.",
  },
  {
    id: "purposeOwner",
    rule: "Where the context states a purpose, name what the purpose belongs to (the question, a component, or the program): not 'The point is that you can look a word up', but 'Binding each explanation to its word is what allows you to find out what a word means without leaving the question.'",
    criterion: "a statement of purpose leaves unstated what the purpose belongs to, as 'The point is that …' or 'The purpose is that …' does.",
  },
  {
    id: "askWhatUserWants",
    rule: "Ask what the user wants, not how the program is: 'How do you want the terminal to show term explanations?', not 'How does the terminal show term explanations?'. The question is asked because the behavior has not been decided, so the present tense describes something that does not exist.",
    criterion: "the question sentence asks about the program in the present tense ('How does …', 'What does … show') instead of asking what the user wants ('How do you want …').",
  },
  {
    // Issue #92 (5 Oct 2026): a question asks which outcome the reader wants, not how the program is arranged.
    id: "askOutcome",
    rule: "Ask which outcome the reader wants. Never ask where a line of code goes, which module holds a value, or which of two arrangements of the same program to adopt: where two implementations are being chosen between, ask about the outcomes that differ; how the program is arranged then follows from the answer. A question in the right tense can still break this rule.",
    criterion: "a question asks where code goes, which module holds a value, or which arrangement of the same program to adopt, instead of which of the outcomes that differ the reader wants.",
  },
  {
    // Issue #96 (6 Oct 2026): the label names the outcome, the description what produces it.
    id: "determinateOptions",
    rule: "Give every option a meaning that cannot be taken two ways. Its label names the outcome the reader gets, in the reader's terms, never the mechanism that produces it; its description says what produces that outcome, so that the arguments for and against it can be worked out from what the option says, as docs/decision-making.md requires of an analysis. A label that refers to a state in time ('as they are now', 'the current one') says which: the behavior before the change, or the state at the moment of asking.",
    criterion: "a question or an option can be taken two ways (a label such as 'as they are now' that does not say whether it means the behavior before the change or the state at the moment of asking included), or an option's label names the mechanism instead of the outcome the reader gets, or its description does not say what produces that outcome, so that the arguments for and against it cannot be worked out from what it says, as docs/decision-making.md requires of an analysis.",
  },
  {
    id: "optionDifferences",
    rule: `Write each option's description so that it states only how that option differs from the other options: it must read correctly after these words, which are never shown to the user: "${OPTION_DIFFERENCE_PREAMBLE}" An aspect that two options share is described in neither of them. Where an option differs from some of the others but not all, it names which ones before stating that difference. Where it has several differences, state them in descending order of how many other options they distinguish it from.`,
    criterion: `an option's description does not read correctly after "${OPTION_DIFFERENCE_PREAMBLE}", describes an aspect it shares with another option, states a difference from only some options without naming them first, or does not order its differences by how many other options they distinguish it from.`,
  },
  {
    // Issue #92 (5 Oct 2026): each option says what choosing it changes for the reader; issue #97 (6 Oct 2026): computed
    // for the configuration the task names.
    id: "readerConsequence",
    rule: `In each option's description, state what choosing it changes for the reader, in terms the reader can act on: time spent or saved, work that falls to someone later, a risk carried, money, or what the reader must do differently while a run is going; not only what the program would do differently. Where the task names a concrete configuration (a window size, a file, a count, a version), compute each option's consequence for that configuration and state it in those terms, not in general terms or as a condition the reader must evaluate ('when X is taller than Y'); where the numbers cannot be had without building something, say so in the option. ${OPTION_TIME_COST}`,
    criterion: "an option states only what the program would do and not what choosing it changes for the reader (time, work that falls to someone later, a risk, money, or what the reader must do differently during a run); or, where the task names a concrete configuration (a window size, a file, a count, a version), an option describes its consequence in general terms or as a condition the reader must evaluate ('when X is taller than Y') instead of computing it for that configuration, without saying that it cannot be computed without building something; or an option states no time cost and does not say that its time cost cannot be measured.",
  },
  {
    // Issue #98 (the developer's instruction of 6 Oct 2026, restated as a rule on 11 Oct 2026): a question whose answer
    // requires visualizing something carries the picture, beside its prose.
    id: "pictureForVisual",
    rule: "Where the choice is about something the reader must see to judge (proportions, a layout, relative sizes, an arrangement before and after a change, any visual specification), give each option a picture of what it produces in its figure, beside its prose and never in place of it, so that the reader sees each outcome instead of constructing it from numbers. Where no picture can be made, state in the context what differs visually between the options and what that difference means to the reader. A question whose choices need no picture carries none: each figure is null.",
    criterion: "a question about a visual specification (proportions, a layout, relative sizes, an arrangement before and after a change) has options that carry no picture, while its context does not state what differs visually between them and what that difference means to the reader; or a picture does not show what its option produces: it contradicts the option's description, or leaves out the difference the question turns on; or the prose leaves the reader to construct the picture himself.",
  },
  {
    // Issue #93 (5 Oct 2026): a conclusion states its warrant.
    id: "statedWarrant",
    rule: "Where a sentence draws a conclusion ('so', 'therefore', 'which means', 'hence', 'thus'), state its warrant: the general principle that carries the grounds to the claim, and with it any fact that principle rests on which the reader cannot be expected to know. A conclusion whose warrant does not fit in one sentence belongs to a decision taken elsewhere: state that decision as the situation instead of arguing it.",
    criterion: "a sentence draws a conclusion ('so', 'therefore', 'which means', 'hence', 'thus') without the principle that carries the grounds to the claim, or without a fact that principle rests on which the reader cannot be expected to know, or argues a conclusion whose warrant does not fit in one sentence instead of stating it as a decision taken elsewhere.",
  },
  {
    // Issue #59 (5 Oct 2026): a fact about how the software is developed says that is what it is.
    id: "developmentFacts",
    rule: "Where the text states a fact about how the software is developed, built, tested or released, say that this is what it is, and never leave it in the same tense as a fact about the running program; where the reader needs its timing, name the occasion (at a commit, on every push, when someone asks for it) instead of the bare present tense. Not 'The adapter builds the options of each call and is tested against a fake of the library', which puts what happens while the program runs and what happens on a developer's machine in one tense, with nothing marking the change.",
    criterion: "a fact about how the software is developed, built, tested or released is stated, unmarked, in the same tense as a fact about the running program, or without its occasion (at a commit, on every push, when someone asks for it) where the reader needs its timing.",
  },
  {
    // Issue #59 (5 Oct 2026): the reader's own instructions are named as the reader's.
    id: "readerInstructions",
    rule: "Where the text rests on an instruction the reader wrote, state the instruction in the reader's own terms and say that it is the reader's own. Never refer to the reader's instructions by an internal name ('the repository's rules', 'the repository's instructions', 'the project's rules', 'the rules'), and never attribute an action to them: a rule does nothing; the run does something because the reader asked for it.",
    criterion: "the text refers to the reader's own instructions by an internal name ('the repository's rules', 'the repository's instructions', 'the project's rules', 'the rules') instead of stating them as the reader's own, or attributes an action to them.",
  },
  {
    // Issue #59 (5 Oct 2026): no passive without an actor where the reader needs to know who acts.
    id: "namedActor",
    rule: "Where a sentence says that something happens to the reader, to the program or to a record, and the reader needs to know who does it (who shows, who writes, who decides, who refuses), name the actor. The passive is allowed where the actor does not matter to the reader. Not 'its text is shown to you before it is written', which hides three actors in nine words.",
    criterion: "a sentence leaves out who acts where the reader needs to know it: who shows, who writes, who decides or who refuses.",
  },
  {
    // Issue #166, the developer's instruction of 19 Oct 2026: no made-up terms; the table is PROGRAM_WORDS of src/vocabulary.ts.
    id: "programWords",
    rule: `Where Interloq has a name for the thing, use that name and no other word for it. ${programWordsText()} Where Interloq has no name for it, write out an action in plain words and coin no label for it: 'stop waiting for an answer, end the run and move its work to a branch', never 'give up'. A thing Interloq has no name for may be named only after the question itself introduces it, in its text or its explanations, at its first use.`,
    criterion: "a question writes another word for something Interloq names, coins a label for an action instead of stating the action in plain words, or names a thing Interloq has no name for before the question introduces it.",
  },
  {
    // Issue #166, the developer's words of 19 Oct 2026: "A question whose grammar I have to untangle before I can read it is as useless to me as one using a word I do not know."
    id: "oneReading",
    rule: "Use each word in a sense the reader knows. Give no verb to something that cannot perform it: a field does not say anything, and a rule does nothing. Write every sentence so that it reads one way the first time: no stack of nouns that a first reading parses wrongly ('relabel an abandoned item refined'), no causative verb the reader takes for the main verb ('what do you want to make Interloq try again'); write the reading meant ('what event should cause Interloq to try again').",
    criterion: "a word is used in a sense the reader does not know, a verb is given to something that cannot perform it, or a sentence's first reading is not its meaning (quote the sentence and give the reading meant).",
  },
  {
    id: "terms",
    rule: "List in explanations every word or phrase that a reader who has never seen this codebase may not know (the program's vocabulary, an SDK's, a third-party library's), each with one or more plain, non-empty senses: definitions in ordinary words, not cross-references; and let every piece of the text that uses it, wherever it occurs, refer to that explanation.",
    criterion: "a word or phrase that a reader who has never seen this codebase may not know has no explanation, or a piece that uses it does not refer to it, or a sense of its explanation is empty, a cross-reference, or does not make it intelligible.",
  },
];
/** The rules as the writer of a question reads them. */
export function questionWritingRules(): string {
  return `Rules for every question put to the user. A reader who has never seen this codebase must be able to understand and answer it; the rules apply to its context, its question, its options and its explanations alike.
${QUESTION_RULES.map((r) => `- ${r.rule}`).join("\n")}`;
}
/** The rules as the reviewer of a question reads them. */
export function questionReviewCriteria(): string {
  return `A reader who has never seen this codebase must be able to understand and answer every question put to the user. Raise an issue when:
${QUESTION_RULES.map((r) => `- ${r.criterion}`).join("\n")}
${QUESTION_FORMAT.filter((c) => c.kind === "prose").map((c) => `- ${c.criterion}`).join("\n")}`;
}

/**
 * The line openings that the clause `inline` names to the writers as examples of what a plain piece never opens (issue
 * #94): a heading, a block quote, the list markers, a tilde fence, an HTML block, an indented code block (four spaces or a
 * tab). piecesMarkdown of src/pieces.ts writes each of them so that it is shown as its characters.
 */
export const PLAIN_BLOCK_OPENERS: readonly string[] = ["#", ">", "-", "+", "*", "1.", "1)", "~~~", "<div>", "    ", "\t"];
/** An opener as the clause `inline` names it: whitespace in words, any other opener between quotation marks. */
export const blockOpenerName = (opener: string): string => (opener === "\t" ? "a tab" : opener === "    " ? "four spaces" : `'${opener}'`);

/**
 * One clause of how a question's text is written as pieces (S4 of the task of issue #36): a data clause the validation
 * of src/question.ts enforces, or a prose clause that is stated to the writers and to the reviewers and not checked,
 * since checking it would mean reading Markdown (its effect on the display is tested in the page).
 */
export type FormatClause = Readonly<{ id: string; kind: "data" | "prose"; text: string; criterion: string }>;
/** The one statement of how a question's text is written as pieces and blocks (S4; decisions Q1 and Q2 of the task). */
export const QUESTION_FORMAT: readonly FormatClause[] = [
  {
    id: "blocks",
    kind: "data",
    text: 'Write a context, a history (and any details) as a list of blocks, each with its kind: a paragraph (kind "paragraph", with its pieces), a bulleted list (kind "list", with its items, each with its level, 0 at the top and one more per nesting, and its pieces), or a code block (kind "code", with its text, a value shown exactly).',
    criterion: "",
  },
  {
    // W2-R1-1, P3-R1-1 (S26): how normalizedRuns of src/pieces.ts lays out a list interrupted by other blocks.
    id: "interrupted",
    kind: "data",
    text: "A code block or a paragraph that stands between two lists is shown inside the last item of the list before it, and the list after it continues that list at its levels: to show a multi-line value of a list item, put its code block right after the list that ends with that item, and continue the remaining items in a new list.",
    criterion: "",
  },
  {
    id: "pieces",
    kind: "data",
    text: 'Write every text (the question, each paragraph and list item, each option\'s label and description) as a sequence of pieces, each with text, ref and code. A plain piece has ref "" and code false; the pieces\' texts, joined one after another, are the sentence.',
    criterion: "",
  },
  {
    // Issue #98: an option's picture; figureOf of src/figure.ts checks its alt text, its size and its root element, and
    // the page alone sanitizes its markup.
    id: "figure",
    kind: "data",
    text: "Each option has figure: null, or a picture of what that option produces, with svg and alt. svg is the markup of one SVG image whose root element is svg, with a viewBox so that it scales to the width of its card, at most 64 KiB; it is drawn with shapes and text only: no script, foreignObject, image, style element or attribute, link, animation, or reference to anything outside the image. alt is a sentence, never blank, saying what the picture shows, which a screen reader reads and a viewer that cannot draw the picture shows.",
    criterion: "",
  },
  {
    id: "refPiece",
    kind: "data",
    text: "A word or phrase that needs an explanation is a piece of its own whose ref is the id of that explanation and whose text is the words exactly as they stand in the sentence, never empty: \"execution calls\" and \"Execution call\" are two pieces that refer to one explanation.",
    criterion: "",
  },
  {
    id: "explanations",
    kind: "data",
    text: "explanations: one list per question, referred to from all of its parts. Each entry has an id unique in the question, term (the name of the word or phrase, as a reader would look it up) and senses, and at least one piece refers to it. The term is non-empty. senses is a list of one or more non-empty texts, each a definition in ordinary words; give a second sense only where the term has two meanings that both bear on the question, as a dictionary gives more than one sense of a word, and the reader is shown them numbered in the order given. Every question carries all of its own explanations, even where an earlier question explained the same term.",
    criterion: "",
  },
  {
    id: "code",
    kind: "data",
    text: "A piece with code true, and a code block, shows a literal value (a command, a file name, a setting) exactly as it is; never add a ref to it.",
    criterion: "",
  },
  {
    // W3-R1-1 (S29): a code span shows a line break as a space, so a value of several lines is a code block.
    id: "codeLine",
    kind: "data",
    text: "A code piece holds one line: a value of several lines is a code block, never a code piece.",
    criterion: "",
  },
  {
    // W5-R1-1 (S33): two code spans written side by side are read as one span holding their backticks.
    id: "codeAdjacent",
    kind: "data",
    text: "Two code pieces never stand next to each other, not even with an empty piece between them: one value is one code piece, and two values have words between them.",
    criterion: "",
  },
  {
    // S37 (the developer's decision of 4 Oct 2026): piecesMarkdown of src/pieces.ts escapes every backtick of a plain piece.
    // Issue #94 (5 Oct 2026): plainMarkdown of src/pieces.ts writes what would open a block at the start of a line as its characters.
    id: "inline",
    kind: "prose",
    text: `A plain piece carries emphasis and links only, never code: each begins and ends inside that one plain piece, and a backtick in a plain piece is shown as a backtick character. A plain piece never opens a block: whatever a line begins with (${PLAIN_BLOCK_OPENERS.map(blockOpenerName).join(", ")}) is shown as those characters, so a heading, a list, a quotation or a code block is written as a block of its kind, never as Markdown in a piece. Every literal value (a command, a file name, a setting) is its own code piece. A piece that refers to an explanation carries no formatting at all.`,
    criterion: "a literal value is written between backticks in a plain piece rather than as its own code piece, a piece's emphasis or link does not begin and end inside that one plain piece, a piece that refers to an explanation carries formatting, or a plain piece relies on Markdown that opens a heading, a list, a quotation or a code block.",
  },
];
/** The format as the writer of a question reads it (S4). */
export const QUESTION_TEXT_FORMAT = `How the text of a question is written:
${QUESTION_FORMAT.map((c) => `- ${c.text}`).join("\n")}`;

/** Some clauses of the format, by id, as a writer reads them. */
const formatClauses = (ids: readonly string[]): string => QUESTION_FORMAT.filter((c) => ids.includes(c.id)).map((c) => `- ${c.text}`).join("\n");

/**
 * The clauses that bind one kind of reply beyond the format (S6, S9): an agreed question's wording kept by the call that
 * divides it into pieces (decision Q1), and a context call's literals, options and supplied references (decisions F1 and
 * G-R1-1). The repair prompt cites them by id like the rules.
 */
export const KEEP_WORDING = "Keep the wording of each agreed question exactly: every field's words, joined in order, and its blocks, their kinds and list levels, must be what the agreed question list, questions.json, holds; only the division into pieces and the references to explanations are yours.";
export const KEEP_LITERALS =
  "Keep every value of the details exactly as it is, in its order and in its form, and add none: every code block and every code piece (a text, a number, a name), and every phrase in parentheses that stands for a value (yes or no, none, an empty list, object or text, whitespace alone), each still code or still a phrase as it was given. Add no explanation to any of them.";
export const KEEP_OPTIONS = "Keep every option, in its position: you may rephrase its label and description, but not add, remove or reorder options.";
export const KEEP_SUPPLIED_REFS =
  "Keep every code piece that Interloq supplied with a ref (the name of a tool's setting that Interloq explains) exactly as supplied and in its place, with its ref and with an explanation of that id. No other piece carries that ref, in any part of the question: add no ref to any other code piece or code block, even one of the same text.";
/** Issue #98: a call that rephrases or divides a question keeps every option's picture. */
/** An option's picture as the decision analysis reads it and a surface that cannot draw it shows it (issue #98). */
export const pictureText = (alt: string): string => `Picture: ${alt}`;
/** Issue #247: the accessible name of an option's picture, the control that enlarges it and never chooses. */
export const enlargePictureName = (alt: string): string => `Enlarge picture: ${alt}`;
/** Issue #247: the label of the enlarged picture's close control. */
export const CLOSE_PICTURE = "Close picture";
export const KEEP_FIGURES = "Keep every option's figure exactly as given, in its option's position, and null where it is null: add, change, remove or move none.";
const BOUND_CLAUSES: Readonly<Record<string, string>> = { keepWording: KEEP_WORDING, keepLiterals: KEEP_LITERALS, keepOptions: KEEP_OPTIONS, keepSuppliedRefs: KEEP_SUPPLIED_REFS, keepFigures: KEEP_FIGURES };
/** The text of a rule, a format clause or a bound clause, by its id. */
const ruleTextOf = (id: string): string => QUESTION_RULES.find((r) => r.id === id)?.rule ?? QUESTION_FORMAT.find((c) => c.id === id)?.text ?? BOUND_CLAUSES[id] ?? "";

/**
 * The mechanically checkable part of the rules (S2, S3 of the task of issue #36): each kind of problem that the
 * validation finds, with the id of the rule, format clause or bound clause it breaks. The repair prompt cites its text.
 */
export const QUESTION_PROBLEM_KINDS = [
  "blankContext",
  "notLast",
  "unknownRef",
  "unusedExplanation",
  "duplicateExplanation",
  "blankTerm",
  "noSense",
  "blankSense",
  "blankTermPiece",
  "refOnCode",
  "multiLineCode",
  "adjacentCode",
  "bareNumber",
  "unknownQuestion",
  "wordingChanged",
  "literalChanged",
  "optionsChanged",
  "suppliedRefDropped",
  "entryCount",
  "agentInLabel",
  "figureAltBlank",
  "figureTooLarge",
  "figureNotSvg",
  "figureChanged",
  "programWord",
] as const;
export type QuestionProblemKind = (typeof QUESTION_PROBLEM_KINDS)[number];
export const QUESTION_PROBLEM_RULE: Readonly<Record<QuestionProblemKind, string>> = {
  blankContext: "context",
  notLast: "questionLast",
  unknownRef: "refPiece",
  unusedExplanation: "explanations",
  duplicateExplanation: "explanations",
  blankTerm: "explanations",
  noSense: "explanations",
  blankSense: "terms",
  blankTermPiece: "refPiece",
  refOnCode: "code",
  multiLineCode: "codeLine",
  adjacentCode: "codeAdjacent",
  bareNumber: "kindBeforeNumber",
  unknownQuestion: "keepWording",
  wordingChanged: "keepWording",
  literalChanged: "keepLiterals",
  optionsChanged: "keepOptions",
  suppliedRefDropped: "keepSuppliedRefs",
  entryCount: "keepWording",
  agentInLabel: "determinateOptions",
  figureAltBlank: "figure",
  figureTooLarge: "figure",
  figureNotSvg: "figure",
  figureChanged: "keepFigures",
  programWord: "programWords",
};
/** The kinds of problem that carry more than their subject: a picture too large, and a substitute for Interloq's word. */
type ProblemWithData = "figureTooLarge" | "programWord";
/** The kinds of problem that carry nothing beyond their subject: every kind but those of ProblemWithData. */
export const SUBJECT_PROBLEM_KINDS = QUESTION_PROBLEM_KINDS.filter((k): k is Exclude<QuestionProblemKind, ProblemWithData> => k !== "figureTooLarge" && k !== "programWord");
/**
 * One problem of a question: its kind and what it concerns (an explanation, a field, the bare reference, an option), or
 * "". A picture too large also carries its size in UTF-8 bytes (issue #98); a substitute for one of Interloq's own words,
 * the words it stands in for (issue #166).
 */
export type QuestionProblem =
  | Readonly<{ kind: Exclude<QuestionProblemKind, ProblemWithData>; subject: string }>
  | Readonly<{ kind: "figureTooLarge"; subject: string; bytes: number }>
  | Readonly<{ kind: "programWord"; subject: string; instead: readonly [string, ...string[]] }>;
/** The problems of the questions of one reply, each question named by where it is ("questions_for_user 1", "Q3"). */
export type QuestionProblems = readonly Readonly<{ where: string; problems: readonly QuestionProblem[] }>[];
/** One problem in one sentence. */
export function questionProblemText(problem: QuestionProblem): string {
  const subject = JSON.stringify(problem.subject);
  switch (problem.kind) {
    case "blankContext":
      return "the context paragraph is empty";
    case "notLast":
      return "the question does not end with its interrogative sentence and a question mark";
    case "unknownRef":
      return `a piece refers to ${subject}, which is the id of no entry of explanations`;
    case "unusedExplanation":
      return `the explanation of ${subject} is referred to by no piece`;
    case "duplicateExplanation":
      return `the id ${subject} is given to more than one explanation`;
    case "blankTerm":
      return `the explanation ${subject} has an empty term`;
    case "noSense":
      return `the term ${subject} has no sense: its senses list is empty`;
    case "blankSense":
      return `${problem.subject} is empty`;
    case "blankTermPiece":
      return `a piece that refers to ${subject} has no words`;
    case "refOnCode":
      return `the literal value ${subject} refers to an explanation`;
    case "multiLineCode":
      return `the code piece ${subject} holds more than one line`;
    case "adjacentCode":
      return `the code piece ${subject} stands right after another code piece`;
    case "bareNumber":
      return `${subject} is a number without the kind of thing it numbers before it`;
    case "unknownQuestion":
      return `the explanations name ${subject}, which is not the id of a question of the agreed question list, questions.json`;
    case "wordingChanged":
      return `the words or blocks of its field ${subject} differ from the agreed question`;
    case "literalChanged":
      return "a literal value of the details was changed, removed, added or moved";
    case "optionsChanged":
      return "the options were added, removed or reordered";
    case "suppliedRefDropped":
      return `the name ${subject}, which Interloq supplied with its explanation, lost its reference`;
    case "entryCount":
      return `the reply holds ${problem.subject} entries for this question; it must hold exactly one, for this question`;
    case "agentInLabel":
      return `the label ${subject} of an option names ${agentNamesText()}; write it as the outcome the reader gets, from that option's description`;
    case "figureAltBlank":
      return `the picture of ${problem.subject} has a blank alt text`;
    case "figureTooLarge":
      return `the picture of ${problem.subject} is ${problem.bytes} bytes of markup; at most ${FIGURE_SVG_LIMIT_BYTES} are allowed`;
    case "figureNotSvg":
      return `the picture of ${problem.subject} is not one SVG image whose root element is svg`;
    case "figureChanged":
      return `the picture of ${problem.subject} was added, changed, removed or moved`;
    case "programWord":
      return `the word ${subject} is not Interloq's word for this: Interloq says ${problem.instead.join(" or ")}; use its word, or write out in plain words what happens`;
  }
}
const questionProblemLines = (questions: QuestionProblems): readonly string[] => questions.map((q) => `${q.where}: ${q.problems.map(questionProblemText).join("; ")}.`);
/** The halt of QuestionInvalid. */
export function questionInvalidText(questions: QuestionProblems): string {
  return `a question for the user is invalid: ${questionProblemLines(questions).join(" ")}`;
}
/** The validation repair turn of a reply whose questions break a rule (S2): what was wrong, and the rules broken, verbatim. */
export function questionRepairPrompt(questions: QuestionProblems): string {
  const ids = [...new Set(questions.flatMap((q) => q.problems.map((p) => QUESTION_PROBLEM_RULE[p.kind])))];
  const rules = ids.map(ruleTextOf).filter((t) => t !== "").map((t) => `- ${t}`);
  return `Your structured output matched the schema, but the program cannot accept its questions for the user:
${questionProblemLines(questions).join("\n")}
The rules they break:
${rules.join("\n")}
Return the complete output again, corrected. Do not modify any file.`;
}

// ---- the skip conditions of the question list (issue #99) -----------------------------------------------------------

/**
 * The requirements on an entry's skip_if, each stated once: the field's description in the question list's prompt is made
 * of them, and the repair prompt names the one a problem breaks (the seam of issue #99).
 */
export const SKIP_IF_CLAUSES: Readonly<Record<SkipProblem["kind"], string>> = {
  unknownQuestion: "it names another question of this list by its id",
  selfReference: "never the entry's own id",
  unknownAnswer: "and the label of one of that question's proposed answers, word for word",
  cycle: "no question may depend on itself, directly or through other questions",
};
/** The field skip_if of a question-list entry, as the writer of the list reads it. */
export const SKIP_IF_FIELD = `skip_if: null when the question is to be asked whatever the other answers are. Otherwise the answer of another question that makes this question unnecessary: ${SKIP_IF_CLAUSES.unknownQuestion} (question), ${SKIP_IF_CLAUSES.selfReference}, ${SKIP_IF_CLAUSES.unknownAnswer} (answer); ${SKIP_IF_CLAUSES.cycle}. When the user chooses that answer, the program does not put this question to the user, and asks it only after the question it names. Use it where a question's options all rest on a premise that another question asks.`;
const skipProblemText = (problem: SkipProblem): string => {
  switch (problem.kind) {
    case "unknownQuestion":
      return `${problem.id}: its skip_if names ${problem.names}, which is not a question of the list`;
    case "selfReference":
      return `${problem.id}: its skip_if names the question itself`;
    case "unknownAnswer":
      return `${problem.id}: its skip_if names the answer ${JSON.stringify(problem.answer)}, which is not the label of a proposed answer of ${problem.question}`;
    case "cycle":
      return `${problem.ids.join(", ")}: their skip_if conditions form a cycle`;
  }
};
/** One problem of a list's skip conditions, as the repair prompt and the halt state it, with the requirement it breaks. */
export const skipConditionProblemLine = (problem: SkipProblem): string => `- ${skipProblemText(problem)}; ${SKIP_IF_CLAUSES[problem.kind]}.`;
/** The halt after the repair turn could not correct the skip conditions. */
export const skipConditionInvalidText = (problems: readonly SkipProblem[]): string => `the skip conditions of the question list are invalid: ${problems.map(skipProblemText).join("; ")}`;
/** The validation repair turn of a question list whose skip conditions are wrong. */
export const skipConditionRepairPrompt = (problems: readonly SkipProblem[]): string => `Your structured output matched the schema, but the program cannot accept the skip_if of its questions:
${problems.map(skipConditionProblemLine).join("\n")}
The field, as it is to be filled:
${SKIP_IF_FIELD}
Return the complete output again, corrected. Do not modify any file.`;
/** The line under a question-list entry with a skip condition, in conversation.md. */
export const skipIfLine = (condition: Readonly<{ question: string; answer: string }>): string => `Not asked if ${condition.question} is answered ${JSON.stringify(condition.answer)}.`;
/**
 * The program's note that questions were skipped, or are to be asked after all: to Claude Code after the user's message,
 * to the user, and in conversation.md.
 */
export const skippedNote = (skipped: readonly Skipped[]): string =>
  skipped
    .map((k) =>
      k.cause === "answered"
        ? `The program does not put question ${k.id} to the user: the user answered question ${k.question} ${JSON.stringify(k.answer)}, which makes it unnecessary.`
        : `The program does not put question ${k.id} to the user: question ${k.question}, on whose answer it depends, is itself skipped.`,
    )
    .join(" ");
const turnProblemText = (problem: TurnProblem): string => {
  switch (problem.kind) {
    case "summaryOmits":
      return `the summary does not name the skipped question${problem.ids.length > 1 ? "s" : ""} ${problem.ids.join(", ")}`;
    case "followUpIdBlank":
      return "a follow-up question has a blank id";
    case "followUpIdReused":
      return `the follow-up question id ${problem.id} was used before in this clarification, or twice in this reply`;
  }
};
/** The halt after the repair turn of a clarification reply could not correct it. */
export const clarificationTurnInvalidText = (problems: readonly TurnProblem[]): string => `a clarification turn is invalid: ${problems.map(turnProblemText).join("; ")}`;
/** Issue #184: the validation repair turn of a reply of the first clarification. */
export const firstClarificationReplyRepairPrompt = (problems: readonly TurnProblem[]): string => validationRepairPrompt(problems.map(turnProblemText), [followUpIdRule(), SUMMARY_SKIPPED_RULE]);
/** Issue #184: how a follow-up question of the first clarification is identified. */
const followUpIdRule = (): string => `Give each follow-up question a new id ${FOLLOW_UP_PREFIX}1, ${FOLLOW_UP_PREFIX}2, … that no earlier question of this clarification has had, and use each id once.`;
/** Issue #184: the summary's account of the questions the program skipped. */
const SUMMARY_SKIPPED_RULE = `When complete is true, the summary lists every skipped question by its id, with the answer that made it unnecessary, under the heading 'Skipped questions'.`;
/** What the follow-up clarification does with the questions the program skipped (issue #99), in its rules. */
export const SKIPPED_RULE = `A question the program reports skipped is not asked: its premise was denied by the user's answer. Ask no question before the question its skip condition names has been answered. ${SUMMARY_SKIPPED_RULE}`;

/** How a question for the user is filled (decision Q1 of the decision-support task), with the rules of every question (S1). */
export const QUESTION_OPTIONS_RULE = `Each entry of questions_for_user has a context, a history, a question, explanations and options. When the question is a choice, give two or more mutually exclusive options, each with a short label and a description; otherwise return an empty options array.
${QUESTION_TEXT_FORMAT}
${questionWritingRules()}`;

/** Rules for Claude Code's answer to a review. 'amendment' names what an accepted issue requires. */
function respondRules(root: RunRoot, amendment: string, questions = true): string {
  return `${runDir(root)}/user-decisions.md contains input and decisions by the user, which must be followed.
Evaluate each issue critically against the codebase; do not assume the reviewer is correct.
Choose one action for each issue.
'accepted': the issue is valid and ${amendment}.
'partially_accepted': a part of the issue is valid; act on that part and state in the rationale which part you do not accept and why.
'rejected': the issue is mistaken; no amendment.
'no_change_needed': the concern is valid, but the file already satisfies it or it is outside the task; no amendment; state where the file satisfies it or why it is outside the task.
'clarification_requested': you cannot evaluate the issue without an answer from the reviewer; no amendment; put the question in the rationale.
Every rationale is addressed to the reviewer and is returned to the reviewer irrespective of the action; use it for any feedback on the issue, including feedback on an accepted issue.
Put in reviewer_feedback any feedback to the reviewer that concerns no single issue, for example a wrong assumption that several issues share; otherwise return an empty string.
If an issue repeats an earlier issue under a different id, set duplicate_of to the earlier id; otherwise set it to an empty string.
If acting on an issue would undo a correction that you made for an earlier accepted issue, do not act on it: set action to 'rejected', set reverses to the id of the earlier issue, and explain the conflict in the rationale; the user will decide. Otherwise set reverses to an empty string.
Independently of the current issues: if you determine that one of your earlier dispositions, or a part of the file, was wrong, report it in self_corrections with an explanation addressed to the reviewer.
Use new_action 'accepted' with the id of an issue that you rejected earlier and now accept; act on it.
Use new_action 'rejected' with the id of an accepted issue whose correction you now consider wrong; do not act on it, the user will decide.
Use new_action 'plan_error' with an empty id for an error that concerns no issue; correct it.
Return an empty self_corrections array when there is none.
${POSITION_RESPONSE_RULE}
Return exactly one disposition per issue id. ${questions ? `Put in questions_for_user only the questions the rule on whether to ask, below, allows.
${QUESTION_OPTIONS_RULE}` : "Return an empty questions_for_user array: a point the developer must settle is what the verdict states."}
Do not use the AskUserQuestion tool.`;
}

/**
 * Issue #112: why a disagreement between the agents about how a question to the user is worded is not put to the user,
 * and, since issue #156, why one Claude Code marks as about what the task requires is. The review and response prompts
 * of the question list and of the terms carry it, and their loop pauses on a disputed issue only where Claude Code's
 * latest answer carries the mark (disputesSettledBy "agents" in src/subjects.ts).
 */
export const WORDING_DISPUTES = `In this review a disagreement between Codex and Claude Code about how a question to the user is worded is not put to the user, for three reasons. He is the one person who cannot judge it: whether a word in a question needs explaining to him is a question about what he knows, and he cannot answer it about a question he has not read. Both positions argue from the same rules for every question put to the user, which reach the writer and the reviewers alike, so the disagreement is about applying them, which this review exists to settle. And a stop costs the user time in the part of the run that exists to save it. So for such a disagreement an issue raised again, a repetition under a new id, a reversal, a disputed self-correction or a second clarification request does not stop the review, even where the instructions above say the user will decide: Claude Code's disposition stands, its rationale goes back to Codex in the next round, and Codex accepts it or argues again.
A disagreement about what the task requires is not about wording: for example, whether a question must be asked or the task text already settles it, or what the program should do. Claude Code marks such a disagreement on its disposition (${TASK_DISPUTE_FIELD}). If Codex raises the issue again, by its id or as a repetition under a new id, or another of those stops arises on it, the user is asked, with Codex's reading and Claude Code's reading as his two options. Codex may instead accept Claude Code's reading in its next review, and then the user is not asked. What stays the user's is everything about the work (the plan, the requirements, the code, what the program should do) and a question whose options differ in what they claim.`;
/**
 * Issue #156: when Claude Code marks a disposition as a disagreement about what the task requires. Only the question
 * list's and the terms' response prompts carry it, since only their schemas have the field; validateRound reads it.
 */
export const TASK_DISPUTE_RULE = `Every disposition has ${TASK_DISPUTE_FIELD}. Set it to true on a disposition you do not accept in full ('rejected', 'partially_accepted', 'no_change_needed' or 'clarification_requested') when the disagreement is about what the task requires rather than how a question is worded; when you set it, state in the rationale your reading of the task and why the task text allows it, because the user is shown Codex's issue and your rationale as the two readings. Otherwise set it to false; on 'accepted' it is ignored. A marked disagreement is put to the user if Codex raises the issue again.`;
/**
 * Issue #112 (the developer's instruction of 7 Oct 2026): where the agents disagree on what a term means, the
 * disagreement need not be resolved; both definitions are shown, as a dictionary gives more than one sense of a word.
 */
export const TWO_SENSES = "Where Codex and Claude Code disagree on what a term means and both meanings bear on the question, do not dispute it: keep both definitions as senses of the term, in the order given, and the reader is shown both, numbered, as a dictionary gives more than one sense of a word.";
/** The heading of the line in conversation.md that records a disputed issue the user was not asked about (issue #112). */
export const WORDING_DISPUTE_HEADING = "Not put to the user:";
/**
 * Issue #183: the heading of a disputed pause of the plan's or the work's review that both agents state changes nothing
 * in the work, recorded in conversation.md and said on the page instead of being asked.
 */
export const NO_WORK_EFFECT_HEADING = "Changes nothing in the work, not put to the user:";
/**
 * Issue #208: the reviewed file changed during a response that accepted no issue, declared no self-correction and applied
 * no decision. The change is measured from the round's start to the observation after the response (`lineChange`).
 */
export type UnexplainedChange = Readonly<{ fileLabel: string; heading: string; round: number; added: number; removed: number }>;
/** Issue #208: the heading of the line that records an unexplained change in conversation.md, said on the page too. */
export const UNEXPLAINED_CHANGE_HEADING = "Changed without a stated reason, not put to the user:";
/** Issue #208: the line said on the page and written to conversation.md after UNEXPLAINED_CHANGE_HEADING. */
export const unexplainedChangeLine = (change: UnexplainedChange): string =>
  `${cycleHeading(change.heading, change.round)}: ${change.fileLabel} changed (${changedLines(change)}) although ${IMPLEMENTER} accepted no point of the review, corrected nothing of its own and had no decision of yours to apply. It is not put to you: ${REVIEWER} reviews the change in cycle ${change.round + 1}.`;
/** Issue #208: the sentence appended to the next round's review prompt, so that Codex examines the change. */
export const unexplainedChangeReviewNote = (change: UnexplainedChange): string =>
  `In round ${change.round}, Claude Code changed ${change.fileLabel} (${changedLines(change)}) although it accepted no issue, declared no self-correction and had no decision of the user's to apply. Examine that change in this review as well, and raise an issue for any part of it that is not justified.`;
/** Issue #309: a correction the previous reply left without its recorded passages, which the next review verifies. */
export type UnverifiedCorrection = Readonly<{ id: string; passages: readonly string[] }>;
/** Issue #309: the corrections the next review is asked to verify, after the reply of `round` of the loop under `heading`. */
export type UnverifiedCorrections = Readonly<{ fileLabel: string; heading: string; round: number; corrections: readonly [UnverifiedCorrection, ...UnverifiedCorrection[]] }>;
/** Issue #309: the heading of the line that records, in conversation.md and on the page, the corrections sent to the reviewer to verify. */
export const UNVERIFIED_CORRECTIONS_HEADING = "Sent to the reviewer to verify, not put to the user:";
/** Issue #309: the line said on the page and written to conversation.md after UNVERIFIED_CORRECTIONS_HEADING. */
export const unverifiedCorrectionsLine = (u: UnverifiedCorrections): string => {
  const several = u.corrections.length > 1;
  const passages = u.corrections.reduce((n, c) => n + c.passages.length, 0);
  const list = u.corrections.map((c) => `${c.id} (${c.passages.map(codeSpan).join(", ")})`).join("; ");
  return `${cycleHeading(u.heading, u.round)}: ${u.fileLabel} no longer holds the ${passages > 1 ? "passages" : "passage"} recorded for ${list}, so the check of kept corrections no longer covers ${several ? "them" : "it"}. It is not put to you: ${REVIEWER} checks in cycle ${u.round + 1} that ${several ? "each correction" : "the correction"} still stands.`;
};
/** Issue #309: the note appended to the next review's prompt, which asks Codex to verify each correction. */
export const unverifiedCorrectionsReviewNote = (u: UnverifiedCorrections): string =>
  [
    `In round ${u.round}, Claude Code's revision of ${u.fileLabel} no longer holds the passages recorded for these corrections it accepted earlier in this review:`,
    ...u.corrections.map((c) => `- ${c.id}: ${c.passages.map((p) => JSON.stringify(p)).join(", ")}`),
    `For each, verify in this review that the correction still stands in ${u.fileLabel}, in whatever words. Where it stands, raise nothing for it. Where it was lost, raise an issue under that correction's id saying what is missing; this note allows raising it again.`,
  ].join("\n");
/** The lines an unexplained change added and removed, in words. */
const changedLines = (change: UnexplainedChange): string => `${change.added} ${change.added === 1 ? "line" : "lines"} added, ${change.removed} removed`;
/**
 * A disputed issue of the question list or the terms, recorded instead of a pause (issue #112). It asserts nothing
 * about what the disagreement concerns, which nothing checked; only that Claude Code did not mark it (issue #156).
 */
export const unmarkedDisputeLine = (origin: PauseOrigin, heading: string): string =>
  `${heading}: ${pauseSubject(origin)}. ${IMPLEMENTER_AT_START} did not mark this disagreement as one about what the task requires, so ${REVIEWER} and ${IMPLEMENTER} settle it between themselves; ${settledHow(origin, `, and ${REVIEWER} reads its rationale in the next cycle`)}.`;
/**
 * What becomes of a settled dispute, continuing its line after a semicolon in lower case: the implementer answers a point
 * raised again in this cycle's response; otherwise its disposition stands, followed by `rest` (code review 2 of issue #280).
 */
const settledHow = (origin: PauseOrigin, rest: string): string =>
  origin.pause === "reraised" ? `${IMPLEMENTER} answers it in this cycle's response` : `the disposition of ${IMPLEMENTER} stands${rest}`;

/**
 * Issue #183: a disputed pause of the plan's or the work's review that both agents state changes nothing in the work, as
 * recorded under NO_WORK_EFFECT_HEADING, with both positions.
 */
export const noWorkEffectDisputeLine = (origin: PauseOrigin, heading: string, reviewer: string, planner: string): string =>
  `${heading}: ${pauseSubject(origin)}. ${REVIEWER_AT_START} and ${IMPLEMENTER} both state that following either position changes nothing in the work, so it is not put to the user; ${settledHow(origin, "")}. The position of ${REVIEWER}: ${reviewer} The position of ${IMPLEMENTER}: ${planner}`;

/** Issue #183: what each agent states would differ in the work, attributed, for a disputed pause's facts and Codex's option. */
export const workEffectsFact = (effects: WorkEffects): string => `What each agent states would differ in the work if ${REVIEWER}'s position were adopted: ${statedBy(effects)}`;
/** Each agent's statement, attributed: its difference, or "nothing" for none. */
const statedBy = (effects: WorkEffects): string => `${REVIEWER_AT_START} states: ${statedText(effects.reviewer)}. ${IMPLEMENTER_AT_START} states: ${statedText(effects.planner)}.`;
const statedText = (effect: WorkEffect): string => (effect.kind === "none" ? "nothing" : effect.difference.trim().replace(/[.\s]+$/u, ""));
/** Issue #183: Codex's option of a dispute of the plan's or the work's review: the differences each agent named. */
export const followCodexChanges = (effects: WorkEffects): string => `What would differ in the work: ${statedBy(effects)}`;
/** Issue #183: Claude Code's option: the work stays without those differences. */
export const followClaudeCodeKeeps = (_effects: WorkEffects): string => "The work stays without those differences.";
/** Issue #183: what choosing Codex's position costs: a plan revision cycle where the review leaves on a decision (the work), an amended plan otherwise. */
export const followCodexCost = (leavesOnDecision: boolean): string =>
  leavesOnDecision
    ? `Interloq then revises the plan, ${IMPLEMENTER} carries out the revision and ${REVIEWER} reviews the work again: one more planning phase, execution phase and work review.`
    : `${IMPLEMENTER_AT_START} then amends the plan to follow it.`;
/** Issue #183: what choosing Claude Code's position costs. */
export const FOLLOW_CLAUDE_CODE_COST = "The review goes on with no revision.";

/** Issue #183: Codex's statement of an issue's effect on the work, as conversation.md shows it under the issue. */
export const reviewerEffectLine = (effect: WorkEffectReply): string => `${REVIEWER_NAME}: ${effectWords(effect)}`;
const effectWords = (effect: WorkEffectReply): string => (effect.kind === "none" ? "nothing in the work would differ" : `what would differ in the work: ${effect.difference}`);
/** Issue #183: Claude Code's statement on a disposition not accepted in full, as conversation.md shows it. */
export const plannerEffectLine = (effect: WorkEffectReply): string => `${IMPLEMENTER_NAME}: ${effectWords(effect)}`;

// ---- question list ------------------------------------------------------------------------------

/** The prefix of an agreed question's id (Q1, Q2, …) and of a follow-up's id (F1, F2, …), issue #35 (Q6). */
export const AGREED_QUESTION_PREFIX = "Q";
export const FOLLOW_UP_PREFIX = "F";
export function questionListPrompt(task: string): string {
  return `Do not write a plan yet. Read the task below and inspect the codebase without changing anything.
${TASK_INVESTIGATION}
Return in 'questions' the questions the investigation reached that need the user, under the rule on whether to ask, below, which decides whether each one is asked.
Each entry has these fields. id: ${AGREED_QUESTION_PREFIX}1, ${AGREED_QUESTION_PREFIX}2, and so on. context: the context paragraph that precedes the question, as the rules below describe it, as blocks. history: what happened before that led to the question, apart from the context, as the rules below describe it, as blocks; an empty list when there is none. question: one decision per question, as pieces. reason: the evidence that this question needs the user, as blocks: which of the task's concerns it bears on and what the task's success depends on here; what you investigated that did not settle it, each source named (the passage of the task, the files of the codebase, the documentation, the convention the codebase follows, the practice you considered); and what would follow if the answer in default_answer were wrong, with the support that answer has, so that the cost of a wrong default can be compared with the cost of asking the user. proposed_answers: two to four answers that are feasible in this codebase, each with a label and a description, as pieces, and its figure, a picture of what it produces or null, as the rules below describe it. default_answer: the words of the label of the proposed answer that you would assume if the user expressed no preference; its support and the consequence of its being wrong go in the reason, where the review reads them.
${SKIP_IF_FIELD}
How the text of an entry is written:
${formatClauses(["blocks", "pieces", "figure", "code", "inline"])}
- Every piece is plain here: ref "" everywhere. The explanations are written after the list is agreed, by dividing its text into pieces that refer to them, its wording unchanged.
${questionWritingRules()}
The rules apply to the question, its reason, its proposed answers and its default alike. Write the list so that it needs as few explanations as possible.
Return an empty list where the investigation reached nothing that needs the user. Do not modify any file. Do not use the AskUserQuestion tool.
Task: ${task}`;
}

export function questionReviewPrompt(root: RunRoot, round: number, thread: ReviewThread): string {
  const log = pathOf({ kind: "log", subject: "questions" });
  return byThread(round, thread, log, root, () => `${laterRound(root, pathOf({ kind: "questions" }), log, "Q", round)}\n${WORDING_DISPUTES}`, () => `Review the question list in ${runDir(root)}/questions.json against the task text in the same file and against the codebase. Do not modify any file.
The planner will ask the user these questions to clarify the requirements and will then write an implementation plan from the answers.
The list is to come out of an investigation of the task and of what accomplishing it requires, not out of a survey of the choices that would change a plan.
${taskConcernsText()}
Raise an issue when: a question is missing that the user's knowledge or decision is needed for, because the task's intended outcome is not established or a consequential uncertainty or choice cannot be settled from the task, the codebase, this project's documentation, the conventions the codebase follows or an applicable practice (name the concern it bears on, what in the task or the codebase leaves it open, and what would go wrong if the work proceeded without it); a question combines several decisions; a reason is wrong, or does not carry the evidence the rule on whether to ask requires of it; a feasible answer is missing from the proposed answers, or a proposed answer is not feasible in this codebase; a default contradicts the task or the codebase.
${questionReviewCriteria()}
These criteria apply to the question, its context, its reason, its proposed answers and its default alike. Any question in the list may be put to decision support, which works out the arguments for and against each proposed answer, so hold every proposed answer to that standard.
Put the question id, or 'list' for an issue that concerns the list as a whole, in the location field.
${logRules(root, log, "Q", round)}
${WORDING_DISPUTES}`);
}

/** Issue #166: the two review loops over the question list: its review, and the reading of its questions' last sentences. */
export type QuestionListSubject = "questions" | "questionReading";
/** What the review file of a loop over the question list contains, by its subject (issue #166). */
const questionReviewOf = (subject: QuestionListSubject): string =>
  subject === "questions" ? "a review of the question list" : "Codex's reading of the last sentence of each question of the question list, read on its own";

export function questionRespondPrompt(root: RunRoot, round: number, subject: QuestionListSubject = "questions"): string {
  return `${runDir(root)}/${pathOf({ kind: "review", subject, round })} contains ${questionReviewOf(subject)} in ${runDir(root)}/questions.json.
${respondRules(root, "you amend the question list for it")}
${keepCorrectionsRule(root, pathOf({ kind: "log", subject }))}
${WORDING_DISPUTES}
${TASK_DISPUTE_RULE}
Return in 'questions' the complete question list after your amendments, including the entries that did not change. Do not modify any file.`;
}

/**
 * Issue #166 (requirements Q2): the sentence only the reading's prompt carries, by which a scripted reviewer recognizes
 * it, as it recognizes Bring Up to Date by UPDATE_MARKER.
 */
export const QUESTION_READING_MARKER = "This reading is of each agreed question's last sentence alone, as the developer first sees it.";
/** The rules a last sentence read alone is held to (issue #166), by their ids in QUESTION_RULES. */
const READING_RULES = ["headingAlone", "oneReading", "programWords", "noInternalTerms", "nameThings"] as const;
const readingCriteria = (): string => READING_RULES.map((id) => `- ${QUESTION_RULES.find((r) => r.id === id)?.criterion ?? ""}`).join("\n");
/**
 * Issue #166 (requirements Q2): once the question review has ended with no counted issue, Codex reads each agreed
 * question's last sentence on its own, as the page shows it as the heading of the question page and the decision page.
 */
export function questionReadingPrompt(root: RunRoot, round: number, thread: ReviewThread): string {
  const log = pathOf({ kind: "log", subject: "questionReading" });
  return byThread(
    round,
    thread,
    log,
    root,
    () => `${QUESTION_READING_MARKER}\n${laterRound(root, pathOf({ kind: "questions" }), log, "H", round)}\n${WORDING_DISPUTES}`,
    () => `${QUESTION_READING_MARKER} The question list in ${runDir(root)}/questions.json is agreed. Do not modify any file.
Read the last sentence of each question, its interrogative sentence, on its own: the developer sees it first as the heading of the question page and of the decision page, before he opens anything else of the question. Raise an issue against each last sentence that cannot be read one way, or that does not make sense without the rest of the question: quote the sentence and say what a reader would take it to mean. Raise nothing about anything else of the question. The criteria:
${readingCriteria()}
Put the question id in the location field.
${logRules(root, log, "H", round)}
${WORDING_DISPUTES}`,
  );
}

// ---- the explanations of the terms (S17, issue #36) --------------------------------------------------------------------

/** The rule of the terms, as QUESTION_RULES states it: what the terms subject writes and reviews. */
const termsRule = (): string => QUESTION_RULES.find((r) => r.id === "terms")?.rule ?? "";
/**
 * The call that writes the explanations of the agreed questions' terms (S17, decision Q8): a fresh session, after the
 * question review has converged, against the final wording. The entry of each question lists its terms.
 */
export function termsPrompt(root: RunRoot, task: string): string {
  return `${agreedListSentence(root)} The questions will be put to the user, who may never have seen this codebase. Explain the terms of each question. ${READ_ONLY_TERMS}
${termsRule()}
Return in 'entries' one entry per question of the list: ${TERMS_ENTRY_FIELDS} A term may occur in any of these fields; each question carries all of its own explanations, since each question is read on its own. The explanations are shown on the words themselves.
${termsWritingRules()}
An entry whose question needs no explanation has an empty explanations list and its fields as they are.
Task: ${task}`;
}
const agreedListSentence = (root: RunRoot): string => `${runDir(root)}/questions.json contains the task and the question list that Claude Code and Codex have agreed.`;
const READ_ONLY_TERMS = "You may read the project to understand it; do not modify any file, and do not use the AskUserQuestion tool.";
export const TERMS_ENTRY_FIELDS = "its id; its explanations; and its context, history, question, reason and proposed_answers as the list holds them, divided into pieces so that every piece whose words need an explanation refers to it, each proposed answer's figure kept exactly as the list holds it.";
const termsWritingRules = (): string => `${KEEP_WORDING} ${KEEP_FIGURES}
${QUESTION_TEXT_FORMAT}
${questionWritingRules()}`;
/**
 * Issue #142: the call that writes one agreed question's explanations on the user's request, while the question is on
 * the screen (the choice onRequest): a fresh session, no review. requestedTermsValidation checks its reply.
 */
export function termsOnRequestPrompt(root: RunRoot, task: string, id: string): string {
  return `${agreedListSentence(root)} The user is reading the question ${id} of that list now and has asked for the explanations of its terms; he may never have seen this codebase. Explain the terms of that question alone. ${READ_ONLY_TERMS}
${termsRule()}
Return in 'entries' exactly one entry, for the question ${id}: ${TERMS_ENTRY_FIELDS} A term may occur in any of these fields. The explanations are shown on the words themselves.
${termsWritingRules()}
If the question needs no explanation, its entry has an empty explanations list and its fields as they are.
Task: ${task}`;
}
/** Codex's review of the explanations (S17): the criteria of every question, as they apply to the terms. */
export function termsReviewPrompt(root: RunRoot, round: number, thread: ReviewThread): string {
  const log = pathOf({ kind: "log", subject: "terms" });
  return byThread(round, thread, log, root, () => `${laterRound(root, pathOf({ kind: "terms" }), log, "T", round)}\n${WORDING_DISPUTES}`, () => `Review the explanations of terms in ${runDir(root)}/terms.json against the agreed question list in ${runDir(root)}/questions.json and against the codebase. Do not modify any file. The list itself is agreed; review the explanations.
Each entry of terms.json names a question by its id and holds its explanations, each with its id, term and senses (one or more definitions, shown numbered where there are several), and the question's context, question, reason and proposed answers divided into pieces; a piece whose ref is an explanation's id is the words that explanation explains. The user reads each explanation on those words while he answers the question; he may never have seen this codebase. The wording of the question is agreed and cannot change; only its division into pieces and the explanations can.
${questionReviewCriteria()}
Raise an issue about the explanations only: a word or phrase the reader may not know that has no explanation in a question in which it occurs, or a piece that uses it and does not refer to it; a sense that is wrong, a cross-reference, uses another unexplained term, or does not make its term intelligible to a reader who has never seen this codebase.
${TWO_SENSES}
Put the question id, with the term, in the location field.
${logRules(root, log, "T", round)}
${WORDING_DISPUTES}`);
}
export function termsRespondPrompt(root: RunRoot, round: number): string {
  return `${recordPath(root, { kind: "review", subject: "terms", round })} contains a review of the explanations of terms in ${runDir(root)}/terms.json.
${respondRules(root, "you amend the explanations for it")}
${keepCorrectionsRule(root, pathOf({ kind: "log", subject: "terms" }))}
${WORDING_DISPUTES}
${TASK_DISPUTE_RULE}
${TWO_SENSES}
Return in 'entries' the complete explanations after your amendments, including the entries that did not change, each question divided into pieces with its wording unchanged; the program writes them. Do not modify any file.
${KEEP_WORDING} ${KEEP_FIGURES}`;
}
export const termsApplyDecisionsPrompt = (root: RunRoot): string => `${runDir(root)}/user-decisions.md has new entries. Read the file.
Return in 'entries' the complete explanations of ${runDir(root)}/terms.json, amended where a decision requires it, each question divided into pieces with its wording unchanged; the program writes them. Do not modify any file.
${keepCorrectionsApplyRule(root, pathOf({ kind: "log", subject: "terms" }))}
${KEEP_WORDING} ${KEEP_FIGURES}`;

export const questionApplyDecisionsPrompt = (root: RunRoot, subject: QuestionListSubject = "questions"): string => `${runDir(root)}/user-decisions.md has new entries. Read the file.
Return in 'questions' the complete question list of ${runDir(root)}/questions.json, amended where a decision requires it. Do not modify any file.
${keepCorrectionsApplyRule(root, pathOf({ kind: "log", subject }))}`;

/** Issue #166: the line said and written before Codex reads the agreed questions' last sentences. */
export const questionReadingLine = `Gather Requirements: ${REVIEWER} reads the last sentence of each agreed question on its own.`;

// ---- clarification ------------------------------------------------------------------------------

const clarificationTurnRules = (root: RunRoot): string => `Rules for the clarification.
Each of your turns produces these output fields. message_to_user: what you say to the user in this turn, in plain text without Markdown tables: the record of his earlier answer, an answer to his question, a remark. The question you ask now is not repeated in it; the program shows that question below your message.
current_question: the question this message asks the user to answer now, or every field an empty string or an empty list when the message asks none. Its id is the agreed question's id, the id you assign to a follow-up question, or in a follow-up clarification the id of the accepted issue. For an agreed question of ${runDir(root)}/questions.json, give only its id and leave its other fields empty: the program shows the agreed question as it was reviewed, with its context, its terms and its proposed answers. For any other question, give its context, its history, its text, its explanations and its options: the context paragraph as blocks, the history as blocks (an empty list when there is none), the question alone as pieces (without the record of an earlier answer, without the options and without the default), the explanations its pieces refer to, and each option with a short label and a description as pieces, the default marked in its description; all of them under the rules below.
${QUESTION_TEXT_FORMAT}
asked_ids: the ids of every question you have asked so far: the agreed questions you have asked, and an id ${FOLLOW_UP_PREFIX}1, ${FOLLOW_UP_PREFIX}2, … that you assign to each follow-up question. answered_ids: the ids of the questions, agreed or follow-up, that the user has answered so far. complete: true only when every agreed question has been answered or the program has reported it skipped, and you need nothing further from the user. summary: an empty string while complete is false.
When complete is true, summary contains the complete requirements document in Markdown: the task; every decision with the id of its question; the further information and constraints that the user gave; and open points, each with the default that will be assumed.
Ask one question per message. The user may answer with the number of an option, its label, or free text.
${SKIPPED_RULE}
${questionWritingRules()}
You may ask any follow-up question that the conversation makes necessary. The user may raise any subject and may ask you questions; answer them, and inspect the codebase without changing it where that is needed.
Do not use the AskUserQuestion tool; the program relays the conversation. Do not modify any file. Do not write a plan.`;

export const clarificationTurnOpenPrompt = (root: RunRoot): string => `Clarify the requirements with the user. ${runDir(root)}/questions.json contains the task and the agreed questions. Cover every agreed question except those the program reports skipped, in the order of the list unless the conversation makes another order more useful.
${clarificationTurnRules(root)}
Begin now with your first message to the user.`;

export function followUpClarificationPrompt(root: RunRoot, reviewFile: string, toClarify: readonly ClarificationFinding[]): string {
  const list = toClarify.map((f) => (f.kind === "reopened" ? `- ${f.id} (reopened: ${f.changed})` : `- ${f.id}`)).join("\n");
  return `The reviewer has examined ${runDir(root)}/requirements.md, the result of the clarification. ${reviewFile} contains the review. You classified these accepted issues as needing the user:
${list}
${runDir(root)}/requirements.md already holds the answers and corrections you wrote for the other accepted issues; do not ask about them.
Conduct a follow-up clarification with the user on the points listed only, each under the rule on whether to ask. For a reopened point, state in the question's history what changed since the user's earlier answer before asking anew; use the issue ids in asked_ids and answered_ids. Do not raise again a question of the first clarification whose premise the user denied: it is listed under 'Skipped questions' in ${runDir(root)}/requirements.md.
${clarificationTurnRules(root)}
When complete is true, summary contains the complete revised requirements document, not only the changes.
Begin now with your first message to the user.`;
}

export const clarificationDonePrompt = `The user ends the clarification now. Return complete = true. In the summary, list every agreed question that was not answered and that the program has not reported skipped under 'Open points', with the default that will be assumed, and every skipped question under 'Skipped questions'.`;

export function clarificationUserMessage(text: string): string {
  return `User: ${text}`;
}

/**
 * Issue #184: the rules of the first clarification, in which Interloq presents the agreed questions itself
 * and sends each answer to Claude Code as it is given; Claude Code's reply chooses no agreed question.
 */
const firstClarificationRules = (root: RunRoot): string => `Rules for the clarification.
The program presents the agreed questions of ${runDir(root)}/questions.json to the user itself, in the order of the list, with their context, their terms and their proposed answers, and does not present a question whose skip condition the user's answer met. It sends you each answer as soon as the user gives it, several answers together when the user answered more than one while you were replying, each with the id of its question and, for an agreed question, the label of the option chosen. The program does not wait for your reply before it presents the next agreed question. Never ask an agreed question yourself.
Each of your replies produces these output fields.
message_to_user: what you say to the user, in plain text without Markdown tables: a short acknowledgment, a remark, or the answer to a question the user asked in a written answer. It may be an empty string; the program shows nothing for an empty message.
follow_ups: the follow-up questions for which an answer has shown that you need the user's knowledge or decision, under the rule on whether to ask below, or an empty list; that an answer opens a choice which would change the plan or the work is not itself a reason to ask about it. The program asks each one after the question the user is answering when your reply arrives, or after the last agreed question if none remains. Give each an id ${FOLLOW_UP_PREFIX}1, ${FOLLOW_UP_PREFIX}2, … that no earlier question of this clarification has had, its context, its history, its text, its explanations and its options: the context paragraph as blocks, the history as blocks (an empty list when there is none), the question alone as pieces (without the options and without the default), the explanations its pieces refer to, and each option with a short label and a description as pieces, the default marked in its description; all of them under the rules below.
${QUESTION_TEXT_FORMAT}
unnecessary: the questions already presented or answered that you judge, from the answers, were unnecessary, each with its id and the reason; an empty list otherwise. The program tells the user and changes nothing else.
complete: false until the program reports that every agreed question has been presented or that the user ended the clarification, and false in a reply that asks a follow-up question. Then true, when you need nothing further from the user.
summary: an empty string while complete is false. When complete is true, the complete requirements document in Markdown: the task; every decision with the id of its question; the further information and constraints that the user gave; and open points, each with the default that will be assumed.
${SUMMARY_SKIPPED_RULE}
${questionWritingRules()}
You may ask a follow-up question where an answer has shown that you need the user's knowledge or decision, as the rule on whether to ask states; settle anything else yourself from the codebase, this project's documentation, the conventions it follows and the practices that apply, and say in your message what you settled. The user may raise any subject and may ask you questions; answer them, and inspect the codebase without changing it where that is needed.
Do not use the AskUserQuestion tool; the program relays the conversation. Do not modify any file. Do not write a plan.`;

/** Issue #184: the first request of the first clarification, sent when it opens. */
export const firstClarificationOpenPrompt = (root: RunRoot): string => `Take part in clarifying the requirements with the user. ${runDir(root)}/questions.json contains the task and the agreed questions.
${firstClarificationRules(root)}
The program is presenting the first agreed question now. Reply with an empty message unless you have something to tell the user before the answers arrive.`;

/** One item of a request of the first clarification: an answer to an agreed question or a follow-up, or a reply to Claude Code's message. */
export type FirstClarificationEntry =
  | Readonly<{ kind: "agreed"; id: string; text: string; option: string | null }>
  | Readonly<{ kind: "followUp"; id: string; text: string }>
  | Readonly<{ kind: "message"; text: string }>;
/** What closes a request: the list is done, or the developer ended the clarification. */
export type FirstClarificationTrailer = Readonly<{ kind: "listDone" }> | Readonly<{ kind: "done" }>;

/** Issue #184: the sentence every closing request of the first clarification carries; the scripted planner recognizes it. */
export const LIST_DONE_SENTENCE = "The program has no further agreed question to present.";

const entryLine = (entry: FirstClarificationEntry): string => {
  switch (entry.kind) {
    case "agreed":
      return entry.option === null ? `The user answers agreed question ${entry.id} in writing:\n${entry.text}` : `The user answers agreed question ${entry.id} with the option ${JSON.stringify(entry.option)}.`;
    case "followUp":
      return `The user answers follow-up question ${entry.id}:\n${entry.text}`;
    case "message":
      return `The user replies to your message:\n${entry.text}`;
  }
};

const trailerText = (trailer: FirstClarificationTrailer): string => {
  switch (trailer.kind) {
    case "listDone":
      return `${LIST_DONE_SENTENCE} Every agreed question has been presented and answered or skipped, and every follow-up question has been answered. Ask any follow-up question you still need; otherwise return complete = true with the summary.`;
    case "done":
      return `${LIST_DONE_SENTENCE} ${clarificationDonePrompt}`;
  }
};

/**
 * Issue #184: a request of the first clarification: every answer given since the previous request, in the order given, the
 * program's notes (the questions it skipped), and, in a closing request, what closes it.
 */
export const firstClarificationRequestPrompt = (entries: readonly FirstClarificationEntry[], notes: readonly string[], trailer: FirstClarificationTrailer | null): string =>
  [...entries.map(entryLine), ...notes, ...(trailer === null ? [] : [trailerText(trailer)])].join("\n\n");

/** Issue #184: Claude Code's judgment that a question was unnecessary, said to the user and written to conversation.md. */
export const unnecessaryLine = (id: string, reason: string): string => `${IMPLEMENTER_AT_START} judges question ${id} unnecessary: ${reason}`;

// ---- requirements -------------------------------------------------------------------------------

export function requirementsReviewPrompt(root: RunRoot, round: number, thread: ReviewThread): string {
  const log = pathOf({ kind: "log", subject: "requirements" });
  return byThread(round, thread, log, root, () => laterRound(root, pathOf({ kind: "requirements" }), log, "G", round), () => `Review ${runDir(root)}/requirements.md. It is the planner's summary of a clarification between the planner and the user, written from the user's answers, each of which is final when given; the user did not confirm the summary itself. Between clarifications the planner also writes into it, from its responses, answers the user gave and corrections that need no answer of his; review them like the rest. ${runDir(root)}/questions.json contains the task and the questions that were agreed before the clarification. Do not modify any file.
The planner will write an implementation plan from the task and this file.
Raise an issue when: an agreed question has no clear answer in the file; two statements in the file contradict each other; a statement cannot be followed in this codebase (name the file); a decision that the plan needs is still absent. An agreed question listed under 'Skipped questions' was not put to the user because his answer to another question denied its premise; it is not an issue unless you name what in the task, the codebase or the file establishes that premise.
${CLOSED_CHECK_REQUIREMENTS_CRITERION}
Put the question id or the heading in the location field.
${logRules(root, log, "G", round)}`);
}

export function requirementsRespondPrompt(root: RunRoot, round: number): string {
  return `${runDir(root)}/requirements-review/review-${round}.json contains a review of ${runDir(root)}/requirements.md.
${respondRules(root, "classify it in findings as the rules below state")}
${FINDINGS_RULES}
Never put the point of an accepted finding in questions_for_user: classify it, and the program asks an unresolved or reopened one in the follow-up clarification.
Do not modify any file.`;
}

export const requirementsApplyDecisionsPrompt = (root: RunRoot): string => `${runDir(root)}/user-decisions.md has new entries. Read the file. Return in 'requirements' the complete ${runDir(root)}/requirements.md amended where a decision requires it, or null where none does; the program writes it. Do not modify any file.`;

// ---- plan ---------------------------------------------------------------------------------------

/**
 * How every call that creates or changes the plan returns it (issue #6, F1): whole, as data; the program writes plan.json
 * and plan.md from it.
 */
/**
 * The longest a single shell command of Claude Code may run, in milliseconds (issue #78; requirements Q4 and Q7: 20
 * minutes, fixed in the code). Every call passes it as BASH_MAX_TIMEOUT_MS (`claudeEnv` in src/claude.ts), and the
 * planning prompts forbid a step to end with a command expected to run longer. prototypes/proto-bash-timeout.ts showed
 * on 5 Oct 2026 (Agent SDK 0.3.283) that the setting, passed through Options.env, takes effect in the bundled CLI.
 */
export const COMMAND_CEILING_MS = 1_200_000;
/**
 * Issue #162 (requirements Q2): the limit on all of one step's check commands together, two minutes. Fixed in the code,
 * not a setting. A step's check runs only the tests its change touches, and the part of them that fits in this time.
 */
export const STEP_CHECK_LIMIT_MS = 120_000;

/**
 * Issue #117: each execution phase runs in a Claude Code session of its own, which has not seen the planning; the plan's
 * step texts carry what its implementer cannot recover from the files the execution prompt names and the codebase.
 */
export const planStepSelfContainedRule = (root: RunRoot): string => `Each execution phase begins a new Claude Code session, which carries out the phase's remaining steps having read only the task, ${runDir(root)}/requirements.md, ${runDir(root)}/user-decisions.md and ${runDir(root)}/plan.json, and not this planning. So write each step's text to state the facts and the reasons its choices depend on (the files, the decided behavior, why an approach was chosen over another) wherever the implementer could not recover them from those files and the codebase.`;
/** The limit of one step's checks in minutes, as the prompts state it. */
const stepCheckMinutes = STEP_CHECK_LIMIT_MS / 60_000;
/** Issue #162 (requirements Q4): each step's text names the commands that check its change, which the plan review holds it to. */
export const STEP_CHECK_NAMED = "Each step's text names the command or commands that check its change.";
/** Issue #162 (requirements Q2): a step's check runs only the tests its change touches, within the limit of all its checks together. */
export const STEP_CHECK_TOUCHED_ONLY = `A step's check runs only the tests its change touches, and all of its check commands together finish within ${stepCheckMinutes} minutes; where the touched tests would take longer, the step runs the part that fits and leaves the rest unrun.`;
/** Issue #162 (requirements Q3, G-R1-1, F1): no step runs the whole suite. */
export const STEP_CHECK_NO_SUITE = "No step runs the whole test suite.";
/** Issue #199: how the final commands are named: the suite command as the whole suite, the end-to-end command as the end-to-end tests. */
const finalCommandText = (final: FinalCommand): string =>
  final.key === "suiteCommand" ? `the whole suite, ${codeSpan(final.command)}` : `the end-to-end tests, ${codeSpan(final.command)}`;
/**
 * What Interloq does with the configured final commands (requirements G-R1-1, F1; issue #199: the end-to-end command
 * after the suite command), or nothing where none is configured.
 */
const suiteSentence = (finals: ReadonlyArray<FinalCommand>): string =>
  finals.length === 0 ? "" : ` Interloq runs ${finals.map(finalCommandText).join(", and then ")}, itself after the review of the work finds nothing left to correct.`;
/** Issue #199: the commands that passed, in the order they ran, as one phrase. */
const passedCommandsText = (commands: ReadonlyArray<string>, quote: (command: string) => string): string => commands.map(quote).join(", then ");
/** The project's own commands, one line per entry (requirements Q1), or nothing where the project lists none. */
const projectCommandLines = (checks: StepChecks): string =>
  checks.commands.length === 0 ? "" : `\nThe project's commands that check each kind of change:${checks.commands.map((entry) => `\n- ${entry.change}: ${codeSpan(entry.command)}`).join("")}`;
/**
 * The rule of every prompt that asks for the whole plan, and of the execution prompt (issue #78, rewritten by issue
 * #162): no command outlasts one shell command, each step names its check, the check runs only the touched tests within
 * STEP_CHECK_LIMIT_MS, no step runs the whole suite, and the project's own commands where it lists them.
 */
/**
 * Issue #162 (requirements Q4): the plan review's criterion, the counterpart of planStepCheckRule, which the plan review
 * quotes beside it so that Codex holds each remaining step to the rule the writer was given.
 */
export const STEP_CHECK_REVIEW_CRITERION = `Raise an issue for a remaining step whose text names no check command, whose named checks run tests the step's change does not touch or are expected to take more than ${stepCheckMinutes} minutes together, or that runs the whole test suite.`;
/**
 * Issue #176 (requirements Q2): the plan's last step commits the run's changes, as the project's own instructions direct.
 * It states no commit policy; it names what Interloq's commit check counts (`uncommittedSinceStart` of the Store), so the
 * writer and the check agree on which files the run must leave committed.
 */
export const PLAN_COMMIT_STEP_RULE =
  "The plan's last step commits the run's changes as the project's own instructions direct. Interloq does not count the run finished while a file the run changed is uncommitted, except files git ignores and does not track and the paths Interloq is configured to ignore; files that were already uncommitted when the run began are not counted.";
/**
 * Issue #228 (the developer's instructions of 2 and 5 Nov 2026): the types-first, test-first sequence every code step
 * follows, stated by Interloq itself in every implementation run rather than left to each project's instruction files.
 * One source, given to the plan writer (TEST_FIRST_RULE), the plan review (TEST_FIRST_REVIEW_CRITERION) and the code
 * review (TEST_FIRST_WORK_CRITERION), as the step check rule (issue #162) and the commit step (issue #176) are.
 */
/** What a code step is, and the steps the rule exempts (settled in the refinement's question review). */
export const CODE_STEP_SENTENCE =
  "A code step is a step that changes what the program does: its source; a configuration file the program reads, where the change alters its behavior; or a generator's source, together with what it regenerates. A step that changes only tests and leaves the program's behavior unchanged (repairing a test, adding a test of behavior that already exists), a step that changes only documentation or records, and the step that commits the run's changes are exempt. A test that specifies a change to the program belongs to that change's step.";
/** Decisions Q1 and Q2: the types-first part applies where the project already type-checks the step's code, judged from its files; no setting. */
export const TYPE_CHECKER_SENTENCE =
  "The types-first part applies only to a step that changes code the project already type-checks, judged from the project's files (a tsconfig.json that covers the code, a Python type checker's configuration, a compiler for a statically typed language). A step that changes code the project runs no type checker on (Python without a type checker's configuration, JavaScript the TypeScript checker does not check) has no types-first part and starts at the tests.";
/** The one statement of which first failures count, shared by the writer's rule and the code review's criterion. */
export const COUNTED_FAILURES_SENTENCE =
  "A test's first failure counts only where it fails for the reason the change exists: a failed assertion, or a type error naming a signature being changed. A failure because a module is missing, because of a typo, or because a selector finds nothing does not count.";
export const TYPES_FIRST_SENTENCE =
  "First, the types: the data types and signatures the change needs are written and settled before the tests, and a test whose first failure is a type error naming a signature being changed fails in the ordinary way.";
export const TESTS_FIRST_SENTENCE =
  `Then, the tests: every test that specifies the change, at every level (unit, component, scenario, end-to-end and layout), is written and run before the code and seen to fail. ${COUNTED_FAILURES_SENTENCE} A new module may first be written with its final signature and a body that does nothing useful, so that its test fails on its assertion. Where a test needs an element that does not exist yet, the step first gives the element its name, role or attribute, so that the test fails on the behavior.`;
export const LEAST_CODE_SENTENCE = "Then, the least code that makes the tests pass.";
export const REFACTOR_SENTENCE =
  "Then, the refactor: the code is improved without changing its behavior, and the step's tests and the suites the change touches are run again unchanged and pass. A test that has to change is evidence of a change of behavior, which belongs in a step of its own. The step records what the refactor improved, or that nothing needed it.";
export const END_TO_END_SENTENCE =
  "A step's end-to-end and layout tests belong to the step that changes the page: they are written or adjusted before its code and seen to fail against the page as it stood, and the step's check runs the targeted scenario after the page is built with the project's own build command, within the step check's time limit. They are never planned in a later step or stage than the code they specify. The run's final command still runs the whole end-to-end suite.";
/** Issue #273: a step requiring the execution's report to hold an exhaustive inventory, which no reviewer can finish checking. */
export const REPORT_INVENTORY_SENTENCE = "A step that requires the execution's report to hold an exhaustive inventory (every function on a transitive call path, every use of a command, each with a result) has no natural end: each review can find an entry the report does not name. Such a step names instead a check a reviewer can repeat in one command, with its expected result, for example `grep -wn -e dirname -e mv` over the files the job sources, expecting no output.";
/** Issue #273: the plan writer's rule, built from REPORT_INVENTORY_SENTENCE. */
export const REPORT_INVENTORY_RULE = `No step requires the execution's report to hold an exhaustive inventory. ${REPORT_INVENTORY_SENTENCE}`;
/** Issue #273: the plan review's criterion, built from REPORT_INVENTORY_SENTENCE. */
export const REPORT_INVENTORY_REVIEW_CRITERION = `Raise an issue for a remaining step that requires the execution's report to hold an exhaustive inventory, naming as its remedy a check a reviewer can repeat in one command with its expected result. ${REPORT_INVENTORY_SENTENCE}`;
/** Issue #298: why no step asks the execution's report to record facts as evidence of its work. */
export const REPORT_FACTS_SENTENCE = "A step does not ask the execution's report to record facts as evidence of its work, beyond the checks and the test-first record the report already carries (for example, that a command has a given option, or which reference files were read): what a step must establish is established by the project's files, its tests or its named checks, and a fact left to the report has no natural end, since each review can find one the report does not state while nothing in the work would differ.";
/** Issue #298: the plan writer's rule, built from REPORT_FACTS_SENTENCE. */
export const REPORT_FACTS_RULE = `No step asks the execution's report to record facts as evidence of its work. ${REPORT_FACTS_SENTENCE}`;
/** Issue #298: the plan review's criterion, built from REPORT_FACTS_SENTENCE. */
export const REPORT_FACTS_REVIEW_CRITERION = `Raise an issue for a remaining step that asks the execution's report to record facts as evidence of its work, naming as its remedy the project's file, test or named check that establishes them. ${REPORT_FACTS_SENTENCE}`;
/** Issue #294: the property test a check that reads values is kept with. */
export const CLOSED_CHECK_PROPERTY_SENTENCE =
  "Where a check that reads values is kept anyway, its step specifies a property test that generates the forms the check claims to read, nested and combined, runs each form against an oracle (for example, timers that record what they are given), and requires the check to agree with the oracle.";
/** Issue #294: the plan writer's rule, in the plan-writing prompts after REPORT_FACTS_RULE. */
export const CLOSED_CHECK_RULE = `No step builds a check over an open set of code forms. ${CLOSED_CHECK_SENTENCE} ${CLOSED_CHECK_PROPERTY_SENTENCE}`;
/** Issue #294: the plan review's criterion, in its first round after REPORT_FACTS_REVIEW_CRITERION. */
export const CLOSED_CHECK_REVIEW_CRITERION = `Raise an issue for a remaining step that builds a check over an open set of code forms, even where the requirements ask for no such check, naming as its remedy the check stated as ${CLOSED_SET_PHRASE}; and for a remaining step that keeps a check that reads values without the property test the rule asks for. ${CLOSED_CHECK_SENTENCE}`;
/** Issue #305: a time or memory bound is set from a measurement. */
export const MEASURED_BOUND_SENTENCE =
  "A step that sets a time or memory bound states the measurement it comes from: the input measured, the time or memory measured on it, and the margin between the measurement and the bound; or its first sub-step is the measurement that sets the bound, naming the input to measure and the margin to add. A bound fixed without a measurement has no natural end: each review can measure it again and find it exceeded or never shown to be met.";
/** Issue #305: a step over input of unbounded size states its complexity and the worst input it was checked against. */
export const STATED_COMPLEXITY_SENTENCE =
  "A step that processes input of unbounded size states the algorithm's complexity in the size of that input and the worst input it was checked against (repeated text, a long field, many small entries), since an algorithm fast on the input a test gives can be quadratic on the input the program meets.";
/** Issue #305: the plan writer's rule, in the plan-writing prompts after CLOSED_CHECK_RULE. */
export const PERFORMANCE_BOUND_RULE = `No step sets a performance bound by guess or leaves the complexity of an unbounded input unstated. ${MEASURED_BOUND_SENTENCE} ${STATED_COMPLEXITY_SENTENCE}`;
/** Issue #305: the plan review's criterion, in its first round after CLOSED_CHECK_REVIEW_CRITERION. */
export const PERFORMANCE_BOUND_REVIEW_CRITERION = `Raise an issue for a remaining step that sets a time or memory bound with neither the measurement it comes from nor a first sub-step that measures it, naming as its remedy that measurement; and for a remaining step that processes input of unbounded size without stating the algorithm's complexity in that input and the worst input it was checked against. ${MEASURED_BOUND_SENTENCE} ${STATED_COMPLEXITY_SENTENCE}`;
export const TEST_FIRST_RULE =
  `Every code step's text states, in this order, the types it settles where they apply, each test that specifies its change with the failure expected of each, and its refactor, and the step is carried out in that order. ${TYPES_FIRST_SENTENCE} ${TESTS_FIRST_SENTENCE} ${LEAST_CODE_SENTENCE} ${REFACTOR_SENTENCE} ${END_TO_END_SENTENCE} ${CODE_STEP_SENTENCE} ${TYPE_CHECKER_SENTENCE}`;
/** The plan review's criterion, the counterpart of TEST_FIRST_RULE, judged in the writer's own words. */
export const TEST_FIRST_REVIEW_CRITERION =
  `Raise an issue for a remaining code step whose text leaves out a part the rule on how a code step is developed requires, for a code step that states the types-first part where it does not apply, and for a step whose end-to-end or layout test is planned in a later step or stage than the code it specifies. ${CODE_STEP_SENTENCE} ${TYPE_CHECKER_SENTENCE}`;
/**
 * Issue #305: the code-step rules every plan-writing prompt carries, and the plan review's criteria for them, each one
 * list, so that a rule added later reaches every site. Private, so the amendment's RULE_NAMES offers no aggregate.
 * Declared after TEST_FIRST_REVIEW_CRITERION, since a module-level const cannot be read before its declaration runs.
 */
const PLAN_CODE_STEP_RULES = [TEST_FIRST_RULE, REPORT_INVENTORY_RULE, REPORT_FACTS_RULE, CLOSED_CHECK_RULE, PERFORMANCE_BOUND_RULE].join("\n");
const PLAN_CODE_STEP_CRITERIA = [
  TEST_FIRST_REVIEW_CRITERION,
  REPORT_INVENTORY_REVIEW_CRITERION,
  REPORT_FACTS_REVIEW_CRITERION,
  CLOSED_CHECK_REVIEW_CRITERION,
  PERFORMANCE_BOUND_REVIEW_CRITERION,
].join("\n");
/** Issue #176: the plan review's criterion, the counterpart of PLAN_COMMIT_STEP_RULE. */
export const COMMIT_STEP_REVIEW_CRITERION = "Raise an issue for a plan whose remaining steps do not end with a step that commits the run's changes as the project's own instructions direct.";
/**
 * Issue #181 (requirements Q5): in an implementation run the plan writer settles every question about how to build the
 * work and states its assumption in the plan, where Codex reviews it; only what the work should achieve, where the task,
 * the requirements and the user's decisions leave it open, goes to the user. Claude Code's judgment decides which kind
 * a question is.
 */
/** Issue #186: the first sentence of PLAN_QUESTIONS_RULE, which the prompts with no questions_for_user carry alone. */
export const PLAN_BUILD_RULE =
  "Settle yourself every question about how to build the work (a design, a module, a data type, a test, the order of the steps) and state the assumption you settled in the text of the step it concerns, where the plan review checks it.";
export const PLAN_QUESTIONS_RULE =
  `${PLAN_BUILD_RULE} Put in questions_for_user only a question about what the work should achieve, where the task, the requirements and the user's decisions leave it open, and only as the rule on whether to ask allows.`;
/** Issue #181: the plan review's criterion, the counterpart of PLAN_QUESTIONS_RULE. */
/** Issue #186: the plan review's criterion beside parkedBranchFirstStepRule, where the run starts from a parked earlier run's branch. */
export const PARKED_BRANCH_REVIEW_CRITERION = "Raise an issue where the plan's first remaining step does not bring that branch's commits onto the working branch as the rule says, or where a later step does not build on that work.";
export const PLAN_QUESTIONS_REVIEW_CRITERION =
  "Raise an issue for a remaining step whose text rests on a choice of how to build the work that it does not state, and for a question the plan writer put to the user about how to build the work rather than what it should achieve.";
/** Issue #176: the execution prompt's sentence on committing, which states no commit policy either. */
export const EXECUTION_COMMIT_SENTENCE =
  "The work is not finished while the run's changes are uncommitted: commit them as the project's own instructions direct before you return status 'finished'. Files that were already uncommitted when the run began are not counted.";
export const planStepCheckRule = (checks: StepChecks): string =>
  `A single shell command may run for at most ${COMMAND_CEILING_MS / 60_000} minutes. ${STEP_CHECK_NAMED} ${STEP_CHECK_TOUCHED_ONLY} ${STEP_CHECK_NO_SUITE}${suiteSentence(finalCommandsOf(checks))}${projectCommandLines(checks)}`;
/** Claude Code's Monitor tool, with which it starts a watch it may wait for like a background command (issue #161). */
export const MONITOR_TOOL_NAME = "Monitor";
/** What Interloq does while a background command or a Monitor watch runs (issues #154, #161): the adapter's Stop hook holds the session. */
export const KEEPS_SESSION_OPEN = "Interloq keeps the session open until it ends";
/** What Claude Code may do while a command it started runs: the suites read the working tree. */
export const READ_AND_SEARCH_ONLY = "read and search, but do not edit any file";
/** What the adapter's hook on the structured output refuses (issue #154). */
export const NO_REPORT_WHILE_RUNNING = `do not return the status report while a command you started in the background or a ${MONITOR_TOOL_NAME} watch is still running`;
/**
 * The instruction about long commands (issue #78, rewritten by issue #154): a turn ended to wait for a background
 * command no longer ends the session, because the adapter's hooks wait for the command and continue the session.
 */
export const BACKGROUND_SUITE_SENTENCE = `A shell command may run in the foreground for up to ${COMMAND_CEILING_MS / 60_000} minutes, with the Bash tool's timeout set to ${COMMAND_CEILING_MS}. A command that may run longer than that may be started in the background with the Bash tool. To wait for something, such as a line in a background command's output file, you may also start a watch with the ${MONITOR_TOOL_NAME} tool. While a background command or a watch runs, ${READ_AND_SEARCH_ONLY}: the tests read the working tree, and a result must belong to the files as they were when it started. When nothing is left to do but wait for a background command or a watch, end your turn: ${KEEPS_SESSION_OPEN} and then gives you its end and its output file; ${NO_REPORT_WHILE_RUNNING}, and never return 'continuing' or 'blocked' for it.`;

export const planFormat = (root: RunRoot): string => `Return the complete plan in the field 'plan': its stages in order, each with its number and a title, and in each stage its steps in order, each with an id, its number within the stage, a short label of one line, and its full text in Markdown. Return the whole plan every time, including the parts that did not change. The program writes ${runDir(root)}/plan.json and ${runDir(root)}/plan.md from it; do not write either file.`;
/** The rule of step identity (G-R1-1), which validatePlan in src/plan.ts enforces and the repair turn repeats. */
export const planIdRule = (root: RunRoot): string => `Every step has an id (S1, S2, …) that is unique across the plan. A step that stays in the plan keeps its id in every revision, and a new step gets an id not used before in this plan. A step whose status in ${runDir(root)}/plan.json is 'done' stays in the plan, with its id, label and text unchanged; it may move to another stage. Stage and step numbers are for display only.`;
/** The statuses of plan.json as the agents read them. */
const planStatuses = (root: RunRoot): string => `Each step of ${runDir(root)}/plan.json has a status that the program records: a step with status 'done' is implemented, a step with status 'unfinished' was begun and not completed, and a step with status 'pending' is not yet begun.`;

/** The requirements as the prompts name them, where the question phase ran. */
export const requirementsSentence = (root: RunRoot): string => `${runDir(root)}/requirements.md contains the user's confirmed answers and decisions from the clarification. The plan must follow it.`;
/** The user's decisions as an execution call is told of them; the file exists from the start of a run. */
export const userDecisionsSentence = (root: RunRoot): string => `${runDir(root)}/user-decisions.md contains input and decisions by the user, which must be followed.`;

export function initialPlanPrompt(root: RunRoot, task: string, withRequirements: boolean, checks: StepChecks, extra: string | null = null): string {
  const requirements = withRequirements ? `${requirementsSentence(root)}\n` : "";
  return `Produce an implementation plan for the task below. Investigate the codebase as needed.
${requirements}${userDecisionsSentence(root)}
${FIRST_PLAN_REPLY_SHAPE}
${planFormat(root)}
${planStepCheckRule(checks)}
${planStepSelfContainedRule(root)}
${PLAN_COMMIT_STEP_RULE}
${PLAN_CODE_STEP_RULES}
${planIdRule(root)}${extra === null ? "" : `\n${extra}`}
Do not modify any file. Do not implement anything.
${PLAN_BUILD_RULE}
${NOT_REFINED_RULE}
Task: ${task}`;
}

/** `phase` (issue #232): the planning phase whose plan review the decisions apply to, whose log keeps its corrections; null for the work review and a verdict. */
export const planApplyDecisionsPrompt = (root: RunRoot, checks: StepChecks, phase: number | null = null): string => `${runDir(root)}/user-decisions.md has new entries. Read the file and amend the plan in ${runDir(root)}/plan.json where a decision requires it.
${planFormat(root)}
${planStepCheckRule(checks)}
${planStepSelfContainedRule(root)}
${PLAN_COMMIT_STEP_RULE}
${PLAN_CODE_STEP_RULES}
${planIdRule(root)}
${phase === null ? "" : `${keepCorrectionsApplyRule(root, pathOf({ kind: "log", subject: { plan: phase } }))}\n`}Do not modify any file.
Return an empty questions_for_user array.`;

/** `parkedBranch` (issue #186): the branch of a parked earlier run that the phase's plan starts from, or null. */
export function planReviewPrompt(root: RunRoot, phase: number, round: number, withRequirements: boolean, checks: StepChecks, thread: ReviewThread, parkedBranch: string | null = null): string {
  const prefix = `P${phase}`;
  const log = pathOf({ kind: "log", subject: { plan: phase } });
  return byThread(round, thread, log, root, () => `${laterRound(root, pathOf({ kind: "planFile" }), log, prefix, round)}\n${laterCycleCompleteness("plan")}`, () => planReviewFirst(root, log, prefix, round, withRequirements, checks, parkedBranch));
}
function planReviewFirst(root: RunRoot, log: string, prefix: string, round: number, withRequirements: boolean, checks: StepChecks, parkedBranch: string | null): string {
  const parked = parkedBranch === null ? "" : `The plan writer was given this rule on an earlier run's parked work:
${parkedBranchFirstStepRule(parkedBranch)}
${PARKED_BRANCH_REVIEW_CRITERION}
`;
  const requirements = withRequirements
    ? `${runDir(root)}/requirements.md contains the user's confirmed answers and decisions. It must be followed; raise an issue when a plan step contradicts it or omits something it requires.\n`
    : "";
  return `Review the implementation plan in ${runDir(root)}/plan.json against the codebase. Do not modify any file.
${requirements}${planStatuses(root)} Steps with status 'done' are already implemented in the codebase; review the remaining steps, and review whether the remaining steps are consistent with the implemented state.
The plan writer was given this rule on how a step checks its change:
${planStepCheckRule(checks)}
${STEP_CHECK_REVIEW_CRITERION}
The plan writer was given this rule on committing the run's changes:
${PLAN_COMMIT_STEP_RULE}
${TEST_FIRST_RULE}
${COMMIT_STEP_REVIEW_CRITERION}
The plan writer was given this rule on how a code step is developed:
${PLAN_CODE_STEP_RULES}
${PLAN_CODE_STEP_CRITERIA}
The plan writer was given this rule on its questions to the user:
${PLAN_QUESTIONS_RULE}
${PLAN_QUESTIONS_REVIEW_CRITERION}
${parked}${workEffectReviewRule("plan")}
Put the step's id in the location field.
${completenessDemand("plan")}
${logRules(root, log, prefix, round)}`;
}

/** Issue #252: which review a completeness demand is for, the plan review or the code review. */
export type CompletenessKind = "plan" | "work";
/** Issue #252: the cost of a defect a review leaves for later, the same sentence in both reviews. */
export const DEFECT_LEFT_COST = "Each defect you leave for a later review costs a whole further round: the plan is revised, reviewed again, carried out and reviewed again before the defect is corrected.";
const COMPLETENESS_SCOPE: Readonly<Record<CompletenessKind, Readonly<{ examine: string; last: string }>>> = {
  plan: { examine: "Examine every remaining step of the plan against the codebase, the requirements and the rules given above", last: "the last before the plan is carried out" },
  work: { examine: "Examine every changed file and every hunk of the diff in your part of the review against the plan, the requirements and the code they touch", last: "the last before the work is accepted" },
};
/**
 * Issue #252 (the developer's request of 4 Nov 2026): the first round of the plan review and of the code review asks for
 * every defect in one review.
 */
export const completenessDemand = (kind: CompletenessKind): string => {
  const scope = COMPLETENESS_SCOPE[kind];
  return `${scope.examine}. Report every defect you find in this one review, not the first few: treat this review as ${scope.last}. ${DEFECT_LEFT_COST}`;
};
/**
 * Issue #252: in the code review the planner's response cannot modify files, and the plan is revised only after the
 * review ends, so an accepted defect is still in the diff in the review's later cycles.
 */
export const WORK_ACCEPTED_NOT_REPEATED = "An issue accepted earlier in this code review whose correction has not been made in place is not corrected yet: the planner's response cannot modify files, and the plan is revised only after this review ends, so the diff still shows the defect. Do not raise it again; in this review this overrides the rule not to repeat an accepted issue unless the file still contains the defect. The corrections made in place are named in a note below, where any were.";
/** Issue #269: corrections by id, each with its cycle as the phrase states it (made in place, or first accepted, S26). */
const cycleList = (items: readonly Readonly<{ id: string; round: number }>[], phrase: string): string => items.map((m) => `${m.id} (${phrase} ${m.round})`).join(", ");
const madeList = (made: readonly MadeInPlace[]): string => cycleList(made, "made at the end of cycle");
/** Issue #269, S13: the corrections made in place that Codex may raise again under their ids where their defect is still present. */
export function madeInPlaceExemption(made: readonly MadeInPlace[]): string {
  const list = madeList(made);
  return `Corrections made in place in this code review: ${list}. The rule not to raise an accepted issue again does not apply to these; where the defect of one is still present, raise it again under its id.`;
}
/** Issue #269, S22: a correction made in place may be raised again, in every later round of the code review, a new thread's included. */
export const MADE_IN_PLACE_RERAISE = "A correction made in place may also be raised again under its id where the diff, the report or a check shows its defect still there.";
/** Issue #252: a later round of the plan review or the code review asks for defects not yet reported. */
export const laterCycleCompleteness = (kind: CompletenessKind): string => {
  const base = `Report every defect not yet reported in this review. Raise an earlier issue again only where the rules above allow it: a clarification request raised again under its id with the answer, or an issue whose rejection rationale contains a specific error, raised again under its id with that error. ${DEFECT_LEFT_COST}`;
  return kind === "work" ? `${base}\n${WORK_ACCEPTED_NOT_REPEATED} ${MADE_IN_PLACE_RERAISE}` : base;
};

/** Issue #267: the issues a collecting code review accepted, grouped by the cycle each was first accepted in, in cycle order. */
const byCycle = (issues: readonly CollectedIssue[], group: (ids: string, cycle: number) => string): string =>
  [...new Set(issues.map((i) => i.round))]
    .sort((a, b) => a - b)
    .map((r) => group(issues.filter((i) => i.round === r).map((i) => i.id).join(", "), r))
    .join("; ");
const cycleGroups = (issues: readonly CollectedIssue[]): string => byCycle(issues, (ids, r) => `${ids} (cycle ${r})`);
/** Issue #269: the corrections a collecting code review made in place, each with the cycle it was first accepted in. */
const madeText = (made: readonly CollectedIssue[]): string => `The correction${made.length === 1 ? "" : "s"} of ${byCycle(made, (ids, r) => `${ids}, cycle ${r}`)}`;
const acceptedText = (issues: readonly CollectedIssue[]): string => `accepted ${issues.length} issue${issues.length === 1 ? "" : "s"} (${byCycle(issues, (ids, r) => `${ids}, cycle ${r}`)})`;
/**
 * Issue #252: a collecting code review that raised no new counted issue leaves for planning with what it accepted;
 * issue #267: the line names each accepted issue with its cycle, so it never reads as a review that found nothing;
 * issue #273: a closing round is named as raising no counted issue, and the corrections made in place are split by
 * whether a cycle reviewed them; W2-R2-1 of the run of 20 Dec 2026 of issue #267: a correction made in place is named
 * reviewed only where a later cycle's review was received, `reviewedThrough` being the last cycle whose review was.
 */
export const collectedLeaveLine = (
  heading: string,
  round: number,
  issues: readonly CollectedIssue[],
  made: readonly CollectedIssue[] = [],
  reviewedThrough = 0,
  repetitions: readonly Repetition[] = [],
  minor: SetApartMinor = NO_MINOR_SET_APART,
): string =>
  `${heading} ${acceptedText(issues)} and ${endingClause(round, issues, repetitions, minor)}; Interloq returns to planning to carry ${issues.length === 1 ? "it" : "them"} out.${madeClauses(made, reviewedThrough)}`;
/**
 * W2-R2-1: the sentences naming the corrections made in place, split into those a later cycle reviewed, those made
 * without review, and those no cycle reviewed; none where the list is empty.
 */
const madeClauses = (made: readonly CollectedIssue[], reviewedThrough: number): string => {
  const reviewed = (m: CollectedIssue): boolean => !m.withoutReview && m.made !== null && m.made < reviewedThrough;
  return `${madeClause(made.filter(reviewed), "already made in place and reviewed")}${madeClause(made.filter((m) => m.withoutReview), "made in place without review")}${madeClause(made.filter((m) => !m.withoutReview && !reviewed(m)), "made in place and not reviewed")}`;
};
/** W2-R2-1: a collecting code review that leaves for planning at another point than its end names its corrections made in place. */
export const madeInPlaceLeaveLine = (heading: string, made: readonly CollectedIssue[], reviewedThrough: number): string => `${heading} leaves for planning.${madeClauses(made, reviewedThrough)}`;
/** Issue #273, W1-R5-1: a sentence naming corrections made in place, none where the list is empty. */
const madeClause = (made: readonly CollectedIssue[], what: string): string =>
  made.length === 0 ? "" : ` ${madeText(made)} ${made.length === 1 ? "was" : "were"} ${what}.`;
/**
 * Issue #267: a collecting code review whose every accepted correction changes only the execution's report, amended
 * without a new plan; issue #269: the next cycle reviews the amendment, except the corrections issue #273 makes without
 * review. W2-R2-1: written before the batch's call, it says what is scheduled, never that a correction was made or reviewed.
 */
export const recordsAmendedLine = (heading: string, round: number, issues: readonly CollectedIssue[], repetitions: readonly Repetition[] = [], minor: SetApartMinor = NO_MINOR_SET_APART): string =>
  `${heading} ${acceptedText(issues)} whose corrections change only the execution's report, and ${endingClause(round, issues, repetitions, minor)}; Interloq asks ${IMPLEMENTER} to amend the report${batchClause(batchOf(round, issues), "it")}`;
/** Issue #269: a collecting code review that makes its records and trivial corrections in place, in its own session; W2-R2-1: as scheduled. */
export const correctingInPlaceLine = (heading: string, round: number, issues: readonly CollectedIssue[], repetitions: readonly Repetition[] = [], minor: SetApartMinor = NO_MINOR_SET_APART): string =>
  `${heading} ${acceptedText(issues)} whose corrections are records or trivial edits, and ${endingClause(round, issues, repetitions, minor)}; Interloq asks ${IMPLEMENTER} to make them in this review's session${batchClause(batchOf(round, issues), "them")}`;
/** Issue #269: a collecting code review whose corrections were all made in place converges without a new plan. */
export const madeInPlaceConvergedLine = (heading: string, round: number, made: readonly CollectedIssue[], repetitions: readonly Repetition[] = [], minor: SetApartMinor = NO_MINOR_SET_APART): string =>
  `${heading} made ${made.length} correction${made.length === 1 ? "" : "s"} in place (${byCycle(made, (ids, r) => `${ids}, cycle ${r}`)}) and ${endingClause(round, made, repetitions, minor)}; Interloq goes on without a new plan.`;
/**
 * Issue #273: a batch of corrections made in place at the end of cycle `round`, divided into those the next cycle
 * reviews and those made without review. The reviewing cycle is always `round + 1`, derived wherever `reviewed` is not
 * empty. W2-R2-1: the batch as scheduled.
 */
export type BatchCase = Readonly<{ round: number; reviewed: readonly string[]; withoutReview: readonly string[] }>;
/** Issue #273: the batch of the given corrections, from each one's `withoutReview`. */
export const batchOf = (round: number, issues: readonly CollectedIssue[]): BatchCase => ({
  round,
  reviewed: issues.filter((i) => !i.withoutReview).map((i) => i.id),
  withoutReview: issues.filter((i) => i.withoutReview).map((i) => i.id),
});
/** W2-R2-1: what a batch's call made of it: the corrections made and those it could not make, left for planning. */
export type BatchOutcome = Readonly<{ round: number; made: readonly string[]; notMade: readonly string[] }>;
/**
 * W2-R2-1: whether the corrections a batch made are reviewed: the next cycle's review is pending, was received, or never
 * came because the loop or the run ended first; `none` where nothing made is to be reviewed.
 */
export type BatchReview = "pending" | "reviewed" | "notReviewed" | "none";
/**
 * W2-R2-1: a batch as the page shows it, from the events received alone: scheduled (`ended` once the loop or the run
 * ended before its outcome arrived), made with its outcome and its review, or recorded before outcomes were announced.
 */
export type BatchShown =
  | Readonly<{ _tag: "Scheduled"; batch: BatchCase; ended: boolean }>
  | Readonly<{ _tag: "Made"; batch: BatchCase; outcome: BatchOutcome; review: BatchReview }>
  | Readonly<{ _tag: "Legacy"; batch: BatchCase }>;
/** W2-R2-1: a count of corrections, "1 correction" or "n corrections". */
const corrections = (n: number): string => `${n} correction${n === 1 ? "" : "s"}`;
/** W2-R2-1: the ids a batch made that the next cycle is to review, and those made without review. */
const madeWithout = (shown: Extract<BatchShown, { _tag: "Made" }>): number => shown.outcome.made.filter((id) => !shown.batch.reviewed.includes(id)).length;
/** Issue #300: the one wording of the next cycle reviewing a batch, or some of its corrections, alone. */
const reviewsAlone = (next: number, what: string): string => `cycle ${next} is to review ${what} alone`;
/** W2-R2-1: the review clause of a made batch, by its state; issue #300: the next cycle reviews the batch alone. */
const reviewClause = (shown: Extract<BatchShown, { _tag: "Made" }>): string => {
  const without = madeWithout(shown);
  const next = shown.batch.round + 1;
  const withoutText = without === 0 ? "" : `, ${without} made without review`;
  switch (shown.review) {
    case "pending":
      return `; ${reviewsAlone(next, "the batch")}${withoutText}`;
    case "reviewed":
      return `; the batch reviewed alone by cycle ${next}${withoutText}`;
    case "notReviewed":
      return `; not reviewed, since the review ended before cycle ${next}${withoutText}`;
    case "none":
      return "; made without review";
  }
};
/**
 * Issue #273 (Q3): the rail's line under the batch's cycle; W2-R2-1: it asserts only the state the events received
 * established, so it never claims a correction made or reviewed before that happened.
 */
export const batchRailLine = (shown: BatchShown): string => {
  const round = shown.batch.round;
  switch (shown._tag) {
    case "Legacy":
      return `Corrections to be made in place after cycle ${round}.`;
    case "Scheduled":
      return shown.ended ? `Corrections in place after cycle ${round} were not completed.` : `Making corrections in place after cycle ${round}.`;
    case "Made": {
      const { made, notMade } = shown.outcome;
      const left = `${notMade.length} ${notMade.length === 1 ? "was" : "were"} left for planning`;
      // Issue #300: a batch whose trivial corrections were all reported not made is still reviewed by the next cycle.
      if (made.length === 0) return `No correction could be made in place after cycle ${round}; ${left}${shown.review === "none" ? "" : reviewClause(shown)}.`;
      const notMadeText = notMade.length === 0 ? "" : `, ${notMade.length} could not be made and ${notMade.length === 1 ? "was" : "were"} left for planning`;
      return `${corrections(made.length)} made in place after cycle ${round}${notMadeText}${reviewClause(shown)}.`;
    }
  }
};
/** W2-R2-1: the ids of one list of a batch line, or "none". */
const idList = (ids: readonly string[]): string => (ids.length === 0 ? "none" : ids.join(", "));
/** W2-R2-1: written after a batch's call, the corrections it made and those it could not make, left for planning; it claims no review. */
export const batchMadeLine = (heading: string, outcome: BatchOutcome): string =>
  `${heading} made in place after cycle ${outcome.round}: ${idList(outcome.made)}.${outcome.notMade.length === 0 ? "" : ` Not made, left for planning: ${idList(outcome.notMade)}.`}`;
/**
 * Issue #300: written after batchMadeLine: whether the next cycle reviews this batch alone, in one request (where some
 * correction made or not made is among those to be reviewed), or no further cycle reviews it.
 */
export const batchNextLine = (heading: string, outcome: BatchOutcome, reviewed: readonly string[]): string =>
  [...outcome.made, ...outcome.notMade].some((id) => reviewed.includes(id))
    ? `${heading}: ${reviewsAlone(outcome.round + 1, "this batch")}, in one request.`
    : `${heading}: the batch is made without review; no further cycle reviews it.`;
/**
 * Issue #273: what follows a batch, in its three cases: every correction to be reviewed by the next cycle, none (no
 * further cycle), or the ids of each. W2-R2-1: as scheduled, before the batch's call.
 */
const batchClause = (batch: BatchCase, pronoun: "it" | "them"): string =>
  batch.withoutReview.length === 0
    ? `, and ${reviewsAlone(batch.round + 1, pronoun)}, in one request.`
    : batch.reviewed.length === 0
      ? "; no correction needs review, so no further cycle is to follow."
      : `; ${reviewsAlone(batch.round + 1, idList(batch.reviewed))}, in one request, and ${idList(batch.withoutReview)} ${batch.withoutReview.length === 1 ? "is" : "are"} to be made without review.`;
/**
 * Issue #287: the minor issues a code review's cycle after its first raised and set apart from its count: those its
 * response accepted in full or in part (collected) and the rest.
 */
export type SetApartMinor = Readonly<{ collected: readonly string[]; notAccepted: readonly string[] }>;
export const NO_MINOR_SET_APART: SetApartMinor = { collected: [], notAccepted: [] };
/** Issue #287: a code review that converges with nothing collected at a cycle that set minor issues apart. */
export const minorConvergedLine = (heading: string, round: number, minor: SetApartMinor): string =>
  `${heading} counted no issue in cycle ${round}: a code review counts minor issues only in its first cycle, and ${minorText(minor)}; nothing is left to correct.`;
/** Issue #287: one list of ids with its verb, "was" for one and "were" for several. */
const idsWere = (ids: readonly string[], what: string): string => `${ids.join(", ")} ${ids.length === 1 ? "was" : "were"} ${what}`;
/** Issue #287: the minor issues set apart, those collected first and those not accepted after them. */
const minorText = (minor: SetApartMinor): string =>
  [
    ...(minor.collected.length > 0 ? [idsWere(minor.collected, "collected with the other corrections")] : []),
    ...(minor.notAccepted.length > 0 ? [idsWere(minor.notAccepted, "not accepted")] : []),
  ].join(", and ");
/** Issue #287: the parenthesis naming a cycle's minor issues set apart, none where it names no id. */
const minorClause = (minor: SetApartMinor): string =>
  minor.collected.length + minor.notAccepted.length === 0 ? "" : ` (a code review counts minor issues only in its first cycle; ${minorText(minor)})`;
/**
 * Issue #273: how a line names its own cycle. A cycle that raised an issue made without review was a closing round: it
 * raised no counted issue, but not none. Issue #288: a cycle whose counted issues were all repetitions of corrections
 * already collected names them, and claims nothing about any uncounted issue it also raised. Issue #287: a later cycle's
 * minor issues set apart from its count are named as collected, or as not accepted.
 */
const endingClause = (round: number, issues: readonly CollectedIssue[], repetitions: readonly Repetition[], minor: SetApartMinor): string =>
  (repetitions.length > 0
    ? `raised no counted issue in cycle ${round} other than repetitions of corrections already collected (${repetitions.map((r) => `${r.id} repeats ${r.of}`).join(", ")})`
    : issues.some((i) => i.round === round && i.withoutReview) || minor.collected.length + minor.notAccepted.length > 0
      ? `raised no counted issue in cycle ${round}`
      : `raised none in cycle ${round}`) + minorClause(minor);
/** Issue #267: records-only corrections whose rejected self-correction followed their acceptance, so no amendment records them. */
export const correctionsWithdrawnLine = (heading: string, issues: readonly CollectedIssue[]): string =>
  `${heading}: the correction${issues.length === 1 ? "" : "s"} of ${cycleGroups(issues)} ${issues.length === 1 ? "was" : "were"} withdrawn before the amendment, so Interloq did not record ${issues.length === 1 ? "it" : "them"}.`;
/** Issue #252: a collecting code review that reached its limit of cycles leaves for planning. */
export const collectedLimitLine = (heading: string, round: number): string =>
  `${heading} reached its limit of cycles after cycle ${round}; Interloq leaves for planning with every issue of this review, accepted or not, in its log.`;
/** Issue #252: the late-findings measure, said and written at an implementation run's end. */
export const lateFindingsLine = (late: number, total: number): string => `Code-review findings in code an earlier code review of this run had read: ${late} of ${total}.`;
/** Issue #183: Codex's rule on stating each issue's effect on the work, in the plan's and the work's reviews. */
export const workEffectReviewRule = (kind: "plan" | "work"): string => {
  const work = kind === "plan" ? "the work the plan would produce" : "the work";
  return `Every issue has ${WORK_EFFECT_FIELD}: what would differ in ${work} if your position were adopted. Where something would differ, give { "kind": "differs", "difference": … }, naming the code, tests, files committed or delivered behavior that would differ; where nothing in ${work} would differ and the point concerns only what the review records, give { "kind": "none" }. A point you raise again, by its id or as a repetition under a new id, on which you and the planner both state that nothing in ${work} would differ, is not put to the user: the planner's disposition stands. So raise such a point again only where you name a difference.`;
};
/**
 * Issue #269: the kinds of a correction of the code review, stated once from the schema's literals, so that both
 * agents read the same definitions and can agree; three since issue #293 removed `check`.
 */
const CORRECTION_SCOPE_MEANINGS: Readonly<Record<CorrectionScope, string>> = {
  records: "carrying out the correction changes nothing in the project and only the execution's report (its summary, remaining work, checks or test-first record)",
  trivial: "an edit in the project of a line or a few, mechanical, whose correct form the issue makes evident, that needs no decision and no test written first: a typo, a wrong name, path or number in documentation, a comment or a message no test pins, an import left unused, a doc line out of date",
  work: "everything else: a change of what the program does that a test must specify under the test-first rule, a test to write or change that is more than a trivial edit, a documentation change that is more than a trivial edit, or anything else",
};
const CORRECTION_SCOPE_DEFINITIONS = CorrectionScope.literals.map((kind) => `"${kind}": ${CORRECTION_SCOPE_MEANINGS[kind]}.`).join(" ");
/** Issue #273: which records corrections are made without a further review. */
export const WITHOUT_REVIEW_SENTENCE = `A "records" correction on which Codex states that nothing in the work would differ, and every "records" correction once the execution's report has been corrected in this code review, does not count toward the review's agreement and is made in place without a further review, and so is a batch whose corrections are all "records" corrections; the review's other corrections made in place are reviewed in the next cycle by one request over the batch alone.`;
const CORRECTION_SCOPE_CONSEQUENCES = `Where in doubt, give "work"; a non-trivial test or documentation change is "work". A kind other than "work" applies only where both you and the other agent state it; otherwise the correction is "work". A review whose accepted corrections are all "records" or "trivial" has them made in place in this review's session, with no new plan. ${WITHOUT_REVIEW_SENTENCE} Any accepted "work" correction returns the run to planning with all of the review's accepted corrections. The severity of an issue decides none of this.`;
/**
 * Issue #293: the code review judges no step's checks (issue #281), since the final commands run every check a step
 * names; both scope rules state it, so every part of the code review and its response carry it.
 */
export const STEP_CHECKS_NOT_JUDGED = `This review does not judge whether a step's checks ran: the final commands Interloq runs after the code review finds nothing left to correct run every check a step names or its selection rule selects.`;
/** Issue #293: Codex's clause on a step's checks, after STEP_CHECKS_NOT_JUDGED. */
export const STEP_CHECKS_REVIEW_CLAUSE = `Raise no issue whose only content is that such a check was not run or its result not reported. Where you raise one anyway, state its ${WORK_EFFECT_FIELD} as { "kind": "none" }, since nothing in the work would differ.`;
/** Issue #293: Claude Code's clause on a step's checks, after STEP_CHECKS_NOT_JUDGED. */
export const STEP_CHECKS_RESPONSE_CLAUSE = `Where Codex raises such an issue anyway, answer it no_change_needed and state your ${WORK_EFFECT_FIELD} as { "kind": "none" }, since nothing in the work would differ.`;
/** Issue #298: the sentence every part of the code review states, that it does not judge whether the execution's report records a fact a step asked it to record. */
export const REPORT_FACTS_NOT_JUDGED = "This review does not judge whether the execution's report records a fact a step asked it to record: what a step must establish is established by the project's files, its tests or its named checks, which the review reads in the change itself.";
/** Issue #298: Codex's clause on a fact a step asked the report to record, after REPORT_FACTS_NOT_JUDGED. */
export const REPORT_FACTS_REVIEW_CLAUSE = `Raise no issue whose only content is that the execution's report lacks a fact a step asked it to record. Where you raise one anyway, state its ${WORK_EFFECT_FIELD} as { "kind": "none" }, since nothing in the work would differ.`;
/** Issue #298: Claude Code's clause on a fact a step asked the report to record, after REPORT_FACTS_NOT_JUDGED. */
export const REPORT_FACTS_RESPONSE_CLAUSE = `Where Codex raises anyway an issue whose only content is that the execution's report lacks a fact a step asked it to record, answer it no_change_needed and state your ${WORK_EFFECT_FIELD} as { "kind": "none" }, since nothing in the work would differ.`;
/** Issues #267 and #269: Codex's rule on stating what carrying out each issue's correction changes, in the code review. */
export const correctionScopeReviewRule = `Every issue has ${CORRECTION_SCOPE_FIELD}: what carrying out its correction would change, one of three kinds. ${CORRECTION_SCOPE_DEFINITIONS} ${STEP_CHECKS_NOT_JUDGED} ${STEP_CHECKS_REVIEW_CLAUSE} ${REPORT_FACTS_NOT_JUDGED} ${REPORT_FACTS_REVIEW_CLAUSE} ${CORRECTION_SCOPE_CONSEQUENCES}`;
/** Issues #267 and #269: Claude Code's rule on stating what carrying out each correction it accepts changes, in the code review's response. */
export const CORRECTION_SCOPE_RESPONSE_RULE = `Every disposition has ${CORRECTION_SCOPE_FIELD}: what carrying out the correction you accept would change, one of three kinds. ${CORRECTION_SCOPE_DEFINITIONS} ${STEP_CHECKS_NOT_JUDGED} ${STEP_CHECKS_RESPONSE_CLAUSE} ${REPORT_FACTS_NOT_JUDGED} ${REPORT_FACTS_RESPONSE_CLAUSE} It is ignored on a disposition that does not accept the issue. ${CORRECTION_SCOPE_CONSEQUENCES}`;
/** Issue #183: Claude Code's rule on stating a disposition's effect on the work, in the plan's and the work's responses. */
export const WORK_EFFECT_RESPONSE_RULE = `Every disposition has ${WORK_EFFECT_FIELD}. On a disposition that does not accept the issue in full, state what would differ in the work (for the plan, in the work the plan would produce) if Codex's position were adopted, naming the code, tests, files committed or delivered behavior, as { "kind": "differs", "difference": … }, or give { "kind": "none" } where nothing would differ. On an accepted disposition it is ignored. A disagreement on which both you and Codex state that nothing in the work would differ is not put to the user, and your disposition stands; where either of you names a difference, the user decides, and his options name that difference. State a difference only where one exists: a stated difference stops the run to ask the user.`;

export function planRespondPrompt(root: RunRoot, phase: number, round: number, checks: StepChecks): string {
  return `${runDir(root)}/planning-${phase}/review-${round}.json contains a review of the plan in ${runDir(root)}/plan.json.
${respondRules(root, "you amend the plan for it")}
${keepCorrectionsRule(root, pathOf({ kind: "log", subject: { plan: phase } }))}
${WORK_EFFECT_RESPONSE_RULE}
${PLAN_QUESTIONS_RULE}
${planFormat(root)}
${planStepCheckRule(checks)}
${planStepSelfContainedRule(root)}
${PLAN_COMMIT_STEP_RULE}
${PLAN_CODE_STEP_RULES}
${planIdRule(root)}
Do not modify any file.`;
}

/** The in-process tool of an execution call (issue #6, Q2): its server, its name, its statuses and its description. */
export const REPORT_STEP_SERVER = "interloq";
export const REPORT_STEP_TOOL = "report_step";
/** The name under which Claude Code calls the tool, and under which hooks and permissions see it. */
export const REPORT_STEP_TOOL_NAME = `mcp__${REPORT_STEP_SERVER}__${REPORT_STEP_TOOL}`;
export const REPORT_STEP_STATUSES = ["started", "done"] as const;
export const REPORT_STEP_DESCRIPTION = `Report the progress of a step of the plan you are carrying out, which the program records in plan.json in the run's records directory: call it with the step's id and ${REPORT_STEP_STATUSES.map((s) => `'${s}'`).join(" when you begin the step, and ")} when the step is complete and verified.`;
/** report_step's answers: the step recorded, or an id that is not in the plan (Q3: nothing changes, the run goes on). */
export function stepRecordedText(id: string, status: string): string {
  return `Recorded: step ${id} is ${status}.`;
}
export function unknownStepText(id: string, ids: readonly string[]): string {
  return `No step of the plan has the id ${JSON.stringify(id)}; nothing was recorded. The ids of the plan are: ${ids.join(", ") || "(none)"}.`;
}
/** report_step's answer when the report could not be written; the call is ended with the error. */
export const STEP_NOT_RECORDED = "The report could not be recorded; the program ends this call.";
/** The denial of an edit of plan.json or plan.md (issue #6, F1): the program writes both from the plan Claude Code returns. */
export const planFilesDenied = (root: RunRoot): string => `${runDir(root)}/plan.json and ${runDir(root)}/plan.md are written by the program from the plan you return; do not edit them.`;
/** Issue #269: the denial of an in-place call's edit of the run's records. */
export const inPlaceRecordsDenied = (root: RunRoot): string => `This call may not write under ${runDir(root)}/: it edits the project, and Interloq writes the run's records.`;
/** The denial of an edit outside the run's records directory during a planning call (behavior 3; issue #120: the run's own). */
export const planningEditDenied = (root: RunRoot): string => `During a planning phase, only files under ${runDir(root)}/ may be written.`;
/** The denial of any other tool during a planning call. */
export const planningToolDenied = (root: RunRoot): string => `During a planning phase, only reading and writing under ${runDir(root)}/ are permitted.`;
/** What Claude Code is told at a stop of an execution call (behavior 4), the answer recorded in the run's user-decisions.md. */
export const stopRecordedText = (root: RunRoot): string =>
  `The user's answer is recorded in ${recordPath(root, { kind: "decisions" })}. Do not continue the implementation. Make no tool call other than the final structured output, and end your turn with status 'needs_input', a summary, and the remaining work. The plan will be revised and reviewed before work continues.`;
/** The validation repair turn of a plan (issue #6, G-R1-1): what was wrong, and the rule. */
export function planRepairPrompt(root: RunRoot, problems: PlanProblems): string {
  return `Your structured output matched the schema, but the program cannot accept the plan:
${planProblemLines(problems).join("\n")}
${planIdRule(root)}
Return the complete output again, corrected. Do not modify any file.`;
}

/**
 * What Claude Code is told about a step it resumes (issue #53, G-R1-1): the page marks a step current only on a report,
 * so a step resumed after another was started is reported started again.
 */
export const resumeStepSentence = `When you resume a step after you have started another, report it with the status '${REPORT_STEP_STATUSES[0]}' again.`;
/**
 * A relayed question's text as its shape composes it (S8 of the task of issue #36; behavior 4): the question as a JSON
 * object with its context, its history, its question, its explanations and its options, as pieces.
 */
export type RelayedParts = Readonly<{ context: readonly Block[]; history: readonly Block[]; question: readonly Piece[]; explanations: readonly Explanation[]; options: readonly PieceOption[] }>;
export function relayedQuestionText(parts: RelayedParts): string {
  return JSON.stringify({ context: parts.context, history: parts.history, question: parts.question, explanations: parts.explanations, options: parts.options });
}
/** The example of RELAYED_SHAPE: a question with one explanation and two options, in the shape it states. */
export const RELAYED_EXAMPLE: RelayedParts = {
  context: [{ kind: "paragraph", pieces: [{ text: "<the context paragraph>", ref: "", code: false }] }],
  history: [{ kind: "paragraph", pieces: [{ text: "<what led to the question, or an empty list>", ref: "", code: false }] }],
  question: [
    { text: "<the question, where a word such as ", ref: "", code: false },
    { text: "<a term>", ref: "t1", code: false },
    { text: " needs its explanation>?", ref: "", code: false },
  ],
  explanations: [{ id: "t1", term: "<a term>", senses: ["<its explanation>"] }],
  options: [
    { label: [{ text: "<the first option's label>", ref: "", code: false }], description: [{ text: "<its description>", ref: "", code: false }], figure: null },
    { label: [{ text: "<the second option's label>", ref: "", code: false }], description: [{ text: "<its description>", ref: "", code: false }], figure: null },
  ],
};
/**
 * The shape of a question Claude Code asks with AskUserQuestion (S8, behavior 4): the whole question travels as a JSON
 * object in the question's text, which parseRelayedQuestion in src/question.ts reads; the example is the composer's own
 * output.
 */
export const RELAYED_SHAPE = `Write the text of each question you ask with the AskUserQuestion tool as one JSON object, and nothing else, with the fields context, history, question, explanations and options:
${QUESTION_TEXT_FORMAT}
- options: the same options as the tool's options, in the same order, each with its label and description as pieces whose words, joined, are exactly the tool option's label and description, and its figure, a picture of what it produces or null.
For example:
${relayedQuestionText(RELAYED_EXAMPLE)}`;
/**
 * The status of an execution report for work left with nothing for the user to decide (issue #154, decision Q2): the
 * run continues the phase's session with executionContinuingPrompt and asks the user nothing.
 */
export const CONTINUING_STATUS_SENTENCE = "If steps remain and there is no question for the user and no failure you cannot correct, for example when you end your turn before the work is done, return status 'continuing' with the remaining work in remaining_work: Interloq then tells you to go on with the remaining work in this session, without asking the user.";
/** The status of an execution report for a failure that needs the user (issue #154: no longer for work merely left). */
export const BLOCKED_STATUS_SENTENCE = "Return status 'blocked' only for a failure you cannot correct and that needs the user, for example a command that fails and that you cannot correct or a denied permission, with the description in the question field.";
/**
 * Issue #162 (requirements Q4): the report lists each check command the call ran, by the fields of S.StepCheckRun;
 * Interloq does not measure the duration, Claude Code reports it.
 */
/**
 * Issue #40: what Claude Code may claim of a command's outcome in its messages. It discourages a premature claim and
 * cannot guarantee against one; the results Interloq observes itself are what a reader relies on.
 */
export const NARRATION_OUTCOME_SENTENCE = "When you write about a command's outcome in your messages, state that it passed or failed only after the command has exited and you have read its result. Name a count or verdict from an earlier run as that earlier run's, never as the verification of the current step. Describe a command that is still running as running, not as passing.";
/**
 * Issue #40: the lead of the note on a message written while `count` of Claude Code's commands had not ended. The note
 * asserts only that the message was written while those commands had not ended, nothing about what the message claims
 * (decision Q1 of the issue's requirements).
 */
export const runningNoteLead = (count: number): string => (count === 1 ? "Written while this command had not ended:" : "Written while these commands had not ended:");
/** Issue #40: the note on a message written while the named commands had not ended, or null where none ran. */
export const runningNote = (names: readonly string[]): string | null => (names.length === 0 ? null : `${runningNoteLead(names.length)} ${names.join("; ")}`);
/**
 * Issue #39: and whether the command ran a selection, and its counts from the runner's structured report alone. The
 * prompt is every project's, so it states the rule with runners as examples; `checkRunOf` of src/schemaNormalize.ts keeps
 * no impossible count.
 */
export const REPORT_CHECKS_SENTENCE = "In the report's 'checks', list each check command you ran in this call, in the order you ran them: the step's id in 'step', the command exactly as you ran it in 'command', how long it took in seconds in 'seconds', in 'selection' true where the command ran only some of the tests (such as the tests the change touches, or one end-to-end scenario) and false otherwise, and in 'counts' the passed, failed and skipped tests ('passed', 'failed', 'skipped') taken only from the runner's structured report, a JSON or TAP reporter the runner offers (for example Node's --test-reporter=tap, Vitest's --reporter=json, bats' --formatter tap, Playwright's --reporter=json), never from its printed summary and never computed or estimated; give 'null' where the check used no structured reporter or its runner counts nothing (a build, a type check). List none if you ran none.";
/**
 * Issue #228: the execution report's test-first record, beside its checks: Claude Code reports, for each code step it
 * completed, each test's first failure and the refactor; Interloq does not observe them.
 */
export const REPORT_TEST_FIRST_SENTENCE = "In the report's 'test_first', list each code step you completed in this call: its id in 'step'; in 'tests', each test that specifies its change, its end-to-end and layout tests included, with its name or the command that ran it in 'test' and the failure you saw when it first ran, before the code, in 'observed'; and in 'refactor' what the refactor changed, or that nothing needed it. List none if you completed no code step.";
/**
 * When an execution call asks the user (issue #186, work review 1, W1-R1-1): a decision or information about how to
 * carry out the work, or a remaining step that proves wrong. A point of what the work should achieve that the sources
 * leave open is the verdict of NOT_REFINED_STATUS_SENTENCE, named by the same phrase, so the two divide the cases by one
 * criterion.
 */
export const ASK_USER_SENTENCE = "If you need information or a decision from the user about how to carry out the work, or if a remaining step proves to be wrong, do not continue on an assumption: ask with the AskUserQuestion tool. But where the task, the requirements, the user's decisions and the codebase leave open what the work should achieve, do not ask: return status 'not_refined' as stated below. After you have asked, make no tool call other than the final structured output; end your turn with status 'needs_input'.";
/**
 * The prompt of an execution call. Each execution phase runs in a Claude Code session of its own (issue #117), which has
 * not seen the planning, so the prompt names the task and the records it must follow.
 */
export function executePrompt(root: RunRoot, task: string, withRequirements: boolean, checks: StepChecks): string {
  const requirements = withRequirements ? `${requirementsSentence(root)}\n` : "";
  return `${requirements}${userDecisionsSentence(root)}\nThe plan in ${runDir(root)}/plan.json has been reviewed. Implement its remaining steps: the steps whose status is 'pending' or 'unfinished'. You may work them in any order, with one step open at a time: report a step done before you start another. Steps with status 'done' are implemented; a step with status 'unfinished' was begun and not completed.
Report your progress with the tool ${REPORT_STEP_TOOL}: when you begin a step, call it with the step's id and the status '${REPORT_STEP_STATUSES[0]}'; when the step is complete and verified, call it with the step's id and the status '${REPORT_STEP_STATUSES[1]}'. ${resumeStepSentence} The program records the status in ${runDir(root)}/plan.json; do not edit ${runDir(root)}/plan.json or ${runDir(root)}/plan.md, and do not change the plan.
${ASK_USER_SENTENCE}
${RELAYED_SHAPE}
${questionWritingRules()}
${planStepCheckRule(checks)}
${REPORT_CHECKS_SENTENCE}
${REPORT_TEST_FIRST_SENTENCE}
${NARRATION_OUTCOME_SENTENCE}
${EXECUTION_COMMIT_SENTENCE}
${TEST_FIRST_RULE}
${BACKGROUND_SUITE_SENTENCE}
${CONTINUING_STATUS_SENTENCE}
${BLOCKED_STATUS_SENTENCE}
${NOT_REFINED_STATUS_SENTENCE}
When every step is completed and verified, return status 'finished'.
In every case put a summary of the work done in summary and a description of the steps not yet completed in remaining_work.
Task: ${task}`;
}

// ---- repair of an invalid structured reply ------------------------------------------------------

/** One repair turn in the same session or thread. `issue` is the formatted decode error. */
export function repairReplyPrompt(issue: string): string {
  return `Your structured output did not match the required schema:
${issue}
Return the complete output again, corrected. Do not modify any file.`;
}

/** The heading in conversation.md of a corrective turn's reply (issue #30). */
export function correctiveTurnHeading(attempt: number, round: number): string {
  return `Corrective turn ${attempt}, cycle ${round}`;
}
/** Issue #38: the position and resolution fields a corrective turn may change on the accepted ids. */
const correctedFields = (): string => `${CONCERN_FIELD}, ${REMEDY_FIELD}, ${RESOLUTION_FIELD}`;
/** Issue #38: the heading of the line said and written when the agents look for a resolution before the user is asked. */
export const INVESTIGATION_HEADING = "Looking for a resolution of both concerns:";
/** The line said and written before the agents investigate a disagreement that would be put to the user (issue #38). */
export const investigationLine = (heading: string, ids: readonly string[], pass: PassNoun): string =>
  `${heading} before you are asked about ${ids.join(", ")} in this ${pass}, ${IMPLEMENTER} looks for a resolution that meets both concerns, and ${REVIEWER} reviews it.`;
/** Issue #38: the heading of the line of a resolution both agents agreed, said and written, asking nothing. */
export const RESOLUTION_AGREED_HEADING = "Resolved, not put to the user:";
export const resolutionAgreedLine = (heading: string, id: string, text: string): string => `${heading} ${id}: the resolution of ${IMPLEMENTER} meets both concerns, and ${REVIEWER} raised no further point on it: ${text}`;
/** Issue #38: appended to a response prompt in a round whose review raised a disputed point again (behavior 7, amended). */
export const investigationNote = (ids: readonly string[]): string =>
  `Codex has raised ${ids.join(", ")} again although you did not accept ${ids.length === 1 ? "it" : "them"} in full. Before the user is asked, for each of them state ${CONCERN_FIELD} apart from ${REMEDY_FIELD} and look for a resolution that meets both your concern and Codex's, as the rules above say for ${RESOLUTION_FIELD}. Codex reviews this response next, and the user is asked only if Codex raises the point again.`;
/**
 * Issue #38: the investigation turn, in the session of the reply it follows: that reply leaves disagreements that would
 * be put to the user; investigationValidation of src/round.ts accepts exactly the changes it allows.
 */
export function investigationPrompt(root: RunRoot, fileLabel: string, round: number, ids: readonly string[]): string {
  return `Your reply just given leaves disagreements on ${ids.join(", ")} in cycle ${round} of the review of ${runDir(root)}/${fileLabel} that would be put to the user.
Before the user is asked, return the complete response again, changing only the dispositions and self-corrections of ${ids.join(", ")} and the file you return; return every other disposition, the other self-corrections, the reviewer_feedback and the questions_for_user exactly as before.
For each of ${ids.join(", ")}, give ${CONCERN_FIELD}, the concern your position rests on, apart from ${REMEDY_FIELD}, and a resolution that meets both your concern and Codex's in ${RESOLUTION_FIELD}, or the reason none exists in the rationale, as the rules of your response say. A disputed self-correction may be kept, withdrawn or resolved, as those rules say.
Codex reviews this response next, and the user is asked only if the disagreement still stands.
Do not modify any file.`;
}
/** What an investigation reply changed that it may not (InvestigationInvalid). */
export function investigationInvalidText(changedIds: readonly string[], other: readonly string[]): string {
  const parts = [
    ...(changedIds.length === 0 ? [] : [`the reply changed the dispositions or self-corrections of ${changedIds.join(", ")}, which it was not allowed to change`]),
    ...(other.length === 0 ? [] : [`the reply changed ${other.join(", ")}`]),
  ];
  return parts.join("; ");
}
/** The repair turn of an investigation reply that changed what it may not (issue #38). */
export function investigationRepairPrompt(error: Readonly<{ changedIds: readonly string[]; other: readonly string[] }>, ids: readonly string[]): string {
  return `Your structured output matched the schema, but the program cannot accept it: ${investigationInvalidText(error.changedIds, error.other)}.
Only the dispositions and self-corrections of ${ids.join(", ")} and the file you return may differ from your previous response; everything else must be returned exactly as before.
Return the complete output again, corrected. Do not modify any file.`;
}
/** The heading of an investigation turn in conversation.md (issue #38), like correctiveTurnHeading. */
export function investigationTurnHeading(round: number): string {
  return `Investigation turn, cycle ${round}`;
}
/** The ids a corrective turn may change, as its prompt and its repair name them. */
const correctableIds = (ids: readonly string[]): string => ids.join(", ");
/**
 * The corrective turn (issue #30): a response accepted issues in full or in part, and the reviewed file did not change.
 * correctiveValidation in src/round.ts accepts exactly the changes this prompt allows.
 */
export function correctivePrompt(root: RunRoot, fileLabel: string, round: number, acceptedIds: readonly string[]): string {
  return `${runDir(root)}/${fileLabel} did not change during your response to the review of cycle ${round}, although you accepted ${correctableIds(acceptedIds)} in full or in part.
Either apply the amendments you described, or change the action of those dispositions and give the reason in the rationale; where your response carries ${TASK_DISPUTE_FIELD} and the disagreement is about what the task requires, set it on them; where your response carries ${WORK_EFFECT_FIELD}, state it on each disposition you no longer accept in full; where your response carries ${CORRECTION_SCOPE_FIELD}, state it on each disposition; state ${CONCERN_FIELD}, ${REMEDY_FIELD} and ${RESOLUTION_FIELD}, as the rules of your response say, on each disposition you no longer accept in full.
Return the complete response again in the same form as before; where your response carries the plan, the question list or the analysis, return it whole, with the amendments applied.
Only the action, the rationale, ${correctedFields()} and, where your response carries them, ${TASK_DISPUTE_FIELD}, ${WORK_EFFECT_FIELD} and ${CORRECTION_SCOPE_FIELD} of ${correctableIds(acceptedIds)} may differ from your previous response. Return every other disposition, every duplicate_of and reverses, the self_corrections, the reviewer_feedback and the questions_for_user exactly as before.
Where your response carries ${CORRECTION_PASSAGES_FIELD}, it may differ too: give it as the file you now return requires, and keep every passage the log lists in ${KEPT_PASSAGES_FIELD} under the same rule as in your response.
Do not modify any file.`;
}
/** What a corrective reply changed that it may not (CorrectionInvalid), as the halt describes it. */
export function correctionInvalidText(changedIds: readonly string[], other: readonly string[]): string {
  const parts = [
    ...(changedIds.length === 0 ? [] : [`the corrective reply changed the dispositions of ${changedIds.join(", ")}, which it was not allowed to change`]),
    ...(other.length === 0 ? [] : [`the corrective reply changed ${other.join(", ")}`]),
  ];
  return parts.join("; ");
}
/** The repair turn of a corrective reply that changed what it may not. */
export function correctionRepairPrompt(error: Readonly<{ changedIds: readonly string[]; other: readonly string[] }>, acceptedIds: readonly string[]): string {
  return `Your structured output matched the schema, but the program cannot accept it: ${correctionInvalidText(error.changedIds, error.other)}.
Only the action, the rationale, ${correctedFields()} and, where your response carries them, ${TASK_DISPUTE_FIELD}, ${WORK_EFFECT_FIELD} and ${CORRECTION_SCOPE_FIELD} of ${correctableIds(acceptedIds)} may differ from your previous response; everything else must be returned exactly as before.
Return the complete output again, corrected. Do not modify any file.`;
}

/** The fields of RoundInvalid (src/errors.ts), which imports this module for its texts. */
export type RoundProblems = Readonly<{ duplicateIssues: readonly string[]; missing: readonly string[]; duplicateDispositions: readonly string[]; unknownDispositions: readonly string[]; emptyIds: readonly string[]; collidingIds: readonly string[]; blankEffects: readonly string[]; blankPositions: readonly string[] }>;

/** What a repair prompt asks for instead, one instruction per failure of RoundInvalid (issue #151), in the words of the review and response rules. */
export const ROUND_REPAIR = {
  duplicateIssues: (ids: readonly string[]): string =>
    `Give each issue an id of its own: more than one issue has the id ${ids.join(", ")}. Keep that id on one of them and give each of the others a new id of the form the review prompt states.`,
  emptyIssueId: "Give every issue a non-empty id, of the form the review prompt states.",
  missing: (ids: readonly string[]): string => `Return exactly one disposition for each issue of the review, including ${ids.join(", ")}, with its action and rationale as the rules state.`,
  duplicateDispositions: (ids: readonly string[]): string => `Return one disposition per issue id: merge the dispositions given for ${ids.join(", ")} into one each, with one action and one rationale.`,
  unknownDispositions: (ids: readonly string[], reviewIds: readonly string[]): string =>
    `Remove the dispositions for ${ids.join(", ")}: a disposition answers an issue of this review, whose ids are ${reviewIds.join(", ")}. Report a correction of an earlier issue in self_corrections instead.`,
  emptyDispositionId: "Give every disposition the id of the issue of this review that it answers; no disposition id may be empty.",
  /** A generated id cannot be changed by Claude Code, so the repair asks for an explicit id of the generated form, which validateRound keeps as given (S8). */
  collidingIds: (ids: readonly string[]): string => {
    const forms = [...new Set(ids.map((id) => `${id.replace(/\d+$/, "")}<k>`))];
    return `The program generated ${ids.join(", ")} for self-corrections with an empty id, and an entry of the issue log already has that id. Give each of those self-corrections an id of your own of the form ${forms.join(" or ")}, with a k that appears neither in the issue log nor elsewhere in your reply, and keep its new_action and explanation unchanged; it still concerns no issue.`;
  },
  blankEffects: (ids: readonly string[]): string =>
    `Give ${WORK_EFFECT_FIELD} of ${ids.join(", ")} a difference that says what would differ in the work (the code, tests, files committed or delivered behavior) if Codex's position were adopted, or set its kind to none where nothing in the work would differ.`,
  blankPositions: (ids: readonly string[]): string =>
    `For ${ids.join(", ")}, give ${CONCERN_FIELD} (the concern the position rests on) and ${REMEDY_FIELD} (the change proposed, or what is done instead) a text that is not blank, as the rules state they are required; where ${RESOLUTION_FIELD} is given, give its text and each of its changes a text that is not blank, or set ${RESOLUTION_FIELD} to null.`,
} as const;

/** What a review or a response did wrong (RoundInvalid), one sentence per field: the halt's text and the repair prompts state it from here. */
export const roundInvalidParts = (error: RoundProblems): readonly string[] => [
  ...(error.duplicateIssues.length > 0 ? [`${REVIEWER_AT_START} returned more than one issue with the id: ${error.duplicateIssues.join(", ")}`] : []),
  ...(error.missing.length > 0 ? [`${IMPLEMENTER_AT_START} returned no disposition for: ${error.missing.join(", ")}`] : []),
  ...(error.duplicateDispositions.length > 0 ? [`${IMPLEMENTER_AT_START} returned more than one disposition for: ${error.duplicateDispositions.join(", ")}`] : []),
  ...(error.unknownDispositions.length > 0 ? [`${IMPLEMENTER_AT_START} returned a disposition for an id that is not in the review: ${error.unknownDispositions.join(", ")}`] : []),
  ...(error.emptyIds.length > 0 ? [`an empty id in ${error.emptyIds.join(" and ")}`] : []),
  ...(error.collidingIds.length > 0 ? [`a generated self-correction id already exists in the log: ${error.collidingIds.join(", ")}`] : []),
  ...(error.blankEffects.length > 0 ? [`${WORK_EFFECT_FIELD} names a blank difference for: ${error.blankEffects.join(", ")}`] : []),
  ...(error.blankPositions.length > 0 ? [`a blank ${CONCERN_FIELD}, ${REMEDY_FIELD} or ${RESOLUTION_FIELD} where it is required, for: ${error.blankPositions.join(", ")}`] : []),
];

/** A validation repair turn: what the program refused, one line each, then what to return instead. */
function validationRepairPrompt(problems: readonly string[], instructions: readonly string[]): string {
  return `Your structured output matched the schema, but the program cannot accept it:
${problems.map((p) => `- ${p}.`).join("\n")}
${instructions.join("\n")}
Return the complete output again, corrected. Do not modify any file.`;
}

/** The validation repair turn of a review whose issue ids are duplicated or empty (Codex). */
export const reviewRepairPrompt = (error: RoundProblems): string =>
  validationRepairPrompt(roundInvalidParts(error), [
    ...(error.duplicateIssues.length > 0 ? [ROUND_REPAIR.duplicateIssues(error.duplicateIssues)] : []),
    ...(error.emptyIds.length > 0 ? [ROUND_REPAIR.emptyIssueId] : []),
    ...(error.blankEffects.length > 0 ? [ROUND_REPAIR.blankEffects(error.blankEffects)] : []),
    ...(error.blankPositions.length > 0 ? [ROUND_REPAIR.blankPositions(error.blankPositions)] : []),
  ]);

/** The validation repair turn of a response whose dispositions or generated self-correction ids are invalid (Claude Code); `reviewIds` are the review's issue ids. */
export const roundRepairPrompt = (error: RoundProblems, reviewIds: readonly string[]): string =>
  validationRepairPrompt(roundInvalidParts(error), [
    ...(error.missing.length > 0 ? [ROUND_REPAIR.missing(error.missing)] : []),
    ...(error.duplicateDispositions.length > 0 ? [ROUND_REPAIR.duplicateDispositions(error.duplicateDispositions)] : []),
    ...(error.unknownDispositions.length > 0 ? [ROUND_REPAIR.unknownDispositions(error.unknownDispositions, reviewIds)] : []),
    ...(error.emptyIds.length > 0 ? [ROUND_REPAIR.emptyDispositionId] : []),
    ...(error.collidingIds.length > 0 ? [ROUND_REPAIR.collidingIds(error.collidingIds)] : []),
    ...(error.blankEffects.length > 0 ? [ROUND_REPAIR.blankEffects(error.blankEffects)] : []),
    ...(error.blankPositions.length > 0 ? [ROUND_REPAIR.blankPositions(error.blankPositions)] : []),
  ]);

// ---- prompts to the user ------------------------------------------------------------------------
// The texts the program shows when it waits for the user. src/userPrompts.ts maps each to its widget.

/**
 * The input hints (S8): the text of a prompt that says how to answer it, one fixed text per kind
 * of prompt, without parameters, so that src/userPrompts.ts recognizes the kind by it. The question itself, its context
 * and its options are presented before it; the page shows its own controls and words instead (`pagePromptText`).
 */
/** A decision at a pause (behaviour 7) or on a question from Claude Code. */
export const decisionPrompt = "Answer with the number or label of an option, or in your own words; Enter = continue without deciding; q = end the run > ";
/** The round limit, with the choice to proceed without convergence. The user reads "cycles" (issue #14). */
export const limitPrompt = "p = proceed without convergence; a number = that many more cycles; 0 = stop the run; q = end the run > ";
/** The round limit of a subject without a proceed choice (the work review, Q13). */
export const limitNoProceedPrompt = "A number = that many more cycles; 0 = stop the run; q = end the run > ";
/** The answer to a question that Claude Code asked with AskUserQuestion. */
export const optionOrTextPrompt = "Answer with the number of an option, or in your own words (q = end the run) > ";
/** A permission request of Claude Code. */
export const permissionPrompt = "y = allow; anything else = do not allow (q = end the run) > ";
/** A message of the clarification. */
export const clarificationMessagePrompt = "You > ";

// ---- status lines to the user (issue #14: "Gather Requirements", "Implementation", "cycle") -----------------------

/** The start of the question phase. */
export const questionListLine = `Gather Requirements: ${IMPLEMENTER} formulates the question list ...`;
/** The start and the end of an execution phase, under its label (issue #6: numbered only when the run holds two). */
export function implementationBeganLine(label: string, permissionMode: string): string {
  return `\n${label}: ${IMPLEMENTER} implements the plan (permission mode ${permissionMode}) ...`;
}
export function implementationEndedLine(label: string, status: string): string {
  return `\n${label} ended with status: ${status}`;
}
/**
 * The end of a run names its Claude Code sessions (issue #117, issue #122). A refinement run keeps one session for its
 * question phase, which the line names; an implementation run gives every phase a session of its own and calls the
 * run's own session never, so its line names none. The usage line after it counts them all.
 */
export function sessionsLine(root: RunRoot, mode: RunMode, mainId: string | null): string {
  switch (mode) {
    case "refinement":
      return `${roleAndAgent("claude")} main session id: ${mainId ?? "none"} (the question phase; the terms, each question's context and each decision ran in a session of its own, counted below and listed in ${runDir(root)}/usage.jsonl)`;
    case "implementation":
      return `${roleAndAgent("claude")} sessions: each planning phase, implementation phase, work review and decision ran in a session of its own, counted below and listed with their costs in ${runDir(root)}/usage.jsonl`;
  }
}
/** The start of a planning phase: the first plan, or a revision. */
export function planningBeganLine(label: string, first: boolean): string {
  return first ? `${label}: requesting the initial plan from ${IMPLEMENTER} ...` : `\n${label}: ${IMPLEMENTER} revises the plan ...`;
}
/** The start of a work review. */
export function workReviewBeganLine(label: string): string {
  return `\n${label}: ${REVIEWER} reviews the changes to the project since the run began ...`;
}
/** The plan could not be written when an execution call ended by a failure or an interruption (issue #6, G-R1-2). */
export function planNotEndedLine(reason: string): string {
  return `\nThe plan's steps could not be recorded at the end of the implementation: ${reason}`;
}
/** The end of a finished run. */
export function taskFinishedLine(phases: number): string {
  return `\n${IMPLEMENTER_AT_START} reports that the task is finished after ${phases} implementation phase(s).`;
}
/** An AskUserQuestion stop of an execution call. */
export const IMPLEMENTATION_STOPPED_LINE = `\n${IMPLEMENTER_AT_START} has stopped implementation with a question.`;
/** The proceed choices of the subjects at the cycle limit (the work review has none). */
export const PROCEED_TO_CLARIFICATION = "proceed to the clarification with the question list as it is";
export const PROCEED_TO_PLANNING = "proceed to planning with the requirements as they are";
export const PROCEED_TO_IMPLEMENTATION = "proceed to implementation with the plan as it is";
/** The "p" choice at the cycle limit of the terms review (S17). */
export const PROCEED_TO_CLARIFICATION_WITH_TERMS = "proceed to the clarification with the explanations as they are";
/** The start of the terms' writing (S17), as the run says it. */
export const termsLine = `\nGather Requirements: ${IMPLEMENTER} explains the terms of the agreed questions ...`;
/** Issue #142: the run's choice of how the agreed questions' terms are explained, recorded and said as the question phase begins. */
export const termsChoiceLine = (terms: TermsMode): string => {
  switch (terms) {
    case "checked":
      return `Explanations of terms: written by ${IMPLEMENTER} and checked by ${REVIEWER} before the first question.`;
    case "unchecked":
      return `Explanations of terms: written by ${IMPLEMENTER} before the first question, not checked by ${REVIEWER}.`;
    case "onRequest":
      return "Explanations of terms: not written before the first question; you can ask for a question's explanations while it is on the screen.";
  }
};
/** Issue #142: the start of a question's explanations written on the user's request, as the run says it. */
export const termsRequestedLine = (question: number): string => `${IMPLEMENTER_AT_START} explains the terms of Question ${question} ...`;
/** Issue #217: said on the page alone when an answer given while a question's terms were written stopped the request. */
export const termsAbandonedLine = (question: number): string => `Your answer to Question ${question} stopped the explanation of its terms.`;
/** Issue #142: the heading in conversation.md of a question's explanations written on the user's request. */
export const termsRequestedHeading = (question: number): string => `Explanations of terms requested for Question ${question}`;
/** The "p" choice at the cycle limit of a decision loop (D10 of the decision-support plan). */
export const PROCEED_TO_CHOICE = "proceed to your choice with the analysis as it is";
/** The review loop's lines: a cycle's review and response. */
export function cycleReviewLine(heading: string, n: number, noun: "check" | "review" = "review"): string {
  return `\n${cycleHeading(heading, n)}: ${REVIEWER} ${noun} ...`;
}
export function cycleResponseLine(heading: string, n: number): string {
  return `${cycleHeading(heading, n)}: the response of ${IMPLEMENTER} ...`;
}
/** The counts listed at the cycle limit. */
export function cycleCountsLines(heading: string, counts: readonly number[], costs: readonly (number | null | undefined)[]): readonly string[] {
  return [`\nCounted issues and reported usage of ${theRoleAndAgent("claude")} per cycle of ${heading}:`, ...counts.map((c, i) => `  cycle ${i + 1}: counted issues = ${c}, total_cost_usd = ${costs[i] ?? "not reported"}`)];
}
/** Behaviour 7's pauses in the user's words: identical content and idle cycles. */
export function identicalContentLine(fileLabel: string, cycle: number, seen: string): string {
  return `\n${fileLabel} after cycle ${cycle} is identical to ${fileLabel} after ${seen} (cycle 0 is the state at the start).`;
}
export function observedAfter(cycle: number, afterDecision: boolean): string {
  return afterDecision ? `cycle ${cycle} (after the user's decision)` : `cycle ${cycle}`;
}
/** Issue #269, S12: an observation taken after the corrections made in place at the end of a cycle. */
export function observedAfterBatch(cycle: number): string {
  return `the corrections made in place at the end of cycle ${cycle}`;
}
export function alternatingSubject(fileLabel: string): string {
  return `which of the two alternating versions of ${fileLabel} is correct`;
}
export function idleSubject(idle: number): string {
  return `the issues of the last ${idle} cycles that produced no amendment`;
}

/** The halt at the cycle limit, and a cycle whose round failed validation, as the user reads them (issue #14, W1-R1-1). */
export function cycleLimitStopText(heading: string): string {
  return `stopped by the user at the cycle limit of ${heading}`;
}
export function analysisInvalidText(parts: readonly string[]): string {
  return `the decision analysis is invalid: ${parts.join("; ")}`;
}
/** What the validation of a plan found (the fields of PlanInvalid in src/errors.ts, which imports this module). */
export type PlanProblems = Readonly<{ duplicateIds: readonly string[]; emptyIds: number; removedDone: readonly string[]; changedDone: readonly string[] }>;
/** The problems of an invalid plan, one sentence each, naming the offending ids (issue #6, G-R1-1). */
export function planProblemLines(problems: PlanProblems): readonly string[] {
  return [
    ...(problems.duplicateIds.length === 0 ? [] : [`More than one step has the id ${problems.duplicateIds.join(", ")}; ids must be unique across the plan.`]),
    ...(problems.emptyIds === 0 ? [] : [`${problems.emptyIds} step(s) have an empty id; every step needs an id.`]),
    ...(problems.removedDone.length === 0 ? [] : [`The done step(s) ${problems.removedDone.join(", ")} are missing; a done step stays in the plan.`]),
    ...(problems.changedDone.length === 0 ? [] : [`The label or text of the done step(s) ${problems.changedDone.join(", ")} changed; a done step keeps its label and text.`]),
  ];
}
export function planInvalidText(problems: PlanProblems): string {
  return `the plan is invalid: ${planProblemLines(problems).join(" ")}`;
}
// ---- the tracker (issue #120) -----------------------------------------------------------------------------------------

/** What a run says when it has read its item: the item and the mode, before any agent call. */
/**
 * An agent's model as the run names it (the dashboard's model lines): Claude Code's as its init message reports it,
 * Codex's as configured, null being the Codex login's default.
 */
export type NamedModel = Readonly<{ agent: "claude" | "claudeReviewer"; name: string }> | Readonly<{ agent: "codex"; name: string | null }>;

/** The line that names an agent's model, the text the run said before the dashboard showed it in a place of its own. */
// Issue #280: the line names the role the agent holds, the agent's program and its model.
export function modelLine(model: NamedModel): string {
  return `${roleName(model.agent)}: ${AGENT_DISPLAY[model.agent].program}, ${model.name ?? "the default of the Codex login"}`;
}

export function itemStartedLine(mode: "refinement" | "implementation", id: string, title: string): string {
  return `${mode === "refinement" ? "Refinement" : "Implementation"} of item ${id}: ${title}`;
}
/** Why an item gives no task: its title and body are blank. */
export function blankItemText(id: string): string {
  return `item ${id} has neither a title nor a text, so the run has no task`;
}
/** Why an item gives no task: its section Refined using Interloq cannot be read. */
export function sectionMalformedText(id: string, reason: string): string {
  return `the text of item ${id} cannot be read: ${reason}`;
}
/**
 * What a refinement run records and says when the agreed question list was empty (issue #83): no failure. The agents
 * agreed that no question needed the user's answer, so the refinement found nothing to settle (issue #120).
 */
export const NOTHING_TO_SETTLE =
  `This refinement found nothing to settle: ${IMPLEMENTER} and ${REVIEWER} agreed that no question needed your answer. That is not a failure.`;
/** What a refinement run says when it has written its requirements back to the item. */
export function refinementWrittenLine(item: string, requirements: string): string {
  return `The requirements (${requirements}) were written to item ${item} as its section "Refined using Interloq", and the item was set to refined.`;
}
/** Why requirements.md cannot be written back: it is blank, or holds a line of the section's own. */
export function refinementInvalidText(reason: "blank" | "markerLine" | "trailingCarriageReturn", requirements: string): string {
  const why = { blank: "it is empty", markerLine: "it holds a line that marks the beginning or the end of the section", trailingCarriageReturn: "it ends with a carriage return" }[reason];
  return `${requirements} cannot be written to the item, because ${why}`;
}
/** Where the requirements are, for a halt after they were written to the item. */
export function requirementsKeptText(requirements: string): string {
  return `The requirements are in ${requirements}.`;
}
// ---- the two tabs of the page (issue #120) -------------------------------------------------------------------------------

/** Each mode's tab: its name, the action of an item's button, what its list is of and what it says when empty. */
export const TAB_TEXTS = {
  refinement: { tab: "Refinement", action: "Refine", list: "Unrefined issues", empty: "No unrefined issues" },
  implementation: { tab: "Implementation", action: "Implement", list: "Refined issues", empty: "No refined issues" },
} as const;
/** The tabs' accessible name. */
export const TABS_LABEL = "Modes";
/** A tab whose run waits for the user's answer: its name with the title's waiting mark in front (issue #16's mark). */
export const waitingTabName = (name: string): string => `${TITLE_WAITING_MARK} ${name}`;
/** Issue #209: a run tab whose end has not been seen: its end's mark in front of the name, as `waitingTabName` puts ●;
 * issue #44: the mark of the ending the run concluded. */
export const endedTabName = (name: string, ending: Ending): string => `${endingMarkOf(ending)} ${name}`;
export const ITEMS_REFRESH = "Refresh";
/** Issue #142: the label of the request for the explanations of the terms of the question on the screen. */
export const EXPLAIN_TERMS = "Explain the terms";
/** Issue #142: the name of the Refinement tab's control of the choice of terms, and the words of its three values. */
export const TERMS_CHOICE_LABEL = "Explanations of terms";
export const TERMS_CHOICE_TEXTS: Readonly<Record<TermsMode, string>> = { checked: "Written and checked", unchecked: "Written, not checked", onRequest: "On request" };
/** Issue #163 (decision Q1): the line under the choice of terms while On request is selected, naming the button the question page shows. */
export const TERMS_ON_REQUEST_NOTE: string = `Each question will offer an ${EXPLAIN_TERMS} button.`;
export const ITEMS_RETRY = "Try again";
export const ITEMS_LOADING = "Asking the issue tracker for the items …";
/** The way back from a tab's ended run to its list. */
export const BACK_TO_LIST = "Back to the list";
/** An item's headline in a tab: its id and its title. */
export const itemHeadline = (id: string, title: string): string => `#${id} ${title}`;
/** Issue #191: the Refinement tab's second row (M3 secondary tabs): its accessible name. */
export const RUN_TABS_LABEL = "Refinement runs";
/** Issue #144: the Implementation tab's second row: its accessible name. */
export const IMPLEMENTATION_RUN_TABS_LABEL = "Implementation run";
/** The accessible name of a mode's second row. */
export const runTabsLabel = (mode: RunMode): string => {
  switch (mode) {
    case "refinement":
      return RUN_TABS_LABEL;
    case "implementation":
      return IMPLEMENTATION_RUN_TABS_LABEL;
  }
};
/** The items' tab of either second row (issues #191 and #144). */
export const LIST_TAB = "Items";
/** The longest name of a run's tab; the dashboard shows the whole headline. */
export const RUN_TAB_NAME_LENGTH = 32;
/** A run's tab, named by its item, cut to RUN_TAB_NAME_LENGTH with an ellipsis. */
export const runTabName = (item: Readonly<{ id: string; title: string }>): string => {
  const whole = itemHeadline(item.id, item.title);
  return whole.length <= RUN_TAB_NAME_LENGTH ? whole : `${whole.slice(0, RUN_TAB_NAME_LENGTH - 1)}…`;
};
/** Beside a listed item whose refinement is in progress, whose start is disabled. */
export const ITEM_IN_PROGRESS = "being refined";
/** The button that removes an ended run's tab from the second row in this page. */
export const CLOSE_RUN_TAB = "Close this run";

/** Why the run manager refuses to start a run (issue #120): no item id, a run of the mode in progress, an item that moved on. */
export const ITEM_ID_EMPTY = "no item was chosen";
const RUN_OF_MODE: Readonly<Record<"refinement" | "implementation", string>> = {
  refinement: "a refinement run",
  implementation: "an implementation run",
};
export function runInProgressText(mode: "refinement" | "implementation"): string {
  return `${RUN_OF_MODE[mode]} is in progress; stop it or wait for its end`;
}
/** Issue #191: a refinement of an item already being refined is refused; the other refinements go on. */
export function refinementInProgressText(item: string): string {
  return `item ${item} is already being refined; open its run's tab or wait for its end`;
}
export function itemMovedText(id: string, expected: string, state: string): string {
  return `item ${id} is no longer ${expected}: it is ${state}; refresh the list`;
}
/** The tracker's failures as the program says them; a variable's name, never a credential. */
export const TRACKER_FAILURE_TEXTS = {
  noTracker: "no issue tracker is configured: set the key tracker in the shared config.json of Interloq or in plan-review/config.json of the project",
  credentialMissing: (variable: string) => `the issue tracker's credential is missing: the environment variable ${variable} is not set`,
  unreachable: (tracker: string, message: string) => `the ${tracker} issue tracker could not be reached: ${message}`,
  requestRefused: (tracker: string, message: string) => `the ${tracker} issue tracker refused the request: ${message}`,
  rateLimited: (tracker: string, message: string) => `the ${tracker} issue tracker refused the request for its rate limit: ${message}`,
  authRefused: (tracker: string, status: number) => `the ${tracker} issue tracker refused the credential (HTTP status ${status})`,
  notFound: (id: string) => `the issue tracker has no item ${id}`,
  bodyInvalid: (id: string, message: string) => `item ${id} of the issue tracker could not be read: ${message}`,
  ambiguous: (id: string, labels: readonly string[]) => `item ${id} of the issue tracker carries more than one stage label: ${labels.join(", ")}`,
} as const;
/** The tracker steps at the end or the start of a run (TrackerStepFailed), as a halt names them. */
export const TRACKER_STEPS = ["setImplementing", "writeRefinement", "recordRefinement", "setRefined", "setImplemented", "readComments", "commentSendBack", "setUnrefined", "writeText", "setObsolete"] as const;
export type TrackerStep = (typeof TRACKER_STEPS)[number];
/** A tracker step that failed: what was not done, the cause, and that the records stand (behavior 11). */
export function trackerStepFailedText(item: string, step: TrackerStep, cause: string, done: string | null, check: WriteCheck | null): string {
  /** No write was sent, so each lead may say what the item holds. */
  const unsent: Record<TrackerStep, string> = {
    setImplementing: `item ${item} could not be set to implementing, so the run made no agent call`,
    writeRefinement: `the requirements could not be written to item ${item}, and its state was not changed`,
    recordRefinement: `the requirements were written to item ${item}, but the record of whether the developer was asked a question could not be added, so its state was not changed`,
    setRefined: `the requirements were written to item ${item}, but its state was not changed to refined`,
    setImplemented: `the work is done, but item ${item} could not be set to implemented and stays implementing`,
    readComments: `the comments of item ${item} could not be read, so it was neither sent back nor parked, and it stays implementing`,
    commentSendBack: `the comment saying what item ${item}'s requirements left out could not be added, and its label was not changed`,
    setUnrefined: `the comment was added to item ${item}, but it could not be set to unrefined and stays implementing`,
    writeText: `the title and text brought up to date could not be written to item ${item}, so no question was asked`,
    setObsolete: `item ${item} was found already built or replaced, but it could not be set to obsolete and stays unrefined`,
  };
  /** A write was attempted (W1-R1-1): the lead asserts nothing of its outcome, which the check alone states. */
  const attempted: Record<TrackerStep, string> = {
    setImplementing: `setting item ${item} to implementing could not be completed, so the run made no agent call`,
    writeRefinement: `writing the requirements to item ${item} could not be completed, and its state was not changed`,
    recordRefinement: `the requirements were written to item ${item}, but adding the record of whether the developer was asked a question could not be completed, so its state was not changed`,
    setRefined: `the requirements were written to item ${item}, but setting it to refined could not be completed`,
    setImplemented: `the work is done, but setting item ${item} to implemented could not be completed`,
    readComments: `reading the comments of item ${item} could not be completed, so it was neither sent back nor parked`,
    commentSendBack: `adding the comment saying what item ${item}'s requirements left out could not be completed, and its label was not changed`,
    setUnrefined: `the comment was added to item ${item}, but setting it to unrefined could not be completed`,
    writeText: `writing the title and text brought up to date to item ${item} could not be completed, so no question was asked`,
    setObsolete: `item ${item} was found already built or replaced, but setting it to obsolete could not be completed`,
  };
  return `${(check === null ? unsent : attempted)[step]}: ${cause}.${done === null ? "" : ` ${done}`}${check === null ? "" : ` ${writeCheckText(item, check)}`} The records of the run are kept.`;
}
/**
 * Issue #192: the state an item is returned to, the one the Implementation tab lists. A constant, not
 * `listedState("implementation")`, since a value import of `src/runMode.ts` here closes the import cycle prompts, runMode,
 * refinement, pieces; `test/itemReturnTexts.test.ts` checks it against `listedState`.
 */
const RETURNED_STATE: ItemState = "refined";
/**
 * Issue #192 (decision Q5): the line said and written when an implementation run that ended without finishing and made
 * no commit had its item labeled refined again.
 */
export function itemReturnedLine(item: string): string {
  return `The run made no commit, so Interloq labeled item ${item} ${RETURNED_STATE} again; it is listed in the Implementation tab again.`;
}
/** Issue #192: the line said and written when that relabeling failed for good; the item stays implementing. */
export function itemNotReturnedLine(item: string, cause: string, check: WriteCheck | null): string {
  return `The run made no commit, but Interloq could not label item ${item} ${RETURNED_STATE} again: ${cause}.${check === null ? "" : ` ${writeCheckText(item, check)}`} It stays implementing until it is relabeled by hand.`;
}
/** Issue #171 (requirements Q2): what the item held after the last write of a halted tracker step, or that it could not be checked. */
export function writeCheckText(item: string, check: WriteCheck): string {
  if (check.kind === "unchecked") return `Item ${item} could not be checked after the last attempt.`;
  switch (check.held.kind) {
    case "noSection":
      return `After the last attempt, item ${item} held no Refined using Interloq section.`;
    case "otherSection":
      return `After the last attempt, item ${item} held a Refined using Interloq section other than the run's requirements.`;
    case "state":
      return `After the last attempt, item ${item} was in the state ${check.held.state}.`;
    case "noComment":
      return `After the last attempt, item ${item} held no comment of the run's.`;
    case "commentPresent":
      return `After the last attempt, item ${item} still held the comment that was to be deleted.`;
    case "otherText":
      return `After the last attempt, item ${item} held a title or text other than the one written.`;
  }
}

// ---- the tracker retry (issue #171) ---------------------------------------------------------------------------------

/** A request of a run to its tracker in words: reading item 155, writing the requirements to item 155, setting item 155 to refined. */
export function trackerOperationText(op: TrackerOperation): string {
  switch (op.kind) {
    case "read":
      return `reading item ${op.item}`;
    case "writeRefinement":
      return `writing the requirements to item ${op.item}`;
    case "setState":
      return `setting item ${op.item} to ${op.state}`;
    case "comment":
      return `adding a comment to item ${op.item}`;
    case "comments":
      return `reading the comments of item ${op.item}`;
    case "deleteComment":
      return `deleting Interloq's comment ${op.comment} on item ${op.item}`;
    case "writeText":
      return `writing the brought-up-to-date title and text to item ${op.item}`;
    case "fileIssue":
      return "filing the amendment of a rule as an issue of Interloq's repository";
    case "readCited":
      return `reading the cited issue ${op.item}`;
  }
}
/** A repeat of a failed tracker request, as the page and conversation.md show it. */
export function trackerRetryLine(tracker: string, what: string, attempt: number, of: number, delaySeconds: number, fault: string): string {
  return `${tracker}: request failed while ${what}, retry ${attempt} of ${of} in ${delaySeconds} s (${fault})`;
}
/** An instant in UTC to the second, as a tracker's rate-limit wait names it (issue #219). */
function utcSecond(ms: number): string {
  return `${new Date(ms).toISOString().slice(11, 19)} UTC`;
}
/**
 * Issue #219: a tracker request refused for the tracker's rate limit, as the page and conversation.md show it: tried
 * again when the stated reset comes, or after a fixed minute where none was stated. It never says the limit lifted.
 */
export function trackerRateLimitLine(tracker: string, what: string, untilMs: number, stated: boolean): string {
  const refused = `${tracker} refused the request while ${what} for its rate limit`;
  return stated ? `${refused}; trying again at ${utcSecond(untilMs)}, when it says the limit resets.` : `${refused}; it stated no reset, so trying again in ${TRACKER_RATE_LIMIT_FALLBACK_SECONDS} seconds.`;
}
/** Issue #219: a tab's listing waiting out the tracker's rate limit, as the tab shows it beside its countdown. */
export function itemsRateLimitText(tracker: string, stated: boolean): string {
  return stated ? `${tracker}'s rate limit was reached; the list is asked for again when the countdown ends.` : `${tracker}'s rate limit was reached and it stated no reset; the list is asked for again in ${TRACKER_RATE_LIMIT_FALLBACK_SECONDS} seconds.`;
}
/** Issue #219: a tracker's rate-limit wait on the status line. */
export function trackerRateLimitActivity(stated: boolean): string {
  return stated ? "rate limit reached, trying again when it resets" : `rate limit reached, trying again in ${TRACKER_RATE_LIMIT_FALLBACK_SECONDS} s`;
}
/** A tracker request that succeeded after a repeat. */
export function trackerRecoveredLine(tracker: string): string {
  return `${tracker}: request succeeded`;
}
/** A write the tracker answered with a server error, which the item read back showed applied (requirements Q2): nothing is repeated or asked. */
export function trackerWriteLandedLine(tracker: string, what: string): string {
  return `${tracker}: the request failed while ${what}, but the item read back shows it was applied; the run goes on`;
}
/** The question when a tracker request's repeats are used up: the tracker and the request; the attempts and the failure are under the fault's heading. */
export function trackerExhaustedQuestion(tracker: string, what: string): string {
  return `The ${tracker} issue tracker could not be reached for ${what}; the attempts and the last error are shown under "${attachedHeading("fault")}". Do you want Interloq to try the request again, or to stop the run?`;
}
export function trackerOptionDescriptions(): Readonly<{ retry: string; stop: string }> {
  return {
    retry: "Interloq makes the request again, with another full set of repeats and the waits between them starting again from the shortest.",
    stop: "the run ends here with exit code 1, and its records are kept.",
  };
}
export function trackerDecisionLine(answer: "retry" | "stop", tracker: string, what: string): string {
  return `**User decision:** ${answer === "retry" ? "retry again" : "stop the run"} after the ${tracker} issue tracker could not be reached for ${what}.\n\n`;
}

export function decisionFormatUnreadableText(file: string, message: string): string {
  return `the decision-making format ${file} could not be read: ${message}`;
}
export function cycleInvalidText(parts: readonly string[]): string {
  return `the cycle is invalid: ${parts.join("; ")}`;
}

// ---- work review ----------------------------------------------------------------------------------

/** What the work review of phase k ended with: convergence, or leaving for a planning phase in a round. */
export type WorkReviewEnd = "converged" | Readonly<{ revisedInRound: number; made: readonly MadeInPlace[]; pending: readonly PendingCorrection[] }>;

/**
 * The checks an execution phase reported, per step, each command with its counts where it gave them (issue #39) and
 * whether it ran a selection. Issue #245: the seconds are recorded in `execution-<k>/result.json` and shown to no agent
 * of the work review.
 */
const checkDetails = (c: Omit<StepCheckRun, "step" | "seconds">): string =>
  [
    ...(c.counts === null ? [] : [`${c.counts.passed} passed, ${c.counts.failed} failed, ${c.counts.skipped} skipped`]),
    ...(c.selection ? ["a selection"] : []),
  ].join("; ");
const shownCheck = (c: Omit<StepCheckRun, "step" | "seconds">): string => {
  const details = checkDetails(c);
  return details === "" ? codeSpan(c.command) : `${codeSpan(c.command)} (${details})`;
};
export const reportedChecksText = (execution: WorkExecution): string => {
  const groups = checksByStep(execution.outcome.checks);
  return groups.length === 0 ? "none reported" : groups.map((group) => `- ${group.step}: ${group.commands.map(shownCheck).join(", ")}`).join("\n");
};
/**
 * Issue #252: where a defect is found in one stage of a thing's lifecycle, the same lifecycle across every path that
 * shares it, reported together and revised as a whole.
 */
export const LIFECYCLE_CHECK = "Where you find a defect in one stage of a thing's lifecycle (its creation, the acceptance of an answer, its cancellation, its completion), check the same lifecycle across every path that shares it: each caller, the page's state and the records. Report every failing case together, and state in the issue that the revision must fix the whole lifecycle, not the case found alone.";
/**
 * Issue #228: the code review's criterion of the test-first rule, judged in a step's own part with the record Claude Code
 * reported for that step, in the writer's own words of what a code step is and which first failures count.
 */
export const TEST_FIRST_WORK_CRITERION = `Where this step is a code step, raise an issue if its record reports no observed failure for a test that specifies its change (an end-to-end or layout test included), if it reports a failure of a kind that does not count, or if ${"`"}changes.diff${"`"} shows a test that its refactor changed. ${CODE_STEP_SENTENCE} ${COUNTED_FAILURES_SENTENCE} For an issue under this criterion, put the step's id, not a file path, in the location field.`;
/** Issue #228: a step's record where its execution phase reported none. */
export const NO_TEST_FIRST_REPORTED = "none reported";
/** Issue #228: the test-first records one step reported, across its phase's calls, as a Markdown list. */
export const testFirstText = (outcome: ExecOutcome, step: string): string => testFirstLines(outcome.testFirst.filter((r) => r.step === step));
/** Issue #281: test-first entries as a Markdown list, or NO_TEST_FIRST_REPORTED for none. */
export const testFirstLines = (entries: readonly StepTestFirst[]): string =>
  entries.length === 0
    ? NO_TEST_FIRST_REPORTED
    : entries.map((r) => [...r.tests.map((t) => `- ${codeSpan(t.test)} first failed: ${t.observed}`), `- refactor: ${r.refactor}`].join("\n")).join("\n");
/** Issue #281: a step's record, named by the phase that reported it, or that no phase reported one. */
export const stepRecordText = (step: StageStep): string =>
  step.record === null
    ? noRecordText(step.id)
    : `The tests ${phaseOfRecord(step.record)} reported as first failing for step ${step.id}, and its refactor:\n${testFirstLines(step.record.testFirst)}`;
/** Issue #292: that no execution phase of this run or of its earlier run reported a step's record. */
const noRecordText = (id: string): string => `No execution phase reported a test-first record for step ${id}.`;
/** Issue #292: the execution phase that reported a record, named with the earlier run's records directory where that run reported it. */
const phaseOfRecord = (record: StepRecord): string => {
  switch (record.run._tag) {
    case "ThisRun":
      return `execution phase ${record.phase}`;
    case "EarlierRun":
      return `execution phase ${record.phase} of the earlier run recorded in ${runDir(record.run.root)}`;
  }
};
/** Issue #292: the run whose records hold a record: this run's, or the earlier run's. */
const rootOfRecord = (root: RunRoot, record: StepRecord): RunRoot => (record.run._tag === "EarlierRun" ? record.run.root : root);
/** Issue #282: how a stage's part applies the criteria written for one step. */
export const STAGE_STEPS_SENTENCE = "Apply each criterion below that speaks of a step to each of these steps in turn, with that step's id in the location field where the criterion asks for a step's id.";
/** Issue #252: a step's named tests and scenarios checked in one review. */
export const NAMED_TESTS_CHECK = "Check every test and scenario the step's text names, and raise an issue for each named one that was not written, with the step's id in the location field.";
/**
 * Issue #252: the change since the latest earlier code review, given to code review k beside the cumulative diff;
 * nothing where there is none, as in code review 1.
 */
export const sincePreviousText = (root: RunRoot, phase: number, since: SinceReview): string =>
  since === null
    ? ""
    : `${runDir(root)}/${pathOf({ kind: "changesSince", phase })} is the change from the state of the project code review ${since.review} last read to the current project. Check the code those changes touched for defects they introduced, as well as the whole for anything missed.`;
/**
 * Issue #268 (decision Q1, step 2): how a stage part's request gives its steps: `embedded`, each step's text and test-first
 * record copied in; `byReference`, once a new thread refused the embedded request for a full context window, each step
 * named by its id, its text and record read in plan.json and the run's records.
 */
export type StageDetail = "embedded" | "byReference";
/** Issue #268: why a stage part's request names its steps by id, and what the review reads before judging each. */
export const STAGE_STEPS_BY_REFERENCE_SENTENCE =
  "This request names the steps by id because the full request did not fit your context window: before judging a step, read its text in the plan and its test-first record in the file named for it.";
/** A stage's step as the embedded request gives it: its text and its test-first record. */
const stepEmbedded = (step: StageStep): string => `Step ${step.id} (${step.label}). Its text in the plan:\n${step.text}\n${stepRecordText(step)}`;
/** Issue #268: a stage's step as the by-reference request names it. */
const stepByReference = (root: RunRoot, step: StageStep): string =>
  `Step ${step.id} (${step.label}): read its text in ${recordPath(root, { kind: "planFile" })} under that id. ${
    step.record === null
      ? noRecordText(step.id)
      : `Its test-first record is the entry for step ${step.id} in testFirst of ${recordPath(rootOfRecord(root, step.record), { kind: "execution", phase: step.record.phase })}.`
  }`;
/** `part` and `since` (issue #252): the part of the cycle this request reviews, and the earlier code review whose change since is given; `detail` (issue #268) how a stage part gives its steps, ignored for the whole part. */
export function workReviewPrompt(root: RunRoot, phase: number, round: number, withRequirements: boolean, thread: ReviewThread, part: ReviewPart, since: SinceReview, detail: StageDetail = "embedded"): string {
  const prefix = `W${phase}`;
  const log = pathOf({ kind: "log", subject: { work: phase } });
  const changes = pathOf({ kind: "changes", phase });
  const later = () => `${runDir(root)}/${changes} has been rewritten from the current project for this round.
${laterRound(root, changes, log, prefix, round, part)}
${laterCycleCompleteness("work")}`;
  // S22: a later round in a new thread gets the first round's instructions, so it is told here that a correction made in place may be raised again.
  const first = () => `${workReviewFirst(root, { phase, prefix, log, changes }, round, withRequirements, part, since, detail)}${round > 1 && thread === "new" ? `\n${MADE_IN_PLACE_RERAISE}` : ""}`;
  return `${reviewPartLine(part)}\n${byThread(round, thread, log, root, later, first)}`;
}
function workReviewFirst(root: RunRoot, names: Readonly<{ phase: number; prefix: string; log: string; changes: string }>, round: number, withRequirements: boolean, part: ReviewPart, since: SinceReview, detail: StageDetail): string {
  const { phase, prefix, log, changes } = names;
  const requirements = withRequirements
    ? `${runDir(root)}/requirements.md contains the user's confirmed answers and decisions. Raise an issue when the work contradicts it or omits something it requires of a completed step.\n`
    : "";
  const sinceText = sincePreviousText(root, phase, since);
  const shared = `${LIFECYCLE_CHECK}
${sinceText === "" ? "" : `${sinceText}\n`}${workEffectReviewRule("work")}
${correctionScopeReviewRule}
${completenessDemand("work")}
${WORK_ACCEPTED_NOT_REPEATED}
${logRules(root, log, prefix, round, part)}`;
  const opening = `Review the work done in the project since the run began. ${runDir(root)}/${changes} is the diff of the project against its state at the start of the run (new files in full, committed changes included); read it and the project itself. Do not modify any file.
Review the work against the plan in ${runDir(root)}/plan.json. ${planStatuses(root)} Steps with status 'done' are implemented; review their work against the plan. Missing work of a step with another status is not an issue.
${requirements}`;
  if (part._tag !== "Stage") {
    return `${opening}Each stage with a step with status 'done' is reviewed by a request of its own. This request reviews every change that no completed step accounts for, and the defects that span steps.
Raise an issue for work that does not implement a completed step, contradicts the plan or the requirements, or introduces a defect.
Put the file path, with a line number where it helps, in the location field.
${shared}`;
  }
  const steps =
    detail === "byReference"
      ? `${STAGE_STEPS_BY_REFERENCE_SENTENCE}\n${part.steps.map((st) => stepByReference(root, st)).join("\n")}`
      : part.steps.map(stepEmbedded).join("\n");
  return `${opening}This request reviews the completed steps of stage ${part.number} (${part.title}): ${part.steps.map((st) => st.id).join(", ")}.
${steps}
Review every hunk of ${runDir(root)}/${changes} that implements or touches these steps against their texts, ${runDir(root)}/plan.json and the requirements, opening any file you need and following a defect into other code that shares its lifecycle.
Raise an issue for work that does not implement one of these steps, contradicts the plan or the requirements, or introduces a defect.
Put the file path, with a line number where it helps, in the location field, except where a criterion below says to put the step's id.
${STAGE_STEPS_SENTENCE}
${NAMED_TESTS_CHECK}
${TEST_FIRST_WORK_CRITERION}
${shared}`;
}

/** Issue #252: the validation repair turn of a part's review whose new ids an earlier part of the cycle raised. */
export const partCollisionRepairPrompt = (ids: readonly string[], form: string): string =>
  validationRepairPrompt(
    [`another request of this review cycle already raised the new issue ids ${ids.join(", ")}`],
    [`Give each of your new issues an id of the form ${form}1, ${form}2, and so on. Keep the ids of issues from the log that you raise again.`],
  );

/**
 * The records a read-only work response is given in its prompt, since it can read no file (decision Q1 of the stage-A
 * task; issue #122, G-R1-1): changes.diff, requirements.md where the run has one, and user-decisions.md. They come
 * together or not at all.
 */
export type WorkRecords = Readonly<{ changes: string; requirements: string | null; decisions: string }>;

/**
 * What a response to a review is given besides the round (decision Q1 of the stage-A task): the review of the round,
 * the subject's log entries, and the records of a read-only work response (null for the other subjects).
 */
export type RespondContext = Readonly<{ review: Review; log: readonly LogEntry[]; records: WorkRecords | null }>;

/**
 * What a work response is given of its phase's execution (issue #117): the execution ran in a session of its own, so its
 * report and the plan as the execution's end left it (plan.md, with the steps' statuses) travel in the prompt.
 */
export type WorkExecution = Readonly<{ outcome: ExecOutcome; plan: string }>;

/**
 * A work response is read-only (finding 1 of docs/gui-review.md): it may call no tool. Since issue #122 it runs in its
 * work review's own session, which has seen no other phase, so the prompt carries the task, the review, the entries of
 * this work review's phase in the work-review log, changes.diff, requirements.md where the run has one and
 * user-decisions.md verbatim, and (issue #117) the report of the phase's execution and the plan as its end left it.
 */
/**
 * Issue #285 (requirement 3, decision Q1): how a work response is given the change. `Embedded`, the diff copied in, and
 * no tool; `ByPath`, once a new session refused the embedded prompt as too long: the diff named by its path, which
 * Claude Code may read with Read, Grep and Glob and not change.
 */
export type ChangeShown = Readonly<{ _tag: "Embedded" }> | Readonly<{ _tag: "ByPath" }>;
export const CHANGE_EMBEDDED: ChangeShown = { _tag: "Embedded" };
export const CHANGE_BY_PATH: ChangeShown = { _tag: "ByPath" };
/** Why the by-path form does not copy the diff in, and what Claude Code may do with it. */
export const CHANGE_BY_PATH_SENTENCE =
  "The diff is not copied into this response, because the response was too long for Claude Code to accept with it: read it, and any file of the project, with Read, Grep and Glob; change nothing.";

export function workRespondPrompt(root: RunRoot, phase: number, round: number, context: RespondContext, execution: WorkExecution, task: string, change: ChangeShown = CHANGE_EMBEDDED): string {
  const entries = context.log.filter((e) => e.phase === phase);
  const byPath = change._tag === "ByPath";
  const diffPath = `${runDir(root)}/${pathOf({ kind: "changes", phase })}`;
  const records = context.records;
  const requirementsText = records?.requirements ?? null;
  const requirements = requirementsText === null ? "" : `\n\nThe requirements (${runDir(root)}/${pathOf({ kind: "requirements" })}):\n${requirementsText}`;
  return `${runDir(root)}/${pathOf({ kind: "review", subject: { work: phase }, round })} contains a review of the work done in the project (the diff in ${runDir(root)}/${pathOf({ kind: "changes", phase })}).
${byPath ? `${CHANGE_BY_PATH_SENTENCE} The task, the review, the earlier entries of this work review's log, ${requirementsText === null ? "" : "the requirements, "}the user's decisions, the report of execution phase ${phase} and the plan with its steps' statuses are below; the diff is at ${diffPath}.` : `You cannot use any tool in this response: the task, the review, the earlier entries of this work review's log, the diff, ${requirementsText === null ? "" : "the requirements, "}the user's decisions, the report of execution phase ${phase} and the plan with its steps' statuses are below.`} This response runs in a Claude Code session of its own, which has not seen the planning or the execution: it has only what is below. Answer with the final structured output only.
${respondRules(root, "where every correction this review accepts is one you and Codex both state \"records\" or \"trivial\", the corrections are made in place in this review's session after it, with no new plan; otherwise every correction is made in a later execution phase after the plan has been revised; do not modify any file")}
${WORK_EFFECT_RESPONSE_RULE}
${CORRECTION_SCOPE_RESPONSE_RULE}
Where every correction this review accepts is one you and Codex both state "records" or "trivial", they are made in place in this review's session after the review, with no new plan; the next cycle reviews each of them except those the rule above makes without a further review; otherwise every correction, including one that a self-correction calls for, is made in a later execution phase after the plan has been revised. Neither modifies any file now; state in the rationale what the correction requires.
Do not modify any file.

The task:
${task}${requirements}

The user's decisions (${runDir(root)}/${pathOf({ kind: "decisions" })}):
${records === null || records.decisions.trim() === "" ? "(none)" : records.decisions}

The review (${pathOf({ kind: "review", subject: { work: phase }, round })}):
${JSON.stringify(context.review, null, 2)}

The earlier entries of work review ${phase} in ${runDir(root)}/${pathOf({ kind: "log", subject: { work: phase } })}:
${entries.length === 0 ? "(none)" : JSON.stringify(entries, null, 2)}

The diff (${diffPath}):
${byPath ? `(not copied in: read ${diffPath})` : (records?.changes ?? "(not available)")}

The report of execution phase ${phase}:
Status: ${execution.outcome.status}
Summary: ${execution.outcome.summary || "none"}
Remaining work: ${execution.outcome.remainingWork || "not reported"}${execution.outcome.question === "" ? "" : `\nQuestion at the stop: ${execution.outcome.question}`}

The plan as execution phase ${phase} ended (${runDir(root)}/plan.md):
${execution.plan}`;
}

/**
 * The revision of the plan after execution phase `phase`, the first call of the next planning phase, which runs in a
 * Claude Code session of its own (issue #122): so it names the task, requirements.md where the run has one, and
 * user-decisions.md, which the run's one session used to carry.
 */
/**
 * How an execution phase stopped (issue #181, requirements Q6, Q7): with the user's answer to a question Claude Code
 * relayed during the call, recorded in user-decisions.md, or without one, Claude Code's own account of the stop then
 * carried in the revision prompt, since the revision runs in a session that has not seen the execution.
 */
export type ExecStop =
  | Readonly<{ _tag: "Answered" }>
  | Readonly<{ _tag: "Unanswered"; status: "needs_input" | "blocked" | "aborted"; summary: string; question: string; remainingWork: string }>;

/**
 * Why the plan is revised after execution phase k (issue #162): the execution and its work review ended with a stop or
 * a correction due, or the work review found nothing to correct and the whole suite Interloq then ran failed, or (issue
 * #176) the work review found nothing to correct, the suite passed where one is named, and Interloq's commit check found
 * files the run changed and left uncommitted. The run is finished only when the check finds nothing.
 */
export type RevisionCause =
  | Readonly<{ _tag: "ExecutionEnded"; stop: ExecStop | null; workReview: WorkReviewEnd }>
  | Readonly<{ _tag: "SuiteFailed"; suite: number; command: CommandLine; reason: WorkFailure; tail: string; log: string }>
  | Readonly<{ _tag: "Uncommitted"; paths: NonEmptyPaths; suite: ReadonlyArray<CommandLine> }>
  /** Issue #186: Claude Code's verdict at the end of execution phase k was withdrawn after Codex's review of it. */
  | Readonly<{ _tag: "VerdictWithdrawn"; verdict: number }>
  /** Issue #243: the developer answered disagreements Interloq put to him after their review ended. */
  | Readonly<{ _tag: "DisputesAnswered" }>;

/** A suite run's failure in words (issue #162): its exit code, the signal that ended it, the bound, or why it did not start. */
export function suiteFailureText(reason: SuiteFailure): string {
  switch (reason.kind) {
    case "exit":
      return `it exited with code ${reason.code}`;
    case "signal":
      return `it was ended by the signal ${reason.signal}`;
    case "timedOut":
      return `it ran longer than ${reason.ms / 60_000} minutes and was stopped`;
    case "notStarted":
      return `it could not be started (${reason.message})`;
  }
}

/** What the revision prompt says of its cause. */
/** A stop of execution in a revision prompt (issue #181): the user's input where he answered, else Claude Code's account. */
const execStopText = (root: RunRoot, stop: ExecStop): string => {
  switch (stop._tag) {
    case "Answered":
      return `\nExecution stopped. The last entry of ${runDir(root)}/user-decisions.md contains the user's input for this stop.`;
    case "Unanswered": {
      const stated = (text: string): string => (text.trim() === "" ? "none stated" : text);
      return `\nExecution stopped with the status ${stop.status}, and the user was not asked: Interloq revises the plan from Claude Code's own account of the stop, which follows.
Summary: ${stated(stop.summary)}
What it needed: ${stated(stop.question)}
Remaining work: ${stated(stop.remainingWork)}
Settle what it needed from the task, the requirements, the codebase and ${runDir(root)}/user-decisions.md, and state each assumption you settle in the text of the step it concerns.`;
    }
  }
};
/** Issue #181: the line said and written when an execution stop is revised from Claude Code's account, without a question. */
export function execStopRevisionLine(label: string, status: string): string {
  return `${label} stopped with the status ${status}. After the review of the work, ${IMPLEMENTER} revises the plan from its own account of the stop, without a question to you.`;
}
/**
 * Issue #252: a code review collects its findings over its cycles before it leaves, so the revision is given every round
 * of it and asked to correct every issue accepted in them, and to reconsider those not accepted (a review that left at
 * its limit may have accepted none).
 */
const workReviewRevisedText = (root: RunRoot, phase: number, n: number, made: readonly MadeInPlace[], pending: readonly PendingCorrection[]): string => {
  const round = (k: number): string => `${runDir(root)}/${pathOf({ kind: "round", subject: { work: phase }, round: k })}`;
  const rounds = n === 1 ? round(1) : `${round(1)} … ${round(n)}`;
  return `Work review ${phase} ended after cycle ${n}, at the first cycle that raised no new counted issue, at its limit of cycles, or at a user decision: its rounds are ${rounds}, its entries of phase ${phase} are in ${runDir(root)}/${pathOf({ kind: "log", subject: { work: phase } })}, and the user's decisions are the last entries of ${runDir(root)}/user-decisions.md. Correct every issue accepted in those cycles, and reconsider each issue not accepted whose rationale you now find mistaken.${made.length === 0 ? "" : ` The corrections ${madeList(made)} were made in place in this review and not accepted again since, as ${runDir(root)}/${subjectDir({ work: phase })}/in-place-*.json and ${recordPath(root, { kind: "reportAmendment", phase })} record; do not make them again. Every other issue accepted in those cycles, one accepted again after an earlier correction in place included, is corrected in this revision.`}${pending.length === 0 ? "" : ` The accepted corrections ${cycleList(pending, "first accepted in cycle")} are to be made in this revision.`}`;
};
const revisionCauseText = (root: RunRoot, phase: number, cause: RevisionCause): string => {
  switch (cause._tag) {
    case "ExecutionEnded": {
      const stop = cause.stop === null ? "" : execStopText(root, cause.stop);
      const review =
        cause.workReview === "converged"
          ? `\nWork review ${phase} found no issue in the work so far.`
          : `\n${workReviewRevisedText(root, phase, cause.workReview.revisedInRound, cause.workReview.made, cause.workReview.pending)}`;
      return `${stop}${review}`;
    }
    case "SuiteFailed":
      return `\nWork review ${phase} found nothing left to correct. Interloq then ran the whole suite, ${codeSpan(cause.command)}, and it failed: ${suiteFailureText(cause.reason)}. Its whole output is in ${cause.log}; its last ${SUITE_TAIL_LINES} lines are:
${codeFence(cause.tail)}
${cause.tail}${cause.tail.endsWith("\n") ? "" : "\n"}${codeFence(cause.tail)}
Revise the plan with steps that correct this failure; each step still checks its change under the rule below, and Interloq runs the whole suite again after the next review of the work finds nothing left to correct.`;
    case "Uncommitted": {
      const passed =
        cause.suite.length === 0 ? "" : ` Interloq then ran the whole suite, ${passedCommandsText(cause.suite, codeSpan)}, and ${cause.suite.length === 1 ? "it" : "each"} passed.`;
      const suiteAgain = cause.suite.length === 0 ? "" : " and the whole suite passes";
      return `\nWork review ${phase} found nothing left to correct.${passed} Interloq then found these files changed by the run and not committed:
${cause.paths.map((p) => `- ${codeSpan(p)}`).join("\n")}
The run is not finished while they are uncommitted. Revise the plan with steps that commit them as the project's own instructions direct; Interloq checks again after the next review of the work finds nothing left to correct${suiteAgain}.`;
    }
    case "DisputesAnswered":
      return `\nThe developer answered disagreements between Codex and you that Interloq put to him after their review ended; ${runDir(root)}/user-decisions.md holds his answers as its last entries. Revise the plan where they require it; the next review of the plan and of the work covers the change.`;
    case "VerdictWithdrawn":
      return `\nExecution phase ${phase} ended with your verdict that the item's requirements did not hold enough to go on (${runDir(root)}/${pathOf({ kind: "verdict", verdict: cause.verdict })}). Codex's review of it showed that the task, the requirements, the user's decisions or the codebase settle what it named, and the verdict was withdrawn: follow the accepted issues of verdict ${cause.verdict} in ${runDir(root)}/${pathOf({ kind: "log", subject: { verdict: cause.verdict } })} and the last entries of ${runDir(root)}/user-decisions.md. The work that phase did is in the project, and the next review of the work covers it.`;
  }
};

export function revisePlanAfterExecutionPrompt(root: RunRoot, task: string, withRequirements: boolean, phase: number, cause: RevisionCause, checks: StepChecks): string {
  return planRevisionPrompt(
    root,
    task,
    withRequirements,
    `Execution phase ${phase} has ended.${revisionCauseText(root, phase, cause)}
This request runs in a Claude Code session of its own, which has not seen the earlier phases: read the files named here.`,
    `Revise the plan in ${runDir(root)}/plan.json: keep the steps with status 'done', add steps that correct the accepted issues and follow the decisions, and change, add, or remove the other steps as the current state of the codebase requires.`,
    checks,
  );
}

/**
 * The rules every revision of the whole plan in a session of its own carries, around its opening and its instruction
 * (issue #180): revisePlanAfterExecutionPrompt and earlierPlanPrompt share them, so the two cannot diverge.
 */
const planRevisionPrompt = (root: RunRoot, task: string, withRequirements: boolean, opening: string, revise: string, checks: StepChecks, firstReply = false): string => {
  const requirements = withRequirements ? `${requirementsSentence(root)}\n` : "";
  // Issue #186: the run's first planning call returns a plan or the verdict, and has no questions_for_user.
  const questions = firstReply
    ? `${PLAN_BUILD_RULE}
${NOT_REFINED_RULE}`
    : `${PLAN_QUESTIONS_RULE}
Put in questions_for_user only the questions the rule on whether to ask, below, allows; otherwise return an empty array.
${QUESTION_OPTIONS_RULE}`;
  return `${opening}
${requirements}${userDecisionsSentence(root)}
${revise}
${planStatuses(root)} An unfinished step counts as remaining.${firstReply ? `\n${FIRST_PLAN_REPLY_SHAPE}` : ""}
${planFormat(root)}
${planStepCheckRule(checks)}
${planStepSelfContainedRule(root)}
${PLAN_COMMIT_STEP_RULE}
${PLAN_CODE_STEP_RULES}
${planIdRule(root)}
If no change to the plan is required, return it as it is. Do not modify any file. Do not implement anything.
${questions}
Task: ${task}`;
};

/**
 * A prompt to the user in the web page's words: the same question without the key conventions of its hint, which
 * the page's buttons replace (plan step 4.7). `kind` is the prompt's kind in src/userPrompts.ts.
 */
export function pagePromptText(kind: string, offeredText: string): string {
  const text = offersOf(offeredText).text;
  switch (kind) {
    case "decision":
      return "Choose an option, answer in your own words, or continue without deciding.";
    case "limit":
      return "Proceed without convergence, add cycles, or stop the run.";
    case "limitNoProceed":
      return "Add cycles, or stop the run.";
    case "optionOrText":
      return "Choose one of the options, or type your own answer.";
    case "permission":
      return "Allow this action?";
    case "clarificationMessage":
      return "Your reply";
    default:
      return text.replace(/\s*>\s*$/, "").trim();
  }
}

/**
 * The name the page gives the conversation in which the user answers the agreed questions, in the progress rail and
 * above the conversation alike (issue #113). The developer renamed it from "User Decisions" on 11 Oct 2026; the rail's
 * step and the heading stay one name, which is issue #113's decision.
 */
export const USER_DECISIONS = "You Decide";
/**
 * The name of a conversation with the user as the page shows it (issue #21, Q5 follow-up; issue #113: the rail's step and
 * this heading name one activity). "More" is used only where an intervening phase separates those questions from the
 * first ones: the follow-up clarification follows the requirements review that accepted a gap. A question asked inside a
 * conversation (a question origin of kind followUp) has no such phase between, and keeps its own words.
 */
export function clarificationHeading(stage: ClarificationStage): string {
  switch (stage) {
    case "first":
      return USER_DECISIONS;
    case "followUp":
      return "More for you to decide";
  }
}
/**
 * The labels of the controls that are not options of a question (issue #25, S23), each saying what it does: finishing
 * the clarification starts planning; ending the run ends it (the records are kept); what each sends is unchanged.
 */
export const END_CLARIFICATION = "Finish clarification and start planning";
export const END_RUN_LABEL = "End the run";
export const CONTINUE_WITHOUT_DECIDING = "Continue without deciding";
/** The clarification's opening help in the page (finding 8 of docs/gui-review.md). */
export function clarificationHelp(heading: string): string {
  return `${heading}. /done ends the clarification, /quit ends the run; Shift+Enter starts a new line.`;
}

// ---- the page's help and notices (W2-R1-4) --------------------------------------------------------------------------
// Texts that the web page shows the user besides the prompts: the answer field's hint, the notices, the compact
// layout's progress line and badge. Field and button labels stay in the components.

/** Issue #280: a role's phrase at the start of a sentence, "The implementer", "The reviewer". */
export const roleAtStart = (role: "implementer" | "reviewer"): string => (role === "implementer" ? IMPLEMENTER_AT_START : REVIEWER_AT_START);
/** The opening line of the page's message about a plan written in a planning phase, naming the implementer as the one who wrote the plan, under the phase's label (issues #6 and #280). */
export function planWrittenHeading(label: string): string {
  return `${roleAtStart("implementer")} wrote the plan (${label}).`;
}
/**
 * Issue #27 (requirements Q1, G-R1-1): the body of Claude Code's latest message after a plan is written or revised. It
 * says what happened in which stage and points to the dashboard's heading of the plan, named by `label`
 * (`documentLabel` of the plan subject), and never holds any part of the planning call's reply.
 */
export function planWrittenBody(revised: boolean, stage: string, label: string): string {
  return `${roleAtStart("implementer")} ${revised ? "revised" : "wrote"} the plan in ${stage}; open the ${label} heading below to read it.`;
}
/** The heading of the summary the implementer proposes at the end of a clarification, in the page and conversation.md. */
export const SUMMARY_PROPOSED_HEADING = `Summary proposed by ${IMPLEMENTER}:`;

/**
 * The name of a phase as both interfaces show it (issue #14): the first phase gathers the requirements, and an
 * execution phase implements the plan. The records keep their own names (question-review/, execution-<k>/). Issue #6:
 * `count` is how many phases of the kind the run holds, begun or foreseen; with one, the phase carries no number.
 */
export function phaseLabel(kind: "update" | "questions" | "planning" | "execution" | "work" | "suite", n: number, count: number): string {
  const numbered = (name: string) => (count === 1 ? name : `${name} ${n}`);
  switch (kind) {
    case "update":
      return UPDATE_PHASE;
    case "questions":
      return "Gather Requirements";
    case "planning":
      return numbered("Planning");
    case "execution":
      return numbered("Implementation");
    case "work":
      return numbered("Code review");
    case "suite":
      return numbered(FULL_SUITE_PHASE);
  }
}
/**
 * Issue #39: one command that ran, in words: a counted command with its passed, failed and skipped tests and whether it
 * ran a selection; an uncounted one (a build, a type check) with whether it succeeded, and no number. The one source of a
 * report's words, which the suite's lines, the rail and npm test's summary share.
 */
export function commandReportText(report: CommandReport): string {
  switch (report._tag) {
    case "Counted":
      return `${report.name}: ${partCountsText(report.counts, report.scope)}`;
    case "Uncounted":
      return `${report.name} ${report.outcome === "passed" ? "succeeded" : "failed"}`;
  }
}
/** Issue #39: the reports joined in the order given, as one sentence. */
export function commandReportsText(reports: readonly CommandReport[]): string {
  return `${reports.map(commandReportText).join("; ")}.`;
}
/** Issue #261: the accessible name of a suite part's mark, by the state it is shown in. */
export const SUITE_PART_STATE_LABEL = {
  expected: "Expected",
  notStarted: "Not started",
  running: "Running",
  passed: "Passed",
  failed: "Failed",
  unfinished: "Unfinished",
  notRun: "Not run",
} as const;
/** Issue #261: the visible note of a part expected from the previous run, or never run. */
export const SUITE_PART_NOTE = { expected: "expected", notRun: "not run" } as const;
/** Issue #261: a counted command's passed, failed and skipped tests, and whether it ran a selection. */
export function partCountsText(counts: TestCounts, scope: CommandScope): string {
  return `${counts.passed} passed, ${counts.failed} failed, ${counts.skipped} skipped${scope === "selection" ? " (a selection)" : ""}`;
}
/** Issue #261: a suite part's state in words. */
export function suitePartStateText(part: SuitePart): string {
  switch (part.state._tag) {
    case "NotStarted":
      return "not started";
    case "Running":
      return "running";
    case "Ended":
      return part.state.report.outcome === "passed" ? "passed" : "failed";
    case "Unfinished":
      return "unfinished";
    case "NotRun":
      return "not run";
  }
}
/** Issue #261: a Full test suite's parts as one sentence, each "expected" in a forecast; "no parts" for none. */
export function suitePartsText(parts: readonly SuitePart[], forecast: boolean): string {
  return parts.length === 0 ? "no parts." : `${parts.map((p) => `${p.name} ${forecast ? "expected" : suitePartStateText(p)}`).join("; ")}.`;
}
/**
 * Issue #261: a suite run's parts as conversation.md records them, each with its start and end in UTC and its result:
 * passed, failed, unfinished (started, stopped at the suite run's end), not run. Written only, never said.
 */
export function suitePartsLine(label: string, parts: readonly SuitePart[]): string {
  const clock = (at: string): string => `${new Date(at).toISOString().slice(11, 19)} UTC`;
  const partText = (part: SuitePart): string => {
    const s = part.state;
    switch (s._tag) {
      case "NotStarted":
        return `${part.name} not started`;
      case "Running":
        return `${part.name} running since ${clock(s.startedAt)}`;
      case "Ended":
        return `${part.name} ${suitePartStateText(part)}, ${s.startedAt === null ? "" : `started ${clock(s.startedAt)}, `}ended ${clock(s.endedAt)}`;
      case "Unfinished":
        return `${part.name} unfinished, started ${clock(s.startedAt)}, stopped at the suite run's end ${clock(s.endedAt)}`;
      case "NotRun":
        return `${part.name} not run`;
    }
  };
  return `${label}, its parts: ${parts.map(partText).join("; ")}.`;
}
/** Issue #261: a suite run's counts file ended in a cut-off line, which Interloq dropped when it closed the parts. */
export function suiteCountsLineDroppedLine(label: string): string {
  return `${label}: the counts file's cut-off last line was dropped.`;
}
/** Issue #39: each passed count that fell since an earlier suite run, stated as a change and judged no further. */
export function fallenCountsText(falls: readonly Fall[], earlierLabel: string): string {
  return falls.map((f) => `The passed count of ${f.name} fell from ${f.before} in ${earlierLabel} to ${f.after}.`).join(" ");
}
/** Issue #162: the lines of a suite run, said on the page and written to conversation.md. */
export function suiteBeganLine(label: string, command: string): string {
  return `\n${label}: Interloq runs the whole suite, ${command}, because the review of the work found nothing left to correct.`;
}
/** Issue #39: the commands a suite run's command reported, with their counts, after a line's first sentence; nothing for none. */
const withReports = (first: string, reports: readonly CommandReport[]): string => (reports.length === 0 ? first : `${first} ${commandReportsText(reports)}`);
export function suitePassedLine(label: string, command: string, reports: readonly CommandReport[]): string {
  // Issue #176: the commit check follows a passed suite, so the pass alone no longer finishes the run.
  return withReports(`${label} passed: ${command}.`, reports);
}
export function suiteFailedLine(label: string, command: string, reason: WorkFailure, log: string, reports: readonly CommandReport[]): string {
  return `${withReports(`${label} failed: ${command}; ${suiteFailureText(reason)}.`, reports)} Its output is in ${log}. ${IMPLEMENTER_AT_START} revises the plan to correct it, and the suite runs again after the next review of the work finds nothing left to correct.`;
}
/**
 * Issue #181 (requirements Q1): a suite run stopped outside the work, by its limit or unable to start, said on the page
 * and written to conversation.md: not a fault of the work, so the plan is not revised from it.
 */
export function suiteStoppedLine(label: string, command: string, reason: OutsideStop, log: string): string {
  return `${label} was stopped: ${command}; ${suiteFailureText(reason)}. Its output is in ${log}. This is not a fault of the work, so the plan is not revised from it.`;
}
/** Issue #181: the one automatic repeat of a suite run stopped outside the work. */
export function suiteRepeatLine(label: string, command: string): string {
  return `Interloq runs the whole suite, ${command}, again once, without revising the plan, because ${label} was stopped before it could finish.`;
}
/** Issue #181: the question when the final suite was stopped outside the work after the one automatic repeat. */
export function suiteStoppedQuestion(label: string, command: string): string {
  return `${label}, the whole suite ${command} that Interloq runs before the run can finish, was stopped again before it finished; the reason and its output are shown under "${attachedHeading("suiteStop")}". The suite is running again meanwhile. Do you want Interloq to run the suite again after this run, or to stop the run?`;
}
export const SUITE_RUN_AGAIN = "Run the suite again";
export const SUITE_STOP = "Stop the run";
export function suiteStoppedOptionDescriptions(): Readonly<{ retry: string; stop: string }> {
  return {
    retry: "Interloq runs the whole suite once more, without revising the plan; if that run is stopped again before it finishes, you are asked this question again.",
    stop: "the run ends here with exit code 1, its records are kept, and its item stays in the implementing state.",
  };
}
/** Whether the stop that used the automatic repeat is one of the stops of the question's own loop (issue #181, W1-R1-1). */
const repeatedAmong = (stops: readonly SuiteStop[], repeated: SuiteStop): boolean => stops.some((s) => s.suite === repeated.suite);
/**
 * The facts of the suite's question a context call is given (issue #181, W1-R1-1): every stop of the question's loop
 * with its reason and its log, how many in a row, and the stop after which the one automatic repeat was used.
 */
export function suiteStoppedFacts(command: string, stops: readonly [...SuiteStop[], SuiteStop], repeated: SuiteStop): string {
  const each = stops.map((s) => `Suite run ${s.suite} was stopped before it finished: ${suiteFailureText(s.reason)}; its output is in ${s.log}.`).join(" ");
  const where = repeatedAmong(stops, repeated) ? "" : ` (earlier in the run: ${suiteFailureText(repeated.reason)}; its output is in ${repeated.log})`;
  return `At the end of an implementation run, after the review of the work found nothing left to correct, Interloq ran the project's whole suite, ${command}, itself. ${each} That is ${stops.length} ${stops.length === 1 ? "stop" : "stops"} in a row. A stop by the time limit or a shell that could not start is not a fault of the work, so the plan is not revised from it; Interloq repeats the suite once in the whole run without asking, and used that repeat after suite run ${repeated.suite}${where}.`;
}
/**
 * The attached material of the suite's question (issue #181, W1-R1-1, P2-R1-1): one item per stop with its reason and
 * its log; the stop that used the automatic repeat first where it is not among them, so every stop the question rests on
 * is listed with its log.
 */
export function suiteStoppedDetails(stops: readonly [...SuiteStop[], SuiteStop], repeated: SuiteStop): readonly Block[] {
  const item = (s: SuiteStop) => ({
    level: 0,
    pieces: [plainPiece(`Suite run ${s.suite} was stopped because ${suiteFailureText(s.reason)}${s.suite === repeated.suite ? ", and Interloq then used its one automatic repeat of the suite in this run" : ""}. Its whole output is in `), codePiece(s.log), plainPiece(".")],
  });
  const listed = repeatedAmong(stops, repeated) ? stops : [repeated, ...stops];
  return [{ kind: "list", items: listed.map(item) }];
}
/**
 * What led to the suite's question (issue #181, W1-R1-1): one paragraph per earlier event, the automatic repeat and each
 * later stop after which the developer chose Run the suite again; the last stop, the question's subject, is not in it.
 */
export function suiteStoppedHistory(stops: readonly [...SuiteStop[], SuiteStop], repeated: SuiteStop): readonly Block[] {
  const paragraph = (text: string): Block => ({ kind: "paragraph", pieces: [plainPiece(text)] });
  const earlier = repeatedAmong(stops, repeated) ? [] : [paragraph(`Earlier in the run, suite run ${repeated.suite} was stopped because ${suiteFailureText(repeated.reason)}, and Interloq ran the suite again without asking: its one automatic repeat in the run, which is now used.`)];
  const before = stops.slice(0, -1).map((s) =>
    paragraph(
      s.suite === repeated.suite
        ? `Suite run ${s.suite} was stopped because ${suiteFailureText(s.reason)}, and Interloq ran the suite again once without asking: its one automatic repeat in the run.`
        : `Suite run ${s.suite} was stopped because ${suiteFailureText(s.reason)}, and you chose ${SUITE_RUN_AGAIN}.`,
    ),
  );
  return [...earlier, ...before];
}
/** Issue #181: the halt when the developer stops the run at the suite's question. */
export function suiteStoppedText(command: string, suite: number, stops: number, reason: string): string {
  return `the run was stopped at the user's answer after suite run ${suite} of ${command} was stopped before it finished (${reason}), ${stops} times in a row. The records are preserved.`;
}
/** Issue #176: the line of a commit check that found files the run left uncommitted, said on the page and written to conversation.md. */
export function uncommittedLine(label: string, paths: NonEmptyPaths, suite: ReadonlyArray<string>): string {
  const after = suite.length === 0 ? `${label} found nothing left to correct` : `${label} found nothing left to correct and the whole suite, ${passedCommandsText(suite, (c) => c)}, passed`;
  const again = suite.length === 0 ? "" : " and the suite passes";
  return `${after}, but the run left ${paths.length === 1 ? "this file" : "these files"} uncommitted: ${paths.join(", ")}. ${IMPLEMENTER_AT_START} revises the plan to commit ${paths.length === 1 ? "it" : "them"}, and Interloq checks again after the next review of the work finds nothing left to correct${again}.`;
}
/** Issue #162: a Full test suite's result as the progress rail shows it. */
export function suiteResultText(outcome: SuiteOutcome): string {
  return outcome === "passed" ? "Passed" : "Failed";
}
/** Issue #162: the name of the phase in which Interloq runs the whole suite after the review of the work finds nothing left to correct. */
export const FULL_SUITE_PHASE = "Full test suite";
/** The purpose of an agent call as the activity line names it: the events keep the program's words (issues #14, #21). */
export function purposeLabel(purpose: string): string {
  return purpose === "clarification" ? "clarification" : purpose === "execution" ? "implementation" : purpose === "context" ? "explaining a question" : purpose;
}
/** A cycle of a review loop in the user's words (issue #14): the records and the events say "round". */
export function cycleHeading(heading: string, n: number): string {
  return `${heading}, cycle ${n}`;
}

/** The label that opens a phase's band in a chat panel (issue #15): the phase's name and the time it began. It opens
 * with "Begin" so that it reads as the moment the phase began, not as a heading of what follows (issue #23). */
export function phaseBandLabel(name: string, clock: string): string {
  return `Begin ${name} · ${clock}`;
}

/** The hint under the answer field. */
export function answerHint(free: "line" | "message"): string {
  return free === "line" ? "Enter sends." : "Enter sends; Shift+Enter starts a new line.";
}
/** The accessible name of the agent's options, the cards above the fixed choices (issue #12). */
export const PROPOSED_ANSWERS_LABEL = "Proposed answers";
/** Another tab answered the prompt this tab had an unsent draft for (finding 5). */
/** Issue #185: the label of a question's countdown, with the time remaining, by what its expiry does. */
export const answerCountdownLabel = (remaining: string): string =>
  `This question waits ${remaining} for an answer; then the run stops waiting, moves its work to the item's branch, sets the item's label to \`refined\`, and the chain starts the next item.`;
/** Issue #185: the button that stops the countdown for good. */
export const WORKING_ON_IT = "I'm working on this question";
/** Issue #185: the notice in place of a question whose wait ran out. */
export const questionExpiredText = (seconds: number): string => `This question expired after ${durationText(seconds * 1000)} with no answer, and its run has ended.`;
/** Issue #185: the mark of an item whose run in the current chain stopped waiting for an answer. */
export const ABANDONED_IN_CHAIN = "Its run in this chain stopped waiting for an answer";
/** Issue #185: a draft whose question expired before it was sent, by what the expiry did; its text quoted. */
export function draftExpiredNotice(text: string): string {
  return `The question expired before your answer was sent; its run has ended. Your text is kept here: «${text}»`;
}
export function draftWithdrawnNotice(text: string): string {
  return `This question was answered in another tab; your unsent text was discarded: «${text}»`;
}
/** The server is ending (finding 15). */
export const SERVER_CLOSED_NOTICE = "The server has ended. The page reconnects when it is started again.";
/** Issue #13: the page's notice of a tab the server closed for falling too far behind the run (the server's `behind` frame). */
export const FELL_BEHIND_NOTICE = "This tab fell too far behind the run; it is reconnecting to receive it again.";
/** Issue #13: the accessible name of the list of messages for the developer, each kept until he dismisses it. */
export const NOTICES_LABEL = "Messages";
/** Issue #13: the label of each message's dismiss button. */
export const DISMISS_NOTICE = "Dismiss";
/** The heading of the answers the page could not send (G-R1-1, P1-R1-2 of the defects' plan). */
export const UNSENT_HEADING = "Not sent";
const NOT_SENT_SUBJECT: Record<"answer" | "stop" | "start" | "items" | "ui" | "chain" | "hold" | "preparation" | "endWait" | "endItemsWait" | "queue", string> = {
  answer: "Your answer was not sent",
  // Issue #185.
  hold: "That you are working on the question was not sent, so its countdown may still run",
  ui: "Opening or closing an entry of the analysis was not sent",
  stop: "Stop was not sent",
  start: "The start of the run was not sent",
  items: "The request for the tab's items was not sent",
  chain: "The change of the setting that starts the next refined item was not sent",
  // Issue #131.
  preparation: "Turning the preparation of marked items' questions on or off was not sent",
  // Issue #215.
  endWait: "The request to end the wait was not sent",
  // Issue #219.
  endItemsWait: "The request to end the list's wait for the tracker's rate limit was not sent",
  // Issue #196.
  queue: "The change of the chain's queue was not sent",
};
const NOT_SENT_REASON: Record<"ended" | "restarted" | "disconnected", string> = {
  ended: "the run has ended",
  restarted: "the server has been restarted since",
  disconnected: "the page is no longer connected to the server",
};
/**
 * An action that was not sent: queued while disconnected and overtaken by the reconnection, or refused because the page
 * has stopped reconnecting. A disconnected answer says where its text is: in the answer field, or quoted and kept.
 */
export function notSentNotice(kind: "answer" | "stop" | "start" | "items" | "ui" | "chain" | "hold" | "preparation" | "endWait" | "endItemsWait" | "queue", reason: "ended" | "restarted" | "disconnected", quoted?: string): string {
  const base = `${NOT_SENT_SUBJECT[kind]}: ${NOT_SENT_REASON[reason]}.`;
  if (kind !== "answer" || reason !== "disconnected") return base;
  return quoted === undefined ? `${base} Its text is still in the answer field.` : `${base} Its text is kept under “${UNSENT_HEADING}”: «${quoted}»`;
}
/** How much of a decode reason the notice shows; the console has it in full. */
const REASON_LENGTH = 200;
/** A frame of the server the page could not read (defect B of docs/page-question-phase-defects.md, decision Q2). */
export function protocolErrorNotice(reason: string): string {
  const shown = reason.length > REASON_LENGTH ? `${reason.slice(0, REASON_LENGTH)}…` : reason;
  return `The page could not read a message from the server; reconnecting. Reason: ${shown}`;
}
/** The page has stopped reconnecting after three frames in a row it could not read (decision Q5). */
export const CONNECTION_FAILED_NOTICE =
  "The page has stopped reconnecting: it could not read the server's messages three times in a row. Nothing you do here is sent any more, and your typed text is kept. Reload the page once the server has been fixed.";
// Issue #16: the alerts that a run waits for the user, or that a run he watched has ended.
/** The title marker of a pending prompt, put in front of the tab's title. */
export const TITLE_WAITING_MARK = "●";
/** Issue #139: the mark of a run whose work is under way and needs nothing from the user: the static glyph of the
 * running indicator, shown in the browser title and under reduced motion. It asserts that work is under way, and not
 * how much is left or how long it will take. */
export const RUNNING_MARK = "◌";
/** Issue #139: the mark of a run that waits out a usage limit and will go on by itself. */
export const LIMIT_PAUSED_MARK = "‖";
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
/** Issue #139: when a usage-limit pause ends, as a tab shows it: `until HH:MM UTC` where the reset was stated, `next try
 * HH:MM UTC` otherwise, with the day (`4 Nov`) before the time where the end falls on another UTC day than the start. */
export const limitPauseText = (fromMs: number, untilMs: number, known: boolean): string => {
  const until = new Date(untilMs);
  const sameDay = new Date(fromMs).toISOString().slice(0, 10) === until.toISOString().slice(0, 10);
  const day = sameDay ? "" : `${until.getUTCDate()} ${MONTH_NAMES[until.getUTCMonth()]} `;
  return `${known ? "until" : "next try"} ${day}${until.toISOString().slice(11, 16)} UTC`;
};
/** Issue #139: the words of a run's state, for the accessible names of the marks. */
export const RUN_WORKING_TEXT = "a run is working";
export const runLimitPausedText = (pause: string): string => `a run is paused for a usage limit, ${pause}`;
export const RUN_WAITING_TEXT = "a run waits for your answer";
/** Issue #44: the words of a run's ending, for the accessible names of its marks. */
export const runEndedText = (ending: Ending): string => `a run ${endingWord(ending)}`;
/** Issue #209: the mark of a run that finished its work (exit 0) and whose end has not been seen since. */
export const TITLE_ENDED_MARK = "✓";
/** Issue #209: the mark of a run that ended without doing its work (halted 1, abandoned 2, stopped 130, any code but 0)
 * and whose end has not been seen since. It asserts that, and nothing more. */
export const TITLE_UNFINISHED_MARK = "✕";
/** Issue #44 (decision Q1): each ending's own mark, a text glyph like the rail's, shared by the ended line, a run's tab,
 * the browser title and the icon. */
export const ENDING_MARKS: Readonly<Record<Ending["_tag"], string>> = {
  Completed: TITLE_ENDED_MARK,
  SentBack: "↩",
  Halted: TITLE_UNFINISHED_MARK,
  Interrupted: "■",
  Abandoned: "⧗",
  Unestablished: "–",
};
export const endingMarkOf = (ending: Ending): string => ENDING_MARKS[ending._tag];
/** Issue #44: the word of an ending, for the accessible names of the marks. */
export const endingWord = (ending: Ending): string => {
  switch (ending._tag) {
    case "Completed":
      return "completed";
    case "SentBack":
      return "sent back";
    case "Halted":
      return "halted";
    case "Interrupted":
      return "interrupted";
    case "Abandoned":
      return "abandoned";
    case "Unestablished":
      return "ended";
  }
};
const quotedList = (commands: readonly string[]): string => {
  const quoted = commands.map((c) => `"${c}"`);
  return quoted.length <= 1 ? quoted.join("") : `${quoted.slice(0, -1).join(", ")} and ${quoted[quoted.length - 1]}`;
};
const completedLine = (work: CompletedWork): string => {
  switch (work._tag) {
    case "Refined":
      return "Completed: the requirements were written back to the item, which is now refined.";
    case "Obsolete":
      return work.labeled
        ? "Completed: Bring Up to Date found the issue already built or replaced, and the item was labeled obsolete."
        : "Completed: Bring Up to Date found the issue already built or replaced; the item stays unrefined, since no obsolete label is configured.";
    case "Implemented":
      return work.finalCommands.length === 0
        ? "Completed: the execution finished, the code review found nothing left to correct, every change is committed, and the item is now implemented. No suite command is configured, so Interloq ran no test suite."
        : `Completed: the execution finished, the code review found nothing left to correct, ${quotedList(work.finalCommands)} passed, every change is committed, and the item is now implemented.`;
  }
};
/**
 * Issue #44: the line the run's screen shows first, stating what was observed and no more: a completion names the
 * commands that passed and claims no suite where none is configured; a halt states its reason and nothing about whether
 * the work is unfinished. Plain text.
 */
export const endingLine = (ending: Ending): string => {
  switch (ending._tag) {
    case "Completed":
      return completedLine(ending.work);
    case "SentBack":
      return "Sent back: the run found the item not refined and returned it to unrefined, with a comment saying what is missing.";
    case "Halted":
      return `Halted: the run could not complete. ${ending.reason}`;
    case "Interrupted":
      return "Interrupted: you stopped the run.";
    case "Abandoned":
      return `Abandoned: no answer came within the wait. ${ending.reason}`;
    case "Unestablished":
      return "Ended: this run was recorded before Interloq kept a run's ending, so how it ended is not known.";
  }
};
/** Issue #44: what became of the run's work, as its parking's note records it; nothing where it parked nothing. */
const parkDetail = (park: ParkNote | null): readonly string[] => {
  if (park === null) return [];
  switch (park._tag) {
    case "Parked":
      return [`The work was moved to branch ${park.branch} (commit ${park.commit.slice(0, 12)}).`];
    case "NothingParked":
      return ["There was no work to keep, so no branch was made."];
    case "ParkFailed":
      return [`The work could not be moved to a branch (${park.message}) and stays on the working branch.`];
    case "Pending":
      return ["Moving the work to a branch did not finish."];
  }
};
/** Issue #44: the item's return to refined (issue #192), never asserting a state the read-back did not find. */
const itemReturnDetail = (item: ItemReturn | null): readonly string[] => {
  if (item === null) return [];
  if (item._tag === "Returned") return ["The item was labeled refined again, so it is listed in the Implementation tab."];
  switch (item.check._tag) {
    case "NotSent":
      return [`The item could not be labeled refined again (${item.cause}); Interloq did not change its label.`];
    case "Unchecked":
      return [`The item could not be confirmed as labeled refined again (${item.cause}), and whether its label changed could not be checked.`];
    case "Held":
      return [`The item could not be labeled refined again (${item.cause}); after the last attempt it carried the label ${item.check.state}.`];
  }
};
const withCause = (cause: string): string => (cause.trim() === "" ? "" : ` (${cause})`);
/** Issue #44: an abandoned item's label (issue #185), read from the variants of `AbandonLabel`. */
const abandonLabelDetail = (label: AbandonLabel): string => {
  switch (label._tag) {
    case "SetRefined":
      return "The item's label was set to refined and confirmed.";
    case "StillHeld":
      return `The item's label could not be set to refined${withCause(label.cause)}; it still carries ${label.state}.`;
    case "Unconfirmed":
      return `The item's label could not be read back after it was set${withCause(label.cause)}, so whether it is refined is not confirmed.`;
    case "KeptImplementing":
      return "The item keeps the label implementing, since its work was not moved.";
    case "Unchanged":
      return "The item's label was not changed.";
    case "SendBackUnfinished":
      return `The send-back's ${label.step} step was not done, and no label was set after it.`;
  }
};
/** Issue #44: the disposition of the work and the item, shown apart from the ending's line, each stated as confirmed. */
export const endingDetails = (ending: Ending): readonly string[] => {
  switch (ending._tag) {
    case "Completed":
    case "Unestablished":
      return [];
    case "SentBack":
      return [`What is missing: ${ending.missing}`, ...parkDetail(ending.park)];
    case "Halted":
      return [
        ...parkDetail(ending.park),
        ...itemReturnDetail(ending.item),
        ending.records === null ? "No records directory was created." : `The records are in ${ending.records}.`,
      ];
    case "Interrupted":
      return [...parkDetail(ending.park), ...itemReturnDetail(ending.item)];
    case "Abandoned":
      return [...parkDetail(ending.park), abandonLabelDetail(ending.label)];
  }
};
/** Issue #44: the body of the desktop notification of a run's end: its ending's line. */
export const endNotificationBody = (ending: Ending): string => endingLine(ending);
/** How a run ended, by its exit code: since issue #44 the word of the conversation.md records alone (`endingRecord`,
 * `haltRecord`, behavior 11 and issue #193); the page shows the ending's own words. */
/** Issue #185: the exit code of a run that got no answer within the wait, neither a stop (130) nor a halt (1). */
export const ABANDONED_EXIT_CODE = 2;
export const endedOutcome = (code: number): "finished" | "interrupted" | "halted" | "abandoned" =>
  code === 0 ? "finished" : code === 130 ? "interrupted" : code === ABANDONED_EXIT_CODE ? "abandoned" : "halted";
/** The desktop notification of a pending prompt, named by the project's own name. */
export const pauseNotificationTitle = (name: string): string => `${name}: Interloq is waiting for you`;
export const PAUSE_NOTIFICATION_BODY = "The run is paused until you answer its question.";
/** The desktop notification of a run's end. */
/** Issue #44: by the ending the run concluded. */
export const endNotificationTitle = (name: string, ending: Ending): string => {
  switch (ending._tag) {
    case "Completed":
      return `${name}: the task has completed`;
    case "SentBack":
      return `${name}: the task was sent back`;
    case "Halted":
      return `${name}: the task has halted`;
    case "Interrupted":
      return `${name}: the task was interrupted`;
    case "Abandoned":
      return `${name}: the task was abandoned`;
    case "Unestablished":
      return `${name}: the task has ended`;
  }
};
/** The switch of desktop notifications in the top bar. */
export const DESKTOP_ALERTS_LABEL = "Desktop alerts";
/** The switch of the sound in the top bar. */
export const SOUND_ALERTS_LABEL = "Sound";
/** Why desktop notifications cannot be shown although the user turned them on. */
export const desktopBlockedNote = (permission: "denied" | "unsupported"): string =>
  permission === "denied"
    ? "The browser blocks notifications from this page. Allow them in the browser's site settings for this address; the tab's title and icon still show when a run waits."
    : "This browser cannot show notifications from this page. The tab's title and icon still show when a run waits.";
const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
/**
 * A cycle of a review loop in the progress rail (issue #14, Q1): the issues its review raised, and the counted ones
 * when they differ; the cycle alone until its review arrives. No limit: the user may grant more cycles.
 */
export function cycleLine(n: number, raised: number | null, counted: number | null): string {
  if (raised === null) return `cycle ${n}`;
  return `cycle ${n}: ${count(raised, "issue", "issues")}${counted !== null && counted !== raised ? ` (${counted} counted)` : ""}`;
}
/**
 * The one line of a finished review loop (issue #14, Q2 and G-R1-1; issue #28: "n issues resolved in m cycles"): the corrections of its cycles, resolved when the
 * loop converged or the user proceeded, due when it left for a revision (even 0, when a decision of the user ended it).
 */
export function loopSummary(cycles: number, corrections: number, result: "converged" | "proceed" | "revise"): string {
  const n = count(cycles, "cycle", "cycles");
  switch (result) {
    case "converged":
      return `${count(corrections, "issue", "issues")} resolved in ${n}`;
    case "proceed":
      return `${count(corrections, "issue", "issues")} resolved in ${n}, proceeded without convergence`;
    case "revise":
      return `${count(corrections, "correction", "corrections")} due after ${n}`;
  }
}
/** A stage of the plan as plan.md and the progress rail name it (issue #6): "Stage 1: the schema and its records". */
export function stageHeading(n: number, title: string): string {
  return `Stage ${n}: ${title}`;
}
/** A step of the plan as the progress rail names it (issue #6): "1. Structured user questions (Q1)". */
export function planStepLabel(n: number, label: string): string {
  return `${n}. ${label}`;
}
/**
 * What each mark of a phase or step says to assistive technology in the progress rail (issue #6: ahead, not reached;
 * skipped: a step whose phase ended without needing it).
 */
export const TIMELINE_STATE_LABEL: Record<"ahead" | "active" | "done" | "stopped" | "notReached" | "skipped", string> = {
  ahead: "ahead",
  active: "in progress",
  done: "done",
  stopped: "stopped",
  notReached: "not reached",
  skipped: "not needed",
};
/** What each mark of a step of the plan says (issue #6, G-R1-2): a started step is current only while an execution call runs. */
export const PLAN_STEP_STATE_LABEL: Record<"done" | "current" | "unfinished" | "pending", string> = {
  done: "done",
  current: "in progress",
  unfinished: "begun, not finished",
  pending: "not begun",
};
/** The accessible name of the busy indicator (issue #42): it says that an agent works, and nothing about how far. */
export const AGENT_WORKING_LABEL = "An agent is working";
/** The indicator of the activity line while the program waits to retry a call (issue #26, W1-R1-4). */
export const RETRY_WAITING_LABEL = "Waiting to retry the connection";
/** Issue #219: the accessible name of the countdown of a listing waiting out the tracker's rate limit. */
export const RATE_LIMIT_WAITING_LABEL = "Waiting for the tracker's rate limit to reset";
/** The measured time of the current agent call beside the busy indicator (issue #42, Q7): m:ss, or h:mm:ss from one hour on. */
export function runningFor(ms: number): string {
  return `running for ${durationText(ms)}`;
}
/** A measured duration (issues #42, #50): m:ss, or h:mm:ss from one hour on. */
export function durationText(ms: number): string {
  const total = Math.floor(ms / 1000);
  const [h, m, s] = [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60];
  const two = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}
/** A finished or stopped phase's duration beside its name in the progress rail (issue #50, Q2). */
export function phaseTook(ms: number): string {
  return `took ${durationText(ms)}`;
}
/** Issue #18: how long a run took, from its start to its end; the program's closing line and the page's ended line. */
export const runTimeText = (ms: number): string => `Run time: ${durationText(ms)}`;
/** The active phase's time since it began, beside its name in the progress rail (issue #50, Q2). */
export function phaseElapsed(ms: number): string {
  return `${durationText(ms)} so far`;
}
/**
 * The accessible name of a running step's indicator (issue #50): the step's state as its mark said it, and that an
 * agent is working on it.
 */
export function stepWorkingLabel(step: "phaseStep" | "planStep"): string {
  return `${step === "phaseStep" ? TIMELINE_STATE_LABEL.active : PLAN_STEP_STATE_LABEL.current}: ${AGENT_WORKING_LABEL}`;
}
/**
 * The condition of a collapsed branch of the progress rail in one word (issue #63), from the steps it hides: none begun,
 * some begun and not all finished, all finished. Since issue #110 it is not shown as a line: it is the words of a stage's
 * glyph, and part of a phase's accessible name.
 */
export const RAIL_CONDITION_LABEL: Record<"notStarted" | "partial" | "completed", string> = {
  notStarted: "not started",
  partial: "partially completed",
  completed: "completed",
};
/** The accessible name and value of a collapsed branch's bar (issue #63): a count of steps, never a time. */
export function stepsCompleteLabel(done: number, total: number): string {
  return `${done} of ${total} ${total === 1 ? "step" : "steps"} complete`;
}
/**
 * The accessible name of a row of the progress rail that opens and closes (issue #63; issue #110): its label, the state its
 * mark shows in words, the condition of what it holds and the step that runs inside it. Whether it is open is not in the
 * name: aria-expanded carries it, so the name is the same open or closed.
 */
export function railToggleName(label: string, state: string, condition: string | null, running: string | null): string {
  return [label, state, ...(condition === null ? [] : [condition]), ...(running === null ? [] : [`working on ${running}`])].join(", ");
}
/** The description of a row the run holds open (issue #63): something inside it needs the user, so it does not close. */
export const RAIL_HELD_OPEN_LABEL = "Kept open: something inside needs your answer";
/** The accessible name of the plan's list under its Implementation entry. */
export const PLAN_LIST_LABEL = "The steps of the plan";
/**
 * The steps of Gather Requirements in the progress rail (issue #21, Q5 and Q7; issue #33, renamed "Creating Questions" on 11 Oct 2026). Issue #51:
 * a follow-up clarification is part of the clarification's step. Issue #113: that step is "User Decisions", the name of
 * the heading above the conversation, and the terms step is "Define terms"; the records keep "clarification".
 * Issue #205: the first step is "Searching for Unanswered Questions", since a search may find none, and a search that
 * ended with an empty agreed list is labeled `NO_UNANSWERED_QUESTIONS`; the records keep "formulate".
 */
export function stepLabel(kind: "formulate" | "terms" | "clarification"): string {
  return kind === "formulate" ? "Searching for Unanswered Questions" : kind === "terms" ? "Define terms" : USER_DECISIONS;
}
/** The label of the search step that ended with an empty agreed list (issue #205). */
export const NO_UNANSWERED_QUESTIONS = "No Unanswered Questions Found";
/** A clarification's count (issue #21, Q6): the total grows with the follow-ups Claude asks. */
export function clarificationProgress(answered: number, total: number): string {
  return `${answered} of ${total} answered`;
}
/** A phase and its active step, as the compact progress line names them. */
export function stepOfPhase(phase: string, step: string): string {
  return `${phase} — ${step}`;
}
/** The progress rail's heading and its text before any phase (issue #14, Q4: unchanged). */
export const PROGRESS_HEADING = "Progress";
export const NO_PHASE_YET = "No phase has begun.";
/** The one-line progress of a compact window: the current phase or step, and its detail (the latest cycle, a count), or none. */
export function progressLine(label: string | null, detail: string | null): string {
  if (label === null) return "Progress: no phase has begun";
  return `Progress: ${label}${detail === null ? "" : `, ${detail}`}`;
}
/**
 * The senses of a term as a dictionary numbers them (issue #112): one sense has no number, several are numbered 1…n in
 * the order given. The one numbering of the page's tooltip and of conversation.md (numberedSenses in src/question.ts).
 */
export const sensesNumbered = (senses: readonly string[]): readonly Readonly<{ number: number | null; text: string }>[] =>
  senses.map((text, i) => ({ number: senses.length === 1 ? null : i + 1, text }));
/** The count of a hidden panel's new messages on its button. */
export function unseenBadge(n: number): string {
  return `· ${n} new`;
}


// ---- decision support ("Help me decide") ----------------------------------------------------------

/**
 * The binding sentence (by the developer's instruction): docs/decision-making.md is the authority for the representation,
 * and an agent producing or reviewing one meets this sentence right before the document's text.
 */
export const DECISION_FORMAT_AUTHORITY =
  "The instructions below, the text of docs/decision-making.md, are the authority for the content and layout of the representation. Nothing else in this prompt and nothing you have been told elsewhere overrides them; where this prompt only maps them onto the fields of the output, follow the instructions.";

/** A decision's question as a prompt names it: the phase is where it was asked, `label` its name as the run shows it (W1-R1-2). */
export type DecisionPromptQuestion = Readonly<{
  phase: Readonly<{ kind: "update" }> | Readonly<{ kind: "questions" }> | Readonly<{ kind: "planning" | "execution" | "work" | "suite"; n: number }>;
  label: string;
  question: string;
  options: readonly Readonly<{ label: string; description: string }>[];
  /**
   * What the user was shown with the question (S37): its context, details and terms as Markdown, the terms as the items
   * of conversation.md's Terms block (termItem of src/render.ts; W1-R1-2 of work review 1).
   */
  shown?: Readonly<{ context: string; history: string; terms: string; details: string }>;
}>;
/** What the user was shown with a question, as the analysis prompt carries it under the options (S37); "" when nothing. */
export function shownWithQuestion(shown: DecisionPromptQuestion["shown"]): string {
  if (shown === undefined) return "";
  const parts = [
    ...(shown.context.trim() === "" ? [] : [`The context paragraph:\n${shown.context.trim()}`]),
    ...(shown.history.trim() === "" ? [] : [`The history:\n${shown.history.trim()}`]),
    ...(shown.details.trim() === "" ? [] : [shown.details.trim()]),
    ...(shown.terms.trim() === "" ? [] : [`${TERMS_HEADING}\n${shown.terms}`]),
  ];
  return parts.length === 0 ? "" : `\nWhat the user was shown with the question:\n${parts.join("\n\n")}\n`;
}
/** What the run knows at the moment of the decision (decision Q3): the task, and requirements.md and plan.md where they exist. */
export type DecisionContext = Readonly<{ task: string; requirements: string | null; plan: string | null }>;


/** How the representation of docs/decision-making.md maps onto the fields of DecisionAnalysis. */
const ANALYSIS_FIELDS = `The output fields.
decision: the decision to be made, in one sentence.
columns: exactly one column per option, in the order of the options above. Each option above is listed as its number, a colon and its label in quotation marks; option is the text inside the quotation marks, verbatim, without the quotation marks and without the number.
kind: "argued" for an option you argue from, with its advantages and disadvantages; kind: "unclear" for an option whose meaning is unclear, as the instructions define it, with no arguments and the field unclear: what is unclear about the option and which readings are possible.
advantages and disadvantages: the entries of the option's column. Each entry has an id that is unique in the whole representation (E1, E2, and so on), a title (one complete sentence that states the outcome and its effect on persons), and one field per element: comparative_condition, starting_cause, intermediate_steps, threshold, effect_on_persons, reason_the_effect_matters, and extent with its four parts per_person, persons_affected, likelihood and timing. Each element has text, its sentences, and counterarguments, the arguments that dispute that element, in order.
Each argument has an id that is unique in the whole representation (A1, A2, and so on), text, equivalent_to and replies. The replies of a counterargument are its defenses, and the replies of a defense are the further counterarguments to it, without limit. The first counterargument at an element begins with "But," and each further one at that element with "Also,"; the first defense of a counterargument begins with "On the other hand," and each further one with "Also,"; the first counterargument to a defense begins with "Then again," and each further one with "Also,".
equivalent_to: when an argument is equivalent to an entry of any column, or is a reversal that is listed in full as an entry, write in text the one sentence that states the argument and its effect on persons and set equivalent_to to that entry's id; otherwise set it to an empty string.
Do not write the headings "Advantages:" and "Disadvantages:", the labels "Advantage 1:", "Disadvantage 1:" and so on, or any equivalence symbol (*, †, ‡, §, ‖, ¶) into any text: the program places the headings, the labels of the entries and the symbols (the symbols from equivalent_to).
recommendation: an option and a reason. To recommend no option, set both to empty strings. To recommend one, set option to the text inside the quotation marks of that option's label, verbatim, without the number, and state in reason the comparison that the instructions require under "Recommendation".`;

/**
 * One option as the prompts of a decision present it (issue #37): its number outside the label, and the label as a JSON
 * string, so that neither the number nor surrounding text can be taken for part of the label.
 */
export function optionLine(i: number, option: Readonly<{ label: string; description: string }>): string {
  return `${i + 1}: ${JSON.stringify(option.label)}${option.description === "" ? "" : ` — ${option.description}`}`;
}

/** The call that produces the analysis of a decision (a planning call: plan-review/ only, behavior 3). */
export function decisionAnalysisPrompt(root: RunRoot, format: string, question: DecisionPromptQuestion, context: DecisionContext): string {
  const options = question.options.map((o, i) => optionLine(i, o)).join("\n");
  const requirements = context.requirements === null ? `${runDir(root)}/requirements.md does not exist yet.` : `${runDir(root)}/requirements.md:\n${context.requirements}`;
  const plan = context.plan === null ? `${runDir(root)}/plan.md does not exist yet.` : `${runDir(root)}/plan.md:\n${context.plan}`;
  return `The user must answer a question that offers a choice between options, and has asked for a representation of the arguments for and against each option before choosing. Produce that representation as the structured output.
You may read the project to understand the system; do not modify any file, and do not use the AskUserQuestion tool. Everything you reason from must be in the project or in this prompt; state any other information as unknown, as the instructions require.

${DECISION_FORMAT_AUTHORITY}

${format}

The decision: ${question.question}
The options, in this order:
${options}
${shownWithQuestion(question.shown)}
The context of the decision. The run is in ${question.label}.
The task of the run: ${context.task}
${requirements}
${plan}

${ANALYSIS_FIELDS}`;
}

/** What the validation of an analysis found (the fields of AnalysisInvalid in src/errors.ts, which imports this module). */
export type AnalysisProblems = Readonly<{
  columns: Readonly<{ expected: readonly string[]; got: readonly string[] }> | null;
  duplicateIds: readonly string[];
  emptyIds: number;
  recommendation: Readonly<{ given: string; matches: readonly string[] }> | null;
  blankUnclear: readonly string[];
}>;
/** The validation repair turn of an analysis (issue #37, decision Q1): what was wrong, and the exact option labels. */
export function analysisRepairPrompt(problems: AnalysisProblems, options: readonly Readonly<{ label: string; description: string }>[]): string {
  const found = [
    ...(problems.columns === null ? [] : [`The columns name the options ${problems.columns.got.map((g) => JSON.stringify(g)).join(", ") || "(none)"}; exactly one column per option is required, in the order below.`]),
    ...(problems.duplicateIds.length === 0 ? [] : [`More than one entry or argument has the id ${problems.duplicateIds.join(", ")}; every id must be unique in the whole representation.`]),
    ...(problems.emptyIds === 0 ? [] : [`${problems.emptyIds} empty id(s); every entry and argument id must be non-empty.`]),
    ...(problems.recommendation === null
      ? []
      : [
          problems.recommendation.matches.length > 1
            ? `The recommendation names ${JSON.stringify(problems.recommendation.given)}, which matches more than one option; name exactly one.`
            : `The recommendation names ${JSON.stringify(problems.recommendation.given)}, which is not an option.`,
        ]),
    ...problems.blankUnclear.map((option) => `The column of ${JSON.stringify(option)} is marked unclear but does not state what is unclear and which readings are possible.`),
  ];
  return `Your structured output matched the schema, but the program cannot accept it:
${found.join("\n")}
The options, in this order, each as its number, a colon and its label in quotation marks:
${options.map((o, i) => optionLine(i, o)).join("\n")}
The option of each column, in this order, must be the text inside the quotation marks, verbatim, without the quotation marks and without the number. If you recommend an option, the recommendation's option must be one of those texts, in the same way. To recommend no option, leave the recommendation's option and reason empty.
Return the complete output again, corrected. Do not modify any file.`;
}

/** Codex's review of decision k's analysis, against the format and the question. */
export function decisionReviewPrompt(root: RunRoot, format: string, k: number, round: number, thread: ReviewThread): string {
  const prefix = `D${k}`;
  const analysis = pathOf({ kind: "analysis", decision: k });
  const log = pathOf({ kind: "log", subject: { decision: k } });
  const own = `${runDir(root)}/${log} holds the issues of every decision of the run; the issues of this decision are the entries whose ids begin with ${prefix}-, and only those concern this review.`;
  return byThread(round, thread, log, root, () => `${own}\n${laterRound(root, analysis, log, prefix, round)}`, () => `Review the representation of the arguments for and against the options of a decision in ${runDir(root)}/${analysis} (its field 'analysis'). The question and its options are in ${runDir(root)}/${pathOf({ kind: "decisionQuestion", decision: k })}. Do not modify any file.
The representation must follow the instructions below. The program renders it: it places the headings "Advantages:" and "Disadvantages:" and the labels of the entries ("Advantage 1:", "Disadvantage 1:"), offsets each counterargument from the element it disputes, and assigns the equivalence symbols from the field equivalent_to, which names the id of the equivalent entry; do not raise an issue about those. A column of kind "unclear" is how the representation states, in place of an option's arguments, what is unclear about the option and which readings are possible; review whether the option is in fact unclear in that sense and whether the statement says so. Counterarguments, defenses and counterarguments to a defense that stand together begin with "But,", "On the other hand," or "Then again," for the first and "Also," for each further one.

${DECISION_FORMAT_AUTHORITY}

${format}

Raise an issue for every departure from these instructions, for example: an element absent or false in an entry; an entry whose effect on persons is not stated; an entry placed in a column contrary to the placement rules; an outcome listed that is the same under every option; a counterargument that disputes no element of its entry or is not placed at the element it disputes, or that does not begin with the required words; a reversal not listed in full as an entry; an argument equivalent to an entry that repeats its content instead of referring to it; a claim of a measurement, figure, source or property that is invented, or an unknown value assumed instead of stated as unknown; an argument, counterargument or defense that an informed person could make and that is missing; a column missing or not matching an option; a recommendation that is not supported by the comparison that "Recommendation" requires. The context of the run is in the project and under ${runDir(root)}/.
Put the entry id or the argument id, with the column's option, in the location field.
${own}
${logRules(root, log, prefix, round)}`);
}

/** Claude Code's response to a review of decision k: the dispositions and the complete amended analysis. */
export function decisionRespondPrompt(root: RunRoot, k: number, round: number): string {
  return `${runDir(root)}/${pathOf({ kind: "review", subject: { decision: k }, round })} contains a review of the representation in ${runDir(root)}/${pathOf({ kind: "analysis", decision: k })}, which you produced under the instructions of docs/decision-making.md given earlier in this session.
${respondRules(root, "you amend the analysis for it")}
${keepCorrectionsRule(root, pathOf({ kind: "log", subject: { decision: k } }))}
Return in 'analysis' the complete analysis after your amendments, including the parts that did not change; the program writes it. Do not modify any file.`;
}

/** The call that applies the user's decisions at a pause of decision k's review. */
export function decisionApplyDecisionsPrompt(root: RunRoot, k: number): string {
  return `${runDir(root)}/user-decisions.md has new entries. Read the file.
Return in 'analysis' the complete analysis of ${runDir(root)}/${pathOf({ kind: "analysis", decision: k })}, amended where a decision requires it; the program writes it. Do not modify any file.
${keepCorrectionsApplyRule(root, pathOf({ kind: "log", subject: { decision: k } }))}`;
}

/**
 * The one status the user reads while the analysis he asked for is prepared (S21, Q4): check 0 while Claude Code writes
 * it, then how many times Codex has checked it so far; never the review loop's cycles.
 */
export function analysisProgressLine(decision: number, question: number | null, check: number): string {
  const which = question === null ? `Your analysis (Decision ${decision})` : `Your analysis for Question ${question} (Decision ${decision})`;
  return check === 0 ? `\n${which} is being written. It will be shown when it is ready.` : `${which} is being written and checked (check ${check} so far). It will be shown when it is ready.`;
}
/**
 * Issue #153: decision k was abandoned because the user answered its question while its analysis was being prepared;
 * said to the page and written to conversation.md.
 */
export const decisionAbandonedLine = (k: number): string => `Decision ${k} was abandoned: you answered its question while its analysis was being prepared.`;
/** The offer's label (docs/decision-support-design.md, section 1): one per question, never one per option. */
export const HELP_ME_DECIDE = "Help me decide";
/** The line that carries the offer in a prompt text (D1): the page turns it into a button. */
export const OFFER_LINE = `/decide = ${HELP_ME_DECIDE}: work out the arguments for and against each option before you choose`;
/** A prompt with the offer: the offer line, then the prompt. */
export const withOffer = (prompt: string): string => `${OFFER_LINE}\n${prompt}`;
/** The line that carries the request for a question's terms in a prompt text: the page turns it into a button. */
export const TERMS_OFFER_LINE = `/terms = ${EXPLAIN_TERMS}: ${IMPLEMENTER} explains the words of this question that you may not know`;
/** A prompt with the request for its question's terms, put outermost, over the offer of decision support. */
export const withTermsOffer = (prompt: string): string => `${TERMS_OFFER_LINE}\n${prompt}`;
/** The prompt without its offer lines, and which it carried: the terms line first (outermost), then the decide line. */
export const offersOf = (text: string): Readonly<{ decide: boolean; terms: boolean; text: string }> => {
  const strip = (line: string, t: string): Readonly<{ found: boolean; text: string }> => (t.startsWith(`${line}\n`) ? { found: true, text: t.slice(line.length + 1) } : { found: false, text: t });
  const terms = strip(TERMS_OFFER_LINE, text);
  const decide = strip(OFFER_LINE, terms.text);
  return { decide: decide.found, terms: terms.found, text: decide.text };
};
/** The options of the cycle limit as a decision analyzes them (decision Q6): the count of more cycles is entered after choosing. */
/**
 * The pause of issue #30: a response accepted issues and the reviewed file is still unchanged (after the corrective
 * turn; for the requirements, after the follow-up clarification). Its answers are parsed by parseUnchangedAnswer in
 * src/input.ts, and its widget and options derive from these constants.
 */
export const UNCHANGED_RETRY = "Retry";
export const UNCHANGED_PROCEED = "Proceed";
export const UNCHANGED_STOP = "Stop the run";
export const UNCHANGED_ANSWERS = { retry: "r", proceed: "p", stop: "s" } as const;
export const unchangedPrompt = `${UNCHANGED_ANSWERS.retry} = retry; ${UNCHANGED_ANSWERS.proceed} = proceed with the file unchanged; ${UNCHANGED_ANSWERS.stop} = stop the run > `;
export function unchangedOptionDescriptions(clarification: boolean, pass: PassNoun): Readonly<{ retry: string; proceed: string; stop: string }> {
  return {
    retry: clarification ? "another clarification is held on the accepted issues, so that the summary can be amended." : `${IMPLEMENTER} gets one more corrective turn to apply the amendments it described or to change its answers to the issues.`,
    proceed: `the answers to the issues stand with the file unchanged, and the next cycle's ${pass} goes ahead.`,
    stop: "the run ends here, and no further cycle runs.",
  };
}
export function unchangedLine(fileLabel: string, round: number, acceptedIds: readonly string[], corrected: boolean): string {
  return `\nCycle ${round}: ${IMPLEMENTER} accepted ${acceptedIds.join(", ")} in full or in part, but ${fileLabel} is unchanged${corrected ? " after a corrective turn" : ""}.`;
}
export function unchangedQuestion(heading: string, fileLabel: string): string {
  return `${heading}: ${IMPLEMENTER} accepted issues, but ${fileLabel} is unchanged. The review goes on meanwhile as if you had answered Proceed; your answer applies when the current cycle ends. How do you want the run to continue?`;
}
export function unchangedDecisionLine(answer: "retry" | "proceed" | "stop", fileLabel: string, round: number, heading: string): string {
  const what = answer === "retry" ? "retry" : answer === "proceed" ? `proceed with ${fileLabel} unchanged` : "stop the run";
  return `**User decision:** ${what} after cycle ${round} of ${heading}.\n\n`;
}

/**
 * The confirmation before a run ends (S24, issue #25): what ends, that the records remain, and the exit code the program
 * then returns, which test/program.test.ts compares with the code it does return. End the run and Stop task are
 * interruptions (130, by the user's decision at the stop of execution phase 1); Stop at the cycle limit is a halt (1).
 */
export function confirmEndText(ending: "endRun" | "stopTask" | "limitStop"): string {
  switch (ending) {
    case "endRun":
      return "End the run? It ends as interrupted by you, with exit code 130, and its records in plan-review/ remain.";
    case "stopTask":
      return "Stop the task? The run ends as interrupted by you, with exit code 130, and its records in plan-review/ remain.";
    case "limitStop":
      return 'Stop the run at the cycle limit? It halts ("HALTED: stopped by the user at the cycle limit") with exit code 1, and its records in plan-review/ remain.';
  }
}
/** The page's confirmation dialog (S25): its headline and the label of the button that confirms. */
export function confirmEndHeadline(ending: "endRun" | "stopTask" | "limitStop"): string {
  return ending === "endRun" ? "End the run?" : ending === "stopTask" ? "Stop the task?" : "Stop the run at the cycle limit?";
}
export function confirmEndAction(ending: "endRun" | "stopTask" | "limitStop"): string {
  return ending === "endRun" ? END_RUN_LABEL : ending === "stopTask" ? "Stop task" : "Stop the run";
}
export const CANCEL_END = "Cancel";
/** The answers of the cycle limit's options (S8); a whole number above zero adds that many cycles. */
export const LIMIT_ANSWERS = { proceed: "p", stop: "0" } as const;
export const LIMIT_PROCEED = "Proceed without convergence";
export const LIMIT_STOP = "End the run";
export const LIMIT_MORE = "Continue with more cycles";
export function limitOptionDescriptions(proceed: string | null): Readonly<{ proceed: string; stop: string; more: string }> {
  return {
    proceed: proceed === null ? "" : `the run ${proceed.replace(/^proceed\b/, "proceeds")}.`,
    stop: "the run ends here, and no further cycle runs.",
    more: `${REVIEWER} and ${IMPLEMENTER} continue for more cycles, whose number you enter after choosing this option.`,
  };
}
/** The question of the cycle limit for a decision. */
export function limitQuestion(heading: string, limit: number): string {
  return `${heading} has completed ${limit} cycles and ${REVIEWER} still raises points. The review goes on meanwhile; your answer applies when the current cycle ends. How do you want the run to continue?`;
}
/** The options of a permission request. */
export const PERMISSION_ALLOW = "Allow this";
export const PERMISSION_DENY = "Do not allow this";
/**
 * The options' descriptions state only how each differs from the others (S17, issue #59): each reads after
 * OPTION_DIFFERENCE_PREAMBLE, and what both share, that Claude Code then continues, is in neither.
 */
export const PERMISSION_ALLOW_DESCRIPTION = "the action is performed in the project.";
export const PERMISSION_DENY_DESCRIPTION = `the action is not performed, and ${IMPLEMENTER} is told that you denied it.`;
/**
 * The fields of a tool's input that Interloq names in plain words (S34, W1-R1-2): the tools Claude Code uses while it
 * carries out the plan. A field not listed is shown under its own name, explained as a term (P2-R1-2).
 */
export const TOOL_INPUT_LABELS: Readonly<Record<string, string>> = {
  file_path: "The file",
  old_string: "The text to be replaced",
  new_string: "The text to put in its place",
  replace_all: "Replace every occurrence",
  content: "The new content of the file",
  command: "The command",
  description: `What ${IMPLEMENTER} says the command does`,
  pattern: "What to search for",
  path: "Where to search",
  url: "The web address",
  edits: "The changes",
  notebook_path: "The notebook file",
  new_source: "The new content of the cell",
  timeout: "The time limit in milliseconds",
  query: "The search query",
  prompt: `What ${IMPLEMENTER} asks about the page`,
};
/** The line of a field Interloq has no words for: its own name, so that two such fields never look alike (P2-R1-2). */
/**
 * S55 (W6-R1-1, P7-R1-1): the name is shown as code, on one line, so that no character of it is interpreted as Markdown
 * or HTML: every line break, and every character S48 escapes, is written as its escape (`shownName`).
 */
export function unknownSettingLabel(key: string): string {
  // S57: the empty name has nothing to show or to mark; an escaped name carries the note that says what its escapes mean.
  if (key === "") return EMPTY_NAME_LABEL;
  const shown = shownName(key);
  return `The tool's setting named ${spanOf(shown.text)}${shown.kind === "escaped" ? ` ${ESCAPED_VALUE_NOTE}` : ""}`;
}
/** The label of a field whose name is empty (S57): plain text, not code, and no term. */
export const EMPTY_NAME_LABEL = "The tool's setting with an empty name";
/** The fixed explanation of such a field's name, which holds when no context call explained it (P2-R1-2). */
export const unknownSettingExplanation =
  `The name that ${IMPLEMENTER}'s tool gives one of its settings. Interloq has no description of this setting; its meaning is what its name says.`;
/** The same for a name shown with escapes (S55): the term is the name as displayed. */
export const unknownSettingEscapedExplanation = `${unknownSettingExplanation} The name is written with escapes, as the note beside it says.`;
/** The phrases shown for a value a code span cannot hold (S45, P4-R1-1): the empty text, and spaces alone. */
export const emptyTextPhrase = "(empty text)";
export function spacesPhrase(n: number): string {
  return `(${n} ${n === 1 ? "space" : "spaces"})`;
}
/**
 * The note beside a value shown with escapes (S48): what each escape stands for. Its escapes are code spans, so that the
 * page and conversation.md read them alike.
 */
export const ESCAPED_VALUE_NOTE =
  "(Characters that cannot be shown are written as escapes: `\\n` is a line break (in a value, one at its start or end), `\\r` a carriage return, `\\uXXXX` the character with that hexadecimal code (`\\u0020` a space), and `\\\\` a backslash of the value or name.)";
const WHITESPACE_NAMES: Readonly<Record<string, readonly [string, string]>> = {
  " ": ["space", "spaces"],
  "\t": ["tab", "tabs"],
  "\n": ["line break", "line breaks"],
  "\r": ["carriage return", "carriage returns"],
  "\u00a0": ["non-breaking space", "non-breaking spaces"],
};
/**
 * The phrases that stand for a value of a tool's input that is shown as plain text, not as code (W1-R1-1, S60): a
 * boolean, null, the empty text, an empty list or object, an input with no settings. A number is shown as code.
 */
export const YES_PHRASE = "(yes)";
export const NO_PHRASE = "(no)";
export const NONE_PHRASE = "(none)";
/** Every fixed value phrase; a function, since the S60 phrases are declared further down. */
const fixedValuePhrases = (): readonly string[] => [YES_PHRASE, NO_PHRASE, NONE_PHRASE, emptyTextPhrase, EMPTY_LIST_PHRASE, EMPTY_OBJECT_PHRASE, NO_INPUT_PHRASE];
const hex4 = (ch: string): string => (ch.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0");
const escapeRe = (t: string): string => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The name of one run of whitespace, one or many, as whitespaceRuns writes it: from WHITESPACE_NAMES, or a code point. */
const RUN_ONE = `(?:${[...Object.values(WHITESPACE_NAMES).map(([one]) => escapeRe(one)), "character U\\+[0-9A-F]{4,6}"].join("|")})`;
const RUN_MANY = `(?:${[...Object.values(WHITESPACE_NAMES).map(([, many]) => escapeRe(many)), "characters U\\+[0-9A-F]{4,6}"].join("|")})`;
const RUN = `(?:1 ${RUN_ONE}|(?:[2-9]|[1-9]\\d+) ${RUN_MANY})`;
/** The phrases whitespaceRuns can write, and nothing else: "(1 space)", "(1 tab, then 2 spaces)". */
const WHITESPACE_PHRASE = `\\(${RUN}(?:, then ${RUN})*\\)`;
/**
 * The value phrase that starts at position `at` of a text, the longest there, or null (W1-R1-1): one of the fixed phrases,
 * or a phrase whitespaceRuns can write, whatever values a request holds, so that a value an agent adds is found too.
 */
export function valuePhraseAt(text: string, at: number): string | null {
  const whitespace = new RegExp(WHITESPACE_PHRASE, "y");
  whitespace.lastIndex = at;
  const found = [...fixedValuePhrases().filter((p) => text.startsWith(p, at)), ...(whitespace.exec(text) ?? [])];
  return found.reduce<string | null>((longest, p) => (longest === null || p.length > longest.length ? p : longest), null);
}
/** A value of whitespace alone, named as its runs in order (S48, P5-R1-1): "(1 tab, then 2 spaces)". */
const whitespaceRuns = (value: string): string => {
  const runs = [...value.matchAll(/(\s)\1*/gu)].map((m) => {
    const [one, many] = WHITESPACE_NAMES[m[1]] ?? [`character U+${hex4(m[1])}`, `characters U+${hex4(m[1])}`];
    const n = [...m[0]].length;
    return `${n} ${n === 1 ? one : many}`;
  });
  return `(${runs.join(", then ")})`;
};
/** The characters a code span or a browser changes or hides (S48): controls but tab and line break, format and invisible characters. */
const HIDDEN = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u200B-\u200F\u2028-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/u;
const SPECIAL_SPACE = /[^\S \t\n]/u;
/**
 * How a string value is shown (S48): as it is; as a phrase, when it is empty or whitespace alone; or with escapes, when
 * it holds a character a code span or a browser would change or hide, or a special space at an edge. With escapes, the
 * value's own backslashes are doubled, a carriage return is `\\r` and any other such character `\\uXXXX`.
 */
export type ShownValue = Readonly<{ kind: "literal" | "escaped" | "phrase"; text: string }>;
export function shownValue(value: string): ShownValue {
  return shownText(value, false);
}
/**
 * A name shown on one line (S55, S57), one-to-one over non-empty names: a name with a backslash, a line break, a hidden
 * character or whitespace alone is escaped (its backslashes doubled, each whitespace character of a whitespace-only name
 * written as its escape); any other name is literal and contains no backslash. Never a phrase, so never blank.
 */
export function shownName(name: string): ShownValue {
  if (/^\s+$/u.test(name)) return { kind: "escaped", text: [...name].map(escapeOf).join("") };
  const shown = shownText(name, true);
  return shown.kind === "literal" && name.includes("\\") ? { kind: "escaped", text: name.replaceAll("\\", "\\\\") } : shown;
}
const escapeOf = (ch: string): string => (ch === "\r" ? "\\r" : ch === "\n" ? "\\n" : `\\u${hex4(ch)}`);
function shownText(value: string, inline: boolean): ShownValue {
  if (value === "") return { kind: "phrase", text: emptyTextPhrase };
  if (/^\s+$/u.test(value)) return { kind: "phrase", text: whitespaceRuns(value) };
  const chars = [...value];
  const lead = (/^\s*/u.exec(value)?.[0] ?? "").length;
  const trail = value.length - (/\s*$/u.exec(value)?.[0] ?? "").length;
  let at = 0;
  const marks = chars.map((ch) => {
    const i = at;
    at += ch.length;
    // S54: a line break at the start or end of a value is lost or merged by the renderer, so it is escaped too.
    return HIDDEN.test(ch) || (inline && ch === "\n") || ((SPECIAL_SPACE.test(ch) || ch === "\n") && (i < lead || i >= trail));
  });
  if (!marks.some((m) => m)) return { kind: "literal", text: value };
  const text = chars.map((ch, i) => (marks[i] ? escapeOf(ch) : ch === "\\" ? "\\\\" : ch)).join("");
  return { kind: "escaped", text };
}
const longestRun = (value: string, ch: string): number => Math.max(0, ...[...value.matchAll(new RegExp(`\\${ch}+`, "g"))].map((m) => m[0].length));
/** A text as a Markdown code span shown exactly (S45): the delimiter one backtick longer than its longest run, padded where an edge is a backtick or a space. */
const spanOf = (text: string): string => {
  const tick = "`".repeat(longestRun(text, "`") + 1);
  const pad = /^[` ]|[` ]$/.test(text) ? " " : "";
  return `${tick}${pad}${text}${pad}${tick}`;
};
/**
 * A single-line value as a Markdown code span (S45, S48): shown exactly, or with escapes (`shownValue`); the empty text
 * and whitespace alone, which a code span cannot show, as phrases.
 */
export function codeSpan(value: string): string {
  const shown = shownValue(value);
  return shown.kind === "phrase" ? shown.text : spanOf(shown.text);
}
/** The fence of a multi-line value's code block (S45): longer than any run of backticks in it, at least three. */
export function codeFence(value: string): string {
  return "`".repeat(Math.max(3, longestRun(value, "`") + 1));
}
/**
 * A code piece's text as a Markdown code span, exactly as it is (S9 of the task of issue #36): the program escapes a
 * value before it becomes a piece (`shownValue`), so the span adds nothing; the empty text is its phrase. A text of
 * spaces alone is not padded, since CommonMark strips no space from such a span (W7-R1-1).
 */
export function exactCodeSpan(text: string): string {
  return text === "" ? emptyTextPhrase : /^ +$/.test(text) ? `\`${text}\`` : spanOf(text);
}
/** The phrases of containers without content (S60, W8-R1-2): plain text, never code, so none looks like a string value. */
export const EMPTY_LIST_PHRASE = "(empty list)";
export const EMPTY_OBJECT_PHRASE = "(empty object)";
export const NO_INPUT_PHRASE = "(no settings)";
const isEmptyObject = (v: unknown): boolean => v !== null && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 0;
/** The plain label of a field, looked up by own properties only (S55: "constructor" is no label). */
const knownLabel = (key: string): string | null => (Object.hasOwn(TOOL_INPUT_LABELS, key) ? TOOL_INPUT_LABELS[key] : null);
const fieldLabel = (key: string): string => knownLabel(key) ?? unknownSettingLabel(key);
/** The keys of a tool's input, nested ones included, that have no plain label, each once, in order. */
const unknownKeys = (v: unknown): readonly string[] =>
  v === null || typeof v !== "object" ? [] : Array.isArray(v) ? v.flatMap(unknownKeys) : Object.entries(v as Record<string, unknown>).flatMap(([k, x]) => [...(knownLabel(k) !== null ? [] : [k]), ...unknownKeys(x)]);
/** The names of the fields without a plain label, as displayed (S55), each once, with the id of its explanation. */
const unknownNames = (input: unknown): readonly Readonly<{ id: string; shown: ShownValue }>[] =>
  [...new Set(unknownKeys(input).filter((k) => k !== "").map(shownName))]
    .filter((shown, i, all) => all.findIndex((o) => o.text === shown.text) === i)
    .map((shown, i) => ({ id: `${TOOL_SETTING_REF}${i + 1}`, shown }));
/** The prefix of the ids of the program's own explanations of a tool's settings, which a context call keeps (S9). */
export const TOOL_SETTING_REF = "setting-";
/** One explanation per field without a plain label (P2-R1-2): its name as displayed, with the fixed explanation. */
export function toolInputExplanations(input: unknown): readonly Explanation[] {
  return unknownNames(input).map(({ id, shown }) => ({ id, term: shown.text, senses: [shown.kind === "literal" ? unknownSettingExplanation : unknownSettingEscapedExplanation] }));
}
const plainPiece = (text: string): Piece => ({ text, ref: "", code: false });
const codePiece = (text: string): Piece => ({ text, ref: "", code: true });
/**
 * ESCAPED_VALUE_NOTE as pieces (S37): a plain piece never carries code, so each escape the note explains, a code span of
 * its text, is a code piece of its own, and the words between them plain pieces. piecesMarkdown writes them back as the
 * note's text.
 */
const escapedNotePieces = (lead: string): readonly Piece[] =>
  `${lead}${ESCAPED_VALUE_NOTE}`.split(/`([^`]*)`/).map((text, i) => (i % 2 === 1 ? codePiece(text) : plainPiece(text))).filter((p) => p.code || p.text !== "");
/** A row of a tool's input: a list item at its level, a multi-line value as a code block, or the escapes' note below it. */
type InputRow = Readonly<{ kind: "item"; level: number; pieces: readonly Piece[] }> | Readonly<{ kind: "code"; text: string }> | Readonly<{ kind: "note" }>;
/**
 * A tool's input as the user reads it (S34, S45 to S60), as blocks of the details (S9 of the task of issue #36): each
 * field a list item under its plain label, or its own name as code that refers to its explanation (S55); every text value
 * a code piece shown exactly, or with escapes and their note (S48), a multi-line one a code block (S45); the empty text,
 * whitespace alone, an empty list or object and an input with no settings named by their phrases, as plain text (S60).
 */
export function toolInputBlocks(input: unknown): readonly Block[] {
  const ids = new Map(unknownNames(input).map(({ id, shown }) => [shown.text, id]));
  const labelOf = (key: string): readonly Piece[] => {
    const known = knownLabel(key);
    if (known !== null) return [plainPiece(known)];
    if (key === "") return [plainPiece(EMPTY_NAME_LABEL)];
    const shown = shownName(key);
    return [plainPiece("The tool's setting named "), { text: shown.text, ref: ids.get(shown.text) ?? "", code: true }, ...(shown.kind === "escaped" ? escapedNotePieces(" ") : [])];
  };
  const rows = (label: readonly Piece[], sep: string, v: unknown, level: number): readonly InputRow[] => {
    const item = (...pieces: readonly Piece[]): InputRow => ({ kind: "item", level, pieces: [...label, ...pieces].filter((p) => p.code || p.text !== "") });
    if (typeof v === "string") {
      const shown = shownValue(v);
      if (shown.kind === "phrase") return [item(plainPiece(`${sep}${shown.text}`))];
      const note: readonly InputRow[] = shown.kind === "escaped" ? [{ kind: "note" }] : [];
      if (!shown.text.includes("\n")) return [item(plainPiece(sep), codePiece(shown.text), ...(shown.kind === "escaped" ? escapedNotePieces(" ") : []))];
      return [item(plainPiece(sep.trimEnd())), { kind: "code", text: shown.text }, ...note];
    }
    if (Array.isArray(v) && v.length === 0) return [item(plainPiece(`${sep}${EMPTY_LIST_PHRASE}`))];
    if (isEmptyObject(v)) return [item(plainPiece(`${sep}${EMPTY_OBJECT_PHRASE}`))];
    // W1-R1-1: a number is a literal value, shown as code; a boolean and null are the program's phrases.
    if (typeof v === "boolean") return [item(plainPiece(`${sep}${v ? YES_PHRASE : NO_PHRASE}`))];
    if (typeof v === "number") return [item(plainPiece(sep), codePiece(String(v)))];
    if (v === null || v === undefined) return [item(plainPiece(`${sep}${NONE_PHRASE}`))];
    const head = label.length === 0 ? [] : [item(plainPiece(sep.trimEnd()))];
    if (Array.isArray(v)) return [...head, ...v.flatMap((x, i) => rows([plainPiece(`${i + 1}.`)], " ", x, label.length === 0 ? level : level + 1))];
    return [...head, ...Object.entries(v as Record<string, unknown>).flatMap(([k, x]) => rows(labelOf(k), ": ", x, label.length === 0 ? level : level + 1))];
  };
  if (isEmptyObject(input)) return [{ kind: "paragraph", pieces: [plainPiece(NO_INPUT_PHRASE)] }];
  const all = rows([], "", input, 0);
  // Consecutive items form one list; a code block or the escapes' note ends it.
  const blocks = all.reduce<readonly Block[]>((acc, row) => {
    if (row.kind === "code") return [...acc, { kind: "code", text: row.text }];
    if (row.kind === "note") return [...acc, { kind: "paragraph", pieces: escapedNotePieces("") }];
    const last = acc[acc.length - 1];
    const it = { level: row.level, pieces: row.pieces };
    return last?.kind === "list" ? [...acc.slice(0, -1), { kind: "list", items: [...last.items, it] }] : [...acc, { kind: "list", items: [it] }];
  }, []);
  return blocks;
}
/** What the context call is asked about the fields without a plain label (P2-R1-2). */
export function unknownSettingsRequest(keys: readonly string[]): string {
  return `Interloq has no description of the settings ${keys.map((k) => `"${k}"`).join(", ")}; they are shown to the user under their own names, each a code piece that refers to Interloq's explanation of it. Keep each of those pieces with its ref, and rewrite the explanation of that id to say in ordinary words what the setting does in this request.`;
}
/** A tool's input in prose (S12): each field on its own line, values as text, never the input's JSON. */
export function toolInputProse(input: unknown): string {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return proseValue(input);
  if (isEmptyObject(input)) return NO_INPUT_PHRASE;
  return Object.entries(input as Record<string, unknown>).map(([k, v]) => `${k}: ${proseValue(v)}`).join("\n");
}
/** One value of a tool's input in prose (S12); an empty list or object by its phrase (S60). */
const proseValue = (v: unknown): string =>
  typeof v === "string" ? v : typeof v === "number" ? String(v) : typeof v === "boolean" ? (v ? YES_PHRASE : NO_PHRASE) : Array.isArray(v) && v.length === 0 ? EMPTY_LIST_PHRASE : isEmptyObject(v) ? EMPTY_OBJECT_PHRASE : Array.isArray(v) ? v.map(proseValue).join(", ") : v === null || v === undefined ? NONE_PHRASE : Object.entries(v as Record<string, unknown>).map(([k, x]) => `${k} ${proseValue(x)}`).join("; ");
/**
 * The question of a permission request (S12, S49): the tool and the kind of action, pointing at the input by its heading,
 * attachedHeading("request"), with no direction, since the page shows it after the question and conversation.md before
 * it (issue #137). The input itself is never in the question, so that a long command cannot push the answers out of view.
 */
export function permissionQuestion(tool: string, input: unknown): string {
  const fields = input !== null && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  const shown = `shown under "${attachedHeading("request")}"`;
  const what =
    typeof fields.command === "string"
      ? `run the command ${shown}`
      : typeof fields.file_path === "string" || typeof fields.notebook_path === "string"
        ? `use its tool ${tool} on the file ${shown}`
        : typeof fields.url === "string"
          ? `use its tool ${tool} on the web address ${shown}`
          : `use its tool ${tool} as ${shown}`;
  return `${IMPLEMENTER_AT_START} wants to ${what}. Do you want to allow it?`;
}
/** The facts of a permission request a context call is given (S12). */
export function permissionFacts(tool: string, input: unknown): string {
  const fields = input !== null && typeof input === "object" && !Array.isArray(input) ? Object.entries(input as Record<string, unknown>) : [];
  const lines = fields.length === 0 ? toolInputProse(input) : fields.map(([k, v]) => `${k}${knownLabel(k) !== null ? ` (${knownLabel(k)})` : ""}: ${proseValue(v)}`).join("\n");
  const unknown = toolInputExplanations(input).map((t) => t.term);
  return `Claude Code, while it carries out the plan, asks to use its tool ${tool} with this input:\n${lines}\nIf the user allows it, the tool runs in the project; if not, Claude Code is told so and continues without it. The user is shown the input under the heading "${attachedHeading("request")}".${unknown.length === 0 ? "" : `\n${unknownSettingsRequest(unknown)}`}`;
}
/** The facts of the cycle limit a context call is given (S12). */
export function limitFacts(heading: string, limit: number, counts: readonly number[], pass: PassNoun): string {
  return `${heading} has had ${limit} rounds of ${pass} without convergence; the configuration allows ${limit} before the user is asked. The issues ${REVIEWER} counted in each round: ${counts.join(", ") || "none"}.`;
}
/** The facts of the unchanged pause a context call is given (S12). */
export function unchangedFacts(heading: string, fileLabel: string, accepted: readonly string[], pass: PassNoun): string {
  return `In ${heading}, ${IMPLEMENTER} accepted ${accepted.join(", ")} of ${REVIEWER}'s ${pass} in full or in part, but ${fileLabel}, ${fileUnder(pass)}, did not change, also after ${IMPLEMENTER} was told so.`;
}
/**
 * The program's record labels of the two positions at a disputed pause (decision Q1): what Codex asks for, and what
 * Claude Code holds. An answer is chosen and recorded by them (`user-decisions.md`, `decision-<k>/chosen.json`,
 * `conversation.md`), so the records keep naming whose position was chosen; since issue #159 they are never shown as an
 * option's label, which names the outcome (`positionLabels`, or the context call's own wording).
 */
export const REVIEWER_POSITION = "Follow Codex (the reviewer)";
export const PLANNER_POSITION = "Follow Claude Code (the planner)";
/**
 * Issue #38: the program's record label of the third choice, a resolution of both agents' concerns that Claude Code
 * proposed and Codex did not accept, or that both accept but only the developer may authorize. Never shown as a label.
 */
export const RESOLUTION_POSITION = "Adopt the resolution of both concerns";
/**
 * The disputed pauses (issue #159), whose options are Codex's position and Claude Code's, and since issue #38 a
 * resolution of both concerns where one stands: the five of behavior 7, and `authorityResolution`, a resolution both
 * agents accept that would change a requirement, a decision of the developer or decided behavior.
 */
export const DISPUTED_PAUSE_KINDS = ["reraised", "secondClarification", "reversal", "repeatedUnderNewId", "disputedSelfCorrection", "authorityResolution"] as const;
export type DisputedPauseKind = (typeof DISPUTED_PAUSE_KINDS)[number];
/** Whether a pause kind is one of the five disputed ones. */
export const isDisputedKind = (pause: string): pause is DisputedPauseKind => (DISPUTED_PAUSE_KINDS as readonly string[]).includes(pause);
/** Whether a question's origin is one of the five disputed pauses. */
export const isDisputedPause = (origin: QuestionOrigin): boolean => origin.kind === "pause" && isDisputedKind(origin.pause);
/** The labels the user is shown for the two positions, each naming the outcome and no agent (issue #159, requirements Q1). */
export type PositionLabels = Readonly<{ reviewer: string; planner: string; resolution: string }>;
const MAKE_THE_CHANGE = "Make the change the point asks for";
/** Issue #38: the outcome label of the third choice, a resolution of both concerns, in every disputed pause. */
const MEET_BOTH = "Make the change that meets both concerns";
/** The program's own outcome labels of a disputed pause, shown where the context call cannot write its own. */
export function positionLabels(pause: DisputedPauseKind, pass: PassNoun): PositionLabels {
  const two = ((): Readonly<{ reviewer: string; planner: string }> => {
    switch (pause) {
      case "reraised":
      case "repeatedUnderNewId":
      case "reversal":
      case "authorityResolution":
        return { reviewer: MAKE_THE_CHANGE, planner: `Keep ${fileUnder(pass)} as it is now` };
      case "secondClarification":
        return { reviewer: MAKE_THE_CHANGE, planner: "Wait for the requested explanation before making a change" };
      case "disputedSelfCorrection":
        return { reviewer: "Keep the correction", planner: "Withdraw the correction" };
    }
  })();
  return { ...two, resolution: MEET_BOTH };
}
/** Issue #38: how a pause's facts introduce a resolution Claude Code proposes. */
export const RESOLUTION_PROPOSED = `${IMPLEMENTER_AT_START} proposes a change that meets both concerns:`;
/** Issue #38: the third choice's description: the resolution, then each change only the developer may authorize. */
export const resolutionDescription = (r: Resolution): string =>
  r.changes.length === 0 ? r.text : `${r.text} It would change: ${r.changes.join("; ")}.`;
/** The agents' names as a list in words. */
const agentNamesText = (): string => AGENT_NAMES.map((n) => `"${n}"`).join(", ").replace(/, ([^,]*)$/, " or $1");
/**
 * The context call's rule for the options of a disputed pause (issue #159): each label the outcome, from its position's
 * own content, as `determinateOptions` says, naming no agent; `contextValidation` refuses a label that names one.
 */
const TWO_POSITIONS = "The options of this question are the two positions of a disagreement between Codex and Claude Code, Codex's first and Claude Code's second, each description stating its position.";
const THREE_POSITIONS = "The options of this question are the two positions of a disagreement between Codex and Claude Code, Codex's first and Claude Code's second, and third a resolution that meets both concerns, each description stating its position or the resolution.";
export const outcomeLabelsRule = (withResolution: boolean): string =>
  `${withResolution ? THREE_POSITIONS : TWO_POSITIONS} Write each option's label as the outcome the reader gets if he chooses it, from that position's own content, in the reader's terms, as this rule says: ${ruleTextOf("determinateOptions")} Name none of the agents in a label: no label may contain ${agentNamesText()}. The context and the history may name them.`;
/** The agents' names, none of which an option's label of a disputed pause may carry (issue #159). */
export const AGENT_NAMES: readonly string[] = [...new Set(AGENTS.flatMap((a) => [AGENT_DISPLAY[a].name, AGENT_DISPLAY[a].short]))];
const AGENT_NAME_PATTERN = new RegExp(`\\b(?:${AGENT_NAMES.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`, "i");
/** Whether a text names an agent: one of `AGENT_NAMES` as a whole word, in any case. */
export const namesAgent = (text: string): boolean => AGENT_NAME_PATTERN.test(text);

// ---- decision support: the representation as the page shows it ---------------------------------------

/** The heading above a column's disadvantages (docs/decision-making.md, "Layout and wording"); the renderer places it. */
export const DISADVANTAGES_HEADING = "Disadvantages:";
/** The heading above a column's advantages (issue #35). */
export const ADVANTAGES_HEADING = "Advantages:";
/** The label of the n-th entry under each heading (issue #35), numbered from one within each heading of each column. */
export function advantageLabel(n: number): string {
  return `Advantage ${n}:`;
}
export function disadvantageLabel(n: number): string {
  return `Disadvantage ${n}:`;
}
/**
 * The parts of an advantage or disadvantage, in the order of `elementsOf` of src/analysisView.ts (issue #41). Declared
 * here and re-exported by src/analysisView.ts, because src/analysisView.ts imports this module and this module must
 * import nothing from it.
 */
export const ELEMENT_ROLES = [
  "comparativeCondition",
  "startingCause",
  "intermediateSteps",
  "threshold",
  "effectOnPersons",
  "reasonTheEffectMatters",
  "perPerson",
  "personsAffected",
  "likelihood",
  "timing",
] as const;
export type ElementRole = (typeof ELEMENT_ROLES)[number];
/**
 * The name of each part, which screen readers announce and the screen does not show (issue #41, the developer's decision
 * Q1 of its refinement); the agent writes no names.
 */
export const ELEMENT_ROLE_NAMES: Readonly<Record<ElementRole, string>> = {
  comparativeCondition: "Why this option",
  startingCause: "Starting cause",
  intermediateSteps: "Steps",
  threshold: "Threshold",
  effectOnPersons: "Effect on people",
  reasonTheEffectMatters: "Why it matters",
  perPerson: "How much for each person",
  personsAffected: "Who and how many",
  likelihood: "How likely",
  timing: "How soon and for how long",
};
/** The accessible names of the two lists of an entry's parts (issue #41). */
export const ELEMENT_GROUP_NAMES: Readonly<Record<"chain" | "extent", string>> = {
  chain: "Chain of causes",
  extent: "How much, for whom, how likely, how soon",
};
/** The mark of a link of the chain of causes: the intermediate steps and the effect on persons (issue #41). */
export const CHAIN_LINK_MARK = "➔";
/** The mark of the chain's starting cause (issue #41). */
export const CHAIN_START_MARK = "•";
/** The mark of the reason the effect matters (issue #41): a black diamond, which marks why the effect counts and claims no
 * inference. The developer rejected ∴ at his first judgment (3 Nov 2026), because it may read as a proved conclusion, which
 * that statement is not, and chose ◆ over ⚑ at his second. */
export const REASON_MARK = "◆";
/** The start of a decision page's heading, before the question (issue #133, the developer's instruction of 11 Oct 2026). */
export const YOUR_CHOICE = "Your Choice:";
/** The accessible name of a decision's analysis: its heading, "Your Choice: " and the question (issue #133). */
export const decisionRegionName = (question: string): string => `${YOUR_CHOICE} ${question}`;
/** The accessible name of an equivalence symbol's link (issue #133): the mark, and the entry it names by its label and title. */
export const equivalenceLinkName = (mark: string, label: string, title: string): string => `${mark}: the same point as ${label} ${title}`;
export const RECOMMENDATION_HEADING = "Recommendation";
export function recommendedOption(option: string): string {
  return `Recommended option: ${option}`;
}
/** Below 390 px the analysis is not laid out (decided 28 Sep 2026). */
export const ENLARGE_WINDOW_NOTICE = "The analysis needs a window at least 390 pixels wide. Widen the window to read it; you can answer the question above without it.";
/** Shown when the columns do not fit side by side (decision Q5). */
export const SCROLL_SIDEWAYS_HINT = "Scroll sideways to see every option.";
/** Issue #87: the accessible name of the mark beside a collapsed entry that hides a contradicting position. */
export const ENTRY_DISPUTED_LABEL = "Contains an argument against this entry";
/** Issue #87: the accessible name of an entry's disclosure button, which says what it opens or closes. */
export const entryToggleName = (label: string, title: string, open: boolean): string => `${open ? "Hide" : "Show"} the reasoning of ${label} ${title}`;
export const SHOW_CONVERSATION = "Show the conversation";
/** The page's question pane (S27): back from the conversation to the pending question. */
export const SHOW_QUESTION = "Back to the question";
/** Issue #22: the dashboard's status line while nothing happens. */
export const NO_AGENT_WORKING = "No agent is working.";
/** Issue #22: the accessible name of the dashboard's compact form, under a question or the decision page. */
export const DASHBOARD_COMPACT_NAME = "Status and earlier answers";
/** Issue #22: the dashboard's label of its status line, Interloq's own place. */
export const DASHBOARD_INTERLOQ_LABEL = "Interloq";
/** Issue #22: the dashboard's label of the implementer's latest message; issue #280: named by its role. */
export const DASHBOARD_IMPLEMENTER_LABEL = ROLE_DISPLAY.implementer.name;
/** Issue #22: the dashboard's label of the last answered question. */
export const LAST_ANSWER_LABEL = "Your last answer";
/** Issue #22: the developer's own answer, as the page names him. */
export const YOU_LABEL = "You";
/** Issue #22 (F1): the dashboard's heading of every answer of the run, with their count. */
export function allAnswersHeading(count: number): string {
  return `Every answer of this run (${count})`;
}
/** The note beside a context paragraph the program wrote, in the page's question pane (S27). */
export const PROGRAM_CONTEXT_NOTE = "Written by Interloq";
/** An option answered by typing a number (More cycles at the cycle limit, S8), as the page's pane says it (S27). */
export const NUMERIC_OPTION_NOTE = "Type the number of cycles in the field below.";
export const SHOW_ANALYSIS = "Show the analysis";

// Issue #26: the transport faults and their retries, as the user reads them.

/** The SDK's own reconnection during a call: Codex's notice, or the Agent SDK's api_retry with its attempt and delay. */
export function agentReconnectingLine(agent: string, attempt: number | null, of: number | null, delayMs: number | null, detail: string): string {
  const count = attempt === null ? "" : of === null ? ` ${attempt}` : ` ${attempt} of ${of}`;
  const delay = delayMs === null ? "" : ` in ${Math.round(delayMs / 100) / 10} s`;
  return `${agent}: reconnecting${count}${delay} (${detail})`;
}

/** What an api_retry message of the Agent SDK says of its failed request: the status, when there was a response, and the error. */
export function apiRetryDetail(status: number | null, error: string): string {
  return status === null ? `no response, ${error}` : `status ${status}, ${error}`;
}

/**
 * The pause when the retries of a transport fault are exhausted (issue #26, Q2). Its answers are parsed by
 * parseTransportAnswer in src/input.ts, and its widget and options derive from these constants.
 */
export const TRANSPORT_RETRY_AGAIN = "Retry again";
export const TRANSPORT_STOP = "Stop the run";
export const TRANSPORT_ANSWERS = { retry: "r", stop: "s" } as const;
export const transportPrompt = `${TRANSPORT_ANSWERS.retry} = retry again; ${TRANSPORT_ANSWERS.stop} = stop the run > `;
export function transportOptionDescriptions(): Readonly<{ retry: string; stop: string }> {
  return {
    retry: "the call is made again, with another full set of retries and the waits between them starting again from the shortest.",
    stop: "the run ends here, and no further attempt is made.",
  };
}
/** A retry of the program after a transport fault, as the page and conversation.md show it. */
export function transportRetryLine(agent: Agent, attempt: number, of: number, delaySeconds: number, fault: string): string {
  return `${roleAndAgent(agent)}: connection lost, retry ${attempt} of ${of} in ${delaySeconds} s (${fault})`;
}
/** The accessible name of the determinate indicator while the program waits for a usage limit to lift (issue #68). */
export const USAGE_LIMIT_WAITING_LABEL = "Waiting for the usage limit to lift";
/** The names of the Agent SDK's rateLimitType values (issue #68). */
const LIMIT_NAMES: Readonly<Record<string, string>> = {
  five_hour: "five-hour session limit",
  seven_day: "weekly limit",
  seven_day_opus: "weekly Opus limit",
  seven_day_sonnet: "weekly Sonnet limit",
  seven_day_overage_included: "weekly limit (overage included)",
  overage: "overage limit",
  /** Issue #233: a Codex turn refused with 429 Too Many Requests. */
  [CODEX_RATE_LIMIT_TYPE]: "rate limit (429 Too Many Requests)",
  /** Issue #251: a Codex model at capacity or overloaded, a Codex usage limit, and a Codex quota. */
  [CODEX_CAPACITY_TYPE]: "capacity limit (the model is at capacity)",
  [CODEX_USAGE_LIMIT_TYPE]: "usage limit",
  [CODEX_QUOTA_TYPE]: "quota",
};
/** The name of a usage limit by the Agent SDK's rateLimitType (issue #68); an unknown or missing type is "usage limit". */
export function limitName(limitType: string | null): string {
  return (limitType !== null && Object.hasOwn(LIMIT_NAMES, limitType) ? LIMIT_NAMES[limitType] : undefined) ?? "usage limit";
}
/** An instant in UTC to the minute, as the wait lines name it: 2026-09-30 08:11 UTC. */
export function utcMinute(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}
/** The interval of the tries at a usage limit with no known end, in words (issue #170). */
const RETRY_INTERVAL_TEXT = `${USAGE_LIMIT_RETRY_SECONDS / 60} minutes`;
/**
 * Issue #264: the clause naming the zone Interloq assumed for a time the agent stated with no zone, and why; nothing
 * where the reset named its zone or was an instant.
 */
function assumedZoneClause(agent: Agent, zone: string | null): string {
  return zone === null ? "" : `; ${theRoleAndAgent(agent)} stated the time with no time zone, and Interloq read it in ${assumedZoneText(agent, zone)}`;
}
/** Issue #264 (W3-R2-S18-1): the inline form of the clause, after a time that has passed; nothing with no zone assumed. */
function readInClause(agent: Agent, zone: string | null): string {
  return zone === null ? "" : `, read in ${assumedZoneText(agent, zone)}`;
}
/** The zone Interloq assumed and why, stated once for both forms of the clause. */
function assumedZoneText(agent: Agent, zone: string): string {
  return `${zone}, the local time zone of the container the command-line program of ${theRoleAndAgent(agent)} runs in, where it writes its times`;
}
/**
 * The start of a wait for a usage limit, as the page and conversation.md show it (issue #68), by what the wait rests on
 * (issue #170): a stated reset; a stated reset already past, tried again a minute later; or no end Interloq could read,
 * tried every 5 minutes. Only a stated reset is said to end the limit. Issue #264: a time read in an assumed zone names
 * the zone and why, and a wait with no end read quotes the refusal's `message` (none where the caller has none) and
 * says its message did not match a form Interloq reads, never that there is no stated end; one whose stated time has
 * passed names that time as passed (W2-R1-2).
 */
export function usageLimitWaitLine(agent: Agent, limitType: string | null, basis: LimitWaitBasis, untilMs: number, message: string | null): string {
  const reached = `${roleAndAgent(agent)}: ${limitName(limitType)} reached`;
  switch (basis.kind) {
    case "reset":
      return `${reached}; Interloq waits until ${utcMinute(untilMs)}, then continues${assumedZoneClause(agent, basis.assumedZone)}`;
    case "pastReset":
      return `${reached}; its stated reset, ${utcMinute(basis.namedMs)}, has already passed; Interloq tries again at ${utcMinute(untilMs)}${assumedZoneClause(agent, basis.assumedZone)}`;
    case "noKnownEnd": {
      if (basis.passed !== null)
        return `${reached}; the time it named to try again, ${utcMinute(basis.passed.namedMs)}, has passed${readInClause(agent, basis.passed.assumedZone)}, so Interloq does not know when the limit ends. Interloq makes try ${basis.attempt} at ${utcMinute(untilMs)}, and tries every ${RETRY_INTERVAL_TEXT} until ${theRoleAndAgent(agent)} accepts a request`;
      const quoted = message === null ? "" : `: "${message}"`;
      return `${reached}; its message did not match a form Interloq reads, so Interloq does not know when the limit ends${quoted}. Interloq makes try ${basis.attempt} at ${utcMinute(untilMs)}, and tries every ${RETRY_INTERVAL_TEXT} until ${theRoleAndAgent(agent)} accepts a request`;
    }
  }
}
/** Issue #264 (W2-R1-2): whether a wait's own line quotes the refusal, so its separate refusal line is not said. */
export function waitLineQuotesRefusal(basis: LimitWaitBasis): boolean {
  return basis.kind === "noKnownEnd" && basis.passed === null;
}
/**
 * Issue #264: the one line of a run of refusals of the same limit, from its second refusal on, replaced in place at
 * every refusal: how many, from when to when, and the next try.
 */
export function limitRefusalsLine(agent: Agent, limitType: string | null, count: number, firstMs: number, latestMs: number, untilMs: number): string {
  return `${roleAndAgent(agent)}: ${limitName(limitType)}; the request was refused ${count} times, from ${utcMinute(firstMs)} to ${utcMinute(latestMs)}, the latest try at ${utcMinute(latestMs)}; next try at ${utcMinute(untilMs)}`;
}
/** Issue #264: the accessible name of the dashboard's notice of a long wait for a usage limit. */
export const LONG_WAIT_NOTICE_LABEL = "Long wait for a usage limit";
/** Issue #264: when a long wait ends and how far off that is from the refusal; the run waits by itself and asks nothing. */
export function longWaitEndText(agent: Agent, limitType: string | null, fromMs: number, untilMs: number): string {
  return `The ${limitName(limitType)} of ${theRoleAndAgent(agent)} ends at ${utcMinute(untilMs)}, ${longDurationText(untilMs - fromMs)} after ${theRoleAndAgent(agent)} refused the request; the run waits until then by itself and asks you nothing.`;
}
/** A long span in days, hours and minutes, the largest two units that are not zero. */
function longDurationText(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  const units = [
    [Math.floor(minutes / 1440), "day"],
    [Math.floor((minutes % 1440) / 60), "hour"],
    [minutes % 60, "minute"],
  ] as const;
  const shown = units.filter(([n]) => n > 0).slice(0, 2).map(([n, unit]) => `${n} ${unit}${n === 1 ? "" : "s"}`);
  return shown.length === 0 ? "less than a minute" : shown.join(" ");
}
/** Issue #264: what ends a long wait at once: credits bought at the refusal's address, then Try again now. */
export function longWaitCreditsText(url: string | null): string {
  return url === null
    ? `Pressing "${END_WAIT_LABEL}" makes the request again at once; it succeeds only once the limit has lifted.`
    : `Buying credits at ${url} and then pressing "${END_WAIT_LABEL}" ends the wait at once.`;
}
/** Issue #264: what Stop task does during a long wait, by the run's mode. */
export function longWaitStopText(mode: RunMode): string {
  switch (mode) {
    case "implementation":
      return "Stop task ends the run with exit code 130; the changes it has not committed stay uncommitted in the working tree and are not moved to a branch.";
    case "refinement":
      return "Stop task ends the run with exit code 130; a refinement run has changed no file of the project.";
  }
}
/** The end of a wait for a usage limit whose end was not stated (issue #170): a try, with no claim that the limit lifted. */
export function usageLimitTryingAgainLine(agent: Agent, limitType: string | null): string {
  return `${roleAndAgent(agent)}: trying again after the wait for the ${waitedLimitNoun(limitType)}`;
}
/**
 * The nouns of the limits a wait's end names by their own name (issues #233 and #251): every Codex limit type.
 */
const WAIT_END_NOUNS: Readonly<Record<string, string>> = Object.fromEntries(
  [CODEX_RATE_LIMIT_TYPE, CODEX_CAPACITY_TYPE, CODEX_USAGE_LIMIT_TYPE, CODEX_QUOTA_TYPE].map((t) => [t, limitName(t)]),
);
/** The noun of the limit a wait's end names: a type of `WAIT_END_NOUNS` by its name, every other "usage limit", so Claude Code's texts are unchanged. */
function waitedLimitNoun(limitType: string | null): string {
  return (limitType !== null && Object.hasOwn(WAIT_END_NOUNS, limitType) ? WAIT_END_NOUNS[limitType] : undefined) ?? "usage limit";
}
/** Issue #284: a line of the Codex CLI's output that is not an event, a defect of Interloq's reader, never Codex's refusal. */
export const UNREADABLE_EVENT_TEXT = "Interloq could not read a line of the Codex CLI's output as an event.";

/** The transport fault of a turn with an unreadable line: the line kept at `kept`, or null where it could not be written. */
export const unreadableEventFault = (kept: string | null): string =>
  `${UNREADABLE_EVENT_TEXT} ${kept === null ? "The line could not be kept in the run's records." : `The line is kept in ${kept}.`}`;

/** Issue #233 and #251: the failure an agent's adapter recorded for a request refused for a limit, said and written before the wait's line. */
export function limitRefusalLine(agent: Agent, message: string): string {
  return `${roleAndAgent(agent)} refused the request: ${message}`;
}
/**
 * Issue #215: the text of the control beside a wait's countdown. It asserts only that the wait ends and the request is
 * made again, never that a limit has lifted or that a connection is back.
 */
export const END_WAIT_LABEL = "Try again now";
/** Issue #215: the wait the developer ended early, by what it waited for. */
export type WaitSubject =
  | Readonly<{ kind: "usageLimit"; agent: Agent; limitType: string | null }>
  | Readonly<{ kind: "retry"; agent: Agent }>
  | Readonly<{ kind: "network"; agent: Agent }>
  | Readonly<{ kind: "tracker"; tracker: string; what: string }>;
/** Issue #215: the line said and written when the developer ends a wait: who ended it, and that the request is made again now; no claim that a limit lifted. */
export function waitEndedLine(subject: WaitSubject): string {
  switch (subject.kind) {
    case "usageLimit":
      return `You ended the wait for the ${waitedLimitNoun(subject.limitType)} of ${theRoleAndAgent(subject.agent)}; Interloq is trying the request again now`;
    case "retry":
      return `You ended the wait before the next try to reach ${theRoleAndAgent(subject.agent)}; Interloq is trying the request again now`;
    case "network":
      return `You ended the wait for the network to reach ${theRoleAndAgent(subject.agent)}; Interloq is trying the request again now`;
    case "tracker":
      return `You ended the wait before the next try of ${subject.tracker} while ${subject.what}; Interloq is trying the request again now`;
  }
}
/** Issue #215: the refusals of a request to end a wait, shown in the run's tab. */
export const WAIT_NOT_WAITING_TEXT = "That run is not waiting.";
export const WAIT_ALREADY_ENDED_TEXT = "That wait has already ended.";
/** Issue #184: a background try of a request whose retries are used up, while the developer answers the agreed questions. */
export function backgroundRetryLine(agent: Agent, what: string, count: number, seconds: number): string {
  return `${roleAndAgent(agent)} could not be reached for ${what}; trying again in the background every ${durationText(seconds * 1000)} while you answer, try ${count}`;
}
/**
 * Issue #201: a try for an unreachable network after the retries are used up, as the page and conversation.md show it:
 * the code that shows no answer was reached, the try counted from 1, and its wait; no bound, since there is none.
 */
export function networkRetryLine(agent: Agent, what: string, code: NetworkCode, attempt: number, delaySeconds: number): string {
  return `${roleAndAgent(agent)} could not be reached for ${what}: the network is unreachable (${code}); try ${attempt} in ${durationText(delaySeconds * 1000)}. Interloq keeps trying and continues by itself once ${theRoleAndAgent(agent)} answers; nothing is asked.`;
}
/** The end of a wait for a usage limit (issue #68). */
export function usageLimitLiftedLine(agent: Agent, limitType: string | null, waitedMs: number): string {
  return `${roleAndAgent(agent)}: the ${waitedLimitNoun(limitType)} has lifted after ${durationText(waitedMs)}; continuing`;
}
/**
 * The page's activity line during a wait for a usage limit (issue #68): what is waited for and until when, by what the
 * wait rests on (issue #170).
 */
export function usageLimitActivity(limitType: string | null, basis: LimitWaitBasis, untilMs: number): string {
  switch (basis.kind) {
    case "reset":
      return `${limitName(limitType)} reached — waiting until ${utcMinute(untilMs)}`;
    case "pastReset":
      return `${limitName(limitType)} reached — its stated reset ${utcMinute(basis.namedMs)} has passed; trying again at ${utcMinute(untilMs)}`;
    case "noKnownEnd":
      if (basis.passed !== null) return `${limitName(limitType)} reached, the time it named, ${utcMinute(basis.passed.namedMs)}, has passed — try ${basis.attempt} at ${utcMinute(untilMs)}, every ${RETRY_INTERVAL_TEXT}`;
      return `${limitName(limitType)} reached, no time read from its message — try ${basis.attempt} at ${utcMinute(untilMs)}, every ${RETRY_INTERVAL_TEXT}`;
  }
}
/** The time remaining of a wait whose end is known, beside its indicator on the page: a usage limit's (issue #68), a retry's (issue #63). */
export function remainingTime(remainingMs: number): string {
  return `${durationText(remainingMs)} left`;
}
/** A call that succeeded after a retry. */
export function transportRecoveredLine(agent: Agent): string {
  return `${roleAndAgent(agent)}: connection restored`;
}
/**
 * The question of the pause when the retries are exhausted (S52, W5-R1-1): the agent and the kind of call, both chosen
 * by the program. The attempts and the fault, whose length the program does not choose, are in its details.
 */
export function transportExhaustedQuestion(agent: Agent, what: string): string {
  return `${roleAndAgent(agent)} could not be reached for ${what}; the attempts and the last error are shown under "${attachedHeading("fault")}". Interloq keeps trying meanwhile. Do you want Interloq to retry again at once with a full set of retries, or to stop the run?`;
}
/**
 * The exhaustion pause's details (S52, P6-R1-1): the attempts in the program's words, and the last fault. The fault is
 * text of the SDK or the CLI, not Markdown, so it is shown literally, as a tool's input is (S45, S48).
 */
export function transportDetails(attempts: number, fault: string): readonly Block[] {
  const shown = shownValue(fault);
  const lead = `Interloq tried ${attempts} ${attempts === 1 ? "time" : "times"}, waiting longer before each new attempt. The last error, as reported:`;
  const note: readonly Block[] = shown.kind === "escaped" ? [{ kind: "paragraph", pieces: escapedNotePieces("") }] : [];
  const fault_: readonly Block[] =
    shown.kind === "phrase"
      ? [{ kind: "paragraph", pieces: [plainPiece(`${lead} ${shown.text}`)] }]
      : shown.text.includes("\n")
        ? [{ kind: "paragraph", pieces: [plainPiece(lead)] }, { kind: "code", text: shown.text }, ...note]
        : [{ kind: "paragraph", pieces: [plainPiece(`${lead} `), codePiece(shown.text), ...(shown.kind === "escaped" ? escapedNotePieces(" ") : [])] }];
  return fault_;
}
export function transportDecisionLine(answer: "retry" | "stop", agent: Agent, what: string): string {
  return `**User decision:** ${answer === "retry" ? "retry again" : "stop the run"} after ${theRoleAndAgent(agent)} could not be reached for ${what}.\n\n`;
}
/**
 * The warning of a Claude Code request whose cost, the growth of its session's running total, is more than the amount
 * set (issue #122). It is said and written to conversation.md; it asks nothing.
 */
export function costWarningLine(agent: ClaudeAgent, session: string | null, costUsd: number, thresholdUsd: number): string {
  const which = session === null ? `a request of ${theRoleAndAgent(agent)} without a session id` : `one request of ${theRoleAndAgent(agent)} in session ${session}`;
  return `Warning: ${which} cost $${costUsd.toFixed(2)}, more than the $${thresholdUsd.toFixed(2)} set by costWarningUsd. Each request re-sends its session's history, and a session that has grown too long is refused.`;
}

/**
 * Issue #162: the halt of an implementation run whose listed commands name npm scripts the project's package.json
 * lacks, or whose project has no package.json; the run did not start.
 */
export function checkCommandInvalidText(problems: readonly ManifestProblem[]): string {
  const lines = problems.map((problem) =>
    problem._tag === "MissingScript"
      ? `the command "${problem.command}" names the script "${problem.script}", which the project's package.json does not have`
      : `the command "${problem.command}" runs an npm script, and the project has no package.json at its top level`,
  );
  return `the commands of checkCommands and suiteCommand in the configuration (behavior 9) do not match the project: ${lines.join("; ")}. The run did not start; correct the configuration or the scripts and start it again`;
}

/**
 * The halt of a request of the implementer, or of a Claude Code reviewer, refused because its session's history was
 * too long (issue #122), its text naming the role and the agent from its `agent` argument.
 */
export function sessionTooLongText(agent: ClaudeAgent, message: string): string {
  return `${theRoleAndAgent(agent)} refused the request because its session's history was too long to accept (${message})`;
}

/**
 * Issue #158 (the user's decision Q1): the halt of every run in progress after an error the server could not trace
 * to one run, its record in conversation.md, the refusal of a start while the server ends, and the server's line
 * naming the runs whose halt it could not confirm in their records.
 */
export function serverFaultText(message: string): string {
  return `the server met an error it could not trace to one run (${message}). Every run in progress was halted and the server is ending; start it again with bin/ilcli web.`;
}
/**
 * Issue #193: how every halt-like ending reads in conversation.md: its word (`endedOutcome`, the source the page uses)
 * and its exit code in bold, then its text. Only the label is bold, since a halt's text can span several lines.
 */
function endingRecord(code: number, text: string): string {
  const word = endedOutcome(code);
  return `**${word.charAt(0).toUpperCase()}${word.slice(1)} (exit code ${code}):** ${text}\n`;
}
/** Issue #158: the server fault's record; since issue #193 in the form every halt's record has. */
export function serverFaultRecord(message: string): string {
  return endingRecord(1, `the server met an error it could not trace to one run (${message}), halted every run in progress and ended.`);
}
/** Issue #193: a halt's record in conversation.md; `reason` is the text the page shows after `HALTED: `. */
export function haltRecord(reason: string): string {
  return endingRecord(1, reason);
}
/** Issue #185: the record of a run that got no answer within the wait; `text` is the one the page shows. */
export function abandonedRecord(text: string): string {
  return endingRecord(ABANDONED_EXIT_CODE, text);
}
/** Issue #193 (requirements Q2): the record of a run ended by a defect, an error of Interloq that is not a typed error. */
export function defectRecord(message: string): string {
  return endingRecord(1, defectText(message));
}
/** Issue #44: the text of a defect's halt, which its record carries and the page shows as the halt's reason. */
export function defectText(message: string): string {
  return `an internal error of Interloq ended the run (${message}).`;
}
export const serverEndingText = "the server is ending after an error it could not trace to one run; start it again with bin/ilcli web";
export function unrecordedHaltLine(ids: readonly number[]): string {
  return `Interloq: the halt of run${ids.length === 1 ? "" : "s"} ${ids.join(", ")} could not be confirmed in ${ids.length === 1 ? "its records" : "their records"}; each was published to the page as ended with code 1.`;
}

/** The halt of AgentUnreachable. */
export function agentUnreachableText(agent: Agent, attempts: number, lastFault: string): string {
  return `${roleAndAgent(agent)} could not be reached after ${attempts} attempts: ${lastFault}. The records are preserved.`;
}

/** What a retried planning call is, as the exhaustion pause names it. */
export function transportWhat(purpose: "planning" | "clarification" | "context" | "review"): string {
  return purpose === "clarification" ? "a clarification turn" : purpose === "context" ? "the explanation of a question" : purpose === "review" ? "a review turn" : "a planning call";
}
/** What a retried Codex turn is, as the exhaustion pause names it: its pass, check or review (work review 4 of issue #216). */
export function transportReviewWhat(heading: string, pass: PassNoun): string {
  return `the ${pass} in ${heading}`;
}

/**
 * Issue #276 (the developer's scope decision of 8 Dec 2026): the sentence every prompt to a Claude Code reviewer begins
 * with, since the review prompts still name Codex as the reviewer.
 */
export const CLAUDE_REVIEWER_ROLE = "In this run you take the place of Codex, the reviewing agent: every instruction addressed to Codex is addressed to you.";
/** Issue #276: why a Claude Code reviewer's call never decides: its permission callback denies every request without asking. */
export const REVIEWER_DECIDES_NOTHING = `A turn of ${theRoleAndAgent("claudeReviewer")} asks no question and takes no decision.`;

/** What a retried execution call is, as the exhaustion pause names it. */
export const TRANSPORT_WHAT_EXECUTION = "the implementation";
/**
 * The prompt of a resumed execution call after a transport fault (issue #26, Q4): the session continues where it was, and
 * the steps are reported with report_step as before.
 */
/**
 * The SDK's timeout of the two hooks that wait for an execution call's background commands (issue #154), in seconds.
 * It is not a limit on how long a command may run: when the adapter's own bound of one wait, a little shorter, passes,
 * the hook answers that the command still runs and the next end of the turn waits again. Whether the bundled CLI
 * honors a hook timeout this long is unproven until the developer runs prototypes/proto-background.ts.
 */
export const BACKGROUND_HOOK_TIMEOUT_SECONDS = 600;
/** The adapter's bound of one wait for background commands (issue #154), shorter than the hooks' timeout. */
export const BACKGROUND_WAIT_BOUND_MS = (BACKGROUND_HOOK_TIMEOUT_SECONDS - 30) * 1000;
const commandList = (names: readonly string[]): string => names.join("; ");
/** What Claude Code is told when one wait's bound passes with a background command still running (issue #154). */
export function stillRunningText(names: readonly string[]): string {
  return `A command or watch you started is still running: ${commandList(names)}. You may ${READ_AND_SEARCH_ONLY}. When nothing is left to do but wait, end your turn again: ${KEEPS_SESSION_OPEN}.`;
}
/** The question of an execution call that the SDK ended while a background command was still running (issue #154). */
export function backgroundKilledText(names: readonly string[]): string {
  return `The execution call ended while a command or watch ${IMPLEMENTER} had started was still running, so its result is lost: ${commandList(names)}.`;
}
/** The line said on the page while an execution call waits for its background commands (issue #154). */
export function backgroundWaitLine(names: readonly string[]): string {
  return `Waiting for a command or watch ${IMPLEMENTER} started: ${commandList(names)}`;
}
/** The line said on the page when the background commands an execution call waited for have ended (issue #154). */
export function backgroundEndedLine(ends: readonly NamedEnd[]): string {
  return `The command or watch ended: ${ends.map(({ end, name }) => `${name} ${end.status}`).join("; ")}`;
}
/** The line said on the page when one wait's bound passes and the command still runs (issue #154). */
export function backgroundStillRunningLine(names: readonly string[]): string {
  return `A command or watch ${IMPLEMENTER} started is still running: ${commandList(names)}; Interloq goes on waiting.`;
}
/** The reason given to Claude Code when the wait for its background commands ends (issue #154, decision Q1). */
export function backgroundEndedText(ends: readonly NamedEnd[]): string {
  const lines = ends.map(({ end, name }) => `- ${name}: ${end.status}; its output is in ${end.outputFile}; ${end.summary.trim() === "" ? "no summary" : `summary: ${end.summary}`}`);
  return `The command or watch you started has ended:\n${lines.join("\n")}\nRead the output file, then continue the step and call the tool ${REPORT_STEP_TOOL_NAME} and return the status report as before.`;
}
/** The denial of a status report returned while a background command Claude Code started is still running (issue #154). */
export const REPORT_WHILE_RUNNING_DENIED = `Interloq did not accept your status report: ${NO_REPORT_WHILE_RUNNING}, since its result would be lost.`;
/**
 * The prompt that continues an execution phase's session after a report with status continuing (issue #154, decision
 * Q2): the work left, as Claude Code reported it, and the instruction to go on with it without asking the user.
 */
export function executionContinuingPrompt(remainingWork: string): string {
  return `Your status report said that work remains and that there is nothing for the user to decide. Interloq asked the user nothing: continue with the remaining steps of the plan in this session. The remaining work, as you reported it: ${remainingWork.trim() === "" ? "not reported" : remainingWork}
Call the tool ${REPORT_STEP_TOOL_NAME} as before when a step begins and when it is done. ${resumeStepSentence} Return the status report at the end.`;
}
/** The line said on the page and written to conversation.md when an execution call ends with status continuing (issue #154). */
export function continuingLine(label: string, remainingWork: string): string {
  return `${label} ended a turn with work remaining and nothing for you to decide; Interloq told ${IMPLEMENTER} to continue. Remaining work: ${remainingWork.trim() === "" ? "not reported" : remainingWork}`;
}
export const executionContinuePrompt = `This execution phase was interrupted: the connection to the model dropped, the Claude Code process ended, or a usage limit was waited out. The work done so far is in the project, and the steps you reported so far are recorded. Continue from where you were: call the tool ${REPORT_STEP_TOOL_NAME} as before when a step begins and when it is done, and return the status report at the end.`;

/** The program's retry on the page's activity line, after the agent's name: a count of attempts, not progress. */
export function retryActivity(attempt: number, of: number, fault: string): string {
  return `connection lost, retry ${attempt} of ${of} (${fault})`;
}
/**
 * Issue #201: a wait for an unreachable network on the page's activity line, after the agent's name: what is waited for
 * and the try, never an end.
 */
export function networkRetryActivity(code: NetworkCode, attempt: number): string {
  return `network unreachable (${code}), waiting for it to return; try ${attempt}`;
}
/** The SDK's own reconnection on the page's activity line, after the call's label. */
export function reconnectingActivity(attempt: number | null, of: number | null, detail: string): string {
  const count = attempt === null ? "" : of === null ? ` ${attempt}` : ` ${attempt} of ${of}`;
  return `reconnecting${count} (${detail})`;
}

/** The text of a thrown value in a failure message: its text, with its code where the text does not name it (W1-R1-2). */
export function thrownText(text: string, code: string | null): string {
  if (code === null || text.includes(code)) return text === "" ? "the call failed without a message" : text;
  return text === "" ? code : `${text} (${code})`;
}

// ---- the one presentation of a question (S5–S8, issues #46, #57, #59) -----------------------------------------------

/** The heading of every question the user is asked: its number in the run, one sequence whatever produced it (issue #46). */
export function questionTitle(n: number): string {
  return `Question ${n}`;
}
/** The note beside a context paragraph that the program wrote itself (S7, S10). */
export const CONTEXT_BY_PROGRAM = "written by Interloq";
/**
 * Where a question came from, in ordinary words (S5): the subdued line under its heading. A question inside decision k
 * says that it belongs to the analysis the user asked for, and why it is asked (issue #57).
 */
export function originLine(origin: QuestionOrigin, decision: number | null): string {
  const within =
    decision === null
      ? ""
      : ` This question belongs to Decision ${decision}, the analysis you asked for with "${HELP_ME_DECIDE}": ${IMPLEMENTER} cannot work out the arguments for and against an option whose meaning is undetermined, so it asks you first. The analysis follows once you have answered.`;
  return `${originText(origin)}.${within}`;
}
const originText = (origin: QuestionOrigin): string => {
  switch (origin.kind) {
    case "clarification":
      return `One of the questions ${IMPLEMENTER} and ${REVIEWER} agreed to ask you before the plan is written`;
    case "followUp":
      return `A further question ${IMPLEMENTER} asks you while it clarifies the task`;
    case "reply":
      return `${IMPLEMENTER_AT_START} waits for your reply while it clarifies the task`;
    case "planner":
      return `Asked by ${IMPLEMENTER} during ${origin.heading}`;
    case "relayed":
      return `Asked by ${IMPLEMENTER} while it carries out the plan`;
    case "permission":
      return `${IMPLEMENTER_AT_START} asks for permission while it carries out the plan`;
    case "pause":
      return origin.pause === "idle"
        ? `Asked because the ${origin.pass} in ${origin.heading} is not making progress`
        : `Asked because ${IMPLEMENTER} and ${REVIEWER} disagree during ${origin.heading}`;
    case "limit":
      return `Asked because ${origin.heading} has used all its rounds of ${origin.pass}`;
    case "unchanged":
      return `Asked because ${IMPLEMENTER} accepted points of the ${origin.pass} in ${origin.heading} but did not change the file`;
    case "transport":
      return `Asked because ${theRoleAndAgent(origin.agent)} could not be reached`;
    case "tracker":
      return `Asked because the ${origin.tracker} issue tracker could not be reached`;
    case "suiteStopped":
      return "Asked because the whole suite was stopped before it finished";
  }
};

/** The subject of a decision in user-decisions.md and conversation.md, records the agents read: the ids, never the displayed number. */
export function recordSubject(origin: QuestionOrigin, question: string): string {
  const text = question.replace(/\s+/g, " ");
  switch (origin.kind) {
    case "pause":
      return pauseSubject(origin);
    case "planner":
    case "relayed":
      return `question from ${IMPLEMENTER}: ${text}`;
    case "clarification":
    case "followUp":
      return `question ${origin.id}: ${text}`;
    default:
      return text;
  }
}
export const pauseSubject = (p: PauseOrigin): string => {
  switch (p.pause) {
    case "reraised":
      return `issue ${p.id}, raised again after ${IMPLEMENTER} did not accept it in full`;
    case "secondClarification":
      return `issue ${p.id}, for which one clarification exchange did not produce a disposition`;
    case "disputedSelfCorrection":
      return `the accepted correction for ${p.id}, which ${IMPLEMENTER} now considers wrong`;
    case "reversal":
      return `issue ${p.id} against the accepted correction for ${p.reverses}`;
    case "repeatedUnderNewId":
      return `issue ${p.id}, a repetition of issue ${p.repeats}`;
    case "authorityResolution":
      return `issue ${p.id}, whose resolution of both concerns would change what only the user may change`;
    case "idle":
      return idleSubject(p.idle);
  }
};

/**
 * The question of a disputed pause whose disagreement Claude Code marked as about what the task requires (issue #156),
 * its interrogative sentence last; its options are Codex's position and Claude Code's, as in every disputed pause.
 */
export const TASK_DISPUTE_QUESTION =
  `${REVIEWER_AT_START} and ${IMPLEMENTER} read the task differently on this point: the first option follows ${REVIEWER}'s reading and the second ${IMPLEMENTER}'s. Which reading of the task do you want the work to follow?`;
/** The question a pause of behaviour 7 asks, its interrogative sentence last (issue #34). */
export function pauseQuestion(p: PauseOrigin, pass: PassNoun): string {
  switch (p.pause) {
    case "reraised":
    case "secondClarification":
    case "reversal":
    case "repeatedUnderNewId":
      return `${REVIEWER_AT_START} has raised a point that ${IMPLEMENTER} does not accept in full. Which outcome do you want?`;
    case "disputedSelfCorrection":
      return `${IMPLEMENTER_AT_START} now considers wrong a correction it made earlier for a point that ${REVIEWER} raised. Do you want the correction to stay or to be withdrawn?`;
    case "authorityResolution":
      return "A change that meets both concerns would change a requirement, a decision of yours or a decided behavior of the program, which only you may change. Which outcome do you want?";
    case "idle":
      return `${IMPLEMENTER_AT_START} has accepted no point of the ${pass} ${p.idle === 1 ? "in the last cycle" : `in ${p.idle} cycles in a row`}. The ${pass} goes on meanwhile; your answer applies when the current cycle ends. What do you want ${IMPLEMENTER} and ${REVIEWER} to do about the points that led to no change?`;
  }
}
/** The heading of a question's context on the page (issue #137), the name issue #133 gives the same field on the decision page. */
export const CONTEXT_HEADING = "Technical Context";
/** The heading of a question's attached material, named by what it holds (issue #137, Q1): the one source of each heading. */
export function attachedHeading(kind: AttachedKind): string {
  switch (kind) {
    case "reason":
      return "Why You're Being Asked This";
    case "request":
      return `What the ${ROLE_DISPLAY.implementer.name} Would Do`;
    case "reviewFacts":
      return "What Happened in the Review";
    case "fault":
      return "Why the Agent Could Not Be Reached";
    case "suiteStop":
      return "Why the Suite Was Stopped";
  }
}
/** An agreed question's default, as its option's description marks it (S18). */
export function defaultMarked(description: string): string {
  return description.trim() === "" ? "(the default)" : `${description} (the default)`;
}
/** Issue #138: the heading in conversation.md above the summary a clarification ends with, which the program writes to requirements.md. */
export const SUMMARY_WRITTEN_HEADING = `Requirements written from the summary of ${IMPLEMENTER}`;
/** The question of a clarification turn that asks no particular question: its context is Claude Code's message. */
export const REPLY_QUESTION = `What do you want to reply to ${IMPLEMENTER}?`;

// ---- an execution call whose Claude Code process ended, its retries used up (issue #157) ----------------------------

/** A step as the texts of a process ending name it. */
export type NamedStep = Readonly<{ id: string; label: string }>;
/** How the process ended, in words. */
export function processEndText(end: ProcessEnd): string {
  switch (end.kind) {
    case "signal":
      return `killed by signal ${end.signal}`;
    case "exit":
      return `exited with code ${end.code}`;
  }
}
/** The outcome's question: what ended the call, true whatever ended the attempts before the last. */
export function processEndedQuestion(end: ProcessEnd, attempts: number): string {
  return `The process of ${theRoleAndAgent("claude")} ${processEndText(end)} on the last of ${attempts} attempts, before it wrote a status report.`;
}
/** A step on one line: its id and its label, the label's line breaks and runs of whitespace one space. */
const stepOnOneLine = (step: NamedStep): string => `${step.id} (${step.label.replace(/\s+/g, " ").trim()})`;
const STEPS_DONE = "Steps recorded as done:";
const STEPS_UNFINISHED = "Steps left unfinished:";
const NO_STEP_DONE = "No step was recorded as done.";
const NO_STEP_UNFINISHED = "No step was left unfinished.";
/** The outcome's summary: the steps recorded as done. */
export function processEndedSummary(done: readonly NamedStep[]): string {
  return done.length === 0 ? NO_STEP_DONE : `${STEPS_DONE} ${done.map(stepOnOneLine).join(", ")}.`;
}
/** The outcome's remaining work: the steps left unfinished. */
export function processEndedRemaining(unfinished: readonly NamedStep[]): string {
  return unfinished.length === 0 ? NO_STEP_UNFINISHED : `${STEPS_UNFINISHED} ${unfinished.map(stepOnOneLine).join(", ")}.`;
}

/** The opening sentence of the program's own context paragraphs: what Interloq and the two agents are. */
export const INTERLOQ_SENTENCE =
  `Interloq, the orchestrator that runs this task, starts two AI agents in this project and passes their work between them: ${theRoleAndAgent(`claude`)} writes the plan and carries it out, and ${REVIEWER} (Codex or Claude Code, as configured) checks each document and the finished work.`;
/**
 * The program's context of a disputed pause whose disagreement Claude Code marked as about what the task requires
 * (issue #156): it states that the disagreement is a reading of the task, not the wording of a question.
 */
export function taskDisputeContext(heading: string): string {
  return `${INTERLOQ_SENTENCE} During ${heading}, ${REVIEWER} reviews the questions, or the explanations of their terms, that Interloq will put to you, and ${IMPLEMENTER} answers each point. On this point the two agents read the task differently, and ${IMPLEMENTER} marked the disagreement as one about what the task requires rather than about how a question is worded. Interloq asks you which reading the work should follow, because what the task requires is yours to decide and you can settle it in a line.`;
}
/**
 * The facts a context call is given for a disputed pause whose disagreement Claude Code marked (issue #156, W1-R1-1):
 * what its context paragraph must state.
 */
export const TASK_DISPUTE_CONTEXT_FACTS =
  "Claude Code marked this disagreement as one about what the task requires, not about how a question to the user is worded. Your context paragraph must say so, and must say that the question asks which reading of the task the work should follow: Codex's, the first option, or Claude Code's, the second.";
/**
 * The fixed context paragraph of a question the program composes (S7, S10): the components, what they do, where they
 * are, when they act and why, filled in with the facts of the case; shown as written by the program.
 */
export function fallbackContext(origin: QuestionOrigin): string {
  const interloq = INTERLOQ_SENTENCE;
  switch (origin.kind) {
    case "clarification":
    case "followUp":
      return `${interloq} Before the plan is written, ${IMPLEMENTER} asks you questions in a conversation, so that the plan follows your decisions and not its own assumptions.`;
    case "reply":
      return `${interloq} Before the plan is written, ${IMPLEMENTER} clarifies the task with you in a conversation.`;
    case "planner":
      return `${interloq} While ${IMPLEMENTER} writes or revises a document during ${origin.heading}, it may find a decision that only you can make. It asks you here rather than deciding on an assumption, so that the plan follows your choice.`;
    case "relayed":
      return `${interloq} While ${IMPLEMENTER} carries out the plan, changing the project's files, it may need a decision it cannot take on its own. It stops and asks you, and the plan is revised and reviewed with your answer before the work continues.`;
    case "permission":
      return `${interloq} While ${IMPLEMENTER} carries out the plan, it asks before it uses a tool that Interloq's permission settings do not allow on their own: here ${origin.tool}, with the input shown below. If you allow it, the tool runs in this project; if not, ${IMPLEMENTER} is told so and continues without it. The question protects the project from an action you did not intend.`;
    case "pause":
      return origin.pause === "idle"
        ? `${interloq} During ${origin.heading}, ${REVIEWER} ${origin.pass}s a document in rounds and ${IMPLEMENTER} answers each point and amends the document. When the rounds stop making progress, Interloq halts the ${origin.pass} and asks you how to continue, so that the agents do not go round in circles at your cost.`
        : `${interloq} During ${origin.heading}, ${REVIEWER} ${origin.pass}s a document in rounds, and ${IMPLEMENTER} accepts, rejects or questions each point it raises. When the two keep disagreeing about a point, Interloq stops the ${origin.pass} and asks you to settle it, so that the document follows your judgment rather than whichever agent insists longer.`;
    case "limit":
      return `${interloq} During ${origin.heading}, ${REVIEWER} ${origin.pass}s a document in rounds until it raises no further point; the configuration allows ${origin.limit} rounds. They are used up without agreement, so Interloq asks you whether to continue, accept the document as it is, or stop, because further rounds take time and cost money.`;
    case "unchanged":
      return `${interloq} During ${origin.heading}, ${IMPLEMENTER} accepted points ${origin.accepted.join(", ")} of ${REVIEWER}'s ${origin.pass} but did not change ${origin.fileLabel}, ${fileUnder(origin.pass)}, even after being told so. Interloq asks you how to continue, because an accepted point that changes nothing would otherwise be ${origin.pass}ed again and again.`;
    case "transport":
      return `${interloq} Every call to an agent goes over the network. ${roleAndAgent(origin.agent)} could not be reached for ${origin.what} after ${origin.attempts} attempts; the last error is shown below. Interloq waited and tried again automatically. It now asks you whether to try again or stop the run; the run's records are kept either way.`;
    case "tracker":
      return `Interloq reads and updates this run's item in the project's issue tracker, ${origin.tracker}, at the start and at the end of a run. The request failed while ${origin.what} after ${origin.attempts} attempts, with waits between them; the last error is shown below. Interloq now asks you whether to try again or stop the run; the run's records are kept either way. A repeated request reaches the same result as one that succeeded, because every request sets the full intended state of the item.`;
    case "suiteStopped":
      return `${INTERLOQ_SENTENCE} Before an implementation run can finish, Interloq runs the project's whole suite, ${origin.command}, itself. Suite run ${origin.suite} was stopped before it finished: ${origin.reason}. A stop by the suite's time limit, or a shell that could not start, is not a fault of the work, so the plan is not revised from it. Interloq runs the suite again once in a run without asking, and that repeat has been used, so it now asks you whether to run the suite again or stop the run; the run's records are kept either way.`;
  }
}

// ---- a pause's facts as prose (S11, issue #19) -------------------------------------------------------------------------

/** What Claude Code did with an issue, in words: a disposition's action, never its literal value. */
export function dispositionWords(action: "accepted" | "partially_accepted" | "rejected" | "no_change_needed" | "clarification_requested"): string {
  switch (action) {
    case "accepted":
      return "accepted it";
    case "partially_accepted":
      return "accepted it in part";
    case "rejected":
      return "rejected it";
    case "no_change_needed":
      return "found that no change was needed";
    case "clarification_requested":
      return `asked ${REVIEWER} to clarify it`;
  }
}
/** What Claude Code did to its own earlier work, in words. */
export function selfCorrectionWords(action: "accepted" | "plan_error" | "correction_disputed"): string {
  switch (action) {
    case "accepted":
      return "withdrew its earlier rejection and accepted the point";
    case "plan_error":
      return "corrected an error of its own";
    case "correction_disputed":
      return "said that its earlier correction was wrong";
  }
}
/** One earlier entry of an issue's history. */
export function reviewEntryLine(round: number, problem: string, action: string, rationale: string): string {
  return `In cycle ${round}, ${REVIEWER} raised it: ${problem.trim()} — ${IMPLEMENTER} ${action}: ${rationale.trim()}`;
}
export function selfCorrectionLine(round: number, action: string, rationale: string): string {
  return `In cycle ${round}, ${IMPLEMENTER} ${action}: ${rationale.trim()}`;
}
export function userDecisionLine(round: number, rationale: string): string {
  return `In cycle ${round}, you decided: ${rationale.trim()}`;
}
export const HISTORY_HEADING = "What happened to this point before:";
/** The paragraph of a pause's facts whose disagreement Claude Code marked (issue #156), after the lead. */
export const TASK_DISPUTE_FACT =
  `${IMPLEMENTER_AT_START} marked this disagreement as one about what the task requires, not about how a question is worded: ${REVIEWER}'s point and ${IMPLEMENTER}'s answer are two readings of the task.`;
/** Appended to an entry of an issue's history that Claude Code marked (issue #156). */
export const TASK_DISPUTE_ENTRY_MARK = `${IMPLEMENTER_AT_START} marked this as a disagreement about what the task requires.`;
/**
 * The heading of a question's history (issue #133, decision Q1): in conversation.md, and on the question page and the
 * decision page, where it heads a collapsed section of its own. Not HISTORY_HEADING, which heads an issue's history in a
 * pause's facts.
 */
export const QUESTION_HISTORY_HEADING = "History";
export const CODEX_SAYS = `${REVIEWER_AT_START} says:`;
/** Issue #38: an agent's concern apart from its remedy, as conversation.md and a pause's facts show them. */
export const positionLine = (concern: string, remedy: string): string => `Concern: ${concern.trim()} Remedy: ${remedy.trim()}`;
/** W1-R1-3 of issue #38: an agent's position named as that agent's, where the text around it does not say whose it is. */
export const reviewerPositionLine = (concern: string, remedy: string): string => `${REVIEWER_AT_START}'s position: ${positionLine(concern, remedy)}`;
export const plannerPositionLine = (concern: string, remedy: string): string => `${IMPLEMENTER_AT_START}'s position: ${positionLine(concern, remedy)}`;
export function claudeAnswers(action: string, rationale: string): string {
  return `${IMPLEMENTER_AT_START} ${action}: ${rationale.trim()}`;
}
/** The first sentence of each pause's facts. */
export function pauseLead(p: PauseOrigin): string {
  switch (p.pause) {
    case "reraised":
      return `${REVIEWER_AT_START} has raised issue ${p.id} again, although ${IMPLEMENTER} did not accept it in full.`;
    case "secondClarification":
      return `${IMPLEMENTER_AT_START} asks for a clarification of issue ${p.id} a second time; one exchange did not settle it.`;
    case "disputedSelfCorrection":
      return `${IMPLEMENTER_AT_START} now considers wrong the correction it made for issue ${p.id}.`;
    case "reversal":
      return `${REVIEWER_AT_START}'s issue ${p.id} asks to reverse the correction that was made for issue ${p.reverses}.`;
    case "repeatedUnderNewId":
      return `${REVIEWER_AT_START}'s issue ${p.id} repeats issue ${p.repeats}, which ${IMPLEMENTER} did not accept in full.`;
    case "authorityResolution":
      return `${IMPLEMENTER_AT_START} proposes, for issue ${p.id}, a change that meets both concerns but would change what only you may change.`;
    case "idle":
      return `${IMPLEMENTER_AT_START} accepted no issue ${p.idle === 1 ? "in the last cycle" : `in ${p.idle} cycles in a row`}.`;
  }
}
export function identicalFacts(fileLabel: string, round: number, seen: string): string {
  return identicalContentLine(fileLabel, round, seen).trim();
}
export const IDLE_ISSUES_HEADING = "The issues of the last cycle that led to no change:";

// ---- the context call (S9, decision Q1) -----------------------------------------------------------------------------

/** What a context call is given: the question the program composed, where it arises, and what the program records of it. */
export type ContextRequest = Readonly<{
  origin: QuestionOrigin;
  decision: number | null;
  question: readonly Piece[];
  options: readonly PieceOption[];
  /** What the question is about, as the program records it (a pause's facts, S11), as blocks; empty when none. */
  details: readonly Block[];
  /** The program's own explanations (of a tool's settings, S55), which the pieces of the details refer to. */
  explanations: readonly Explanation[];
  /** Further facts of the case in prose (the tool and its input, the counts), or "". */
  facts: string;
  /**
   * The program's own context of the question, shown, marked as the program's, where the context call cannot succeed
   * (issue #156, W1-R1-1); not given to the call.
   */
  fallback: readonly Block[];
  /**
   * The draft's own history, what led to the question, empty when none (issue #181, plan review issue P2-R1-1): given to
   * the call in its JSON to keep, rephrased, and shown unchanged where the call cannot succeed.
   */
  history: readonly Block[];
}>;
/** Whether the request holds a code piece with a ref, which the reply must keep (S9, KEEP_SUPPLIED_REFS). */
const suppliesRefs = (request: ContextRequest): boolean =>
  [...request.question, ...request.options.flatMap((o) => [...o.label, ...o.description]), ...request.details.flatMap((b) => (b.kind === "paragraph" ? b.pieces : b.kind === "list" ? b.items.flatMap((i) => i.pieces) : []))].some(
    (p) => p.code && p.ref !== "",
  );
/**
 * The call that writes the context paragraph of a question the program composed, and returns the whole question as
 * pieces (S9; decisions G-R1-1 and F1): a fresh session that may read the project and change nothing (S33), with the
 * rules of every question and the format of its text. It may rephrase the question, the options and the details; it
 * keeps the options in their positions and every literal value exactly, and the references the program supplied.
 * `contextValidation` in src/questionContext.ts checks the reply against the same clauses.
 */
/** The line before the question as data in a context call's prompt; the JSON follows it on the next line, to the end. */
export const CONTEXT_REQUEST_HEADING = "The question as Interloq wrote it, as data (question, options, details, history, explanations):";
export function contextPrompt(task: string, request: ContextRequest): string {
  const facts = request.facts.trim() === "" ? "" : `Facts for your understanding, not shown to the user:\n${request.facts}\n`;
  const question = JSON.stringify({ question: request.question, options: request.options, details: request.details, history: request.history, explanations: request.explanations });
  return `Interloq, the program that runs this task, is about to ask the user the question below. Write the context paragraph that the user reads before it, and return the whole question as pieces, with the explanations of the words a reader may not know. You may read the project to understand it; do not modify any file, do not use the AskUserQuestion tool, and do not answer the question.
${questionWritingRules()}
${QUESTION_TEXT_FORMAT}
Return in context your paragraph, which places the reader before he is asked. Return in history what happened before that led to the question, apart from the context, as the rules describe it: keep what the history given below says, rephrased if you wish, and add only what led to the question that it lacks; the history may be empty, and is an empty list only where the history given is empty and nothing led to the question. Return in question, options and details the question, its options and what the user is shown with it: you may rephrase their prose and divide it into pieces that refer to explanations, but keep what they say. ${KEEP_OPTIONS} ${KEEP_FIGURES}${isDisputedPause(request.origin) ? ` ${outcomeLabelsRule(request.options.length > 2)}` : ""} ${KEEP_LITERALS}${suppliesRefs(request) ? ` ${KEEP_SUPPLIED_REFS}` : ""} Return in explanations every explanation that a piece of your reply refers to.

The task of the run: ${task}

Where the question arises: ${originLine(request.origin, request.decision)}
${facts}
${CONTEXT_REQUEST_HEADING}
${question}`;
}
/** The fallback's note in conversation.md when no context could be written (S10): the question is shown with the program's paragraph. */
export function contextFallbackNote(reason: string): string {
  return `**Context written by Interloq:** the explanation of the next question could not be written (${reason}); it is shown with the program's own paragraph.\n\n`;
}

/** The facts of the transport pause a context call is given (S12). */
export function transportFacts(agent: Agent, what: string, attempts: number, fault: string): string {
  return `${roleAndAgent(agent)} could not be reached for ${what} after ${attempts} attempts; the last error was: ${fault}. Interloq waited between the attempts, each time twice as long as before. Retry again makes another full set of attempts; Stop the run ends the run and keeps its records.`;
}

/** The facts of a relayed question without the shape that a context call is given (S14, Q2): the plan being carried out. */
export function relayedFacts(root: RunRoot, plan: string | null): string {
  return `Claude Code asked this question while it carried out the plan, and waits for the answer; the plan is revised and reviewed with the answer before the work continues.\n${plan === null ? `${runDir(root)}/plan.md does not exist.` : `The plan being carried out (${runDir(root)}/plan.md):\n${plan}`}`;
}

/**
 * The block a review loop writes to conversation.md when Codex's review has no counted issue, and only then: the one
 * record that a loop ended with the agents' agreement, which src/earlierPlan.ts reads in an earlier run's records (issue #180).
 */
export const reviewConvergedMarkdown = (heading: string, round: number, fileLabel: string, noun: "check" | "review" = "review"): string =>
  noun === "review"
    ? `## ${heading}, round ${round}\n\n### ${REVIEWER_NAME}\n\nNo counted issue. The review of ${fileLabel} has converged.\n\n`
    : `## ${heading}, round ${round}\n\n### ${REVIEWER_NAME}\n\nNo counted point. The check of ${fileLabel} found nothing more to correct.\n\n`;
/**
 * Issue #280: the agreement block as written before the round headings named the reviewer, "### Codex", so an earlier
 * run recorded then still gives its plan (behavior 12, issue #180).
 */
export const legacyReviewConvergedMarkdown = (heading: string, round: number, fileLabel: string, noun: "check" | "review" = "review"): string =>
  reviewConvergedMarkdown(heading, round, fileLabel, noun).replace(`### ${REVIEWER_NAME}\n`, "### Codex\n");
/** The plan subject's reviewed file as its loop names it (`fileLabel`), shared with src/earlierPlan.ts (issue #180). */
export const PLAN_FILE_LABEL = "plan.json";

/**
 * The revision of a plan taken from an earlier implementation run of the item (issue #180, Q2 and Q5): before Codex
 * reviews it, Claude Code revises the steps not done for the project and the requirements as they stand at this run's
 * start, in a session of its own.
 */
export function earlierPlanPrompt(root: RunRoot, task: string, withRequirements: boolean, earlier: RunRoot, checks: StepChecks, merge?: ParkedMergeResult): string {
  const requirements = withRequirements ? ` This run's requirements are the item's as they stand now, and may differ from those the plan was written for.` : "";
  const merged = merge === undefined ? "" : `\n${PARKED_MERGE_SENTENCES[merge]}`;
  return planRevisionPrompt(
    root,
    task,
    withRequirements,
    `Interloq took this run's plan from an earlier implementation run of the same item, whose records are in ${RECORDS_DIR}/${earlier}/, and wrote it to ${runDir(root)}/plan.json. The steps that run recorded as done are kept done, and those it left running are marked unfinished.
The project may have changed since the plan was written: that run's own changes may be in the working tree, committed or not, and other commits may have followed.${requirements}
This request runs in a Claude Code session of its own, which has not seen the earlier run: read the files named here.${merged}`,
    `Revise the plan in ${runDir(root)}/plan.json: keep the steps with status 'done', and change, add, or remove the other steps as the current state of the codebase and the requirements require.`,
    checks,
    true,
  );
}
/** Issue #185 (F1): what the revision of a parked run's plan is told of the merge of its branch. */
export const PARKED_MERGE_SENTENCES: Readonly<Record<ParkedMergeResult, string>> = {
  merged: "Interloq merged that run's branch into the working branch before this request, so the steps it recorded as done are present in the project.",
  conflicted: "Interloq's merge of that run's branch into the working branch conflicted and was abandoned: that run's work is not in the project, and every step is marked to be implemented again.",
};
/** Issue #185 (F1): said and written where a later run merged a parked run's branch. */
export const parkedMergedLine = (earlier: RunRoot, branch: string): string =>
  `The earlier implementation run in ${RECORDS_DIR}/${earlier} left its work on the branch ${branch}; Interloq merged that branch into the working branch, and this run continues from that run's plan, its done steps kept.`;
/** Issue #185 (F1): said and written where that merge conflicted. */
export const parkedMergeConflictLine = (earlier: RunRoot, branch: string, message: string): string =>
  `The earlier implementation run in ${RECORDS_DIR}/${earlier} left its work on the branch ${branch}, but merging that branch into the working branch conflicted (${message}). Interloq abandoned the merge, so that work is not in the project, and every step of the plan is to be implemented again; the branch is left in place.`;
/** Said and written where the run took an earlier run's plan (issue #180). */
export const earlierPlanTakenLine = (earlier: RunRoot): string =>
  `This run starts from the plan of the earlier implementation run in ${RECORDS_DIR}/${earlier}, whose plan review ended with ${REVIEWER} raising no further issue. ${IMPLEMENTER_AT_START} revises it for the project and the requirements as they are now, and ${REVIEWER} reviews the revision.`;
/** Said and written where the earlier run's record of the project at its start is gone (issue #180, F1). */
export const earlierPlanSetAsideLine = (earlier: RunRoot): string =>
  `The plan of the earlier implementation run in ${RECORDS_DIR}/${earlier} is set aside: that run's record of the project at its start is gone, so this run plans the item from nothing, and the earlier run's changes count as already there when this run began.`;

// ---- Issue #147: the chain of implementation runs, and the parking of a halted run's work ----

/** How a run whose work is parked ended, as the parking's texts say it (issue #186: the three endings stated once). */
const endingWords = (ending: ParkedEnding): Readonly<{ adjective: string; clause: string }> => {
  switch (ending) {
    case "halted":
      return { adjective: "halted", clause: "halted" };
    case "sentBack":
      return { adjective: "sent-back", clause: "sent its item back to refinement" };
    case "stoppedUnrefined":
      return { adjective: "stopped", clause: "declared its item not refined and stopped" };
    case "abandoned":
      return { adjective: "abandoned", clause: "stopped waiting for an answer that did not come" };
  }
};

/** Issue #185: the clause of the parking's conversation.md line for an ending, which src/earlierPlan.ts recognizes. */
export const parkedLineOpening = (ending: ParkedEnding): string => `**Parked:** this run ${endingWords(ending).clause}`;
/** Issue #185 (G-R1-1): the sentence the park commit's message and the conversation.md line share. */
export const PARK_UNCHECKED_SENTENCE = "The committed work was not checked: this commit skipped the project's hooks.";

/** The message of the commit that keeps a parked run's leftovers on its branch; its last line is the trailer. */
export const parkCommitMessage = (item: string, root: RunRoot, branch: string, ending: ParkedEnding = "halted"): string =>
  [
    `Work of a ${endingWords(ending).adjective} implementation run of item #${item} (${rootName(root)})`,
    "",
    `Interloq made this commit after the run ${endingWords(ending).clause}, with ${PARK_NO_VERIFY}, skipping the repository's hooks, so the run's work is kept on the branch ${branch}.`,
    "",
    PARK_UNCHECKED_SENTENCE,
    "",
    parkTrailerOf(root),
  ].join("\n");

/** The line written to the halted run's conversation.md once its work is on its branch. */
export const parkedRecordLine = (record: ParkedRecord, ending: ParkedEnding = "halted"): string => {
  const paths = record.committed.length === 0 ? "no files were left uncommitted" : `the files it left uncommitted were committed with ${PARK_NO_VERIFY}, skipping the repository's hooks: ${record.committed.join(", ")}`;
  const keeps = ending === "halted" || ending === "stoppedUnrefined" ? " The item keeps the label implementing." : "";
  const unchecked = record.committed.length === 0 ? "" : ` ${PARK_UNCHECKED_SENTENCE}`;
  return `${parkedLineOpening(ending)}; ${paths}.${unchecked} Its work is on the branch ${record.branch} (commit ${record.commit}), and the working branch was returned to commit ${record.start_commit}, where this run began.${keeps}`;
};

/** The line written to the halted run's conversation.md where there was nothing to keep. */
export const nothingParkedLine = (ending: ParkedEnding = "halted"): string => `${parkedLineOpening(ending)} with no work to keep: it made no commit and left no file uncommitted.`;

/** The chain's switch on the Implementation tab, its two optional fields and their supporting texts. */
export const CHAIN_SWITCH_LABEL = "Start the next refined item when a run ends";
export const CHAIN_RUNS_LABEL = "Stop after this many runs";
export const CHAIN_RUNS_SUPPORT = "Empty means no limit. The count includes the run you start yourself.";
export const CHAIN_CUTOFF_LABEL = "Start no run after";
export const CHAIN_CUTOFF_SUPPORT = "Empty means no limit. A run in progress at that time goes on to its end.";
export const CHAIN_INVALID_RUNS = "Enter a whole number of 1 or more, or leave the field empty.";
/** The moment a cutoff resolved to, shown under its field. */
export const chainCutoffResolved = (time: string): string => `No run starts after ${time}.`;

/** A formatter of an ISO instant in the reader's own time (the page's `fullTime`). */
export type TimeText = (iso: string) => string;
const cutoffText = (cutoff: number, time: TimeText): string => time(new Date(cutoff).toISOString());

/** One line saying what the chain is doing now. */
export const chainStatusText = (state: ChainState): string => {
  const chain = state.chain;
  const runs = state.settings.limits.runs;
  switch (chain._tag) {
    case "Running":
      return `Run ${chain.count}${runs === null ? "" : ` of ${runs}`} of the chain: item #${chain.item} ${chain.title}.`;
    case "Parking":
      return `Keeping the work of the halted run of item #${chain.item} on a branch.`;
    case "Ready":
      return state.queue.source === "queue" ? "Looking for the next item of the queue." : "Looking for the next refined item.";
    case "Starting":
      return `Starting item #${chain.item} ${chain.title}.`;
    case "Idle":
      return !state.settings.enabled ? "Off. No run starts by itself." : state.queue.source === "queue" ? "On. The next run you start begins a chain through the queue." : "On. The next run you start begins a chain.";
  }
};

/** Why the last chain ended, so the developer knows why the machine is idle. No text names a cost (requirements Q2). */
export const chainEndedText = (reason: ChainEndReason, time: TimeText): string => {
  switch (reason._tag) {
    case "NoItems":
      return "The chain ended: no refined item is left.";
    case "RunLimitReached":
      return `The chain ended: it reached its limit of ${reason.limit} ${reason.limit === 1 ? "run" : "runs"}.`;
    case "CutoffPassed":
      return `The chain ended: no run starts after ${cutoffText(reason.cutoff, time)}, and that time has passed.`;
    case "StoppedByDeveloper":
      return `The chain ended: the run of item #${reason.item} was stopped with Stop task.`;
    case "HaltedTwice":
      return `The chain ended: item #${reason.item} halted twice.`;
    case "ServerEnded":
      return `The chain ended: the server ended during the run of item #${reason.item}, which waits for you.`;
    case "TurnedOff":
      return reason.running === null
        ? "Turned off. No run was in progress, and nothing starts by itself."
        : `Turned off. The run of item #${reason.running} goes on to its end; nothing starts after it.`;
    case "StartRefused":
      return `The chain ended: the start of item #${reason.item} was refused: ${reason.reason}`;
    case "ParkFailed":
      return `The chain ended: the work of the halted run of item #${reason.item} could not be kept on a branch, so no run was started on it. Git said: ${reason.message}`;
    case "SaveFailed":
      return `The chain stopped: its state could not be saved under plan-review/, so a restart could not tell what it was doing. ${reason.message}`;
    case "Unreadable":
      return `The chain's saved state under plan-review/ could not be read, so the mode started from its defaults. ${reason.message}`;
    case "ChainChanged":
      return `The chain ended: it changed before item #${reason.item} could start.`;
    case "ListingFailed":
      return `The chain ended: the refined items could not be listed: ${reason.message}`;
    case "QueueEmpty":
      return "The chain ended: no item is left in the queue.";
  }
};

/** The refusal of an implementation start while a halted run's work is being moved to its branch. */
export const chainParkingText = (item: string): string =>
  `No implementation run can start yet: the work of the halted run of item #${item} is being moved to a branch of its own. Try again in a moment.`;

/** Issue #196: why a queued item was skipped without a run. */
const skipReasonText = (reason: SkipReason): string => {
  switch (reason._tag) {
    case "Abandoned":
      return "the chain stopped waiting for an answer on it earlier";
    case "NotListed":
      return "it is no longer among the refined items";
    case "Moved":
      return `its label is now \`${reason.state}\``;
  }
};

/** Issue #196: the refusal of a chained start the queue's edit made stale; the chain chooses again. */
export const chainReselectText = (item: string): string => `The queue changed before item #${item} could start; the chain looks again.`;

/** Issue #196: the page's texts of the chain's queue. */
export const CHAIN_SOURCE_LABEL = "Which items the chain starts";
export const CHAIN_SOURCE_TEXTS: Readonly<Record<ChainSource, string>> = { backlog: "Every refined item", queue: "Only the queue, in its order" };
export const QUEUE_HEADING = "Queue";
export const QUEUE_EMPTY = "The queue is empty. Add refined items from the list below.";
export const QUEUE_SUPPORT = "Each item is removed from the queue when its run starts. The run limit and the cutoff still apply; whichever is reached first ends the chain.";
export const QUEUE_ADD = "Add to queue";
export const queuedMarkText = (n: number): string => `In the queue, number ${n}`;
export const queueMoveUpName = (item: string): string => `Move ${item} up`;
export const queueMoveDownName = (item: string): string => `Move ${item} down`;
export const queueRemoveName = (item: string): string => `Remove ${item} from the queue`;
export const queueHandleName = (item: string): string => `Drag ${item} to another place in the queue`;
export const QUEUE_STALE = "Not in the refined list now; the chain will skip it.";
export const QUEUE_BACKLOG_NOTE = "The chain starts every refined item now; the queue is used when you choose the queue above.";

/** The refusal of a start whose chain state could be neither saved nor removed. */
export const chainSaveRefusedText = (message: string): string =>
  `The run was not started: the chain's state could not be saved under plan-review/, nor its old state removed, so a restart could start a run by itself. ${message}`;

/** One line per run of a chain. */
/** Issue #185: what an abandoned run's entry says of its work and of the item's label; never a label not confirmed. */
const abandonedEntryText = (park: ParkNote | null, label: AbandonLabel): string => {
  const work = park?._tag === "Parked" ? `its work is on the branch ${park.branch}` : "it had no work to move to a branch";
  const waited = "stopped waiting for an answer";
  switch (label._tag) {
    case "SetRefined":
      return `${waited}; ${work}; the item's label was set to \`refined\`.`;
    case "StillHeld":
      return `${waited}; ${work}; setting the item's label to \`refined\` failed, and it still carries the label \`${label.state}\` (the tracker last reported: ${label.cause}).`;
    case "Unconfirmed":
      return `${waited}; ${work}; the item's label could not be confirmed as \`refined\` (the tracker last reported: ${label.cause}).`;
    case "KeptImplementing":
      return `${waited}; moving its work to a branch failed (${park?._tag === "ParkFailed" ? park.message : "the parking did not complete"}), so the item keeps the label \`implementing\`.`;
    case "Unchanged":
      return `${waited} before its run began; nothing was committed, and the item kept the label \`refined\`.`;
    case "SendBackUnfinished":
      return `${waited} while sending the item back to refinement; ${work}; the send-back's ${label.step === "comment" ? "comment" : "setting of the label `unrefined`"} was left undone, and Interloq set no label after it.`;
  }
};
/**
 * Issue #229: the one line the chain's control shows in place of its list of runs: how many runs ended in the chain, and
 * how many queued items it skipped without a run (issue #196), counted from the same history the list shows.
 */
export const chainRunsLine = (history: ReadonlyArray<ChainEntry>): string => {
  const skips = history.filter((entry) => entry.outcome._tag === "Skipped").length;
  const runs = history.length - skips;
  const ran = `${runs === 0 ? "No" : runs} ${runs <= 1 ? "run" : "runs"} ended in this chain`;
  return skips === 0 ? ran : `${ran}, ${skips} ${skips === 1 ? "queued item" : "queued items"} skipped`;
};
export const chainEntryText = (entry: ChainEntry): string => {
  const outcome = chainOutcomeText(entry);
  // Issue #192: where the parking kept nothing, the manager's return of the item to refined, or why it failed.
  const returned = entry.returned;
  return returned === null ? outcome : `${outcome} ${returned._tag === "Returned" ? itemReturnedLine(entry.item) : itemNotReturnedLine(entry.item, returned.cause, null)}`;
};
const chainOutcomeText = (entry: ChainEntry): string => {
  const head = `Item #${entry.item} ${entry.title}`;
  switch (entry.outcome._tag) {
    case "Finished":
      return `${head}: finished.`;
    case "SentBack":
      // Issue #186: the verdict that the item is not refined stood.
      return entry.outcome.park._tag === "Parked"
        ? `${head}: sent back to refinement, its requirements not enough to go on; its work is on branch ${entry.outcome.park.branch}.`
        : `${head}: sent back to refinement, its requirements not enough to go on.`;
    case "Stopped":
      return entry.outcome.park?._tag === "Parked" ? `${head}: stopped with Stop task; its work is on branch ${entry.outcome.park.branch}.` : `${head}: stopped with Stop task.`;
    case "Halted": {
      const park = entry.outcome.park;
      switch (park._tag) {
        case "Pending":
          return `${head}: halted; its work is being moved to a branch.`;
        case "Parked":
          return `${head}: halted; its work is on branch ${park.branch}; it stays implementing.`;
        case "NothingParked":
          return `${head}: halted with no work to keep.`;
        case "ParkFailed":
          return `${head}: halted; its work could not be kept on a branch.`;
      }
    }
    case "Abandoned":
      return `${head}: ${abandonedEntryText(entry.outcome.park, entry.outcome.label)}`;
    case "Skipped":
      return `${head} was skipped: ${skipReasonText(entry.outcome.reason)}.`;
  }
};

/**
 * Said and written when an item's newest earlier run parked its work on a branch (S7; issue #186: where the parking
 * completed, this run's plan starts from that branch).
 */
export const earlierRunParkedLine = (earlier: RunRoot, branch: string): string =>
  `The earlier implementation run in ${RECORDS_DIR}/${earlier} ended with its work on the branch ${branch}, so this run takes no plan from it, and its plan starts from that branch: its first step brings the branch's commits onto the working branch, and the branch is left in place.`;
/** Issue #186 (review P1-R2-1): said and written when the newest earlier run's parking did not finish. */
export const earlierParkingIncompleteLine = (earlier: RunRoot, branch: string): string =>
  `The earlier implementation run in ${RECORDS_DIR}/${earlier} began to move its work to the branch ${branch} and did not finish, so that branch may be missing or hold something else. This run takes nothing from that run, and its plan starts from the working branch; the earlier run's records directory says what was done.`;

/** Why a halted run's work was not parked: a branch of its name already holds another commit, which is not overwritten. */
export const parkBranchTakenText = (branch: string, tip: string, head: string): string =>
  `the branch ${branch} already exists at commit ${tip}, not at the halted run's last commit ${head}; Interloq does not overwrite it.`;
/** Why a halted run's work was not parked: its baseline records no commit to return the working branch to. */
/** Issue #185 (G-R1-1): a parking whose branch exists but whose reset failed; nothing is lost. */
export const parkResetFailedText = (branch: string, gitText: string): string =>
  `the branch ${branch} was created and holds the work, but returning the working branch to the commit the run began at failed (${gitText}); the work is still on the working branch as well, so nothing is lost.`;
/** Issue #185 (G-R1-1): a repository in a state no parking starts from. */
export const parkGitStateText = (state: Exclude<GitState, { _tag: "Ready" }>): string =>
  state._tag === "Detached"
    ? "the repository is on a detached HEAD, so there is no working branch to return to the commit the run began at; nothing was committed and no branch was created."
    : `a git ${state.operation} is in progress in the repository, so nothing was committed and no branch was created; finish or abort the ${state.operation} first.`;
/** Work review 2 of issue #185 (W2-R1-2): why a later run did not merge a parked run's branch, the repository untouched. */
export const parkedMergeRefusedText = (branch: string, refusal: MergeRefusal): string => {
  const why =
    refusal._tag === "Unmerged"
      ? "the repository's index holds unresolved conflicts; resolve or reset them first"
      : refusal.state._tag === "Detached"
        ? "the repository is on a detached HEAD; check out the working branch first"
        : `a git ${refusal.state.operation} is in progress in the repository; finish or abort the ${refusal.state.operation} first`;
  return `Interloq did not merge the branch ${branch} and changed nothing: ${why}. The run can be started again once the repository is clean.`;
};
export const PARK_NO_START_COMMIT = "the run's baseline.json records no commit the run began at, so there is no commit to return the working branch to.";

// Issue #186: the words of the comments Interloq leaves on an item (src/itemComments.ts adds the marker line).
/** A send-back's comment: the date, why the item was sent back, and what its requirements left out. */
export const sentBackCommentText = (date: string, missing: string): string =>
  `Sent back to refinement by Interloq on ${date}: its requirements did not hold enough to plan and implement it without asking the developer. What they left out:\n\n${missing}`;
/** A guard stop's comment (requirements Q5): declared not refined, and kept implementing because its last refinement asked the developer nothing. */
export const stoppedUnrefinedCommentText = (date: string, missing: string): string =>
  `Declared not refined by Interloq on ${date}, and not sent back: the refinement that last refined this item asked the developer no question, so refining it again with nobody asked could repeat the same requirements. It stays implementing for the developer. What its requirements left out:\n\n${missing}`;
/** A refinement run's record on its item (requirements Q5): whether it asked the developer any question. */
export const refinementRecordCommentText = (date: string, asked: boolean): string =>
  `Refined by Interloq on ${date}. ${asked ? "The developer was asked at least one question." : "The developer was asked no question."}`;
/** The heading of the item's comments in a refinement run's task (requirements Q3). */
export const COMMENTS_TASK_HEADING = "Comments on this item, oldest first:";
/** The line above one comment in a refinement run's task. */
export const commentTaskLine = (date: string): string => `Comment of ${date}:`;

// ---- the verdict that an item is not refined (issue #186) ------------------------------------------------------------

/** The kinds of the first planning call's reply, from the schema, as the prompts name them (the seam of S10). */
const [PLAN_KIND, NOT_REFINED_KIND] = FIRST_PLAN_KINDS;
/** The shape of the run's first planning call's reply (issue #186): a plan, or the verdict, under 'reply'. */
export const FIRST_PLAN_REPLY_SHAPE = `Return your reply in the field 'reply': either { "kind": "${PLAN_KIND}", "plan": … } with the plan as described below, or, only as the rule on the verdict below allows, { "kind": "${NOT_REFINED_KIND}", "missing": … }.`;
/**
 * Issue #186 (the developer's instruction of 19 Oct 2026, requirements Q1): in place of the first plan, Claude Code may
 * declare the item not refined, only where what the work should achieve is left open.
 */
export const NOT_REFINED_RULE = `In place of a plan you may return the verdict that the item is not refined, with kind '${NOT_REFINED_KIND}': only where the task, the requirements, the user's decisions, the codebase and the conventions it follows leave open what the work should achieve, and you cannot responsibly settle it yourself. A refined item holds enough for Interloq to plan and implement it without asking the developer anything, so such an item is not refined: Interloq then sends it back to refinement, after Codex has reviewed the verdict, and starts the next item. A question of how to build the work is never a reason for the verdict: settle it and state it in its step. In 'missing', state in Markdown each thing the requirements leave out, why none of those sources settles it, and what a refinement of the item would have to ask the developer.`;
/** Issue #186: the execution report's status for a point of what the work should achieve that the sources leave open. */
export const NOT_REFINED_STATUS_SENTENCE = `If, while you work, you find that the task, the requirements, the user's decisions and the codebase leave open what the work should achieve, so that the item cannot be implemented without asking the developer, return status 'not_refined' with 'missing' stating each thing left out, why those sources do not settle it, and what a refinement would have to ask; Codex reviews that verdict, and where it stands the item is sent back to refinement. Never use 'not_refined' for a failure, and give 'missing' as an empty string for every other status.`;

/** Where a verdict was given (issue #186): in place of the run's first plan, or at the end of an execution phase, with what that session reported. */
export type VerdictOrigin =
  | Readonly<{ _tag: "FirstPlan" }>
  | Readonly<{ _tag: "Execution"; phase: number; task: string; summary: string; remainingWork: string }>;

/** Codex's review of verdict n (issue #186, requirements Q2), its first round and later rounds as the other reviews' are. */
export function verdictReviewPrompt(root: RunRoot, n: number, round: number, withRequirements: boolean, thread: ReviewThread): string {
  const prefix = `V${n}`;
  const log = pathOf({ kind: "log", subject: { verdict: n } });
  const file = pathOf({ kind: "verdict", verdict: n });
  const requirements = withRequirements ? `${runDir(root)}/requirements.md contains the user's confirmed answers and decisions for this item.\n` : "";
  return byThread(round, thread, log, root, () => laterRound(root, file, log, prefix, round), () => `Claude Code, the planner, declared that this item is not refined: its requirements leave open what the work should achieve, so it cannot be planned and implemented without asking the developer. Its verdict, with what it says is missing, is the field 'verdict' of ${runDir(root)}/${file}. Where the verdict stands, Interloq sends the item back to refinement. Do not modify any file.
${requirements}${runDir(root)}/user-decisions.md contains input and decisions by the user. The task text is in ${runDir(root)}/conversation.md.
Raise one issue for each point of the verdict that the task, the requirements, the user's decisions, the codebase or the conventions it follows do settle, naming the source and what it says in the evidence field; a point about how to build the work, which the planner settles itself, is also an issue. Raise nothing where the verdict stands: a review with no counted issue means that the item is sent back.
Put the point of the verdict in the location field.
${logRules(root, log, prefix, round)}`);
}

/** Claude Code's response to a review of verdict n (issue #186): an accepted issue withdraws the verdict. */
export function verdictRespondPrompt(root: RunRoot, n: number, round: number, origin: VerdictOrigin): string {
  const embedded =
    origin._tag === "FirstPlan"
      ? ""
      : `\nThis response runs in a Claude Code session of its own, which has not seen the execution in which the verdict was given; the task and that execution's report follow, and the requirements, the user's decisions and the plan are in ${runDir(root)}/.
The task:
${origin.task}

The report of execution phase ${origin.phase}:
Summary: ${origin.summary || "none"}
Remaining work: ${origin.remainingWork || "not reported"}
The plan: ${runDir(root)}/plan.md`;
  return `${runDir(root)}/${pathOf({ kind: "review", subject: { verdict: n }, round })} contains Codex's review of your verdict that the item is not refined, ${runDir(root)}/${pathOf({ kind: "verdict", verdict: n })}.
${respondRules(root, "the source it names settles the point; once you accept an issue the verdict is withdrawn and you will write the plan instead, so do not accept an issue whose source does not settle its point", false)}
Return in 'missing' the verdict as it now stands: each thing still left out, in Markdown.
Do not modify any file.${embedded}`;
}

/** The first planning call's cause, of which planAfterVerdictPrompt follows the rules (issue #186, review P1-R1-5). */
/**
 * Issue #185 (F1): `merge` on a plan taken from a parked run: its branch was merged into the working branch, or the
 * merge conflicted and was abandoned; absent for a plan taken as issue #180 takes one.
 */
export type ParkedMergeResult = "merged" | "conflicted";
export type FirstPlanCause = Readonly<{ _tag: "FirstPlan" }> | Readonly<{ _tag: "EarlierPlan"; root: RunRoot; merge?: ParkedMergeResult }> | Readonly<{ _tag: "ParkedBranch"; root: RunRoot; branch: string }>;

/**
 * Issue #186 (requirements Q6): the rule of a plan that starts from a parked earlier run's branch: its first step
 * brings the branch's commits onto the working branch, which the later steps build on.
 */
export const parkedBranchFirstStepRule = (branch: string): string =>
  `An earlier run of this item parked its work on the branch ${codeSpan(branch)}. The plan's first step brings that branch's commits onto the working branch's current HEAD: it rebases them onto it and fast-forwards the working branch, resolves any conflict in favor of the item's requirements, and leaves the branch ${codeSpan(branch)} itself in place; the later steps build on that work.`;

/** Issue #186: the plan Claude Code writes after its verdict was withdrawn, with every rule its first plan had. */
export function planAfterVerdictPrompt(root: RunRoot, task: string, withRequirements: boolean, n: number, cause: FirstPlanCause, checks: StepChecks): string {
  const requirements = withRequirements ? `${requirementsSentence(root)}\n` : "";
  const start =
    cause._tag === "EarlierPlan"
      ? `\n${runDir(root)}/plan.json holds the plan Interloq took from an earlier implementation run of the same item, whose records are in ${RECORDS_DIR}/${cause.root}/: revise it, keeping the steps with status 'done'.`
      : cause._tag === "ParkedBranch"
        ? `\n${parkedBranchFirstStepRule(cause.branch)}`
        : "";
  return `Codex's review of your verdict that the item is not refined (${runDir(root)}/${pathOf({ kind: "verdict", verdict: n })}) showed that the sources settle what it named, and the verdict is withdrawn. Write the implementation plan for the task below instead, following the accepted issues of verdict ${n} in ${runDir(root)}/${pathOf({ kind: "log", subject: { verdict: n } })}.
${requirements}${userDecisionsSentence(root)}${start}
${planFormat(root)}
${planStepCheckRule(checks)}
${planStepSelfContainedRule(root)}
${PLAN_COMMIT_STEP_RULE}
${PLAN_CODE_STEP_RULES}
${planIdRule(root)}
Do not modify any file. Do not implement anything.
${PLAN_BUILD_RULE}
Task: ${task}`;
}

/** Said and written when Claude Code gives its verdict (issue #186): where, and that Codex reviews it. */
export const verdictGivenLine = (label: string): string => `${label}: ${IMPLEMENTER_AT_START} declares that the item is not refined: its requirements leave open what the work should achieve. ${REVIEWER_AT_START} reviews the verdict.`;
/** Said and written when Codex raised nothing against verdict n. */
export const verdictStandsLine = (n: number): string => `Verdict ${n} stands: ${REVIEWER} found that nothing available settles what it names.`;
/** Said and written when Claude Code withdrew verdict n after Codex's review. */
export const verdictWithdrawnLine = (n: number): string => `Verdict ${n} is withdrawn: ${REVIEWER} showed that the sources settle what it named, and ${IMPLEMENTER} accepted it. The run goes on with a plan.`;
/** Said and written when the item was sent back (issue #186): unrefined, with its comment, `count` times in all. */
/** The fixed part of sentBackLine after the item, which src/earlierPlan.ts recognizes in an earlier run's conversation.md (issue #185). */
export const SENT_BACK_PHRASE = "is sent back to refinement: Interloq labeled it unrefined and added a comment saying what its requirements left out.";
export const sentBackLine = (item: string, count: number): string => `Item ${item} ${SENT_BACK_PHRASE} It has been sent back ${count === 1 ? "once" : `${count} times`}.`;
/** Said and written when the guard of requirements Q5 stopped the item rather than sending it back. */
/** The fixed part of stoppedUnrefinedLine after the item (issue #185, as SENT_BACK_PHRASE). */
export const STOPPED_UNREFINED_PHRASE =
  "is not sent back: the refinement that last refined it asked you no question, so refining it again with nobody asked could repeat the same requirements. It stays implementing, its work parked, with a comment saying what was missing.";
export const stoppedUnrefinedLine = (item: string): string => `Item ${item} ${STOPPED_UNREFINED_PHRASE}`;
/** The count of send-backs beside an item in the tabs' lists (issue #186, F1). */
export const sentBackCountText = (n: number): string => `Sent back ${n === 1 ? "once" : `${n} times`}`;
/** Why a verdict reply is refused (issue #186), one line each. */
export const VERDICT_PROBLEMS = { blankMissing: "the field 'missing' is blank", questionsAsked: "questions_for_user is not empty" } as const;
export type VerdictProblem = keyof typeof VERDICT_PROBLEMS;
export const verdictInvalidText = (problem: VerdictProblem): string => `The verdict of ${IMPLEMENTER} that the item is not refined cannot be accepted: ${VERDICT_PROBLEMS[problem]}`;
/** The validation repair turn of a verdict (issue #186). */
export const verdictRepairPrompt = (problem: VerdictProblem): string =>
  validationRepairPrompt([VERDICT_PROBLEMS[problem]], [problem === "blankMissing" ? "State in 'missing' each thing the requirements leave out, why the sources do not settle it, and what a refinement would have to ask." : "Return an empty questions_for_user array: a point the developer must settle is what the verdict states."]);

/** Issue #186: the halt of a verdict that stood and did not send the item back. */
export const notRefinedStoppedText = (item: string | null, reason: "refinementAskedNothing" | "noTracker", missing: string): string =>
  reason === "noTracker"
    ? `${IMPLEMENTER_AT_START} declared the task not refined and the review of ${REVIEWER} let the verdict stand, but the run has no item in a tracker to send back. What its requirements leave out: ${missing}`
    : `item ${item} was declared not refined, and the review of ${REVIEWER} let the verdict stand, but it was not sent back: the refinement that last refined it asked the developer no question, so refining it again with nobody asked could repeat the same requirements. Its work is parked and it stays implementing, with a comment saying what was missing`;
/**
 * Issue #185 (G-R1-3): a review loop's round limit (`rounds`) or limit of cycles without a correction (`idle`) extended
 * by `added` cycles: `first` where its question went unanswered, otherwise a later limit extended without a question.
 */
export const limitExtendedLine = (heading: string, kind: "rounds" | "idle", added: number, when: "asked" | "again", pass: PassNoun): string => {
  const cycles = `${added} more ${added === 1 ? "cycle" : "cycles"}`;
  const limit = kind === "rounds" ? "its limit of cycles" : "its limit of cycles without a correction";
  // Issue #243: the review never waits for the answer; the question stays open beside it.
  return when === "asked"
    ? `${heading} reached ${limit}. The ${pass} goes on for ${cycles} while the question about it waits for your answer, which applies when the current cycle ends.`
    : `${heading} reached ${limit} again. The ${pass} goes on for ${cycles}; the question about it still waits for your answer.`;
};
/** Issue #243: an answer of a number of cycles, given at the limit's question beside the review, applied at a cycle's end. */
export const limitAnsweredLine = (heading: string, added: number, round: number): string =>
  `${heading}: your answer gives the review ${added} more ${added === 1 ? "cycle" : "cycles"} after cycle ${round}.`;
/** Issue #243: an answer given during a loop's last cycle, recorded; the loop ended as it would have without it. */
export const answerAfterEndLine = (heading: string, text: string): string =>
  `${heading}: your answer "${text}" arrived while the last cycle ran; the loop ended as it would have without it, and the answer is recorded here.`;
/** Issue #243: an accepted point left the file unchanged; the run goes on as Proceed would, the question beside it. */
export const unchangedContinuesLine = (fileLabel: string, round: number, pass: PassNoun): string =>
  `The ${pass} goes on as if you had answered Proceed: the next cycle reviews ${fileLabel} as it is after cycle ${round}. The question waits for your answer beside it.`;
/** Issue #243: a Retry answered to an earlier cycle's unchanged question, carried out as a decision the planner applies. */
export const unchangedRetryDecision = (fileLabel: string, round: number, accepted: readonly string[]): string =>
  `Carry out the accepted points ${accepted.join(", ")} of cycle ${round}, which left ${fileLabel} unchanged.`;
/** Issue #243: a suite stopped outside the work after its one repeat runs again at once, the question open beside it. */
export const suiteRunningAgainLine = (name: string, command: string): string =>
  `${name}: Interloq runs ${command} again at once; the question about it waits for your answer beside the run.`;
/** Issue #243: the answer to the suite's question, recorded. */
export const suiteAnswerLine = (choice: "retry" | "stop", command: string): string =>
  `**User decision:** ${choice === "stop" ? "stop the run" : `run ${command} again`}.\n\n`;
/** Issue #243: the tracker's repeats used up: Interloq repeats again, the question open beside the repeats. */
export const trackerBesideRetryLine = (tracker: string, what: string, attempts: number, seconds: number): string =>
  `${what} on ${tracker} failed after ${attempts} attempts; Interloq repeats it in ${durationText(seconds * 1000)}, and the question about it waits for your answer beside the repeats.`;
/** Issue #243: the transport retries used up with no network code: Interloq keeps trying, the question open beside the call. */
export const transportBesideLine = (agent: Agent, what: string, tries: number, seconds: number): string =>
  `${roleAndAgent(agent)} could not be reached for ${what} after its retries; Interloq tries again in ${durationText(seconds * 1000)} (try ${tries}), and the question about it waits for your answer beside the call.`;
/** Issue #243: an answer to a disagreement given after its review ended, recorded where the run can still change the work. */
export const disputeAnsweredLine = (heading: string, text: string): string =>
  `${heading}: your answer "${text}" to a disagreement put to you there is recorded in user-decisions.md, and the run follows it from here.`;
/** Issue #243: the run revises its plan once more for answers given after their reviews ended. */
export const disputesRevisionLine = (heading: string): string =>
  `${heading}: you answered disagreements after their review ended, so the plan is revised and reviewed again before the run finishes.`;
/** Issue #243: a disagreement the developer did not answer before the run ended, withdrawn, with both positions. */
export const disputeSettledWithoutYouLine = (heading: string, reviewer: string, planner: string): string =>
  `${heading}: a disagreement put to you was not answered before the run ended; it is settled without you, the position of ${IMPLEMENTER} standing. The position of ${REVIEWER}: ${reviewer} The position of ${IMPLEMENTER}: ${planner}`;
/** Issue #243: the note with an answer whose disagreement the item's send-back left with nothing to change. */
export const DISPUTE_SENT_BACK_NOTE = "(not applied: the item was sent back to refinement, so nothing remained for the answer to change)";
/** Issue #243: a disagreement inside decision k's review withdrawn when the asking of the question it served ended. */
export const disputeWithdrawnByDecisionLine = (k: number, heading: string): string =>
  `${heading}: the disagreement put to you during decision ${k} is withdrawn, because the question that decision served is no longer asked; nothing remains for an answer to it to change.`;
/** Issue #243: the note recorded with an answer to such a disagreement given before it was withdrawn. */
export const DISPUTE_NOT_APPLIED_NOTE = "(not applied: the decision this disagreement belonged to had ended, so nothing remained for the answer to change)";
/** Issue #243: the heading of the line that says the review goes on after an accepted point left its file unchanged. */
export const UNCHANGED_HEADING = "Accepted without a change:";
/** Issue #243: the record's subject of a Retry answered to an unchanged question. */
export const unchangedRecordSubject = (fileLabel: string): string => `the accepted points that left ${fileLabel} unchanged`;
/** Issue #243: the heading of the line that records content identical to an earlier round, which no longer asks. */
export const IDENTICAL_CONTENT_HEADING = "Returned to an earlier version:";
/** Issue #243: the heading of the line of a disagreement put to the developer beside the running review. */
export const DISPUTE_PUT_TO_YOU_HEADING = "Put to you beside the review:";
/** Issue #243: a disputed point put to the developer beside the review; Claude Code's position stands meanwhile. */
export const disputeBesideLine = (origin: PauseOrigin, heading: string): string =>
  `${heading}: ${pauseSubject(origin)}. The question waits for your answer beside the review, which goes on meanwhile with the position of ${IMPLEMENTER} standing; an answer for the position of ${REVIEWER} is carried out at the next point where the run can still change the work.`;
/** Issue #185 (G-R1-1): the tracker's repeats used up after an abandonment, where nothing is asked. */
export const trackerRepeatsExhaustedLine = (tracker: string, what: string, attempts: number, fault: string): string =>
  `Interloq made its last repeat of ${what} on ${tracker} (${attempts} attempts; last failure: ${fault}) and asked nothing, because the run was abandoned for want of an answer.`;
/** Issue #185 (G-R1-1): an abandoned run's work could not be moved to a branch; nothing was sent to the tracker. */
export const abandonParkFailedLine = (item: string, message: string): string =>
  `Moving the work of item ${item} to a branch failed: ${message} The work stays where it is, Interloq did not change the item's label, so it keeps the label \`implementing\`, and the chain ends.`;
/** Issue #185 (requirements Q1): the label of an abandoned run's item set to refined, with where its work is. */
export const abandonLabelSetLine = (item: string, branch: string | null): string =>
  `Interloq set the label of item ${item} to \`refined\`; ${branch === null ? "the run left no work to keep" : `its work is on the branch ${branch}`}.`;
/** Issue #185 (G-R1-1): setting the label to refined failed for good; never a label Interloq has not confirmed. */
export const abandonLabelFailedLine = (item: string, branch: string | null, held: ItemState | null, cause: string): string =>
  `Setting the label of item ${item} to \`refined\` failed${branch === null ? "" : `; its work is on the branch ${branch}`}. ${held === null ? "Its label could not be confirmed as `refined`" : `It still carries the label \`${held}\``}; the tracker last reported: ${cause}. Set the item's label by hand.`;
/** Issue #185: a send-back's tracker step whose question went unanswered after its parking. */
export const abandonAfterSendBackLine = (item: string, branch: string | null, step: "comment" | "label"): string =>
  `The run ${branch === null ? "found nothing to keep" : `had moved its work to the branch ${branch}`} to send item ${item} back to refinement; no answer came to the question about the send-back's ${step === "comment" ? "comment" : "setting of the label `unrefined`"}. That step is left undone, and Interloq set no label after it.`;
/** The refusal of an answer to a prompt that no longer waits. */
export const ALREADY_ANSWERED_TEXT = "that question has already been answered";
/** Issue #185: the refusal of an answer that arrived after its question's wait ran out and ended the run. */
export const answerExpiredText = "that question expired: no answer came within the wait, and its run has ended";
/** Issue #185: the same, where the question was a review's limit, after which the review went on. */
/** Issue #185: why a run ended without an answer: the wait and the question it waited on. */
export const noAnswerText = (question: { readonly number: number; readonly text: string } | null, seconds: number): string =>
  question === null
    ? `no answer came within ${durationText(seconds * 1000)}, so the run stopped waiting for it`
    : `no answer came within ${durationText(seconds * 1000)} to question ${question.number}, “${question.text}”, so the run stopped waiting for it`;
/** Issue #185: a send-back's tracker step whose question went unanswered after its parking. */
export const sendBackUnansweredText = (item: string, step: "comment" | "label", park: ParkNote, noAnswer: string): string => {
  const parked = park._tag === "Parked" ? `its work was moved to the branch ${park.branch}` : park._tag === "NothingParked" ? "it had no work to move to a branch" : "the move of its work to a branch did not complete";
  const what = step === "comment" ? "comment" : "setting of the label `unrefined`";
  return `item ${item} was being sent back to refinement and ${parked}; the question about the send-back's ${what} went unanswered (${noAnswer}). That step is left undone, and Interloq set no label after it`;
};
/** Issue #186 (requirements Q6): the halt of a send-back whose parking failed, naming the git operation and what git reported. */
export const sendBackNotParkedText = (item: string, message: string): string =>
  `item ${item} was to be sent back to refinement, but its work could not be parked: ${message} The work stays where it is, nothing was reversed, and the item stays implementing`;
/** Issue #186 (review P1-R1-2): the halt of a send-back whose parking succeeded and a later tracker step failed. */
export const sendBackIncompleteText = (item: string, ending: "sentBack" | "stoppedUnrefined", park: ParkNote, cause: string): string => {
  const parked = park._tag === "Parked" ? `its work is parked on the branch ${park.branch}` : park._tag === "NothingParked" ? "it had no work to park" : "its parking did not complete";
  const meant = ending === "sentBack" ? "sent back to refinement" : "stopped and left implementing";
  return `item ${item} was to be ${meant}; ${parked}, but a tracker step after the parking failed: ${cause}`;
};

// Issue #49: the live panel of the dashboard, which shows what running processes print.
/** The panel's region name. */
export const LIVE_OUTPUT_NAME = "Output of the running process";
/** The panel's header before anything printed. */
export const LIVE_OUTPUT_EMPTY = "Nothing has printed since this tab connected.";
/** The prefix of the suite's lines. */
export const SUITE_OUTPUT_NAME = "suite";
/** The prefix of Codex's reasoning summaries. */
export const CODEX_REASONING_NAME = `${roleAndAgent("codex")} reasoning`;
/** Issue #221: a running process's icon's accessible name, with its time where known. */
export const outputRunningName = (name: string, seconds: number | null): string => `${name}: running${seconds === null ? "" : ` for ${durationText(seconds * 1000)}`}`;
/** Issue #221: the short text the panel shows after an ended process's icon; its accessible name is `outputEndedLine`. */
export const outputEndedDetail = (status: ProcessStatus): string =>
  status._tag === "Exited" ? `exit ${status.code}` : status._tag === "Signaled" ? status.signal : "";
/** Issue #221: the name of the panel's list of the processes running. */
export const LIVE_PROCESSES_NAME = "Processes running";
/** Issue #221: the name of the handle on the panel's upper edge, and its value in words. */
export const LIVE_OUTPUT_RESIZE_LABEL = "Height of the output panel";
export const panelHeightText = (lines: number): string => `${lines} lines`;
// Issue #204: the run's two vertical separators, the rail's width and the split between the two panels.
export const RAIL_WIDTH_LABEL = "Width of the progress column";
export const railWidthText = (rem: number): string => `${rem} rem wide`;
/** Issue #280: the right panel's title names the roles, not the agents that hold them. */
export const ROLES_PANEL_TITLE = `${ROLE_DISPLAY.implementer.name} and ${ROLE_DISPLAY.reviewer.name}`;
export const PANEL_SPLIT_LABEL = `Width of “You and Interloq” beside “${ROLES_PANEL_TITLE}”`;
export const panelSplitText = (left: number): string => `You and Interloq ${left} %, ${ROLES_PANEL_TITLE} ${100 - left} %`;
/** The line the panel adds when a process ends: its name and how it ended, where known. */
export const outputEndedLine = (name: string, status: ProcessStatus): string => {
  switch (status._tag) {
    case "Exited":
      return `${name} ended with exit code ${status.code}`;
    case "Signaled":
      return `${name} ended by the signal ${status.signal}`;
    case "TimedOut":
      return `${name} ended: stopped at its time limit`;
    case "NotStarted":
      return `${name} ended: it could not start`;
    case "Failed":
      return `${name} ended with an error`;
    case "Succeeded":
      return `${name} ended`;
    case "Stopped":
      return `${name} ended: stopped`;
    case "Unknown":
      return `${name} ended; how is not known`;
  }
};
// ---- the unattended preparation of an item's questions (issue #131) ----------------------------------------------

/** The heading of a prepared question's comment on the item, which a person reading the issue sees. */
export const preparedQuestionHeading = (n: number, count: number): string => `**Interloq prepared question ${n} of ${count} for this item.**`;
/** What a prepared question's comment says will become of it. */
export const PREPARED_QUESTION_NOTE = `Interloq asks this question, as ${REVIEWER} reviewed it, at once when Refine is pressed on this item.`;
/** The heading of a prepared question's explanations of its terms in its comment. */
export const PREPARED_TERMS_HEADING = "Terms:";
/** The preparation's own comment when the questions were prepared (requirements Q1 and G-R1-2: a count of 0 is a preparation that needed no question). */
export const preparationPreparedText = (date: string, count: number): string =>
  count === 0
    ? `Interloq prepared this item on ${date}: Claude Code and Codex agreed that no question needs the developer's answer, so pressing Refine writes its requirements without asking anything. A change of the item's title or text discards this preparation.`
    : `Interloq prepared ${count} question${count === 1 ? "" : "s"} for this item on ${date}. They are asked at once when Refine is pressed, and a change of the item's title or text discards them.`;
/** Why an item was set aside, in words: the comment's, the page's mark's and conversation.md's. */
export const preparationCauseText = (cause: PreparationCause): string => {
  switch (cause._tag) {
    case "Paused":
      return `${cause.phase === "update" ? "its check in Bring Up to Date" : "its question review"} stopped for a decision of the developer's: ${cause.question}`;
    case "Failed":
      return `the preparation failed: ${cause.reason}`;
    case "TooLong":
      return `question ${cause.question} with its explanations is longer than a comment may be`;
    case "Obsolete":
      return `bringing it up to date found the whole issue already built or replaced (${cause.reason}); Refine checks it again and labels it obsolete where a label is configured`;
  }
};
/** The preparation's own comment when the item was set aside (requirements G-R1-1), with the three ways it is released. */
export const preparationSetAsideText = (date: string, cause: PreparationCause): string =>
  `Interloq stopped preparing this item's questions on ${date}, because ${preparationCauseText(cause)}. It prepares the item again when its title or text changes, when the preparation switch is turned off and on again, or once Refine is pressed on it.`;
/** The first line of a preparation's conversation.md. */
export const preparationStartedLine = (item: string, title: string): string => `Interloq prepares the questions of item ${item} (${title}) unattended: the question list, its review and the explanations of its terms.`;
/** A preparation's outcome lines in its conversation.md. */
export const preparationPreparedLine = (item: string, count: number): string => `Prepared ${count} question${count === 1 ? "" : "s"} for item ${item}, written as comments on the item.`;
export const preparationSetAsideLine = (item: string, cause: PreparationCause): string => `Item ${item} was set aside, because ${preparationCauseText(cause)}.`;
export const preparationNotWrittenLine = (item: string, reason: string): string => `The preparation of item ${item} could not be recorded on the item: ${reason}`;
export const PREPARATION_STOPPED = "**Preparation stopped.**";
/** A refinement run that uses a current preparation (issue #131): which one, by its comment key, its records directory's name. */
export const preparationUsedLine = (key: string): string => `This item's questions were prepared and reviewed in advance (${key}); the first one is asked at once.`;
/** In place of the terms choice line (requirements Q5): for a prepared item the Refinement tab's choice of terms has no effect. */
export const PREPARED_TERMS_CHOICE_LINE = `The questions and the explanations of their terms come from the preparation, which ${REVIEWER} reviewed; the Refinement tab's choice of terms has no effect for this item.`;
/** A deletion of the preparation's comments after the item was refined that failed for good; the run does not halt. */
export const preparationCleanupFailedLine = (item: string, cause: string): string => `The prepared questions' comments on item ${item} could not all be deleted: ${cause}. They are not used again, since the item's refinement record follows them.`;
/** Why an item whose preparation could not be recorded on it is set aside, as its mark says it (issue #131). */
export const preparationNotWrittenReason = (reason: string): string => `its prepared questions could not be written to the item: ${reason}`;

// ---- the page's preparation control and marks (issue #131) -------------------------------------------------------
/** The switch above the Refinement list (requirements Q4); it asserts that the pass may prepare and nothing more. */
export const PREPARATION_SWITCH_LABEL = "Prepare the questions of marked items";
/** What the status line under the switch says. */
export const preparationStatusText = (status: PreparationStatus): string => {
  switch (status._tag) {
    case "Off":
      return "Off: no item is prepared.";
    case "Idle":
      return "On: nothing is left to prepare.";
    case "Preparing":
      return `Preparing the questions of item ${status.item}: ${status.title}`;
    case "Unavailable":
      return `On, but the marked items could not be listed: ${status.notice}`;
  }
};
/** An item's marks in the Refinement list (requirements Q6). */
export const PREPARING_MARK = "Preparing questions…";
export const preparedMarkText = (questions: number): string => (questions === 0 ? "No question needed" : `Questions prepared (${questions})`);
export const setAsideMarkText = (reason: string): string => `Set aside: ${reason}`;
/** On a prepared item's row (requirements Q5: the page says so): the choice of terms above it does not apply to it. */
export const PREPARED_TERMS_NOTE = "Its terms were explained and reviewed when it was prepared, so the choice of terms above does not apply to it.";

/** The name of the dashboard's heading of the document under review, by the subject the loop reviews (issue #86). */
export const documentLabel = (subject: SubjectId): string =>
  subject === "update"
    ? "Issue brought up to date"
    : subject === "amendment"
    ? "Amendment of a rule"
    : subject === "questions" || subject === "questionReading"
    ? "Question list"
    : subject === "terms"
      ? "Terms"
      : subject === "requirements"
        ? "Requirements"
        : "plan" in subject
          ? "Plan"
          : "work" in subject
            ? "Changes under review"
            : "decision" in subject
              ? "Draft analysis"
              : "Verdict";

// ---- Bring Up to Date (issue #216) ----------------------------------------------------------------------------------

/** What a subject's lines call Codex's pass over it: a check in Bring Up to Date (requirements "Name"), a review otherwise. */
/** How a text names the reviewed file in a loop by its pass (W1-R1-2): the review's wording unchanged. */
const fileUnder = (pass: PassNoun): string => (pass === "check" ? "the file being checked" : "the file under review");
/** The line of a review or check that raised no issue (W1-R1-2), shown on the page as Codex's message. */
export const noIssueLine = (subject: SubjectId): string => (passNoun(subject) === "check" ? "No issue: the check found nothing left to correct." : "No issue: the review has converged.");
export const passNoun = (subject: SubjectId): PassNoun => (subject === "update" ? "check" : "review");

/** The marker lines of the section `Refined using Interloq` (src/refinement.ts re-exports them). */
export const OPENING_LINE = "## Refined using Interloq";
export const CLOSING_LINE = "_End of the section Refined using Interloq._";

/** The phase's name on the rail, on the page and in the records (requirements "Name"). Codex's pass in it is a check. */
export const UPDATE_PHASE = "Bring Up to Date";
/** The id prefix of the check's points: U-R<n>-<i>. */
export const UPDATE_ID_PREFIX = "U";
/** Records of the phase, named in its prompts. */
const ISSUE_FILE = pathOf({ kind: "issue" });
const ISSUE_BEFORE_FILE = pathOf({ kind: "issueBefore" });
const CITED_FILE = pathOf({ kind: "cited" });
const UPDATE_LOG_FILE = pathOf({ kind: "log", subject: "update" });
/**
 * A sentence every check prompt of the phase contains, which test/helpers.ts's scripted reviewer recognizes (S8), so a
 * scenario scripts the phase's checks apart from its other reviews.
 */
export const UPDATE_MARKER = "This check brings the issue up to date with the project as it is now.";
/** The proceed choice of the phase's round limit: nothing is written and Gather Requirements uses the issue as filed. */
export const PROCEED_WITHOUT_UPDATE = "Go on to Gather Requirements with the issue as filed; nothing is written to it.";

/**
 * The phase's texts to Codex say check, never review (requirements "Name"): the shared log rules, written for every
 * reviewed file, are reworded word by word; the field value 'review' of a log entry's source is kept as it is.
 */
const isPathToken = (token: string): boolean => token.includes("/") || /\w-review|review-\w/u.test(token) || /\.(json|md|jsonl|diff|log)\b/u.test(token);
/** Rewords the prose of a text, word by word, and leaves every path token (W1-R1-1) as it is. */
export const asCheck = (text: string): string =>
  text
    .split(/(\s+)/u)
    .map((token) =>
      /^\s*$/u.test(token) || isPathToken(token)
        ? token
        : token.replace(/(?<!')\b([Rr])eview(s|ed)?\b(?!')/gu, (_m, r: string, suffix: string | undefined) => `${r === "R" ? "C" : "c"}heck${suffix === "s" ? "s" : suffix === "ed" ? "ed" : ""}`),
    )
    .join("");

/**
 * Issue #216 (Q4): the counterpart of WORDING_DISPUTES for the phase. A disagreement about a fact of the code is
 * settled by the agents; one Claude Code marks as about what the developer asked for goes to him if Codex raises it again.
 */
export const FACT_DISPUTES = `In this check a disagreement between Codex and Claude Code about a fact of the code (what a file holds, where a reference points, whether something is built) is not put to the developer: both can read the project, and settling it is what this check is for. Claude Code's disposition stands, its rationale goes back to Codex in the next round, and Codex accepts it or argues again with the evidence. A disagreement about what the developer asked for or decided is not about a fact: Claude Code marks it on its disposition (${TASK_DISPUTE_FIELD}), and if Codex raises it again the developer is asked, with both readings as his options.`;

const issueRecords = (root: RunRoot): string =>
  `${runDir(root)}/${ISSUE_FILE} holds the issue's title and text as they now stand (title, text), the outcome (outcome: current, or obsolete with its reason), the passages of the developer's that Claude Code declared (developer_passages), and protected: every passage of the developer's the title or text must keep verbatim. ${runDir(root)}/${ISSUE_BEFORE_FILE} holds the title and text as the issue was read when the run began. ${runDir(root)}/${CITED_FILE} holds the current title, text and open or closed state of every issue the item cites, and of every issue those cite.`;

/** Codex's check of the issue (issue #216): statements of fact against the project as it is now. */
export function updateCheckPrompt(root: RunRoot, round: number, thread: ReviewThread): string {
  const log = UPDATE_LOG_FILE;
  return asCheck(
    `${UPDATE_MARKER}\n` +
      byThread(round, thread, log, root, () => `${laterRound(root, ISSUE_FILE, log, UPDATE_ID_PREFIX, round)}\n${FACT_DISPUTES}`, () => `${issueRecords(root)}
An issue states facts as they were when it was filed; other changes have since altered the project. Examine the title and text of ${ISSUE_FILE} against the codebase, CLAUDE.md, the project's documentation and ${CITED_FILE}. Do not modify any file.
Raise a point for: each statement that is no longer true; each reference (a file, a line, an identifier, an issue, a decided behavior, an issue said to be open or closed) that no longer points where it says; each instruction an earlier change has already carried out or made obsolete. Give the evidence: the file and line, or the cited issue, that shows it.
A passage of the developer's own (an instruction, a decision, a quotation of his) is his to decide: where it no longer fits the project, raise it as a point for him to decide, never as text to rewrite.
Raise a point where developer_passages omits such a passage or does not quote it exactly.
Where the whole issue is already built or replaced, raise that as one point, with the evidence; where outcome is obsolete, check that claim.
Raise nothing about style, wording or scope: only what is no longer true of the project.
Put the passage's first words, or 'title', in the location field.
${logRules(root, log, UPDATE_ID_PREFIX, round)}
${FACT_DISPUTES}`),
  );
}

const PASSAGE_RULE = `Keep every instruction, decision and quotation of the developer's verbatim, in the title as in the text, every passage of protected included, and list each in developer_passages exactly as it stands in your title or text. Where an instruction of his itself no longer fits the project (it asks for something already built, or a later decision of his overruled it), change nothing of it: put the point to the developer in questions_for_user, under the rule on whether to ask below, which decides whether it is asked now or left to the questions that follow this phase.`;
const ISSUE_FIELDS_RULE = `Return in issue the whole title (one line, not blank) and the whole text after your corrections, including what did not change. The text is the developer's text alone: never include the section that begins with the line "${OPENING_LINE}" and ends with the line "${CLOSING_LINE}", nor either line. Correct only statements of fact; change nothing else. Set outcome to { kind: "obsolete", reason } only where the whole issue is already built or replaced, the reason stating what built or replaced it; otherwise { kind: "current" }. The program writes ${ISSUE_FILE}.`;

/** Claude Code's response to a check (issue #216). */
export function updateRespondPrompt(root: RunRoot, round: number): string {
  return `${recordPath(root, { kind: "review", subject: "update", round })} contains Codex's check of the issue in ${runDir(root)}/${ISSUE_FILE}.
${issueRecords(root)}
${respondRules(root, "you correct the title or text for it")}
${FACT_DISPUTES}
${TASK_DISPUTE_RULE}
${ISSUE_FIELDS_RULE}
${PASSAGE_RULE}
Do not modify any file.`;
}

/** The application of the developer's answers to the issue (issue #216). */
export const updateApplyDecisionsPrompt = (root: RunRoot): string => `${runDir(root)}/user-decisions.md has new entries. Read the file.
${issueRecords(root)}
Apply the developer's answers to the title and text of ${runDir(root)}/${ISSUE_FILE}. Change a passage of his only as his answer decides, and list each such change in decided, with before the passage exactly as it stood and after the passage as his answer has it ("" where his answer removes it).
${ISSUE_FIELDS_RULE}
${PASSAGE_RULE}
Do not modify any file.`;

/** What the program refuses in a reply of the phase (issue #216): each with the passage or the reason it concerns. */
/**
 * Issue #232: what a response can do wrong against the corrections accepted earlier in its review loop, in the order
 * src/keptCorrections.ts reports them. `passage` is "" where the kind names none.
 */
export const KEPT_CORRECTION_PROBLEM_KINDS = ["entryMissing", "entryDuplicate", "entryNotAccepted", "passageBlank", "passageNotInReply", "correctionMissing"] as const;
export type KeptCorrectionProblem = Readonly<{ kind: (typeof KEPT_CORRECTION_PROBLEM_KINDS)[number]; id: string; passage: string }>;
/**
 * A passage no field holds verbatim but one holds within its allowance of character edits (nearPassage of
 * src/nearPassage.ts), whose field's text is kept in its place: one the implementer named for an accepted correction
 * (issue #297), or one recorded for a correction earlier in the review (issue #308).
 */
export type PassageReplacement =
  | Readonly<{ kind: "named"; id: string; named: string; kept: string; edits: number }>
  | Readonly<{ kind: "recorded"; id: string; recorded: string; kept: string; edits: number }>;
/** Issue #297: the heading of the note written to conversation.md for each passage taken from the file. */
export const PASSAGE_TAKEN_HEADING = "Passage taken from the file:";
const charactersApart = (edits: number): string => `${edits} ${edits === 1 ? "character" : "characters"} apart`;
/** Issues #297 and #308: the note of a passage taken from the file in place of the one named or recorded. */
export function passageReplacedNote(r: PassageReplacement): string {
  switch (r.kind) {
    case "named":
      return `**${PASSAGE_TAKEN_HEADING}** ${IMPLEMENTER_AT_START} named ${codeSpan(r.named)} for ${r.id}; the file holds ${codeSpan(r.kept)}, ${charactersApart(r.edits)}, which is recorded as the passage the correction is kept by.\n\n`;
    case "recorded":
      return `**${PASSAGE_TAKEN_HEADING}** The passage recorded for ${r.id} earlier in this review, ${codeSpan(r.recorded)}, is not in the file; the file holds ${codeSpan(r.kept)}, ${charactersApart(r.edits)}, which is recorded as the passage the correction is kept by.\n\n`;
  }
}
/** One problem of a response against its accepted corrections, as the repair prompt and the halt name it. */
export function keptCorrectionProblemText(p: KeptCorrectionProblem): string {
  switch (p.kind) {
    case "entryMissing":
      return `${CORRECTION_PASSAGES_FIELD} has no entry for ${p.id}, which you accept`;
    case "entryDuplicate":
      return `${CORRECTION_PASSAGES_FIELD} has two entries for ${p.id}`;
    case "entryNotAccepted":
      return `${CORRECTION_PASSAGES_FIELD} has an entry for ${p.id}, which is neither accepted in this response nor a correction accepted earlier in this review`;
    case "passageBlank":
      return `${CORRECTION_PASSAGES_FIELD} names a blank passage for ${p.id}`;
    case "passageNotInReply":
      return `the passage ${JSON.stringify(p.passage)} named for ${p.id} is not in the file you return`;
    case "correctionMissing":
      return `the passage ${JSON.stringify(p.passage)}, which carries the correction you accepted for ${p.id}, is no longer in the file you return`;
  }
}
/**
 * The rule that keeps the corrections accepted earlier in a review loop (issue #232), one sentence per problem the check
 * of src/keptCorrections.ts reports, so the prompt and the check have one source: the repair prompt of a problem repeats
 * the sentence of its kind.
 */
export const KEEP_CORRECTIONS_SENTENCES: Readonly<Record<(typeof KEPT_CORRECTION_PROBLEM_KINDS)[number], string>> = {
  entryMissing: `In ${CORRECTION_PASSAGES_FIELD}, give one entry for every issue you accept in full or in part in this response: its id, and in passages the passages of the file you return that carry the correction, each verbatim from one field.`,
  entryDuplicate: "Give at most one entry per issue id.",
  entryNotAccepted: `Give an entry only for an issue you accept in full or in part in this response, or to restate a correction you made for an issue accepted earlier in this review: where an amendment you make now rewords a passage of such a correction that still stands, give an entry with that earlier issue's id and its passages as they now read.`,
  passageBlank: "Every passage has a character other than whitespace; give an empty list of passages only where the correction removed text and added none.",
  passageNotInReply: "Every passage you name stands in the file you return, verbatim except for whitespace, within one field (a step's text, a question's context, a sense, an argument).",
  correctionMissing: `Every correction you made for an issue you accepted earlier in this review stands: return each passage the log lists in ${KEPT_PASSAGES_FIELD} in the file, verbatim except for whitespace, within one field, unless a disposition of this response sets reverses to that issue's id (a reversal, which the user then decides; a reverses naming the disposition's own id or an issue that is not an accepted correction does not count). A self-correction of yours does not withdraw it.`,
};
/**
 * Which entries of the log carry passages to keep (work review 1 of issue #232, W1-R1-1): the entries keptBaselineOf of
 * src/keptCorrections.ts reads, so the rules state exactly the rule the check applies.
 */
export const KEPT_CORRECTIONS_SCOPE_SENTENCE = `Only the current entries of this review count: an entry marked superseded carries nothing to keep, a decision of the user on an issue ends the protection of its correction, and an entry of an earlier review in the same log file, one whose phase is not this review's (such as an earlier planning phase), does not count.`;
/** The rule in the four responses that rewrite their reviewed file whole, the log named by its path. */
/** Issue #309: what the check does with a response that still lacks a recorded passage after its repair turn. */
export const KEPT_CORRECTIONS_UNKEPT_SENTENCE = "Where a recorded passage is still missing after that turn, the response is accepted and that correction keeps no recorded passage, and the reviewer is asked to verify that the correction still stands.";
export function keepCorrectionsRule(root: RunRoot, logFile: string): string {
  return `${runDir(root)}/${logFile} lists, in each entry's ${KEPT_PASSAGES_FIELD}, the passages that carry the correction you made for that issue earlier in this review. ${KEPT_CORRECTIONS_SCOPE_SENTENCE}
${KEPT_CORRECTION_PROBLEM_KINDS.map((k) => KEEP_CORRECTIONS_SENTENCES[k]).join("\n")}
Before returning, check your revision against every such entry with ${KEPT_PASSAGES_FIELD}. The program refuses a response that drops a recorded passage or misnames one, and gives you one turn to correct it. ${KEPT_CORRECTIONS_UNKEPT_SENTENCE}`;
}
/** The rule in the application of the user's decisions, which has no field to restate a passage (issue #232). */
export function keepCorrectionsApplyRule(root: RunRoot, logFile: string): string {
  return `${runDir(root)}/${logFile} lists, in each entry's ${KEPT_PASSAGES_FIELD}, the passages that carry the corrections you made for issues accepted earlier in this review. Keep the passages of those entries verbatim in the file you return unless a decision of the user requires changing it. ${KEPT_CORRECTIONS_SCOPE_SENTENCE}`;
}
/** Issue #286: the closest text of the returned file to a missing passage, as the repair prompt names it. */
export function closestTextClause(closest: ClosestText): string {
  if (closest.kind === "none") return "no text of the file resembles it";
  const quoted = closest.runs.map((r) => JSON.stringify(r));
  if (quoted.length === 1) return `the closest text of the file is ${quoted[0]}`;
  return `the closest texts of the file, equally close, are ${quoted.slice(0, -1).join(", ")} and ${quoted.at(-1)}`;
}
/** Issue #286: what the repair turn does with the closest text named for a missing passage. */
export const CLOSEST_TEXT_SENTENCE = `Where a passage is missing and the closest text of the file is named, and that text carries the correction, name it in ${CORRECTION_PASSAGES_FIELD} exactly as it stands (for a correction accepted earlier in this review, as an entry restating that issue's id); where no text of the file resembles the passage, the correction was dropped: restore it in the file.`;
/** The kinds of problem that concern a passage not found in the file, whose line names the closest text (issue #286). */
const namesClosestText = (p: KeptCorrectionProblem): boolean => p.kind === "passageNotInReply" || p.kind === "correctionMissing";
/**
 * The validation repair turn of a response refused for its accepted corrections (issue #232); S4 of its plan words the
 * rule. `texts` are the texts of the file the reply returns, the ones the check searched: for each passage not found,
 * the prompt names the closest of them (issue #286).
 */
export const keptCorrectionsRepairPrompt = (problems: readonly KeptCorrectionProblem[], texts: readonly string[]): string =>
  validationRepairPrompt(
    problems.map((p) => (namesClosestText(p) ? `${keptCorrectionProblemText(p)}; ${closestTextClause(closestText(p.passage, texts))}` : keptCorrectionProblemText(p))),
    [...KEPT_CORRECTION_PROBLEM_KINDS.filter((k) => problems.some((p) => p.kind === k)).map((k) => KEEP_CORRECTIONS_SENTENCES[k]), ...(problems.some(namesClosestText) ? [CLOSEST_TEXT_SENTENCE] : [])],
  );

export const ISSUE_TEXT_PROBLEM_KINDS = ["invalidText", "blankReason", "blankPassage", "passageNotInReply", "notTheDevelopers", "protectedMissing", "decidedBeforeMissing", "decidedAfterMissing"] as const;
export type IssueTextProblem = Readonly<{ kind: (typeof ISSUE_TEXT_PROBLEM_KINDS)[number]; subject: string }>;
const INVALID_TEXT_WORDS: Readonly<Record<string, string>> = {
  blankTitle: "the title is blank",
  multiLineTitle: "the title holds a line break",
  markerLine: `the text holds the line "${OPENING_LINE}" or "${CLOSING_LINE}"`,
};
const issueTextProblemText = (p: IssueTextProblem): string => {
  switch (p.kind) {
    case "invalidText":
      return INVALID_TEXT_WORDS[p.subject] ?? p.subject;
    case "blankReason":
      return "the outcome is obsolete with a blank reason";
    case "blankPassage":
      return "developer_passages holds a blank entry";
    case "passageNotInReply":
      return `developer_passages names a passage that is in neither the title nor the text: ${p.subject}`;
    case "notTheDevelopers":
      return `developer_passages names a passage that was not the developer's (it is in neither the issue as read nor protected, and no answer of his gave it): ${p.subject}`;
    case "protectedMissing":
      return `a passage of the developer's is no longer in the title or the text verbatim: ${p.subject}`;
    case "decidedBeforeMissing":
      return `decided names, as before, a passage that is not in the title or text as they stood: ${p.subject}`;
    case "decidedAfterMissing":
      return `decided names, as after, a passage that is in neither the title nor the text returned: ${p.subject}`;
  }
};
/** The halt after a second refused reply (PassageMissing). */
/** The halt of a classification of the requirements review's findings refused twice (issue #47). */
/** Issue #47: one problem of the classification of the requirements review's accepted findings, in words. */
export function findingProblemText(problem: FindingProblem): string {
  switch (problem.kind) {
    case "missing":
      return `the accepted issue ${problem.id} has no entry in findings`;
    case "notAccepted":
      return `findings has an entry for ${problem.id}, which is not an issue you accepted or partially accepted in this response`;
    case "duplicate":
      return `findings has more than one entry for ${problem.id}`;
    case "blankSource":
      return `the 'answered' entry for ${problem.id} has a blank source`;
    case "blankChange":
      return `the 'reopened' entry for ${problem.id} has a blank changed`;
    case "documentUnchanged":
      return `requirements is null or unchanged, although findings classifies ${problem.ids.join(", ")} as 'answered' or 'corrected'`;
  }
}
/** The halt of a classification of the requirements review's findings refused twice (issue #47). */
export const findingsInvalidText = (problems: readonly FindingProblem[]): string =>
  `the classification of the requirements review's accepted findings is invalid: ${problems.map(findingProblemText).join("; ")}`;
/**
 * Issue #47: how Claude Code classifies each accepted finding of the requirements review, shared by the response prompt
 * and the repair prompt, which findingsValidation checks.
 */
export const FINDINGS_RULES = `For each issue you accepted or partially accepted, return exactly one entry in findings with its id, and none for any other issue:
- 'answered': the user already answered the point, in user-decisions.md or in the clarification recorded in conversation.md; set source to the file and quote his answer, and write his answer into requirements. Nothing is asked.
- 'corrected': the document needs a correction that needs no answer of the user's (a contradiction, a wording, a fact of the codebase, a point the rule on whether to ask lets you settle); write the correction into requirements. Nothing is asked.
- 'unresolved': the rule on whether to ask requires the user's knowledge or decision; the program puts it to him in a follow-up clarification.
- 'reopened': the user answered the point, but what his answer rested on changed; set changed to what changed; the program puts it to him again in the follow-up clarification.
requirements is the complete requirements.md with every 'answered' and 'corrected' finding written in, or null where there is none; the program writes it.`;
/** Issue #267: one problem of an amendment of an execution's report. */
export function amendmentProblemText(problem: AmendmentProblem): string {
  switch (problem.kind) {
    case "missing":
      return `the correction ${problem.id} has no entry in amendments`;
    case "unknown":
      return `amendments has an entry for ${problem.id}, which is not a correction this amendment is for`;
    case "duplicate":
      return `amendments has more than one entry for ${problem.id}`;
    case "blank":
      return `the amendment of ${problem.id} has a blank text`;
  }
}
/** Issue #267: the heading of an amendment of an execution's report in conversation.md. */
export const REPORT_AMENDMENT_HEADING = "Amendment of the execution's report";
/** Issue #267: the amendment in conversation.md, each correction's id with its cycle and text. */
export const reportAmendmentMarkdown = (amendments: readonly Readonly<{ id: string; round: number; text: string }>[]): string =>
  `**${REPORT_AMENDMENT_HEADING}:**\n\n${amendments.map((a) => `- **[${a.id}]** (cycle ${a.round}) ${a.text}`).join("\n")}\n\n`;
/** Issue #267: the halt's text of an amendment refused twice. */
export const recordsAmendmentInvalidText = (problems: readonly AmendmentProblem[]): string => `the amendment of the execution's report is invalid: ${problems.map(amendmentProblemText).join("; ")}`;
/** Issue #267: what an amendment must hold, shared by its prompt and its repair prompt, which recordsAmendmentValidation checks. */
export const RECORDS_AMENDMENT_RULE = "Return in amendments exactly one entry for each correction listed below, with its id and, in text, what to add to or correct in the execution's report; give no entry for any other id, and no blank text.";
/** Issue #267: the repair turn of an amendment refused for its problems. */
export const recordsAmendmentRepairPrompt = (problems: readonly AmendmentProblem[]): string => validationRepairPrompt(problems.map(amendmentProblemText), [RECORDS_AMENDMENT_RULE]);
/** Issue #267, S10: what the amendment prompt says of a self-correction overridden by the same cycle's disposition. */
const OVERRIDDEN_SELF_CORRECTION_SENTENCE = "a self-correction overridden by the same cycle's disposition has no effect and does not qualify the accepted correction.";
/** Issue #267, S10: one entry of a collected id's log as the amendment prompt shows it, from the fields the log persists. */
const amendmentEntryLine = (e: LogEntry, log: readonly LogEntry[]): string => {
  switch (e.source) {
    case "review": {
      const resolution = e.resolution === null ? "" : ` Your resolution: ${e.resolution.text}`;
      return `Cycle ${e.round}, Codex raised it (${e.location}): Codex's problem: ${e.problem} Codex's evidence: ${e.evidence} Your disposition: ${e.action}. Your rationale: ${e.rationale}${resolution}`;
    }
    case "self_correction":
      if (overriddenSelfCorrection(e, log)) return `Cycle ${e.round}, your self-correction (${e.action}), overridden by that cycle's disposition, so it has no effect: ${e.rationale}`;
      return e.action === "correction_disputed" ? `Cycle ${e.round}, you withdrew your correction: ${e.rationale}` : `Cycle ${e.round}, your self-correction (${e.action}): ${e.rationale}`;
    case "user":
      return `Cycle ${e.round}, the developer decided: ${e.rationale}`;
  }
};
/** Issue #269: every entry of each correction's id in this code review, superseded ones included, in the log's order (W1-R1-S3-1). */
const logEntriesText = (issues: readonly CollectedIssue[], entries: readonly LogEntry[], head: (issue: CollectedIssue) => string): string =>
  issues.map((issue) => [`- ${head(issue)}`, ...entries.filter((e) => e.id === issue.id).map((e) => `  ${amendmentEntryLine(e, entries)}`)].join("\n")).join("\n");
/** Issues #267 and #269: an execution's report as the amendment and the in-place call are given it. */
const executionReportText = (root: RunRoot, phase: number, outcome: ExecOutcome): string => {
  const steps = [...new Set(outcome.testFirst.map((r) => r.step))];
  const testFirst = steps.length === 0 ? NO_TEST_FIRST_REPORTED : steps.map((step) => `${step}:\n${testFirstText(outcome, step)}`).join("\n");
  return `The report of execution phase ${phase} (${recordPath(root, { kind: "execution", phase })}):
Status: ${outcome.status}
Summary: ${outcome.summary}
Remaining work: ${outcome.remainingWork === "" ? "(none)" : outcome.remainingWork}
Question: ${outcome.question === "" ? "(none)" : outcome.question}
The check commands it reported, per step:
${reportedChecksText({ outcome, plan: "" })}
The test-first record it reported, per step:
${testFirst}`;
};
/**
 * Issue #267: the amendment of execution k's report that applies the corrections its code review collected, which both
 * agents stated change only the run's records; in the code review's own session, read-only.
 */
export function recordsAmendmentPrompt(root: RunRoot, phase: number, issues: readonly CollectedIssue[], entries: readonly LogEntry[], outcome: ExecOutcome): string {
  return `In code review ${phase} you accepted the corrections below, and you and Codex both stated that each changes only the report of execution phase ${phase}, ${recordPath(root, { kind: "execution", phase })}, and nothing in the project. Interloq applies them by an amendment of that report, recorded beside it, without a new plan.
You cannot use any tool and cannot modify any file in this call: the report and the corrections are below. Answer with the final structured output only.
${RECORDS_AMENDMENT_RULE} Each text states only facts that the report, the review and its log already show, and nothing about the project changing.

The corrections, each with every entry of its issue log in this code review, in order. The correction to record is the part you accepted, as any later entry qualifies it; a later cycle that rejects what Codex raised again does not withdraw the part already accepted, and ${OVERRIDDEN_SELF_CORRECTION_SENTENCE}
${logEntriesText(issues, entries, (issue) => `${issue.id} (first accepted in cycle ${issue.round})`)}

${executionReportText(root, phase, outcome)}`;
}
export type InPlaceProblemKind = InPlaceProblem["kind"];
/** Issue #269: one problem of a reply of the call that makes a code review's corrections in place. */
export function inPlaceProblemText(problem: InPlaceProblem): string {
  switch (problem.kind) {
    case "missing":
      return `the correction ${problem.id} has no entry in corrections`;
    case "unknown":
      return `corrections has an entry for ${problem.id}, which is not a correction this call is for`;
    case "duplicate":
      return `corrections has more than one entry for ${problem.id}`;
    case "wrongKind":
      return `the outcome of ${problem.id} is neither its kind nor "notMade"`;
    case "blank":
      return `the outcome of ${problem.id} has a blank field`;
  }
}
/** Issue #269: the halt's text of an in-place reply refused twice. */
export const inPlaceCorrectionInvalidText = (problems: readonly InPlaceProblem[]): string => `the corrections made in place are invalid: ${problems.map(inPlaceProblemText).join("; ")}`;
/** Issue #269: what an in-place reply must hold, shared by its prompt and its repair prompt, which inPlaceValidation checks. */
export const IN_PLACE_RULE = `Return in corrections exactly one entry for each correction listed below, with its id and its outcome: for a "records" correction { "kind": "records", "text": … }, what to add to or correct in the execution's report; for a "trivial" correction { "kind": "trivial", "change": …, "commit": … }, what you edited and the hash of the commit that holds it; and for a correction that turned out to need more than its kind allows, or that you could not carry out, { "kind": "notMade", "reason": … }. Give no entry for any other id, no other kind, and no blank field.`;
/** Issue #269: the repair turn of an in-place reply refused for its problems. */
export const inPlaceRepairPrompt = (problems: readonly InPlaceProblem[]): string => validationRepairPrompt(problems.map(inPlaceProblemText), [IN_PLACE_RULE]);
/**
 * Issue #269: the call that makes a code review's records and trivial corrections in place, in the review's own
 * session, which may edit the project, run commands and commit, and may not ask.
 */
export function inPlaceCorrectionPrompt(root: RunRoot, phase: number, round: number, issues: readonly CollectedIssue[], entries: readonly LogEntry[], report: ExecOutcome, checks: StepChecks): string {
  return `In code review ${phase} you accepted the corrections below, and you and Codex both stated the kind of each. None needs a new plan: make them now, in this session, and cycle ${round + 1} of the review reviews what you did.
- "records": give the text to add to or correct in the report of execution phase ${phase}, ${recordPath(root, { kind: "execution", phase })}, and edit no file; Interloq records it beside the report.
- "trivial": make the edit; run the checks its changed files touch, under the rule below; commit it as the project's own instructions direct; report the change and the commit's hash.
- A correction that turns out to need more than its kind allows, or that you cannot carry out: report "notMade" with the reason, and change nothing for it.
Ask no question: this call may not ask. Before making a correction, look at git status and git log, so that a correction already made, by an earlier attempt of this call, is not made twice. Edit nothing under ${runDir(root)}, and neither ${recordPath(root, { kind: "planFile" })} nor ${recordPath(root, { kind: "plan" })}.
${planStepCheckRule(checks)}
${IN_PLACE_RULE}

The corrections, each with its kind and every entry of its issue log in this code review, in order; ${OVERRIDDEN_SELF_CORRECTION_SENTENCE}
${logEntriesText(issues, entries, (issue) => `${issue.id} (${issue.scope}, first accepted in cycle ${issue.round})`)}

${executionReportText(root, phase, report)}`;
}
/** Issue #269: one outcome of a batch, as the next cycle's review is told it. */
const inPlaceOutcomeText = (outcome: InPlaceOutcome): string => {
  switch (outcome.kind) {
    case "records":
      return `the report amended: ${outcome.text}`;
    case "trivial":
      return `edited in commit ${outcome.commit}: ${outcome.change}`;
    case "notMade":
      return `not made: ${outcome.reason}`;
  }
};
/** Issue #269: the heading of a batch of corrections made in place in conversation.md. */
export const IN_PLACE_HEADING = "Corrections made in place";
/** Issue #269: a batch in conversation.md, each correction's id with its cycle, its kind and its outcome. */
export const inPlaceCorrectionsMarkdown = (corrections: readonly Readonly<{ id: string; round: number; outcome: InPlaceOutcome }>[]): string =>
  `**${IN_PLACE_HEADING}:**\n\n${corrections.map((c) => `- **[${c.id}]** (cycle ${c.round}, ${c.outcome.kind}) ${inPlaceOutcomeText(c.outcome)}`).join("\n")}\n\n`;
/** A fence longer than any run of backticks in the text, at least three, so the text cannot end its block. */
export const fenceFor = (text: string): string => "`".repeat(Math.max(3, 1 + Math.max(0, ...(text.match(/`+/gu) ?? []).map((r) => r.length))));
/** Issue #300: why the batch request reviews the batch alone. */
export const BATCH_ALONE_SENTENCE =
  "The earlier cycles of this code review reviewed the whole work, and the cycle before the batch raised no counted issue over it, so this request reviews this batch alone and not the rest of the work.";
/** Issue #300: the batch request's sentence where the batch changed no file of the project. */
export const BATCH_CHANGED_NO_FILE = "The batch changed no file of the project.";
/**
 * Issue #300: the one request of cycle `round` of code review `phase`, which reviews the batch made at the end of the
 * previous cycle alone: its corrections with their outcomes, and `diff`, the change it made to the project from the tree
 * the previous cycle reviewed. Always the first request of a session of its own.
 */
export function batchReviewPrompt(root: RunRoot, phase: number, round: number, record: InPlaceCorrectionFile, diff: string): string {
  const part: ReviewPart = { _tag: "Batch", round: record.round };
  const prefix = `W${phase}`;
  const log = pathOf({ kind: "log", subject: { work: phase } });
  const changePath = recordPath(root, { kind: "batchChange", phase, round: record.round });
  const fence = fenceFor(diff);
  const change =
    diff === ""
      ? `${BATCH_CHANGED_NO_FILE} Its change, from the tree cycle ${record.round} reviewed to the tree after the batch, is recorded empty in ${changePath}.`
      : `The change the batch made to the project, from the tree cycle ${record.round} reviewed to the tree after the batch, is in ${changePath}:\n${fence}\n${diff}\n${fence}`;
  return `${reviewPartLine(part)}
At the end of cycle ${record.round} of this code review, the implementer made these accepted corrections in place, recorded in ${recordPath(root, { kind: "inPlaceCorrection", phase, round: record.round })}:
${record.corrections.map((c) => `- ${c.id} (first accepted in cycle ${c.round}): ${inPlaceOutcomeText(c.outcome)}`).join("\n")}
The amendments of the execution's report are in ${recordPath(root, { kind: "reportAmendment", phase })}.
${change}
Do not modify any file.
${BATCH_ALONE_SENTENCE}
Raise an issue for a correction that does not carry out what its issue asked, a correction reported not made, an amendment of the report that does not correct what its issue asked, or a defect the batch's change introduced, opening any file you need.
${LIFECYCLE_CHECK}
Put the file path, with a line number where it helps, in the location field.
${workEffectReviewRule("work")}
${correctionScopeReviewRule}
${WORK_ACCEPTED_NOT_REPEATED}
${MADE_IN_PLACE_RERAISE}
${logRules(root, log, prefix, round, part)}`;
}
/** The validation repair turn of a refused classification (issue #47). */
export const findingsRepairPrompt = (problems: readonly FindingProblem[]): string => validationRepairPrompt(problems.map(findingProblemText), [FINDINGS_RULES]);
/** Issue #47: what became of one accepted finding of the requirements review, said and written. */
export function requirementsFindingLine(finding: ClarificationFinding | WrittenFinding): string {
  switch (finding.kind) {
    case "answered":
      return `${finding.id}: you answered this already (${finding.source}); your answer is written into requirements.md and not asked again.`;
    case "corrected":
      return `${finding.id}: corrected in requirements.md; nothing for you to decide.`;
    case "unresolved":
      return `${finding.id}: put to you in the follow-up clarification.`;
    case "reopened":
      return `${finding.id}: put to you again, because ${finding.changed}.`;
  }
}
export const passageMissingText = (problems: readonly IssueTextProblem[]): string =>
  `The issue as ${IMPLEMENTER} brought it up to date was refused twice: ${problems.map(issueTextProblemText).join("; ")}.`;
/** The validation repair turn of the phase, built from the failure. */
export const passageRepairPrompt = (problems: readonly IssueTextProblem[]): string =>
  validationRepairPrompt(problems.map(issueTextProblemText), [PASSAGE_RULE, `Every passage of protected in ${ISSUE_FILE} must stand verbatim in your title or text.`]);

/** Issue #216: the phase's lines, said on the page and written to conversation.md. */
export const updateBeganLine = (item: string): string => `${UPDATE_PHASE}: ${REVIEWER_AT_START} checks item ${item}'s title and text against the project as it is now, before any question is asked.`;
export const citedUnreadableLine = (id: string, reason: string): string => `${UPDATE_PHASE}: the cited issue ${id} could not be read (${reason}); the check goes on without it.`;
export const UPDATE_UNCHANGED_LINE = `${UPDATE_PHASE}: the issue's title and text are up to date; nothing is written to the item.`;
export const updateAmendedLine = (added: number, removed: number): string => `${UPDATE_PHASE}: ${REVIEWER_AT_START} and ${IMPLEMENTER} agreed on corrections to the issue (${added} ${added === 1 ? "line" : "lines"} added, ${removed} removed).`;
export const updateObsoleteLine = (reason: string): string => `${UPDATE_PHASE}: ${REVIEWER_AT_START} and ${IMPLEMENTER} agreed that the whole issue is already built or replaced: ${reason}`;
export const UPDATE_NOT_AGREED_LINE = `${UPDATE_PHASE}: the check ended without agreement, so nothing is written to the item and the questions are asked of the issue as filed.`;
/** Issue #216: the line after Interloq wrote the corrected title and text to the item. */
export const issueUpdatedLine = (item: string): string => `${UPDATE_PHASE}: Interloq wrote the corrected title and text to item ${item}; its section "${OPENING_LINE}" and its labels are unchanged.`;
/** Issue #216 (Q1): the end of a refinement that found the issue already built or replaced. */
export const issueObsoleteLine = (item: string, reason: string, labeled: boolean): string =>
  `Item ${item} is already built or replaced (${reason}), so no question is asked. ${labeled ? "Interloq labeled it obsolete; it is in neither tab's list." : "No obsoleteLabel is configured, so it stays unrefined."} Interloq never closes an issue: close it yourself if it should be closed.`;

/** Issue #265: the implementer's guarded call as a halt of the records guard names it. */
export const guardedCallPhrase = (call: Exclude<GuardedCall, "reviewTurn">): string => {
  switch (call) {
    case "context":
      return "the context call of a question";
    case "workResponse":
      return "a work response";
    case "recordsAmendment":
      return "the amendment of an execution's report";
    case "inPlaceCorrection":
      return "a correction made in place";
    case "amendment":
      return "the call that drafts or revises the amendment of a rule";
  }
};
/**
 * Issue #278: the sentence a RecordsChanged halt adds where a changed path is named like a temporary file of Interloq's
 * own record writes (`isOwnTemporary` of src/snapshot.ts), since such a file points at Interloq rather than an agent;
 * "" for none.
 */
export const ownTemporaryNote = (paths: readonly string[]): string =>
  paths.length === 0
    ? ""
    : ` ${paths.join(", ")} ${paths.length === 1 ? "is a temporary file" : "are temporary files"} of Interloq's own record writes (<file>.tmp-<process id>-<n>): Interloq left ${paths.length === 1 ? "it" : "them"}, not an agent, which is a defect of Interloq.`;

// Issue #285: a Claude Code request made again in a new session after Claude Code refused its session as too long.
/** The sentence that opens every request made again in a new session after a refusal for length. */
export const FRESH_SESSION_SENTENCE =
  "This request is made in a new Claude Code session, because Claude Code refused the earlier session as too long; what the request relies on from that session is given below.";
/** The heading of an earlier request of the refused session, given to the new session. */
export const EARLIER_REQUEST_HEADING = "The earlier request:";
/** The heading of the reply to an earlier request, as recorded. */
export const EARLIER_REPLY_HEADING = "Your reply to it, as recorded:";
/** The heading of the request being made now. */
export const REQUEST_NOW_HEADING = "The request now:";
/** The heading of the first request of the phase's earlier session. */
export const SESSION_OPENING_HEADING = "The first request of this phase's earlier session:";
/** The headings of a review loop's replay context. */
export const REPLAYED_REVIEW_HEADING = "Codex's review of this cycle:";
export const REPLAYED_LOG_HEADING = "The entries of this review's issue log:";
/** One earlier request and its reply, as given to a new session. */
export type ReplayedExchange = Readonly<{ prompt: string; reply: string }>;
/** A text under its heading, the one form of every section of a replayed request. */
const headed = (heading: string, body: string): string => `${heading}\n\n${body}`;
/** A request made again in a new session: the sentence, the context, each earlier exchange in order, then the request. */
export const freshSessionPrompt = (context: string | null, exchanges: readonly ReplayedExchange[], prompt: string): string =>
  [
    FRESH_SESSION_SENTENCE,
    ...(context === null ? [] : [context]),
    ...exchanges.flatMap((x) => [headed(EARLIER_REQUEST_HEADING, x.prompt), headed(EARLIER_REPLY_HEADING, x.reply)]),
    headed(REQUEST_NOW_HEADING, prompt),
  ].join("\n\n");
/** The opening of the phase's earlier session, under its heading. */
export const sessionOpeningText = (opening: string): string => headed(SESSION_OPENING_HEADING, opening);
/** What a review loop's response relies on from its session: the opening, this cycle's review, the loop's log entries and the reviewed file's current text. */
export const loopReplayContext = (opening: string, review: string, entries: string, fileLabel: string, fileText: string): string =>
  [sessionOpeningText(opening), headed(REPLAYED_REVIEW_HEADING, review), headed(REPLAYED_LOG_HEADING, entries), headed(`${fileLabel} as it now stands:`, fileText)].join("\n\n");
/** An execution call made again in a new session: the sentence, the phase's execute prompt, then the continuation. */
export const freshExecutionPrompt = (executePrompt: string, continuation: string): string =>
  [FRESH_SESSION_SENTENCE, headed("The execution phase's instructions:", executePrompt), headed(REQUEST_NOW_HEADING, continuation)].join("\n\n");
/** The line said and written when a request is made again in a new session. */
export const sessionReplacedLine = (session: string, message: string): string =>
  `${roleAndAgent("claude")} refused a request because its session ${session} was too long (${message.trim()}); the request is made again in a new session, which this phase's later requests continue.`;
/** The line said and written when a code review's response is made once more naming the change by its path (decision Q1). */
export const changeByPathLine = (phase: number, round: number, path: string, message: string): string =>
  `Code review ${phase}, cycle ${round}: the response's prompt was too long even for a new session (${message.trim()}); it is made once more in a new session that names the change by its path, ${path}, which ${IMPLEMENTER} may read and not change.`;

// The settings menu (issue #290).
export const SETTINGS_MENU_LABEL = "Settings";
export const COLOR_SCHEME_LABEL = "Color scheme";
export const COLOR_SCHEME_NAMES: Record<ColorScheme, string> = {
  vibrant2025: "Vibrant (2025)",
  vibrant2021: "Vibrant (2021)",
  tonalspot2025: "Tonal spot (2025)",
  tonalspot2021: "Tonal spot (2021)",
  expressive2025: "Expressive (2025)",
  expressive2021: "Expressive (2021)",
  neutral2025: "Neutral (2025)",
  neutral2021: "Neutral (2021)",
  fruitsalad2021: "Fruit salad (2021)",
  rainbow2021: "Rainbow (2021)",
};
export const COLOR_MODE_LABEL = "Light or dark";
export const COLOR_MODE_NAMES: Record<ColorMode, string> = { system: "Follow the system", light: "Light", dark: "Dark" };
// ---- The amendment of a rule that failed (issue #296) ---------------------------------------------------------------

/** The length of the draft's section as the issue renders it, which the prompts name and src/amendment.ts measures. */
export const AMENDMENT_DRAFT_CHARACTER_LIMIT = 32_000;
/** The id prefix of the review's points on the draft: A-R<n>-<i>. */
export const AMENDMENT_ID_PREFIX = "A";
const AMENDMENT_LOG = pathOf({ kind: "log", subject: "amendment" });
const AMENDMENT_DRAFT = pathOf({ kind: "amendmentDraft" });
/** The quotation rule of a run of another project (requirements Q3): nothing of its records quoted, Interloq's terms only. */
export const NO_PROJECT_QUOTES = "This run is in a project other than Interloq, and the amendment is filed as a public issue in Interloq's repository: quote nothing of the project's requirements, plan, code or code reviews, and state every point in terms of what Interloq did; name a record by its path instead of quoting it.";
/** The quotation rule appended to an amendment's prompt where the run is not Interloq's own, with what else it covers. */
const quotationRule = (own: boolean, also = ""): string => (own ? "" : `\n${NO_PROJECT_QUOTES}${also === "" ? "" : ` ${also}`}`);
/** One recurring correction as the draft's prompt and the issue's body list it: its id, its code review and its cycle. */
export const correctionIdentityLine = (c: RecurringCorrection): string => correctionIdentityShown(`\`${c.id}\``, c);
/** Code review 4 of issue #296: the same line with the id as the issue shows it, quoted or withheld. */
export const correctionIdentityShown = (shown: string, c: Readonly<{ review: number; cycle: number }>): string => `- ${shown}, code review ${c.review}, cycle ${c.cycle}`;
/** The draft's own rule: what it returns, and how it names the rule. */
const AMENDMENT_REPLY_RULE = (limit: number): string => `Return in 'draft':
- 'rule': either kind 'existing', with 'name' the rule of src/prompts.ts that should have prevented the failure, named by its exported name (such as TEST_FIRST_RULE) or, for an entry of QUESTION_RULES, as QUESTION_RULES.<id>, and 'amended_wording' the rule as it should read; or kind 'none', where no rule of src/prompts.ts bears on the failure, with 'new_rule' the wording of the rule that should exist;
- 'reason': why this rule, so amended, would have prevented the corrections that recurred, from the run's records;
- 'decided_behaviors': each decided behavior of Interloq the amendment touches, as CLAUDE.md numbers them (such as "behavior 7"), or an empty list.
None of these is blank, and the whole draft stays under ${limit} characters.`;

/** Where Interloq's rules and decided behaviors are installed, which the draft and every review of it read. */
const installedRulesSentence = (interloqRoot: string): string =>
  `Interloq's rules are in ${interloqRoot}/src/prompts.ts, and its decided behaviors are the section "Behaviour that is decided and must not change without the developer's instruction" of ${interloqRoot}/CLAUDE.md. Read the parts of these files you need; do not modify any file.`;

export function amendmentDraftPrompt(root: RunRoot, recurring: RecurringCorrections, interloqRoot: string, own: boolean): string {
  return `An implementation run of this project was sent back to refinement because its code reviews kept returning to planning for the previous revision's own work. Interloq's rules for refinement and planning, the prompt texts that its agents are given, should have prevented that. Draft an amendment of the rule that failed, which Interloq files as an issue for its developer; it changes nothing in effect.
The run's records are in ${runDir(root)}/: its requirements.md, its plan.json, its work-review-<k>/ directories and its ${pathOf({ kind: "log", subject: { work: 1 } })}.
${installedRulesSentence(interloqRoot)}
The corrections that recurred, each with the code review and the cycle that accepted it:
${recurring.corrections.map((c) => `${correctionIdentityLine(c)}: ${c.problem}\n  Accepted: ${c.rationale}`).join("\n")}
${AMENDMENT_REPLY_RULE(AMENDMENT_DRAFT_CHARACTER_LIMIT)}${quotationRule(own)}`;
}

export function amendmentReviewPrompt(root: RunRoot, round: number, thread: ReviewThread, own: boolean, interloqRoot: string): string {
  return `${amendmentReviewBody(root, round, thread, own)}\n${installedRulesSentence(interloqRoot)}`;
}

function amendmentReviewBody(root: RunRoot, round: number, thread: ReviewThread, own: boolean): string {
  return byThread(round, thread, AMENDMENT_LOG, root, () => laterRound(root, AMENDMENT_DRAFT, AMENDMENT_LOG, AMENDMENT_ID_PREFIX, round), () => `Claude Code, the planner, drafted an amendment of one of Interloq's rules, the prompt texts its agents are given, after an implementation run of this project was sent back because its code reviews kept returning to planning for the previous revision's own work. The draft is the field 'draft' of ${runDir(root)}/${AMENDMENT_DRAFT}; the run's records, its requirements.md, plan.json, work-review-<k>/ directories and code reviews' log, are in ${runDir(root)}/ and are the evidence. Do not modify any file.
Raise an issue where the amended rule would not have prevented this case, as the records show it, and where it contradicts a decided behavior of Interloq or another of its rules. Put the rule or the part of the draft in the location field.${quotationRule(own, `Each issue's problem, ${CONCERN_FIELD} and ${REMEDY_FIELD} likewise.`)}
${logRules(root, AMENDMENT_LOG, AMENDMENT_ID_PREFIX, round)}`);
}

export function amendmentRespondPrompt(root: RunRoot, round: number, own: boolean): string {
  return `${runDir(root)}/${pathOf({ kind: "review", subject: "amendment", round })} contains Codex's review of your draft of an amendment, ${runDir(root)}/${AMENDMENT_DRAFT}.
${respondRules(root, "you amend the draft for it")}
Return in 'draft' the whole draft as it now stands.
${AMENDMENT_REPLY_RULE(AMENDMENT_DRAFT_CHARACTER_LIMIT)}${quotationRule(own, `Each disposition's rationale, ${CONCERN_FIELD} and ${REMEDY_FIELD} likewise.`)}
Do not modify any file.`;
}

/** Code review 2 of issue #296 (W2-R3-1): the developer's answers the application carries, in a run of another project. */
export const AMENDMENT_DECISIONS_QUOTE_SENTENCE = "The developer's answers in user-decisions.md may hold the project's own words: carry what each decides into the draft in Interloq's terms, quoting none of them.";
export const amendmentApplyDecisionsPrompt = (root: RunRoot, own: boolean): string => `${runDir(root)}/user-decisions.md has new entries. Read the file and amend the draft in ${runDir(root)}/${AMENDMENT_DRAFT} where a decision requires it; return the whole draft in 'draft'.
${AMENDMENT_REPLY_RULE(AMENDMENT_DRAFT_CHARACTER_LIMIT)}${quotationRule(own, AMENDMENT_DECISIONS_QUOTE_SENTENCE)}
Do not modify any file.`;

/** Why a draft is refused (issue #296), with the validation repair turn of behavior 10. */
export type RuleDraftProblem =
  | Readonly<{ kind: "unknownRule"; name: string }>
  | Readonly<{ kind: "blank"; field: "name" | "amended_wording" | "new_rule" | "reason" | "decided_behavior" }>
  | Readonly<{ kind: "tooLong"; length: number }>
  | Readonly<{ kind: "quotesProject"; field: string }>;
export const ruleDraftProblemText = (p: RuleDraftProblem): string => {
  switch (p.kind) {
    case "unknownRule":
      return `the rule '${p.name}' is not an exported name of src/prompts.ts nor QUESTION_RULES.<id> of one of its entries`;
    case "blank":
      return `the field '${p.field}' is blank`;
    case "tooLong":
      return `the draft is ${p.length} characters as the issue renders it, more than ${AMENDMENT_DRAFT_CHARACTER_LIMIT}`;
    case "quotesProject":
      return `the field '${p.field}' quotes the project's records`;
  }
};
export const amendmentInvalidText = (problems: readonly RuleDraftProblem[]): string => `The draft of ${IMPLEMENTER} of an amendment of a rule cannot be accepted: ${problems.map(ruleDraftProblemText).join("; ")}.`;
export const amendmentRepairPrompt = (problems: readonly RuleDraftProblem[], quotes: boolean): string =>
  validationRepairPrompt(problems.map(ruleDraftProblemText), [
    "Name an existing rule by its exported name in src/prompts.ts or as QUESTION_RULES.<id>, or use kind 'none' with the rule that should exist.",
    `Give every field a text, and keep the whole draft under ${AMENDMENT_DRAFT_CHARACTER_LIMIT} characters.`,
    ...(quotes ? ["Quote nothing of the project's records: state each point in terms of what Interloq did."] : []),
  ]);

/** The issue's title and body (src/amendment.ts builds them from these, with the one renderer of each part). */
export const amendmentIssueTitle = (rule: string): string => `Amend ${rule}: a run's code reviews kept returning to planning for the previous revision's own work`;
export const AMENDMENT_NO_RULE = "a rule that does not exist yet";
/** The headings of the issue's body, in its order. */
export const AMENDMENT_HEADINGS = {
  rule: "## The rule",
  amended: "## The amended wording",
  added: "## The new rule",
  reason: "## Why",
  behaviors: "## Decided behaviors it touches",
  corrections: "## The corrections that recurred",
  quoted: "## What the code reviews said",
  unagreed: "## Not agreed",
} as const;
export const amendmentExistingRuleText = (name: string): string => `\`${name}\` of src/prompts.ts.`;
export const AMENDMENT_NONE_TEXT = "No rule of src/prompts.ts bears on the failure; the draft proposes a new one.";
export const AMENDMENT_NO_BEHAVIORS = "None.";
export const amendmentRecordsLine = (dir: string): string => `Drafted by Interloq when an implementation run was sent back. The run's records, which a test of the amendment can check it against, are in \`${dir}\`.`;
export const AMENDMENT_UNAGREED = "The agents did not agree on this draft. The objections of the reviewer still standing, each with the implementer's position:";
export const amendmentPositionWithheld = "Its positions quote the project's records and are in the run's records only.";
/** Code review 4 of issue #296 (W4-R1-1-1): an id that quotes another project's records, by its list and its position from 1. */
export const amendmentIdWithheld = (kind: "correction" | "objection", position: number): string => `${kind} ${position} (its id quotes the project's records and is in the run's records only)`;
export const amendmentAnswerWithheld = "The developer answered it; the answer quotes the project's records and is in the run's records only.";
export const amendmentMoreCorrections = (n: number): string => `- and ${n} more correction${n === 1 ? "" : "s"}, listed in ${pathOf({ kind: "log", subject: { work: 1 } })} of the run's records`;
export const amendmentMoreObjections = (n: number): string => `- and ${n} more objection${n === 1 ? "" : "s"}, in ${AMENDMENT_LOG} of the run's records`;

/** The phase's lines, said on the page and written to conversation.md. */
export const amendmentDraftingLine = `${IMPLEMENTER_AT_START} is drafting an amendment of the rule that should have prevented this run's recurring corrections, for ${REVIEWER} to review and Interloq to file as an issue in Interloq's repository. Nothing in this run changes.`;
export const amendmentFiledLine = (number: number, url: string | null): string => `The amendment of the rule is filed as issue #${number} of Interloq's repository${url === null ? "" : ` (${url})`}.`;
export const amendmentAlreadyFiledLine = (number: number): string => `The amendment of the rule was already filed, as issue #${number} of Interloq's repository: the tracker took the request whose answer was lost.`;
/** Where the issue's text stands when it was not filed or not confirmed: amendment/unfiled.md, or, where that could not be saved, the draft. */
export type UnfiledAt = Readonly<{ _tag: "Saved"; path: string }> | Readonly<{ _tag: "NotSaved"; draftPath: string }>;
const unfiledSentence = (at: UnfiledAt): string => (at._tag === "Saved" ? `Its title and body are in ${at.path}.` : amendmentUnfiledFailedNote(at.draftPath));
export const amendmentUnconfirmedLine = (at: UnfiledAt): string => `The amendment of the rule may or may not have been filed in Interloq's repository: whether the tracker took it could not be confirmed. ${unfiledSentence(at)}`;
export const amendmentNotFiledLine = (at: UnfiledAt, reason: string): string => `The amendment of the rule was not filed in Interloq's repository: ${reason}. ${unfiledSentence(at)}`;
/** Code review 2 of issue #296 (W2-R2-1): the issue held back because some of the project's records could not be read. */
export const amendmentUnprotectedLine = (at: UnfiledAt, unreadable: readonly string[]): string =>
  `The amendment of the rule was not filed in Interloq's repository: the records ${unreadable.join(", ")} could not be read, so the issue could not be checked for quotation of this project's records. ${unfiledSentence(at)}`;
export const amendmentNoTokenReason = (variable: string): string => `the variable ${variable} is not set`;
export const amendmentStoppedLine = "The amendment of the rule was stopped and nothing more was filed. The run still ends sent back.";
/** Code review 2 of issue #296 (W2-R2-2): the amendment ended by an internal error, or by a typed failure, not by the developer. */
export const amendmentDefectLine = (message: string): string => `An internal error of Interloq ended the amendment of the rule (${message}); nothing more was filed, and the run's ending is unchanged.`;
export const amendmentFailedLine = (text: string): string => `A failure ended the amendment of the rule (${text}); nothing more was filed, and the run's ending is unchanged.`;
export const amendmentHaltedLine = (path: string, text: string): string => `The amendment of the rule was not completed (${text}). The draft so far is in ${path}; nothing was filed, and the run still ends sent back.`;
export const amendmentRecordFailedNote = "Interloq could not write its record of the filing, amendment/issue.json.";
/** The note on a developer's answer to an amendment's dispute taken after its review ended: recorded, not applied. */
export const AMENDMENT_ANSWER_NOT_APPLIED = "(Recorded after the review of the amendment ended; not applied to the draft.)";
export const amendmentUnfiledFailedNote = (draftPath: string): string => `The issue's text could not be saved; the draft stands in ${draftPath}.`;
