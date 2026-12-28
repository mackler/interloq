// The page's state (plan step 4.2): one pure reducer folds the server's messages into the dashboard (issue #22: the
// "You and Interloq" panel, every piece of it in a fixed place, its status line what is happening now), the
// "Implementer and Reviewer" panel's messages, the pending prompt with its widget, and the timeline rail. Replay and live events use
// the same fold, so a tab that joins mid-run shows what a tab that watched from the start shows. The dashboard keeps no
// timed list: the publication times (issue #1) and phase bands (issue #15) are the right panel's alone.

import { type Agent, type Role, roleName } from "../../src/agents.ts";
import { type Ending, endsAtItsEnd } from "../../src/ending.ts";
import { elapsedMs } from "./time.ts";
import { type PreparationMark, type PreparationView, preparingItemOf } from "../../src/preparationSwitch.ts";
import type { SubjectId } from "../../src/artifacts.ts";
import type { Asked, Countdown as AnswerCountdown, ChainFrameSettings, CurrentRuns, ItemsResult, ListedItem, RefinementItemsResult, RunEvent, ServerMessage, Stamped } from "../../src/protocol.ts";
import { RUN_MODES, type RunMode } from "../../src/runMode.ts";
import { added, afterHello as noticesAfterHello, type ConnectionCondition, dismissed, EMPTY_NOTICES, type NoticeId, type Notices } from "./notices.ts";
import type { PresentedQuestion } from "../../src/question.ts";
import { LIST_TAB, runTabName, waitingTabName, endedTabName, chainEndedText, chainEntryText, chainRunsLine, chainStatusText, type TimeText, usageLimitActivity, limitRefusalsLine, analysisProgressLine, clarificationProgress, cycleHeading, reconnectingActivity, retryActivity, networkRetryActivity, trackerRateLimitActivity, cycleLine, clarificationHelp, pagePromptText, progressLine, purposeLabel, stepLabel, stepOfPhase, planWrittenHeading, planWrittenBody, documentLabel, modelLine, NO_UNANSWERED_QUESTIONS, SUMMARY_PROPOSED_HEADING, noIssueLine, type BatchCase, type BatchOutcome, type BatchShown } from "../../src/prompts.ts";
import { clarificationSays, renderResponse, renderReview, subjectHeading } from "../../src/render.ts";
import { piecesText } from "../../src/pieces.ts";
import { isDecide, isTermsRequest } from "../../src/input.ts";
import { correctionCount } from "../../src/issueLog.ts";
import { SUITE_OUTCOMES, type SuiteOutcome } from "../../src/suite.ts";
import { closedParts, type CommandReport, type SuitePart } from "../../src/testCounts.ts";
import { countOfKind, type LoopResult, type Phase, phaseName, type StepReport, type UiEvent } from "../../src/uiEvents.ts";
import type { LimitWaitBasis } from "../../src/limitReset.ts";
import type { LimitPause } from "./notify.ts";
import type { Choice } from "../../src/userPrompts.ts";
import type { DecisionAnalysis, RecordedPlan, RecordedStep, StepStatus, TermsMode } from "../../src/schema.ts";
import type { ShownDocument } from "../../src/reviewedDocument.ts";
import { emptyUiState, newer, type RunUiState } from "../../src/uiState.ts";
import { abandonedItems, type ChainSettings, type ChainState } from "../../src/chain.ts";
import { acknowledged, type ChainField, differingFields, effective, type InFlight, NO_IN_FLIGHT, sameFrame, sameSettings, sent, withdrawn } from "./chainPending.ts";
import { afterServer, NO_PENDING_EDITS, type QueuePending, shownQueue } from "./queuePending.ts";
import type { ChainQueue, QueueEdit } from "../../src/chainQueue.ts";

/**
 * The authors of the "Implementer and Reviewer" panel, the one panel of messages (issue #22): a message is by a role,
 * whichever agent wrote it (issue #280).
 */
export type Author = Role;
/**
 * One chat message. `markdown` is rendered and sanitised; a program's plain text is shown as it is. `time` is the ISO
 * time its event was published (issue #1); `showTime` whether the time is shown, or only given to assistive technology.
 */
export type Message = Readonly<{ key: string; author: Author; heading: string | null; body: string; format: "text" | "markdown"; time: string; showTime: boolean; band: Band | null }>;
/**
 * The phase a message belongs to, as its panel shows it (issue #15): a band of one tone per kind of phase, opened by a
 * label with the phase's name and the time it began. `key` is unique per phase of a run; null before any phase.
 */
export type Band = Readonly<{ key: string; kind: Phase["kind"]; name: string; began: string }>;
/** Consecutive messages of one band, in order: how a panel renders its bands. */
export type BandGroup = Readonly<{ band: Band | null; messages: readonly Message[] }>;
/**
 * One cycle of a review loop (issue #14): the issues its review raised and the counted ones, null until the review
 * arrives; the ids of that review, against which a self-correction of the response is judged.
 */
/** `corrections`: those of the round's latest response; a corrective turn's reply replaces them (issue #30). */
export type Cycle = Readonly<{ round: number; raised: number | null; counted: number | null; reviewIds: readonly string[]; corrections?: number }>;
/**
 * The rounds of one review loop within a phase: its cycles, the corrections of its responses (accepted and partially
 * accepted dispositions, effective self-corrections), and how it ended (null while it runs; `done` with it).
 */
/** Issue #273 (Q3): `batches`, the batches of corrections made in place at the end of the loop's cycles, kept for the run. */
export type RoundGroup = Readonly<{ subject: SubjectId; heading: string; rounds: readonly Cycle[]; corrections: number; result: LoopResult | null; done: boolean; batches: readonly BatchShown[] }>;
/** A step of Gather Requirements (issue #21): its cycles and, for a clarification, the answered questions of the total. */
/**
 * The state of a phase or step (issue #6): foreseen and not yet begun ("ahead"), running, done, stopped, or never reached
 * because the run ended before it.
 */
export type TimelineState = "ahead" | "active" | "done" | "stopped" | "notReached";
/**
 * The state of a step: a phase's states, or "skipped", a step foreseen whose phase ended without needing it (the empty
 * agreed question list without a conversation). Not "notReached", which a halt gives a step the run still needed.
 */
export type StepState = TimelineState | "skipped";
/**
 * Issue #51 (Q4): the follow-up clarifications are one conversation with the clarification, so they fold into its step:
 * `base` holds the counts of the clarifications before the current one, and `count` is `base` plus the current clarification's.
 */
export type StepCount = Readonly<{ answered: number; total: number }>;
export type TimelineStep = Readonly<{ kind: "formulate" | "terms" | "clarification"; label: string; state: StepState; count: StepCount | null; base: StepCount; groups: readonly RoundGroup[] }>;
/**
 * The plan as an Implementation entry shows it (issue #54): its stages, each with a rendering `key` that is unique within
 * the entry (`current-<n>` for a stage of the current plan, `record-<n>` for one that holds only steps a revision removed).
 */
export type ShownStage = Readonly<{ key: string; number: number; title: string; steps: readonly RecordedStep[] }>;
export type ShownPlan = Readonly<{ stages: readonly ShownStage[] }>;
/**
 * A phase of the run in the timeline. `label` is numbered by the count of its kind in the timeline (issue #6), and is
 * renumbered when that count changes; `plan` is the current plan, on the Implementation entry that carries it out (Q5, Q9).
 */
export type TimelineEntry = Readonly<{
  phase: Phase;
  label: string;
  groups: readonly RoundGroup[];
  steps: readonly TimelineStep[];
  state: TimelineState;
  /** What the entry shows of the plan (issue #54): derived by `shownPlan` from the entry and the current plan, never set otherwise. */
  plan: ShownPlan | null;
  /** The publication times of the phase's PhaseBegan and of its end (PhaseEnded, or the run's Ended): null before (issue #50, Q2). */
  began: string | null;
  ended: string | null;
  /**
   * The step of the plan named by the latest 'started' report of the running execution call, while it is still started
   * (issue #53, G-R1-1); null otherwise. A step is current only on a report: another step's start or the call's end
   * clears it, and only a new report of the step makes it current again.
   */
  currentStep: string | null;
  /**
   * The step of the plan named by the latest 'started' report in this Implementation (issue #63, P1-R1-1, P1-R2-1): unlike
   * `currentStep`, neither the end of the execution call nor the end of the phase clears it, so that the rail can find the
   * stage the call was working on when the run halts or asks the user after the call. Null for every other phase.
   */
  lastStarted: string | null;
  /** The ids of the steps of the plan whose status changed, or that were reported, while the entry was active (issue #54, Q3). */
  acted: readonly string[];
  /** An ended Implementation's steps as they stood when it ended, those of `acted` alone (issue #54, Q3, Q6); null before its end. */
  record: RecordedPlan | null;
  /** Issue #162: a Full test suite's result once it ended, as its PhaseEnded gives it; null for every other phase and before the end. */
  result: SuiteOutcome | null;
  /** Issue #39: a Full test suite's commands with their counts, as its SuiteCounted gives them; empty for every other phase and where none were reported. */
  counts: readonly CommandReport[];
  /** Issue #261: a Full test suite's parts as its latest SuiteParts gives them, or its forecast; null for every other phase and where it has none. */
  parts: SuitePartsShown | null;
}>;
/** Issue #261: a Full test suite's parts as the rail shows them, and whether they are the forecast of its previous run. */
export type SuitePartsShown = Readonly<{ forecast: boolean; parts: readonly [SuitePart, ...SuitePart[]] }>;
/** An agent call that runs; calls nest when a decision is taken inside an execution call (P1-R2-1). */
export type AgentCall = Readonly<{ agent: Agent; purpose: string; label: string; startedAt: string; callId: string }>;
/** The prompt the run waits on, with every choice it offers (the catalog's and those of the preceding event). */
/** A pending prompt: the agent's options (a clarification turn's numbered answers or a relayed question's options,
 * rendered as cards) apart from the catalog's fixed choices (buttons), issue #12. */
/**
 * S26: `question`, the question the prompt asks, as it was last presented, and `hint`, the prompt's text in the page's
 * words; neither is a transcript message while the prompt is pending. `presentedAt`, the time it was presented, or the prompt asked when it has no question.
 */
/**
 * Issue #185: `countdown`, the wait the server times for the prompt, null where it waits as long as it takes or since
 * the countdown stopped; `held`, the countdown stopped because the developer is working on the question or the run left
 * the chain.
 */
export type Widget = Readonly<{
  asked: Asked;
  options: readonly Choice[];
  choices: readonly Choice[];
  question: PresentedQuestion | null;
  presentedAt: string | null;
  hint: string;
  countdown: AnswerCountdown | null;
  held: boolean;
  /**
   * Issue #153: `none` an ordinary prompt; `starting` the prompt was answered Help me decide and the server has not yet
   * opened the question beside its analysis (the pane stays, its submission inert); `preparing` the question open while
   * its analysis is prepared (its controls live). Issue #217: `starting` also while the question answered Explain the terms
   * waits for its frame or for its explanations, and while an answer given at its frame awaits the server's outcome;
   * `preparing` also while its terms are written.
   */
  decision: "none" | "starting" | "preparing";
}>;
/**
 * Issue #153: whether the widget offers decision support: one of its choices sends the decide command. The server starts
 * a decision on "/decide" only while the offer stands, and the offer line is what puts that choice in the prompt's
 * choices, so this agrees with the server by construction.
 */
export const offersDecision = (w: Widget): boolean => w.choices.some((c) => isDecide(c.sends));
/** Issue #217: whether the widget offers Explain the terms; the terms line is what puts that choice in the prompt's choices. */
export const offersTerms = (w: Widget): boolean => w.choices.some((c) => isTermsRequest(c.sends));
/** Issue #153: a question answered Help me decide whose analysis is being prepared, with its frame's prompt once asked. */
export type Deciding = Readonly<{ question: number; widget: Widget; prompt: number | null }>;
/** Issue #153: a prompt after which the same question is asked again under another prompt. */
export type Followed = Readonly<{ prompt: number; question: number }>;
/** Issue #185: a prompt whose wait ran out: its number, the wait and what the expiry did. */
export type Expired = Readonly<{ prompt: number; seconds: number }>;

/**
 * The dashboard's one status line (issue #22): what is happening now, each change replacing the one before. `Activity` is
 * an agent's call, its tool use, a reconnection, a retry or a usage-limit wait; `Interloq` the latest of Interloq's own
 * lines or a decision analysis's progress. The tag is there because an ended phase or run clears an activity and leaves
 * Interloq's last line in place: the line at the end of a run stays, since nothing replaces it.
 */
export type Status = Readonly<{ _tag: "Idle" }> | Readonly<{ _tag: "Activity"; text: string }> | Readonly<{ _tag: "Interloq"; text: string }>;
/** Claude Code's latest message (issue #22): its prose while it works, a clarification message, a plan's result text; Markdown. */
export type ClaudeLatest = Readonly<{ heading: string | null; body: string; running: readonly string[] }>;
/**
 * What the page showed of the prompt an answer answers: the question as it was presented, the prompt's hint where it
 * presented none, or nothing where this page never held the prompt pending.
 */
export type AskedShown = Readonly<{ _tag: "Question"; question: PresentedQuestion }> | Readonly<{ _tag: "Hint"; hint: string }> | Readonly<{ _tag: "NotShown" }>;
/** One answer the developer gave, with what it answered; `answer` is the chosen choice's label, else his text, as Markdown. */
export type AnsweredEntry = Readonly<{ key: string; asked: AskedShown; answer: string }>;
/**
 * The "You and Interloq" panel as a dashboard (issue #22, the developer's decision of 11 Oct 2026): every field has a
 * fixed place and is replaced in place. `answers` is every answer of the run in the order given (F1); the last answered
 * question is its last entry, derived by `lastAnswer`, never stored twice. The header is the run's item, not stored here.
 */
export type Dashboard = Readonly<{
  models: Readonly<{ claude: string | null; codex: string | null; claudeReviewer: string | null }>;
  status: Status;
  claude: ClaudeLatest | null;
  /** The clarification's opening and its help while the clarification lasts. */
  clarificationHelp: string | null;
  answers: readonly AnsweredEntry[];
  /**
   * Issue #86 (requirements Q1): the latest document under review of every subject but a decision, replaced in place by
   * each DocumentShown; it stays after its loop and the run end.
   */
  document: Readonly<{ subject: SubjectId; document: ShownDocument }> | null;
  /** The decision whose analysis is being prepared, from its latest AnalysisProgress (issue #86): the question it is for. */
  preparing: Readonly<{ decision: number; question: number | null }> | null;
  /**
   * Issue #86 (G-R1-1): the latest draft analysis of the decision being prepared, kept apart from `document`, since the
   * compact strip under the question shows it while the review that asked the question keeps its own document.
   */
  draft: Readonly<{ decision: number; question: number | null; analysis: DecisionAnalysis }> | null;
}>;
export const emptyDashboard: Dashboard = { models: { claude: null, codex: null, claudeReviewer: null }, status: { _tag: "Idle" }, claude: null, clarificationHelp: null, answers: [], document: null, preparing: null, draft: null };
/** The status line's text: empty while nothing happens. */
export const statusText = (status: Status): string => (status._tag === "Idle" ? "" : status.text);
/** The last answer the developer gave, or null before the first. */
export const lastAnswer = (d: Dashboard): AnsweredEntry | null => d.answers.at(-1) ?? null;
/** The draft analysis to show (issue #86, G-R1-1): only while its question is still being decided. */
export const shownDraft = (run: RunView): DecisionAnalysis | null => {
  const draft = run.dashboard.draft;
  return draft !== null && run.deciding.some((d) => d.question === draft.question) ? draft.analysis : null;
};
/** The dashboard without a draft whose question is no longer being decided (issue #86): an answer abandoned its decision. */
const withoutStaleDraft = (dashboard: Dashboard, deciding: readonly Deciding[]): Dashboard =>
  dashboard.draft !== null && !deciding.some((d) => d.question === dashboard.draft?.question) ? { ...dashboard, draft: null } : dashboard;

