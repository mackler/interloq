// Typed errors: one per cause that ends a run, and one per I/O or parse failure that used to escape
// raw. `describe` produces the text that the program prints. Replaces the single Halt class.
import { Data, Effect, Result, Schema } from "effect";
import { type Change, isOwnTemporary, renderChange } from "./snapshot.ts";
import type { NetworkCode, ProcessEnd } from "./transport.ts";
import type { LimitRefusal, LimitReset } from "./limitReset.ts";
import { AGENTS, type Agent, CLAUDE_AGENTS, type ClaudeAgent, ROLE_DISPLAY, type Role, roleAndAgent, theRoleAndAgent } from "./agents.ts";
import type { RateLimitReset } from "./trackerRateLimit.ts";
import { agentOfGuardedCall, GUARDED_CALLS, type GuardedCall } from "./guardedCall.ts";
import { ItemState } from "./tracker.ts";
import { type ParkNote, ParkNoteSchema } from "./chain.ts";
import { type ManifestProblem, ManifestProblemSchema } from "./manifestCheck.ts";
import { FINDING_PROBLEM_KINDS, type FindingProblem } from "./requirementsFindings.ts";
import { AMENDMENT_PROBLEM_KINDS, type AmendmentProblem, IN_PLACE_PROBLEM_KINDS, type InPlaceProblem } from "./correctionScope.ts";
import { type SkipProblem, SkipProblemSchema, type TurnProblem, TurnProblemSchema } from "./premises.ts";
import type { TrackerError } from "./services.ts";
import { noAnswerText, sendBackUnansweredText, notRefinedStoppedText, sendBackIncompleteText, sendBackNotParkedText, type VerdictProblem, verdictInvalidText, TRACKER_FAILURE_TEXTS, TRACKER_STEPS, type TrackerStep, trackerStepFailedText, clarificationTurnInvalidText, skipConditionInvalidText, agentUnreachableText, serverFaultText, suiteStoppedText, analysisInvalidText, sessionTooLongText, checkCommandInvalidText, correctionInvalidText, investigationInvalidText, cycleInvalidText, roundInvalidParts, cycleLimitStopText, decisionFormatUnreadableText, planInvalidText, SUBJECT_PROBLEM_KINDS, type QuestionProblems, questionInvalidText, ISSUE_TEXT_PROBLEM_KINDS, type IssueTextProblem, passageMissingText, findingsInvalidText, recordsAmendmentInvalidText, inPlaceCorrectionInvalidText, KEPT_CORRECTION_PROBLEM_KINDS, type KeptCorrectionProblem, correctionDroppedText, amendmentInvalidText, type RuleDraftProblem, guardedCallPhrase, ownTemporaryNote, roleAtStart } from "./prompts.ts";

export class UserStopped extends Data.TaggedError("UserStopped")<{ readonly where: string }> {}
export class ProjectChanged extends Data.TaggedError("ProjectChanged")<{ readonly during: "planning" | "review"; readonly fileLabel: string | null; readonly changes: readonly Change[] }> {}
export class ReviewedFileChanged extends Data.TaggedError("ReviewedFileChanged")<{ readonly fileLabel: string; readonly changes: readonly Change[] }> {}
/**
 * A record under plan-review/ changed during a call the records guard covered (finding 1 of docs/gui-review.md). Since
 * issue #265 `call` names that call: the context call of a question, a work response, the amendment of an execution's
 * report, a correction made in place, a Claude Code reviewer's review turn, or, since code review 3 of issue #296, the
 * call that drafts or revises the amendment of a rule; its agent is derived from it
 * (`agentOfGuardedCall`).
 */
export class RecordsChanged extends Data.TaggedError("RecordsChanged")<{ readonly call: GuardedCall; readonly changes: readonly Change[] }> {}
export class AcceptedWithoutChange extends Data.TaggedError("AcceptedWithoutChange")<{ readonly fileLabel: string; readonly accepted: number }> {}
/**
 * A review or a response whose structure is invalid (decision Q3 of the functional design review). Since issue #151 the
 * reply gets one validation repair turn in the same thread or session (behavior 10), and a second failure halts.
 */
export class RoundInvalid extends Data.TaggedError("RoundInvalid")<{
  readonly duplicateIssues: readonly string[];
  readonly missing: readonly string[];
  readonly duplicateDispositions: readonly string[];
  readonly unknownDispositions: readonly string[];
  /** What carried an empty id ("an issue of the review", "a disposition of the response"). */
  readonly emptyIds: readonly string[];
  /** Generated self-correction ids that already exist in the log. */
  readonly collidingIds: readonly string[];
  /** Issues or dispositions whose work_effect is `differs` with a blank difference (issue #183). */
  readonly blankEffects: readonly string[];
  /** Issue #38: ids whose concern or remedy is blank where a position is required, or whose resolution has a blank text or change. */
  readonly blankPositions: readonly string[];
}> {}
/**
 * A question list whose structure is invalid (duplicate or empty ids, found by normalizeQuestionList after the list's
 * validation accepted it): a halt without a repair turn, by analogy with Q3 (step 4.6). Since issue #151 that analogy no
 * longer holds, RoundInvalid having its repair turn; recorded in CLAUDE.md under "Not yet known or not yet built".
 */
