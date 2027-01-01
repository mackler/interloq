// The review procedure: Codex reviews a file in rounds, Claude Code answers each issue, and the
// rounds end when a review contains no counted issue or when the user chooses to proceed.
// The procedure is applied to three subjects: the question list, the requirements, and the plan.

import { contextFullStep } from "./contextFull.ts";
import { Effect, Fiber, Ref, Result, Schema } from "effect";
import { type RunRoot, type SubjectId, subjectDir } from "./artifacts.ts";
import { type Agent, theRoleAndAgent } from "./agents.ts";
import { guardedCallOf, type GuardedCall } from "./guardedCall.ts";
import { AgentReplyInvalid, ClaudeSessionTooLong, type PlannerSessionTooLong, CodexCallFailed, type CodexContextFull, type CodexThreadNotResumable, type ReviewSessionTooLong, ProjectChanged, RecordsChanged, ReviewedFileChanged, type RunError, type UserStopped } from "./errors.ts";
import type { LoopResult } from "./uiEvents.ts";
import { largestInput, threadAfter, type ReviewThread } from "./reviewThread.ts";
import { attachedOf, pauseOriginOf, type Question, taskDisputeOf, type QuestionOrigin, validateQuestions } from "./question.ts";
import { piecesText, plainBlocks, plainPieces } from "./pieces.ts";
import { pauseProse } from "./render.ts";
import { serializeReply } from "./records.ts";
import * as prompts from "./prompts.ts";
import { after, afterReply, freshPromptOf, HALTS, type Replay, UNCHANGED } from "./sessionReplay.ts";
import { questionRepairPrompt, correctivePrompt, transportReviewWhat, transportWhat, repairReplyPrompt, type RespondContext } from "./prompts.ts";
import { correctiveValidation, investigationValidation, partCollisionValidation, reviewValidation, roundValidation, validateReview } from "./round.ts";
import { agentContext, askOffering, type BesideQuestion as BesideHandle, byLine, decisionAnswerOf, limitOptions, numberedOptions, openBeside, positionOptions, programContext, type QuestionDraft, unchangedOptions } from "./offer.ts";
import type { OpenDispute } from "./openDisputes.ts";
import { parseUnchangedAnswer } from "./input.ts";
import { advance, decidedStartLog, type DisputeAsk, exemptOf, targetsOf, pendingListOf, type Asks, type Beside, type BesideKey, subjectOf, type DisputesSettledBy, idPrefixOf, initialState, type OnAcceptance, resumesReview, roundCheckOf, type Option, type ReviewCommand, type ReviewEvent, type ReviewSetup, type ReviewState, type Transition } from "./reviewState.ts";
import * as S from "./schema.ts";
import type { PlannerResponse, Review, UserQuestion } from "./schema.ts";
import { isEffectIssue, isWorkIssue } from "./workEffect.ts";
import type { CollectedIssue, MadeInPlace, PendingCorrection } from "./correctionScope.ts";
import { type Decider, OpenQuestions, Planner, type PlanningCapability, type PlanningPurpose, type PlanningResult, type RawReplyKind, REVIEW_PURPOSE, Reviewer, type ReviewReply, type ReviewSchema, type ReviewSession, RunConfig, RunKind, type Services, Store, type StoreError, type Taken, Ui } from "./services.ts";
import { compareSnapshots } from "./snapshot.ts";
import { ASK, type Exhaustion, FAIL, withTransportRetry } from "./retry.ts";
import { guardsPlanningProject, guardsReviewProject } from "./runMode.ts";
import { sameDocument, type ShownDocument } from "./reviewedDocument.ts";
import { type KeptCorrection, keptBaselineOf, keptCorrectionsValidation, missingAfterApplication, restatable } from "./keptCorrections.ts";
import { withoutKeptPassages } from "./issueLog.ts";

/** Codex's reply text, decoded as JSON and then as a review; text that is not JSON is a decode failure. */

/** One planning call of a subject: its prompt, the schema of its output, and what is done with the output. */
export type Operation<T> = Readonly<{
  /** Its prompt, naming the run's own records (issue #120: the run's root). */
  prompt: (root: RunRoot, round: number, context: RespondContext) => string;
  schema: Schema.Decoder<T>;
  /** Runs after every such call, for output that the program writes to the file; null when there is nothing to do. */
  after: ((output: T) => Effect.Effect<void, RunError, Store | Ui>) | null;
  /** What the call may do (finding 1 of docs/gui-review.md): "readOnly" for a work response, "records" otherwise. */
  capability: PlanningCapability;
  /** The validation beyond the schema, with its repair turn (issue #37); null when there is none. */
  validate: ValidationSource<T>;
  /**
   * Issue #285 (decision Q1): the response made once more with the change named by its path, where its embedded prompt
   * is refused as too long as its session's first request; the work subject's alone, null elsewhere.
   */
  byPath: ByPath | null;
}>;
/** Issue #285: the by-path form of a response's prompt, and the path of the change it names. */
export type ByPath = Readonly<{ prompt: (root: RunRoot, round: number, context: RespondContext) => string; path: (root: RunRoot) => string }>;

/** Issue #285: the session a review loop's responses run on (Subject.respondSession). */
export type RespondSession = "own" | "continued" | "held";
/** What the review procedure is applied to. `R` is the response to a review, `D` the output of applying decisions (finding 12). */
export type Subject<R extends PlannerResponse = PlannerResponse, D = unknown> = Readonly<{
  /** The subject's identity: its files, phase and directory come from src/artifacts.ts. */
  id: SubjectId;
  /** The phase its loop records in log entries, round records and checkpoints: a decision's is the phase in which it took place. */
  phase: number;
  /** Heading in conversation.md and in the page, for example "Planning phase 2". */
  heading: string;
  /** Name of the reviewed file as used in messages, for example "plan.md". */
  fileLabel: string;
  /** Codex's review prompt, naming the run's own records (issue #120: the run's root). */
  /** The review's prompt for a round, by the Codex thread it is sent to (issue #165). */
  reviewPrompt: (root: RunRoot, round: number, thread: ReviewThread) => string;
  /** Claude Code's response to a review. */
  respond: Operation<R>;
  /**
   * Issue #285: the session a response runs on. `own`: every response starts a new session, its prompt self-contained;
   * `continued`: responses continue the phase's session, and a refused one is given the opening, the review, the log and
   * the reviewed file in a new one; `held`: a refusal halts.
   */
  respondSession: RespondSession;
  /** The call that applies the user's decisions; its prompt does not depend on the round. */
  /** Issue #296: `capability`, the application's capability, "records" where absent. */
  applyDecisions: Readonly<{ prompt: (root: RunRoot) => string; schema: Schema.Decoder<D>; after: ((output: D) => Effect.Effect<void, RunError, Store | Ui>) | null; validate: ValidationSource<D>; capability?: PlanningCapability }>;
  /**
   * Issue #267: at a review with no counted issue of a collecting review whose every pending correction both agents
   * stated `records`, the amendment of the execution's report that applies them, with the cycle at whose end the batch is
   * made; the next cycle reviews it (issue #269). Null for every subject but the work (a subject that never collects).
   */
  amendRecords: ((round: number, issues: readonly CollectedIssue[]) => Effect.Effect<void, RunError, Services>) | null;
  /**
   * Issue #269: at the end of a collecting review whose pending corrections are all records or trivial edits and
   * not all records, the call that makes them in place in the review's own session, with the cycle the batch is made
   * at; each correction made or not made. Null for every subject but the work.
   */
  correctInPlace: ((round: number, issues: readonly CollectedIssue[]) => Effect.Effect<readonly Readonly<{ id: string; made: boolean }>[], RunError, Services>) | null;
  /**
   * Issue #269: a note appended to every part's review prompt of a cycle, read once per cycle before its turns: since
   * issue #300, the corrections made in place and not pending again (S13); null where there is none, and for every
   * subject but the work.
   */
  reviewNote: ((round: number, exempt: readonly MadeInPlace[]) => Effect.Effect<string | null, RunError, Services>) | null;
  /**
   * Issue #300: the batch request of cycle `round`, which reviews alone the batch made at the end of cycle `round - 1`,
   * its corrections less those `withoutReview` names (issue #273's, made without review); null for every subject but the work.
   */
  batchPart: ((round: number, withoutReview: readonly string[]) => Effect.Effect<ReviewPartPrompt, RunError, Services>) | null;
  /**
   * Issue #269, S12: the rewrite of the subject's change record after the batch made at the end of cycle `round`, so the
   * record saved and shown, and the next cycle's observation, include the batch; issue #300: the batch's own change is
   * recorded first. Null for every subject but the work.
   */
  refreshAfterBatch: ((round: number) => Effect.Effect<void, RunError, Services>) | null;
  /** After the response of a round, an amendment that requires the user (the requirements); null otherwise. */
  amend: ((review: Review, response: R, round: number) => Effect.Effect<void, RunError, Services>) | null;
  /** Text of the "p" choice at the round limit; null: no such choice (the work review, Q13). */
  proceed: string | null;
  /** What a round with a correction due does (Q14; issue #252): continue, leave, or collect until a review raises no counted issue. */
  onAcceptance: OnAcceptance;
  /** G-R1-1: a non-empty decision at a pause ends the loop with "revise" instead of a planning call. */
  leaveOnDecision: boolean;
  /**
   * Issue #30: what follows a response that accepted an issue and left the reviewed file unchanged: a corrective turn,
   * the pause at once (the requirements, G-R1-1), or null where the condition cannot arise (the work review, Q7). A
   * subject with a value has its file's change measured in the issue log (issue #31).
   */
  onUnchanged: "corrective" | "pause" | null;
  /**
   * Issue #112: who settles a disagreement between the agents over an issue: the user at a pause, or the agents (Claude
   * Code's disposition stands), except one Claude Code marks as about what the task requires, which the user settles
   * (issue #156); or, in the plan and the work, the agents where both state the disagreement changes nothing in the
   * work, the user otherwise (issue #183).
   */
  disputesSettledBy: DisputesSettledBy;
  /** The schema of Codex's review (issue #183): S.EffectReview for the plan, S.WorkReview for the work (issue #267), S.Review otherwise. */
  reviewSchema: ReviewSchema;
  /**
   * Issue #252 (requirements Q2): the parts of each cycle's review, one Codex request each, all at once, the whole part
   * first, resolved once at the loop's start; null for one review from `reviewPrompt` (every subject but the work).
   */
  reviewParts: Effect.Effect<readonly ReviewPartPrompt[], RunError, Services> | null;
  /** A decision's subject: the number of the question its analysis is for (S21), which its progress names; absent otherwise. */
  question?: number | null;
  /** Run before every round's Codex turn, before its guard's snapshot (the work review rewrites changes.diff); null otherwise. */
  prepare: Effect.Effect<void, RunError, Services> | null;
  /** The document under review as it now stands, which the page shows (issue #86); null where its file is absent. */
  document: Effect.Effect<ShownDocument | null, RunError, Services>;
  /**
   * Issue #232: how a response of a subject that rewrites its reviewed file whole is held to the corrections accepted
   * earlier in its loop (src/keptCorrections.ts): the texts of the file it returns and its correction_passages; null for
   * a subject whose response is not so held.
   */
  keepsCorrections: KeepsCorrections<R, D> | null;
}>;
/** Two validations of one reply, the second only where the first passes (issue #252: a repaired part's review). */
const bothChecks =
  <T>(first: Validation<T>, second: Validation<T>): Validation<T> =>
  (reply) => {
    const a = first(reply);
    return Result.isFailure(a) ? a : second(a.success.value);
  };
