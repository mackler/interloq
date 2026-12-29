// The amendment of a rule that failed to prevent a run's recurring corrections (issue #296): drafted by Claude Code in a
// session of its own, reviewed by Codex in rounds, and filed as an issue of Interloq's own repository, reconciled by its
// marker; an Effect module over the run's services and the filing port. Nothing in the run changes: every failure but
// the developer's stop is an outcome, said and written, and the run's ending is the caller's, unchanged.
import { Cause, Effect, Option, Ref, Result } from "effect";
import { amendmentIssueOf, type AmendmentIssue, amendmentValidationWith, logEntryTexts, type Quoter, quoterOf, recordSourceTexts, type RecurringCorrections, type StandingObjection } from "./amendment.ts";
import { pathOf, recordPath, type RunRoot } from "./artifacts.ts";
import { defectMessage, describe, type RunError, type ServerFault, trackerFailureText, type UserStopped } from "./errors.ts";
import * as prompts from "./prompts.ts";
import { planningCall, reviewLoop, type LoopEnd } from "./review.ts";
import { ASK } from "./retry.ts";
import * as S from "./schema.ts";
import { OpenQuestions, Planner, type RuleIssuesShape, type Services, Store, type StoreError, Ui } from "./services.ts";
import { UNCHANGED } from "./sessionReplay.ts";
import { amendmentSubject } from "./subjects.ts";
import { appendUserDecision } from "./issueLog.ts";
import type { Answered, Withdrawn } from "./openDisputes.ts";
import { renderDecision } from "./render.ts";
import type { DecisionEvent } from "./reviewState.ts";
import { ISSUES_TOKEN_VARIABLE } from "./trackerConfig.ts";
import { fileIssueWithRetry, type FilingOutcome, runTrackerEnv, unattendedTrackerEnv } from "./trackerRetry.ts";

/** What became of the amendment: a filing's outcome, no token to file with, or a drafting or a filing that failed. */
export type AmendmentOutcome =
  | FilingOutcome
  | Readonly<{ _tag: "NoToken" }>
  /** Code review 2 (W2-R2-1): in another project, records that could not be read, so nothing is filed. */
  | Readonly<{ _tag: "Unprotected"; unreadable: readonly string[] }>
  | Readonly<{ _tag: "DraftFailed"; text: string }> | Readonly<{ _tag: "FilingFailed"; text: string }>;

/**
 * `phase`: the run's last phase, in which the verdict stood (code review 1, W1-R1-3-8). `buildQuoter`, a test's seam
 * (code review 6, W6-R1-7-1): how the one quotation index of the amendment is built, `quoterOf` where absent; no live
 * caller sets it.
 */
export type AmendmentInput = Readonly<{ recurring: RecurringCorrections; root: RunRoot; interloqRoot: string; own: boolean; phase: number; buildQuoter?: (sources: readonly string[]) => Quoter }>;

/** A filing's failure other than the developer's stop, as the outcome FilingFailed; the stop is none, so the caller fails with it. */
export const filingFailureOutcome = (error: RunError): Option.Option<AmendmentOutcome> => (error._tag === "UserStopped" ? Option.none() : Option.some({ _tag: "FilingFailed", text: describe(error) }));

/**
 * Code review 2 (W2-R2-3-1, W2-R2-2): how the amendment's race ended where it did not return an outcome: the
 * developer's stop, the server's fault, a defect of Interloq, or another typed failure (a producer's, carried by quitted).
 */
export type AmendmentExit = Readonly<{ _tag: "Stopped" }> | Readonly<{ _tag: "Faulted"; error: ServerFault }> | Readonly<{ _tag: "Defect"; message: string }> | Readonly<{ _tag: "Failed"; text: string }>;
export const amendmentExitOf = (cause: Cause.Cause<RunError>): AmendmentExit => {
  const error = Cause.findErrorOption(cause);
  if (Option.isSome(error)) {
    if (error.value._tag === "UserStopped") return { _tag: "Stopped" };
    if (error.value._tag === "ServerFault") return { _tag: "Faulted", error: error.value };
    return { _tag: "Failed", text: describe(error.value) };
  }
  return Cause.hasInterruptsOnly(cause) ? { _tag: "Stopped" } : { _tag: "Defect", message: defectMessage(Cause.squash(cause)) };
};