export type RunView = Readonly<{
  id: number;
  /** The run's mode and item from Started (issue #120); null before it. */
  mode: RunMode | null;
  item: Readonly<{ id: string; title: string }> | null;
  project: string;
  /** The project's identification from Started (issue #29): its host directory, or the path as given. */
  location: string;
  task: string;
  nextSeq: number;
  right: readonly Message[];
  pending: Widget | null;
  /**
   * Issue #185: the last prompt whose wait ran out. One that abandoned the run stays while the run is shown; one that
   * extended a review is cleared by the next prompt, round or phase's end.
   */
  expired: Expired | null;
  /** The prompts answered so far, in order (finding 5): what a draft is reconciled against, live and after a replay. */
  answered: readonly number[];
  /** Issue #243: the prompts cancelled because what their question concerned ended; their drafts are withdrawn. */
  cancelled: readonly number[];
  /** Whether an agent call runs: `calls` is not empty. */
  busy: boolean;
  /** The agent calls that run, the innermost last (P1-R2-1). */
  calls: readonly AgentCall[];
  /**
   * The program's retry of a transport fault while it lasts (issue #26), or a tracker request's (issue #171): shown on the
   * activity line with the retried call; the retried call's end clears it (W1-R1-3), and no other call's (W4-R2-1 of
   * issue #184).
   */
  retry: Retry | null;
  /** A wait for a usage limit while it lasts (issue #68): from its start to its scheduled end, both known. */
  /** Issue #264 (W2-R3-1): the waits for a usage limit in progress, in the order begun; each leaves at its own end event. */
  limitWaits: readonly LimitWait[];
  /**
   * Issue #264 (W1-R1-S51-1): a wait for a usage limit ended and no other event of the run has followed but Interloq's
   * lines and the limit-wait events, so the ended wait's own lines are not the status while a call runs.
   */
  afterWaitEnd: boolean;
  timeline: readonly TimelineEntry[];
  /** Issue #18: the envelope time of the run's Started, the moment it was started; null before it is folded. */
  startedAt: string | null;
  /** Issue #44: the run's ending as the program concluded it, null while it runs; issue #18: with its run time. */
  ended: EndedRun | null;
  /** Internal to the fold: the lines said for the last clarification turn still to absorb, and the options of the last question presented (S5). */
  absorb: readonly string[];
  questionOptions: readonly Choice[];
  /** The question presented last and not yet asked (S26), with the time it was presented. */
  presented: Readonly<{ question: PresentedQuestion; time: string }> | null;
  /**
   * Issue #243: every question of the run as presented, by its number: a question open beside the run is presented at
   * once and its prompt published only when nothing stands over it, and again each time it is shown again.
   */
  presentedBy: ReadonlyMap<number, Readonly<{ question: PresentedQuestion; time: string }>>;
  /**
   * W2-R2-2: the prompts of the questions open beside the run, each with its question's number, from its Asked until
   * it is answered, closed or cancelled: an analysis of such a question waits for it to be asked again.
   */
  besideOpen: ReadonlyMap<number, number>;
  /** The band of the phase the next message belongs to (issue #15): set when a phase begins, kept until the next one. */
  phase: Band | null;
  /** The last time the right panel displays, a message's or a band label's: what its next message's time is measured from. */
  lastShown: string | null;
  /**
   * The analysis of the last decision (decision support), shown until the prompt asked again after it is answered:
   * `prompt` is that prompt's number, null until it is asked.
   */
  analysis: Readonly<{ event: Extract<UiEvent, { _tag: "DecisionAnalyzed" }>; prompt: number | null }> | null;
  /** The analysis the last answer dismissed, until the next prompt: restored if the run rejects that answer (W3-R1-1). */
  dismissed: Readonly<{ event: Extract<UiEvent, { _tag: "DecisionAnalyzed" }>; prompt: number | null }> | null;
  /**
   * The analysis set aside when its prompt was answered with the request for terms (issue #142, W2-R1-1), kept until the
   * QuestionExplained of the same question restores it; no nested prompt, a pause of the request's own call included,
   * clears or replaces it.
   */
  explaining: Readonly<{ event: Extract<UiEvent, { _tag: "DecisionAnalyzed" }>; prompt: number | null }> | null;
  /** The current plan with its statuses and the phase that carries it out (issue #6, Q5 and Q9); null before the first. */
  plan: Readonly<{ phase: number; plan: RecordedPlan }> | null;
  /** The phases known of the run, begun or ahead (issue #6). */
  foreseen: readonly Phase[];
  /** The shared state of the page for this run (issue #87): which of its decisions' entries are open in every tab. */
  ui: RunUiState;
  /** The "You and Interloq" panel as a dashboard (issue #22). */
  dashboard: Dashboard;
  /** Issue #153: the questions answered Help me decide whose analysis is being prepared. */
  deciding: readonly Deciding[];
  /** Issue #153: the prompts after which the same question is asked again (a draft follows its question through them). */
  followed: readonly Followed[];
  /** Issue #217: the questions answered Explain the terms whose explanations have not yet been presented. */
  termsRequested: readonly number[];
}>;

/** A tab's items (issue #120): not asked yet, being asked for, listed, or the notice of why the tracker could not list them. */
/** A tab's items: not asked, loading, or the server's answer; the Refinement tab's listing carries the configured choice of terms (issue #142). */
export type ItemsView = Readonly<{ _tag: "Unasked" }> | Readonly<{ _tag: "Loading" }> | ItemsResult | RefinementItemsResult;
/**
 * What a tab's second row shows: its items, or one of its runs (issue #191, requirements Q1, for the Refinement tab;
 * issue #144 for the Implementation tab, whose focus is always its items or its newest held run).
 */
export type Focus = Readonly<{ _tag: "List" }> | Readonly<{ _tag: "Run"; run: number }>;
const LIST: Focus = { _tag: "List" };
/**
 * What the page holds of one mode, the content of its tab (issue #120): the ids of its runs in progress on the server;
 * every run the page holds of it, ascending by id (issue #191: for the implementation tab at most its two newest, for the
 * Refinement tab every run replayed or started less those closed in this page); what its second row shows; the item
 * whose start this page asked for, until its Started or refusal; its items; and the refusal of its last action, which its
 * next items frame or Started clears.
 */
/**
 * Issue #219: a tab's listing waiting out the tracker's rate limit, with the server's wait the tab may end; `listing` the
 * listing's id on the socket (work review 2, W2-R1-1).
 */
export type ItemsWait = Readonly<{ listing: number; tracker: string; stated: boolean; fromMs: number; untilMs: number; waitId: number }>;
export type ModeView = Readonly<{ current: readonly number[]; runs: readonly RunView[]; focus: Focus; starting: string | null; items: ItemsView; refusal: string | null; itemsWaits: readonly ItemsWait[] }>;
const emptyMode: ModeView = { current: [], runs: [], focus: LIST, starting: null, items: { _tag: "Unasked" }, refusal: null, itemsWaits: [] };
export type ViewState = Readonly<{
  connection: "connecting" | "open" | "reconnecting" | "failed";
  /** The identification of the server's working directory, the one project, from the last hello (issue #29); null before the first. */
  location: string | null;
  /** The server's incarnation from the last hello (finding 12); null before the first. */
  incarnation: string | null;
  /** Each mode's tab (issue #120). */
  modes: Readonly<Record<RunMode, ModeView>>;
  /** The tab shown. */
  selected: RunMode;
  /** Whether the user has chosen the tab; until then a replay shows the tab of a run in progress (issue #120). */
  chosen: boolean;
  /** The refinement runs this page closed (issue #191): never held again until the server restarts. */
  closed: readonly number[];
  /** The mode of every run the page has seen, from its Started (issue #120): where a later event of the run belongs. */
  runModes: Readonly<Record<number, RunMode>>;
  /** A seq that did not follow: the page must reconnect to receive the replay. */
  needsReconnect: boolean;
  /**
   * Issue #13: the notices that belong to no tab, each with its id and kind: a condition of the connection, withdrawn by
   * the hello of the connection that ends it, or a message for the developer (an action not delivered, a draft withdrawn
   * or expired, a refusal of no mode), kept until he dismisses it.
   */
  notices: Notices;
  /** The answers the page could not send and could not put back into the answer field, in order, until dismissed. */
  unsent: readonly string[];
  /**
   * The choice of terms the user made on the Refinement tab's control (issue #142), or null while he has not: the control
   * then shows the listing's configured value. It applies to the next refinement alone.
   */
  termsChoice: TermsMode | null;
  /** The chain's state from the last hello or chain frame (issue #147); null before the first hello. */
  chain: ChainState | null;
  /**
   * The chain frames this page sent or queued and the server has not acknowledged, oldest first (issue #147): held here,
   * for the page's whole life, so they survive every remount of the chain's control.
   */
  chainPending: InFlight;
  /** How many of `chainPending`'s last frames are still in the socket's queue, sent to no server yet. */
  chainQueued: number;
  /** A change of what the control shows that leaves the server's settings equal, which the control cannot see. */
  chainReset: ChainReset;
  /**
   * Issue #229: whether the chain's runs line is open, the page's alone: per tab, kept across every remount of the chain's
   * control, never sent to the server, closed on every page load.
   */
  chainRunsOpen: boolean;
  /**
   * Issue #196: this page's queue edits sent or queued and not yet seen in the server's `queue.applied`, oldest first,
   * and how many of the last are still in the socket's queue. No edit is ever sent twice.
   */
  queuePending: QueuePending;
  queueQueued: number;
  /** The preparation's switch and status from the last hello or preparation frame (issue #131); null before the first hello. */
  preparation: PreparationView | null;
  /**
   * Increased whenever a preparation frame changes the item being prepared while the Refinement tab's list is shown
   * (issue #131): the page then asks for the Refinement items again, so every row's mark follows the pass without a timer.
   */
  itemsRefresh: number;
  /**
   * The Refinement listings this page sent and the server has not answered (W2-R1-1), manual (`itemsRequested`) and
   * automatic (`refreshSent`); never negative.
   */
  refinementOutstanding: number;
  /** A change of the item being prepared, seen while a Refinement listing was outstanding, not yet asked for (W2-R1-1). */
  itemsRefreshPending: boolean;
}>;

/** A reset of the chain control's fields the page signals: its version increases with each, naming the fields changed. */
export type ChainReset = Readonly<{ version: number; fields: readonly ChainField[] }>;

export const initialState: ViewState = {
  connection: "connecting",
  location: null,
  incarnation: null,
  modes: { refinement: emptyMode, implementation: emptyMode },
  selected: "refinement",
  chosen: false,
  closed: [],
  runModes: {},
  needsReconnect: false,
  notices: EMPTY_NOTICES,
  unsent: [],
  termsChoice: null,
  chain: null,
  chainPending: NO_IN_FLIGHT,
  chainQueued: 0,
  chainReset: { version: 0, fields: [] },
  chainRunsOpen: false,
  queuePending: NO_PENDING_EDITS,
  queueQueued: 0,
  preparation: null,
  itemsRefresh: 0,
  refinementOutstanding: 0,
  itemsRefreshPending: false,
};

/**
 * Issue #131 (requirements Q6): what a Refinement row shows: Preparing for the item the switch's status names, at once,
 * whatever its last listing said; otherwise the item's own mark from that listing, except a listed Preparing, which
 * the view alone decides (W2-R1-1): the server derives it from the same fact the preparation frame carries, so a
 * listed Preparing the view does not name is outdated.
 */
export const shownMark = (state: ViewState, item: ListedItem): PreparationMark | null => {
  if (state.preparation !== null && preparingItemOf(state.preparation.status) === item.id) return { _tag: "Preparing" };
  return item.preparation?._tag === "Preparing" ? null : item.preparation;
};

/** Whether the Refinement tab's list is what the page shows (W2-R1-1). */
const refinementListShown = (state: ViewState): boolean => state.selected === "refinement" && state.modes.refinement.focus._tag === "List";
/** The state after App sent the automatic Refinement listing (W2-R1-1): one more listing outstanding. */
export const refreshSent = (state: ViewState): ViewState => ({ ...state, refinementOutstanding: state.refinementOutstanding + 1 });

/** The state with one mode's tab changed. */
const withMode = (state: ViewState, mode: RunMode, change: (m: ModeView) => ModeView): ViewState => ({ ...state, modes: { ...state.modes, [mode]: change(state.modes[mode]) } });
/** Issue #142: the user's choice on the Refinement tab's control. */
export const chooseTerms = (state: ViewState, terms: TermsMode): ViewState => ({ ...state, termsChoice: terms });
/** Issue #142: the choice the control shows: the user's, else the Refinement listing's configured value; null without a listing. */
export const shownTerms = (state: ViewState): TermsMode | null => {
  const items = state.modes.refinement.items;
  if (items._tag !== "Listed" || !("terms" in items)) return null;
  return state.termsChoice ?? items.terms;
};
/** The tab the user shows (issue #120). */
export const selectMode = (state: ViewState, mode: RunMode): ViewState => ({ ...state, selected: mode, chosen: true });
/**
 * The tab a page shows before the user has chosen one [visibility of system status]: the tab whose run waits for an
 * answer, else the tab of a run in progress, else the tab shown; once the user has chosen, his choice stands.
 */
/** Issue #153: a question whose analysis is being prepared does not wait for the developer; it waits again when asked beside the analysis. */
const waits = (r: RunView): boolean => r.pending !== null && r.pending.decision === "none" && r.ended === null;
const unchosenTab = (state: ViewState): RunMode => {
  if (state.chosen) return state.selected;
  const held = (m: RunMode) => (m === "implementation" ? state.modes[m].runs.slice(-1) : state.modes[m].runs);
  const waiting = RUN_MODES.find((m) => held(m).some(waits));
  const running = RUN_MODES.find((m) => held(m).some((r) => r.ended === null));
  return waiting ?? running ?? state.selected;
};
/**
 * The Refinement tab's focus after a replay (issue #191): before the user has chosen, the run that waits, else one in
 * progress, else the newest held, else the list ("until the developer chooses a tab, the page shows a waiting run");
 * once he has, his focus while it names a run still held, else the list.
 */
const replayedFocus = (state: ViewState, mode: ModeView): Focus => {
  const named = (id: number | undefined): Focus => (id === undefined ? LIST : { _tag: "Run", run: id });
  const focus = mode.focus;
  if (state.chosen) return focus._tag === "Run" && mode.runs.some((r) => r.id === focus.run) ? focus : LIST;
  return named((mode.runs.find(waits) ?? mode.runs.find((r) => r.ended === null) ?? mode.runs.at(-1))?.id);
};
/** A tab shows one of its runs, the user's choice [user control and freedom]. */
export const focusRun = (state: ViewState, mode: RunMode, run: number): ViewState => ({ ...withMode(state, mode, (m) => ({ ...m, focus: { _tag: "Run", run } })), chosen: true });
/** A tab shows its items, the user's choice. */
export const focusList = (state: ViewState, mode: RunMode): ViewState => ({ ...withMode(state, mode, (m) => ({ ...m, focus: LIST })), chosen: true });
/** A mode's newest held run (issue #144): the implementation run its draft, notifications and waiting mark follow, whatever the focus. */
const newestRun = (m: ModeView): RunView | null => m.runs.at(-1) ?? null;
/** The Implementation tab's focus on a run (issue #144): always its newest held run, the list where it holds none. */
const newestFocus = (m: ModeView): Focus => {
  const run = newestRun(m);
  return run === null ? LIST : { _tag: "Run", run: run.id };
};
/**
 * The Implementation tab's focus after a replay (issue #144): before the user has chosen, its newest held run; once he
 * has, a focus on a run moves to the newest held run, and the list stays the list unless the mode held no run before.
 */