/** Issue #268: whether a part's request is its full one or its shorter one (`ReviewPartPrompt.shortened`). */
type RequestDetail = "full" | "shortened";
/** Code review 2, W1-R1-3-1: whether a review call is an ordinary review request or a repair turn of a reply. */
type ReviewCallKind = "review" | "repair";
/** Issue #252: a part of a code review's cycle with its prompt for a round and the thread it is sent to. */
/**
 * `shortened` (issue #268, decision Q1 step 2): the part's shorter request, which a new thread is given after the full one
 * filled its context window on a first request; a code review's stage part alone has one, every other part null.
 */
export type ReviewPartPrompt = Readonly<{ part: prompts.ReviewPart; prompt: (root: RunRoot, round: number, thread: ReviewThread) => string; shortened: ((root: RunRoot, round: number, thread: ReviewThread) => string) | null }>;
const SEVERITY_RANK: Readonly<Record<Review["issues"][number]["severity"], number>> = { minor: 0, major: 1, blocking: 2 };
/**
 * Issues #267 and #269: the kind of a logged id raised by two parts, their common kind, and `work` where they differ;
 * nothing where the issues carry no kind (every review but the code review's).
 */
const mergedScope = (kept: Review["issues"][number], next: Review["issues"][number]): Partial<S.WorkIssue> =>
  isWorkIssue(kept) && isWorkIssue(next) ? { [S.CORRECTION_SCOPE_FIELD]: kept[S.CORRECTION_SCOPE_FIELD] === next[S.CORRECTION_SCOPE_FIELD] ? kept[S.CORRECTION_SCOPE_FIELD] : "work" } : {};
/**
 * Issue #273: Codex's statement of an id's effect on the work, raised by two parts: none only where both state none,
 * else the first difference; nothing where the issues carry no statement.
 */
const mergedEffect = (kept: Review["issues"][number], next: Review["issues"][number]): Partial<S.EffectIssue> =>
  isEffectIssue(kept) && isEffectIssue(next) ? { [S.WORK_EFFECT_FIELD]: kept[S.WORK_EFFECT_FIELD].kind === "none" ? next[S.WORK_EFFECT_FIELD] : kept[S.WORK_EFFECT_FIELD] } : {};
/**
 * Issue #252: the parts' reviews of one cycle merged, in part order. An id already in the log as the cycle began is kept
 * once, under its id: the first part's issue, at the highest severity any part gave it, with each later part's evidence
 * appended. New ids are unique across the parts by then (the collision repair turn).
 */
export const mergePartReviews = <T extends Review>(logIds: ReadonlySet<string>, parts: readonly Readonly<{ key: string; review: T }>[]): T => {
  const issues: T["issues"][number][] = [];
  for (const { key, review } of parts) {
    for (const i of review.issues) {
      const at = logIds.has(i.id) ? issues.findIndex((m) => m.id === i.id) : -1;
      if (at < 0) {
        issues.push(i);
        continue;
      }
      const kept = issues[at]!;
      issues[at] = { ...kept, ...mergedScope(kept, i), ...mergedEffect(kept, i), severity: SEVERITY_RANK[i.severity] > SEVERITY_RANK[kept.severity] ? i.severity : kept.severity, evidence: `${kept.evidence}\nAlso raised by ${key}: ${i.evidence}` };
    }
  }
  return { ...parts[0]!.review, issues } as T;
};
export type KeepsCorrections<R, D = unknown> = Readonly<{
  textsOf: (response: R) => readonly string[];
  entriesOf: (response: R) => readonly S.CorrectionPassages[];
  /** Issue #297: the response with its correction_passages replaced, a passage taken from the file in place of a near one. */
  withEntries: (response: R, entries: readonly S.CorrectionPassages[]) => R;
  /** Issue #309: the texts of the document an application of the user's decisions returns, judged against the recorded corrections. */
  appliedTextsOf: (applied: D) => readonly string[];
}>;

/** Notifies the page of a subject's document as it now stands (issue #86), for a document written outside a review loop. */
export const showDocument = <R extends PlannerResponse, D>(subject: Subject<R, D>): Effect.Effect<void, RunError, Services> =>
  Effect.gen(function* () {
    const document = yield* subject.document;
    if (document !== null) yield* (yield* Ui).notify({ _tag: "DocumentShown", subject: subject.id, document });
  });

/**
 * The question a decision of a review loop asks (S7): a pause of behaviour 7 with its fixed question and the
 * program's context, or Claude Code's question with its own; `decision` is k inside decision k (issue #57).
 */
export const decisionDraft = (heading: string, asks: Asks, options: readonly Option[], decision: number | null, pass: prompts.PassNoun): QuestionDraft => {
  if (asks.kind === "planner") return plannerDraft(asks.question, heading, decision);
  const pause = pauseOriginOf(asks.facts);
  const origin: QuestionOrigin = { kind: "pause", heading, pass, ...pause };
  // S12: Claude Code writes the context from the pause's facts, which the user reads beside it as prose (S11).
  // Issue #156: a disagreement Claude Code marked asks which reading of the task the work should follow.
  const taskDispute = taskDisputeOf(asks.facts);
  const context = taskDispute ? { blocks: plainBlocks(prompts.taskDisputeContext(heading)), by: "program" as const } : programContext(origin);
  const question = taskDispute ? prompts.TASK_DISPUTE_QUESTION : prompts.pauseQuestion(pause, pass);
  return { origin, context, history: [], explanations: [], question: plainPieces(question), options: prompts.isDisputedKind(pause.pause) ? positionOptions(pause.pause, options, pass) : numberedOptions(options), attached: attachedOf("reviewFacts", pauseProse(asks.facts)), explain: taskDispute ? prompts.TASK_DISPUTE_CONTEXT_FACTS : "", decision };
};
/** A question Claude Code returned with a plan or a response (S7): its context, terms and options as it wrote them. */
export const plannerDraft = (question: UserQuestion, heading: string, decision: number | null): QuestionDraft => {
  const origin: QuestionOrigin = { kind: "planner", heading };
  return { origin, context: agentContext(question.context, origin), history: question.history, explanations: question.explanations, question: question.question, options: numberedOptions(question.options), decision };
};

/** Asks one decision (S7): the question presented, the offer where it has options; an answer that is an option's number stands for that option. */
export const askDecisionQuestion = (draft: QuestionDraft): Effect.Effect<string, RunError, Ui | Store | Decider> =>
  Effect.gen(function* () {
    const ui = yield* Ui;
    // Issue #159: resolved on the options as shown, after the context call, so a label it wrote stands for its position.
    return yield* askOffering(byLine((p) => ui.ask(p)), prompts.decisionPrompt, draft, undefined, null, decisionAnswerOf);
  });


/** Reads one decision on a question of the plan writer, outside a review loop. An empty answer records nothing and returns "". */
export const askPlannerQuestion = (question: UserQuestion, heading: string, phase: number, round: number): Effect.Effect<string, RunError, Ui | Store | Decider> =>
  Effect.gen(function* () {
    const store = yield* Store;
    const decision = yield* askDecisionQuestion(plannerDraft(question, heading, null));
    if (decision !== "") yield* store.appendDecision({ subject: prompts.recordSubject({ kind: "planner", heading }, piecesText(question.question)), id: null, decision, phase, round });
    return decision;
  });


/**
 * A second turn spent on a defective reply, in the same session or thread (decision S2 of issues #26, #30 and #31):
 * `schema` (behaviour 10), `validation` (issue #37) or `corrective` (issue #30, an accepted issue left the reviewed file
 * unchanged). Each kind has its own budget, and its prompt comes from src/prompts.ts. A dropped connection is not a
 * Repair: it repeats a call that produced no reply (src/retry.ts).
 */
export type Repair = Readonly<{ kind: "schema" | "validation" | "keptCorrections" | "corrective" | "investigation"; prompt: string }>;

/**
 * Which repair budget a validation's failure spends (issue #286, decision Q1): the check of kept corrections of
 * src/keptCorrections.ts has one of its own, every other validation shares one.
 */
export type ValidationBudget = "shared" | "keptCorrections";
/** The kind of repair turn a validation's failure gets: the shared budget's `validation`, or `keptCorrections`. */
const repairKindOf = (budget: ValidationBudget): Repair["kind"] => (budget === "shared" ? "validation" : "keptCorrections");

/**
 * Decodes an agent's reply with its schema. A reply that does not match is kept on disk and the agent
 * gets one repair turn in the same session or thread; a second mismatch fails with AgentReplyInvalid.
 * Excess properties are ignored: they break no assumption of the program.
 */
export const decodeWithRepair = <Out extends Schema.Decoder<unknown>, E, R>(
  agent: Agent,
  schema: Out,
  reply: unknown,
  repair: (repair: Repair) => Effect.Effect<unknown, E, R>,
): Effect.Effect<Out["Type"], E | RunError, R | Store> => decodeValidating(agent, schema, reply, repair, null).pipe(Effect.map((r) => r.value));

