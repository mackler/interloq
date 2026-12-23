import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import type { ThreadEvent, TurnOptions } from "@openai/codex-sdk";
import { Cause, Effect, Exit, Fiber, Layer, Option } from "effect";
import { makeCodexReviewer, turnFailure } from "../src/codex.ts";
import { CONTEXT_FULL_261 } from "./contextFull261.ts";
import { describe, type RunError, type UsageLimited } from "../src/errors.ts";
import type { AgentSdk } from "../src/sdk.ts";
import { agentJsonSchema } from "../src/jsonSchema.ts";
import * as S from "../src/schema.ts";
import { REVIEW_PURPOSE, type ReviewerShape, RunConfig, Sdk, Store, Ui } from "../src/services.ts";
import { platformLayer } from "../src/platform.ts";
import { makeStore } from "../src/store.ts";
import { command, FakeSdk, fileChange, turn, turnFailed, type TurnAnswer, webSearch } from "./fakeSdk.ts";
import { ScriptedUi, tempRepo , TEST_ROOT } from "./helpers.ts";

const run = Effect.runPromise;

/** A Codex reviewer over a fake SDK and a store on a temporary repository. */
const reviewer = async (turns: TurnAnswer[], config: Partial<typeof S.Config.Type> = {}, localTimeZone = "UTC"): Promise<{ reviewer: ReviewerShape; sdk: FakeSdk; ui: ScriptedUi; dir: string; project: string }> => {
  const store = await run(makeStore(tempRepo(), TEST_ROOT, []).pipe(Effect.provide(platformLayer)));
  await run(store.init("task"));
  const sdk = new FakeSdk([], turns, {}, localTimeZone);
  const ui = new ScriptedUi([]);
  const deps = Layer.mergeAll(Layer.succeed(Store, store), Layer.succeed(Sdk, sdk), Layer.succeed(Ui, ui), Layer.succeed(RunConfig, { ...S.defaultConfig, ...config }));
  return { reviewer: await run(makeCodexReviewer.pipe(Effect.provide(deps))), sdk, ui, dir: store.dir, project: store.project };
};

const tag = (e: unknown): string => (e as RunError)._tag;

test("startPhase starts a thread with danger-full-access, approval never, the project as working directory", async () => {
  const fake = await reviewer([]);
  await run(fake.reviewer.startPhase);
  assert.equal(fake.sdk.threads.length, 1);
  assert.deepEqual(fake.sdk.threads[0].options, {
    workingDirectory: fake.project,
    sandboxMode: "danger-full-access",
    approvalPolicy: "never",
  });
});

test("the configured model is passed, and no model key is set when codexModel is null", async () => {
  const withModel = await reviewer([], { codexModel: "gpt-x" });
  await run(withModel.reviewer.startPhase);
  assert.equal(withModel.sdk.threads[0].options?.model, "gpt-x");

  const without = await reviewer([]);
  await run(without.reviewer.startPhase);
  assert.ok(!("model" in (without.sdk.threads[0].options ?? {})), "model must be absent when codexModel is null");
});

test("review passes agentJsonSchema(Review) as outputSchema and records usage", async () => {
  const fake = await reviewer([turn(JSON.stringify({ issues: [{ id: "A", severity: "major", location: "l", problem: "p", evidence: "e" }] }))]);
  const session = await run(fake.reviewer.startPhase);
  const reply = await run(session.review("review the plan", S.Review));

  // Issue #165: the reply carries the turn's input tokens, the figure recorded in usage.jsonl.
  assert.equal(reply.inputTokens, 10);
  assert.deepEqual(JSON.parse(reply.text).issues.map((i: { id: string }) => i.id), ["A"]);
  assert.deepEqual(fake.sdk.threads[0].calls[0].turnOptions?.outputSchema, agentJsonSchema(S.Review));
  assert.equal(fake.sdk.threads[0].calls[0].input, "review the plan");
  const usage = JSON.parse(fs.readFileSync(path.join(fake.dir, "usage.jsonl"), "utf8").trim());
  assert.equal(usage.agent, "codex");
  assert.equal(usage.version, 2);
  assert.equal(usage.thread, "thread-1");
  assert.deepEqual([usage.input_tokens, usage.output_tokens], [10, 5]);
});