/** The draft failed: anything but the developer's stop, during the drafting or the review. */
type DraftFailed = Readonly<{ _tag: "AmendmentDraftFailed"; text: string }>;
const draftFailed = (text: string): DraftFailed => ({ _tag: "AmendmentDraftFailed", text });

/** The project's records an issue may not quote, and each source whose read failed. */
type ProjectSources = Readonly<{ texts: readonly string[]; unreadable: readonly string[] }>;

/**
 * The project's records a run of another project may not quote (requirements Q3), each read on its own: the
 * requirements, the plan's stage titles, step labels and step texts (code review 3, W3-R2-1), every text of the code
 * reviews' log, and every record of the run's code reviews and executions and reviewer-feedback.md through
 * `recordSourceTexts` (code reviews 2 and 3, W2-R2-1, W3-R3-1), and since code review 4 (W4-R3-9-1) the other issue
 * logs, the plan-phase and refinement subjects' records, the suite runs' logs, records and counts files,
 * invalid-replies/ and user-decisions.md as it stands before the drafting call; conversation.md is not one, its project
 * text being in the records it renders. An absent record contributes nothing; one whose read
 * failed is named in `unreadable`, and never takes another with it (code review 1, W1-R1-3-9).
 */
const projectSources: Effect.Effect<ProjectSources, never, Store> = Effect.gen(function* () {
  const store = yield* Store;
  const read = <A>(name: string, effect: Effect.Effect<A, StoreError>) => Effect.map(Effect.result(effect), (r) => (Result.isSuccess(r) ? { value: r.success, unreadable: [] } : { value: null, unreadable: [name] }));
  const requirements = yield* read("requirements.md", store.readRequirementsText());
  const plan = yield* read(pathOf({ kind: "planFile" }), store.loadPlan());
  const log = yield* read(pathOf({ kind: "log", subject: { work: 1 } }), store.loadLog({ work: 1 }));
  const changes = yield* read("work-review-<k>/", store.readRecordSources());
  const steps = plan.value === null ? [] : Option.match(plan.value, { onNone: () => [], onSome: (p) => p.stages.flatMap((stage) => [stage.title, ...stage.steps.flatMap((step) => [step.label, step.text])]) });
  const records = changes.value ?? [];
  return {
    texts: [...(requirements.value === null ? [] : [requirements.value]), ...steps, ...(log.value ?? []).flatMap(logEntryTexts), ...recordSourceTexts(records)],
    unreadable: [...requirements.unreadable, ...plan.unreadable, ...log.unreadable, ...changes.unreadable, ...records.flatMap((r) => (r.text === null ? [r.path] : []))],
  };
});

/**
 * The last review entry of an id, superseded or not: a later review entry supersedes it by being later, and the
 * developer's decision, recorded before the objection is read, leaves it last (code review 2, W2-R1-1).
 */
const reviewEntryOf = (log: readonly S.LogEntry[], id: string) => log.filter((e) => e.id === id && e.source === "review").at(-1);

/** Whether the developer decided an entry's id after it: a user entry of the same id later in the log (code review 3, W3-R2-7-1). */
const decidedAfter = (log: readonly S.LogEntry[], entry: S.LogEntry): boolean => log.slice(log.indexOf(entry) + 1).some((e) => e.source === "user" && e.id === entry.id);

/**
 * Each objection of the reviewer still standing, from the disputes withdrawn and, after a Proceed, the last review's
 * entries the developer has not decided since.
 */
const standingOf = (log: readonly S.LogEntry[], disputes: readonly Readonly<{ id: string | null; reviewer: string; planner: string; answer: string | null }>[], end: LoopEnd): readonly StandingObjection[] => {
  const objection = (id: string, reviewer: string, planner: string, answer: string | null): StandingObjection => {
    const entry = reviewEntryOf(log, id);
    const r = entry?.source === "review" ? entry.reviewer_position : null;
    const p = entry?.source === "review" ? entry.planner_position : null;
    return { id, concern: r?.concern ?? reviewer, remedy: r?.remedy ?? "", plannerConcern: p?.concern ?? planner, plannerRemedy: p?.remedy ?? "", answer };
  };
  const fromDisputes = disputes.map((d) => objection(d.id ?? "", d.reviewer, d.planner, d.answer));
  const named = new Set(fromDisputes.map((o) => o.id));
  const afterProceed =
    end.result === "proceed"
      ? log.flatMap((e) => (e.source === "review" && reviewEntryOf(log, e.id) === e && !decidedAfter(log, e) && e.round === end.round && e.action !== "accepted" && !named.has(e.id) ? [objection(e.id, e.problem, e.rationale, null)] : []))
      : [];
  return [...fromDisputes, ...afterProceed];
};

