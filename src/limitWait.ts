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
): Effect.Effect<Readonly<{ next: LimitWaitState; answered: boolean; run: RefusalRun }>, UserStopped | StoreError, Ui | Store> =>
  Effect.gen(function* () {
    const ui = yield* Ui;
    const store = yield* Store;
    const say = sayAndWrite(ui, store);
    const { agent, limitType } = error;
    // Issue #264: only a run's first refusal writes its lines; a later one is said, and written as the run's one line.
    const first = run.count === 1;
    const sayFirst = (text: string) => (first ? say(text) : ui.say(text));
    /** The run's one line, last written; a later refusal's line replaces it in place. */
    const written = yield* Ref.make(run.written);
    const fromMs = yield* Clock.currentTimeMillis;
    const { basis, untilMs, next } = planLimitWait(error.reset, fromMs, state);
    const ranOut = basis.kind === "reset" ? "lifted" : "elapsed";
    const began: LimitWaitBegan = { agent, limitType, basis: basis.kind, fromMs, untilMs };
    const record = (key: WaitRecordKey, outcome: LimitWait["outcome"]) => Clock.currentTimeMillis.pipe(Effect.flatMap((endedMs) => store.recordLimitWait(key, { ...began, endedMs, outcome })));
    // Issue #215: the developer may end the wait early; it is recorded as `ended`, and nothing says the limit lifted.
    /**
     * Issue #264 (W2-R1-S4-3): the wait's lines. A run's first refusal says and writes the refusal's own text (issues #233
     * and #251; a wait with no end read quotes it in its own line, so it is said once) and the wait line; a later one
     * says the run's one line and writes it in place of the one it last wrote. The replacement and the remembered line
     * are one uninterruptible step (W2-R1-1), so an answer or Stop task never leaves them disagreeing.
     */
    const announce: Effect.Effect<void, StoreError> = first
      ? (!prompts.waitLineQuotesRefusal(basis) ? say(prompts.limitRefusalLine(agent, error.message)) : Effect.void).pipe(
          Effect.andThen(say(prompts.usageLimitWaitLine(agent, limitType, basis, untilMs, error.message))),
        )
      : Effect.gen(function* () {
          const line = prompts.limitRefusalsLine(agent, limitType, run.count, run.firstMs, run.latestMs, untilMs);
          yield* ui.say(line);
          yield* Effect.uninterruptible(
            Ref.get(written).pipe(
              Effect.flatMap((previous) => store.converseReplacing(previous === null ? null : `${previous}\n\n`, `${line}\n\n`)),
              Effect.andThen(Ref.set(written, line)),
            ),
          );
        });
    const observed = yield* observedWait(Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* ui.openWait;
        // Issue #264 (W2-R3-1): the begin event and the attachment of the end event are one uninterruptible step, so every
        // exit after the begin event, an interruption of the announcement included, notifies this wait's end, after the
        // store's end record wherever the sleep was reached. The page removes exactly this wait, while others go on.
        return yield* Effect.uninterruptibleMask((restoreOuter) =>
          ui.notify({ _tag: "UsageLimitWaiting", agent, purpose, limitType, basis, fromMs, untilMs, wait: handle.id, refusalUrl: refusalUrlOf(error.message) }).pipe(
            Effect.andThen(
              restoreOuter(
                Effect.gen(function* () {
                  yield* announce;
                  // One uninterruptible step from the begin record to the finalizer's attachment, so that an interruption
                  // between them takes effect only in the sleep, and the finalizer always removes the checkpoint's note.
                  const end = yield* Effect.uninterruptibleMask((restore) =>
                    store.recordLimitWaitBegan(began).pipe(
                      Effect.flatMap((key) => restore(handle.sleepUntil(untilMs)).pipe(Effect.onExit((exit) => record(key, Exit.isSuccess(exit) ? (exit.value === "endedEarly" ? "ended" : ranOut) : "interrupted")))),
                    ),
                  );
                  if (end === "endedEarly") yield* reportEarlyEnd(ui, store)(handle.id, { kind: "usageLimit", agent, limitType });
                  return end;
                }),
              ).pipe(Effect.onExit(() => ui.notify({ _tag: "UsageLimitWaitEnded", wait: handle.id }))),
            ),
          ),
        );
      }),
    ));
    // An answer that ended the wait interrupted its sleep, which the finalizer recorded as interrupted; nothing says the
    // limit lifted, and the caller reads the answer before the next attempt.
    const after: RefusalRun = { ...run, written: yield* Ref.get(written) };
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