test("a failed turn fails with CodexCallFailed", async () => {
  const fake = await reviewer([new Error("something went wrong")]);
  const session = await run(fake.reviewer.startPhase);
  await assert.rejects(run(session.review("review the plan", S.Review)), (e: unknown) => tag(e) === "CodexCallFailed");
});

test("the reviewer returns a reply without an issues array unchanged to the caller", async () => {
  const fake = await reviewer([turn(JSON.stringify({ findings: [] }))]);
  const session = await run(fake.reviewer.startPhase);
  assert.equal((await run(session.review("review the plan", S.Review))).text, JSON.stringify({ findings: [] }));
});

// Finding 11 / recommendation C: the session is a value bound to its thread, not a nullable Ref in the adapter.
test("each startPhase returns a session bound to its own thread, and calls do not cross", async () => {
  const empty = JSON.stringify({ issues: [] });
  const fake = await reviewer([turn(empty), turn(empty), turn(empty)]);
  const first = await run(fake.reviewer.startPhase);
  const second = await run(fake.reviewer.startPhase);
  await run(second.review("second phase", S.Review));
  await run(first.review("first phase", S.Review));
  await run(first.review("first phase again", S.Review));

  assert.equal(fake.sdk.threads.length, 2);
  assert.deepEqual(fake.sdk.threads[0].calls.map((c) => c.input), ["first phase", "first phase again"]);
  assert.deepEqual(fake.sdk.threads[1].calls.map((c) => c.input), ["second phase"]);
});

// Finding 11 of docs/functional-design-review.md: startup failures were defects, not typed errors.
const typedFailure = async <E>(effect: Effect.Effect<unknown, E>): Promise<E> => {
  const exit = await Effect.runPromiseExit(effect);
  assert.ok(Exit.isFailure(exit), "the effect succeeded");
  const error = Cause.findErrorOption(exit.cause);
  assert.ok(Option.isSome(error), `a defect, not a typed error: ${Cause.pretty(exit.cause)}`);
  return error.value;
};

test("a startThread that throws makes startPhase fail with CodexCallFailed, not a defect", async () => {
  const store = await run(makeStore(tempRepo(), TEST_ROOT, []).pipe(Effect.provide(platformLayer)));
  const fake = new FakeSdk();
  const sdk: AgentSdk = { inheritedEnv: fake.inheritedEnv, localTimeZone: fake.localTimeZone, readOutputTail: (p) => fake.readOutputTail(p), query: (params) => fake.query(params), stepReporter: (handler) => fake.stepReporter(handler), startThread: () => { throw new Error("spawn codex ENOENT"); } };
  const deps = Layer.mergeAll(Layer.succeed(Store, store), Layer.succeed(Sdk, sdk), Layer.succeed(Ui, new ScriptedUi([])), Layer.succeed(RunConfig, S.defaultConfig));
  const codex = await run(makeCodexReviewer.pipe(Effect.provide(deps)));
  const error = await typedFailure(codex.startPhase);
  assert.equal(error._tag, "CodexCallFailed");
  assert.match(describe(error), /spawn codex ENOENT/);
});

