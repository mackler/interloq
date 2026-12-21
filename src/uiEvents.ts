// The structured events of a run for a user interface (decision Q5): the scripted Ui records them, the web Ui turns them into the page's panels, activity line and progress. Pure; types only from src/.

import { type Agent, ROLE_DISPLAY, roleAndAgent } from "./agents.ts";
import { type SubjectId, subjectDir } from "./artifacts.ts";
import type { LimitWaitBasis } from "./limitReset.ts";
import type { NetworkCode } from "./transport.ts";
import type { CommandReport, SuitePart } from "./testCounts.ts";
import { agentReconnectingLine, commandReportsText,
  suitePartsText, cycleHeading, modelLine, type NamedModel, networkRetryLine, phaseLabel, runningNote, trackerRecoveredLine, trackerRateLimitLine, trackerRetryLine, transportRecoveredLine, transportRetryLine, usageLimitLiftedLine, usageLimitWaitLine, limitRefusalsLine, batchRailLine, batchMadeLine } from "./prompts.ts";
import type { PresentedQuestion } from "./question.ts";
import type { LoopResponse } from "./schema.ts";
import type { DecisionAnalysis, ExecOutcome, RecordedPlan, Review, UserQuestion, EffectReview, WorkReview } from "./schema.ts";
import { piecesText } from "./pieces.ts";
import type { RunMode } from "./runMode.ts";
import type { ShownDocument } from "./reviewedDocument.ts";

/** A phase of the run as the progress display names it. */
/** The kinds of a numbered phase; `suite` is the whole suite Interloq runs after the review of the work finds nothing left to correct (issue #162). */
export const NUMBERED_PHASE_KINDS = ["planning", "execution", "work", "suite"] as const;
export type NumberedPhaseKind = (typeof NUMBERED_PHASE_KINDS)[number];
export type Phase = Readonly<{ kind: "update" }> | Readonly<{ kind: "questions" }> | Readonly<{ kind: NumberedPhaseKind; n: number }>;
/** Every kind of phase, in the order a run can hold them (issue #23): the one source the band colors are checked over. */
export const PHASE_KINDS = ["update", "questions", ...NUMBERED_PHASE_KINDS] as const satisfies readonly Phase["kind"][];
/** True only while PHASE_KINDS lists every kind of Phase; a kind added to Phase alone fails the type check here. */
type MissingPhaseKind = Exclude<Phase["kind"], (typeof PHASE_KINDS)[number]>;
export const PHASE_KINDS_EXHAUSTIVE: [MissingPhaseKind] extends [never] ? true : never = true;
/** Which conversation with the user runs (issue #21): the first clarification, or a follow-up on accepted requirements gaps. An empty agreed list opens none (issue #83). */
export type ClarificationStage = "first" | "followUp";
export type { Agent } from "./agents.ts";
export type LoopResult = "converged" | "proceed" | "revise";