const replayedImplementationFocus = (state: ViewState, before: ModeView, after: ModeView): Focus =>
  !state.chosen || before.focus._tag === "Run" || before.runs.length === 0 ? newestFocus(after) : LIST;
/** An ended refinement run closed in this page: its tab leaves the second row and the items are shown; any other run, unchanged. */
export const closeRun = (state: ViewState, run: number): ViewState => {
  const held = state.modes.refinement.runs.find((r) => r.id === run);
  if (held === undefined || held.ended === null) return state;
  return { ...withMode(state, "refinement", (m) => ({ ...m, runs: m.runs.filter((r) => r.id !== run), focus: LIST })), closed: [...state.closed, run] };
};
/** This page asked to start the item: its run is shown when its Started arrives. */
export const startRequested = (state: ViewState, mode: RunMode, item: string): ViewState => withMode(state, mode, (m) => ({ ...m, starting: item }));
/** The items of the refinement runs in progress, which the list shows as being refined (issue #191). */
export const refinementInProgress = (state: ViewState): readonly string[] => state.modes.refinement.runs.flatMap((r) => (r.ended === null && r.item !== null ? [r.item.id] : []));
/** A tab's items asked for: loading until the server's items frame. */
export const itemsRequested = (state: ViewState, mode: RunMode): ViewState => {
  // W2-R1-1: a new request leaves the waits of the listings still outstanding.
  const requested = withMode(state, mode, (m) => ({ ...m, items: { _tag: "Loading" } }));
  return mode === "refinement" ? refreshSent(requested) : requested;
};
/** Work review 2 of issue #219 (W2-R1-1): the wait a tab's countdown shows, the newest of its listings' waits, or none. */
export const shownItemsWait = (mode: ModeView): ItemsWait | null => mode.itemsWaits.at(-1) ?? null;
/** The run a mode's tab shows, its newest, and the server's incarnation: what the draft and the notifications key by. */
export type Shown = Readonly<{ incarnation: string | null; run: RunView | null }>;
export const shownRun = (state: ViewState, mode: RunMode = state.selected): Shown => {
  const m = state.modes[mode];
  const focus = m.focus;
  return { incarnation: state.incarnation, run: focus._tag === "Run" ? (m.runs.find((r) => r.id === focus.run) ?? null) : null };
};
/**
 * A run App presents, with the key its draft and its notification state are kept by (issue #191): the implementation
 * tab's shown run under one key, and each refinement run the page holds under its own, in start order.
 */
export type Presented = Readonly<{ key: string; mode: RunMode; shown: Shown }>;
export const presented = (state: ViewState): readonly Presented[] => [
  { key: "implementation", mode: "implementation", shown: { incarnation: state.incarnation, run: newestRun(state.modes.implementation) } },
  ...state.modes.refinement.runs.map((run): Presented => ({ key: `refinement-${run.id}`, mode: "refinement", shown: { incarnation: state.incarnation, run } })),
];
/** The runs a mode's tab answers for: the implementation tab's newest held run (issue #144), every refinement run. */
const tabRuns = (state: ViewState, mode: RunMode): readonly RunView[] => {
  switch (mode) {
    case "implementation":
      return state.modes.implementation.runs.slice(-1);
    case "refinement":
      return state.modes.refinement.runs;
  }
};
/** Whether a mode's tab carries the waiting mark: the implementation tab's newest run waits, or any refinement run does. */
export const modeWaiting = (state: ViewState, mode: RunMode): boolean => tabRuns(state, mode).some(waits);
/**
 * A tab's second row: the items first, then one tab per run in start order (the Implementation tab its newest held run
 * alone, issue #144), a waiting run's name marked. Issue #209: an ended run whose id is in `unseen` (its end not seen
 * since it ended, `unseenEnds` of web/src/notify.ts) carries its end's mark, ✓ or ✕; a waiting run has not ended, so a
 * tab never carries both.
 */
/**
 * Issue #44: a tab of the second row: `name` its whole text with any mark; `plain` the run's name before any mark (the
 * list's name for the list's tab); `ending` the run's ending exactly where its end's mark is shown, null otherwise, so
 * the row can hide the glyph from assistive technology and say the ending in words.
 */
export type RunTab = Readonly<{ value: string; name: string; plain: string; ending: Ending | null }>;
export const runTabs = (state: ViewState, mode: RunMode, unseen: ReadonlySet<number>): readonly RunTab[] => [
  { value: "list", name: LIST_TAB, plain: LIST_TAB, ending: null },
  ...tabRuns(state, mode).map((r): RunTab => {
    const name = runTabName(r.item ?? { id: `${r.id}`, title: "" });
    if (waits(r)) return { value: `run-${r.id}`, name: waitingTabName(name), plain: name, ending: null };
    if (r.ended !== null && unseen.has(r.id)) return { value: `run-${r.id}`, name: endedTabName(name, r.ended.ending), plain: name, ending: r.ended.ending };
    return { value: `run-${r.id}`, name, plain: name, ending: null };
  }),
];
/** Which listed items can be started (issue #191): none, or every item except those named. */
export type StartableItems = Readonly<{ _tag: "None" }> | Readonly<{ _tag: "Except"; items: readonly string[] }>;
export const startableOf = (state: ViewState, mode: RunMode): StartableItems =>
  mode === "implementation" ? (state.modes.implementation.current.length > 0 ? { _tag: "None" } : { _tag: "Except", items: [] }) : { _tag: "Except", items: refinementInProgress(state) };
/** The mode of a run's view, from its Started; null before it. */
const modeOfRun = (run: RunView): RunMode | null => run.mode;

const sameSubject = (a: SubjectId, b: SubjectId): boolean => JSON.stringify(a) === JSON.stringify(b);
const isDecision = (subject: SubjectId): boolean => typeof subject === "object" && "decision" in subject;
const samePhase = (a: Phase, b: Phase): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Issue #18: the run's ending and how long the run took, from its Started to its Ended; null where no Started was folded. */
export type EndedRun = Readonly<{ ending: Ending; runTimeMs: number | null }>;

export const emptyRun = (id: number): RunView => ({
  id,
  mode: null,
  item: null,
  project: "",
  location: "",
  task: "",
  nextSeq: 0,
  right: [],
  pending: null,
  expired: null,
  answered: [],
  cancelled: [],
  besideOpen: new Map(),
  busy: false,
  calls: [],
  retry: null,
  limitWaits: [],
  afterWaitEnd: false,
  timeline: [],
  startedAt: null,
  ended: null,
  absorb: [],
  questionOptions: [],
  presented: null,
  presentedBy: new Map(),
  phase: null,
  lastShown: null,
  analysis: null,
  dismissed: null,
  explaining: null,
  plan: null,
  foreseen: [],
  ui: emptyUiState,
  dashboard: emptyDashboard,
  deciding: [],
  followed: [],
  termsRequested: [],
});

/**
 * Decision Q3 of issue #1: consecutive messages of one author in one panel are grouped under one time. Issue #15: the
 * grouping ends when more than this lies since the last time the panel displayed, not since the message before.
 */
const GROUP_GAP_MS = 2 * 60 * 1000;

/** More than the grouping interval from `from` to `to`; a time that cannot be read counts as more (it is shown). */
const beyondGap = (from: string, to: string): boolean => {
  const gap = Date.parse(to) - Date.parse(from);
  return Number.isNaN(gap) || gap > GROUP_GAP_MS;
};
/** A message of `band` after `previous` opens the band in its panel: the band's label is displayed above it. */
const opensBand = (previous: Message | undefined, band: Band | null): band is Band => band !== null && previous?.band?.key !== band.key;

/**
 * Whether a message shows its time (issues #1 and #15). The first message of a band shows it only if more than two
 * minutes lie since the band's label, which displays the time the phase began, whoever wrote it (G-R1-1). Any other
 * message shows it when it is the first of its panel (only before any phase), when its author differs from the message
 * before it, or when more than two minutes lie since `lastShown`, the last time the panel displayed. A time that cannot
 * be read is shown rather than silently grouped. The gap may be negative for events published concurrently.
 */
export const showsTime = (previous: Message | undefined, lastShown: string | null, { author, band, time }: Readonly<{ author: Author; band: Band | null; time: string }>): boolean => {
  if (opensBand(previous, band)) return beyondGap(band.began, time);
  if (previous === undefined || previous.author !== author || lastShown === null) return true;
  return beyondGap(lastShown, time);
};

/** A message before it is placed in its panel, which decides whether it shows its time. */
type Unplaced = Omit<Message, "showTime">;
const message = (run: RunView, time: string, author: Author, body: string, format: Message["format"], heading: string | null = null): Unplaced => ({ key: `${run.id}-${run.nextSeq}`, author, heading, body, format, time, band: run.phase });
/** The run with the message placed in the right panel, and the panel's last displayed time after it. */
const withRight = (run: RunView, m: Unplaced): RunView => {
  const previous = run.right[run.right.length - 1];
  const showTime = showsTime(previous, run.lastShown, m);
  const lastShown = showTime ? m.time : opensBand(previous, m.band) ? m.band.began : run.lastShown;
  return { ...run, right: [...run.right, { ...m, showTime }], lastShown };
};

/** The key of a phase: of its band, and of its entry in the rail. */
export const bandKey = (phase: Phase): string => (phase.kind === "questions" || phase.kind === "update" ? phase.kind : `${phase.kind}-${phase.n}`);
/** The band of a phase that began at `time`. */
const bandOf = (phase: Phase, time: string, count: number): Band => ({ key: bandKey(phase), kind: phase.kind, name: phaseName(phase, count), began: time });
/** How many phases of the kind the run holds, begun or foreseen: the timeline holds both (issue #6). */
const countIn = (run: RunView, phase: Phase): number => Math.max(1, countOfKind(run.timeline.map((e) => e.phase), phase.kind));
/**
 * The run with every phase's name derived from the one count (issue #6): the timeline's labels and the right panel's
 * bands. Run after an event that adds a phase, so that "Planning" becomes "Planning 1" everywhere when Planning 2 appears.
 */
const relabel = (run: RunView): RunView => {
  const nameOf = (phase: Phase) => phaseName(phase, countIn(run, phase));
  const byKey = new Map(run.timeline.map((e) => [bandKey(e.phase), nameOf(e.phase)]));
  const band = (b: Band | null): Band | null => (b === null || byKey.get(b.key) === undefined || byKey.get(b.key) === b.name ? b : { ...b, name: byKey.get(b.key) ?? b.name });
  const messages = (list: readonly Message[]) => (list.some((m) => band(m.band) !== m.band) ? list.map((m) => ({ ...m, band: band(m.band) })) : list);
  return { ...run, timeline: run.timeline.map((e) => ({ ...e, label: nameOf(e.phase) })), right: messages(run.right), phase: band(run.phase) };
};
const newEntry = (phase: Phase, state: TimelineState): TimelineEntry => ({
  phase,
  label: "",
  groups: [],
  // Issue #205: the search alone; You Decide is added only once the agreed list is known and not empty (QuestionsAgreed).
  steps: phase.kind === "questions" ? [newStep("formulate", null, state)] : [],
  state,
  plan: null,
  began: null,
  ended: null,
  currentStep: null,
  lastStarted: null,
  acted: [],
  record: null,
  result: null,
  counts: [],
  parts: null,
});
/** Whether an entry has begun or ended (issue #173): an entry ahead, or not reached at a halt, has not. */
export const begun = (e: TimelineEntry): boolean => e.state !== "ahead" && e.state !== "notReached";
/** A timeline split into its begun entries and those not begun, each in its order (issue #173). */
const splitBegun = (timeline: readonly TimelineEntry[]): Readonly<{ begun: readonly TimelineEntry[]; rest: readonly TimelineEntry[] }> => ({
  begun: timeline.filter(begun),
  rest: timeline.filter((e) => !begun(e)),
});
/**
 * The timeline with an entry that begins placed after the last begun entry (issue #173), so the begun entries stand in
 * the order they began whatever order the events arrive in; a foreseen entry moves from where it stood.
 */
const beganAt = (timeline: readonly TimelineEntry[], entry: TimelineEntry): readonly TimelineEntry[] => {
  const { begun: done, rest } = splitBegun(timeline);
  return [...done, entry, ...rest.filter((e) => !samePhase(e.phase, entry.phase))];
};
/**
 * The timeline after a forecast (issue #173, the developer's instruction of 15 Oct 2026 that the suite, the last thing
 * to run, belongs at the bottom of the rail): every begun entry where it is, in the order they began; then, in the
 * forecast's order, each of its phases that no begun entry holds, its entry kept where the timeline has one; then any
 * entry not begun whose phase the forecast does not name, in its order.
 */
export const foreseenTimeline = (timeline: readonly TimelineEntry[], phases: readonly Phase[]): readonly TimelineEntry[] => {
  const { begun: done, rest } = splitBegun(timeline);
  const ahead = phases.filter((p) => !done.some((e) => samePhase(e.phase, p))).map((p) => rest.find((e) => samePhase(e.phase, p)) ?? newEntry(p, "ahead"));
  return [...done, ...ahead, ...rest.filter((e) => !phases.some((p) => samePhase(e.phase, p)))];
};
/** Issue #162: a Full test suite's result as its PhaseEnded gives it; null for every other phase. */
const suiteResultOf = (phase: Phase, result: string): SuiteOutcome | null => (phase.kind === "suite" ? (SUITE_OUTCOMES.find((o) => o === result) ?? null) : null);
/** The index of the last element that satisfies `p`, or -1 (the page's library has no findLastIndex). */
const lastIndex = <T>(list: readonly T[], p: (t: T) => boolean): number => list.reduce((found, t, i) => (p(t) ? i : found), -1);
/** The running call with the given id, the latest if two share it, or undefined (W3-R2-1 of issue #184). */
export const callOf = (calls: readonly AgentCall[], callId: string): AgentCall | undefined => calls[lastIndex(calls, (c) => c.callId === callId)];
/** The entry that the run is in: the active one, else the last one begun. */
export const currentIndex = (timeline: readonly TimelineEntry[]): number => {
  const active = lastIndex(timeline, (e) => e.state === "active");
  return active >= 0 ? active : lastIndex(timeline, begun);
};
/** The step that an entry is in: the active one, else the last one begun. */
export const currentStepIndex = (steps: readonly TimelineStep[]): number => {
  const active = lastIndex(steps, (st) => st.state === "active");
  return active >= 0 ? active : lastIndex(steps, (st) => st.state !== "ahead" && st.state !== "notReached" && st.state !== "skipped");
};
/**
 * How a step of the plan shows in the rail (issue #6, G-R1-2; issue #53): current only when it is the entry's current step
 * (`currentPlanStep`); any other started step shows as unfinished.
 */
export const planStepState = (entry: Pick<TimelineEntry, "state" | "currentStep">, step: Readonly<{ id: string; status: StepStatus }>, executing: boolean): "done" | "current" | "unfinished" | "pending" =>
  step.status === "done" ? "done" : step.status === "started" ? (currentPlanStep(entry, executing) === step.id ? "current" : "unfinished") : step.status === "unfinished" ? "unfinished" : "pending";
/**
 * The plan an entry shows (issue #54). An ended Implementation shows its record: each step with the status it had at
 * the end, and the number, label, text and stage of the current plan while the step is in it (Q6), else as recorded
 * (a stage `record-<n>`). The Implementation that carries the current plan and has not ended shows it without the
 * steps done before it began. Any other entry shows nothing.
 */