test("interrupting a review aborts the Codex turn and returns the event generator", async () => {
  let sawAbort = false;
  let returned = false;
  const waitForAbort = (options: TurnOptions | undefined): AsyncGenerator<ThreadEvent> =>
    (async function* () {
      try {
        yield { type: "turn.started" } as ThreadEvent;
        await new Promise<never>((_, reject) => {
          const signal = options?.signal;
          if (signal === undefined) return reject(new Error("the turn has no abort signal"));
          signal.addEventListener("abort", () => {
            sawAbort = true;
            reject(new Error("The operation was aborted"));
          });
        });
      } finally {
        returned = true;
      }
    })();
  const fake = await reviewer([waitForAbort]);
  const session = await run(fake.reviewer.startPhase);
  const reached = fake.sdk.nextCall();
  const fiber = Effect.runFork(session.review("review the plan", S.Review));
  await reached;
  await sleep(10);
  await run(Fiber.interrupt(fiber));
  assert.equal(sawAbort, true, "the Codex turn was not aborted");
  assert.equal(returned, true, "the event generator was not closed");
  assert.deepEqual(fake.ui.notified.at(-1), { _tag: "AgentCallEnded", agent: "codex", ok: false, callId: "codex-1" });
});

// Issue #184 (S13): each turn's start and end carry one id, and two turns carry different ids.
test("each turn's start and end carry one id, different for each turn", async () => {
  const fake = await reviewer([turn(JSON.stringify({ issues: [] })), turn(JSON.stringify({ issues: [] }))]);
  const session = await run(fake.reviewer.startPhase);
  await run(session.review("one", S.Review));
  await run(session.review("two", S.Review));
  const ids = fake.ui.notified.flatMap((e) => (e._tag === "AgentCallStarted" || e._tag === "AgentCallEnded" ? [`${e._tag}:${e.callId}`] : []));
  assert.deepEqual(ids, ["AgentCallStarted:codex-1", "AgentCallEnded:codex-1", "AgentCallStarted:codex-2", "AgentCallEnded:codex-2"]);
});

// Plan step 1.8: the turn is streamed, so the activity line can show Codex's tool use.
test("a streamed turn notifies its start, one tool use per item, and its end, in order", async () => {
  const events = [...command("c1", "git diff"), ...fileChange("f1", "a.ts", "b.ts"), ...webSearch("w1", "effect v4")];
  const fake = await reviewer([turn(JSON.stringify({ issues: [] }), undefined, events)]);
  const session = await run(fake.reviewer.startPhase);
  await run(session.review("review", S.Review));
  assert.deepEqual(fake.ui.notified, [
    { _tag: "AgentCallStarted", agent: "codex", purpose: REVIEW_PURPOSE, callId: "codex-1" },
    { _tag: "ToolUsed", agent: "codex", tool: "command", target: "git diff", callId: "codex-1" },
    { _tag: "ToolUsed", agent: "codex", tool: "edit", target: "a.ts, b.ts", callId: "codex-1" },
    { _tag: "ToolUsed", agent: "codex", tool: "search", target: "effect v4", callId: "codex-1" },
    { _tag: "AgentCallEnded", agent: "codex", ok: true, callId: "codex-1" },
  ]);
});

test("the final response is the text of the last agent message", async () => {
  const earlier = [{ type: "item.completed", item: { id: "m0", type: "agent_message", text: "thinking" } }] as ThreadEvent[];
  const fake = await reviewer([turn("final", undefined, earlier)]);
  const session = await run(fake.reviewer.startPhase);
  assert.equal((await run(session.review("review", S.Review))).text, "final");
});

test("turn.failed, a stream error event, and a turn without an agent message fail with CodexCallFailed", async () => {
  const noReply = [{ type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } }] as ThreadEvent[];
  const streamError = [{ type: "error", message: "stream lost" }] as ThreadEvent[];
  for (const [events, text] of [[turnFailed("model refused the request"), /model refused the request/], [streamError, /stream lost/], [noReply, /no reply/]] as const) {
    const fake = await reviewer([[...events]]);
    const session = await run(fake.reviewer.startPhase);
    const error = await typedFailure(session.review("review", S.Review));
    assert.equal(error._tag, "CodexCallFailed");
    assert.match(describe(error as RunError), text);
    assert.deepEqual(fake.ui.notified.at(-1), { _tag: "AgentCallEnded", agent: "codex", ok: false, callId: "codex-1" });
  }
});

