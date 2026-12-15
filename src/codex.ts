// Codex through the Codex SDK, as the Reviewer service. One thread per review loop.

import type { ThreadEvent } from "@openai/codex-sdk";
import { Effect, Exit, Layer, Ref } from "effect";
import { CodexCallFailed, CodexContextFull, CodexThreadNotResumable, limitRefusedBy, TransportFault, type UsageLimited } from "./errors.ts";
import { type LimitReset, timeZoneOf, type TimeZoneName } from "./limitReset.ts";
import { Result } from "effect";
import { classifiedText, type CodexFailureText, codexFailureMessage, plainFailure, RecordedFailure, UnreadableEvent } from "./codexArgs.ts";
import { classifyCodex, codexNetworkCodeOf, errorCode } from "./transport.ts";
import { thrownText, unreadableEventFault } from "./prompts.ts";
import { agentJsonSchema } from "./jsonSchema.ts";
import { codexOpenItems, codexOutputOf, EMPTY_CODEX_OUTPUT, reduceTurn, toolEventOf } from "./codexEvents.ts";
import type { SdkThread } from "./sdk.ts";
import { REVIEW_PURPOSE, Reviewer, type ReviewerShape, type ReviewSession, RunConfig, Sdk, Store, type StoreShape, Ui, type UiShape } from "./services.ts";

const failedWith = (e: unknown): CodexCallFailed => new CodexCallFailed({ message: e instanceof Error ? e.message : String(e) });
/**
 * A failure of a turn, by src/transport.ts: TransportFault for a transport fault (issue #26), UsageLimited for a limit
 * a wait can fix (a 429 or a rate limit, issue #233; a model at capacity, a usage limit or a quota, issue #251), with
 * its limit type and the reset Codex's session file recorded, waited out like a Claude Code limit;
 * CodexThreadNotResumable for a turn on the resumed thread `thread` that the CLI refused to resume (issue #262), which the
 * review loop replaces by a new thread; CodexContextFull for a turn refused for a full context window (issue #268), naming
 * the thread it resumed or null; CodexCallFailed otherwise. Issue #270: where Codex recorded a cause, that cause
 * alone is classified and alone gives a transport fault's network code (beside the thrown value's own code; issue #266, its
 * network-down texts by `codexNetworkCodeOf`), the CLI's
 * exit text staying in the message as evidence. Issue #264: `zone`, the zone the Codex CLI writes its local times in, in
 * which a usage limit's or a quota's stated time to try again is read; null reads none. Exported so that the scripted reviewer of the tests fails a turn by this mapping.
 */
export const turnFailure = (failure: CodexFailureText, code: string | null = null, reset: LimitReset = { kind: "unknown" }, thread: string | null = null, zone: TimeZoneName | null = null): CodexCallFailed | TransportFault | UsageLimited | CodexThreadNotResumable | CodexContextFull => {
  const message = codexFailureMessage(failure);
  const kind = classifyCodex(failure, code, reset, thread !== null, zone);
  switch (kind.kind) {
    case "transport":
      return new TransportFault({ agent: "codex", message, status: null, networkCode: codexNetworkCodeOf(code, classifiedText(failure)) });
    case "limited":
      return limitRefusedBy("codex", message, kind);
    case "resumeFailed":
      return thread === null ? new CodexCallFailed({ message }) : new CodexThreadNotResumable({ thread, message });
    case "contextFull":
      return new CodexContextFull({ thread, message });
    case "permanent":
      return new CodexCallFailed({ message });
  }
};
const UNKNOWN_RESET: LimitReset = { kind: "unknown" };
/** A thrown value's text, with its code where the text does not name it (W1-R1-2), and the reset Codex's session file recorded (issue #251). */
const turnFailedWith = (e: unknown, thread: string | null, zone: TimeZoneName | null): CodexCallFailed | TransportFault | UsageLimited | CodexThreadNotResumable | CodexContextFull => {
  const code = errorCode(e);
  const message = typeof e === "object" && e !== null ? (e as { message?: unknown }).message : undefined;
  const text = typeof message === "string" ? message : typeof e === "object" && e !== null ? "" : String(e);
  return e instanceof RecordedFailure ? turnFailure(e.failure, code, e.reset ?? UNKNOWN_RESET, thread, zone) : turnFailure(plainFailure(thrownText(text, code)), code, UNKNOWN_RESET, thread, zone);
};

/** Issue #284: a line of the CLI that is not an event, kept in invalid-replies/, fails the turn as a transport fault with no network code, never classified as Codex's refusal. */
const unreadableFault = (store: StoreShape, e: UnreadableEvent): Effect.Effect<TransportFault> =>
  store.saveInvalidReply("codex", e.line).pipe(
    Effect.orElseSucceed(() => null),
    Effect.map((kept) => new TransportFault({ agent: "codex", message: unreadableEventFault(kept), status: null, networkCode: null })),
  );

/**
 * The session over one thread: the thread is a closed-over value, so a call before the start is impossible.
 * A turn is streamed and its events consumed inside the Effect, as the Claude Code messages are: the tool uses
 * go to the activity line as they arrive, and on every early exit the turn is aborted and the stream closed.
 */
