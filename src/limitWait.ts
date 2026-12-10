// The one wait for a refusal for a limit, for every agent (issue #251), an Effect over the Ui, the Store and the Clock:
// planned by planLimitWait from the refusal's reset (issues #68 and #170), recorded when it begins and when it ends
// (issue #179), endable early (issue #215), the refusal's own text said first (issue #233). It reads the agent only as
// data to put on its events, records and lines, and compares no agent by name, so adding an agent changes nothing here.
import { Clock, Effect, Exit, Ref } from "effect";
import type { UsageLimited, UserStopped } from "./errors.ts";
import { type LimitWaitState, planLimitWait, refusalUrlOf } from "./limitReset.ts";
import type { RefusalRun } from "./refusalRun.ts";
import * as prompts from "./prompts.ts";
import { Store, type StoreError, type StoreShape, Ui, type UiShape, type WaitRecordKey } from "./services.ts";
import type { LimitWait, LimitWaitBegan } from "./usage.ts";

/** How a wait of the retry loop ended: it ran its course with its value, or the open exhaustion question was answered (issue #243). */
export type WaitOutcome<W> = Readonly<{ _tag: "Waited"; value: W }> | Readonly<{ _tag: "Answered" }>;
export const ANSWERED: Readonly<{ _tag: "Answered" }> = { _tag: "Answered" };
/** The loop's runner of a wait, which also ends it when the open exhaustion question is answered. */
export type ObservedWait = <W, WE>(wait: Effect.Effect<W, WE>) => Effect.Effect<WaitOutcome<W>, WE | UserStopped>;

/** A line said on the page and written to conversation.md. */
export const sayAndWrite = (ui: UiShape, store: StoreShape) => (text: string): Effect.Effect<void, StoreError> =>
  ui.say(text).pipe(Effect.andThen(store.converse(`${text}\n\n`)));
/** Issue #215: the developer ended a wait early: the event, and the line said and written. */
export const reportEarlyEnd = (ui: UiShape, store: StoreShape) => (wait: number, subject: prompts.WaitSubject): Effect.Effect<void, StoreError> =>
  ui.notify({ _tag: "WaitEndedEarly", wait }).pipe(Effect.andThen(sayAndWrite(ui, store)(prompts.waitEndedLine(subject))));

/**
 * Waits out one refusal for a limit, for as long as planLimitWait decides from its reset, and returns what the call's
 * next refusal is planned from and whether the open exhaustion question ended the wait. The wait is recorded when it
 * begins (its start, scheduled end and basis, so that a process killed during it leaves the record) and as actually
 * spent when it ends, an interrupted one included, before the program prints the summary. Only a stated reset's end is
 * said to lift the limit; nothing written when the wait begins claims it.
 */