// Issue #26: Codex's error events are notices; a failure is TransportFault when src/transport.ts says so.
const reconnecting = "Reconnecting... 2/5 (stream disconnected before completion: WebSocket protocol error: Connection reset without closing handshake)";
const errorEvent = (message: string): ThreadEvent => ({ type: "error", message }) as ThreadEvent;

test("an error notice followed by a completed turn succeeds, and the notice is notified as AgentReconnecting", async () => {
  const empty = JSON.stringify({ issues: [] });
  const fake = await reviewer([turn(empty, undefined, [errorEvent(reconnecting)])]);
  const session = await run(fake.reviewer.startPhase);
  assert.equal((await run(session.review("review", S.Review))).text, empty);
  assert.deepEqual(
    fake.ui.notified.filter((e) => e._tag === "AgentReconnecting"),
    [{ _tag: "AgentReconnecting", agent: "codex", by: "sdk", attempt: null, of: null, delayMs: null, detail: reconnecting, callId: "codex-1" }],
  );
});

test("a notice followed by turn.failed with a stream-disconnected message is TransportFault", async () => {
  const fake = await reviewer([[errorEvent(reconnecting), ...turnFailed("stream disconnected before completion")]]);
  const session = await run(fake.reviewer.startPhase);
  await assert.rejects(run(session.review("review", S.Review)), (e: unknown) => (e as { _tag: string; agent: string })._tag === "TransportFault" && (e as { agent: string }).agent === "codex");
});

test("turn.failed with a usage limit is UsageLimited (issue #251)", async () => {
  const fake = await reviewer([turnFailed("You've hit your usage limit.")]);
  const session = await run(fake.reviewer.startPhase);
  await assert.rejects(run(session.review("review", S.Review)), (e: unknown) => tag(e) === "UsageLimited");
});

test("a rejected runStreamed with ECONNRESET is TransportFault", async () => {
  const fake = await reviewer([new Error("read ECONNRESET")]);
  const session = await run(fake.reviewer.startPhase);
  await assert.rejects(run(session.review("review", S.Review)), (e: unknown) => (e as { _tag: string })._tag === "TransportFault");
});

// W1-R1-2: the thrown value's network code is classified, not only its text.
import { rejecting } from "./fakeSdk.ts";
const failureOf = async (answer: Parameters<typeof reviewer>[0][number]) => {
  const fake = await reviewer([answer]);
  const session = await run(fake.reviewer.startPhase);
  return typedFailure(session.review("review", S.Review));
};

test("a stream that rejects with a bare { code: ECONNRESET } is TransportFault, and its message names the code", async () => {
  const error = await failureOf(rejecting({ code: "ECONNRESET" }));
  assert.equal(error._tag, "TransportFault");
  assert.match((error as { message: string }).message, /ECONNRESET/);
  assert.doesNotMatch((error as { message: string }).message, /object Object/);
});

test("runStreamed rejecting with an Error whose message omits its ETIMEDOUT code is TransportFault", async () => {
  assert.equal((await failureOf(Object.assign(new Error("socket closed"), { code: "ETIMEDOUT" })))._tag, "TransportFault");
});

test("a rejection with { code: ENOENT } is CodexCallFailed", async () => {
  assert.equal((await failureOf(rejecting({ code: "ENOENT" })))._tag, "CodexCallFailed");
});

// Issue #183: Codex's output schema is the subject's, chosen per turn: the plan's and the work's reviews state each issue's
// effect on the work, every other review does not. Since issue #267 the work's review also states each issue's correction
// scope.
test("review passes the given schema as the turn's outputSchema", async () => {
  const fake = await reviewer([turn(JSON.stringify({ issues: [] })), turn(JSON.stringify({ issues: [] }))]);
  const session = await run(fake.reviewer.startPhase);
  await run(session.review("the work", S.EffectReview));
  await run(session.review("the questions", S.Review));
  assert.deepEqual(fake.sdk.threads[0].calls.map((c) => c.turnOptions?.outputSchema), [agentJsonSchema(S.EffectReview), agentJsonSchema(S.Review)]);
});

