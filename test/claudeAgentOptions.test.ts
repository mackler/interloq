// Issue #276: the Claude Code adapter made for an agent, a model and an effort: the Claude Code reviewer's calls.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Clock, Effect, Exit, Layer } from "effect";
import { type ClaudePlannerOptions, makeClaudePlannerWith } from "../src/claude.ts";
import * as prompts from "../src/prompts.ts";
import * as S from "../src/schema.ts";
import { Decider, RunConfig, RunKind, Sdk, Store, Ui } from "../src/services.ts";
import { platformLayer } from "../src/platform.ts";
import { makeStore } from "../src/store.ts";
import { FakeSdk, failure, init, limitError, limitResult, messages, type Script, success, successWithUsage } from "./fakeSdk.ts";
import { noDecider, noReporter, ScriptedUi, steppingClock, tempRepo, TEST_ROOT } from "./helpers.ts";

const run = <A, E>(effect: Effect.Effect<A, E, Decider>): Promise<A> => Effect.runPromise(effect.pipe(Effect.provideService(Decider, noDecider)));
const REVIEWER: Partial<ClaudePlannerOptions> = { agent: "claudeReviewer", model: "claude-sonnet-5-5[1m]", effort: "high" };

const planner = async (scripts: Script[], options: Partial<ClaudePlannerOptions> = {}, config: Partial<S.Config> = {}) => {
  const store = await run(makeStore(tempRepo(), TEST_ROOT, []).pipe(Effect.provide(platformLayer)));
  await run(store.init("task"));
  const ui = new ScriptedUi([]);
  const sdk = new FakeSdk(scripts, []);
  const deps = Layer.mergeAll(Layer.succeed(Store, store), Layer.succeed(Ui, ui), Layer.succeed(Sdk, sdk), Layer.succeed(RunConfig, { ...S.defaultConfig, claudeModel: "claude-opus-5-5", ...config }), Layer.succeed(RunKind, { mode: "implementation" }));
  const made = await run(makeClaudePlannerWith({ backgroundBoundMs: prompts.BACKGROUND_WAIT_BOUND_MS, ...options }).pipe(Effect.provide(deps)));
  const usage = () => fs.readFileSync(path.join(store.dir, "usage.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
  return { planner: made, sdk, ui, usage };
};
const schema = S.Review;

test("a reviewer's call passes its model and effort, and names its agent on every event and line", async () => {
  const fake = await planner([messages(init("r-1", "claude-sonnet-5-5"), successWithUsage({ issues: [] }, { input_tokens: 10, cache_read_input_tokens: 200, cache_creation_input_tokens: 30 }))], REVIEWER);
  const reply = await run(fake.planner.planning("review", schema, "review", "readProject"));
  assert.equal(fake.sdk.calls[0]!.options.model, "claude-sonnet-5-5[1m]");
  assert.equal(fake.sdk.calls[0]!.options.effort, "high");
  assert.equal(reply.inputTokens, 240);
  const events = fake.ui.notified;
  const started = events.find((e) => e._tag === "AgentCallStarted");
  assert.ok(started !== undefined && started._tag === "AgentCallStarted");
  assert.equal(started.agent, "claudeReviewer");
  assert.match(started.callId, /^claudeReviewer-\d+$/);
  assert.deepEqual(events.filter((e) => e._tag === "ModelNamed").map((e) => (e._tag === "ModelNamed" ? e.model : null)), [{ agent: "claudeReviewer", name: "claude-sonnet-5-5" }]);
  assert.ok(events.some((e) => e._tag === "AgentCallEnded" && e.agent === "claudeReviewer"));
  assert.deepEqual(fake.usage().map((l) => l.agent), ["claudeReviewer"]);
});

test("a reviewer's failed request is recorded under its agent, and a usage limit is the reviewer's", async () => {
  const failed = await planner([messages(init("r-2"), failure())], REVIEWER);
  await Effect.runPromiseExit(failed.planner.planning("review", schema, "review", "readProject").pipe(Effect.provideService(Decider, noDecider)));
  assert.ok(failed.usage().some((l) => l.kind === "claude_call_failed" && l.agent === "claudeReviewer"));
  const limited = await planner([messages(init("r-3"), limitError(), limitResult())], REVIEWER);
  const exit = await Effect.runPromiseExit(limited.planner.planning("review", schema, "review", "readProject").pipe(Effect.provideService(Decider, noDecider)));
  assert.ok(Exit.isFailure(exit));
  const error = exit.cause.reasons.find((r) => r._tag === "Fail");
  assert.ok(error !== undefined && error._tag === "Fail");
  assert.equal((error.error as { _tag: string; agent: string })._tag, "UsageLimited");
  assert.equal((error.error as { agent: string }).agent, "claudeReviewer");
});

test("a result without usage gives no input tokens", async () => {
  const fake = await planner([messages(init("r-4"), success({ issues: [] }))], REVIEWER);
  assert.equal((await run(fake.planner.planning("review", schema, "review", "readProject"))).inputTokens, null);
});

test("the planner made with the defaults passes the configured model and no effort, and names claude", async () => {
  const fake = await planner([messages(init("s-1"), success({ issues: [] }))]);
  await run(fake.planner.planning("plan", schema));
  assert.equal(fake.sdk.calls[0]!.options.model, "claude-opus-5-5");
  assert.equal(fake.sdk.calls[0]!.options.effort, undefined);
  assert.ok(fake.ui.notified.some((e) => e._tag === "AgentCallStarted" && e.agent === "claude" && /^claude-\d+$/.test(e.callId)));
  assert.deepEqual(fake.usage().map((l) => l.agent), ["claude"]);
});

test("two planners of different agents never give one call id", async () => {
  const a = await planner([messages(init("a"), success({ issues: [] }))]);
  const b = await planner([messages(init("b"), success({ issues: [] }))], REVIEWER);
  await run(a.planner.planning("x", schema));
  await run(b.planner.planning("x", schema, "review", "readProject"));
  const ids = [...a.ui.notified, ...b.ui.notified].flatMap((e) => (e._tag === "AgentCallStarted" ? [e.callId] : []));
  assert.equal(new Set(ids).size, ids.length);
});

// W3-R1-S3-1: the execution path of a planner names its agent too.
const throwingOnce = (error: unknown): Script => () => (async function* () {
  yield init("x-1");
  throw error;
})();
const FAST = { maxTransportRetries: 2, transportRetryDelaySeconds: 0.01 };
const FINISHED = { status: "finished", summary: "s", question: "", remaining_work: "", missing: "", checks: [], test_first: [] };
const retryingAgents = (events: readonly { _tag: string }[]) => events.flatMap((e) => (e._tag === "TransportRetrying" ? [(e as unknown as { agent: string }).agent] : []));

test("an execution call of a reviewer's planner names its agent on the retry of a transport fault", async () => {
  const fake = await planner([throwingOnce(Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" })), messages(init("x-1"), success(FINISHED))], REVIEWER, FAST);
  await run(fake.planner.executing("implement", noReporter));
  assert.deepEqual(retryingAgents(fake.ui.notified), ["claudeReviewer"]);
});

test("an execution call of a reviewer's planner whose process ends names its agent on the retries", async () => {
  const ended = () => Object.assign(new Error("Claude Code process terminated by signal SIGKILL"), { signal: "SIGKILL" });
  const fake = await planner([throwingOnce(ended()), throwingOnce(ended()), throwingOnce(ended())], REVIEWER, FAST);
  await run(fake.planner.executing("implement", noReporter));
  assert.deepEqual(retryingAgents(fake.ui.notified), ["claudeReviewer", "claudeReviewer"]);
});

// W4-R1-1: callFailure's agent, observed through the usage-limit wait an execution call of a reviewer's planner announces.
test("an execution call of a reviewer's planner refused for a usage limit announces its wait under its agent", async () => {
  const fake = await planner([messages(init("x-1"), limitError(), limitResult("You've hit your session limit · resets 11:10pm (UTC)")), messages(init("x-1"), success(FINISHED))], REVIEWER, FAST);
  const { clock } = steppingClock(Date.UTC(2026, 11, 8, 20, 0));
  await Effect.runPromise(fake.planner.executing("implement", noReporter).pipe(Effect.provideService(Decider, noDecider), Effect.provideService(Clock.Clock, clock)));
  const waits = fake.ui.notified.flatMap((e) => (e._tag === "UsageLimitWaiting" ? [e.agent] : []));
  assert.deepEqual(waits, ["claudeReviewer"]);
});