export const waitOutLimit = (
  error: UsageLimited,
  purpose: string,
  state: LimitWaitState,
  observedWait: ObservedWait,
  run: RefusalRun,
): Effect.Effect<Readonly<{ next: LimitWaitState; answered: boolean; run: RefusalRun | null }>, UserStopped | StoreError, Ui | Store> =>
  Effect.gen(function* () {
    const ui = yield* Ui;
    const store = yield* Store;
    const say = sayAndWrite(ui, store);
    const { agent, limitType } = error;
    // Issue #264: only a run's first refusal writes its lines; a later one is said, and written as the run's one line.
    const first = run.count === 1;
    const sayFirst = (text: string) => (first ? say(text) : ui.say(text));
    /** The run's aggregate entry in conversation.md; a later refusal's line replaces it in place (W4-R2-1). */
    const entry = yield* Ref.make(run.entry);
    const fromMs = yield* Clock.currentTimeMillis;
    const { basis, untilMs, next } = planLimitWait(error.reset, fromMs, state);
    const ranOut = basis.kind === "reset" ? "lifted" : "elapsed";
    const began: LimitWaitBegan = { agent, limitType, basis: basis.kind, fromMs, untilMs };
    const record = (key: WaitRecordKey, outcome: LimitWait["outcome"]) => Clock.currentTimeMillis.pipe(Effect.flatMap((endedMs) => store.recordLimitWait(key, { ...began, endedMs, outcome })));
    // Issue #215: the developer may end the wait early; it is recorded as `ended`, and nothing says the limit lifted.
    /**
     * Issue #264 (W2-R1-S4-3): the wait's lines. A run's first refusal says and writes the refusal's own text (issues #233
     * and #251; a wait with no end read quotes it in its own line, so it is said once) and the wait line; a later one
     * says the run's one line and writes it in place of the one it last wrote. It runs inside the step that publishes the
     * wait (below), so an answer or Stop task never leaves the page told a line conversation.md lacks (W2-R1-1, W3-R4-1).
     */
    // W3-R4-1 and W4-R1-S34-1: the announcement runs inside the one uninterruptible step that publishes the wait (below).
    const announce: Effect.Effect<void, StoreError> = first
      ? (!prompts.waitLineQuotesRefusal(basis) ? say(prompts.limitRefusalLine(agent, error.message)) : Effect.void).pipe(
          Effect.andThen(say(prompts.usageLimitWaitLine(agent, limitType, basis, untilMs, error.message))),
        )
      : Effect.gen(function* () {
          const line = prompts.limitRefusalsLine(agent, limitType, run.count, run.firstMs, run.latestMs, untilMs);
          yield* ui.say(line);
          yield* Ref.set(entry, yield* store.converseEntry(yield* Ref.get(entry), `${line}\n\n`));
        });
    /** Whether the wait was published: its begin event, its whole announcement and its begin record, as one step. */
    const published = yield* Ref.make(false);
    const observed = yield* observedWait(Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* ui.openWait;
        // Issue #264 (W2-R3-1, W3-R4-1, W4-R1-S34-1): the begin event, the whole announcement, the begin record and the
        // attachment of the end event and of the store's end record are one uninterruptible step; only the sleep and an
        // early end's lines are restored. An interruption before the step publishes nothing of the refusal; once the
        // begin event is published, every exit notifies this wait's end, and the page removes exactly this wait.
        return yield* Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* () {
            yield* ui.notify({ _tag: "UsageLimitWaiting", agent, purpose, limitType, basis, fromMs, untilMs, wait: handle.id, refusalUrl: refusalUrlOf(error.message), refusals: run.count, firstRefusalMs: run.firstMs, latestRefusalMs: run.latestMs });
            yield* announce;
            const key = yield* store.recordLimitWaitBegan(began);
            yield* Ref.set(published, true);
            const end = yield* restore(handle.sleepUntil(untilMs)).pipe(Effect.onExit((exit) => record(key, Exit.isSuccess(exit) ? (exit.value === "endedEarly" ? "ended" : ranOut) : "interrupted")));
            if (end === "endedEarly") yield* restore(reportEarlyEnd(ui, store)(handle.id, { kind: "usageLimit", agent, limitType }));
            return end;
          }).pipe(Effect.onExit(() => ui.notify({ _tag: "UsageLimitWaitEnded", wait: handle.id }))),
        );
      }),
    ));
    // An answer that ended the wait interrupted its sleep, which the finalizer recorded as interrupted; nothing says the
    // limit lifted, and the caller reads the answer before the next attempt.
    const after: RefusalRun = { ...run, entry: yield* Ref.get(entry) };
    // A run's first refusal of which nothing was published is not counted: the next refusal of the limit is a run's first
    // and announces itself whole, planned as if this one had not been made.
    if (first && !(yield* Ref.get(published))) return { next: state, answered: observed._tag === "Answered", run: null };
    if (observed._tag === "Answered") return { next, answered: true, run: after };
    // A wait the developer ended was said above, and never said to lift the limit; a refusal after it is planned from
    // `next`, as any refusal is.
    const end = observed.value;
    if (end === "ranOut" && basis.kind === "reset") {
      const waitedMs = (yield* Clock.currentTimeMillis) - fromMs;
      yield* ui.notify({ _tag: "UsageLimitLifted", agent, limitType, waitedMs });
      yield* sayFirst(prompts.usageLimitLiftedLine(agent, limitType, waitedMs));
    } else if (end === "ranOut") yield* sayFirst(prompts.usageLimitTryingAgainLine(agent, limitType));
    return { next, answered: false, run: after };
  });