const session = (store: StoreShape, ui: UiShape, thread: SdkThread, nextCallId: Effect.Effect<string>, zone: TimeZoneName | null, model: string | null): ReviewSession => ({
  agent: "codex",
  model,
  review: (prompt, schema) =>
    nextCallId.pipe(Effect.flatMap((callId) => Effect.gen(function* () {
      yield* ui.notify({ _tag: "AgentCallStarted", agent: "codex", purpose: REVIEW_PURPOSE, callId });
      // Issue #262: the thread this turn resumes, or null for a thread's first turn, which resumes nothing.
      const resuming = thread.id;
      const controller = new AbortController();
      const streamed = yield* Effect.tryPromise({
        try: () => thread.runStreamed(prompt, { outputSchema: agentJsonSchema(schema), signal: controller.signal }),
        catch: (e) => turnFailedWith(e, resuming, zone),
      }).pipe(Effect.onInterrupt(() => Effect.sync(() => controller.abort())));
      const events = streamed.events;
      const seen: ThreadEvent[] = [];
      const reported = new Set<string>();
      // Issue #49: the turn's live output, folded per event; every item left open is ended when the turn ends.
      const output = yield* Ref.make(EMPTY_CODEX_OUTPUT);
      const consume = Effect.gen(function* () {
        for (;;) {
          const step = yield* Effect.tryPromise({ try: () => events.next(), catch: (e) => e }).pipe(
            Effect.catch((e) => (e instanceof UnreadableEvent ? unreadableFault(store, e).pipe(Effect.flatMap(Effect.fail)) : Effect.fail(turnFailedWith(e, resuming, zone)))),
          );
          if (step.done === true) return;
          seen.push(step.value);
          if (step.value.type === "error") {
            yield* ui.notify({ _tag: "AgentReconnecting", agent: "codex", by: "sdk", attempt: null, of: null, delayMs: null, detail: step.value.message, callId });
          }
          const event = step.value;
          const live = yield* Ref.modify(output, (state) => {
            const [next, emitted] = codexOutputOf(state, event, callId);
            return [emitted, next] as const;
          });
          yield* Effect.forEach(live, (e) => ui.output(e), { discard: true });
          const tool = toolEventOf(reported, step.value, callId);
          if (tool !== null) {
            reported.add(tool.id);
            yield* ui.notify(tool.event);
          }
        }
      });
      const close = Effect.promise(async () => {
        controller.abort();
        await events.return(undefined).catch(() => undefined);
      });
      const endOpen = Ref.get(output).pipe(Effect.flatMap((state) => Effect.forEach(codexOpenItems(state), (e) => ui.output(e), { discard: true })));
      yield* consume.pipe(Effect.onExit((exit) => (Exit.isSuccess(exit) ? endOpen : Effect.andThen(endOpen, close))));
      const outcome = reduceTurn(seen);
      if (outcome.kind === "failed") return yield* Effect.fail(turnFailure(plainFailure(outcome.message), null, UNKNOWN_RESET, resuming, zone));
      if (outcome.usage !== null) yield* store.recordUsage({ agent: "codex", thread: thread.id, inputTokens: outcome.usage.input_tokens, outputTokens: outcome.usage.output_tokens });
      return { text: outcome.finalResponse, inputTokens: outcome.usage?.input_tokens ?? null };
    }).pipe(Effect.onExit((exit) => ui.notify({ _tag: "AgentCallEnded", agent: "codex", ok: Exit.isSuccess(exit), callId }))))),
});

/** The Reviewer service over the SDK, Store and RunConfig services. */
export const makeCodexReviewer: Effect.Effect<ReviewerShape, never, Sdk | Store | Ui | RunConfig> = Effect.gen(function* () {
  const sdk = yield* Sdk;
  const ui = yield* Ui;
  const store = yield* Store;
  const config = yield* RunConfig;
  // Issue #184 (S13): every turn of every thread of this reviewer numbered by one counter, its id on its start and end.
  const callCount = yield* Ref.make(0);
  const nextCallId = Ref.updateAndGet(callCount, (n) => n + 1).pipe(Effect.map((n) => `codex-${n}`));
  // Issue #264: the zone the Codex CLI writes its local times in, read once; an unknown zone reads no stated time.
  const zone = Result.getOrNull(timeZoneOf(sdk.localTimeZone));

  return {
    // Bubblewrap cannot start in the container, so Codex's own sandbox is off. The container and its
    // firewall are the boundary, and the caller compares the project state after every turn.
    // Starting a thread can throw synchronously (for example when the SDK cannot start its CLI); that is
    // a typed failure, like a failed turn, not a defect (finding 11 of docs/functional-design-review.md).
    startPhase: Effect.try({
      try: () =>
        sdk.startThread({
          workingDirectory: store.project,
          sandboxMode: "danger-full-access",
          approvalPolicy: "never",
          ...(config.codexModel !== null ? { model: config.codexModel } : {}),
        }),
      catch: (e: unknown) => new CodexCallFailed({ message: e instanceof Error ? e.message : String(e) }),
    }).pipe(Effect.map((thread) => session(store, ui, thread, nextCallId, zone, config.codexModel))),
    fallback: null,
  };
});

export const codexReviewerLayer: Layer.Layer<Reviewer, never, Sdk | Store | Ui | RunConfig> = Layer.effect(Reviewer, makeCodexReviewer);