export class QuestionListInvalid extends Data.TaggedError("QuestionListInvalid")<{ readonly duplicateIds: readonly string[]; readonly emptyIds: number; readonly cycle: readonly string[] }> {}
export class RoundLimitStop extends Data.TaggedError("RoundLimitStop")<{ readonly heading: string }> {}
/** Issue #280: `agent`, the Claude Code agent whose request failed, the implementer or a Claude Code reviewer. */
export class ClaudeCallFailed extends Data.TaggedError("ClaudeCallFailed")<{ readonly message: string; readonly agent: ClaudeAgent }> {}
/** A Claude Code request refused because its session is too long for Claude Code to accept (issue #122): never retried. */
export class ClaudeSessionTooLong extends Data.TaggedError("ClaudeSessionTooLong")<{ readonly message: string; readonly agent: ClaudeAgent }> {}
/**
 * Issue #162: a command listed in checkCommands or suiteCommand names an npm script the project's package.json lacks,
 * or the project has none; an implementation run halts with it at its start, before any record or agent call.
 */
export class CheckCommandInvalid extends Data.TaggedError("CheckCommandInvalid")<{ readonly problems: readonly ManifestProblem[] }> {}
export class CodexCallFailed extends Data.TaggedError("CodexCallFailed")<{ readonly message: string }> {}
/**
 * Issue #262: a Codex turn on a resumed thread that the CLI refused to resume (`resumeFailed` of src/transport.ts), with
 * the thread's id and the CLI's message. Not a RunError: the review loop starts a new thread and repeats the turn there.
 */
export class CodexThreadNotResumable extends Data.TaggedError("CodexThreadNotResumable")<{ readonly thread: string; readonly message: string }> {}
/**
 * Issue #268: a Codex turn refused because its thread's context window is full (`contextFull` of src/transport.ts),
 * with Codex's message. `thread` is the thread the refused turn resumed, null for a thread's first turn (a thread that
 * held nothing earlier). Not a RunError: the review loop starts a new thread or escalates (`contextFullStep` of
 * src/contextFull.ts).
 */
export class CodexContextFull extends Data.TaggedError("CodexContextFull")<{ readonly thread: string | null; readonly message: string }> {}
/**
 * Issue #276: a Claude Code reviewer's request refused as too long for its session, on a session that had answered
 * before. Not a RunError: the review loop ends that session and repeats the turn in a new one, as for a Codex thread that
 * cannot be resumed. A request refused so on a session's first turn is ClaudeSessionTooLong, which halts.
 */
export class ReviewSessionTooLong extends Data.TaggedError("ReviewSessionTooLong")<{ readonly session: string; readonly message: string }> {}
/**
 * Issue #285: a Claude Code planning request refused as too long for its session, on a session that already had a
 * request. Not a RunError: the caller makes the request again in a new session, given what it relied on from the old
 * one (src/sessionReplay.ts). `sent` is the prompt the refused request carried. A request refused so as its session's
 * first is ClaudeSessionTooLong, which halts.
 */
export class PlannerSessionTooLong extends Data.TaggedError("PlannerSessionTooLong")<{ readonly session: string; readonly message: string; readonly sent: string }> {}
/**
 * A failure of an agent call that src/transport.ts identifies as a dropped connection, a reset, a timeout or a 5xx
 * (issue #26). Not a RunError: the callers retry it (src/retry.ts), and only AgentUnreachable leaves a run.
 */
/** The retries of a transport fault were exhausted and the user chose to stop (issue #26, Q2). */
export class AgentUnreachable extends Data.TaggedError("AgentUnreachable")<{ readonly agent: Agent; readonly attempts: number; readonly lastFault: string }> {}
/**
 * A Claude Code call rejected for a usage limit that states when it lifts (issue #68): not a RunError, since its caller
 * waits until the reset and calls again (src/retry.ts). A limit without a stated reset is not this error.
 */
/**
 * A Claude Code call refused for a usage limit (issues #68 and #170), with its reset as far as it is known: an instant a
 * rate-limit event stated, a time of day the error result's text named, or none. Not a RunError: withTransportRetry
 * waits each one out by planLimitWait of src/limitReset.ts.
 */
export class UsageLimited extends Data.TaggedError("UsageLimited")<{ readonly agent: Agent; readonly message: string; readonly reset: LimitReset; readonly limitType: string | null }> {}
/** Issue #251: the one constructor of an agent's refusal for a limit, from its adapter's agent-neutral LimitRefusal. */
export const limitRefusedBy = (agent: Agent, message: string, refusal: LimitRefusal): UsageLimited =>
  new UsageLimited({ agent, message, reset: refusal.reset, limitType: refusal.limitType });
/**
 * An execution call whose Claude Code process ended by a signal or a nonzero exit code (issue #157), with its message
 * and `attempts`, the attempts made when it was raised. Not a RunError: withTransportRetry retries it like a
 * TransportFault and passes it through once the retries are used up, and src/claude.ts turns it into the call's outcome.
 */
export class ProcessEnded extends Data.TaggedError("ProcessEnded")<{ readonly agent: ClaudeAgent; readonly message: string; readonly end: ProcessEnd; readonly attempts: number }> {}
/**
 * A failed agent call that a retry could fix (issue #26). `networkCode` is the network code the failure carried, the
 * evidence that no answer was reached (issue #201), or null.
 */
export class TransportFault extends Data.TaggedError("TransportFault")<{ readonly agent: Agent; readonly message: string; readonly status: number | null; readonly networkCode: NetworkCode | null }> {}
// The tracker's failures (issue #120, part 1). None is a RunError: a failed tracker step of a run is TrackerStepFailed. No field
// ever holds a credential: the adapter builds them from statuses and its own words, never from a request.
/**
 * The request reached no answer (`status` null), or the tracker answered with a status that is neither a success nor a
 * 4xx, a 5xx in practice (`status` that status; issue #171). The one tracker failure the tracker retry repeats; with a
 * status, a write it answered may have been applied, so the retry reads the item back.
 */