test("seam: the plan's subject reviews with the effect review, the work's with the work review, every other subject with the plain one", async () => {
  const { planSubject, workSubject, questionSubject, termsSubject, requirementsSubject, decisionSubject } = await import("../src/subjects.ts");
  const execution = { outcome: { status: "finished" as const, summary: "s", question: "", remainingWork: "", userInput: null, checks: [], testFirst: [] }, plan: "p" };
  assert.equal(planSubject(TEST_ROOT, 1, false, null, S.NO_STEP_CHECKS).reviewSchema, S.EffectReview);
  assert.equal(workSubject("t", 1, false, execution, S.NO_STEP_CHECKS, null, null).reviewSchema, S.WorkReview);
  assert.equal(workSubject("t", 1, false, execution, S.NO_STEP_CHECKS, null, null).respond.schema, S.WorkResponse);
  for (const subject of [questionSubject("t"), termsSubject([]), requirementsSubject(), decisionSubject(1, 1, "f", (a) => Effect.succeed({ value: a, notes: [] }) as never)]) assert.equal(subject.reviewSchema, S.Review, subject.heading);
});

// Issue #49: a turn's command output and reasoning reach the live panel, and an item left open is ended at the turn's end.
const running = (id: string, output: string): ThreadEvent => ({ type: "item.updated", item: { id, type: "command_execution", command: "npm test", aggregated_output: output, status: "in_progress" } }) as ThreadEvent;

test("a streamed turn's updated command output and its end reach the live panel", async () => {
  const events = [running("c1", "one\n"), running("c1", "one\ntwo\n"), ...command("c1", "npm test")];
  const fake = await reviewer([turn(JSON.stringify({ issues: [] }), undefined, events)]);
  const session = await run(fake.reviewer.startPhase);
  await run(session.review("review", S.Review));
  assert.deepEqual(fake.ui.outputs.map((e) => (e._tag === "Printed" ? e.text : e._tag)), ["Started", "one\n", "two\n", "ok", "Finished"]);
});

test("a turn that fails while a command runs ends that command Unknown, and the completed one is not ended again", async () => {
  const events = [...command("c1", "git diff"), running("c2", "partial"), ...turnFailed("stream lost")];
  const fake = await reviewer([events]);
  const session = await run(fake.reviewer.startPhase);
  await typedFailure(session.review("review", S.Review));
  const ends = fake.ui.outputs.flatMap((e) => (e._tag === "Finished" ? [[e.key, e.status._tag]] : []));
  assert.deepEqual(ends, [["codex:codex-1:c1", "Exited"], ["codex:codex-1:c2", "Unknown"]]);
});

test("two turns that reuse an item id give two Started and Finished pairs under different keys", async () => {
  const one = turn(JSON.stringify({ issues: [] }), undefined, command("item_0", "ls"));
  const fake = await reviewer([one, [...one]]);
  const session = await run(fake.reviewer.startPhase);
  await run(session.review("review", S.Review));
  await run(session.review("review", S.Review));
  const pairs = fake.ui.outputs.flatMap((e) => (e._tag === "Started" || e._tag === "Finished" ? [`${e._tag} ${e.key}`] : []));
  assert.deepEqual(pairs, ["Started codex:codex-1:item_0", "Finished codex:codex-1:item_0", "Started codex:codex-2:item_0", "Finished codex:codex-2:item_0"]);
});

// Issue #233: a turn refused with 429 Too Many Requests is UsageLimited with no known end; a quota stays CodexCallFailed.
import { CODEX_CAPACITY_TYPE, CODEX_RATE_LIMIT_TYPE, instantOfLocal } from "../src/limitReset.ts";
const TOO_MANY = "exceeded retry limit, last status: 429 Too Many Requests";
const rateLimitedAs = (message: string) => (e: unknown): boolean => {
  const u = e as { _tag: string; agent: string; reset: unknown; limitType: string | null; message: string };
  assert.deepEqual({ _tag: u._tag, agent: u.agent, reset: u.reset, limitType: u.limitType, message: u.message }, { _tag: "UsageLimited", agent: "codex", reset: { kind: "unknown" }, limitType: CODEX_RATE_LIMIT_TYPE, message });
  return true;
};