export type UiEvent =
  | Readonly<{ _tag: "PhaseBegan"; phase: Phase }>
  | Readonly<{ _tag: "PhaseEnded"; phase: Phase; result: string }>
  /** Issue #39: the commands a Full test suite's command reported, with their counts where its runners gave them. */
  | Readonly<{ _tag: "SuiteCounted"; phase: Phase; commands: readonly CommandReport[] }>
  /**
   * Issue #261: a Full test suite's parts as they now stand; `forecast` only for the parts its previous run named, every
   * one not started; no parts withdraws them, so the row is the one row of a suite that reports nothing.
   */
  | Readonly<{ _tag: "SuiteParts"; phase: Phase; forecast: boolean; parts: readonly SuitePart[] }>
  | Readonly<{ _tag: "RoundBegan"; subject: SubjectId; round: number; limit: number }>
  | Readonly<{ _tag: "ReviewReceived"; subject: SubjectId; round: number; review: Review | EffectReview | WorkReview; counted: number }>
  /** The question subject answers with its amended list besides (defect A of docs/page-question-phase-defects.md), a decision with its amended analysis (W2-R1-1), the plan with the whole plan (issue #6). */
  | Readonly<{ _tag: "ResponseReceived"; subject: SubjectId; round: number; response: LoopResponse }>
  | Readonly<{ _tag: "LoopFinished"; subject: SubjectId; result: LoopResult }>
  /** Issue #273 (Q3): a batch of corrections made in place at the end of cycle `round`, those the next cycle reviews and those made without review. */
  | Readonly<{ _tag: "CorrectionsBatched"; subject: SubjectId; round: number; reviewed: readonly string[]; withoutReview: readonly string[]; outcomeFollows: boolean }>
  /**
   * W2-R2-1 of the run of 20 Dec 2026 of issue #267: the batch's outcome, after its call: the corrections made and those
   * not made, left for planning. `CorrectionsBatched.outcomeFollows` is false only on a batch recorded before this event.
   */
  | Readonly<{ _tag: "CorrectionsMade"; subject: SubjectId; round: number; made: readonly string[]; notMade: readonly string[] }>
  /** A plan was written; its questions for the user are presented one by one after it (S19), not listed here. */
  | Readonly<{ _tag: "PlanWritten"; phase: number; revised: boolean }>
  | Readonly<{ _tag: "ExecutionEnded"; phase: number; outcome: ExecOutcome }>
  | Readonly<{ _tag: "AgentCallStarted"; agent: Agent; purpose: string; callId: string }>
  | Readonly<{ _tag: "ToolUsed"; agent: Agent; tool: string; target: string; callId: string }>
  | Readonly<{ _tag: "AgentCallEnded"; agent: Agent; ok: boolean; callId: string }>
  /**
   * The SDK's own reconnection during a call (issue #26): Codex's error event (no attempt, count or delay), or the Agent
   * SDK's api_retry message (its attempt, its maximum and its delay).
   */
  | Readonly<{ _tag: "AgentReconnecting"; agent: Agent; by: "sdk"; attempt: number | null; of: number | null; delayMs: number | null; detail: string; callId: string }>
  /** The program retries a call that failed from a transport fault (issue #26): retry `attempt` of `of`, after `delaySeconds`. */
  | Readonly<{ _tag: "TransportRetrying"; agent: Agent; purpose: string; attempt: number; of: number; delaySeconds: number; fault: string; fromMs: number; untilMs: number; wait: number }>
  /**
   * Issue #201: a try for an unreachable network once the retries are used up, with no bound: `what` the call in words,
   * `attempt` the try counted from 1 since the retries were used up, `code` the network code of the last fault.
   */
  | Readonly<{ _tag: "NetworkRetrying"; agent: Agent; purpose: string; what: string; attempt: number; code: NetworkCode; delaySeconds: number; fault: string; fromMs: number; untilMs: number; wait: number }>
  /** A call succeeded after a retry. */
  | Readonly<{ _tag: "TransportRecovered"; agent: Agent }>
  /**
   * Issue #171: the program repeats a tracker request that reached no answer or a server error: repeat `attempt` of
   * `of` of `what` (the request in words), after `delaySeconds`, from `fromMs` to `untilMs`.
   */
  | Readonly<{ _tag: "TrackerRetrying"; tracker: string; what: string; attempt: number; of: number; delaySeconds: number; fault: string; fromMs: number; untilMs: number; wait: number }>
  /**
   * Issue #219: a tracker request refused for its rate limit waits until `untilMs`, the reset the tracker stated plus a
   * margin, or a fixed minute where `stated` is false; outside the repeats of issue #171, so it carries no count.
   */
  | Readonly<{ _tag: "TrackerRateLimitWaiting"; tracker: string; what: string; stated: boolean; fromMs: number; untilMs: number; wait: number }>
  /** A tracker request succeeded after a repeat, or the item read back showed a write applied. */
  | Readonly<{ _tag: "TrackerRecovered"; tracker: string }>
  // Issue #68: a wait for a usage limit with a stated reset, from its start to its scheduled end, and its end.
  | Readonly<{ _tag: "UsageLimitWaiting"; agent: Agent; purpose: string; limitType: string | null; basis: LimitWaitBasis; fromMs: number; untilMs: number; wait: number; /** Issue #264: the https address the refusal names, or null. */ refusalUrl: string | null; /** Issue #264 (W3-R1-1): the run of refusals' count, this refusal included, and its first and latest refusal's times, null in an older record. */ refusals: number; firstRefusalMs: number | null; latestRefusalMs: number | null }>
  /** Issue #215: the developer ended the wait `wait` (the id its announcing event carried); its request is made again now. */
  | Readonly<{ _tag: "WaitEndedEarly"; wait: number }>
  | Readonly<{ _tag: "UsageLimitLifted"; agent: Agent; limitType: string | null; waitedMs: number }>
  /**
   * Issue #264 (W2-R3-1): the wait `wait` for a usage limit ended, however it ended (ran out, ended early, answered,
   * interrupted), so the page removes exactly that wait while others of the run go on.
   */
  | Readonly<{ _tag: "UsageLimitWaitEnded"; wait: number }>
  /** `answered` of `total` questions so far (issue #21): the agreed ones and the follow-ups Claude reports asking. */
  | Readonly<{ _tag: "ClarificationTurn"; heading: string; message: string; summary: string | null; answered: number; total: number }>
  /** Issue #184: the clarification's count, which Interloq updates as each answer is given, between Claude Code's replies. */
  | Readonly<{ _tag: "ClarificationCounted"; answered: number; total: number }>
  /**
   * Claude Code begins writing the explanations of the agreed questions' terms before the first question (issue #142),
   * reviewed or not; never notified for one question's terms written on request.
   */
  | Readonly<{ _tag: "TermsBegan" }>
  /** Issue #205: the agreed question list is known, with `count` questions; notified once per question phase, before any terms or question. */
  | Readonly<{ _tag: "QuestionsAgreed"; count: number }>
  /** The clarification begins; each interface renders its own help (finding 8 of docs/gui-review.md). */
  | Readonly<{ _tag: "ClarificationOpened"; heading: string; stage: ClarificationStage; total: number }>
  /**
   * The implementer's prose during an execution call, attributed as data (issue #5); the page shows it as the
   * implementer's message.
   * Issue #40: `running` is the names of Claude Code's own processes of the same call (foreground Bash commands,
   * background tasks, Monitor watches) open when the message arrived, in the order the live panel registered them,
   * empty where none ran. It asserts only that the message was written while those had not ended.
   */
  | Readonly<{ _tag: "ClaudeSaid"; text: string; running: readonly string[] }>
  /**
   * A question the user is to answer, presented the same way whatever produced it (S5): the page shows it with its
   * options, and conversation.md records it (`renderQuestionRecord` in src/render.ts). The prompt that asks it follows.
   */
  | Readonly<{ _tag: "QuestionPresented"; question: PresentedQuestion }>
  /**
   * Issue #142: the question the user is answering, presented again with the explanations he asked for: the same number
   * and words. The page keeps a decision's analysis of that question across it; a QuestionPresented follows.
   */
  | Readonly<{ _tag: "QuestionExplained"; question: PresentedQuestion }>
  /**
   * The analysis of decision k is being prepared (S21, Q4): check 0 while it is written, then the number of Codex's checks
   * so far; `question` is the number of the question it is for. The user reads one plain status, not the loop's cycles.
   */
  /** An agent's model, named once and again when it changes; the dashboard shows it at its top, apart from the status line. */
  | Readonly<{ _tag: "ModelNamed"; model: NamedModel }>
  | Readonly<{ _tag: "AnalysisProgress"; decision: number; question: number | null; check: number }>
  /** A decision loop has ended: its analysis, shown before the question is asked again (decision support). */
  /** S22: `presented`, the question as the user was shown it, which the analysis is shown beside: its number, context and terms. */
  | Readonly<{ _tag: "DecisionAnalyzed"; decision: number; question: string; presented: PresentedQuestion; options: readonly Readonly<{ label: string; description: string }>[]; analysis: DecisionAnalysis }>
  /** The last answer was rejected (a blank reply where one is required) and the question is asked again (W3-R1-1); for the page. */
  | Readonly<{ _tag: "AnswerRejected" }>
  /** The document under review of a review loop as it now stands (issue #86): published when it changes. */
  | Readonly<{ _tag: "DocumentShown"; subject: SubjectId; document: ShownDocument }>
  /** Every phase known of the run so far, begun or ahead, in order (issue #6): the whole list each time, so folding it twice changes nothing. */
  | Readonly<{ _tag: "PhasesForeseen"; phases: readonly Phase[] }>
  /** The plan with the status of each step (issue #6), after every write and every report of a step; `phase` is the planning and implementation phase it belongs to (Q5). */
  | Readonly<{ _tag: "PlanChanged"; phase: number; plan: RecordedPlan; step: StepReport | null }>;