export class TrackerUnreachable extends Data.TaggedError("TrackerUnreachable")<{ readonly tracker: string; readonly message: string; readonly status: number | null }> {}
/**
 * Issue #171: the tracker answered with a 4xx other than a refused credential, an item not found or a rate limit (a 409,
 * a 422, a 404 on a listing). Permanent, like a 4xx of an agent (behavior 14): never repeated. A 429 is
 * TrackerRateLimited since issue #219.
 */
export class TrackerRequestRefused extends Data.TaggedError("TrackerRequestRefused")<{ readonly tracker: string; readonly status: number; readonly message: string }> {}
/**
 * Issue #219: the tracker refused the request for its rate limit (a 429, or GitHub's 403 with no requests remaining),
 * with the reset its answer stated. Temporary: waited out until the reset, outside the repeats of issue #171. `message`
 * names the method and the target only, never a header or a credential.
 */
export class TrackerRateLimited extends Data.TaggedError("TrackerRateLimited")<{ readonly tracker: string; readonly status: number; readonly message: string; readonly reset: RateLimitReset }> {}
/** The tracker refused the credential (401 or 403): never an empty list. */
export class TrackerAuthRefused extends Data.TaggedError("TrackerAuthRefused")<{ readonly tracker: string; readonly status: number }> {}
/** No item with this id: not in the tracker, not in the adapter's format, or not an item (a GitHub pull request). */
export class TrackerItemNotFound extends Data.TaggedError("TrackerItemNotFound")<{ readonly id: string }> {}
/** A response or an item that does not decode, a malformed `Refined using Interloq` section, or an item with no state. */
export class TrackerBodyInvalid extends Data.TaggedError("TrackerBodyInvalid")<{ readonly id: string; readonly message: string }> {}
/** An item carrying two or more stage labels (requirements, Q3): its stage's whole listing and its read fail. */
export class TrackerStateAmbiguous extends Data.TaggedError("TrackerStateAmbiguous")<{ readonly id: string; readonly labels: readonly string[] }> {}
/** The configuration names no tracker (its `tracker` key is null). */
export class NoTracker extends Data.TaggedError("NoTracker")<{}> {}
/** The configured tracker's credential is absent or blank in the environment; names the variable, never a value. */
export class TrackerCredentialMissing extends Data.TaggedError("TrackerCredentialMissing")<{ readonly variable: string }> {}
export class AgentReplyInvalid extends Data.TaggedError("AgentReplyInvalid")<{ readonly agent: string; readonly issue: string; readonly files: string[] }> {}
export class ConfigInvalid extends Data.TaggedError("ConfigInvalid")<{ readonly file: string; readonly path: string; readonly message: string }> {}
export class StateFileInvalid extends Data.TaggedError("StateFileInvalid")<{ readonly file: string; readonly message: string }> {}
export class FileSystemError extends Data.TaggedError("FileSystemError")<{ readonly operation: string; readonly path: string; readonly message: string }> {}
export class GitError extends Data.TaggedError("GitError")<{ readonly args: string[]; readonly message: string }> {}
/** A decision analysis whose structure is invalid (decision support, D9): one validation repair turn (issue #37), then a halt. */
export class AnalysisInvalid extends Data.TaggedError("AnalysisInvalid")<{
  readonly columns: Readonly<{ expected: readonly string[]; got: readonly string[] }> | null;
  readonly duplicateIds: readonly string[];
  readonly emptyIds: number;
  /** The recommended option that names no option, with the options it matches after normalization (none, or more than one). */
  readonly recommendation: Readonly<{ given: string; matches: readonly string[] }> | null;
  /** The options of the unclear columns whose statement of what is unclear is blank (issue #35, Q8). */
  readonly blankUnclear: readonly string[];
}> {}
/**
 * A plan whose structure is invalid beyond its schema (issue #6, G-R1-1): empty or repeated step ids, or a revision that
 * removes a done step or changes its label or text. The plan gets the validation repair turn of behaviour 10.
 */
/**
 * A corrective reply (issue #30) that changed what it may not: a disposition other than those it was allowed to change,
 * a reference of one it was, or another part of the response. A halt after its own repair turn, like AnalysisInvalid.
 */
export class CorrectionInvalid extends Data.TaggedError("CorrectionInvalid")<{ readonly changedIds: readonly string[]; readonly other: readonly string[] }> {}
/** Issue #38: an investigation reply that changed what it may not, refused twice. */
export class InvestigationInvalid extends Data.TaggedError("InvestigationInvalid")<{ readonly changedIds: readonly string[]; readonly other: readonly string[] }> {}
export class PlanInvalid extends Data.TaggedError("PlanInvalid")<{
  readonly duplicateIds: readonly string[];
  readonly emptyIds: number;
  /** Done steps (by id) that the revision no longer contains. */
  readonly removedDone: readonly string[];
  /** Done steps (by id) whose label or text the revision changed. */
  readonly changedDone: readonly string[];
}> {}
/**
 * A question put to the user that breaks a mechanically checkable rule of QUESTION_RULES (S2): each question named by
 * where it is, with its problems. The reply gets the validation repair turn of behaviour 10; a second failure halts.
 */
export class QuestionInvalid extends Data.TaggedError("QuestionInvalid")<{ readonly questions: QuestionProblems }> {}
/**
 * A question list whose skip conditions (issue #99) name an unknown question or answer, the entry itself, or form a cycle:
 * the validation repair turn of behaviour 10, then a halt.
 */
export class SkipConditionInvalid extends Data.TaggedError("SkipConditionInvalid")<{ readonly problems: readonly SkipProblem[] }> {}
/** A response of a review loop refused twice for dropping or misnaming the passages of an accepted correction (issue #232). */
export class CorrectionDropped extends Data.TaggedError("CorrectionDropped")<{ readonly problems: readonly KeptCorrectionProblem[] }> {}
/**
 * Issue #216: Claude Code's issue brought up to date that dropped or altered a passage of the developer's, or that the
 * program otherwise refused, twice (the validation repair turn of behavior 10 first).
 */