/**
 * Decodes a reply and, when a validation is given, validates it (issue #37, decision Q1). Each kind of failure has its
 * own budget of one repair turn in the same session or thread: a schema mismatch gets repairReplyPrompt, a validation
 * failure the validation's own prompt; every rejected reply is kept on disk. A validation's failure names its budget
 * (issue #286): the check of kept corrections has one of its own, every other validation shares one, so one reply may
 * take up to three repair turns. A second schema mismatch fails with AgentReplyInvalid naming both kept files, a second
 * validation failure of a spent budget with the validation's error, except the check of kept corrections, whose second
 * failure returns the value it accepts (issue #309). The notes of the accepted value are returned, not
 * recorded.
 */
export const decodeValidating = <Out extends Schema.Decoder<unknown>, E, R>(
  /** Issue #276: the agent, or an Effect read as each reply is kept or refused, since a repair turn may move to the fallback reviewer. */
  agentOf: Agent | Effect.Effect<Agent>,
  schema: Out,
  reply: unknown,
  repair: (repair: Repair) => Effect.Effect<unknown, E, R>,
  validate: ReplyCheck<Out["Type"]> | null,
  onReply: OnReply | null = null,
): Effect.Effect<Readonly<{ value: Out["Type"]; notes: readonly string[] }>, E | RunError, R | Store> =>
  Effect.gen(function* () {
    const store = yield* Store;
    const agentNow: Effect.Effect<Agent> = Effect.isEffect(agentOf) ? agentOf : Effect.succeed(agentOf);
    const decode = (value: unknown): { ok: true; value: Out["Type"] } | { ok: false; issue: string } => {
      try {
        return { ok: true, value: Schema.decodeUnknownSync(schema, { errors: "all" })(value) };
      } catch (e) {
        if (Schema.isSchemaError(e)) return { ok: false, issue: e.message };
        throw e;
      }
    };
    const keep = (value: unknown): Effect.Effect<string, StoreError> => agentNow.pipe(Effect.flatMap((agent) => store.saveInvalidReply(agent, serializeReply(value))));
    // At most four steps: the reply, one schema repair, one shared validation repair and one repair of the kept-corrections check.
    const step = (value: unknown, schemaFile: string | null, spent: ReadonlySet<ValidationBudget>): Effect.Effect<Readonly<{ value: Out["Type"]; notes: readonly string[] }>, E | RunError, R | Store> =>
      Effect.gen(function* () {
        if (onReply !== null) yield* onReply(value);
        const decoded = decode(value);
        if (!decoded.ok) {
          const file = yield* keep(value);
          if (schemaFile !== null) return yield* Effect.fail(new AgentReplyInvalid({ agent: theRoleAndAgent(yield* agentNow), issue: decoded.issue, files: [schemaFile, file] }));
          return yield* step(yield* repair({ kind: "schema", prompt: repairReplyPrompt(decoded.issue) }), file, spent);
        }
        if (validate === null) return { value: decoded.value, notes: [] };
        const validated = validate(decoded.value);
        if (Result.isSuccess(validated)) return validated.success;
        yield* keep(value);
        const failure = validated.failure;
        if (spent.has(failure.budget)) {
          // Issue #309: the check of kept corrections never ends the call; once its repair turn is spent the reply is accepted.
          if (failure.budget === "keptCorrections") return failure.accept;
          return yield* Effect.fail(failure.error);
        }
        return yield* step(yield* repair({ kind: repairKindOf(failure.budget), prompt: failure.repair }), schemaFile, new Set([...spent, failure.budget]));
      });
    return yield* step(reply, null, new Set());
  });

/** What is done with every reply of a call as it arrived, the first and each repair turn's, before it is decoded (issue #151): the raw save of a review loop's reply. */
export type OnReply = (raw: unknown) => Effect.Effect<void, StoreError>;

/**
 * The program's validation of a decoded reply beyond its schema (issue #37, decision Q1): the value to use with the notes
 * to record in conversation.md, or the error that ends the run and the prompt of the repair turn.
 */
export type Validation<T> = (output: T) => Result.Result<Validated<T>, SharedFailure>;
/** A validated value with the notes to record in conversation.md. */
export type Validated<T> = Readonly<{ value: T; notes: readonly string[] }>;
/** Every validation's failure but the check of kept corrections: its error ends the call once its budget is spent. */
export type SharedFailure = Readonly<{ budget: "shared"; error: RunError; repair: string }>;
/**
 * Issue #309: the check of kept corrections' failure: its problems and repair, and the value accepted once its budget is
 * spent, so that a reply still lacking a recorded passage after its repair turn never halts the run.
 */
export type KeptCorrectionsFailure<T> = Readonly<{ budget: "keptCorrections"; problems: readonly prompts.KeptCorrectionProblem[]; repair: string; accept: Validated<T> }>;
/** A validation that may be the check of kept corrections, which is never a halt (issue #309). */
export type ReplyCheck<T> = (output: T) => Result.Result<Validated<T>, SharedFailure | KeptCorrectionsFailure<T>>;
/**
 * Where a subject's validation comes from (issue #216, review P1-R1-1 and P1-R1-2): a validation fixed when the subject
 * is built, none, or one built from the records as they stand at each call (`Loaded`), which the interpreter resolves
 * immediately before each response, corrective turn and application of decisions.
 */
export type ValidationSource<T> = Validation<T> | null | Readonly<{ _tag: "Loaded"; load: Effect.Effect<Validation<T>, RunError, Services> }>;
/** The validation of a source at this call. */
export const resolveValidation = <T>(source: ValidationSource<T>): Effect.Effect<Validation<T> | null, RunError, Services> =>
  source === null || typeof source === "function" ? Effect.succeed(source) : source.load;

/** The decoded output of a planning call, the free text and cost of the call that produced it, and whether a repair turn was needed. */
export type PlanningCall<Out> = Readonly<{ output: Out; reply: unknown; costUsd: number | null; repaired: boolean; /** Issue #285: the Replay of the next request in the session after this call's final reply. */ next: Replay; /** Issue #285: whether the call's first request fell back (decision Q1). */ fellBack: boolean }>;
/**
 * Issue #285 (decision Q1): what a call makes once more where its first request, its session's first, is refused as too
 * long: the prompt and capability of that one more try, and what is said and written first, given Claude Code's message.
 */
export type Fallback = Readonly<{ prompt: string; capability: PlanningCapability; announce: (message: string) => Effect.Effect<void, StoreError, never> }>;

/**
 * A call in which Claude Code may write only under plan-review/ ("records"), or change nothing ("readOnly", a work
 * response or the amendment of an execution's report; "readProject", the context call of a question, which may read the
 * project), or change the project ("inPlace", a correction made in place). Halts if the project changed; a call whose
 * capability is not "records", its repair turn included, also halts if a guarded record under plan-review/ changed
 * (RecordsChanged, naming the guarded call: `guarded`, else `guardedCallOf` its purpose and capability; issue #265; the
 * program's own writes are not guarded, src/artifacts.ts).
 */
export const planningCall = <Out extends Schema.Decoder<unknown>>(prompt: string, schema: Out, purpose: PlanningPurpose = "planning", initialCapability: PlanningCapability = "records", validate: ReplyCheck<Out["Type"]> | null = null, onReply: OnReply | null = null, exhaustion: Exhaustion = purpose === "context" ? FAIL : ASK, replay: Replay = HALTS, fallback: Fallback | null = null, guarded: GuardedCall | null = null): Effect.Effect<PlanningCall<Out["Type"]>, RunError, Store | Planner | Decider | Ui | RunConfig | RunKind> =>
  Effect.gen(function* () {
    // Issue #285 (decision Q1): the capability of the call's requests, the fallback's once the first request fell back.
    const capabilityNow = yield* Ref.make(initialCapability);
    const store = yield* Store;
    const planner = yield* Planner;
    // Issue #120 (the developer's decision of 8 Oct 2026): a refinement run takes no project snapshot around Claude Code's
    // planning calls, whose hook still denies a write outside the run's records before it happens (behavior 3), so that an
    // implementation run beside it may commit. The records guard of a read-only call stays; Codex's turns keep their own.
    // Issue #269: the in-place call of a code review is meant to change the project, as an execution call is, so it takes
    // no project snapshot either; its records guard stays.
    const mode = (yield* RunKind).mode;
    // Issue #285: the chain of the session's requests since its self-contained root, from which a new session is given
    // what a refused request relied on.
    const chain = yield* Ref.make(replay);
    const ui = yield* Ui;
    /**
     * One call, retried after a transport fault (issue #26). The baselines are taken once, before the first attempt, and
     * every attempt, failed ones included, and every retry is checked against them; the records guard of a read-only
     * call replays the program's own writes since then (the Store's journal).
     */
    const call = (text: string) =>
      Effect.gen(function* () {
        const capability = yield* Ref.get(capabilityNow);
        const projectGuarded = capability !== "inPlace" && guardsPlanningProject(mode);
        const fresh = freshPromptOf(yield* Ref.get(chain), text);
        const before = projectGuarded ? yield* store.projectSnapshot() : null;
        const recordsBefore = capability !== "records" ? { baseline: yield* store.recordsBaseline(), call: guarded ?? guardedCallOf(purpose, capability) } : null;
        const check = Effect.gen(function* () {
          if (before !== null) {
            const changes = compareSnapshots(before, yield* store.projectSnapshot());
            if (changes.length > 0) return yield* Effect.fail(new ProjectChanged({ during: "planning", fileLabel: null, changes }));
          }
          if (recordsBefore !== null) {
            const records = yield* store.recordsChangedSince(recordsBefore.baseline);
            if (records.length > 0) return yield* Effect.fail(new RecordsChanged({ call: recordsBefore.call, changes: records }));
          }
        });
        // Issue #285 (S9): the replacement's prompt, held while the planner has no session, so that a retry of a replacement
        // that faulted before its session existed sends it again rather than the bare text.
        const pending = yield* Ref.make<string | null>(null);
        const attempt = () =>
          Effect.gen(function* () {
            // Issue #285: a continued session refused as too long is replaced at once, inside the attempt so the guards cover
            // it, where the request can be carried by a new session; the replacement is a first request, whose refusal halts.
            const halts = (e: PlannerSessionTooLong) => Effect.fail(new ClaudeSessionTooLong({ message: e.message, agent: "claude" }));
            const result = yield* Effect.result(
              planner.planning((yield* Ref.get(pending)) ?? text, schema, purpose, capability).pipe(
                Effect.catchTag("PlannerSessionTooLong", (e) =>
                  fresh === null
                    ? halts(e)
                    : Effect.gen(function* () {
                        yield* Ref.set(pending, fresh);
                        yield* planner.renew;
                        const line = prompts.sessionReplacedLine(e.session, e.message);
                        yield* ui.say(line);
                        yield* store.converse(`${line}\n\n`);
                        return yield* planner.planning(fresh, schema, purpose, capability).pipe(Effect.catchTag("PlannerSessionTooLong", halts));
                      }),
                ),
              ),
            );
            if ((yield* planner.sessionId) !== null) yield* Ref.set(pending, null);
            yield* check;
            return yield* Effect.fromResult(result);
          });
        // S10: the context call of a question does not ask a question of its own when its retries are exhausted (FAIL, the
        // default for it); issue #184: the first clarification's requests try again in the background while the developer answers.
        return yield* withTransportRetry("claude", purpose, transportWhat(purpose), attempt, check, exhaustion);
      });
    /** A request of the chain and its reply: the chain advances past it. */
    const chained = (text: string) => call(text).pipe(Effect.tap((result) => Ref.update(chain, (c) => afterReply(c, text, serializeReply(result.output)))));
    // Issue #285 (decision Q1): only the call's first request, refused as its session's first, may fall back, once: the
    // planner is renewed and the fallback's prompt sent with its capability, which the call's later requests keep.
    const fellBack = yield* Ref.make(false);
    const first = yield* chained(prompt).pipe(
      Effect.catchTag("ClaudeSessionTooLong", (e) =>
        fallback === null
          ? Effect.fail(e)
          : Effect.gen(function* () {
              yield* fallback.announce(e.message);
              yield* planner.renew;
              yield* Ref.set(capabilityNow, fallback.capability);
              yield* Ref.set(chain, UNCHANGED);
              yield* Ref.set(fellBack, true);
              return yield* chained(fallback.prompt);
            }),
      ),
    );
    const repairCall = yield* Ref.make<PlanningResult | null>(null);
    const repair = (r: Repair) => chained(r.prompt).pipe(Effect.tap((result) => Ref.set(repairCall, result)), Effect.map((result) => result.output));
    const { value: output, notes } = yield* decodeValidating("claude", schema, first.output, repair, validate, onReply);
    for (const note of notes) yield* store.converse(note);
    const second = yield* Ref.get(repairCall);
    const used = second ?? first;
    return { output, reply: used.output, costUsd: used.costUsd, repaired: second !== null, next: yield* Ref.get(chain), fellBack: yield* Ref.get(fellBack) };
  });