export const shownPlan = (entry: TimelineEntry, current: RunView["plan"]): ShownPlan | null => {
  if (entry.phase.kind !== "execution") return null;
  const n = entry.phase.n;
  const stages: readonly ShownStage[] =
    entry.record !== null
      ? recordShown(entry.record, current?.plan ?? null)
      : current !== null && current.phase === n
        ? current.plan.stages.map((st) => ({ key: `current-${st.number}`, number: st.number, title: st.title, steps: st.steps.filter((x) => x.status !== "done" || entry.acted.includes(x.id)) }))
        : [];
  const shown = stages.filter((st) => st.steps.length > 0);
  return shown.length === 0 ? null : { stages: shown };
};
/** A record's steps placed as the current plan places them, the removed ones in their recorded stages after those. */
const recordShown = (record: RecordedPlan, current: RecordedPlan | null): readonly ShownStage[] => {
  const now = new Map((current?.stages ?? []).flatMap((st) => st.steps.map((x) => [x.id, { stage: st, step: x }] as const)));
  const placed = record.stages.flatMap((st) =>
    st.steps.map((x) => {
      const there = now.get(x.id);
      return there === undefined
        ? { key: `record-${st.number}`, number: st.number, title: st.title, step: x }
        : { key: `current-${there.stage.number}`, number: there.stage.number, title: there.stage.title, step: { ...there.step, status: x.status } };
    }),
  );
  const keys = placed.map((p) => p.key).filter((k, i, all) => all.indexOf(k) === i);
  const rank = (key: string) => (key.startsWith("current-") ? 0 : 1);
  // The page's library has no toSorted: each sort is over a fresh copy.
  const stages = keys.map((key) => {
    const members = placed.filter((p) => p.key === key);
    return { key, number: members[0].number, title: members[0].title, steps: [...members.map((p) => p.step)].sort((a, b) => a.number - b.number) };
  });
  return [...stages].sort((a, b) => a.number - b.number || rank(a.key) - rank(b.key));
};
/** The run with every entry's shown plan derived again (issue #54, P1-R2-1): after every event that changes the plan, an entry's state or its record. */
const reshow = (run: RunView): RunView => ({ ...run, timeline: run.timeline.map((e) => ({ ...e, plan: shownPlan(e, run.plan) })) });
const statusesOf = (plan: RecordedPlan | null): ReadonlyMap<string, StepStatus> => new Map((plan?.stages ?? []).flatMap((st) => st.steps.map((x) => [x.id, x.status] as const)));
/** The steps an active Implementation has acted on after a PlanChanged (issue #54, Q3): those whose status changed, and the step reported. */
const actedAfter = (acted: readonly string[], before: RecordedPlan | null, after: RecordedPlan, step: StepReport | null): readonly string[] => {
  const previous = statusesOf(before);
  const changed = after.stages.flatMap((st) => st.steps.filter((x) => previous.get(x.id) !== x.status).map((x) => x.id));
  const all = [...acted, ...changed, ...(step === null ? [] : [step.id])];
  return all.filter((id, i) => all.indexOf(id) === i);
};
/** An Implementation entry at its end, with the steps it acted on as they stand in the current plan (issue #54, Q3). */
const recorded = (e: TimelineEntry, current: RunView["plan"]): TimelineEntry => {
  if (e.phase.kind !== "execution") return e;
  const stages = (current?.plan.stages ?? []).map((st) => ({ ...st, steps: st.steps.filter((x) => e.acted.includes(x.id)) })).filter((st) => st.steps.length > 0);
  return { ...e, record: { stages } };
};
/** The step of the plan that is current in the entry (issue #53, G-R1-1): where the rail puts the running indicator; null when none. */
export const currentPlanStep = (entry: Pick<TimelineEntry, "state" | "currentStep">, executing: boolean): string | null => (entry.state === "active" && executing ? entry.currentStep : null);
/**
 * The current step after a PlanChanged of the entry's plan (issue #53, G-R1-1): a 'started' report makes its step current,
 * a 'done' report of the current step clears it, and a plan in which the current step is no longer started clears it.
 */
const currentAfter = (current: string | null, step: StepReport | null, plan: RecordedPlan): string | null => {
  if (step !== null && step.status === "started") return step.id;
  if (current === null) return null;
  const status = plan.stages.flatMap((st) => st.steps).find((st) => st.id === current)?.status;
  return status === "started" ? current : null;
};
/** The start of the innermost running call, which the elapsed time is measured from (issue #42, P1-R2-1); null when none runs. */
export const callStartedAt = (run: RunView): string | null => run.calls.at(-1)?.startedAt ?? null;
/** Whether an execution call runs, possibly with nested calls above it (P1-R2-1). */
export const executing = (run: RunView): boolean => run.calls.some((c) => c.purpose === "execution");

/** The messages of a panel grouped into their bands, in order; linear in the number of messages. */
export const bandsOf = (messages: readonly Message[]): readonly BandGroup[] => {
  const starts = messages.flatMap((m, i) => (i === 0 || messages[i - 1].band?.key !== m.band?.key ? [i] : []));
  return starts.map((start, j) => ({ band: messages[start].band, messages: messages.slice(start, starts[j + 1] ?? messages.length) }));
};