export class PassageMissing extends Data.TaggedError("PassageMissing")<{ readonly problems: readonly IssueTextProblem[] }> {}
/**
 * Issue #47: Claude Code's classification of the requirements review's accepted findings that the program refused
 * twice (the validation repair turn of behavior 10 first).
 */
export class FindingsInvalid extends Data.TaggedError("FindingsInvalid")<{ readonly problems: readonly FindingProblem[] }> {}
/** Issue #267: an amendment of an execution's report refused twice (the validation repair turn of behavior 10 first). */
export class RecordsAmendmentInvalid extends Data.TaggedError("RecordsAmendmentInvalid")<{ readonly problems: readonly AmendmentProblem[] }> {}
/** Issue #296: a draft of an amendment of a rule refused twice; the phase catches it, so it never ends the run. */
export class AmendmentInvalid extends Data.TaggedError("AmendmentInvalid")<{ readonly problems: readonly RuleDraftProblem[] }> {}
/** Issue #269: the reply of the call that makes a code review's corrections in place, refused twice. */
export class InPlaceCorrectionInvalid extends Data.TaggedError("InPlaceCorrectionInvalid")<{ readonly problems: readonly InPlaceProblem[] }> {}
/** A clarification turn that asks a skipped question or one before its premise, or omits a skipped one from its summary (issue #99). */
export class ClarificationTurnInvalid extends Data.TaggedError("ClarificationTurnInvalid")<{ readonly problems: readonly TurnProblem[] }> {}
/** A report of report_step that names no step of the plan (Q3): an error for Claude Code, not a halt. */
export class UnknownStep extends Data.TaggedError("UnknownStep")<{ readonly id: string }> {}
/** docs/decision-making.md of the program could not be read before the run (decision support, D7). */
export class DecisionFormatUnreadable extends Data.TaggedError("DecisionFormatUnreadable")<{ readonly file: string; readonly message: string }> {}
export class Interrupted extends Data.TaggedError("Interrupted")<{ readonly where: string }> {}
/**
 * An error the server could not trace to one run, an uncaught exception or an unhandled rejection (issue #158, the
 * user's decision Q1): every run in progress halts with it, its record written, and the server then ends.
 */
export class ServerFault extends Data.TaggedError("ServerFault")<{ readonly message: string }> {}
/**
 * Issue #181 (requirements Q1): the developer stopped the run when the final suite was stopped outside the work again,
 * by its limit or unable to start, after the one automatic repeat. `stops` counts the stops in a row.
 */
export class SuiteStopped extends Data.TaggedError("SuiteStopped")<{ readonly command: string; readonly suite: number; readonly stops: number; readonly reason: string }> {}
/**
 * Issue #186 (requirements Q5): the verdict stood, but the item is not sent back: the refinement that last refined it
 * asked the developer no question (`refinementAskedNothing`; its work parked, `park`), or the run has no tracker and so
 * no item to send back (`noTracker`, `park` null).
 */
export class NotRefinedStopped extends Data.TaggedError("NotRefinedStopped")<{ readonly item: string | null; readonly missing: string; readonly reason: "refinementAskedNothing" | "noTracker"; readonly park: ParkNote | null }> {}
/** Issue #186 (requirements Q6): the parking of a send-back or a guard stop failed: the work stays where it is and the item implementing. */
export class SendBackNotParked extends Data.TaggedError("SendBackNotParked")<{ readonly item: string; readonly message: string; readonly park: ParkNote }> {}
/**
 * Issue #186 (review P1-R1-2): the parking of a send-back or a guard stop succeeded and a later tracker step, the comment
 * or the label, failed for good; `cause` is that step's halt text, with what the item held after it.
 */
export class SendBackIncomplete extends Data.TaggedError("SendBackIncomplete")<{ readonly item: string; readonly ending: "sentBack" | "stoppedUnrefined"; readonly park: ParkNote; readonly cause: string }> {}
/** Issue #185: the question presented for a prompt, by its number in the run's sequence and its text as plain words. */
export type AskedQuestion = { readonly number: number; readonly text: string };
/**
 * Issue #185: no answer came within the wait (`seconds`) to a question of an implementation run in a chain; neither
 * the developer's stop (130) nor a failure (1), but a third ending. `where` is the prompt's hint, `question` the question
 * presented for it (null where none was), and `then` the expiry the prompt was asked with.
 */
export class NoAnswer extends Data.TaggedError("NoAnswer")<{ readonly where: string; readonly seconds: number; readonly question: AskedQuestion | null }> {}
/**
 * Issue #185: a send-back (issue #186) had parked its work, or found nothing to park, and the question of its tracker
 * step, the comment or the label, went unanswered; the fields after `park` are the `NoAnswer`'s.
 */
export class SendBackUnanswered extends Data.TaggedError("SendBackUnanswered")<{
  readonly item: string;
  readonly step: "comment" | "label";
  readonly park: ParkNote;
  readonly where: string;
  readonly seconds: number;
  readonly question: AskedQuestion | null;
}> {}
/** Issue #186: Claude Code's verdict that the item is not refined was refused after its validation repair turn. */
export class VerdictInvalid extends Data.TaggedError("VerdictInvalid")<{ readonly problem: VerdictProblem }> {}
/**
 * A step of the tracker at the start or the end of a run failed (issue #120): the records stand, and the halt says what
 * was done and what was not, so that no state that was not written is claimed. `cause` is the tracker's failure as
 * trackerFailureText says it, never a credential; `done` what the run did before, or null.
 */