/**
 * The corrective turn (issue #30) as a Repair of its own: a planning call in the current session whose reply has fresh
 * schema and validation budgets, so it takes neither's turn and neither takes its.
 */
export const repairTurn = <Out extends Schema.Decoder<unknown>>(repair: Repair, schema: Out, capability: PlanningCapability, validate: ReplyCheck<Out["Type"]> | null, onReply: OnReply | null = null, replay: Replay = HALTS): Effect.Effect<PlanningCall<Out["Type"]>, RunError, Store | Planner | Decider | Ui | RunConfig | RunKind> =>
  planningCall(repair.prompt, schema, "planning", capability, validate, onReply, ASK, replay);

/**
 * Issue #285: the Replay of a request about to be made on the phase's planner. Where its opening is null the request is
 * its session's first, so its prompt is self-contained by construction; otherwise a new session is given the opening.
 */
export const phaseReplay: Effect.Effect<Replay, never, Planner> = Effect.gen(function* () {
  const opening = yield* (yield* Planner).opening;
  return opening === null ? UNCHANGED : after(prompts.sessionOpeningText(opening));
});

/**
 * The validation of the questions a reply puts to the user (S2): `questionsOf` names each with where it is; a failure
 * gets the validation repair turn, whose prompt cites the rules broken.
 */
export const questionsValidation =
  <T>(questionsOf: (output: T) => readonly Readonly<{ where: string; question: Question }>[]): Validation<T> =>
  (output) => {
    const validated = validateQuestions(questionsOf(output));
    return Result.isFailure(validated) ? Result.fail({ error: validated.failure, repair: questionRepairPrompt(validated.failure.questions), budget: "shared" }) : Result.succeed({ value: output, notes: [] });
  };

/** The validation of a reply's questions_for_user (S16, Q12): each question under the rules, named by its position. */
export const userQuestionsValidation = <T extends Readonly<{ questions_for_user: readonly UserQuestion[] }>>(): Validation<T> =>
  questionsValidation((output: T) => output.questions_for_user.map((question, i) => ({ where: `questions_for_user ${i + 1}`, question })));

/**
 * Two validations in turn: the second sees the first's value, and the notes of both are kept. Issue #309: a kept-corrections
 * failure of the first is never turned into a success, so that its repair turn is taken; the second runs on its accepted
 * value, whose notes come first, and a failure of the second is returned instead. A kept-corrections failure of the second,
 * after the first passed, carries the first's notes before its own.
 */
export function bothValidations<T>(first: Validation<T>, second: Validation<T> | null): Validation<T>;
export function bothValidations<T>(first: ReplyCheck<T>, second: ReplyCheck<T> | null): ReplyCheck<T>;
export function bothValidations<T>(first: ReplyCheck<T>, second: ReplyCheck<T> | null): ReplyCheck<T> {
  return (output) => {
    const a = first(output);
    if (second === null) return a;
    if (Result.isSuccess(a)) {
      const b = second(a.success.value);
      if (Result.isSuccess(b)) return Result.succeed({ value: b.success.value, notes: [...a.success.notes, ...b.success.notes] });
      if (b.failure.budget === "shared") return b;
      return Result.fail({ ...b.failure, accept: { value: b.failure.accept.value, notes: [...a.success.notes, ...b.failure.accept.notes] } });
    }
    if (a.failure.budget === "shared") return a;
    const b = second(a.failure.accept.value);
    if (Result.isFailure(b)) return b;
    return Result.fail({ ...a.failure, accept: { value: b.success.value, notes: [...a.failure.accept.notes, ...b.success.notes] } });
  };
}

/**
 * Issue #232: a response held to the corrections accepted earlier in its loop, judged against the log as the round began
 * and the round's validated dispositions, whose reverses validateRound normalized, so that only a reversal the loop will
 * pause on exempts a dropped passage. It runs after the round's validation; a reply whose round fails gets that failure.
 * Issue #309: a reply it still refuses after its repair turn is accepted with no passage for the corrections it lacks.
 */
const keptCheckOf = <R extends PlannerResponse>(
  kept: Pick<KeepsCorrections<R>, "textsOf" | "entriesOf" | "withEntries">,
  state: ReviewState,
  check: ReturnType<typeof roundCheckOf>,
  roundCheck: Validation<R>,
): ReplyCheck<R> => {
  // Code review 1 of issue #309 (W1-R1-2-1): the decisions read at the round's boundaries end their corrections' protection.
  const log = decidedStartLog(state);
  const validation = keptCorrectionsValidation<R>(
    { baseline: keptBaselineOf(log, state.setup.phase), restatable: restatable(log, state.setup.phase), dispositionsOf: (reply) => Result.getOrElse(Result.map(check(reply), (r) => r.dispositions), () => []) },
    kept.textsOf,
    kept.entriesOf,
    kept.withEntries,
  );
  return (reply) => (Result.isFailure(check(reply)) ? roundCheck(reply) : validation(reply));
};

/** The application of the user's decisions; issue #309: it returns its output, whose texts the loop judges. */
export const applyDecisions = <R extends PlannerResponse, D>(subject: Subject<R, D>): Effect.Effect<D, RunError, Services> =>
  Effect.gen(function* () {
    // Issue #285: a held subject's refusal halts; every other is replayed from its session's opening.
    const replay = subject.respondSession === "held" ? HALTS : yield* phaseReplay;
    const call = yield* planningCall(subject.applyDecisions.prompt((yield* Store).root), subject.applyDecisions.schema, "planning", subject.applyDecisions.capability ?? "records", yield* resolveValidation(subject.applyDecisions.validate), null, ASK, replay);
    if (subject.applyDecisions.after !== null) yield* subject.applyDecisions.after(call.output);
    return call.output;
  });

/**
 * Code review 1 of issue #309 (W1-R1-1): an application of answers taken after the loop ended, judged as the loop judges
 * its own: the recorded corrections its document no longer holds are cleared in the subject's log and returned, for the
 * resumed loop's first review to verify; none where the subject keeps no corrections.
 */
export const applyAndJudge = <R extends PlannerResponse, D>(subject: Subject<R, D>): Effect.Effect<readonly KeptCorrection[], RunError, Services> =>
  Effect.gen(function* () {
    const texts = appliedTextsOf(subject, yield* applyDecisions(subject));
    if (texts === null) return [];
    const store = yield* Store;
    // The log already holds the answers recordTaken appended, so a decided correction is superseded and never judged.
    const entries = yield* store.loadLog(subject.id);
    const missing = missingAfterApplication(keptBaselineOf(entries, subject.phase), texts);
    if (missing.length > 0) yield* store.saveLog(subject.id, withoutKeptPassages(entries, new Set(missing.map((c) => c.id))));
    return missing;
  });
/** Issue #309: the texts of an application's output the loop judges, or null where the subject keeps no corrections. */
const appliedTextsOf = <R extends PlannerResponse, D>(subject: Subject<R, D>, applied: D): readonly string[] | null =>
  subject.keepsCorrections === null ? null : subject.keepsCorrections.appliedTextsOf(applied);

/** The one status of an analysis being prepared (S21, Q4): notified for the page, and said as a line the page absorbs. */
export const analysisProgress = (decision: number, question: number | null, check: number): Effect.Effect<void, never, Ui> =>
  Effect.gen(function* () {
    const ui = yield* Ui;
    yield* ui.notify({ _tag: "AnalysisProgress", decision, question, check });
    yield* ui.say(prompts.analysisProgressLine(decision, question, check));
  });

/** W2-R2-1: the answers to a loop's own beside questions, and whether it still accepts one. */
type LoopAnswers = Readonly<{ accepting: boolean; answers: ReadonlyMap<BesideKey, string> }>;