/** Where an answer taken after the review is written: user-decisions.md, conversation.md and the amendment's log. */
type Destination = "record" | "transcript" | "log";
type Collected = Readonly<{ batch: Withdrawn; written: readonly Readonly<{ index: number; destination: Destination }>[] }>;

/**
 * Code review 1 of issue #296 (W1-R1-1, W1-R1-3-4, W1-R1-3-5): the amendment's disputes withdrawn once and each answer
 * the page accepted recorded, as not applied, on every exit of the phase. `collect` withdraws the disputes and keeps the
 * batch in one uninterruptible step, and returns the kept batch afterwards, so it never withdraws twice; `record`
 * attempts each write not yet made, each with its progress in one uninterruptible region, and reconciles a write that
 * failed by reading what it writes, so a write that landed is never made again. It returns the first failure, if any.
 */
const answersRecorder = Effect.gen(function* () {
  const store = yield* Store;
  const openQuestions = yield* OpenQuestions;
  const collected = yield* Ref.make<Collected | null>(null);
  const collect: Effect.Effect<Withdrawn> = Effect.flatMap(Ref.get(collected), (c) =>
    c !== null ? Effect.succeed(c.batch) : Effect.uninterruptible(Effect.tap(openQuestions.withdrawWhere("amendment"), (batch) => Ref.set(collected, { batch, written: [] }))),
  );
  const isWritten = (index: number, destination: Destination) => Effect.map(Ref.get(collected), (c) => c !== null && c.written.some((w) => w.index === index && w.destination === destination));
  const mark = (index: number, destination: Destination) => Ref.update(collected, (c) => (c === null ? c : { ...c, written: [...c.written, { index, destination }] }));
  /** One write and its progress, uninterruptibly; a failed write counts as made where `landed` finds it. */
  const attempt = (index: number, destination: Destination, write: Effect.Effect<void, StoreError>, landed: Effect.Effect<boolean>): Effect.Effect<StoreError | null> =>
    Effect.uninterruptible(
      Effect.flatMap(Effect.result(write), (r): Effect.Effect<StoreError | null> =>
        Result.isSuccess(r) ? Effect.as(mark(index, destination), null) : Effect.flatMap(landed, (yes) => (yes ? Effect.as(mark(index, destination), null) : Effect.succeed(r.failure))),
      ),
    );
  /**
   * Code review 2 (W1-R1-1): each destination the loop's own boundary already wrote, unannotated, counts as written, so
   * the cleanup writes only what the loop did not. The texts compared are the loop's own (`renderDecision` writes no round).
   */
  const loopRecorded = (a: Answered, index: number): Effect.Effect<void> =>
    Effect.gen(function* () {
      const lines = renderDecision({ subject: a.dispute.recordSubject, id: a.dispute.id, decision: a.text, phase: a.dispute.phase, round: a.dispute.round });
      if ((yield* Effect.orElseSucceed(store.readUserDecisions(), () => "")).includes(lines.record)) yield* mark(index, "record");
      if ((yield* Effect.orElseSucceed(store.readConversation(), () => "")).includes(lines.conversation)) yield* mark(index, "transcript");
      const id = a.dispute.id;
      if (id !== null && (yield* Effect.orElseSucceed(store.loadLog(a.dispute.subject), () => [])).some((e) => e.source === "user" && e.id === id && e.rationale === a.text)) yield* mark(index, "log");
    });
  const count = (line: string) => Effect.match(store.readConversation(), { onFailure: () => null, onSuccess: (text) => text.split(line).length - 1 });
  const one = (a: Answered, index: number): Effect.Effect<readonly StoreError[]> =>
    Effect.gen(function* () {
      const decision = `${a.text} ${prompts.AMENDMENT_ANSWER_NOT_APPLIED}`;
      const event: DecisionEvent = { subject: a.dispute.recordSubject, id: a.dispute.id, decision, phase: a.dispute.phase, round: a.dispute.round };
      const lines = renderDecision(event);
      const record = (yield* isWritten(index, "record"))
        ? null
        : yield* attempt(index, "record", store.appendDecisionRecord(event), Effect.map(Effect.orElseSucceed(store.readUserDecisions(), () => ""), (text) => text.includes(lines.record)));
      const transcript =
        !(yield* isWritten(index, "record")) || (yield* isWritten(index, "transcript"))
          ? null
          : yield* Effect.uninterruptible(
              Effect.flatMap(count(lines.conversation), (before) => attempt(index, "transcript", store.converse(lines.conversation), Effect.map(count(lines.conversation), (after) => before !== null && after !== null && after > before))),
            );
      const id = a.dispute.id;
      const log =
        id === null || (yield* isWritten(index, "log"))
          ? null
          : yield* attempt(
              index,
              "log",
              Effect.flatMap(store.loadLog(a.dispute.subject), (entries) =>
                entries.some((e) => e.source === "user" && e.id === id && e.rationale === decision) ? Effect.void : store.saveLog(a.dispute.subject, appendUserDecision(entries, id, decision, a.dispute.phase, a.dispute.round)),
              ),
              Effect.succeed(false),
            );
      return [record, transcript, log].filter((e): e is StoreError => e !== null);
    });
  const checked = yield* Ref.make(false);
  /** The loop's own records found once, before the cleanup's first write. */
  const reconcile = (batch: Withdrawn) => Effect.uninterruptible(Effect.flatMap(Ref.getAndSet(checked, true), (done) => (done ? Effect.void : Effect.forEach(batch.answered, loopRecorded, { discard: true }))));
  const record: Effect.Effect<StoreError | null> = Effect.flatMap(collect, (batch) => Effect.andThen(reconcile(batch), Effect.map(Effect.forEach(batch.answered, one), (failures) => failures.flat()[0] ?? null)));
  return { collect, record };
});