/** Issue #171 (requirements Q2): what an item held, read back after a write that did not land. */
export const HeldStateSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("noSection") }),
  Schema.Struct({ kind: Schema.Literal("otherSection") }),
  Schema.Struct({ kind: Schema.Literal("state"), state: ItemState }),
  // Issue #186: the item held no comment carrying the write's key.
  Schema.Struct({ kind: Schema.Literal("noComment") }),
  // Issue #131: the item still held the comment a deletion was to remove.
  Schema.Struct({ kind: Schema.Literal("commentPresent") }),
  // Issue #216: the item held a title or text other than the one written.
  Schema.Struct({ kind: Schema.Literal("otherText") }),
]);
export type HeldState = typeof HeldStateSchema.Type;
/** Issue #171 (requirements Q2): what a halt says about the item after the last write: what it held, or that it could not be checked. */
export const WriteCheckSchema = Schema.Union([Schema.Struct({ kind: Schema.Literal("unchecked") }), Schema.Struct({ kind: Schema.Literal("held"), held: HeldStateSchema })]);
export type WriteCheck = typeof WriteCheckSchema.Type;
/** A tracker step of a run that failed; `check` is the item after the last write, null where no write was sent (issue #171). */
export class TrackerStepFailed extends Data.TaggedError("TrackerStepFailed")<{ readonly item: string; readonly step: TrackerStep; readonly cause: string; readonly done: string | null; readonly check: WriteCheck | null }> {}

/** A tracker's failure, or why there is none, as the program says it (issue #120). */
export const trackerFailureText = (error: TrackerUnreachable | TrackerRequestRefused | TrackerRateLimited | TrackerAuthRefused | TrackerItemNotFound | TrackerBodyInvalid | TrackerStateAmbiguous | NoTracker | TrackerCredentialMissing): string => {
  switch (error._tag) {
    case "NoTracker":
      return TRACKER_FAILURE_TEXTS.noTracker;
    case "TrackerCredentialMissing":
      return TRACKER_FAILURE_TEXTS.credentialMissing(error.variable);
    case "TrackerUnreachable":
      return TRACKER_FAILURE_TEXTS.unreachable(error.tracker, error.message);
    case "TrackerRequestRefused":
      return TRACKER_FAILURE_TEXTS.requestRefused(error.tracker, error.message);
    case "TrackerRateLimited":
      return TRACKER_FAILURE_TEXTS.rateLimited(error.tracker, error.message);
    case "TrackerAuthRefused":
      return TRACKER_FAILURE_TEXTS.authRefused(error.tracker, error.status);
    case "TrackerItemNotFound":
      return TRACKER_FAILURE_TEXTS.notFound(error.id);
    case "TrackerBodyInvalid":
      return TRACKER_FAILURE_TEXTS.bodyInvalid(error.id, error.message);
    case "TrackerStateAmbiguous":
      return TRACKER_FAILURE_TEXTS.ambiguous(error.id, error.labels);
  }
};

export type RunError =
  | UserStopped
  | ProjectChanged
  | ReviewedFileChanged
  | RecordsChanged
  | AcceptedWithoutChange
  | RoundInvalid
  | QuestionListInvalid
  | RoundLimitStop
  | ClaudeCallFailed
  | ClaudeSessionTooLong
  | CheckCommandInvalid
  | CodexCallFailed
  | AgentReplyInvalid
  | ConfigInvalid
  | StateFileInvalid
  | FileSystemError
  | GitError
  | DecisionFormatUnreadable
  | AnalysisInvalid
  | PlanInvalid
  | CorrectionInvalid
  | InvestigationInvalid
  | QuestionInvalid
  | SkipConditionInvalid
  | PassageMissing
  | CorrectionDropped
  | FindingsInvalid
  | RecordsAmendmentInvalid
  | AmendmentInvalid
  | InPlaceCorrectionInvalid
  | ClarificationTurnInvalid
  | AgentUnreachable
  | TrackerStepFailed
  | ServerFault
  | SuiteStopped
  | VerdictInvalid
  | NotRefinedStopped
  | SendBackNotParked
  | SendBackIncomplete
  | NoAnswer
  | SendBackUnanswered
  | Interrupted;

const indent = (changes: readonly Change[]): string => changes.map((change) => `\n  ${renderChange(change)}`).join("");

/**
 * The opening of a RecordsChanged halt: since issue #265 it names the guarded call, and by issue #280 (S13) the role of
 * the agent whose call it is: one of the implementer's guarded calls, or a review turn of a Claude Code reviewer.
 */
const recordsChangedLead = (call: GuardedCall): string => {
  if (call === "reviewTurn") {
    return `a record under plan-review/ changed during a review turn of ${theRoleAndAgent(agentOfGuardedCall(call))} (a review turn may not change any file). ${eitherChanged("reviewer", null)}`;
  }
  return `a record under plan-review/ changed during ${guardedCallPhrase(call)} of ${ROLE_DISPLAY.implementer.phrase}, which may not change a record. ${eitherChanged("implementer", null)}`;
};
/** The sentence every halt of a guard closes with: the role whose call the guard covered, or another process. */
const eitherChanged = (role: Role, example: string | null): string =>
  `Either ${ROLE_DISPLAY[role].phrase} changed it, or another process did${example === null ? "" : ` (${example})`}.`;
/** The halt of a change during a review, the project's or the reviewed file's. */
const changedDuringReview = (fileLabel: string | null, changes: readonly Change[]): string =>
  `the project or ${fileLabel} changed during a review. ${eitherChanged("reviewer", null)}${indent(changes)}`;