/** How a review loop ended, and in which round. */
/** Issue #269, S20: `made`, the corrections made in place and not accepted again since, `[]` for a loop that made none. */
export type LoopEnd = Readonly<{ result: LoopResult; round: number; made: readonly MadeInPlace[]; pending: readonly PendingCorrection[] }>;

/**
 * Issue #243: the registry's entry of a dispute the interpreter opens beside the run. Issue #269, S34: its targets are
 * the ids its decision concerns.
 */
export const openDisputeOf = (key: BesideKey, heading: string, subject: SubjectId, phase: number, round: number, d: DisputeAsk, within: number | null): OpenDispute => ({
  key,
  heading,
  subject,
  phase,
  round,
  id: d.id,
  recordSubject: subjectOf(heading, d.asks),
  reviewer: d.options.find((o) => o.label === prompts.REVIEWER_POSITION)?.description ?? "",
  planner: d.options.find((o) => o.label === prompts.PLANNER_POSITION)?.description ?? "",
  options: d.options,
  owner: within === null ? { _tag: "Run" } : { _tag: "Decision", decision: within },
  targets: targetsOf(d),
});

/** Issue #269, S14: a repair turn's prompt with the cycle's note after it, once; unchanged where the cycle has none. */
export const withCycleNote = (prompt: string, note: string | null): string => (note === null ? prompt : `${prompt}\n\n${note}`);

/**
 * The review procedure, as the interpreter of src/reviewState.ts: every command of a transition is executed
 * against the services, and the command that yields an event (the last of its batch) drives the next
 * transition. The pauses, the log update and the progress checks are all in `advance`.
 */
/**
 * Issue #243: `continueFrom`, the end of a loop of the same subject that ran before in this phase, whose round numbers
 * this loop continues, so no round file of it is overwritten. The questions this loop opens beside the review (its
 * limits and unchanged files) live in the loop's own scope and are cancelled when it ends; a dispute's question lives in
 * the run's scope (OpenQuestions), since its answer applies after the loop too.
 */