/** The report of a step that caused a PlanChanged (issue #53, G-R1-1): what makes a step current in the page. */
export type StepReport = Readonly<{ id: string; status: "started" | "done" }>;

/** The name of a phase as the progress display shows it; `count` is how many phases of its kind the run holds (issue #6). */
export const phaseName = (phase: Phase, count: number): string => (phase.kind === "questions" || phase.kind === "update" ? phaseLabel(phase.kind, 0, count) : phaseLabel(phase.kind, phase.n, count));
/** How many of the phases are of the kind: the count the phase lines, the progress rail and the bands number by (issue #6). */
export const countOfKind = (phases: readonly Phase[], kind: Phase["kind"]): number => phases.filter((p) => p.kind === kind).length;
/** The name of a phase in test output: always numbered. */
const numberedName = (phase: Phase): string => phaseName(phase, 2);
/**
 * One iteration of an implementation run as foreseen: the numbers of the suite runs that follow its work review,
 * numbered across the run, empty for none (issue #162; several since issue #181, a run repeated after a stop outside the work).
 */
export type Iteration = Readonly<{ suites: readonly number[] }>;
/** n iterations with no suite run, the shape of a run whose project names no suite command. */
export const iterationsOf = (n: number): readonly Iteration[] => Array.from({ length: n }, () => ({ suites: [] }));
/**
 * The phases known of a run (issue #6): a refinement run is Gather Requirements alone, whatever the iterations (issue
 * #120); an implementation run is Planning, Implementation and Code review of each iteration known so far, each followed
 * by its Full test suites where it has any (issue #162, issue #181).
 */