/** The text that the program prints for an error. */
export const describe = (error: RunErrorFields): string => {
  switch (error._tag) {
    case "UserStopped":
      return "stopped by the user";
    case "ProjectChanged":
      return error.during === "planning"
        ? `the project outside plan-review/ changed during a planning-phase call. ${eitherChanged("implementer", `for example another session of ${theRoleAndAgent("claude")} in the same project`)}${indent(error.changes)}`
        : changedDuringReview(error.fileLabel, error.changes);
    case "ReviewedFileChanged":
      return changedDuringReview(error.fileLabel, error.changes);
    case "RecordsChanged":
      return `${recordsChangedLead(error.call)}${ownTemporaryNote(error.changes.map((c) => c.path).filter(isOwnTemporary))}${indent(error.changes)}`;
    case "AcceptedWithoutChange":
      return `${roleAtStart("implementer")} accepted ${error.accepted} issues in full or in part but ${error.fileLabel} is unchanged`;
    case "RoundInvalid":
      return cycleInvalidText(roundInvalidParts(error));
    case "QuestionListInvalid": {
      const parts: string[] = [];
      if (error.duplicateIds.length > 0) parts.push(`more than one question with the id: ${error.duplicateIds.join(", ")}`);
      if (error.emptyIds > 0) parts.push(`${error.emptyIds} question(s) without an id`);
      if (error.cycle.length > 0) parts.push(`the skip conditions of ${error.cycle.join(", ")} form a cycle`);
      return `the question list is invalid: ${parts.join("; ")}`;
    }
    case "RoundLimitStop":
      return cycleLimitStopText(error.heading);
    case "ClaudeCallFailed":
      return `the call of ${theRoleAndAgent(error.agent)} failed: ${error.message}`;
    case "ClaudeSessionTooLong":
      return sessionTooLongText(error.agent, error.message);
    case "CheckCommandInvalid":
      return checkCommandInvalidText(error.problems);
    case "CodexCallFailed":
      return `the review of ${theRoleAndAgent("codex")} failed: ${error.message}`;
    case "AgentUnreachable":
      return agentUnreachableText(error.agent, error.attempts, error.lastFault);
    case "AgentReplyInvalid":
      return `the reply of ${error.agent} does not match its schema: ${error.issue}. The reply is kept in ${error.files.join(", ")}`;
    case "ConfigInvalid":
      return `${error.file} is not a valid configuration: ${error.message} (at ${error.path})`;
    case "StateFileInvalid":
      return `${error.file} could not be read: ${error.message}`;
    case "FileSystemError":
      return `${error.operation} failed for ${error.path}: ${error.message}`;
    case "GitError":
      return `git ${error.args.join(" ")} failed: ${error.message}`;
    case "DecisionFormatUnreadable":
      return decisionFormatUnreadableText(error.file, error.message);
    case "AnalysisInvalid": {
      const parts: string[] = [];
      if (error.columns !== null) parts.push(`columns ${error.columns.expected.join(", ")} expected, ${error.columns.got.join(", ") || "none"} given`);
      if (error.duplicateIds.length > 0) parts.push(`more than one entry or argument with the id: ${error.duplicateIds.join(", ")}`);
      if (error.emptyIds > 0) parts.push(`${error.emptyIds} empty id(s)`);
      if (error.recommendation !== null)
        parts.push(
          error.recommendation.matches.length > 1
            ? `the analysis recommends ${error.recommendation.given}, which matches more than one option: ${error.recommendation.matches.join(", ")}`
            : `the analysis recommends ${error.recommendation.given}, which is not an option`,
        );
      if (error.blankUnclear.length > 0) parts.push(`the unclear column of ${error.blankUnclear.join(", ")} states nothing`);
      return analysisInvalidText(parts);
    }
    case "CorrectionInvalid":
      return correctionInvalidText(error.changedIds, error.other);
    case "InvestigationInvalid":
      return investigationInvalidText(error.changedIds, error.other);
    case "PlanInvalid":
      return planInvalidText(error);
    case "QuestionInvalid":
      return questionInvalidText(error.questions);
    case "SkipConditionInvalid":
      return skipConditionInvalidText(error.problems);
    case "PassageMissing":
      return passageMissingText(error.problems);
    case "CorrectionDropped":
      return correctionDroppedText(error.problems);
    case "FindingsInvalid":
      return findingsInvalidText(error.problems);
    case "RecordsAmendmentInvalid":
      return recordsAmendmentInvalidText(error.problems);
    case "AmendmentInvalid":
      return amendmentInvalidText(error.problems);
    case "InPlaceCorrectionInvalid":
      return inPlaceCorrectionInvalidText(error.problems);
    case "ClarificationTurnInvalid":
      return clarificationTurnInvalidText(error.problems);
    case "TrackerStepFailed":
      return trackerStepFailedText(error.item, error.step, error.cause, error.done, error.check);
    case "ServerFault":
      return serverFaultText(error.message);
    case "SuiteStopped":
      return suiteStoppedText(error.command, error.suite, error.stops, error.reason);
    case "VerdictInvalid":
      return verdictInvalidText(error.problem);
    case "NotRefinedStopped":
      return notRefinedStoppedText(error.item, error.reason, error.missing);
    case "SendBackNotParked":
      return sendBackNotParkedText(error.item, error.message);
    case "SendBackIncomplete":
      return sendBackIncompleteText(error.item, error.ending, error.park, error.cause);
    case "NoAnswer":
      return noAnswerText(error.question, error.seconds);
    case "SendBackUnanswered":
      return sendBackUnansweredText(error.item, error.step, error.park, noAnswerText(error.question, error.seconds));
    case "Interrupted":
      return `interrupted during ${error.where}`;
  }
};