export const reviewLoop = <R extends PlannerResponse, D>(subject: Subject<R, D>, continueFrom: LoopEnd | null = null, unverified: readonly KeptCorrection[] = []): Effect.Effect<LoopEnd, RunError, Services> =>
  Effect.scoped(Effect.gen(function* () {
    const loopScope = yield* Effect.scope;
    const openQuestions = yield* OpenQuestions;
    /** This loop's questions open beside the review (limits, idle, unchanged), by key. */
    const besides = yield* Ref.make<ReadonlyMap<string, BesideHandle>>(new Map());
    /**
     * W2-R2-1: the answers to this loop's own questions (limits, idle, unchanged), each accepted or refused in one step
     * with `accepting`, which the final boundary's read turns off, so no answer is taken that nothing will read.
     */
    const loopAnswers = yield* Ref.make<LoopAnswers>({ accepting: true, answers: new Map() });
    /** The keys of this loop's disputes, in the run's registry. */
    const disputeKeys = yield* Ref.make<readonly BesideKey[]>([]);
    yield* Effect.addFinalizer(() => Ref.get(disputeKeys).pipe(Effect.flatMap((keys) => openQuestions.loopEnded(keys))));
    const store = yield* Store;
    const ui = yield* Ui;
    const config = yield* RunConfig;
    const reviewer = yield* Reviewer;
    const { id, heading, fileLabel } = subject;
    /**
     * Issue #285: the planner the loop's responses run on (the respondent) and the Replay of its next request. A subject
     * whose responses each own a session makes a new one per response; the others continue the phase's.
     */
    const contextPlanner = yield* Planner;
    const respondent = yield* Ref.make(contextPlanner);
    const respondentChain = yield* Ref.make<Replay>(HALTS);
    /** Issue #285 (decision Q1): whether this round's response went by path, so the turns that answer it may read too. */
    const respondedByPath = yield* Ref.make(false);
    const answeringCapability = Ref.get(respondedByPath).pipe(Effect.map((byPath): PlanningCapability => (byPath ? "readProject" : subject.respond.capability)));
    const onRespondent = <A, E, Q>(effect: Effect.Effect<A, E, Q>) => Ref.get(respondent).pipe(Effect.flatMap((planner) => Effect.provideService(effect, Planner, planner)));
    const pass = prompts.passNoun(id);
    // Issue #183: Codex's reply is decoded with the subject's review schema, the one its turns are given.
    const reviewText = Schema.fromJsonString(subject.reviewSchema);
    const phase = subject.phase;
    /** The decision this loop works out, whose questions belong to it (issue #57); null for the other subjects. */
    const within = typeof id === "object" && "decision" in id ? id.decision : null;
    /** The number in the subject's generated ids: the decision's or the verdict's number, the phase otherwise. */
    const idNumber = typeof id === "object" && "decision" in id ? id.decision : typeof id === "object" && "verdict" in id ? id.verdict : phase;
    // One thread per review loop (behaviour 5): the session is held by this loop, not by the adapter. Issue #165: until a
    // turn's input passes reviewTurnInputLimit, after which the next round starts a new thread.
    // Issue #252: the parts of each cycle, resolved once, since the plan does not change during a code review; each part
    // holds its own thread and the input tokens of its current round's turns (issue #165).
    const partPrompts: readonly ReviewPartPrompt[] = subject.reviewParts === null ? [{ part: { _tag: "Whole" }, prompt: subject.reviewPrompt, shortened: null }] : yield* subject.reviewParts;
    /** One part a cycle: its raw reply in review-<n>.json and its restart line naming no part, as before issue #252. */
    const single = partPrompts.length === 1;
    type PartThread = Readonly<{ part: prompts.ReviewPart; prompt: ReviewPartPrompt["prompt"]; shortened: ReviewPartPrompt["shortened"]; key: string; session: Ref.Ref<ReviewSession>; inputs: Ref.Ref<readonly (number | null)[]> }>;
    /** Issue #296: the reviewer's sessions for this loop's subject, where its sessions differ by subject. */
    const startSession = reviewer.startFor === undefined ? reviewer.startPhase : reviewer.startFor(id);
    const fallbackSession = reviewer.fallbackFor === undefined ? reviewer.fallback : reviewer.fallbackFor === null ? null : reviewer.fallbackFor(id);
    const parts: PartThread[] = [];
    for (const p of partPrompts) parts.push({ part: p.part, prompt: p.prompt, shortened: p.shortened, key: prompts.reviewPartKey(p.part), session: yield* Ref.make(yield* startSession), inputs: yield* Ref.make<readonly (number | null)[]>([]) });
    /**
     * The document this loop last showed (issue #86). It is shown before every review, so a loop's first proposal is on
     * the page before Codex's first review and the diff shown is the one Codex reviews, and after every step that may
     * amend it; only a changed document is published, so an unchanged diff is not repeated in the run's events.
     */
    const lastShown = yield* Ref.make<ShownDocument | null>(null);
    const publishDocument = Effect.gen(function* () {
      const document = yield* subject.document;
      const last = yield* Ref.get(lastShown);
      if (document === null || (last !== null && sameDocument(last, document))) return;
      yield* Ref.set(lastShown, document);
      yield* ui.notify({ _tag: "DocumentShown", subject: id, document });
    });

    /** Issue #269, S12: after a batch, the subject's change record rewritten and shown, so every exit after it sees the batch. */
    const afterBatchRecord = (round: number) =>
      Effect.gen(function* () {
        if (subject.refreshAfterBatch !== null) yield* subject.refreshAfterBatch(round);
        yield* publishDocument;
      });

    // Codex runs without a sandbox, so the project and the reviewed file are compared after every turn,
    // including a repair turn. A refinement run compares the reviewed file alone (the developer's instruction of
    // 11 Oct 2026): an implementation run beside it commits to the project, and a commit landing during a Codex turn
    // halted a refinement mid-review.
    const reviewProjectGuarded = guardsReviewProject((yield* RunKind).mode);
    /** A round's review prompt for a part in a thread, with the previous response's unexplained change after it (issue #208). */
    /** Issue #269: and the cycle's note after it, the corrections made in place at the previous cycle's end. */
    /** Issue #309: the corrections the previous reply left without their recorded passages, for this review to verify, after the unexplained change. */
    const promptFor = (part: PartThread, round: number, thread: ReviewThread, unexplained: prompts.UnexplainedChange | null, unverified: prompts.UnverifiedCorrections | null, note: string | null, detail: RequestDetail = "full"): string => {
      const base = (detail === "shortened" && part.shortened !== null ? part.shortened : part.prompt)(store.root, round, thread);
      const notes = [unexplained === null ? null : prompts.unexplainedChangeReviewNote(unexplained), unverified === null ? null : prompts.unverifiedCorrectionsReviewNote(unverified), note];
      return [base, ...notes.filter((n): n is string => n !== null)].join("\n\n");
    };
    /** A line said on the page and written to conversation.md, asking nothing. */
    const sayAndWrite = (line: string) => Effect.andThen(ui.say(line), store.converse(line));

    /**
     * Issue #276 (requirements Q1): whether Codex declined a request of this loop for a limit while a fallback reviewer is
     * configured; from then on every request of the loop, every part and every later cycle, goes to the fallback. The
     * next loop starts with Codex again.
     */
    const fellBack = yield* Ref.make(false);
    const announced = yield* Ref.make(false);
    /** A new session from the reviewer this loop now uses: the fallback once the loop fell back, the configured one before. */
    const newSession = Effect.gen(function* () {
      return (yield* Ref.get(fellBack)) && fallbackSession !== null ? yield* fallbackSession : yield* startSession;
    });
    /**
     * Issue #276: moves a part onto a fallback session, its inputs counted afresh. `declined` is Codex's message where
     * this part's own request was declined, null where another part's was. Only a call whose request was declined says
     * and writes the switch and names the fallback reviewer's model, the first in the loop to do so; it claims the
     * announcement before it sets the switch, so a part that sees the switch never announces it with no reason
     * (code review 2, W2-R2-5-1).
     */
    const toFallback = (part: PartThread, round: number, declined: string | null) =>
      Effect.gen(function* () {
        if (fallbackSession === null) return;
        const announce = declined !== null && !(yield* Ref.getAndSet(announced, true));
        yield* Ref.set(fellBack, true);
        const session = yield* fallbackSession;
        yield* Ref.set(part.session, session);
        yield* Ref.set(part.inputs, []);
        if (announce) {
          yield* sayAndWrite(prompts.fallbackReviewerLine(heading, round, declined, session.model ?? "", pass));
          yield* ui.notify({ _tag: "ModelNamed", model: { agent: "claudeReviewer", name: session.model ?? "" } });
        }
      });

    /**
     * One review turn, the review or a repair turn of it, under one transport retry (issue #26). Issue #262: a turn whose
     * thread Codex could not resume starts a new thread for its part at once and is repeated there, within the same
     * attempt, with the round's new-thread prompt, said on the page and written to conversation.md, asking nothing; the
     * new thread's inputs are counted afresh. A transport fault on the new thread ends the attempt, so the retry's count
     * and its recovery span every replacement, and its next attempt sends the new-thread prompt on the replacement. A new
     * thread's first turn resumes nothing, so its failure is classified as any first turn's, which bounds the replacements.
     * Issue #268: a turn refused because its thread's context window is full takes the step `contextFullStep` gives,
     * asking nothing: on a thread that held earlier turns a new thread with the new-thread prompt; on a new thread's first
     * request one more new thread, a stage part's shorter request (kept for the rest of this logical turn, every later
     * replacement included), the fallback reviewer, and then a halt naming the cause. The first-turn refusals end in a
     * halt after at most three; a refusal on a thread that held a turn needs a turn on the replacement, and so a transport
     * fault on it in between, bounded by the logical turn's one transport retry budget. Once the loop fell back to the
     * fallback reviewer, through this part or another, no request of the part goes to Codex: a Codex refusal received
     * after the switch is not escalated, and the fallback is never given a shortened request (W1-R1-1, W1-R1-3-1). The
     * caller says what the call is: an ordinary review request is moved to the fallback immediately before any attempt,
     * its first included, where the loop fell back, so a request delayed by its baselines still reaches the fallback; a
     * repair turn's first attempt stays on the session whose reply it repairs, and only its repeated attempts move
     * (code review 2, W1-R1-3-1).
     */
    const reviewCall = (thread: PartThread, text: string, round: number, unexplained: prompts.UnexplainedChange | null, unverified: prompts.UnverifiedCorrections | null, note: string | null, kind: ReviewCallKind) =>
      Effect.gen(function* () {
        const projectBefore = yield* store.projectSnapshot();
        // Issue #276: the records guard of a read-only call over a turn a Claude Code reviewer makes (behavior 3); taken
        // wherever a fallback may take the turn over within this call.
        const recordsGuarded = fallbackSession !== null || (yield* Ref.get(thread.session)).agent !== "codex";
        const recordsBefore = recordsGuarded ? yield* store.recordsBaseline() : null;
        const fileBefore = yield* store.fileHash(id);
        // The bytes of the reviewed artifact too: a work review's fileHash is recomputed from the project and
        // does not see an edit of changes.diff itself (P1-R2-2).
        const recordBefore = yield* store.recordHash(id);
        // The baselines hold across the retries of a transport fault (issue #26): every attempt, failed ones included,
        // and every retry is compared with them.
        const check = Effect.gen(function* () {
          const changes = compareSnapshots(projectBefore, yield* store.projectSnapshot());
          // The artifact's bytes, or the observed hash without a visible project change (a work review's diff also
          // changes with a commit); a change of the project itself is reported as ProjectChanged below. For the
          // other subjects both hashes are the file's content, as before.
          const recordChanged = (yield* store.recordHash(id)) !== recordBefore;
          const fileChanged = recordChanged || ((yield* store.fileHash(id)) !== fileBefore && changes.length === 0);
          if (fileChanged) return yield* Effect.fail(new ReviewedFileChanged({ fileLabel, changes: [...changes, { kind: "content_changed", path: fileLabel }] }));
          if (reviewProjectGuarded && changes.length > 0) return yield* Effect.fail(new ProjectChanged({ during: "review", fileLabel, changes }));
          // The part's session read once: a turn taken over by the fallback is attributed to it (issue #280).
          const agentNow = (yield* Ref.get(thread.session)).agent;
          if (recordsBefore !== null && agentNow !== "codex") {
            const records = yield* store.recordsChangedSince(recordsBefore);
            if (records.length > 0) return yield* Effect.fail(new RecordsChanged({ call: "reviewTurn", changes: records }));
          }
        });
        const current = yield* Ref.make(text);
        // Issue #268: the first-turn full-window refusals of this logical turn, and the request's detail, across its transport retries.
        const firstRefusals = yield* Ref.make(0);
        const detail = yield* Ref.make<RequestDetail>("full");
        /**
         * A new session for the part, its inputs counted afresh, the line said and written, and the round's new-thread
         * prompt in the request's current detail; a shortened request goes only to Codex, so a session of another agent
         * (the fallback, or a Claude Code reviewer's) is given the full request.
         */
        const replaced = (line: string) =>
          Effect.gen(function* () {
            const session = yield* newSession;
            if (session.agent !== "codex") yield* Ref.set(detail, "full");
            yield* Ref.set(thread.session, session);
            yield* Ref.set(thread.inputs, []);
            yield* sayAndWrite(line);
            yield* Ref.set(current, promptFor(thread, round, "new", unexplained, unverified, note, yield* Ref.get(detail)));
          });
        /** The part moved to the fallback reviewer with the round's full new-thread prompt (issue #276; W1-R1-1). */
        const movedToFallback = (declined: string | null) =>
          Effect.gen(function* () {
            yield* Ref.set(detail, "full");
            yield* toFallback(thread, round, declined);
            yield* Ref.set(current, promptFor(thread, round, "new", unexplained, unverified, note));
          });
        /** Whether an attempt of this logical turn was made. */
        const attempted = yield* Ref.make(false);
        /** Whether the loop fell back to the fallback reviewer, through this part or another. */
        const fallenBack = Ref.get(fellBack).pipe(Effect.map((fell) => fell && fallbackSession !== null));
        const turn: Effect.Effect<ReviewReply, Exclude<Effect.Error<ReturnType<ReviewSession["review"]>>, CodexThreadNotResumable | CodexContextFull | ReviewSessionTooLong> | Effect.Error<typeof check>> = Effect.suspend(() =>
          Effect.gen(function* () {
            const repeated = yield* Ref.getAndSet(attempted, true);
            if ((kind === "review" || repeated) && (yield* fallenBack) && (yield* Ref.get(thread.session)).agent === "codex") yield* movedToFallback(null);
            const session = yield* Ref.get(thread.session);
            const reply = yield* Effect.result(session.review(yield* Ref.get(current), subject.reviewSchema));
            yield* check;
            if (Result.isFailure(reply)) {
              const failure = reply.failure;
              // Issue #276 (requirements Q1): Codex declined for a limit and a fallback reviewer is configured: the turn
              // is made again at once on a fallback session, with the round's new-thread prompt, inside this attempt.
              if (failure._tag === "UsageLimited" && session.agent === "codex" && fallbackSession !== null) {
                yield* movedToFallback(failure.message);
                return yield* turn;
              }
              const shownPart = single ? null : thread.part;
              // W1-R1-1, W1-R1-3-1: a Codex refusal after the loop fell back is not escalated on Codex: the line names the
              // fallback, and the turn repeats, where the part moves to the fallback with the full request.
              if (session.agent === "codex" && (yield* fallenBack) && (failure._tag === "CodexContextFull" || failure._tag === "CodexThreadNotResumable")) {
                yield* Ref.set(detail, "full");
                yield* sayAndWrite(
                  failure._tag === "CodexContextFull"
                    ? prompts.contextFullLine(heading, round, failure.thread, failure.message, "fallback", shownPart)
                    : prompts.resumeRefusedToFallbackLine(heading, round, failure.thread, failure.message, shownPart),
                );
                return yield* turn;
              }
              if (failure._tag === "CodexContextFull") {
                const heldEarlier = failure.thread !== null;
                const refusals = yield* Ref.get(firstRefusals);
                const step = contextFullStep({ heldEarlier, firstRefusals: refusals, shortenable: thread.shortened !== null, fallback: fallbackSession !== null });
                if (!heldEarlier) yield* Ref.set(firstRefusals, refusals + 1);
                if (step === "halt") return yield* Effect.fail(new CodexCallFailed({ message: prompts.contextFullHaltText(failure.message, refusals + 1) }));
                const line = prompts.contextFullLine(heading, round, failure.thread, failure.message, step, shownPart);
                if (step === "fallback") {
                  yield* sayAndWrite(line);
                  yield* movedToFallback(failure.message);
                  return yield* turn;
                }
                if (step === "shorterRequest") yield* Ref.set(detail, "shortened");
                yield* replaced(line);
                return yield* turn;
              }
              if (failure._tag !== "CodexThreadNotResumable" && failure._tag !== "ReviewSessionTooLong") return yield* Effect.fail(failure);
              // Issue #276: a Claude Code reviewer's session refused as too long after its first turn is replaced as a
              // thread that cannot be resumed is (issue #262), its line naming the cause.
              yield* replaced(
                failure._tag === "CodexThreadNotResumable"
                  ? prompts.threadResumeFailedLine(heading, round, failure.thread, failure.message, shownPart)
                  : prompts.reviewSessionTooLongLine(heading, round, failure.session, failure.message, shownPart),
              );
              return yield* turn;
            }
            const accepted = reply.success;
            yield* Ref.update(thread.inputs, (inputs) => [...inputs, accepted.inputTokens]);
            return accepted;
          }),
        );
        return yield* withTransportRetry(Ref.get(thread.session).pipe(Effect.map((session) => session.agent)), REVIEW_PURPOSE, transportReviewWhat(heading, prompts.passNoun(subject.id)), () => turn, check);
      });

    /**
     * The thread of a round's review (issue #165, requirements Q1): round 1 is the loop's first thread; a later round
     * starts a new session of the reviewer (Codex's thread or a Claude Code reviewer's session) when a turn of the round
     * before it passed `reviewTurnInputLimit`, said on the page and written to conversation.md, asking nothing, the line
     * naming that session's agent by its role. The inputs counted start afresh with every round.
     */
    const roundThread = (part: PartThread, round: number) =>
      Effect.gen(function* () {
        const inputs = yield* Ref.getAndSet(part.inputs, []);
        if (round === 1) return "new" satisfies ReviewThread;
        const thread = threadAfter(inputs, config.reviewTurnInputLimit);
        if (thread === "new") {
          const replaced = (yield* Ref.get(part.session)).agent;
          yield* Ref.set(part.session, yield* newSession);
          yield* sayAndWrite(prompts.threadRestartLine(heading, round, largestInput(inputs) ?? 0, config.reviewTurnInputLimit, replaced, single ? null : part.part));
        }
        return thread;
      });

    /** Every reply of a round as it arrived, written to the round's file before it is decoded or validated (issue #151). */
    const rawSave = (round: number, kind: RawReplyKind): OnReply => (raw) => store.saveRawReply(id, round, kind, raw);
    /**
     * Issue #285: the respondent and the Replay of a response about to be made. `own`: a new session, whose prompt is
     * self-contained; `continued`: the phase's session, the response its first request where the opening is null, and
     * otherwise given the opening, this cycle's review, the loop's log and the reviewed file in a new session; `held`: none.
     */
    const respondentFor = (state: ReviewState): Effect.Effect<Replay, StoreError> =>
      Effect.gen(function* () {
        switch (subject.respondSession) {
          case "own":
            yield* Ref.set(respondent, yield* contextPlanner.fresh);
            return UNCHANGED;
          case "held":
            yield* Ref.set(respondent, contextPlanner);
            return HALTS;
          case "continued": {
            yield* Ref.set(respondent, contextPlanner);
            const opening = yield* contextPlanner.opening;
            if (opening === null) return UNCHANGED;
            const file = yield* store.observeFile(id);
            return after(prompts.loopReplayContext(opening, JSON.stringify(state.current.review, null, 2), JSON.stringify(state.log, null, 2), fileLabel, file.text));
          }
        }
      });
    /**
     * The round's validation of a response in the state it answers (issue #151): `after` appends it to the subject's own
     * validation, so that it sees the value the loop records and shares the call's one validation repair turn; `of` gives
     * the validated round of the accepted reply, which that validation has already accepted.
     */
    const roundOf = (state: ReviewState) => {
      const check = roundCheckOf(state);
      const roundCheck = roundValidation<R>(check, state.current.review!.issues.map((i) => i.id));
      // Issue #232: after the round's validation, the corrections accepted earlier in the loop, judged against the
      // validated dispositions, whose reverses validateRound normalized; a round that fails is the round's failure.
      const validation = bothValidations(roundCheck, subject.keepsCorrections === null ? null : keptCheckOf(subject.keepsCorrections, state, check, roundCheck));
      return {
        after: (first: Validation<R> | null): ReplyCheck<R> => (first === null ? validation : bothValidations<R>(first, validation)),
        of: (response: PlannerResponse) => Effect.fromResult(check(response)),
      };
    };

    /**
     * Issue #243: a question opened beside the review: the limit, idle and unchanged questions in this loop's scope with
     * Help me decide (they live only while their loop runs, when no agent writes to the project); a dispute in the run's
     * registry and scope, without the offer, since its question may outlive the loop.
     */
    const openBesideQuestion = (beside: Beside, state: ReviewState): Effect.Effect<void, RunError, Services> =>
      Effect.gen(function* () {
        const q = beside.question;
        const loopScoped = (hint: string, draft: QuestionDraft, acceptable: (a: string) => boolean) =>
          Effect.gen(function* () {
            const onAccepted = (text: string) =>
              Ref.modify(loopAnswers, (l): readonly [Taken, LoopAnswers] => (l.accepting ? ["kept", { ...l, answers: new Map(l.answers).set(beside.key, text) }] : ["refused", l]));
            const handle = yield* openBeside(loopScope, hint, draft, acceptable, { offer: true, onAccepted });
            yield* Ref.update(besides, (m) => new Map(m).set(beside.key, handle));
          });
        switch (q.kind) {
          case "limit": {
            const { proceed } = state.setup;
            const origin: QuestionOrigin = { kind: "limit", heading, pass, limit: q.limit };
            const draft: QuestionDraft = { origin, context: programContext(origin), history: [], explanations: [], question: plainPieces(prompts.limitQuestion(heading, q.limit)), options: limitOptions(proceed), explain: prompts.limitFacts(heading, q.limit, state.counts, pass), decision: within };
            return yield* loopScoped(proceed === null ? prompts.limitNoProceedPrompt : prompts.limitPrompt, draft, () => true);
          }
          case "idle":
            return yield* loopScoped(prompts.decisionPrompt, decisionDraft(heading, { kind: "pause", facts: q.facts }, [], within, pass), () => true);
          case "unchanged": {
            const origin: QuestionOrigin = { kind: "unchanged", heading, pass, fileLabel, accepted: q.accepted };
            const draft: QuestionDraft = { origin, context: programContext(origin), history: [], explanations: [], question: plainPieces(prompts.unchangedQuestion(heading, fileLabel)), options: unchangedOptions(q.retry === "clarification", pass), explain: prompts.unchangedFacts(heading, fileLabel, q.accepted, pass), decision: within };
            return yield* loopScoped(prompts.unchangedPrompt, draft, (a) => parseUnchangedAnswer(a) !== null);
          }
          case "dispute": {
            const d = q.dispute;
            const dispute = openDisputeOf(beside.key, heading, id, phase, q.round, d, within);
            yield* openQuestions.opened(dispute);
            yield* Ref.update(disputeKeys, (keys) => [...keys, beside.key]);
            // W1-R1-1: the registry decides in one step between this answer and a withdrawal; one it refuses is not taken.
            const onAccepted = (text: string) => openQuestions.answered(beside.key, text);
            // W7-R1-1: the producer is attached as it is forked, so a withdrawal while it is presented interrupts it.
            const onForked = (fiber: Fiber.Fiber<string, UserStopped | RunError>) => openQuestions.attach(beside.key, fiber);
            yield* openBeside(openQuestions.scope, prompts.decisionPrompt, decisionDraft(heading, d.asks, d.options, within, pass), () => true, { offer: false, resolve: decisionAnswerOf, onAccepted, onForked });
            return;
          }
        }
      });

    type Outcome = ReviewEvent | { finished: LoopResult };
    /** Executes one command; the commands that yield an event return it. */
    const execute = (command: ReviewCommand, state: ReviewState): Effect.Effect<Outcome | null, RunError, Services> =>
      Effect.gen(function* () {
        switch (command.kind) {
          case "Say":
            // S21: a decision's loop says the analysis's progress instead of its cycles.
            if (command.status !== true || within === null) yield* ui.say(command.text);
            return null;
          case "Notify":
            yield* ui.notify(command.event);
            if (within !== null && command.event._tag === "RoundBegan") yield* analysisProgress(within, subject.question ?? null, command.event.round);
            return null;
          case "Converse":
            yield* store.converse(command.markdown);
            return null;
          case "RecordDecision":
            yield* store.appendDecision(command.decision);
            return null;
          case "RecordFeedback":
            yield* store.recordFeedback(id, command.round, command.text);
            return null;
          case "SaveReview":
            yield* store.saveReview(id, command.round, command.review);
            return null;
          case "SaveResponse":
            yield* store.saveResponse(id, command.round, command.response);
            if (subject.respond.after !== null) yield* subject.respond.after(command.response as R);
            yield* publishDocument;
            return null;
          case "SaveLog":
            yield* store.saveLog(id, command.log);
            return null;
          case "SaveRound":
            yield* store.saveRound(id, command.record);
            return null;
          case "Checkpoint":
            yield* store.checkpoint(command.point);
            return null;
          case "Halt":
            return yield* Effect.fail(command.error);
          case "Finish":
            return { finished: command.result };
          case "AskDecision":
            // Issue #243: Claude Code's own questions are the one ask of a loop that still waits.
            return { kind: "DecisionGiven", text: yield* askDecisionQuestion(decisionDraft(heading, command.asks, command.options, within, pass)) };
          case "OpenBeside":
            yield* openBesideQuestion(command.beside, state);
            return null;
          case "CloseBeside": {
            const handle = (yield* Ref.get(besides)).get(command.key);
            yield* Ref.update(besides, (m) => new Map([...m].filter(([k]) => k !== command.key)));
            if (handle !== undefined) yield* Fiber.interrupt(handle.fiber);
            return null;
          }
          case "AcknowledgeDisputes":
            yield* openQuestions.acknowledge(command.keys);
            return null;
          case "AwaitBoundary": {
            // The answers taken so far, each stored in the Ui's own take, so none is missed; nothing is waited for. At the
            // loop's final boundary the read closes acceptance in the same step (W2-R2-1): a later answer is refused.
            const finishing = state.step.name === "finishingAtBoundary";
            const read = yield* Ref.modify(loopAnswers, (l): readonly [ReadonlyMap<BesideKey, string>, LoopAnswers] => [l.answers, { accepting: l.accepting && !finishing, answers: new Map() }]);
            const answers: { key: string; text: string }[] = [...read].map(([key, text]) => ({ key, text }));
            yield* Ref.update(besides, (m) => new Map([...m].filter(([k]) => !read.has(k as BesideKey))));
            for (const a of yield* openQuestions.peek(yield* Ref.get(disputeKeys))) answers.push({ key: a.dispute.key, text: a.text });
            return { kind: "BoundaryReached", answers };
          }
          case "CallReviewer": {
            // Issue #300: after a batch made in place, the batch request alone, in a session of its own.
            const called: readonly PartThread[] =
              command.parts === "batch"
                ? yield* Effect.gen(function* () {
                    if (subject.batchPart === null) return yield* Effect.die(new Error(`${subject.heading} has no batch request`));
                    const p = yield* subject.batchPart(command.round, command.withoutReview);
                    return [{ part: p.part, prompt: p.prompt, shortened: p.shortened, key: prompts.reviewPartKey(p.part), session: yield* Ref.make(yield* newSession), inputs: yield* Ref.make<readonly (number | null)[]>([]) }];
                  })
                : parts;
            const threads: ReviewThread[] = [];
            for (const part of called) threads.push(command.parts === "batch" ? "new" : yield* roundThread(part, command.round));
            // Before the turn's guard takes its snapshot, so that it is not counted as a change during the turn.
            if (subject.prepare !== null) yield* subject.prepare;
            yield* publishDocument;
            // Issue #269: one note for every turn of the cycle, its repair turns (S14, withCycleNote) and a new thread's prompt included.
            const note = subject.reviewNote === null ? null : yield* subject.reviewNote(command.round, command.exempt);
            // Issue #252: every part at once, each in its own thread with its own guard and transport retry; a failure of
            // one interrupts the others.
            const replies = yield* Effect.forEach(
              called,
              (part, i) =>
                Effect.gen(function* () {
                  // Issue #276: once the loop fell back, a part still on Codex moves to the fallback before its round's
                  // first request, which is then the round's new-thread prompt; its repair turns stay on the session that
                  // produced the reply they repair.
                  const moved = (yield* Ref.get(fellBack)) && (yield* Ref.get(part.session)).agent === "codex";
                  if (moved) yield* toFallback(part, command.round, null);
                  // Issue #208: the previous response's unexplained change, which this review examines, follows the prompt.
                  const prompt = promptFor(part, command.round, moved ? "new" : threads[i]!, command.unexplained, command.unverified, note);
                  const call = (text: string, kind: ReviewCallKind) => reviewCall(part, text, command.round, command.unexplained, command.unverified, note, kind).pipe(Effect.map((reply) => reply.text));
                  const first = yield* call(prompt, "review");
                  // Issue #151: the review's validation with its repair turn in the part's thread, every reply saved first;
                  // issue #276: under the agent of the session that produced it.
                  const { value } = yield* decodeValidating(Ref.get(part.session).pipe(Effect.map((session) => session.agent)), reviewText, first, (r) => call(withCycleNote(r.prompt, note), "repair"), reviewValidation, rawSave(command.round, single ? "review" : { reviewPart: part.key }));
                  return { part, call, review: value };
                }),
              { concurrency: "unbounded" },
            );
            // Issue #252: a new id an earlier part of the cycle raised gets one collision repair turn in its part's thread.
            const logIds = new Set(state.current.startLog.map((e) => e.id as string));
            const used = new Set<string>();
            const merged: { key: string; review: (typeof replies)[number]["review"] }[] = [];
            for (const { part, call, review } of replies) {
              const collides = review.issues.some((i) => !logIds.has(i.id) && used.has(i.id));
              const repaired = collides
                ? (yield* decodeValidating(Ref.get(part.session).pipe(Effect.map((session) => session.agent)), reviewText, JSON.stringify(review), (r) => call(withCycleNote(r.prompt, note), "repair"), bothChecks(reviewValidation, partCollisionValidation(new Set(used), prompts.idForm(`${idPrefixOf(id)}${idNumber}`, command.round, part.part))), rawSave(command.round, { reviewPart: part.key }))).value
                : review;
              for (const i of repaired.issues) if (!logIds.has(i.id)) used.add(i.id);
              merged.push({ key: part.key, review: repaired });
            }
            const review = mergePartReviews(logIds, merged);
            return { kind: "ReviewDecoded", review, validated: yield* Effect.fromResult(validateReview(review)) };
          }
          case "CallPlanner": {
            // A read-only response cannot read the records, so they are in its prompt (decision Q1 of the stage-A task).
            // Issue #122 (G-R1-1): with requirements.md and user-decisions.md, read every round, since a decision taken at
            // a pause of the work review is appended between rounds.
            const records =
              typeof id === "object" && "work" in id && subject.respond.capability === "readOnly"
                ? { changes: yield* store.readChangeRecord(id.work), requirements: (yield* store.readContext()).requirements, decisions: yield* store.readUserDecisions() }
                : null;
            const context: RespondContext = { review: state.current.review!, log: state.log, records };
            const round = roundOf(state);
            // Issue #38: a round whose review raised a disputed point again asks first for a resolution of both concerns.
            const respondPrompt = subject.respond.prompt(store.root, command.round, context);
            const replay = yield* respondentFor(state);
            const withNote = (text: string) => (command.investigating.length === 0 ? text : `${text}\n\n${prompts.investigationNote(command.investigating)}`);
            const byPath = subject.respond.byPath;
            const fallback: Fallback | null =
              byPath === null
                ? null
                : {
                    prompt: withNote(byPath.prompt(store.root, command.round, context)),
                    capability: "readProject",
                    announce: (message) => {
                      const line = prompts.changeByPathLine(state.setup.phase, command.round, byPath.path(store.root), message);
                      return ui.say(line).pipe(Effect.andThen(store.converse(`${line}\n\n`)));
                    },
                  };
            const call = yield* onRespondent(planningCall(withNote(respondPrompt), subject.respond.schema, "planning", subject.respond.capability, round.after(yield* resolveValidation(subject.respond.validate)), rawSave(command.round, "response"), ASK, replay, fallback));
            yield* Ref.set(respondentChain, call.next);
            yield* Ref.set(respondedByPath, call.fellBack);
            return { kind: "ResponseDecoded", response: call.output, round: yield* round.of(call.output), costUsd: call.costUsd };
          }
          case "CallCorrective": {
            // Issue #30: the corrective turn, a Repair of its own in the same session, validated against the reply it
            // corrects and then by the subject's own validation; its raw reply is kept, and its output written.
            const previous = state.current.response!;
            const acceptedIds = state.current.round!.dispositions.filter((d) => d.action === "accepted" || d.action === "partially_accepted").map((d) => d.id);
            const round = roundOf(state);
            const validate = round.after(bothValidations(correctiveValidation<R>(previous, acceptedIds), yield* resolveValidation(subject.respond.validate)));
            const repair: Repair = { kind: "corrective", prompt: correctivePrompt(store.root, fileLabel, command.round, acceptedIds) };
            const call = yield* onRespondent(repairTurn(repair, subject.respond.schema, yield* answeringCapability, validate, rawSave(command.round, { corrective: command.attempt }), yield* Ref.get(respondentChain)));
            yield* Ref.set(respondentChain, call.next);
            yield* store.saveCorrection(id, command.round, command.attempt, call.reply);
            if (subject.respond.after !== null) yield* subject.respond.after(call.output);
            yield* publishDocument;
            return { kind: "CorrectionDecoded", response: call.output, round: yield* round.of(call.output), costUsd: call.costUsd };
          }
          case "CallInvestigation": {
            // Issue #38: the investigation turn, built as the corrective turn is: validated against the reply it follows,
            // then by the subject's own validation and the round's, its raw reply kept and its output written.
            const previous = state.current.response!;
            const round = roundOf(state);
            const validate = round.after(bothValidations(investigationValidation<R>(previous, command.ids), yield* resolveValidation(subject.respond.validate)));
            const repair: Repair = { kind: "investigation", prompt: prompts.investigationPrompt(store.root, fileLabel, command.round, command.ids) };
            const call = yield* onRespondent(repairTurn(repair, subject.respond.schema, yield* answeringCapability, validate, rawSave(command.round, { investigation: command.attempt }), yield* Ref.get(respondentChain)));
            yield* Ref.set(respondentChain, call.next);
            yield* store.saveInvestigation(id, command.round, command.attempt, call.reply);
            if (subject.respond.after !== null) yield* subject.respond.after(call.output);
            yield* publishDocument;
            return { kind: "InvestigationDecoded", response: call.output, round: yield* round.of(call.output), costUsd: call.costUsd };
          }
          case "ApplyDecisions": {
            const applied = yield* onRespondent(applyDecisions(subject as Subject<PlannerResponse, D>));
            yield* publishDocument;
            // Issue #309: the applied document's texts, against which the loop judges the recorded corrections.
            return { kind: "DecisionsApplied", appliedTexts: appliedTextsOf(subject as Subject<PlannerResponse, D>, applied) };
          }
          case "Amend":
            if (subject.amend !== null) yield* subject.amend(state.current.review!, state.current.response as R, command.round);
            yield* publishDocument;
            return { kind: "Amended" };
          case "AmendRecords":
            // Issue #267: only a collecting subject collects, and only the work subject collects and amends its records.
            if (subject.amendRecords === null) return yield* Effect.die(new Error(`${subject.heading} cannot amend the run's records`));
            yield* subject.amendRecords(command.round, command.issues);
            yield* afterBatchRecord(command.round);
            return { kind: "RecordsAmended" };
          case "CorrectInPlace": {
            // Issue #269: only the work subject makes its corrections in place.
            if (subject.correctInPlace === null) return yield* Effect.die(new Error(`${subject.heading} cannot make corrections in place`));
            const outcomes = yield* subject.correctInPlace(command.round, command.issues);
            yield* afterBatchRecord(command.round);
            return { kind: "CorrectedInPlace", outcomes };
          }
          case "ObserveFile":
            return { kind: "FileObserved", ...(yield* store.observeFile(id)) };
        }
      });

    const interpret = (transition: Transition): Effect.Effect<LoopEnd, RunError, Services> =>
      Effect.gen(function* () {
        for (const command of transition.commands) {
          const outcome = yield* execute(command, transition.state);
          if (outcome === null) continue;
          if ("finished" in outcome) return { result: outcome.finished, round: transition.state.round, made: exemptOf(transition.state.collected), pending: pendingListOf(transition.state.collected) };
          const next = advance(transition.state, outcome);
          // P3-R1-1: a final boundary whose answers resume the loop reopens acceptance for the rounds that follow, a batch
          // of corrections made in place included, since the next cycle reviews it (issue #269); one that finishes or halts
          // keeps it closed, so a late answer to the loop's own questions is refused as one after the loop's end is (W2-R2-S9-1).
          if (transition.state.step.name === "finishingAtBoundary" && next.commands.some(resumesReview))
            yield* Ref.update(loopAnswers, (l) => ({ ...l, accepting: true }));
          return yield* interpret(next);
        }
        return yield* Effect.die(new Error("the review loop ended a batch without an event"));
      });

    const setup: ReviewSetup = { subject: id, heading, fileLabel, dirName: subjectDir(id), phase, idNumber, proceed: subject.proceed, hasAmend: subject.amend !== null, onAcceptance: subject.onAcceptance, leaveOnDecision: subject.leaveOnDecision, onUnchanged: subject.onUnchanged, disputesSettledBy: subject.disputesSettledBy, maxRounds: config.maxRounds, maxIdleRounds: config.maxIdleRounds, countMinor: config.countMinor };
    const begun = yield* store.observeFile(id);
    return yield* interpret(advance(initialState(setup, config, continueFrom, unverified), { kind: "Begin", hash: begun.hash, text: begun.text, log: yield* store.loadLog(id) })).pipe(
      // W2-R2-1: however the loop ends, no answer is accepted once it has, before its scope cancels its questions.
      Effect.ensuring(Ref.update(loopAnswers, (l) => ({ ...l, accepting: false }))),
    );
  }));