test("a stream that throws the CLI's exit with a 429 fails the review with UsageLimited", async () => {
  const message = `Codex Exec exited with code 1: ${TOO_MANY}`;
  assert.ok(rateLimitedAs(message)(await failureOf(new Error(message))));
});

test("turn.failed with a 429 fails the review with UsageLimited", async () => {
  assert.ok(rateLimitedAs(TOO_MANY)(await failureOf(turnFailed(TOO_MANY))));
});

// Issue #251: a turn refused at capacity is UsageLimited with no known end; a refused credential stays CodexCallFailed.
test("turn.failed at capacity fails the review with UsageLimited of the capacity type", async () => {
  const message = "Selected model is at capacity. Please try a different model.";
  const u = (await failureOf(turnFailed(message))) as unknown as { _tag: string; agent: string; reset: unknown; limitType: string | null };
  assert.deepEqual({ _tag: u._tag, agent: u.agent, reset: u.reset, limitType: u.limitType }, { _tag: "UsageLimited", agent: "codex", reset: { kind: "unknown" }, limitType: CODEX_CAPACITY_TYPE });
});

test("a 401 still fails with CodexCallFailed", async () => {
  assert.equal((await failureOf(turnFailed("unexpected status 401 Unauthorized")))._tag, "CodexCallFailed");
});

// Issue #251: a turn that throws a RecordedFailure with a reset fails the review with UsageLimited carrying that reset.
import { plainFailure, RecordedFailure } from "../src/codexArgs.ts";
import { CODEX_USAGE_LIMIT_TYPE } from "../src/limitReset.ts";
test("a RecordedFailure of a usage limit with a reset fails the review with UsageLimited carrying it", async () => {
  const reset = { kind: "instant", atMs: Date.UTC(2026, 10, 3, 20) } as const;
  const u = (await failureOf(new RecordedFailure(plainFailure("You've hit your usage limit. Try again later."), reset))) as unknown as { _tag: string; reset: unknown; limitType: string | null };
  assert.deepEqual({ _tag: u._tag, reset: u.reset, limitType: u.limitType }, { _tag: "UsageLimited", reset, limitType: CODEX_USAGE_LIMIT_TYPE });
});

// Issue #262: the halt of run 2026-11-08T19-37-05-071Z-implementation-256.
const RESUME_REFUSED = "Codex Exec exited with code 1: Reading prompt from stdin...\nError: thread/resume: thread/resume failed: list_turns is not supported yet (code -32601)";
test("a resumed turn the CLI refuses to resume fails with CodexThreadNotResumable naming the thread", async () => {
  const fake = await reviewer([turn('{"issues":[]}'), new Error(RESUME_REFUSED)]);
  const session = await run(fake.reviewer.startPhase);
  await run(session.review("review the plan", S.Review));
  await assert.rejects(run(session.review("review the plan again", S.Review)), (e: unknown) => {
    const failure = e as { _tag: string; thread?: string; message?: string };
    return failure._tag === "CodexThreadNotResumable" && failure.thread === "thread-1" && failure.message === RESUME_REFUSED;
  });
});
test("a first turn with the resume text fails with CodexCallFailed, since it resumed nothing", async () => {
  const fake = await reviewer([new Error(RESUME_REFUSED)]);
  const session = await run(fake.reviewer.startPhase);
  await assert.rejects(run(session.review("review the plan", S.Review)), (e: unknown) => tag(e) === "CodexCallFailed");
});