/**
 * The data of each error, as a schema: `describe` reads only these fields, so a value that was decoded
 * from an unknown source (the entry point's catch) is described like an instance (finding 10).
 */
const Strings = Schema.Array(Schema.String);
const ChangeData = Schema.Struct({
  kind: Schema.Literals(["added", "removed", "content_changed", "type_changed", "status_changed"]),
  path: Schema.String,
  from: Schema.optionalKey(Schema.String),
  to: Schema.optionalKey(Schema.String),
});
const AskedQuestionData = Schema.Struct({ number: Schema.Number, text: Schema.String });
/** Issue #280: a Claude Code error's agent, decoded as the implementer where a record written before the field lacks it. */
const ClaudeAgentRecord = Schema.Literals(CLAUDE_AGENTS).pipe(Schema.withDecodingDefaultKey(Effect.succeed("claude" as const)));
const RunErrorData = Schema.Union([
  Schema.Struct({ _tag: Schema.Literal("UserStopped"), where: Schema.String }),
  Schema.Struct({ _tag: Schema.Literal("ProjectChanged"), during: Schema.Literals(["planning", "review"]), fileLabel: Schema.NullOr(Schema.String), changes: Schema.Array(ChangeData) }),
  Schema.Struct({ _tag: Schema.Literal("ReviewedFileChanged"), fileLabel: Schema.String, changes: Schema.Array(ChangeData) }),
  Schema.Struct({ _tag: Schema.Literal("RecordsChanged"), call: Schema.Literals(GUARDED_CALLS), changes: Schema.Array(ChangeData) }),
  Schema.Struct({ _tag: Schema.Literal("AcceptedWithoutChange"), fileLabel: Schema.String, accepted: Schema.Number }),
  Schema.Struct({
    _tag: Schema.Literal("RoundInvalid"),
    duplicateIssues: Strings,
    missing: Strings,
    duplicateDispositions: Strings,
    unknownDispositions: Strings,
    emptyIds: Strings,
    collidingIds: Strings,
    blankEffects: Strings,
    blankPositions: Strings,
  }),
  Schema.Struct({ _tag: Schema.Literal("QuestionListInvalid"), duplicateIds: Strings, emptyIds: Schema.Number, cycle: Strings }),
  Schema.Struct({ _tag: Schema.Literal("RoundLimitStop"), heading: Schema.String }),
  Schema.Struct({ _tag: Schema.Literal("ClaudeCallFailed"), message: Schema.String, agent: ClaudeAgentRecord }),
  Schema.Struct({ _tag: Schema.Literal("ClaudeSessionTooLong"), message: Schema.String, agent: ClaudeAgentRecord }),
  Schema.Struct({ _tag: Schema.Literal("CheckCommandInvalid"), problems: Schema.Array(ManifestProblemSchema) }),
  Schema.Struct({ _tag: Schema.Literal("CodexCallFailed"), message: Schema.String }),
  Schema.Struct({ _tag: Schema.Literal("AgentReplyInvalid"), agent: Schema.String, issue: Schema.String, files: Strings }),
  Schema.Struct({ _tag: Schema.Literal("ConfigInvalid"), file: Schema.String, path: Schema.String, message: Schema.String }),
  Schema.Struct({ _tag: Schema.Literal("StateFileInvalid"), file: Schema.String, message: Schema.String }),
  Schema.Struct({ _tag: Schema.Literal("FileSystemError"), operation: Schema.String, path: Schema.String, message: Schema.String }),
  Schema.Struct({ _tag: Schema.Literal("GitError"), args: Strings, message: Schema.String }),
  Schema.Struct({ _tag: Schema.Literal("DecisionFormatUnreadable"), file: Schema.String, message: Schema.String }),
  Schema.Struct({
    _tag: Schema.Literal("AnalysisInvalid"),
    columns: Schema.NullOr(Schema.Struct({ expected: Strings, got: Strings })),
    duplicateIds: Strings,
    emptyIds: Schema.Number,
    recommendation: Schema.NullOr(Schema.Struct({ given: Schema.String, matches: Strings })),
    blankUnclear: Strings,
  }),
  Schema.Struct({ _tag: Schema.Literal("CorrectionInvalid"), changedIds: Strings, other: Strings }),
  Schema.Struct({ _tag: Schema.Literal("InvestigationInvalid"), changedIds: Strings, other: Strings }),
  Schema.Struct({ _tag: Schema.Literal("PlanInvalid"), duplicateIds: Strings, emptyIds: Schema.Number, removedDone: Strings, changedDone: Strings }),
  Schema.Struct({
    _tag: Schema.Literal("QuestionInvalid"),
    questions: Schema.Array(Schema.Struct({ where: Schema.String, problems: Schema.Array(Schema.Union([Schema.Struct({ kind: Schema.Literals(SUBJECT_PROBLEM_KINDS), subject: Schema.String }), Schema.Struct({ kind: Schema.Literal("figureTooLarge"), subject: Schema.String, bytes: Schema.Int }), Schema.Struct({ kind: Schema.Literal("programWord"), subject: Schema.String, instead: Schema.NonEmptyArray(Schema.String) })])) })),
  }),
  Schema.Struct({ _tag: Schema.Literal("SkipConditionInvalid"), problems: Schema.Array(SkipProblemSchema) }),
  Schema.Struct({ _tag: Schema.Literal("CorrectionDropped"), problems: Schema.Array(Schema.Struct({ kind: Schema.Literals(KEPT_CORRECTION_PROBLEM_KINDS), id: Schema.String, passage: Schema.String })) }),
  Schema.Struct({ _tag: Schema.Literal("PassageMissing"), problems: Schema.Array(Schema.Struct({ kind: Schema.Literals(ISSUE_TEXT_PROBLEM_KINDS), subject: Schema.String })) }),
  Schema.Struct({
    _tag: Schema.Literal("FindingsInvalid"),
    problems: Schema.Array(Schema.Union([Schema.Struct({ kind: Schema.Literals(FINDING_PROBLEM_KINDS.filter((k) => k !== "documentUnchanged") as readonly Exclude<(typeof FINDING_PROBLEM_KINDS)[number], "documentUnchanged">[]), id: Schema.String }), Schema.Struct({ kind: Schema.Literal("documentUnchanged"), ids: Strings })])),
  }),
  Schema.Struct({ _tag: Schema.Literal("RecordsAmendmentInvalid"), problems: Schema.Array(Schema.Struct({ kind: Schema.Literals(AMENDMENT_PROBLEM_KINDS), id: Schema.String })) }),
  Schema.Struct({
    _tag: Schema.Literal("AmendmentInvalid"),
    problems: Schema.Array(
      Schema.Union([
        Schema.Struct({ kind: Schema.Literal("unknownRule"), name: Schema.String }),
        Schema.Struct({ kind: Schema.Literal("blank"), field: Schema.Literals(["name", "amended_wording", "new_rule", "reason", "decided_behavior"]) }),
        Schema.Struct({ kind: Schema.Literal("tooLong"), length: Schema.Number }),
        Schema.Struct({ kind: Schema.Literal("quotesProject"), field: Schema.String }),
      ]),
    ),
  }),
  Schema.Struct({ _tag: Schema.Literal("InPlaceCorrectionInvalid"), problems: Schema.Array(Schema.Struct({ kind: Schema.Literals(IN_PLACE_PROBLEM_KINDS), id: Schema.String })) }),
  Schema.Struct({ _tag: Schema.Literal("ClarificationTurnInvalid"), problems: Schema.Array(TurnProblemSchema) }),
  Schema.Struct({ _tag: Schema.Literal("AgentUnreachable"), agent: Schema.Literals(AGENTS), attempts: Schema.Number, lastFault: Schema.String }),
  Schema.Struct({ _tag: Schema.Literal("TrackerStepFailed"), item: Schema.String, step: Schema.Literals(TRACKER_STEPS), cause: Schema.String, done: Schema.NullOr(Schema.String), check: Schema.NullOr(WriteCheckSchema) }),
  Schema.Struct({ _tag: Schema.Literal("ServerFault"), message: Schema.String }),
  Schema.Struct({ _tag: Schema.Literal("SuiteStopped"), command: Schema.String, suite: Schema.Number, stops: Schema.Number, reason: Schema.String }),
  Schema.Struct({ _tag: Schema.Literal("NotRefinedStopped"), item: Schema.NullOr(Schema.String), missing: Schema.String, reason: Schema.Literals(["refinementAskedNothing", "noTracker"]), park: Schema.NullOr(ParkNoteSchema) }),
  Schema.Struct({ _tag: Schema.Literal("SendBackNotParked"), item: Schema.String, message: Schema.String, park: ParkNoteSchema }),
  Schema.Struct({ _tag: Schema.Literal("SendBackIncomplete"), item: Schema.String, ending: Schema.Literals(["sentBack", "stoppedUnrefined"]), park: ParkNoteSchema, cause: Schema.String }),
  Schema.Struct({ _tag: Schema.Literal("VerdictInvalid"), problem: Schema.Literals(["blankMissing", "questionsAsked"]) }),
  Schema.Struct({ _tag: Schema.Literal("NoAnswer"), where: Schema.String, seconds: Schema.Number, question: Schema.NullOr(AskedQuestionData) }),
  Schema.Struct({
    _tag: Schema.Literal("SendBackUnanswered"),
    item: Schema.String,
    step: Schema.Literals(["comment", "label"]),
    park: ParkNoteSchema,
    where: Schema.String,
    seconds: Schema.Number,
    question: Schema.NullOr(AskedQuestionData),
  }),
  Schema.Struct({ _tag: Schema.Literal("Interrupted"), where: Schema.String }),
]);
/** The fields of one of the program's errors; every `RunError` instance is one. */
export type RunErrorFields = typeof RunErrorData.Type;
const decodeRunErrorData = Schema.decodeUnknownResult(RunErrorData);