export const foreseenPhases = (mode: RunMode, iterations: readonly Iteration[]): readonly Phase[] => {
  switch (mode) {
    case "refinement":
      // Issue #216: Bring Up to Date before Gather Requirements.
      return [{ kind: "update" }, { kind: "questions" }];
    case "implementation":
      return iterations.flatMap((iteration, i): Phase[] => [
        { kind: "planning", n: i + 1 },
        { kind: "execution", n: i + 1 },
        { kind: "work", n: i + 1 },
        ...iteration.suites.map((n): Phase => ({ kind: "suite", n })),
      ]);
  }
};
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

/** One line per event, for test output. Total over the variants. */
export const describeEvent = (event: UiEvent): string => {
  switch (event._tag) {
    case "PhaseBegan":
      return `${numberedName(event.phase)} began`;
    case "PhaseEnded":
      return `${numberedName(event.phase)} ended: ${event.result}`;
    case "SuiteCounted":
      return commandReportsText(event.commands);
    case "SuiteParts":
      return suitePartsText(event.parts, event.forecast);
    case "RoundBegan":
      return cycleHeading(subjectDir(event.subject), event.round);
    case "ReviewReceived":
      return `review of ${subjectDir(event.subject)}, round ${event.round}: ${plural(event.review.issues.length, "issue")}, ${event.counted} counted`;
    case "ResponseReceived":
      return `response in ${subjectDir(event.subject)}, round ${event.round}`;
    case "LoopFinished":
      return `${subjectDir(event.subject)} finished: ${event.result}`;
    case "CorrectionsBatched": {
      const batch = { round: event.round, reviewed: event.reviewed, withoutReview: event.withoutReview };
      return batchRailLine(event.outcomeFollows ? { _tag: "Scheduled", batch, ended: false } : { _tag: "Legacy", batch });
    }
    case "CorrectionsMade":
      return batchMadeLine(subjectDir(event.subject), event);
    case "PlanWritten":
      return `plan written in phase ${event.phase}`;
    case "ExecutionEnded":
      return `execution ${event.phase} ended: ${event.outcome.status}`;
    case "AgentCallStarted":
      return `${roleAndAgent(event.agent)} call started: ${event.purpose}`;
    case "ToolUsed":
      return `${roleAndAgent(event.agent)} used ${event.tool} ${event.target}`.trimEnd();
    case "AgentCallEnded":
      return `${roleAndAgent(event.agent)} call ended: ${event.ok ? "ok" : "failed"}`;
    case "AgentReconnecting":
      return agentReconnectingLine(roleAndAgent(event.agent), event.attempt, event.of, event.delayMs, event.detail);
    case "TransportRetrying":
      return transportRetryLine(event.agent, event.attempt, event.of, event.delaySeconds, event.fault);
    case "NetworkRetrying":
      return networkRetryLine(event.agent, event.what, event.code, event.attempt, event.delaySeconds);
    case "TransportRecovered":
      return transportRecoveredLine(event.agent);
    case "TrackerRetrying":
      return trackerRetryLine(event.tracker, event.what, event.attempt, event.of, event.delaySeconds, event.fault);
    case "TrackerRateLimitWaiting":
      return trackerRateLimitLine(event.tracker, event.what, event.untilMs, event.stated);
    case "TrackerRecovered":
      return trackerRecoveredLine(event.tracker);
    case "UsageLimitWaiting":
      // Issue #264: the event carries no refusal text, so its line quotes none; from a run's second refusal on, the line
      // is the run's aggregate, as conversation.md holds it (W3-R1-1).
      return event.refusals >= 2
        ? limitRefusalsLine(event.agent, event.limitType, event.refusals, event.firstRefusalMs ?? event.fromMs, event.latestRefusalMs ?? event.fromMs, event.untilMs)
        : usageLimitWaitLine(event.agent, event.limitType, event.basis, event.untilMs, null);
    case "UsageLimitLifted":
      return usageLimitLiftedLine(event.agent, event.limitType, event.waitedMs);
    case "WaitEndedEarly":
      return `you ended wait ${event.wait} early`;
    case "UsageLimitWaitEnded":
      // Issue #264: the page's bookkeeping alone; the wait's end is said by its own lines.
      return "";
    case "ClarificationTurn":
      return `${event.heading} (${event.answered} of ${event.total} answered): ${event.message}`;
    case "ClarificationCounted":
      return `${event.answered} of ${event.total} answered`;
    case "TermsBegan":
      return "explanations of terms begun";
    case "QuestionsAgreed":
      return `agreed question list: ${plural(event.count, "question")}`;
    case "ClarificationOpened":
      return `${event.heading} opened, ${plural(event.total, "question")}`;
    case "ClaudeSaid": {
      const note = runningNote(event.running);
      return `${ROLE_DISPLAY.implementer.name} said: ${event.text}${note === null ? "" : ` (${note})`}`;
    }
    case "QuestionPresented":
      return `question ${event.question.number}: ${piecesText(event.question.question)} (${plural(event.question.options.length, "option")})`;
    case "QuestionExplained":
      return `question ${event.question.number} explained: ${plural(event.question.explanations.length, "term")}`;
    case "DecisionAnalyzed":
      return `decision ${event.decision} analyzed: ${event.question} (${plural(event.analysis.columns.length, "column")})`;
    case "DocumentShown":
      return `document of ${subjectDir(event.subject)} shown: ${event.document._tag === "Analysis" ? plural(event.document.analysis.columns.length, "column") : plural(event.document.text.length, "character")}`;
    case "AnswerRejected":
      return "answer rejected, asked again";
    case "ModelNamed":
      return modelLine(event.model);
    case "AnalysisProgress":
      return `decision ${event.decision}, check ${event.check}`;
    case "PhasesForeseen":
      return `phases foreseen: ${event.phases.map(numberedName).join(", ")}`;
    case "PlanChanged": {
      const steps = event.plan.stages.flatMap((st) => st.steps);
      return `plan of phase ${event.phase} changed: ${steps.filter((st) => st.status === "done").length} of ${plural(steps.length, "step")} done`;
    }
  }
};