// Issue #270: the halt of the implementation run of #261, a recorded 429 whose CLI logged websocket 403s, waits; a
// recorded 401 with the same log still fails for good.
import { HALT, HALT_EXIT, HALTED_TEXT } from "./codexHalt270.ts";
test("a RecordedFailure of a 429 whose exit text names websocket 403s fails the review with UsageLimited", async () => {
  assert.ok(rateLimitedAs(HALTED_TEXT)(await failureOf(new RecordedFailure(HALT, null))));
});

test("a RecordedFailure of a 401 with the same exit text still fails with CodexCallFailed", async () => {
  assert.equal((await failureOf(new RecordedFailure({ kind: "recorded", cause: "unexpected status 401 Unauthorized", exit: HALT_EXIT }, null)))._tag, "CodexCallFailed");
});

// Issue #270 (W1-R1-1): a recorded cause gives a transport fault's network code; the CLI's log lines never do.
import { codexFailureMessage, exitText } from "../src/codexArgs.ts";
test("a recorded 503 whose CLI log names ENETDOWN is a TransportFault with no network code, its message the whole text", async () => {
  const failure = { kind: "recorded", cause: "HTTP 503 Service Unavailable", exit: exitText({ code: 1, signal: null }, "connect failed: ENETDOWN\n") ?? "" } as const;
  const error = (await failureOf(new RecordedFailure(failure, null))) as unknown as { _tag: string; networkCode: string | null; message: string };
  assert.deepEqual({ _tag: error._tag, networkCode: error.networkCode, message: error.message }, { _tag: "TransportFault", networkCode: null, message: codexFailureMessage(failure) });
});
test("a thrown plain 503 naming ENETDOWN still carries the network code", async () => {
  const error = (await failureOf(new Error("HTTP 503 Service Unavailable: connect failed: ENETDOWN"))) as unknown as { _tag: string; networkCode: string | null };
  assert.deepEqual({ _tag: error._tag, networkCode: error.networkCode }, { _tag: "TransportFault", networkCode: "ENETDOWN" });
});

// Issue #264: the seam through the real adapter: a usage limit stating its time is UsageLimited with that time, read in
// the zone the SDK names (the zone the Codex CLI writes its local times in); an unknown zone reads nothing.
const REFUSAL_261 = "You've hit your usage limit. Visit https://chatgpt.com/codex/settings/usage to purchase more credits or try again at Nov 11th, 2026 10:03 AM.";
const resetOfReview = async (zone: string): Promise<string | null> => {
  const fake = await reviewer([turnFailed(REFUSAL_261)], {}, zone);
  const session = await run(fake.reviewer.startPhase);
  const error = (await typedFailure(session.review("review", S.Review))) as UsageLimited;
  assert.equal(error._tag, "UsageLimited");
  assert.equal(error.limitType, CODEX_USAGE_LIMIT_TYPE);
  const r = error.reset;
  return r.kind === "localTime" && r.at.date !== null ? new Date(instantOfLocal(r.at.date, r.at.time, r.at.zone)).toISOString() : r.kind;
};

test("issue #264: a turn refused with a stated time to try again is UsageLimited with that time, in the SDK's zone", async () => {
  assert.equal(await resetOfReview("UTC"), "2026-11-11T10:03:00.000Z");
  assert.equal(await resetOfReview("Europe/Berlin"), "2026-11-11T09:03:00.000Z");
  assert.equal(await resetOfReview("Mars/Olympus"), "unknown");
});

test("a turn refused for a full context window fails with CodexContextFull, naming the thread it resumed (issue #268)", () => {
  const resumed = turnFailure(plainFailure(CONTEXT_FULL_261), null, { kind: "unknown" }, "thread-1");
  assert.equal(resumed._tag, "CodexContextFull");
  assert.equal((resumed as { thread: string | null }).thread, "thread-1");
  const first = turnFailure(plainFailure(CONTEXT_FULL_261), null, { kind: "unknown" }, null);
  assert.equal(first._tag, "CodexContextFull");
  assert.equal((first as { thread: string | null }).thread, null);
});