/** The error's fields when the value carries one of our tags with that tag's payload; null otherwise. */
export const decodeRunError = (error: unknown): RunErrorFields | null => {
  const decoded = decodeRunErrorData(error);
  return Result.isSuccess(decoded) ? decoded.success : null;
};

/**
 * The HALTED line for an error, or null if the error is none of ours.
 */
export const haltMessage = (error: unknown): string | null => {
  const decoded = decodeRunError(error);
  return decoded === null ? null : `HALTED: ${describe(decoded)}`;
};

const TRACKER_ERROR_TAGS: ReadonlySet<string> = new Set<TrackerError["_tag"]>(["TrackerUnreachable", "TrackerRequestRefused", "TrackerRateLimited", "TrackerAuthRefused", "TrackerItemNotFound", "TrackerBodyInvalid", "TrackerStateAmbiguous"]);
/** Whether a failure is one of the tracker port's (TrackerError), so that trackerFailureText says it; the one statement of the test. */
export const isTrackerError = <E extends Readonly<{ _tag: string }>>(error: E | TrackerError): error is TrackerError => TRACKER_ERROR_TAGS.has(error._tag);

/** A defect's message: an Error's message, or the value as text (moved from src/program.ts by code review 2 of issue #296). */
export const defectMessage = (defect: unknown): string => (defect instanceof Error ? defect.message : String(defect));