/** The half of a round as conversation.md has it, without its "### Codex" / "### Claude Code" heading, which the message's author shows. */
const withoutAuthorHeading = (markdown: string): string => markdown.replace(/^### [^\n]*\n+/, "").trim();

const freshCycle = (round: number): Cycle => ({ round, raised: null, counted: null, reviewIds: [] });
/** The groups with the round in the subject's open group, or in a new group when none is open. */
const withRound = (groups: readonly RoundGroup[], subject: SubjectId, round: number): readonly RoundGroup[] => {
  const open = groups.findIndex((g) => sameSubject(g.subject, subject) && !g.done);
  return open < 0
    ? [...groups, { subject, heading: subjectHeading(subject), rounds: [freshCycle(round)], corrections: 0, result: null, done: false, batches: [] }]
    : groups.map((g, i) => (i === open ? { ...g, rounds: [...g.rounds, freshCycle(round)] } : g));
};
/**
 * The timeline after a round began: the round in its subject's open group of the current entry, or of its last step
 * when the entry has steps (Gather Requirements, issue #21), so a follow-up clarification takes the later cycles.
 */
const roundBegan = (timeline: readonly TimelineEntry[], subject: SubjectId, round: number): readonly TimelineEntry[] => {
  // P1-R1-1: by state, not by position; with the phases ahead in the timeline, the last entry is not the current one.
  const index = currentIndex(timeline);
  const entry = timeline[index];
  if (entry === undefined) return timeline;
  const s = currentStepIndex(entry.steps);
  const next: TimelineEntry = s < 0 ? { ...entry, groups: withRound(entry.groups, subject, round) } : { ...entry, steps: entry.steps.map((st, i) => (i === s ? { ...st, groups: withRound(st.groups, subject, round) } : st)) };
  return timeline.map((e, i) => (i === index ? next : e));
};
/**
 * W2-R2-1 of the run of 20 Dec 2026 of issue #267: what happens to a loop's batches of corrections made in place: a
 * batch scheduled, its outcome, a review of cycle `round` (which reviews the batch of the cycle before it), and the loop's
 * or the run's end before what was due.
 */
type BatchEvent =
  | Readonly<{ kind: "scheduled"; batch: BatchCase; outcomeFollows: boolean }>
  | Readonly<{ kind: "made"; outcome: BatchOutcome }>
  | Readonly<{ kind: "reviewed"; round: number }>
  | Readonly<{ kind: "closed" }>;
/**
 * W2-R2-1: a scheduled batch with its outcome: pending review where a correction it made, or (issue #300) one it reported
 * not made, is among those the next cycle's batch request is to review.
 */
const madeBatch = (b: Extract<BatchShown, { _tag: "Scheduled" }>, outcome: BatchOutcome): BatchShown => ({
  _tag: "Made",
  batch: b.batch,
  outcome,
  review: ![...outcome.made, ...outcome.notMade].some((id) => b.batch.reviewed.includes(id)) ? "none" : b.ended ? "notReviewed" : "pending",
});
/** W2-R2-1: a loop's batches after one event, the one place their state changes; a batch claims only what the events established. */
const batchesAfter = (batches: readonly BatchShown[], e: BatchEvent): readonly BatchShown[] => {
  switch (e.kind) {
    case "scheduled":
      return [...batches, e.outcomeFollows ? { _tag: "Scheduled", batch: e.batch, ended: false } : { _tag: "Legacy", batch: e.batch }];
    case "made":
      return batches.map((b) => (b._tag === "Scheduled" && b.batch.round === e.outcome.round ? madeBatch(b, e.outcome) : b));
    case "reviewed":
      return batches.map((b) => (b._tag === "Made" && b.review === "pending" && b.batch.round + 1 === e.round ? { ...b, review: "reviewed" } : b));
    case "closed":
      return batches.map((b) => (b._tag === "Scheduled" ? { ...b, ended: true } : b._tag === "Made" && b.review === "pending" ? { ...b, review: "notReviewed" } : b));
  }
};
const withBatchEvent = (g: RoundGroup, e: BatchEvent): RoundGroup => ({ ...g, batches: batchesAfter(g.batches, e) });
/** W2-R2-1: every group of the timeline, done or not, a step's included; the run's end settles them all. */
const everyGroup = (timeline: readonly TimelineEntry[], f: (g: RoundGroup) => RoundGroup): readonly TimelineEntry[] =>
  timeline.map((e) => ({ ...e, groups: e.groups.map(f), steps: e.steps.map((st) => ({ ...st, groups: st.groups.map(f) })) }));
/** The timeline with every open group of the subject, in the entries and in their steps, changed by `f`. */
const openGroups = (timeline: readonly TimelineEntry[], subject: SubjectId, f: (g: RoundGroup) => RoundGroup): readonly TimelineEntry[] => {
  const each = (groups: readonly RoundGroup[]) => groups.map((g) => (sameSubject(g.subject, subject) && !g.done ? f(g) : g));
  return timeline.map((e) => ({ ...e, groups: each(e.groups), steps: e.steps.map((st) => ({ ...st, groups: each(st.groups) })) }));
};
const NO_COUNT: StepCount = { answered: 0, total: 0 };
const newStep = (kind: TimelineStep["kind"], count: TimelineStep["count"], state: StepState = "active"): TimelineStep => ({ kind, label: stepLabel(kind), state, count, base: NO_COUNT, groups: [] });
/** The steps with the terms step active (S17): the active step before it done, the terms step placed before the clarification. */
const termsStep = (steps: readonly TimelineStep[]): readonly TimelineStep[] => {
  if (steps.some((st) => st.kind === "terms")) return steps;
  const ended = steps.map((st) => (st.state === "active" ? { ...st, state: "done" as const } : st));
  const at = ended.findIndex((st) => st.kind === "clarification");
  const step = newStep("terms", null);
  return at < 0 ? [...ended, step] : [...ended.slice(0, at), step, ...ended.slice(at)];
};
/**
 * The steps once the agreed list of `count` questions is known (issue #205): the search ends, labeled as finding no
 * question where the list is empty, and where it is not, You Decide is added ahead.
 */
const agreedSteps =
  (count: number) =>
  (steps: readonly TimelineStep[]): readonly TimelineStep[] => {
    const searched = steps.map((st) => (st.kind === "formulate" && st.state === "active" ? { ...st, state: "done" as const, label: count === 0 ? NO_UNANSWERED_QUESTIONS : st.label } : st));
    return count > 0 && !searched.some((st) => st.kind === "clarification") ? [...searched, newStep("clarification", null, "ahead")] : searched;
  };
const plus = (a: StepCount, b: StepCount): StepCount => ({ answered: a.answered + b.answered, total: a.total + b.total });
/**
 * An entry when the run ends with `code`: the active one done or stopped; after a halt, what is ahead not reached (issue #6);
 * after success, the active one's steps never begun skipped (`endSteps`).
 */
/** Issue #44: by the run's ending, so an end not established claims nothing and leaves what it did not begin not reached. */
const endEntry = (e0: TimelineEntry, ending: Ending, time: string): TimelineEntry => {
  const e = endedParts(e0, time);
  const atItsEnd = endsAtItsEnd(ending);
  const end = atItsEnd ? "done" : "stopped";
  const unreached = (st: TimelineStep): TimelineStep => (!atItsEnd && st.state === "ahead" ? { ...st, state: "notReached" } : st);
  if (e.state === "active") return endSteps({ ...e, state: end, steps: e.steps.map(unreached), ended: time, currentStep: null }, end);
  return !atItsEnd && e.state === "ahead" ? { ...e, state: "notReached", steps: e.steps.map(unreached) } : e;
};
/**
 * Issue #261: a suite's parts once its phase or its run ended, where the server's close did not arrive: a forecast
 * dropped, every part left running or not started closed, so no running indicator or advancing time remains.
 */
const endedParts = (e: TimelineEntry, time: string): TimelineEntry => {
  if (e.parts === null) return e;
  if (e.parts.forecast) return { ...e, parts: null };
  const [first, ...rest] = closedParts(e.parts.parts, time).parts;
  return first === undefined ? { ...e, parts: null } : { ...e, parts: { forecast: false, parts: [first, ...rest] } };
};
/** The entry with its active steps ended in `state`, and the steps it never began skipped: its phase is over. */
const endSteps = (e: TimelineEntry, state: "done" | "stopped"): TimelineEntry => ({ ...e, steps: e.steps.map((st) => (st.state === "active" ? { ...st, state } : st.state === "ahead" ? { ...st, state: "skipped" } : st)) });
/** The timeline with the last entry's steps changed by `f`, when it is the question phase. */
const inQuestionPhase = (timeline: readonly TimelineEntry[], f: (steps: readonly TimelineStep[]) => readonly TimelineStep[]): readonly TimelineEntry[] =>
  // P1-R1-1: Gather Requirements wherever it stands, while it runs.
  timeline.map((e) => (e.phase.kind === "questions" && e.state === "active" ? { ...e, steps: f(e.steps) } : e));
/** The group with the cycle of `round` changed by `f`. */
const inCycle = (g: RoundGroup, round: number, f: (c: Cycle) => Cycle): RoundGroup => ({ ...g, rounds: g.rounds.map((c) => (c.round === round ? f(c) : c)) });

/** The active clarification step's count, added to what the step held before it (issue #51); issues #21 and #184. */
const counted = (timeline: readonly TimelineEntry[], count: Readonly<{ answered: number; total: number }>): readonly TimelineEntry[] =>
  inQuestionPhase(timeline, (steps) => steps.map((st) => (st.state === "active" && st.kind === "clarification" ? { ...st, count: plus(st.base, count) } : st)));

/** A notified event of the run. */
const notifiedEvent = (run: RunView, event: UiEvent, time: string): RunView => {
  switch (event._tag) {
    case "PhaseBegan": {
      // Issue #6: the foreseen entry becomes active, with its first step. Issue #173: the entry that begins, foreseen or
      // not, stands after the last begun entry; an entry that has begun already is begun again in place.
      const existing = run.timeline.find((e) => samePhase(e.phase, event.phase));
      const begin = (e: TimelineEntry): TimelineEntry => ({ ...e, state: "active", began: time, steps: e.steps.map((st, i) => (i === 0 ? { ...st, state: "active" } : st)) });
      const timeline =
        existing !== undefined && begun(existing)
          ? run.timeline.map((e) => (samePhase(e.phase, event.phase) ? begin(e) : e))
          : beganAt(run.timeline, existing === undefined ? { ...newEntry(event.phase, "active"), began: time } : begin(existing));
      const next = { ...run, timeline };
      return reshow(relabel({ ...next, phase: bandOf(event.phase, time, countIn(next, event.phase)) }));
    }
    case "PhaseEnded":
      return reshow({ ...withoutHelp(withActivity(run, "")), expired: run.expired, busy: false, calls: [], retry: null, timeline: run.timeline.map((e) => (e.state === "active" && samePhase(e.phase, event.phase) ? recorded(endSteps({ ...endedParts(e, time), state: "done", ended: time, currentStep: null, result: suiteResultOf(event.phase, event.result) }, "done"), run.plan) : e)) });
    case "SuiteParts": {
      if (event.phase.kind !== "suite") return run;
      const [first, ...rest] = event.parts;
      const parts: SuitePartsShown | null = first === undefined ? null : { forecast: event.forecast, parts: [first, ...rest] };
      return { ...run, timeline: run.timeline.map((e) => (samePhase(e.phase, event.phase) ? { ...e, parts } : e)) };
    }
    case "SuiteCounted":
      return event.phase.kind === "suite" ? { ...run, timeline: run.timeline.map((e) => (samePhase(e.phase, event.phase) ? { ...e, counts: event.commands } : e)) } : run;
    case "RoundBegan":
      // A decision loop is a loop inside a phase that the progress panel does not show (D12 of the decision-support plan).
      // S17: the terms review's first round opens its own step of Gather Requirements, before the clarification.
      if (isDecision(event.subject)) return run;
      // Issue #185: a review that went on after its limit's expiry has moved on.
      // Issue #22: the round of a review after the clarification ends it, and its help with it.
      return { ...withoutHelp(run), timeline: roundBegan(event.subject === "terms" ? inQuestionPhase(run.timeline, termsStep) : run.timeline, event.subject, event.round) };
    case "QuestionExplained": {
      // Issue #142 (S15, W2-R1-1): "/terms" answered the prompt the analysis belongs to, and the same question is asked
      // again with its explanations: the analysis it set aside goes to the next prompt, beside the explained question.
      // Issue #217: the question's terms are no longer awaited.
      const explained = { ...run, termsRequested: run.termsRequested.filter((n) => n !== event.question.number) };
      return run.explaining !== null && run.explaining.event.presented.number === event.question.number
        ? { ...explained, analysis: { ...run.explaining, event: { ...run.explaining.event, presented: event.question }, prompt: null }, explaining: null }
        : explained;
    }
    case "QuestionsAgreed":
      return { ...run, timeline: inQuestionPhase(run.timeline, agreedSteps(event.count)) };
    case "TermsBegan":
      // Issue #142: terms written before the first question open their step, whether or not a review follows.
      return { ...run, timeline: inQuestionPhase(run.timeline, termsStep) };
    case "CorrectionsBatched": {
      // Issue #273 (Q3): the batch stays on its loop's group for the run, so the rail shows why another cycle follows.
      // W2-R2-1: scheduled, its outcome following (or, recorded before outcomes, scheduled only).
      const batch: BatchCase = { round: event.round, reviewed: event.reviewed, withoutReview: event.withoutReview };
      return { ...run, timeline: openGroups(run.timeline, event.subject, (g) => withBatchEvent(g, { kind: "scheduled", batch, outcomeFollows: event.outcomeFollows })) };
    }
    case "CorrectionsMade":
      return { ...run, timeline: openGroups(run.timeline, event.subject, (g) => withBatchEvent(g, { kind: "made", outcome: { round: event.round, made: event.made, notMade: event.notMade } })) };
    case "LoopFinished":
      return { ...run, timeline: openGroups(run.timeline, event.subject, (g) => ({ ...withBatchEvent(g, { kind: "closed" }), result: event.result, done: true })) };
    case "ReviewReceived": {
      const counts = (c: Cycle): Cycle => ({ ...c, raised: event.review.issues.length, counted: event.counted, reviewIds: event.review.issues.map((i) => i.id) });
      const timeline = openGroups(run.timeline, event.subject, (g) => withBatchEvent(inCycle(g, event.round, counts), { kind: "reviewed", round: event.round }));
      const body = event.review.issues.length === 0 ? noIssueLine(event.subject) : withoutAuthorHeading(renderReview(event.review));
      return withRight({ ...run, timeline }, message(run, time, "reviewer", body, "markdown", cycleHeading(subjectHeading(event.subject), event.round)));
    }
    case "ResponseReceived": {
      const response = event.response;
      const corrected = (g: RoundGroup): RoundGroup => {
        const cycle = g.rounds.find((c) => c.round === event.round);
        if (cycle === undefined) return g;
        const rounds = g.rounds.map((c) => (c.round === event.round ? { ...c, corrections: correctionCount(cycle.reviewIds, response) } : c));
        return { ...g, rounds, corrections: rounds.reduce((sum, c) => sum + (c.corrections ?? 0), 0) };
      };
      return withRight({ ...run, timeline: openGroups(run.timeline, event.subject, corrected) }, message(run, time, "implementer", withoutAuthorHeading(renderResponse(event.response)), "markdown", cycleHeading(subjectHeading(event.subject), event.round)));
    }
    case "PlanWritten": {
      // Issue #46 (S19): the plan writer's questions are presented one by one after this message, never listed in it.
      // Issue #22: the plan has its place in the rail. Issue #27 (requirements Q1, G-R1-1): Claude Code's latest message
      // says the plan was written or revised in this stage and points to the dashboard's heading of the plan, named by
      // the same documentLabel; the event carries no part of the planning call's reply.
      const stage = phaseName({ kind: "planning", n: event.phase }, countIn(run, { kind: "planning", n: event.phase }));
      return withClaude(run, { heading: planWrittenHeading(stage), body: planWrittenBody(event.revised, stage, documentLabel({ plan: event.phase })), running: [] });
    }
    case "ClarificationTurn": {
      const turn = event.summary === null ? { kind: "continuing" as const, message: event.message } : { kind: "summary_proposed" as const, message: event.message, summary: event.summary };
      const body = event.summary === null ? event.message : `${event.message}\n\n**${SUMMARY_PROPOSED_HEADING}**\n\n${event.summary}`;
      // Issue #5: the clarification's turns are Claude's words, so they are Claude's messages.
      // Issue #21: the turn's count is the active clarification step's.
      const timeline = counted(run.timeline, { answered: event.answered, total: event.total });
      return { ...withClaude({ ...run, timeline }, { heading: event.heading, body, running: [] }), absorb: clarificationSays(turn) };
    }
    case "ClarificationCounted":
      // Issue #184: Interloq counts each answer as it is given; the count alone changes, and no message is added.
      return { ...run, timeline: counted(run.timeline, { answered: event.answered, total: event.total }) };
    case "ClarificationOpened": {
      // Issue #21: the step before ends, and the clarification opens as a step with its total.
      const fresh = { answered: 0, total: event.total };
      const step = newStep("clarification", fresh);
      // Issue #6: a foreseen Clarification becomes active. Issue #51: a follow-up reopens the Clarification begun before,
      // which keeps its cycles and adds the follow-up's counts to its own.
      const opened = (steps: readonly TimelineStep[]): readonly TimelineStep[] => {
        const begun = steps.findIndex((st) => st.kind === "clarification" && st.state !== "ahead");
        const ended = steps.map((st, i) => (st.state === "active" && i !== begun ? { ...st, state: "done" as const } : st));
        if (event.stage === "followUp" && begun >= 0) {
          return ended.map((st, i) => (i === begun ? { ...st, state: "active" as const, base: st.count ?? NO_COUNT, count: plus(st.count ?? NO_COUNT, fresh) } : st));
        }
        const ahead = ended.findIndex((st) => st.state === "ahead" && st.kind === "clarification");
        return ahead < 0 ? [...ended, step] : ended.map((st, i) => (i === ahead ? step : st));
      };
      const timeline = inQuestionPhase(run.timeline, opened);
      // The page's own help (finding 8).
      return { ...run, timeline, dashboard: { ...run.dashboard, clarificationHelp: clarificationHelp(event.heading) } };
    }
    case "AgentCallStarted": {
      const label = `${roleName(event.agent)} — ${purposeLabel(event.purpose)}`;
      // Issue #63: the retried call's start ends the wait before it; the retry's text stays with the call. W4-R2-1 of
      // issue #184: only the waited call's start, named by its agent and purpose; another call leaves the wait in place.
      const retried = run.retry !== null && waitedBy(run.retry, event);
      return {
        ...withActivity(run, run.retry !== null && retried ? `${label} — ${run.retry.text}` : label),
        retry: run.retry !== null && retried ? { ...run.retry, wait: null } : run.retry,
        calls: [...run.calls, { agent: event.agent, purpose: event.purpose, label, startedAt: time, callId: event.callId }],
        busy: true,
      };
    }
    // W3-R2-1 of issue #184: calls overlap, so an event is labeled by the running call whose id it carries.
    case "ToolUsed":
      return withActivity(run, `${callOf(run.calls, event.callId)?.label ?? roleName(event.agent)} — ${event.tool}: ${event.target}`.replace(/: $/, ""));
    // Issue #26: the SDK's own reconnection during a call, and the program's retry while it lasts; neither is progress.
    case "AgentReconnecting":
      return withActivity(run, `${callOf(run.calls, event.callId)?.label ?? roleName(event.agent)} — ${reconnectingActivity(event.attempt, event.of, event.detail)}`);
    case "TransportRetrying": {
      const text = retryActivity(event.attempt, event.of, event.fault);
      const retry = { agent: event.agent, purpose: event.purpose, text, wait: { fromMs: event.fromMs, untilMs: event.untilMs, waitId: event.wait } };
      return { ...withActivity(run, retryLine(event.agent, text)), retry };
    }
    // Issue #201: a try for an unreachable network, with the countdown to the next try and no bound.
    case "NetworkRetrying": {
      const text = networkRetryActivity(event.code, event.attempt);
      const retry = { agent: event.agent, purpose: event.purpose, text, wait: { fromMs: event.fromMs, untilMs: event.untilMs, waitId: event.wait } };
      return { ...withActivity(run, retryLine(event.agent, text)), retry };
    }
    case "TransportRecovered":
      return { ...withActivity(run, run.calls.at(-1)?.label ?? ""), retry: null };
    // Issue #171: a tracker request's repeat, counted down like an agent's retry and named by its tracker.
    case "TrackerRetrying": {
      const text = retryActivity(event.attempt, event.of, event.fault);
      return { ...withActivity(run, `${event.tracker} — ${text}`), retry: { agent: "tracker", purpose: null, text, wait: { fromMs: event.fromMs, untilMs: event.untilMs, waitId: event.wait } } };
    }
    // Issue #219: a tracker's rate-limit wait, counted down and endable as a repeat is, outside its count.
    case "TrackerRateLimitWaiting": {
      const text = trackerRateLimitActivity(event.stated);
      return { ...withActivity(run, `${event.tracker} — ${text}`), retry: { agent: "tracker", purpose: null, text, wait: { fromMs: event.fromMs, untilMs: event.untilMs, waitId: event.wait } } };
    }
    case "TrackerRecovered":
      return { ...withActivity(run, run.calls.at(-1)?.label ?? ""), retry: null };
    // Issue #68: a wait for a usage limit, whose end is known; the activity line shows it until it lifts.
    case "UsageLimitWaiting":
    {
      const limitWait: LimitWait = { agent: event.agent, purpose: event.purpose, limitType: event.limitType, basis: event.basis, fromMs: event.fromMs, untilMs: event.untilMs, waitId: event.wait, refusalUrl: event.refusalUrl, refusals: event.refusals, firstRefusalMs: event.firstRefusalMs ?? event.fromMs, latestRefusalMs: event.latestRefusalMs ?? event.fromMs };
      // Its activity line is the status by withShownWaitStatus wherever it is the wait shown and no call runs.
      return { ...run, limitWaits: [...run.limitWaits, limitWait] };
    }
    // Issue #264 (W2-R3-1): the lift says the limit lifted; the wait itself leaves at its own end event.
    case "UsageLimitLifted":
      return withActivity(run, run.calls.at(-1)?.label ?? "");
    // Issue #215: the developer ended a wait; its countdown goes in every tab, while the activity text stays until the
    // waited call's start or end clears it, as when the wait runs out. An id no wait shown carries changes nothing.
    case "WaitEndedEarly":
      return {
        ...run,
        limitWaits: run.limitWaits.filter((w) => w.waitId !== event.wait),
        retry: run.retry !== null && run.retry.wait?.waitId === event.wait ? { ...run.retry, wait: null } : run.retry,
      };
    case "UsageLimitWaitEnded": {
      // Issue #264 (W2-R3-1): exactly that wait leaves; another still running is shown, its activity line again
      // (withShownWaitStatus).
      return { ...run, limitWaits: run.limitWaits.filter((w) => w.waitId !== event.wait) };
    }
    case "AgentCallEnded": {
      // P1-R2-1: a nested call ends and the one it ran in is shown again. Issue #184: calls may overlap and end in any
      // order (the clarification's request beside a terms request or a decision), so the call removed is the one whose id
      // ended, and an end of no running call changes nothing.
      const at = run.calls.map((c) => c.callId).lastIndexOf(event.callId);
      if (at < 0) return run;
      const ended = run.calls[at];
      const calls = [...run.calls.slice(0, at), ...run.calls.slice(at + 1)];
      const outer = calls.at(-1);
      // W4-R2-1 of issue #184: the ended call's end clears a retry only where it is the retried call; with no call left
      // running, a wait still counting down is shown again from its own data.
      const retry = run.retry !== null && ended !== undefined && waitedBy(run.retry, ended) ? null : run.retry;
      const activity =
        outer !== undefined
          ? outer.label
          : retry !== null && retry.agent !== "tracker" && retry.wait !== null
              ? retryLine(retry.agent, retry.text)
              : `${ended?.label ?? roleName(event.agent)} — ${event.ok ? "done" : "failed"}`;
      // Issue #53 (P1-R1-1): the end of the execution call itself, a retried attempt's included, leaves no step current;
      // the end of a call nested in it does not.
      const timeline = ended?.purpose === "execution" ? run.timeline.map((e) => (e.currentStep === null ? e : { ...e, currentStep: null })) : run.timeline;
      return { ...withActivity(run, activity), calls, busy: calls.length > 0, retry, timeline };
    }
    case "ExecutionEnded":
      return run;
    case "QuestionPresented":
      // S5: every question in the one shape; its options with an exact answer are the next prompt's cards.
      // S26: the question stays out of the transcript until its prompt is answered.
      return {
        ...run,
        presented: { question: event.question, time },
        presentedBy: new Map(run.presentedBy).set(event.question.number, { question: event.question, time }),
        questionOptions: optionsOf(event.question),
      };
    case "AnalysisProgress": {
      // S21 (Q4): one plain status while the analysis is prepared, updated in place; the line said for it that
      // follows is absorbed.
      const text = analysisProgressLine(event.decision, event.question, event.check);
      const next = withInterloqLine(run, text);
      // Issue #86: a progress naming another decision begins it, so an earlier decision's draft goes.
      const draft = next.dashboard.draft !== null && next.dashboard.draft.decision !== event.decision ? null : next.dashboard.draft;
      return { ...next, dashboard: { ...next.dashboard, preparing: { decision: event.decision, question: event.question }, draft }, absorb: [text] };
    }
    case "DecisionAnalyzed": {
      // Issue #153: the question beside its preparation goes; the decision page takes its place.
      const number = event.presented.number;
      const pending = run.pending !== null && run.pending.decision !== "none" && run.pending.question?.number === number ? null : run.pending;
      return { ...run, pending, deciding: run.deciding.filter((d) => d.question !== number), analysis: { event, prompt: null }, dashboard: { ...run.dashboard, draft: null } };
    }
    case "DocumentShown": {
      // Issue #86: a decision's draft is the decision's, every other document the dashboard's heading of the document.
      const subject = event.subject;
      if (typeof subject === "object" && "decision" in subject) {
        if (event.document._tag !== "Analysis") return run;
        const preparing = run.dashboard.preparing;
        const question = preparing !== null && preparing.decision === subject.decision ? preparing.question : null;
        return { ...run, dashboard: { ...run.dashboard, draft: { decision: subject.decision, question, analysis: event.document.analysis } } };
      }
      return { ...run, dashboard: { ...run.dashboard, document: { subject, document: event.document } } };
    }
    case "AnswerRejected":
      // The question is asked again: the analysis its rejected answer dismissed goes to the next prompt.
      return run.dismissed === null ? run : { ...run, analysis: { ...run.dismissed, prompt: null }, dismissed: null };
    case "PhasesForeseen": {
      // Issue #6: every phase known is in the timeline; the labels follow the new counts. Issue #173: an entry not yet
      // begun takes its place in the server's order, so a pending suite run follows the last known iteration; what began
      // keeps where it happened.
      return reshow(relabel({ ...run, foreseen: event.phases, timeline: foreseenTimeline(run.timeline, event.phases) }));
    }
    case "PlanChanged": {
      // Q5, Q9: the plan on the Implementation of its phase. Issue #54: the active one records the steps it acts on.
      const carries = (e: TimelineEntry) => e.phase.kind === "execution" && e.phase.n === event.phase;
      const acting = (e: TimelineEntry): TimelineEntry => (e.state === "active" ? { ...e, acted: actedAfter(e.acted, run.plan?.plan ?? null, event.plan, event.step) } : e);
      const lastStarted = (e: TimelineEntry) => (e.state === "active" && event.step !== null && event.step.status === "started" ? event.step.id : e.lastStarted);
      const timeline = run.timeline.map((e) => (carries(e) ? { ...acting(e), currentStep: currentAfter(e.currentStep, event.step, event.plan), lastStarted: lastStarted(e) } : e));
      return reshow({ ...run, plan: { phase: event.phase, plan: event.plan }, timeline });
    }
    case "ClaudeSaid":
      // Issue #5: Claude's prose is attributed as data, not by a prefix in its text.
      // Issue #40: with the processes of the call open when it was written.
      return withClaude(run, { heading: null, body: event.text, running: event.running });
    case "ModelNamed":
      // Issue #22: the agent's model line, in its place at the dashboard's top; a later model of the agent replaces it.
      return { ...run, dashboard: { ...run.dashboard, models: { ...run.dashboard.models, [event.model.agent]: modelLine(event.model) } } };
  }
};

/**
 * W4-R2-2: the analysis the decision page shows: the run's analysis only beside its own question, bound to the pending
 * prompt or, unbound, of the question the pending prompt asks; null where no prompt is pending or another question's is.
 * The one place that decides whether the decision page is shown.
 */
export const shownAnalysis = (run: RunView): RunView["analysis"] => {
  const { analysis, pending } = run;
  if (analysis === null || pending === null) return null;
  if (analysis.prompt !== null) return analysis.prompt === pending.asked.prompt ? analysis : null;
  return pending.question?.number === analysis.event.presented.number ? analysis : null;
};

/**
 * Where an answer puts the analysis of its prompt: an answer to another prompt leaves it; the request for terms sets it
 * aside until its question is explained (W2-R1-1); any other answer dismisses it until the next prompt (W3-R1-1).
 * `termsRequested` is whether the answer is a request for terms at a prompt that offers them (`offersTerms`); a
 * "/terms" anywhere else is rejected by the server and dismisses the analysis as any other answer does (W5-R1-1).
 */
const answeredAnalysis = (r: RunView, prompt: number, termsRequested: boolean): Pick<RunView, "analysis" | "dismissed" | "explaining"> =>
  r.analysis === null || r.analysis.prompt !== prompt
    ? { analysis: r.analysis, dismissed: r.dismissed, explaining: r.explaining }
    : termsRequested
      ? { analysis: null, dismissed: r.dismissed, explaining: r.analysis }
      : { analysis: null, dismissed: r.analysis, explaining: r.explaining };

/**
 * The dashboard's status set from an activity (issue #22): an agent's call, its tool use, a reconnection, a retry or a
 * usage-limit wait. A text replaces whatever the status held; an empty one (an ended phase or run, a recovery with no call left) turns an activity into Idle and
 * leaves Interloq's last line in place.
 */
const withActivity = (run: RunView, activity: string): RunView => ({
  ...run,
  dashboard: { ...run.dashboard, status: activity !== "" ? { _tag: "Activity", text: activity } : run.dashboard.status._tag === "Activity" ? { _tag: "Idle" } : run.dashboard.status },
});
/** Interloq's own line as the status (issue #22): its leading and trailing line breaks removed. */
/** Claude Code's latest message on the dashboard (issue #22): a newer one replaces it. */
const withClaude = (run: RunView, claude: ClaudeLatest): RunView => ({ ...run, dashboard: { ...run.dashboard, claude } });
/** The dashboard without the clarification's help: the clarification has ended (the requirements' default). */
const withoutHelp = (run: RunView): RunView => (run.dashboard.clarificationHelp === null ? run : { ...run, dashboard: { ...run.dashboard, clarificationHelp: null } });
const withInterloqLine = (run: RunView, text: string): RunView => ({ ...run, dashboard: { ...run.dashboard, status: { _tag: "Interloq", text: text.replace(/^[\r\n]+|[\r\n]+$/g, "") } } });

/**
 * Issue #153: the question open beside its decision's preparation, from its frame's Asked: the widget of the question
 * answered Help me decide (or of this frame's prompt), else, for a frame reopened after a rejected answer, the question
 * presented again. `dismissed` is cleared as by any Asked: another prompt is now shown, so a nested question's analysis
 * its answer dismissed is not restored by a rejection of this one.
 */
const framed = (r: RunView, event: Extract<RunEvent, { _tag: "Asked" }>, question: number, time: string): RunView => {
  // Issue #217: a frame reopened after a rejected answer finds the entry its answered prompt kept.
  const entry =
    r.deciding.find((d) => d.prompt === event.prompt) ??
    r.deciding.find((d) => d.question === question && d.prompt === null) ??
    r.deciding.find((d) => d.question === question && d.prompt !== null && r.answered.includes(d.prompt));
  const own = { asked: event, choices: event.choices, hint: pagePromptText(event.kind, event.text), countdown: null, held: true, decision: "preparing" as const };
  if (entry !== undefined) {
    const pending: Widget = { ...entry.widget, ...own };
    // The question presented again after a rejection is this one: it belongs to this frame, not to a later prompt.
    const again = r.presented?.question.number === question;
    return { ...r, pending, dismissed: null, deciding: r.deciding.map((d) => (d === entry ? { ...d, prompt: event.prompt } : d)), ...(again ? { presented: null, questionOptions: [] } : {}) };
  }
  const pending: Widget = { ...own, options: r.questionOptions, question: r.presented?.question ?? null, presentedAt: r.presented?.time ?? time };
  return { ...r, pending, dismissed: null, questionOptions: [], presented: null, deciding: [...r.deciding, { question, widget: pending, prompt: event.prompt }] };
};

/** A presented question's options with an exact answer, as the next prompt's cards. */
const optionsOf = (question: PresentedQuestion): Widget["options"] =>
  question.options.flatMap((o) => {
    const label = piecesText(o.label);
    const description = piecesText(o.description);
    return "token" in o.answer ? [{ label: description === "" ? label : `${label} — ${description}`, sends: o.answer.token }] : [];
  });

/** A map without one key, the map itself where it has none. */
const withoutKey = <K, V>(m: ReadonlyMap<K, V>, key: K): ReadonlyMap<K, V> => (m.has(key) ? new Map([...m].filter(([k]) => k !== key)) : m);

/** One event of a run with its time, in its order. Pure; the replay folds the same function. */
export const foldEvent = (run: RunView, { time, event }: Stamped): RunView => {
  // The lines said for a clarification turn or a relayed question are absorbed only while they follow it directly.
  if (event._tag === "Said" && run.absorb.length > 0 && run.absorb[0] === event.text) return { ...run, absorb: run.absorb.slice(1), nextSeq: run.nextSeq + 1 };
  const r: RunView = { ...run, absorb: [] };
  const next = ((): RunView => {
    switch (event._tag) {
      case "Started":
        return { ...r, project: event.project, location: event.location, task: event.task, mode: event.mode, item: event.item, startedAt: time };
      case "Said":
        return event.text.trim() === "" ? r : withInterloqLine(r, event.text);
      case "Asked": {
        if (event.deciding !== null) return framed(r, event, event.deciding, time);
        // Issue #243: a question open beside the run takes its question from when it was presented, and is announced
        // as any question is; the question presented last, where it is another, stays for its own prompt.
        if (event.beside !== null) {
          const shown = r.presentedBy.get(event.beside) ?? null;
          const own = r.presented?.question.number === event.beside;
          const options = shown === null ? [] : optionsOf(shown.question);
          const pending: Widget = { asked: event, options, choices: event.choices, question: shown?.question ?? null, presentedAt: shown?.time ?? time, hint: pagePromptText(event.kind, event.text), countdown: null, held: true, decision: "none" };
          // W2-R2-2: an analysis of this question, waiting for its prompt, gets this one.
          const analysis = r.analysis !== null && r.analysis.prompt === null && r.analysis.event.presented.number === event.beside ? { ...r.analysis, prompt: event.prompt } : r.analysis;
          const besideOpen = new Map(r.besideOpen).set(event.prompt, event.beside);
          return { ...r, pending, analysis, besideOpen, ...(own ? { presented: null, questionOptions: [] } : {}), dismissed: null };
        }
        const extra = r.questionOptions;
        // Presented options belong to this prompt alone (P1-R1-2); an analysis waiting for its prompt gets this one unless
        // the prompt presents another question (W2-R2-2). One of another question waits only for a question open beside the
        // run; any other can never be shown again and goes.
        const analysis = ((): RunView["analysis"] => {
          if (r.analysis === null || r.analysis.prompt !== null) return r.analysis;
          const number = r.analysis.event.presented.number;
          // A prompt presenting no question cannot be another question's.
          if (r.presented === null || r.presented.question.number === number) return { ...r.analysis, prompt: event.prompt };
          return [...r.besideOpen.values()].includes(number) ? r.analysis : null;
        })();
        const hint = pagePromptText(event.kind, event.text);
        const pending: Widget = { asked: event, options: extra, choices: event.choices, question: r.presented?.question ?? null, presentedAt: r.presented?.time ?? time, hint, countdown: event.countdown, held: event.countdown === null, decision: "none" };
        return { ...r, pending, expired: r.expired, questionOptions: [], presented: null, analysis, dismissed: null };
      }
      // Issue #185: the countdown stopped for good; the prompt waits as long as it takes.
      case "CountdownStopped":
        return r.pending?.asked.prompt === event.prompt ? { ...r, pending: { ...r.pending, countdown: null, held: true } } : r;
      // Issue #185: the wait ran out: the prompt is withdrawn, and its expiry kept for the page to say.
      // Work review 1 of issue #185 (W1-R1-5): an analysis prepared for that prompt goes with it, as for an answer.
      case "AnswerExpired": {
        const { analysis, dismissed, explaining } = answeredAnalysis(r, event.prompt, false);
        return { ...r, pending: r.pending?.asked.prompt === event.prompt ? null : r.pending, expired: { prompt: event.prompt, seconds: event.seconds }, analysis, dismissed, explaining };
      }
      // Issue #153: the prompt open beside a decision, withdrawn because the analysis is ready (S6 handles it).
      case "PromptWithdrawn": {
        const entry = r.deciding.find((d) => d.prompt === event.prompt);
        return {
          ...r,
          deciding: r.deciding.filter((d) => d.prompt !== event.prompt),
          followed: entry === undefined ? r.followed : [...r.followed, { prompt: event.prompt, question: entry.question }],
          // Issue #217: the terms are ready: the question stays, inert, until it is asked again with its explanations.
          pending: r.pending?.asked.prompt !== event.prompt ? r.pending : entry !== undefined && r.termsRequested.includes(entry.question) ? { ...r.pending, decision: "starting" } : null,
        };
      }
      // Issue #217: an answer given at a frame was accepted: the question is no longer open. Issue #243: a prompt
      // cancelled (a question open beside the run, or the analysis beside it, whose concern ended) leaves the page the
      // same way, and is not asked again: nothing is added to `followed`.
      case "PromptClosed":
      case "PromptCancelled": {
        const entry = r.deciding.find((d) => d.prompt === event.prompt);
        const deciding = r.deciding.filter((d) => d.prompt !== event.prompt);
        // W2-R2-2: a cancelled prompt takes its analysis with it: one bound to it, or one of its beside question not yet bound.
        const question = r.besideOpen.get(event.prompt);
        const analysisGoes = event._tag === "PromptCancelled" && r.analysis !== null && (r.analysis.prompt === event.prompt || (r.analysis.prompt === null && r.analysis.event.presented.number === question));
        // W4-R2-3: a beside question cancelled will not be asked again: the prompts that followed it (Help me decide, the
        // analysis's frame) are cancelled with it, so a draft held at one of them is withdrawn with its notice.
        const following = event._tag === "PromptCancelled" && question !== undefined ? r.followed.filter((f) => f.question === question).map((f) => f.prompt) : [];
        return {
          ...r,
          ...(event._tag === "PromptCancelled"
            ? { cancelled: [...r.cancelled, ...[event.prompt, ...following].filter((p, i, all) => all.indexOf(p) === i && !r.cancelled.includes(p))], followed: r.followed.filter((f) => !following.includes(f.prompt)) }
            : {}),
          ...(analysisGoes ? { analysis: null } : {}),
          besideOpen: withoutKey(r.besideOpen, event.prompt),
          deciding,
          termsRequested: entry === undefined ? r.termsRequested : r.termsRequested.filter((n) => n !== entry.question),
          dashboard: withoutStaleDraft(r.dashboard, deciding),
          pending: r.pending?.asked.prompt === event.prompt ? null : r.pending,
        };
      }
      case "Answered": {
        const chosen = r.pending !== null && r.pending.asked.prompt === event.prompt ? [...r.pending.options, ...r.pending.choices].find((c) => c.sends === event.text) : undefined;
        // S26; issue #22 (F1): every answer, of every kind, with what the page showed of its prompt, in the order given.
        const own = r.pending !== null && r.pending.asked.prompt === event.prompt ? r.pending : null;
        // Issue #217, W5-R1-1: one predicate decides a request for terms, for the analysis and for termsRequested.
        const terms = own !== null && isTermsRequest(event.text) && offersTerms(own);
        const { analysis, dismissed, explaining } = answeredAnalysis(r, event.prompt, terms);
        const shownAsked: AskedShown = own === null ? { _tag: "NotShown" } : own.question !== null ? { _tag: "Question", question: own.question } : { _tag: "Hint", hint: own.hint };
        const entry: AnsweredEntry = { key: `${r.id}-${r.nextSeq}`, asked: shownAsked, answer: chosen?.label ?? event.text };
        // Issue #153: Help me decide keeps the question on the page, starting, until the server opens it beside its analysis.
        // Issue #217: Explain the terms keeps it the same way, until its frame opens or its explanations arrive.
        if (own !== null && own.decision === "none" && own.question !== null && ((isDecide(event.text) && offersDecision(own)) || terms)) {
          const question = own.question.number;
          return {
            ...r,
            termsRequested: terms ? [...r.termsRequested, question] : r.termsRequested,
            dashboard: { ...r.dashboard, answers: [...r.dashboard.answers, entry] },
            pending: { ...own, decision: "starting" },
            answered: [...r.answered, event.prompt],
            analysis,
            dismissed,
            explaining,
            deciding: [...r.deciding, { question, widget: own, prompt: null }],
            followed: [...r.followed, { prompt: event.prompt, question }],
          };
        }
        // Issue #217: an answer at the frame may be rejected, which the page cannot know: the question stays, inert, until
        // the server reopens the frame or confirms the answer (PromptClosed).
        if (own !== null && own.decision === "preparing") {
          return { ...r, dashboard: { ...r.dashboard, answers: [...r.dashboard.answers, entry] }, pending: { ...own, decision: "starting" }, answered: [...r.answered, event.prompt], analysis, dismissed, explaining };
        }
        const stillDeciding = r.deciding.filter((d) => d.prompt !== event.prompt);
        return { ...r, deciding: stillDeciding, dashboard: withoutStaleDraft({ ...r.dashboard, answers: [...r.dashboard.answers, entry] }, stillDeciding), pending: r.pending?.asked.prompt === event.prompt ? null : r.pending, answered: [...r.answered, event.prompt], analysis, dismissed, explaining };
      }
      case "Notified":
        return notifiedEvent(r, event.event, time);
      case "Ended": {
        const quiet = withoutHelp(withActivity(r, ""));
        const ended: RunView = { ...quiet, dashboard: { ...quiet.dashboard, draft: null, preparing: null }, explaining: null, deciding: [], termsRequested: [], ended: { ending: event.ending, runTimeMs: r.startedAt === null ? null : elapsedMs(r.startedAt, Date.parse(time)) }, pending: null, busy: false, calls: [], retry: null, limitWaits: [], timeline: everyGroup(r.timeline, (g) => withBatchEvent(g, { kind: "closed" })).map((e) => (e.state === "active" ? recorded(endEntry(e, event.ending, time), r.plan) : endEntry(e, event.ending, time))) };
        return reshow(ended);
      }
    }
  })();
  // Issue #264 (W3-R1-1, W3-R1-S26-1): while a wait for a usage limit is shown, Interloq's lines and the limit-wait events
  // leave the status as it is, so the status never names another wait than the one the countdown, the notice and Try
  // again now concern; the call and tool events still update it, so a running call's label stands while it runs.
  // W1-R1-S51-1: so does a wait's ending while a call runs, until the next event that is not a line or a limit-wait event.
  const afterWaitEnd = event._tag === "Notified" && (event.event._tag === "UsageLimitWaitEnded" || event.event._tag === "WaitEndedEarly") ? true : keepsStatus(event) ? run.afterWaitEnd : false;
  const quiet = shownLimitWait(next) !== null || (afterWaitEnd && next.calls.length > 0);
  const kept = quiet && next.ended === null && keepsStatus(event) ? { ...next, dashboard: { ...next.dashboard, status: run.dashboard.status } } : next;
  return { ...withShownWaitStatus({ ...kept, afterWaitEnd }), nextSeq: run.nextSeq + 1 };
};

/** The limit-wait events, whose own lines are the waits' and not the status while another wait is shown. */
const LIMIT_WAIT_EVENTS: ReadonlySet<UiEvent["_tag"]> = new Set(["UsageLimitWaiting", "UsageLimitLifted", "UsageLimitWaitEnded", "WaitEndedEarly"]);
const keepsStatus = (event: RunEvent): boolean => event._tag === "Said" || (event._tag === "Notified" && LIMIT_WAIT_EVENTS.has(event.event._tag));
/** Issue #264 (W3-R1-1): with no call running, a run in progress that shows a wait has that wait's activity line as its status. */
const withShownWaitStatus = (run: RunView): RunView => {
  const shown = shownLimitWait(run);
  return shown === null || run.ended !== null || run.calls.length > 0 ? run : withActivity(run, limitWaitStatus(shown));
};

const foldRun = (id: number, events: readonly Stamped[]): RunView => events.reduce(foldEvent, emptyRun(id));

/** A message for the developer that the page itself produces (for example an action discarded after a reconnect). */
export const notice = (state: ViewState, text: string): ViewState => ({ ...state, notices: added(state.notices, { _tag: "Message", text }) });

/** A condition of the connection, shown until the next connection's hello (issue #13). */
export const connectionNotice = (state: ViewState, condition: ConnectionCondition): ViewState => ({ ...state, notices: added(state.notices, { _tag: "Connection", condition }) });

/**
 * A frame of the server the page could not read (decision Q2), a connection notice (issue #13, Q1) added on every one,
 * whatever its count in a row: the socket resets its count only on a decoded replay, so a failure after a hello that
 * withdrew the notice may arrive with a count above 1. A run of them holds one notice, its latest reason, because a
 * connection condition replaces its earlier notice (`added`).
 */
export const protocolError = (state: ViewState, reason: string, _count: number): ViewState => connectionNotice(state, { _tag: "Unreadable", reason });

/** The notices without the developer's message of that id (issue #13). */
export const dismissNotice = (state: ViewState, id: NoticeId): ViewState => ({ ...state, notices: dismissed(state.notices, id) });
/** An answer not sent that could not go back to its field, kept for the user to copy (P1-R1-2). */
/** A chain frame sent, or queued where `queued`, recorded until the server acknowledges it (issue #147). */
export const chainSent = (state: ViewState, frame: ChainFrameSettings, queued: boolean): ViewState => ({
  ...state,
  chainPending: sent(state.chainPending, frame),
  chainQueued: queued ? state.chainQueued + 1 : state.chainQueued,
});
/** A chain frame the failed page handed back: withdrawn, and the fields it changed reset (issue #147). */
export const chainUnsent = (state: ViewState, frame: ChainFrameSettings): ViewState => {
  const at = state.chainPending.findIndex((f) => sameFrame(f, frame));
  const chainPending = withdrawn(state.chainPending, frame);
  // The queued frames are the list's last `chainQueued`.
  const wasQueued = at !== -1 && at >= state.chainPending.length - state.chainQueued;
  const fields = state.chain === null ? [] : differingFields(frame, effective(chainPending, state.chain.settings));
  return { ...state, chainPending, chainQueued: wasQueued ? Math.max(0, state.chainQueued - 1) : state.chainQueued, chainReset: { version: state.chainReset.version + 1, fields } };
};

/**
 * The frames not yet acknowledged after a hello (issue #147): the frames still in the socket's queue, the list's last
 * `chainQueued`, were received by no server and are kept, since the socket sends them right after the hello; those
 * already sent are dropped for another incarnation, whose settings hold whatever it applied, and acknowledged for the same
 * one where its settings changed. Where what the control shows changes while the server's settings stay equal, the
 * control is told which fields to reset, since it follows only the server's settings.
 */
const chainAfterHello = (state: ViewState, chain: ChainState, restarted: boolean): Pick<ViewState, "chainPending" | "chainQueued" | "chainReset"> => {
  const split = state.chainPending.length - state.chainQueued;
  const transmitted = state.chainPending.slice(0, split);
  const queued = state.chainPending.slice(split);
  const previous = state.chain?.settings ?? null;
  const unchanged = previous !== null && sameSettings(previous, chain.settings);
  const kept = restarted ? NO_IN_FLIGHT : unchanged ? transmitted : acknowledged(transmitted, chain.settings);
  const chainPending = [...kept, ...queued];
  const fields = previous !== null && unchanged ? differingFields(effective(state.chainPending, previous), effective(chainPending, chain.settings)) : [];
  return { chainPending, chainQueued: 0, chainReset: fields.length === 0 ? state.chainReset : { version: state.chainReset.version + 1, fields } };
};

/** Issue #196: the edits acknowledged by the server's queue leave the pending ones; the queued ones stay counted. */
const queueAfterServer = (state: ViewState, queue: ChainQueue): Pick<ViewState, "queuePending" | "queueQueued"> => {
  const queuePending = afterServer(state.queuePending, queue);
  return { queuePending, queueQueued: Math.min(state.queueQueued, queuePending.length) };
};
/**
 * Issue #196: after a hello the edits still in the socket's queue are kept, since the socket sends them right after it;
 * those already transmitted either reached the server and were acknowledged or were lost with the connection, so they
 * are dropped and the page shows the server's queue. Nothing is sent again.
 */
const queueAfterHello = (state: ViewState): Pick<ViewState, "queuePending" | "queueQueued"> => ({ queuePending: state.queuePending.slice(state.queuePending.length - state.queueQueued), queueQueued: 0 });
/** Issue #196: an edit this page sent, or queued in the socket while disconnected. */
export const queueSent = (state: ViewState, edit: QueueEdit, queued: boolean): ViewState => ({
  ...state,
  queuePending: [...state.queuePending, edit],
  queueQueued: queued ? state.queueQueued + 1 : state.queueQueued,
});
/** Issue #196: an edit the failed page hands back unsent is withdrawn. */
export const queueUnsent = (state: ViewState, edit: QueueEdit): ViewState => {
  const at = state.queuePending.findIndex((e) => e.id === edit.id);
  if (at === -1) return state;
  const wasQueued = at >= state.queuePending.length - state.queueQueued;
  return { ...state, queuePending: state.queuePending.filter((e) => e.id !== edit.id), queueQueued: wasQueued ? Math.max(0, state.queueQueued - 1) : state.queueQueued };
};
/** Issue #196: the queue the page shows, the server's with this page's pending edits over it; null before the first hello. */
export const queueShown = (view: ViewState): ChainQueue | null => (view.chain === null ? null : shownQueue(view.chain.queue, view.queuePending));

export const keepUnsent = (state: ViewState, text: string): ViewState => ({ ...state, unsent: [...state.unsent, text] });
/** The user dismisses one kept answer; the others stay. */
export const dismissUnsent = (state: ViewState, index: number): ViewState => ({ ...state, unsent: state.unsent.filter((_, i) => i !== index) });

/**
 * A mode's items after a hello of the same incarnation, a reconnection (S16): an answer still awaited was lost with the
 * connection the hello replaces, so a Loading mode becomes Unasked and is asked again; a list or a notice already
 * received stays. A hello of another incarnation keeps none of them (`restartedMode`).
 */
const afterHello = (items: ItemsView): ItemsView => (items._tag === "Loading" ? { _tag: "Unasked" } : items);
/**
 * A mode after a hello of another incarnation: a new server's, holding nothing of the earlier one's, neither its runs nor
 * its items, notice or refusal, because a tracker id of one server names nothing in another, which may serve another
 * project (W3-R1-1).
 */
const restartedMode = (current: readonly number[]): ModeView => ({ ...emptyMode, current });
/**
 * The focus after a run's Started changed the runs held (W1-R1-3): a focus on a run no longer held moves to the started
 * run where that run is of the dropped run's item, the run the user was looking at having been replaced by it, and
 * otherwise to the list; a focus on a run still held, or on the list, is unchanged.
 */
const normalizedFocus = (focus: Focus, before: readonly RunView[], after: readonly RunView[], started: RunView): Focus => {
  if (focus._tag !== "Run" || after.some((r) => r.id === focus.run)) return focus;
  const dropped = before.find((r) => r.id === focus.run);
  return dropped !== undefined && dropped.item !== null && dropped.item.id === started.item?.id ? { _tag: "Run", run: started.id } : LIST;
};

/**
 * A tab's focus after a run's Started: shown where this page asked for its item, or where the tab shows its list and
 * holds no run; otherwise the focus stands (a page viewing something never switches away from it, issue #191 Q1),
 * except that the Implementation tab's focus on a run moves to the started run, its newest (issue #144).
 */
const startedFocus = (mode: RunMode, before: ModeView, runs: readonly RunView[], started: RunView, asked: boolean): Focus => {
  const shown: Focus = { _tag: "Run", run: started.id };
  if (asked || (before.focus._tag === "List" && before.runs.length === 0)) return shown;
  switch (mode) {
    case "implementation":
      return before.focus._tag === "Run" ? shown : LIST;
    case "refinement":
      return normalizedFocus(before.focus, before.runs, runs, started);
  }
};

/** A mode after a hello of the same incarnation, a reconnection: everything kept, the items as `afterHello` leaves them. */
const reconnectedMode = (mode: ModeView, current: readonly number[]): ModeView => ({ ...mode, current, items: afterHello(mode.items), itemsWaits: [] });
/** A mode's runs in progress as a hello gives them (issue #191). */
const currentOf = (current: CurrentRuns, mode: RunMode): readonly number[] => (mode === "refinement" ? current.refinement : current.implementation === null ? [] : [current.implementation]);
/** The runs a mode holds after one is added, ascending by id: the implementation tab keeps its two newest. */
const held = (mode: RunMode, runs: readonly RunView[]): readonly RunView[] => {
  const sorted = [...runs].sort((a, b) => a.id - b.id);
  return mode === "implementation" ? sorted.slice(-2) : sorted;
};

/**
 * Whether a run is a refinement the page did not know before (issue #142): its start used the choice of terms, so the
 * next refinement shows the configured value again, whether the Started arrived live or in a replay.
 */
const startsRefinement = (state: ViewState, run: number, mode: RunMode): boolean => mode === "refinement" && state.runModes[run] === undefined;

/** The next state after a message of the server. Pure. */
export const reduce = (state: ViewState, message: ServerMessage): ViewState => {
  switch (message.type) {
    case "hello": {
      // Another start of the server: its run numbers restart and its tracker may be another project's, so each mode becomes
      // a new server's (`restartedMode`); the same incarnation is a reconnection (`reconnectedMode`).
      const restarted = state.incarnation !== null && state.incarnation !== message.incarnation;
      const modes = Object.fromEntries(RUN_MODES.map((m) => [m, restarted ? restartedMode(currentOf(message.current, m)) : reconnectedMode(state.modes[m], currentOf(message.current, m))])) as Record<RunMode, ModeView>;
      const helloed: ViewState = { ...state, modes, closed: restarted ? [] : state.closed, runModes: restarted ? {} : state.runModes, connection: "open", notices: noticesAfterHello(state.notices), location: message.location, incarnation: message.incarnation, needsReconnect: false, termsChoice: restarted ? null : state.termsChoice, chain: message.chain, preparation: message.preparation, ...chainAfterHello(state, message.chain, restarted), ...queueAfterHello(state) };
      // W3-R1-1: a reconnection of the same incarnation asks again, once, for a Refinement list still shown and listed,
      // whatever was outstanding: a preparation frame, an automatic listing or a deferred change may have been lost with
      // the old connection, and the hello cannot tell which. It costs one listing per reconnection while the list is
      // shown. A list that became Unasked asks by itself; another incarnation's list is dropped.
      const ask = !restarted && refinementListShown(helloed) && helloed.modes.refinement.items._tag === "Listed";
      return { ...helloed, itemsRefresh: ask ? helloed.itemsRefresh + 1 : helloed.itemsRefresh, refinementOutstanding: 0, itemsRefreshPending: false };
    }
    case "replay": {
      // Issue #87: each replayed run's shared state, held by the server beside its events. Issue #120: each run goes to the
      // mode its Started named, the newest of a mode its run and the one before it its last.
      // Issue #191: every refinement run replayed and not closed in this page; the implementation tab its two newest.
      const views = message.runs.filter((r) => !state.closed.includes(r.id)).map((r) => ({ ...foldRun(r.id, r.events), ui: message.ui.find((u) => u.run === r.id)?.state ?? emptyUiState })).sort((a, b) => a.id - b.id);
      const of = (mode: RunMode) => views.filter((v) => modeOfRun(v) === mode);
      const modes = Object.fromEntries(RUN_MODES.map((m) => [m, { ...state.modes[m], runs: held(m, of(m)) }])) as Record<RunMode, ModeView>;
      const runModes = { ...state.runModes, ...Object.fromEntries(views.flatMap((v) => (v.mode === null ? [] : [[v.id, v.mode]]))) };
      // Issue #142 (W1-R1-2): a refinement first seen in a replay used the choice, as one whose Started arrives live does.
      const termsChoice = views.some((v) => v.mode !== null && startsRefinement(state, v.id, v.mode)) ? null : state.termsChoice;
      const replayed: ViewState = { ...state, modes, runModes, termsChoice };
      const focused = withMode(
        withMode(replayed, "refinement", (m) => ({ ...m, focus: replayedFocus(replayed, m) })),
        "implementation",
        (m) => ({ ...m, focus: replayedImplementationFocus(replayed, state.modes.implementation, m) }),
      );
      return { ...focused, selected: unchosenTab(focused) };
    }
    // Issue #219: the listing waits out the tracker's rate limit; it answers no listing, so the outstanding count stays.
    // W2-R1-1, P3-R1-1: a listing has at most one wait open at a time, so its latest replaces its earlier one.
    case "itemsWaiting": {
      const wait: ItemsWait = { listing: message.listing, tracker: message.tracker, stated: message.stated, fromMs: message.fromMs, untilMs: message.untilMs, waitId: message.wait };
      return withMode(state, message.mode, (m) => ({ ...m, itemsWaits: [...m.itemsWaits.filter((w) => w.listing !== message.listing), wait] }));
    }
    case "items": {
      // W2-R1-1: the answer clears its own listing's wait alone.
      const listed = withMode(state, message.mode, (m) => ({ ...m, items: message.result, refusal: null, itemsWaits: m.itemsWaits.filter((w) => w.listing !== message.listing) }));
      if (message.mode !== "refinement") return listed;
      // W2-R1-1: the answer that leaves no Refinement listing outstanding asks for a change deferred meanwhile, so its
      // answer is the last to arrive and was computed after the last change.
      const outstanding = Math.max(0, state.refinementOutstanding - 1);
      const ask = outstanding === 0 && state.itemsRefreshPending;
      return { ...listed, refinementOutstanding: outstanding, itemsRefreshPending: ask ? false : state.itemsRefreshPending, itemsRefresh: ask ? state.itemsRefresh + 1 : state.itemsRefresh };
    }
    case "refused":
      // Issue #120: a refusal goes to the tab whose action it was, whichever tab is shown; one of no mode is a notice.
      return message.mode === null ? notice(state, message.reason) : withMode(state, message.mode, (m) => ({ ...m, refusal: message.reason, starting: null }));
    case "ui": {
      // Issue #87: the run's whole shared state; of two, the higher version stands, whatever their order of arrival.
      const mode = state.runModes[message.run];
      return mode === undefined ? state : withMode(state, mode, (m) => ({ ...m, runs: m.runs.map((view) => (view.id === message.run ? { ...view, ui: newer(view.ui, message.state) } : view)) }));
    }
    case "chain":
      // Issue #147: every frame carries the chain's whole state. A change of the settings acknowledges the frames it
      // answers; equal settings (a status change, a run event) leave the list as it is.
      // Issue #196: an edit of the queue is acknowledged by its id among the queue's applied ones.
      return {
        ...state,
        chain: message.state,
        chainPending: state.chain !== null && sameSettings(state.chain.settings, message.state.settings) ? state.chainPending : acknowledged(state.chainPending, message.state.settings),
        ...queueAfterServer(state, message.state.queue),
      };
    case "preparation": {
      // Issue #131: the whole view replaces the last; a change of the item being prepared, with the Refinement list
      // shown, asks for its items again, so the marks of the rows other than the one being prepared follow the pass.
      // W2-R1-1: a change while any Refinement listing is outstanding is asked for once every outstanding listing has
      // answered (the `items` case), since overlapping answers arrive in any order.
      const before = state.preparation === null ? null : preparingItemOf(state.preparation.status);
      const changed = before !== preparingItemOf(message.view.status);
      const next: ViewState = { ...state, preparation: message.view };
      if (!changed || !refinementListShown(state)) return next;
      if (state.refinementOutstanding > 0) return { ...next, itemsRefreshPending: true };
      return state.modes.refinement.items._tag === "Listed" ? { ...next, itemsRefresh: state.itemsRefresh + 1 } : next;
    }
    case "closing":
      // [visibility of system status] The socket's reconnection keeps trying; the page says why it is disconnected.
      // A failed page stays failed: it no longer reconnects, so it must not claim to.
      // Issue #13: a connection notice, withdrawn by the next connection's hello.
      return connectionNotice({ ...state, connection: state.connection === "failed" ? "failed" : "reconnecting" }, { _tag: "ServerClosed" });
    case "behind":
      // Issue #13: the server closes this tab for falling too far behind; it sends the close right after this frame and
      // the socket changes the connection only on that close, so the page says reconnecting here, never "connected"
      // beside the notice. A failed page stays failed.
      return connectionNotice({ ...state, connection: state.connection === "failed" ? "failed" : "reconnecting" }, { _tag: "FellBehind" });
    case "output":
      // Issue #49: the live output is never folded here; the panel's own buffer (web/src/livePanel.ts) takes it.
      return state;
    case "event": {
      // Issue #120: an event belongs to the mode its run's Started named.
      const mode = message.event._tag === "Started" ? message.event.mode : state.runModes[message.run];
      if (mode === undefined) return message.seq === 0 ? state : { ...state, needsReconnect: true };
      const tab = state.modes[mode];
      const current = message.event._tag === "Started" ? [...tab.current.filter((id) => id !== message.run), message.run] : message.event._tag === "Ended" ? tab.current.filter((id) => id !== message.run) : tab.current;
      const runModes = message.event._tag === "Started" ? { ...state.runModes, [message.run]: mode } : state.runModes;
      // Issue #142: a refinement's start used the choice; the next shows the configured value again.
      const termsChoice = message.event._tag === "Started" && startsRefinement(state, message.run, mode) ? null : state.termsChoice;
      const stamped = { time: message.time, event: message.event };
      const known = tab.runs.find((r) => r.id === message.run);
      if (known !== undefined) {
        if (message.seq !== known.nextSeq) return { ...state, needsReconnect: true };
        return withMode({ ...state, runModes, termsChoice }, mode, (m) => ({ ...m, current, runs: m.runs.map((r) => (r.id === message.run ? foldEvent(r, stamped) : r)) }));
      }
      if (state.closed.includes(message.run)) return state;
      if (message.seq !== 0) return tab.runs.every((r) => r.id < message.run) ? { ...state, needsReconnect: true } : state;
      // A run's Started clears its tab's refusal: the action it answers has succeeded. Issue #191: a new refinement drops
      // the held ended run of its item, as the server does, and is shown only where this page asked for it, or where the
      // tab shows its list and holds no other run, so a page viewing a run never switches away from it (Q1).
      const item = message.event._tag === "Started" ? message.event.item.id : null;
      const run = foldEvent(emptyRun(message.run), stamped);
      return withMode({ ...state, runModes, termsChoice }, mode, (m) => {
        const kept = mode === "refinement" && item !== null ? m.runs.filter((r) => r.ended === null || r.item?.id !== item) : m.runs;
        const asked = item !== null && m.starting === item;
        const runs = held(mode, [...kept, run]);
        const focus = startedFocus(mode, m, runs, run, asked);
        return { ...m, current, runs, focus, starting: asked ? null : m.starting, refusal: message.event._tag === "Started" ? null : m.refusal };
      });
    }
  }
};

/** The one-line progress of a compact window: the active (or last) phase and its latest cycle (issue #14: no limit). */
export const progressOf = (run: RunView): string => {
  const entry = run.timeline[currentIndex(run.timeline)];
  if (entry === undefined) return progressLine(null, null);
  const latestCycle = (groups: readonly RoundGroup[]): string | null => {
    const rounds = groups[groups.length - 1]?.rounds ?? [];
    const latest = rounds[rounds.length - 1];
    return latest === undefined ? null : cycleLine(latest.round, null, null);
  };
  const step = entry.steps[currentStepIndex(entry.steps)];
  if (step === undefined) return progressLine(entry.label, latestCycle(entry.groups));
  // Issue #21: the active step, with its running review loop's latest cycle, or else its count.
  const running = step.groups.filter((g) => !g.done);
  const detail = running.length > 0 ? latestCycle(running) : step.count === null ? latestCycle(step.groups) : clarificationProgress(step.count.answered, step.count.total);
  return progressLine(stepOfPhase(entry.label, step.label), detail);
};

/** A wait whose start and end the program knows (issues #26 and #68): what a determinate indicator counts down. */
export type Countdown = Readonly<{ fromMs: number; untilMs: number }>;
/** A wait for a usage limit as the page holds it (issue #68). */
/** Issue #215: a wait the developer may end early, with the id its announcing event carried. */
export type EndableWait = Countdown & Readonly<{ waitId: number }>;
export type LimitWait = EndableWait & Readonly<{ agent: Agent; purpose: string; limitType: string | null; basis: LimitWaitBasis; /** Issue #264: the https address the refusal names, or null. */ refusalUrl: string | null; /** Issue #264 (W3-R1-1): the run of refusals' count, and its first and latest refusal's times. */ refusals: number; firstRefusalMs: number; latestRefusalMs: number }>;

/**
 * A retry while it lasts: an agent's call (issue #26) with the purpose the call announces (W4-R2-1 of issue #184), or a
 * request to the tracker (issue #171), which no agent call is and whose purpose is null.
 */
export type Retry = Readonly<{ agent: Agent | "tracker"; purpose: string | null; text: string; wait: EndableWait | null }>;

/** Whether a call is the one a wait waits for (W4-R2-1 of issue #184): the same agent and the same purpose. */
export const waitedBy = (wait: Readonly<{ agent: string; purpose: string | null }>, call: Readonly<{ agent: string; purpose: string }>): boolean => wait.agent === call.agent && wait.purpose === call.purpose;

/** The activity line of a usage limit's wait, from the wait itself. */
/** Issue #139: a run's usage-limit wait as its tab shows it, while the run is in progress; its end known only for a stated reset. */
export const limitPauseOf = (run: RunView): LimitPause | null => {
  const wait = shownLimitWait(run);
  return run.ended !== null || wait === null ? null : { fromMs: wait.fromMs, untilMs: wait.untilMs, known: wait.basis.kind === "reset" };
};
/** Issue #264: a wait is long, and announced, where its stated end is more than this after the refusal: a constant, not a setting. */
export const LONG_WAIT_MS = 3_600_000;
/** The wait of a list ending latest, ties the latest begun. */
const latestEnding = (waits: readonly LimitWait[]): LimitWait | null => waits.reduce<LimitWait | null>((best, w) => (best === null || w.untilMs >= best.untilMs ? w : best), null);
/**
 * Issue #264 (W2-R3-1, P3-R2-1): the one wait the page shows of the waits in progress: the long stated-reset wait that
 * ends latest where one runs, otherwise the wait that ends latest (ties: the latest begun). The status line, the activity
 * line, the tab's pause and the long-wait notice all show this one, so the notice and Try again now concern one wait.
 */
const shownOf = (waits: readonly LimitWait[]): LimitWait | null => {
  const long = waits.filter((w) => w.basis.kind === "reset" && w.untilMs - w.fromMs > LONG_WAIT_MS);
  return latestEnding(long.length > 0 ? long : waits);
};
export const shownLimitWait = (run: RunView): LimitWait | null => shownOf(run.limitWaits);
/** Issue #264 (W3-R1-1): the shown wait's status text; from 2 refusals on, the run's aggregate line. */
export const limitWaitStatus = (wait: LimitWait): string =>
  wait.refusals >= 2 ? limitRefusalsLine(wait.agent, wait.limitType, wait.refusals, wait.firstRefusalMs, wait.latestRefusalMs, wait.untilMs) : limitWaitLine(wait);
const limitWaitLine = (wait: LimitWait): string => `${roleName(wait.agent)} — ${usageLimitActivity(wait.limitType, wait.basis, wait.untilMs)}`;

/** The activity line of an agent's retry, from the retry itself; a tracker's is built by its own case. */
const retryLine = (agent: Agent, text: string): string => `${roleName(agent)} — ${text}`;

/**
 * A wait for a usage limit at an instant (issue #68): the percentage of it elapsed, 0 to 100 and never falling, and the
 * time remaining, none at or after its end. Pure: the component reads the clock.
 */
export const limitWaitView = (wait: Countdown, nowMs: number): Readonly<{ percent: number; remainingMs: number }> => {
  const span = wait.untilMs - wait.fromMs;
  const elapsed = Math.min(Math.max(nowMs - wait.fromMs, 0), span);
  return { percent: span <= 0 ? 100 : (elapsed / span) * 100, remainingMs: Math.max(wait.untilMs - nowMs, 0) };
};

/** A wait at an instant while it lasts, as `limitWaitView` gives it; null at and after its end, so nothing asserts a wait that is over. */
export const countdownView = (wait: Countdown, nowMs: number): Readonly<{ percent: number; remainingMs: number }> | null => (nowMs >= wait.untilMs ? null : limitWaitView(wait, nowMs));

/**
 * What the Implementation tab's chain control shows (issue #147): the settings, one line of what the chain is doing, why
 * the last chain ended where it did, and one line per run of the chain; null before the first hello. The cutoff is
 * formatted by `time`, the page's own formatter of an instant.
 */
export type ChainShown = Readonly<{
  settings: ChainSettings;
  effective: ChainFrameSettings;
  reset: ChainReset;
  status: string;
  ended: string | null;
  runs: readonly string[];
  runsLine: string | null;
  /**
   * Issue #253 (requirement 3, decision Q1): what stands beside the switch while it is off, or null (the switch alone):
   * the status while a claimed run or a parking continues (issue #192), else the turned-off line while the run it names
   * is the implementation run in progress. Read from the server's settings, so an off frame not yet acknowledged shows
   * no "Run n of the chain" beside an off switch.
   */
  whileOff: string | null;
}>;
/** The item of the implementation run in progress, or null. */
const implementationItem = (view: ViewState): string | null => {
  const id = view.modes.implementation.current[0];
  return view.modes.implementation.runs.find((r) => r.id === id)?.item?.id ?? null;
};
const whileOffOf = (view: ViewState, time: TimeText): string | null => {
  if (view.chain === null || view.chain.settings.enabled) return null;
  const chain = view.chain.chain;
  if (chain._tag !== "Idle") return chainStatusText(view.chain);
  const ended = chain.ended;
  return ended?._tag === "TurnedOff" && ended.running !== null && ended.running === implementationItem(view) ? chainEndedText(ended, time) : null;
};
export const chainShown = (view: ViewState, time: TimeText): ChainShown | null => {
  if (view.chain === null) return null;
  const chain = view.chain.chain;
  return { settings: view.chain.settings, effective: effective(view.chainPending, view.chain.settings), reset: view.chainReset, status: chainStatusText(view.chain), ended: chain._tag === "Idle" && chain.ended !== null ? chainEndedText(chain.ended, time) : null, runs: chain.history.map(chainEntryText), runsLine: chain.history.length === 0 ? null : chainRunsLine(chain.history), whileOff: whileOffOf(view, time) };
};

/** Issue #229: the chain's runs line opened or closed in this tab. */
export const chainRunsToggled = (state: ViewState, open: boolean): ViewState => ({ ...state, chainRunsOpen: open });

/** Issue #185: the items the chain abandoned for want of an answer, which the Implementation tab's list marks. */
export const abandonedInChain = (chain: ChainState): ReadonlySet<string> => abandonedItems(chain);