/** The issue's title and body as amendment/unfiled.md holds them. */
const unfiledText = (issue: AmendmentIssue): string => `# ${issue.title}\n\n${issue.body}\n`;

export const amendFailedRule = (input: AmendmentInput, issues: Option.Option<RuleIssuesShape>): Effect.Effect<AmendmentOutcome, UserStopped, Services> =>
  Effect.gen(function* () {
    const store = yield* Store;
    const ui = yield* Ui;
    /** One of the phase's own lines: said on the page, and written where conversation.md takes it, its failure ignored. */
    const line = (text: string) => Effect.andThen(ui.say(text), Effect.ignore(store.converse(`${text}\n\n`)));
    const draftPath = recordPath(input.root, { kind: "amendmentDraft" });
    const unfiledPath = recordPath(input.root, { kind: "amendmentUnfiled" });
    const phase = input.phase;
    const failed = (e: RunError | DraftFailed): Effect.Effect<never, UserStopped | DraftFailed> => (e._tag === "UserStopped" ? Effect.fail(e) : Effect.fail(e._tag === "AmendmentDraftFailed" ? e : draftFailed(describe(e))));

    const answers = yield* answersRecorder;
    const drafted = yield* Effect.result(
      Effect.gen(function* () {
        const read = input.own ? null : yield* projectSources;
        const sources = read === null ? null : read.texts;
        const quotes = sources === null ? null : (input.buildQuoter ?? quoterOf)(sources);
        yield* line(prompts.amendmentDraftingLine);
        const planner = yield* (yield* Planner).fresh;
        return yield* Effect.gen(function* () {
          const call = yield* planningCall(prompts.amendmentDraftPrompt(input.root, input.recurring, input.interloqRoot, input.own), S.AmendmentReply, "planning", "readRules", amendmentValidationWith<S.AmendmentReply>(quotes), null, ASK, UNCHANGED);
          yield* store.saveAmendmentDraft(call.output.draft);
          const end = yield* reviewLoop(amendmentSubject(phase, input.own, quotes, input.interloqRoot));
          const withdrawn = yield* answers.collect;
          // Each answer taken is recorded before its entry is turned into an objection, marked as not applied to the draft.
          const unrecorded = yield* answers.record;
          if (unrecorded !== null) return yield* Effect.fail(unrecorded);
          const log = yield* store.loadLog("amendment");
          const disputes = [...withdrawn.withdrawn.map((d) => ({ id: d.id, reviewer: d.reviewer, planner: d.planner, answer: null })), ...withdrawn.answered.map((a) => ({ id: a.dispute.id, reviewer: a.dispute.reviewer, planner: a.dispute.planner, answer: a.text }))];
          const standing = standingOf(log, disputes, end);
          const draft = yield* store.loadAmendmentDraft();
          return { unreadable: read?.unreadable ?? [], issue: amendmentIssueOf({ root: input.root, draft, recurring: input.recurring, own: input.own, sources: sources ?? [], agreed: end.result === "converged" && disputes.length === 0, standing }) };
        }).pipe(Effect.provideService(Planner, planner));
        // On every exit, a failure, a defect, Stop task and a q answer included: the disputes closed, the answers recorded.
      }).pipe(Effect.onExit(() => Effect.asVoid(answers.record)), Effect.catch(failed)),
    );
    if (drafted._tag === "Failure") {
      if (drafted.failure._tag === "UserStopped") return yield* Effect.fail(drafted.failure);
      yield* line(prompts.amendmentHaltedLine(draftPath, drafted.failure.text));
      yield* Effect.ignore(store.saveAmendmentFiling({ outcome: "DraftFailed", number: null, url: null, reason: drafted.failure.text }));
      return { _tag: "DraftFailed", text: drafted.failure.text } as const;
    }
    const { issue, unreadable } = drafted.success;

    /** Where the issue's text stands where it was not filed or not confirmed. */
    const saveUnfiled = Effect.map(Effect.result(store.saveUnfiledAmendment(unfiledText(issue))), (r): prompts.UnfiledAt => (r._tag === "Success" ? { _tag: "Saved", path: unfiledPath } : { _tag: "NotSaved", draftPath }));
    const outcome: AmendmentOutcome = unreadable.length > 0 ? { _tag: "Unprotected", unreadable } : yield* Option.match(issues, {
      onNone: () => Effect.succeed<AmendmentOutcome>({ _tag: "NoToken" }),
      onSome: (shape) =>
        Effect.flatMap(runTrackerEnv, (env) => fileIssueWithRetry(shape, issue, unattendedTrackerEnv(env))).pipe(
          Effect.catch((e: RunError) => Option.match(filingFailureOutcome(e), { onNone: () => Effect.fail(e as UserStopped), onSome: (o) => Effect.succeed(o) })),
        ),
    });
    const record = (number: number | null, url: string | null, reason: string | null) => Effect.result(store.saveAmendmentFiling({ outcome: outcome._tag, number, url, reason }));
    switch (outcome._tag) {
      case "Filed":
      case "AlreadyFiled": {
        const saved = yield* record(outcome.issue.number, outcome.issue.url, null);
        const said = outcome._tag === "Filed" ? prompts.amendmentFiledLine(outcome.issue.number, outcome.issue.url) : prompts.amendmentAlreadyFiledLine(outcome.issue.number);
        yield* line(saved._tag === "Success" ? said : `${said} ${prompts.amendmentRecordFailedNote}`);
        break;
      }
      case "NoToken": {
        const at = yield* saveUnfiled;
        yield* record(null, null, prompts.amendmentNoTokenReason(ISSUES_TOKEN_VARIABLE));
        yield* line(prompts.amendmentNotFiledLine(at, prompts.amendmentNoTokenReason(ISSUES_TOKEN_VARIABLE)));
        break;
      }
      case "NotFiled": {
        const at = yield* saveUnfiled;
        const reason = trackerFailureText(outcome.error);
        yield* record(null, null, reason);
        yield* line(prompts.amendmentNotFiledLine(at, reason));
        break;
      }
      case "Unconfirmed":
      case "FilingFailed": {
        const at = yield* saveUnfiled;
        yield* record(null, null, outcome._tag === "FilingFailed" ? outcome.text : trackerFailureText(outcome.error));
        yield* line(prompts.amendmentUnconfirmedLine(at));
        break;
      }
      case "Unprotected": {
        const at = yield* saveUnfiled;
        yield* record(null, null, outcome.unreadable.join(", "));
        yield* line(prompts.amendmentUnprotectedLine(at, outcome.unreadable));
        break;
      }
      case "DraftFailed":
        break;
    }
    return outcome;
  });
