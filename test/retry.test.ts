import assert from "node:assert/strict";
import { programWritten } from "../src/questionContext.ts";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Cause, Clock, Effect, Exit, Fiber, Latch, Layer, Option } from "effect";
import { CodexCallFailed, describe, haltMessage, ProcessEnded, ProjectChanged, TransportFault, UsageLimited } from "../src/errors.ts";
import { DECIDE, parseTransportAnswer } from "../src/input.ts";
import { transportOptions } from "../src/offer.ts";
import { platformLayer } from "../src/platform.ts";
import * as prompts from "../src/prompts.ts";
import { type Exhaustion, retryDelays, USAGE_LIMIT_MARGIN_SECONDS, withTransportRetry } from "../src/retry.ts";
import { exhaustedStep, type ExhaustionKind, networkRetryDelaySeconds } from "../src/retryPolicy.ts";
import type { NetworkCode } from "../src/transport.ts";
import { type LimitReset, timeOfDayIn, USAGE_LIMIT_RETRY_SECONDS } from "../src/limitReset.ts";
import * as S from "../src/schema.ts";
import { Decider, type DeciderShape, RunConfig, Store, Ui, type UiShape } from "../src/services.ts";
import type { RunEvent } from "../src/protocol.ts";
import { makeWebUi } from "../src/webUi.ts";
import { makeStore } from "../src/store.ts";
import { promptOf } from "../src/userPrompts.ts";
import { countdownView } from "../web/src/state.ts";
import { finished, issue, noDecider, resolvable, respond, type ScriptedAnswer, ScriptedUi, steppingClock, tempRepo, testLayer , TEST_ROOT } from "./helpers.ts";
import { run } from "../src/run.ts";
import { para } from "./helpers.ts";
import { piecesText } from "../src/pieces.ts";
import { roleAndAgent, theRoleAndAgent } from "../src/agents.ts";

// Issue #26 (plan step S18): a call that failed from a transport fault is made again with backoff; when the retries are
// exhausted, the user chooses between another set of retries and a stop.

const fault = (message = "stream disconnected before completion", networkCode: NetworkCode | null = null) => new TransportFault({ agent: "codex", message, status: null, networkCode });
/** Issue #201: the fault of an unreachable network. */
const NET_FAULT = "getaddrinfo EAI_AGAIN api.openai.com";
const netFault = () => fault(NET_FAULT, "EAI_AGAIN");

type Script = ReadonlyArray<"fault" | "net" | "ok" | "other">;
/** An attempt that follows a script, and records its numbers. */
const scripted = (script: Script) => {
  const calls: number[] = [];
  const attempt = (n: number): Effect.Effect<string, TransportFault | CodexCallFailed> =>
    Effect.suspend((): Effect.Effect<string, TransportFault | CodexCallFailed> => {
      calls.push(n);
      const step = script[calls.length - 1] ?? "ok";
      return step === "fault" ? Effect.fail(fault()) : step === "net" ? Effect.fail(netFault()) : step === "other" ? Effect.fail(new CodexCallFailed({ message: "usage limit" })) : Effect.succeed(`reply ${n}`);
    });
  return { calls, attempt };
};

const setup = async (answers: ScriptedAnswer[], decider: DeciderShape = noDecider, ui0?: UiShape) => {
  const repo = tempRepo();
  const store = await Effect.runPromise(makeStore(repo, TEST_ROOT, []).pipe(Effect.provide(platformLayer)));
  await Effect.runPromise(store.init("task"));
  const ui = new ScriptedUi(answers);
  const config = { ...S.defaultConfig, maxTransportRetries: 2, transportRetryDelaySeconds: 0.01 };
  const layer = Layer.mergeAll(Layer.succeed(Store, { ...store, saveChoice: () => Effect.void }), Layer.succeed(Ui, ui0 ?? ui), Layer.succeed(RunConfig, config), Layer.succeed(Decider, decider));
  const conversation = () => fs.readFileSync(path.join(store.dir, "conversation.md"), "utf8");
  const usage = () => (fs.existsSync(path.join(store.dir, "usage.jsonl")) ? fs.readFileSync(path.join(store.dir, "usage.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>) : []);
  const checkpoint = () => JSON.parse(fs.readFileSync(path.join(store.dir, "checkpoint.json"), "utf8")) as Record<string, unknown>;
  return { layer, ui, conversation, usage, checkpoint, repo };
};
/** Issue #179: the wait's began line precedes its end line, and the checkpoint's waiting note is cleared. */
const beganThenEnded = (usage: () => Record<string, unknown>[], checkpoint: () => Record<string, unknown>, outcome: string) => {
  assert.deepEqual(usage().filter((l) => l.kind === "usage_limit_wait_began" || l.kind === "usage_limit_wait").map((l) => [l.kind, l.outcome]), [["usage_limit_wait_began", undefined], ["usage_limit_wait", outcome]]);
  assert.equal(checkpoint().waiting, null);
};
const exitOf = <A, E>(effect: Effect.Effect<A, E, Store | Ui | RunConfig | Decider>, layer: Layer.Layer<Store | Ui | RunConfig | Decider>) =>
  Effect.runPromiseExit(effect.pipe(Effect.provide(layer)));
const errorOf = <A, E>(exit: Exit.Exit<A, E>): E => {
  assert.ok(Exit.isFailure(exit), "the effect succeeded");
  const error = Cause.findErrorOption(exit.cause);
  assert.ok(Option.isSome(error), `not a typed error: ${Cause.pretty(exit.cause)}`);
  return error.value;
};

test("a fault, then success: one retry, notified and said, then recovered", async () => {
  const { layer, ui, conversation } = await setup([]);
  const { calls, attempt } = scripted(["fault", "ok"]);
  const exit = await exitOf(withTransportRetry("codex", "review", "the review", attempt, Effect.void), layer);
  assert.deepEqual(exit, Exit.succeed("reply 2"));
  assert.deepEqual(calls, [1, 2]);
  // The wait's start and end are read from the Clock; the seam test below checks them on a stepping clock.
  const withoutWait = ui.notified.map((e) => (e._tag === "TransportRetrying" ? (({ fromMs: _f, untilMs: _u, ...rest }) => rest)(e) : e));
  assert.deepEqual(withoutWait.filter((e) => e._tag === "TransportRetrying" || e._tag === "TransportRecovered"), [
    { _tag: "TransportRetrying", agent: "codex", purpose: "review", attempt: 1, of: 2, delaySeconds: 0.01, fault: "stream disconnected before completion", wait: 1 },
    { _tag: "TransportRecovered", agent: "codex" },
  ]);
  const line = prompts.transportRetryLine("codex", 1, 2, 0.01, "stream disconnected before completion");
  assert.ok(ui.said.includes(line), "the retry line was not said");
  assert.ok(conversation().includes(line), "the retry line is not in conversation.md");
});

test("faults beyond the retries, then Retry again, then success: the backoff restarts", async () => {
  const { layer, ui } = await setup([{ beside: prompts.TRANSPORT_ANSWERS.retry }]);
  const { calls, attempt } = scripted(["fault", "fault", "fault", "fault", "ok"]);
  const exit = await exitOf(withTransportRetry("codex", "review", "the review", attempt, Effect.void), layer);
  assert.deepEqual(exit, Exit.succeed("reply 5"));
  assert.deepEqual(calls, [1, 2, 3, 4, 5]);
  assert.equal(ui.asked.length, 1);
  assert.deepEqual(ui.notified.filter((e) => e._tag === "TransportRetrying").map((e) => (e._tag === "TransportRetrying" ? e.attempt : 0)), [1, 2, 1]);
});

test("faults beyond the retries, then Stop: AgentUnreachable with the agent, the attempts and the last fault (role names)", async () => {
  const { layer, conversation } = await setup([{ beside: prompts.TRANSPORT_ANSWERS.stop }]);
  const { calls, attempt } = scripted(["fault", "fault", "fault"]);
  const error = errorOf(await exitOf(withTransportRetry("codex", "review", "the review", attempt, Effect.void), layer));
  assert.equal(error._tag, "AgentUnreachable");
  assert.deepEqual(calls, [1, 2, 3]);
  assert.match(describe(error as never), /Reviewer \(Codex\) could not be reached after 3 attempts: stream disconnected before completion\. The records are preserved\./);
  assert.match(haltMessage(error) ?? "", /^HALTED: /);
  assert.match(conversation(), /\*\*User decision:\*\* stop/);
});

test("a failure that is not a transport fault is not retried", async () => {
  const { layer } = await setup([]);
  const { calls, attempt } = scripted(["other"]);
  const error = errorOf(await exitOf(withTransportRetry("codex", "review", "the review", attempt, Effect.void), layer));
  assert.equal(error._tag, "CodexCallFailed");
  assert.deepEqual(calls, [1]);
});

test("beforeRetry failing halts with its error, and no further attempt is made", async () => {
  const { layer } = await setup([]);
  const { calls, attempt } = scripted(["fault", "ok"]);
  const guard = Effect.fail(new ProjectChanged({ during: "review", fileLabel: null, changes: [{ kind: "content_changed", path: "a.txt" }] }));
  const error = errorOf(await exitOf(withTransportRetry("codex", "review", "the review", attempt, guard), layer));
  assert.equal(error._tag, "ProjectChanged");
  assert.deepEqual(calls, [1]);
});

test("an interruption during the backoff ends the call: no further attempt", async () => {
  const { layer } = await setup([]);
  const { calls, attempt } = scripted(["fault", "ok"]);
  const slow = Layer.merge(layer, Layer.succeed(RunConfig, { ...S.defaultConfig, maxTransportRetries: 2, transportRetryDelaySeconds: 60 }));
  const fiber = Effect.runFork(withTransportRetry("codex", "review", "the review", attempt, Effect.void).pipe(Effect.provide(slow)));
  await new Promise((r) => setTimeout(r, 100));
  const exit = await Effect.runPromise(Fiber.interrupt(fiber).pipe(Effect.andThen(Fiber.await(fiber))));
  assert.ok(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause));
  assert.deepEqual(calls, [1]);
});

// The seams of the pause: the page's buttons, the parser of src/input.ts and decision support's options, from one source.
// S8: the pause's options are its cards, each sending the answer it shows; the widget adds only the offer and the quit.
test("every option of the exhaustion pause sends the answer its label names, and exactly one option matches it", () => {
  const intended = { [prompts.TRANSPORT_RETRY_AGAIN]: "retry", [prompts.TRANSPORT_STOP]: "stop" } as const;
  const widget = promptOf(prompts.withOffer(prompts.transportPrompt));
  assert.equal(widget.kind, "transport");
  assert.deepEqual(widget.choices.filter((c) => c.sends !== "q" && c.sends !== DECIDE), []);
  assert.ok(widget.choices.some((c) => c.label === prompts.HELP_ME_DECIDE && c.sends === DECIDE), "the pause carries no offer");
  const options = transportOptions();
  assert.deepEqual(options.map((o) => o.label), [prompts.TRANSPORT_RETRY_AGAIN, prompts.TRANSPORT_STOP]);
  for (const option of options) {
    const sends = "token" in option.answer ? option.answer.token : "";
    assert.equal(parseTransportAnswer(sends), intended[option.label as keyof typeof intended]);
    assert.deepEqual(options.filter((o) => o.matches(sends)).map((o) => o.label), [option.label]);
  }
  for (const answer of ["", " ", "x", "2", "p"]) assert.equal(parseTransportAnswer(answer), null, answer);
});

// S10 and S12 (G-R1-1): the exhaustion pause for Codex gets its context from a context call; the pause for Claude Code
// shows the program's paragraph at once, since a context call would need the agent that cannot be reached.
test("the exhaustion pause for Codex is explained by a context call; the pause for Claude Code is not", async () => {
  const explained: unknown[] = [];
  const decider: DeciderShape = {
    at: () => decider,
    withTask: () => decider,
    decide: () => Effect.die(new Error("no decision was expected")),
    explain: (request) => Effect.sync(() => (explained.push(request), { context: { blocks: para("Written by Claude Code."), by: "agent" as const }, history: [], explanations: [] })),
  };
  for (const agent of ["codex", "claude"] as const) {
    explained.length = 0;
    const { layer, ui } = await setup([{ beside: prompts.TRANSPORT_ANSWERS.stop }], decider);
    const attempt = () => Effect.fail(new TransportFault({ agent, message: "read ECONNRESET", status: null, networkCode: null }));
    await exitOf(withTransportRetry(agent, "review", "the review", attempt, Effect.void), layer);
    const [q] = ui.notified.flatMap((e) => (e._tag === "QuestionPresented" ? [e.question] : []));
    if (agent === "codex") {
      assert.equal(explained.length, 1);
      assert.deepEqual(q.context, { blocks: para("Written by Claude Code."), by: "agent" });
    } else {
      assert.deepEqual(explained, [], "a context call was made for the pause of the unreachable Claude Code");
      assert.deepEqual(q.context, { blocks: para(prompts.fallbackContext(q.origin)), by: "program" });
    }
  }
});

// S52 (W5-R1-1): the exhaustion pause's question names the agent and the call; the attempts and the whole fault are in
// its attached material, so that a long fault cannot push the answers out of view.
test("at the exhaustion pause, the attached material holds the attempts and the whole fault; the question does not", async () => {
  const long = `stream disconnected: <endpoint> ${"e".repeat(2500)}`;
  const { layer, ui, conversation } = await setup([{ beside: prompts.TRANSPORT_ANSWERS.stop }]);
  await exitOf(withTransportRetry("claude", "review", "the review", () => Effect.fail(new TransportFault({ agent: "claude", message: long, status: null, networkCode: null })), Effect.void), layer);
  const [q] = ui.notified.flatMap((e) => (e._tag === "QuestionPresented" ? [e.question] : []));
  assert.ok(!piecesText(q.question).includes(long.slice(0, 40)), piecesText(q.question));
  assert.deepEqual(q.attached, { kind: "fault", blocks: prompts.transportDetails(3, long) });
  // W2-R1-1: S2 requires the record to carry the heading the user reads above the attempts and the fault.
  assert.ok(conversation().includes(`**${prompts.attachedHeading("fault")}**`));
  assert.ok(!piecesText(q.attached?.blocks[0].kind === "paragraph" ? q.attached.blocks[0].pieces : []).includes("could not be reached"), "no heading paragraph of its own");
});

// Issue #68: a usage limit with a stated reset is waited out on the Clock, and the call is made again; nothing is asked.
const START = Date.UTC(2026, 8, 30, 5, 32);
const MARGIN_MS = USAGE_LIMIT_MARGIN_SECONDS * 1000;
const limitedBy = (reset: LimitReset, limitType: string | null = "five_hour") => new UsageLimited({ agent: "claude", message: "You've hit your session limit", reset, limitType });
const limited = (atMs: number, limitType: string | null = "five_hour") => limitedBy({ kind: "instant", atMs }, limitType);
/** Issue #170: the reset an error result's text names, as the adapter reads it. */
const timeOfDay = (text: string): LimitReset => {
  const at = timeOfDayIn(text);
  assert.ok(at !== null, text);
  return { kind: "timeOfDay", at };
};
const UNKNOWN: LimitReset = { kind: "unknown" };
type LimitScript = ReadonlyArray<UsageLimited | "fault" | "ok">;
const limitScripted = (script: LimitScript) => {
  const calls: number[] = [];
  const attempt = (n: number): Effect.Effect<string, TransportFault | UsageLimited> =>
    Effect.suspend((): Effect.Effect<string, TransportFault | UsageLimited> => {
      calls.push(n);
      const step = script[calls.length - 1] ?? "ok";
      return step === "ok" ? Effect.succeed(`reply ${n}`) : step === "fault" ? Effect.fail(fault()) : Effect.fail(step);
    });
  return { calls, attempt };
};
const withClock = (clock: Clock.Clock) => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.provideService(effect, Clock.Clock, clock);

test("a usage limit with a reset: one wait until the reset plus the margin, notified, said and recorded; then the call again, nothing asked", async () => {
  const { layer, ui, conversation, usage } = await setup([]);
  const { clock, sleeps } = steppingClock(START);
  const reset = START + 9_000_000;
  const { calls, attempt } = limitScripted([limited(reset), "ok"]);
  let guards = 0;
  const guard = Effect.sync(() => void guards++);
  const exit = await exitOf(withTransportRetry("claude", "review", "the plan", attempt, guard).pipe(withClock(clock)), layer);
  assert.deepEqual(exit, Exit.succeed("reply 2"));
  assert.deepEqual(calls, [1, 2]);
  assert.deepEqual(sleeps, [9_000_000 + MARGIN_MS]);
  assert.equal(guards, 1);
  const until = reset + MARGIN_MS;
  assert.deepEqual(ui.notified.filter((e) => e._tag === "UsageLimitWaiting" || e._tag === "UsageLimitLifted" || e._tag === "TransportRecovered"), [
    { _tag: "UsageLimitWaiting", agent: "claude", purpose: "review", limitType: "five_hour", basis: { kind: "reset", assumedZone: null }, fromMs: START, untilMs: until, wait: 1, refusalUrl: null, refusals: 1, firstRefusalMs: START, latestRefusalMs: START },
    { _tag: "UsageLimitLifted", agent: "claude", limitType: "five_hour", waitedMs: until - START },
  ]);
  const waitLine = prompts.usageLimitWaitLine("claude", "five_hour", { kind: "reset", assumedZone: null }, until, null);
  const liftedLine = prompts.usageLimitLiftedLine("claude", "five_hour", until - START);
  assert.ok(ui.said.includes(waitLine), "the wait line was not said");
  assert.ok(conversation().includes(waitLine) && conversation().includes(liftedLine), "the wait is not in conversation.md");
  assert.deepEqual(ui.asked, []);
  const waits = usage().filter((l) => l.kind === "usage_limit_wait");
  assert.equal(waits.length, 1);
  assert.equal(waits[0]?.outcome, "lifted");
  assert.equal(waits[0]?.ended, waits[0]?.until);
  assert.equal(waits[0]?.until, new Date(until).toISOString());
});

test("the wait lines name the limit and the instant it lifts in UTC, and the time waited (role names)", () => {
  const until = Date.UTC(2026, 8, 30, 8, 11);
  assert.equal(prompts.usageLimitWaitLine("claude", "five_hour", { kind: "reset", assumedZone: null }, until, null), "Implementer (Claude Code): five-hour session limit reached; Interloq waits until 2026-09-30 08:11 UTC, then continues");
  assert.equal(prompts.usageLimitLiftedLine("claude", "five_hour", 9_060_000), "Implementer (Claude Code): the usage limit has lifted after 2:31:00; continuing");
  assert.equal(prompts.limitName("seven_day"), "weekly limit");
  assert.equal(prompts.limitName(null), "usage limit");
  assert.equal(prompts.limitName("something_new"), "usage limit");
});

test("a usage limit leaves the transport retries untouched: a later fault still gets its full set", async () => {
  const { layer, ui } = await setup([]);
  const { clock } = steppingClock(START);
  const { calls, attempt } = limitScripted([limited(START + 1000), "fault", "fault", "ok"]);
  const exit = await exitOf(withTransportRetry("claude", "review", "the plan", attempt, Effect.void).pipe(withClock(clock)), layer);
  assert.deepEqual(exit, Exit.succeed("reply 4"));
  assert.deepEqual(calls, [1, 2, 3, 4]);
  assert.deepEqual(ui.notified.filter((e) => e._tag === "TransportRetrying").map((e) => e._tag === "TransportRetrying" && e.attempt), [1, 2]);
});

test("a reset already past: one wait of the margin alone", async () => {
  const { layer } = await setup([]);
  const { clock, sleeps } = steppingClock(START);
  const { attempt } = limitScripted([limited(START - 3_600_000), "ok"]);
  await exitOf(withTransportRetry("claude", "review", "the plan", attempt, Effect.void).pipe(withClock(clock)), layer);
  assert.deepEqual(sleeps, [MARGIN_MS]);
});

test("two limits in a row: two waits, then success", async () => {
  const { layer, usage } = await setup([]);
  const { clock, sleeps } = steppingClock(START);
  const { calls, attempt } = limitScripted([limited(START + 1000), limited(START + 1000 + MARGIN_MS + 5000), "ok"]);
  const exit = await exitOf(withTransportRetry("claude", "review", "the plan", attempt, Effect.void).pipe(withClock(clock)), layer);
  assert.deepEqual(exit, Exit.succeed("reply 3"));
  assert.deepEqual(calls, [1, 2, 3]);
  assert.deepEqual(sleeps, [1000 + MARGIN_MS, 5000 + MARGIN_MS]);
  assert.equal(usage().filter((l) => l.kind === "usage_limit_wait").length, 2);
});

test("a project changed during the wait halts with the guard's ProjectChanged; no further attempt", async () => {
  const { layer, repo } = await setup([]);
  const { clock } = steppingClock(START, () => Effect.sync(() => fs.writeFileSync(path.join(repo, "outside.txt"), "x")));
  const { calls, attempt } = limitScripted([limited(START + 1000), "ok"]);
  const guard = Effect.suspend(() => (fs.existsSync(path.join(repo, "outside.txt")) ? Effect.fail(new ProjectChanged({ during: "planning", fileLabel: null, changes: [{ kind: "added", path: "outside.txt" }] })) : Effect.void));
  const error = errorOf(await exitOf(withTransportRetry("claude", "review", "the plan", attempt, guard).pipe(withClock(clock)), layer));
  assert.equal(error._tag, "ProjectChanged");
  assert.deepEqual(calls, [1]);
});

test("an interruption one minute into a weekly wait: no further attempt, no lift, and the wait recorded as one minute", async () => {
  const { layer, ui, usage, checkpoint } = await setup([]);
  const WEEK = 7 * 24 * 3_600_000;
  let reached: () => void = () => undefined;
  const waiting = new Promise<void>((r) => (reached = r));
  // The sleep advances the clock by one minute only, then holds the wait open until the interruption.
  let time = START;
  const clock: Clock.Clock = {
    ...steppingClock(START).clock,
    currentTimeMillis: Effect.sync(() => time),
    currentTimeMillisUnsafe: () => time,
    sleep: () => Effect.suspend(() => ((time += 60_000), reached(), Effect.never)),
  };
  const { calls, attempt } = limitScripted([limited(START + WEEK, "seven_day"), "ok"]);
  const fiber = Effect.runFork(withTransportRetry("claude", "review", "the plan", attempt, Effect.void).pipe(withClock(clock), Effect.provide(layer)));
  const ended = Effect.runPromise(Fiber.await(fiber)).then(() => assert.fail("the call ended before the wait began"));
  await Promise.race([waiting, ended]);
  const exit = await Effect.runPromise(Fiber.interrupt(fiber).pipe(Effect.andThen(Fiber.await(fiber))));
  assert.ok(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause));
  assert.deepEqual(calls, [1]);
  assert.ok(!ui.notified.some((e) => e._tag === "UsageLimitLifted"));
  const waits = usage().filter((l) => l.kind === "usage_limit_wait");
  assert.equal(waits.length, 1);
  assert.equal(waits[0]?.outcome, "interrupted");
  assert.equal(waits[0]?.from, new Date(START).toISOString());
  assert.equal(waits[0]?.ended, new Date(START + 60_000).toISOString());
  assert.equal(waits[0]?.until, new Date(START + WEEK + MARGIN_MS).toISOString());
  beganThenEnded(usage, checkpoint, "interrupted");
});

// Issue #170: a time of day read from the error text, the reset already past (Q4), and no known end (Q2).
const REFUSED_15_OCT = Date.parse("2026-10-15T00:57:16Z");
const RETRY_MS = USAGE_LIMIT_RETRY_SECONDS * 1000;
const limitWaits = (ui: ScriptedUi) => ui.notified.flatMap((e) => (e._tag === "UsageLimitWaiting" ? [e] : []));

test("a time of day later than the refusal: one wait until that time plus a minute, the run of 15 Oct 2026", async () => {
  const { layer, ui, usage } = await setup([]);
  const { clock, sleeps } = steppingClock(REFUSED_15_OCT);
  const { calls, attempt } = limitScripted([limitedBy(timeOfDay("You've hit your session limit · resets 11:10pm (UTC)"), null), "ok"]);
  const exit = await exitOf(withTransportRetry("claude", "review", "the plan", attempt, Effect.void).pipe(withClock(clock)), layer);
  assert.deepEqual(exit, Exit.succeed("reply 2"));
  assert.deepEqual(calls, [1, 2]);
  assert.deepEqual(sleeps, [Date.parse("2026-10-15T23:11:00Z") - REFUSED_15_OCT]);
  assert.deepEqual(limitWaits(ui).map((e) => e.basis), [{ kind: "reset", assumedZone: null }]);
  assert.ok(ui.notified.some((e) => e._tag === "UsageLimitLifted"));
  assert.deepEqual(usage().filter((l) => l.kind === "usage_limit_wait").map((l) => [l.basis, l.outcome]), [["reset", "lifted"]]);
  assert.deepEqual(ui.asked, []);
});

test("Q4: a time earlier than the refusal is tried a minute later; earlier again, it is waited for the next day", async () => {
  const { layer, ui, usage, conversation } = await setup([]);
  const { clock, sleeps } = steppingClock(REFUSED_15_OCT);
  const earlier = timeOfDay("You've hit your session limit · resets 12:30am (UTC)");
  const { calls, attempt } = limitScripted([limitedBy(earlier, null), limitedBy(earlier, null), "ok"]);
  const exit = await exitOf(withTransportRetry("claude", "review", "the plan", attempt, Effect.void).pipe(withClock(clock)), layer);
  assert.deepEqual(exit, Exit.succeed("reply 3"));
  assert.deepEqual(calls, [1, 2, 3]);
  const second = REFUSED_15_OCT + MARGIN_MS;
  assert.deepEqual(sleeps, [MARGIN_MS, Date.parse("2026-10-16T00:31:00Z") - second]);
  assert.deepEqual(limitWaits(ui).map((e) => e.basis), [{ kind: "pastReset", namedMs: Date.parse("2026-10-15T00:30:00Z"), assumedZone: null }, { kind: "reset", assumedZone: null }]);
  assert.ok(conversation().includes(prompts.usageLimitTryingAgainLine("claude", null)), "the try after the past reset is not recorded");
  assert.deepEqual(usage().filter((l) => l.kind === "usage_limit_wait").map((l) => [l.basis, l.outcome]), [["pastReset", "elapsed"], ["reset", "lifted"]]);
  assert.deepEqual(ui.asked, []);
});

test("Q2: no known end is tried every 5 minutes, each try counted and said, nothing asked, until a request succeeds", async () => {
  const { layer, ui, usage, conversation } = await setup([]);
  const { clock, sleeps } = steppingClock(START);
  const { calls, attempt } = limitScripted([limitedBy(UNKNOWN, null), limitedBy(UNKNOWN, null), limitedBy(UNKNOWN, null), "ok"]);
  let guards = 0;
  const exit = await exitOf(withTransportRetry("claude", "review", "the plan", attempt, Effect.sync(() => void guards++)).pipe(withClock(clock)), layer);
  assert.deepEqual(exit, Exit.succeed("reply 4"));
  assert.deepEqual(calls, [1, 2, 3, 4]);
  assert.deepEqual(sleeps, [RETRY_MS, RETRY_MS, RETRY_MS]);
  assert.equal(guards, 3);
  const waits = limitWaits(ui);
  assert.deepEqual(waits.map((e) => e.basis), [1, 2, 3].map((attempt) => ({ kind: "noKnownEnd", attempt, passed: null })));
  // Issue #264 (S4): the first try's line, then one line for the run of refusals, naming the latest try.
  const [first, , third] = waits;
  assert.ok(first !== undefined && third !== undefined);
  assert.ok(conversation().includes(prompts.usageLimitWaitLine("claude", null, first.basis, first.untilMs, "You've hit your session limit")), "the first try is not in conversation.md");
  assert.ok(conversation().includes(prompts.limitRefusalsLine("claude", null, 3, first.fromMs, third.fromMs, third.untilMs)), "the run's line is not in conversation.md");
  assert.ok(!ui.notified.some((e) => e._tag === "UsageLimitLifted"), "a wait with no known end is not said to have lifted");
  assert.deepEqual(usage().filter((l) => l.kind === "usage_limit_wait").map((l) => [l.basis, l.outcome]), [1, 2, 3].map(() => ["noKnownEnd", "elapsed"]));
  assert.deepEqual(ui.asked, []);
});

test("Q2: a transport fault between two limits with no known end restarts their count", async () => {
  const { layer, ui } = await setup([]);
  const { clock } = steppingClock(START);
  const { attempt } = limitScripted([limitedBy(UNKNOWN), limitedBy(UNKNOWN), "fault", limitedBy(UNKNOWN), "ok"]);
  const exit = await exitOf(withTransportRetry("claude", "review", "the plan", attempt, Effect.void).pipe(withClock(clock)), layer);
  assert.deepEqual(exit, Exit.succeed("reply 5"));
  assert.deepEqual(limitWaits(ui).map((e) => e.basis), [1, 2, 1].map((attempt) => ({ kind: "noKnownEnd", attempt, passed: null })));
});

test("Q2: an interruption during a wait with no known end records it interrupted, with no further try", async () => {
  const { layer, usage, checkpoint } = await setup([]);
  let reached: () => void = () => undefined;
  const waiting = new Promise<void>((r) => (reached = r));
  let time = START;
  const clock: Clock.Clock = {
    ...steppingClock(START).clock,
    currentTimeMillis: Effect.sync(() => time),
    currentTimeMillisUnsafe: () => time,
    sleep: () => Effect.suspend(() => ((time += 60_000), reached(), Effect.never)),
  };
  const { calls, attempt } = limitScripted([limitedBy(UNKNOWN), "ok"]);
  const fiber = Effect.runFork(withTransportRetry("claude", "review", "the plan", attempt, Effect.void).pipe(withClock(clock), Effect.provide(layer)));
  await waiting;
  const exit = await Effect.runPromise(Fiber.interrupt(fiber).pipe(Effect.andThen(Fiber.await(fiber))));
  assert.ok(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause));
  assert.deepEqual(calls, [1]);
  assert.deepEqual(usage().filter((l) => l.kind === "usage_limit_wait").map((l) => [l.basis, l.outcome]), [["noKnownEnd", "interrupted"]]);
  beganThenEnded(usage, checkpoint, "interrupted");
});

// The records guard of a read-only call (Claude Code's response to a work review) holds across the wait as across a
// backoff: the program's own writes pass, an outside write to a guarded record halts.
const workRunWithLimit = (onSleep: (repo: string) => void) => {
  const repo = tempRepo();
  const response = respond([["W1-R1-1", "rejected"]]);
  const { layer, probe } = testLayer(repo, {
    steps: [{ output: { questions_for_user: [] }, plan: "v1" }, { output: response, limit: { reset: { kind: "instant", atMs: START + 1000 }, limitType: "five_hour" } }, { output: response }],
    reviews: [{ issues: [] }, { issues: [issue("W1-R1-1")] }, { issues: [] }],
    execs: [finished],
  });
  const { clock } = steppingClock(START, () => Effect.sync(() => onSleep(repo)));
  return { exit: Effect.runPromiseExit(run("task").pipe(Effect.provide(layer), withClock(clock))), probe };
};

test("a read-only call's wait: the program's own writes pass the records guard, and the call is made again", async () => {
  const { exit, probe } = workRunWithLimit(() => undefined);
  assert.ok(Exit.isSuccess(await exit));
  assert.equal(probe.planner.capabilities[2], "readOnly");
  assert.equal(probe.planner.prompts.length, 3);
});

test("a read-only call's wait: an outside edit of conversation.md during it halts with RecordsChanged", async () => {
  const { exit, probe } = workRunWithLimit((repo) => fs.appendFileSync(path.join(repo, "plan-review", TEST_ROOT, "conversation.md"), "an outside edit\n"));
  const error = errorOf(await exit);
  assert.equal(error._tag, "RecordsChanged");
  assert.equal(probe.planner.prompts.length, 2);
});

// Issue #63, the seam of the countdown: each retry announces the start and end of its wait, the end is retryDelays' wait
// after the start, the next attempt starts at that end exactly, and the page's countdown ends at that instant.
test("each retry announces its wait's start and end; the next attempt starts at the end, where the countdown ends", async () => {
  const { layer, ui } = await setup([]);
  const delays = retryDelays({ maxTransportRetries: 2, transportRetryDelaySeconds: 0.01 });
  const { clock, now } = steppingClock(START);
  const { attempt: scriptedAttempt } = scripted(["fault", "fault", "ok"]);
  const starts: number[] = [];
  const attempt = (n: number) => Effect.sync(() => void starts.push(now())).pipe(Effect.andThen(scriptedAttempt(n)));
  const exit = await exitOf(withTransportRetry("codex", "review", "the review", attempt, Effect.void).pipe(withClock(clock)), layer);
  assert.deepEqual(exit, Exit.succeed("reply 3"));
  const waits = ui.notified.flatMap((e) => (e._tag === "TransportRetrying" ? [e] : []));
  assert.equal(waits.length, delays.length);
  waits.forEach((w, k) => {
    assert.equal(w.untilMs - w.fromMs, delays[k]! * 1000);
    assert.equal(w.fromMs, starts[k]);
    assert.equal(starts[k + 1], w.untilMs, "the next attempt starts at the announced end");
    assert.notEqual(countdownView(w, w.untilMs - 1), null);
    assert.equal(countdownView(w, w.untilMs), null);
  });
});

// Issue #157: an execution call whose Claude Code process ended is retried like a transport fault, under the same
// budget; when the retries are used up and the last failure was a process ending, it passes through without a pause.
const SIGBUS_TEXT = "Claude Code process terminated by signal SIGBUS";
const ended = (n: number) => new ProcessEnded({ agent: "claude", message: SIGBUS_TEXT, end: { kind: "signal", signal: "SIGBUS" }, attempts: n });
const claudeFault = () => new TransportFault({ agent: "claude", message: "read ECONNRESET", status: null, networkCode: null });
type EndScript = ReadonlyArray<"ended" | "fault" | "ok">;
const endingScripted = (script: EndScript) => {
  const calls: number[] = [];
  const attempt = (n: number): Effect.Effect<string, ProcessEnded | TransportFault> =>
    Effect.suspend((): Effect.Effect<string, ProcessEnded | TransportFault> => {
      calls.push(n);
      const step = script[calls.length - 1] ?? "ok";
      return step === "ended" ? Effect.fail(ended(n)) : step === "fault" ? Effect.fail(claudeFault()) : Effect.succeed(`reply ${n}`);
    });
  return { calls, attempt };
};
const withRetries = (layer: Layer.Layer<Store | Ui | RunConfig | Decider>, maxTransportRetries: number) =>
  Layer.merge(layer, Layer.succeed(RunConfig, { ...S.defaultConfig, maxTransportRetries, transportRetryDelaySeconds: 0.01 }));

test("a process ending, then success: one retry, notified, said and recorded, then recovered; nothing asked", async () => {
  const { layer, ui, conversation } = await setup([]);
  const { calls, attempt } = endingScripted(["ended", "ok"]);
  const exit = await exitOf(withTransportRetry("claude", "review", prompts.TRANSPORT_WHAT_EXECUTION, attempt, Effect.void), layer);
  assert.deepEqual(exit, Exit.succeed("reply 2"));
  assert.deepEqual(calls, [1, 2]);
  assert.deepEqual(ui.notified.filter((e) => e._tag === "TransportRetrying").map((e) => e._tag === "TransportRetrying" && e.fault), [SIGBUS_TEXT]);
  assert.equal(ui.notified.filter((e) => e._tag === "TransportRecovered").length, 1);
  const line = prompts.transportRetryLine("claude", 1, 2, 0.01, SIGBUS_TEXT);
  assert.ok(ui.said.includes(line));
  assert.ok(conversation().includes(line));
  assert.deepEqual(ui.asked, []);
});

test("a process ending on every attempt: four attempts with three retries, then the last ProcessEnded, nothing asked", async () => {
  const { layer, ui } = await setup([]);
  const { calls, attempt } = endingScripted(["ended", "ended", "ended", "ended", "ok"]);
  const error = errorOf(await exitOf(withTransportRetry("claude", "review", prompts.TRANSPORT_WHAT_EXECUTION, attempt, Effect.void), withRetries(layer, 3)));
  assert.equal(error._tag, "ProcessEnded");
  assert.equal((error as ProcessEnded).attempts, 4);
  assert.deepEqual(calls, [1, 2, 3, 4]);
  assert.deepEqual(ui.notified.filter((e) => e._tag === "TransportRetrying").map((e) => e._tag === "TransportRetrying" && e.delaySeconds), [0.01, 0.02, 0.04]);
  assert.deepEqual(ui.asked, []);
});

test("one budget for both: a transport fault, then process endings until the retries are used up, ends with ProcessEnded", async () => {
  const { layer, ui } = await setup([]);
  const { calls, attempt } = endingScripted(["fault", "ended", "ended", "ended", "ok"]);
  const error = errorOf(await exitOf(withTransportRetry("claude", "review", prompts.TRANSPORT_WHAT_EXECUTION, attempt, Effect.void), withRetries(layer, 3)));
  assert.equal(error._tag, "ProcessEnded");
  assert.deepEqual(calls, [1, 2, 3, 4]);
  assert.deepEqual(ui.asked, []);
});

test("a process ending, then transport faults until the retries are used up: the exhaustion pause is asked", async () => {
  const { layer, ui } = await setup([{ beside: prompts.TRANSPORT_ANSWERS.stop }]);
  const { calls, attempt } = endingScripted(["ended", "fault", "fault", "fault", "ok"]);
  const error = errorOf(await exitOf(withTransportRetry("claude", "review", prompts.TRANSPORT_WHAT_EXECUTION, attempt, Effect.void), withRetries(layer, 3)));
  assert.equal(error._tag, "AgentUnreachable");
  assert.deepEqual(calls, [1, 2, 3, 4]);
  assert.equal(ui.asked.length, 1);
});

test("an interruption during the wait after a process ending ends the call: no further attempt", async () => {
  const { layer } = await setup([]);
  const { calls, attempt } = endingScripted(["ended", "ok"]);
  const slow = Layer.merge(layer, Layer.succeed(RunConfig, { ...S.defaultConfig, maxTransportRetries: 2, transportRetryDelaySeconds: 60 }));
  const fiber = Effect.runFork(withTransportRetry("claude", "review", prompts.TRANSPORT_WHAT_EXECUTION, attempt, Effect.void).pipe(Effect.provide(slow)));
  await new Promise((r) => setTimeout(r, 100));
  const exit = await Effect.runPromise(Fiber.interrupt(fiber).pipe(Effect.andThen(Fiber.await(fiber))));
  assert.ok(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause));
  assert.deepEqual(calls, [1]);
});

// Issue #184 (decision G-R1-1): a clarification request whose retries are used up while the developer still answers agreed
// questions is tried again every five minutes in the background, nothing asked; once he waits for Claude Code, the
// exhaustion pause is asked as before.
const background = (waiting: () => boolean, untilWaiting: Effect.Effect<void> = Effect.never) => ({ kind: "background" as const, waiting: Effect.sync(waiting), untilWaiting });
const BACKGROUND_MS = USAGE_LIMIT_RETRY_SECONDS * 1000;

test("background: exhausted retries go on every five minutes, each try counted and said, nothing asked, until success", async () => {
  const { layer, ui, conversation } = await setup([]);
  const { clock, sleeps } = steppingClock(START);
  const { calls, attempt } = scripted(["fault", "fault", "fault", "fault", "fault", "fault", "ok"]);
  const exit = await exitOf(withTransportRetry("claude", "review", "a clarification turn", attempt, Effect.void, background(() => false)).pipe(withClock(clock)), layer);
  assert.deepEqual(exit, Exit.succeed("reply 7"));
  assert.deepEqual(calls, [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(sleeps, [10, 20, BACKGROUND_MS, BACKGROUND_MS, BACKGROUND_MS, BACKGROUND_MS]);
  assert.deepEqual(ui.asked, []);
  for (const n of [1, 2, 3, 4]) assert.ok(conversation().includes(prompts.backgroundRetryLine("claude", "a clarification turn", n, USAGE_LIMIT_RETRY_SECONDS)), `try ${n} not recorded`);
  assert.deepEqual(ui.notified.filter((e) => e._tag === "TransportRetrying").map((e) => (e._tag === "TransportRetrying" ? e.attempt : 0)), [1, 2]);
});

const wokenBackground = async (answers: ScriptedAnswer[], script: Script) => {
  const { layer, ui } = await setup(answers);
  let waiting = false;
  const woken = await Effect.runPromise(Latch.make(false));
  // The background sleep never ends by itself: only the developer's reaching the end of the list (untilWaiting) wakes it.
  const { clock } = steppingClock(START, (ms) => (ms === BACKGROUND_MS ? Effect.sync(() => void (waiting = true)).pipe(Effect.andThen(woken.open), Effect.andThen(Effect.never)) : Effect.void));
  const { calls, attempt } = scripted(script);
  const exit = await exitOf(withTransportRetry("claude", "review", "a clarification turn", attempt, Effect.void, background(() => waiting, woken.await)).pipe(withClock(clock)), layer);
  return { exit, ui, calls };
};

test("background: the developer waiting ends the try's sleep, and the next exhaustion asks; Stop is AgentUnreachable", async () => {
  const { exit, ui, calls } = await wokenBackground([{ beside: prompts.TRANSPORT_ANSWERS.stop }], ["fault", "fault", "fault", "fault"]);
  assert.equal(errorOf(exit)._tag, "AgentUnreachable");
  assert.deepEqual(calls, [1, 2, 3, 4]);
  assert.equal(ui.asked.length, 1);
});

test("background: Retry again at the question once the developer waits starts a full set", async () => {
  const { exit, ui, calls } = await wokenBackground([{ beside: prompts.TRANSPORT_ANSWERS.retry }], ["fault", "fault", "fault", "fault", "fault", "ok"]);
  assert.deepEqual(exit, Exit.succeed("reply 6"));
  assert.deepEqual(calls, [1, 2, 3, 4, 5, 6]);
  assert.equal(ui.asked.length, 1);
  assert.deepEqual(ui.notified.filter((e) => e._tag === "TransportRetrying").map((e) => (e._tag === "TransportRetrying" ? e.attempt : 0)), [1, 2, 1]);
});

// Issue #201: a fault carrying a network code, once the retries are used up, is tried again with no limit and nothing
// asked, the waits doubling on to the ceiling, each try notified (NetworkRetrying), said and written.
const SETUP_CONFIG = { ...S.defaultConfig, maxTransportRetries: 2, transportRetryDelaySeconds: 0.01 };
const configuredMs = retryDelays(SETUP_CONFIG).map((d) => d * 1000);
const networkMs = (k: number) => networkRetryDelaySeconds(SETUP_CONFIG, k) * 1000;

test("network: faults with a network code beyond the retries are tried again with nothing asked, until success", async () => {
  const { layer, ui, conversation } = await setup([]);
  const { clock, sleeps } = steppingClock(START);
  const { calls, attempt } = scripted(["net", "net", "net", "net", "net", "net", "ok"]);
  const exit = await exitOf(withTransportRetry("codex", "review", "the review", attempt, Effect.void).pipe(withClock(clock)), layer);
  assert.deepEqual(exit, Exit.succeed("reply 7"));
  assert.deepEqual(ui.asked, []);
  const tries = 6 - configuredMs.length;
  const networkSleeps = Array.from({ length: tries }, (_, k) => networkMs(k + 1));
  assert.deepEqual(sleeps, [...configuredMs, ...networkSleeps]);
  assert.equal(ui.notified.filter((e) => e._tag === "TransportRetrying").length, configuredMs.length);
  const network = ui.notified.flatMap((e) => (e._tag === "NetworkRetrying" ? [e] : []));
  assert.deepEqual(network.map((e) => [e.attempt, e.code, e.delaySeconds, e.untilMs - e.fromMs, e.what, e.purpose]), networkSleeps.map((ms, k) => [k + 1, "EAI_AGAIN", ms / 1000, ms, "the review", "review"]));
  for (let k = 1; k <= tries; k++) assert.ok(conversation().includes(prompts.networkRetryLine("codex", "the review", "EAI_AGAIN", k, networkMs(k) / 1000)), `try ${k} not written`);
  assert.equal(ui.notified.at(-1)?._tag, "TransportRecovered");
  assert.deepEqual(calls, [1, 2, 3, 4, 5, 6, 7]);
});

test("network: a fault without a code after network tries asks at that failure", async () => {
  const { layer, ui } = await setup([{ beside: prompts.TRANSPORT_ANSWERS.stop }]);
  const { clock } = steppingClock(START);
  const { calls, attempt } = scripted(["net", "net", "net", "net", "fault"]);
  const error = errorOf(await exitOf(withTransportRetry("codex", "review", "the review", attempt, Effect.void).pipe(withClock(clock)), layer));
  assert.equal(error._tag, "AgentUnreachable");
  assert.equal(ui.asked.length, 1);
  assert.deepEqual(calls, [1, 2, 3, 4, 5]);
});

test("network: an interruption during a network wait ends the call: no further attempt", async () => {
  const { layer, ui } = await setup([]);
  const started = await Effect.runPromise(Latch.make(false));
  const { clock } = steppingClock(START, (ms) => (ms === networkMs(1) ? started.open.pipe(Effect.andThen(Effect.never)) : Effect.void));
  const { calls, attempt } = scripted(["net", "net", "net", "ok"]);
  const fiber = Effect.runFork(withTransportRetry("codex", "review", "the review", attempt, Effect.void).pipe(withClock(clock), Effect.provide(layer)));
  // The wait begins, or the call ends without one (then the assertions below fail rather than hang).
  await Promise.race([Effect.runPromise(started.await), Effect.runPromise(Fiber.await(fiber))]);
  const exit = await Effect.runPromise(Fiber.interrupt(fiber).pipe(Effect.andThen(Fiber.await(fiber))));
  assert.ok(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause));
  assert.deepEqual(calls, [1, 2, 3]);
  assert.equal(ui.notified.filter((e) => e._tag === "NetworkRetrying").length, 1);
});

test("network: the background policy with a coded fault uses the network wait, not five minutes", async () => {
  const { layer, ui } = await setup([]);
  const { clock, sleeps } = steppingClock(START);
  const { attempt } = scripted(["net", "net", "net", "ok"]);
  const exit = await exitOf(withTransportRetry("claude", "review", "a clarification turn", attempt, Effect.void, background(() => false)).pipe(withClock(clock)), layer);
  assert.deepEqual(exit, Exit.succeed("reply 4"));
  assert.deepEqual(sleeps, [...configuredMs, networkMs(1)]);
  assert.deepEqual(ui.asked, []);
});

// Issue #201: the seam between the policy a caller passes and what withTransportRetry does once the retries are used
// up: for every policy, waiting flag and code, the observed action is the one exhaustedStep gives.
const policyOf = (kind: ExhaustionKind, waiting: boolean): Exhaustion => (kind === "background" ? background(() => waiting) : { kind });
for (const kind of ["ask", "fail", "background"] as const) {
  for (const waiting of [false, true]) {
    for (const code of [null, "EAI_AGAIN"] as const) {
      const expected = exhaustedStep(kind, waiting, code).kind;
      test(`seam: ${kind}, waiting ${waiting}, code ${code ?? "none"}: the combinator does ${expected}`, async () => {
        const { layer, ui, conversation } = await setup([{ beside: prompts.TRANSPORT_ANSWERS.stop }]);
        const { clock, sleeps } = steppingClock(START);
        const step = code === null ? "fault" : "net";
        const { attempt } = scripted([...configuredMs.map(() => step), step, "ok"]);
        const exit = await exitOf(withTransportRetry("codex", "review", "the review", attempt, Effect.void, policyOf(kind, waiting)).pipe(withClock(clock)), layer);
        const observed =
          ui.asked.length === 1 ? "ask"
          : Exit.isFailure(exit) && errorOf(exit)._tag === "AgentUnreachable" ? "fail"
          : sleeps.at(-1) === BACKGROUND_MS && conversation().includes(prompts.backgroundRetryLine("codex", "the review", 1, USAGE_LIMIT_RETRY_SECONDS)) ? "background"
          : sleeps.at(-1) === networkMs(1) && ui.notified.some((e) => e._tag === "NetworkRetrying") ? "network"
          : "unknown";
        assert.equal(observed, expected);
      });
    }
  }
}

// Issue #233: a Codex 429 is waited out like a Claude Code limit with no known end, the refusal's own text said first.
import { CODEX_RATE_LIMIT_TYPE } from "../src/limitReset.ts";
test("texts: Codex's rate limit is named as such, and Claude's texts are unchanged (role names)", () => {
  assert.equal(prompts.limitName(CODEX_RATE_LIMIT_TYPE), "rate limit (429 Too Many Requests)");
  assert.match(prompts.usageLimitWaitLine("codex", CODEX_RATE_LIMIT_TYPE, { kind: "noKnownEnd", attempt: 1, passed: null }, START, "M"), /^Reviewer \(Codex\): rate limit \(429 Too Many Requests\) reached; its message did not match a form Interloq reads, so Interloq does not know when the limit ends: "M"\. /);
  assert.equal(prompts.usageLimitTryingAgainLine("codex", CODEX_RATE_LIMIT_TYPE), "Reviewer (Codex): trying again after the wait for the rate limit (429 Too Many Requests)");
  assert.match(prompts.waitEndedLine({ kind: "usageLimit", agent: "codex", limitType: CODEX_RATE_LIMIT_TYPE }), /rate limit \(429 Too Many Requests\)/);
  assert.equal(prompts.limitRefusalLine("codex", "M"), "Reviewer (Codex) refused the request: M");
  for (const limitType of [null, "five_hour", "seven_day", "overage", "unheard_of"]) {
    assert.equal(prompts.usageLimitTryingAgainLine("claude", limitType), "Implementer (Claude Code): trying again after the wait for the usage limit");
    assert.equal(prompts.waitEndedLine({ kind: "usageLimit", agent: "claude", limitType }), "You ended the wait for the usage limit of the implementer (Claude Code); Interloq is trying the request again now");
  }
});

test("a Codex 429: the refusal's text is quoted in the wait line, with no separate refusal line; a Claude limit names no Codex refusal", async () => {
  const M = "exceeded retry limit, last status: 429 Too Many Requests";
  const { layer, ui, conversation, usage, checkpoint } = await setup([]);
  const { clock } = steppingClock(START);
  const { calls, attempt } = limitScripted([new UsageLimited({ agent: "codex", message: M, reset: UNKNOWN, limitType: CODEX_RATE_LIMIT_TYPE }), "ok"]);
  const exit = await exitOf(withTransportRetry("codex", "review", "the plan", attempt, Effect.void).pipe(withClock(clock)), layer);
  assert.deepEqual(exit, Exit.succeed("reply 2"));
  assert.deepEqual(calls, [1, 2]);
  const refusal = prompts.limitRefusalLine("codex", M);
  const waitLine = prompts.usageLimitWaitLine("codex", CODEX_RATE_LIMIT_TYPE, { kind: "noKnownEnd", attempt: 1, passed: null }, START + 300_000, M);
  assert.ok(ui.said.includes(waitLine), "the wait line quoting the refusal was not said");
  assert.ok(!ui.said.includes(refusal) && !conversation().includes(refusal), "a separate refusal line was written");
  assert.ok(conversation().includes(waitLine), "the wait line is not in conversation.md");
  assert.ok(conversation().includes(prompts.usageLimitTryingAgainLine("codex", CODEX_RATE_LIMIT_TYPE)));
  assert.deepEqual(usage().filter((l) => l.kind === "usage_limit_wait").map((l) => [l.agent, l.limit_type, l.outcome]), [["codex", CODEX_RATE_LIMIT_TYPE, "elapsed"]]);
  assert.equal(checkpoint().waiting, null);
  assert.deepEqual(ui.asked, []);

  const claude = await setup([]);
  const claudeRefusal = limitedBy(UNKNOWN, null);
  // The Claude branch's own message, from the refusal value it is given, so the exclusion below is of that message.
  const claudeMessage = claudeRefusal.message;
  const { attempt: claudeAttempt } = limitScripted([claudeRefusal, "ok"]);
  await exitOf(withTransportRetry("claude", "review", "the plan", claudeAttempt, Effect.void).pipe(withClock(steppingClock(START).clock)), claude.layer);
  const SENTINEL = "<sentinel of the Codex refusal>";
  assert.ok(prompts.limitRefusalLine("codex", SENTINEL).includes(SENTINEL), "limitRefusalLine does not contain its message");
  const codexPrefix = prompts.limitRefusalLine("codex", SENTINEL).split(SENTINEL)[0]!;
  const assertNoCodexRefusal = (lines: readonly string[]): void => {
    for (const line of lines) {
      assert.ok(line !== prompts.limitRefusalLine("codex", claudeMessage) && !line.startsWith(codexPrefix), `a Claude limit said a Codex refusal: ${line}`);
    }
  };
  // Positive controls: the exclusion catches the wrong agent's refusal with the branch's actual message, and the prefix names the reviewer (Codex).
  assert.throws(() => assertNoCodexRefusal([prompts.limitRefusalLine("codex", claudeMessage)]));
  assert.ok(codexPrefix.includes(roleAndAgent("codex")) || codexPrefix.includes(theRoleAndAgent("codex")), codexPrefix);
  assertNoCodexRefusal(claude.ui.said);
});

// ---- Issue #243: the exhaustion question beside the call, which Interloq keeps trying ----

test("#243: retries used up with no network code: the question is presented, the call is tried again after USAGE_LIMIT_RETRY_SECONDS with nothing answered, and on success the question is cancelled", async () => {
  const events: RunEvent[] = [];
  const web = await Effect.runPromise(makeWebUi((e) => Effect.sync(() => void events.push(e))));
  const { layer, conversation } = await setup([], noDecider, web);
  const { clock, sleeps } = steppingClock(START);
  const { calls, attempt } = scripted(["fault", "fault", "fault", "ok"]);
  const exit = await exitOf(withTransportRetry("codex", "review", "the review", attempt, Effect.void).pipe(withClock(clock)), layer);
  assert.deepEqual(exit, Exit.succeed("reply 4"));
  assert.deepEqual(calls, [1, 2, 3, 4]);
  assert.ok(sleeps.includes(RETRY_MS), String(sleeps));
  assert.ok(conversation().includes(prompts.transportBesideLine("codex", "the review", 1, USAGE_LIMIT_RETRY_SECONDS)));
  const asked = events.find((e) => e._tag === "Asked" && e.beside !== null);
  assert.ok(asked !== undefined && asked._tag === "Asked");
  assert.ok(events.some((e) => e._tag === "PromptCancelled" && e.prompt === asked.prompt));
  assert.equal(await Effect.runPromise(web.pending), null);
});

test("#243: Stop answered while an attempt is held is honored even where that attempt succeeds", async () => {
  const release = (() => {
    let resolve = () => {};
    return { promise: new Promise<void>((r) => (resolve = r)), resolve: () => resolve() };
  })();
  const { layer, conversation } = await setup([{ beside: prompts.TRANSPORT_ANSWERS.stop, when: () => release.promise }]);
  const { clock } = steppingClock(START);
  let n = 0;
  const attempt = (k: number): Effect.Effect<string, TransportFault> =>
    Effect.suspend(() => (++n <= 3 ? Effect.fail(fault()) : Effect.promise(async () => (release.resolve(), await new Promise((r) => setTimeout(r, 20)), `reply ${k}`))));
  const error = errorOf(await exitOf(withTransportRetry("codex", "review", "the review", attempt, Effect.void).pipe(withClock(clock)), layer));
  assert.equal(error._tag, "AgentUnreachable");
  assert.match(conversation(), /\*\*User decision:\*\* stop/);
});

test("#243: q answered while an attempt is held and never released ends the call at once with UserStopped", async () => {
  const release = (() => {
    let resolve = () => {};
    return { promise: new Promise<void>((r) => (resolve = r)), resolve: () => resolve() };
  })();
  const { layer } = await setup([{ beside: "q", when: () => release.promise }]);
  const { clock } = steppingClock(START);
  let n = 0;
  const attempt = (): Effect.Effect<string, TransportFault> => Effect.suspend(() => (++n <= 3 ? Effect.fail(fault()) : Effect.sync(() => release.resolve()).pipe(Effect.andThen(Effect.never))));
  const error = errorOf(await exitOf(withTransportRetry("codex", "review", "the review", attempt, Effect.void).pipe(withClock(clock)), layer));
  assert.equal(error._tag, "UserStopped");
});

test("#243: Retry again, then a second exhaustion: a second, new question is presented", async () => {
  const { layer, ui } = await setup([{ beside: prompts.TRANSPORT_ANSWERS.retry }, { beside: prompts.TRANSPORT_ANSWERS.stop }]);
  const { clock } = steppingClock(START);
  const { attempt } = scripted(["fault", "fault", "fault", "fault", "fault", "fault"]);
  const error = errorOf(await exitOf(withTransportRetry("codex", "review", "the review", attempt, Effect.void).pipe(withClock(clock)), layer));
  assert.equal(error._tag, "AgentUnreachable");
  const presented = ui.notified.filter((e) => e._tag === "QuestionPresented").map((e) => (e._tag === "QuestionPresented" ? e.question.number : 0));
  assert.equal(presented.length, 2);
  assert.notEqual(presented[0], presented[1]);
});

// ---- W6-R1-1: a question's Scope closed by the call's cleanup even while the question is being presented ----

test("W6-R1-1: the call interrupted while the exhaustion question's record is written: once the write is released, no question is asked and nothing more is written", async () => {
  const repo = tempRepo();
  const store = await Effect.runPromise(makeStore(repo, TEST_ROOT, []).pipe(Effect.provide(platformLayer)));
  await Effect.runPromise(store.init("task"));
  const questionText = prompts.transportExhaustedQuestion("claude", "the call");
  const reached = resolvable();
  const release = resolvable();
  let released = false;
  const afterRelease: string[] = [];
  const held = {
    ...store,
    saveChoice: () => Effect.void,
    converse: (text: string) =>
      Effect.suspend(() => {
        if (released) afterRelease.push(text);
        return text.includes(questionText) ? Effect.promise(() => (reached.resolve(), release.promise)).pipe(Effect.andThen(store.converse(text))) : store.converse(text);
      }),
  };
  const events: RunEvent[] = [];
  const web = await Effect.runPromise(makeWebUi((e) => Effect.sync(() => void events.push(e))));
  const config = { ...S.defaultConfig, maxTransportRetries: 2, transportRetryDelaySeconds: 0.01 };
  const layer = Layer.mergeAll(Layer.succeed(Store, held), Layer.succeed(Ui, web), Layer.succeed(RunConfig, config), Layer.succeed(Decider, noDecider));
  const { clock } = steppingClock(START);
  const { attempt } = scripted(["fault", "fault", "fault", "fault", "fault"]);
  const fiber = Effect.runFork(withTransportRetry("claude", "planning", "the call", attempt, Effect.void).pipe(withClock(clock), Effect.provide(layer)));
  await reached.promise;
  await Effect.runPromise(Fiber.interrupt(fiber));
  const before = events.length;
  released = true;
  release.resolve();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(events.slice(before).filter((e) => e._tag === "Asked" && e.beside !== null).length, 0, "an Asked with beside was published after the release");
  assert.equal(events.filter((e) => e._tag === "Asked" && e.beside !== null).length, 0);
  assert.equal(await Effect.runPromise(web.pending), null);
  assert.deepEqual(afterRelease, []);
});

// ---- Work review 1 of the run of 5 Nov 2026 (W1-R1-1): every wait of the loop observes the open transport question ----

/** Three faults use up the retries and open the question; the fourth attempt fails as `later` says; then `rest`. */
const openThen = (later: UsageLimited | TransportFault, rest: ReadonlyArray<"ok" | "fault"> = []) => {
  const calls: number[] = [];
  const attempt = (n: number): Effect.Effect<string, TransportFault | UsageLimited> =>
    Effect.suspend((): Effect.Effect<string, TransportFault | UsageLimited> => {
      calls.push(n);
      const k = calls.length;
      if (k <= 3) return Effect.fail(fault());
      if (k === 4) return Effect.fail(later);
      return (rest[k - 5] ?? "ok") === "ok" ? Effect.succeed(`reply ${n}`) : Effect.fail(fault());
    });
  return { calls, attempt };
};
/** A clock whose sleep `held` selects never returns, resolving `reached` when it begins. */
const holdingClock = (held: (ms: number) => boolean) => {
  const reached = resolvable();
  const stepping = steppingClock(START, (ms) => (held(ms) ? Effect.sync(() => reached.resolve()).pipe(Effect.andThen(Effect.never)) : Effect.void));
  return { ...stepping, reached };
};
/** The usage-limit wait, an hour away: the only sleep of these scripts longer than ten minutes. */
const LONG_SLEEP = (ms: number) => ms > 600_000;
// The four W1-R1-1 tests' bound exists to catch a wait that never ends: each wait is held
// on the clock and ends only by the answer, and a test that hangs without a bound would run
// to the runner's own limit. It is sized for the whole suite's load, since in issue #219's
// suite run 3 this group ran at two to three times its idle time and one test passed 5 s.
const LOADED_TIMEOUT_MS = 30_000;

test("W1-R1-1: Stop answered during a usage-limit wait after the question opened: AgentUnreachable at once, no further attempt, the wait recorded interrupted", { timeout: LOADED_TIMEOUT_MS }, async () => {
  const { clock, reached } = holdingClock(LONG_SLEEP);
  const { layer, conversation, usage } = await setup([{ beside: prompts.TRANSPORT_ANSWERS.stop, when: () => reached.promise }]);
  const { calls, attempt } = openThen(limited(START + 3_600_000));
  const error = errorOf(await exitOf(withTransportRetry("codex", "review", "the review", attempt, Effect.void).pipe(withClock(clock)), layer));
  assert.equal(error._tag, "AgentUnreachable");
  assert.deepEqual(calls, [1, 2, 3, 4]);
  const line = prompts.transportDecisionLine("stop", "codex", "the review");
  assert.equal(conversation().split(line).length - 1, 1);
  assert.deepEqual(usage().filter((l) => l.kind === "usage_limit_wait").map((l) => l.outcome), ["interrupted"]);
});

test("W1-R1-1: Stop answered during a network wait after the question opened: AgentUnreachable at once, no further attempt", { timeout: LOADED_TIMEOUT_MS }, async () => {
  const { clock, reached } = holdingClock((ms) => ms === networkMs(1));
  const { layer } = await setup([{ beside: prompts.TRANSPORT_ANSWERS.stop, when: () => reached.promise }]);
  const { calls, attempt } = openThen(fault("read ECONNRESET", "ECONNRESET"));
  const error = errorOf(await exitOf(withTransportRetry("codex", "review", "the review", attempt, Effect.void).pipe(withClock(clock)), layer));
  assert.equal(error._tag, "AgentUnreachable");
  assert.deepEqual(calls, [1, 2, 3, 4]);
});

test("W1-R1-1: q answered during a usage-limit wait after the question opened: UserStopped at once", { timeout: LOADED_TIMEOUT_MS }, async () => {
  const { clock, reached } = holdingClock(LONG_SLEEP);
  const { layer } = await setup([{ beside: "q", when: () => reached.promise }]);
  const { calls, attempt } = openThen(limited(START + 3_600_000));
  const error = errorOf(await exitOf(withTransportRetry("codex", "review", "the review", attempt, Effect.void).pipe(withClock(clock)), layer));
  assert.equal(error._tag, "UserStopped");
  assert.deepEqual(calls, [1, 2, 3, 4]);
});

test("W1-R1-1: Retry again answered during a usage-limit wait: the question closed, the counters reset, the next attempt at once", { timeout: LOADED_TIMEOUT_MS }, async () => {
  const { clock, reached } = holdingClock(LONG_SLEEP);
  const { layer, ui, conversation } = await setup([{ beside: prompts.TRANSPORT_ANSWERS.retry, when: () => reached.promise }]);
  const { calls, attempt } = openThen(limited(START + 3_600_000), ["fault", "ok"]);
  const exit = await exitOf(withTransportRetry("codex", "review", "the review", attempt, Effect.void).pipe(withClock(clock)), layer);
  assert.deepEqual(exit, Exit.succeed("reply 6"));
  assert.deepEqual(calls, [1, 2, 3, 4, 5, 6]);
  assert.ok(conversation().includes(prompts.transportDecisionLine("retry", "codex", "the review")));
  // The fault after Retry again gets the first retry of a fresh set, not the question.
  assert.deepEqual(ui.notified.flatMap((e) => (e._tag === "TransportRetrying" ? [e.attempt] : [])), [1, 2, 1]);
  assert.equal(ui.notified.filter((e) => e._tag === "QuestionPresented").length, 1);
});

// Issue #251: a Codex limit is waited out whatever the exhaustion policy, since the usage-limit branch precedes them all.
import { CODEX_CAPACITY_TYPE } from "../src/limitReset.ts";
import { FAIL } from "../src/retry.ts";
for (const [name, policy] of [["FAIL", () => FAIL], ["background", () => background(() => false)]] as const) {
  test(`a Codex limit under the ${name} exhaustion is waited out with nothing asked, and the attempt after it succeeds`, async () => {
    const { layer, ui } = await setup([]);
    const { clock, sleeps } = steppingClock(START);
    const { calls, attempt } = limitScripted([new UsageLimited({ agent: "codex", message: "Selected model is at capacity.", reset: UNKNOWN, limitType: CODEX_CAPACITY_TYPE }), "ok"]);
    const exit = await exitOf(withTransportRetry("codex", "review", "the plan", attempt, Effect.void, policy()).pipe(withClock(clock)), layer);
    assert.deepEqual(exit, Exit.succeed("reply 2"));
    assert.deepEqual(calls, [1, 2]);
    assert.deepEqual(sleeps, [USAGE_LIMIT_RETRY_SECONDS * 1000]);
    assert.deepEqual(ui.asked, []);
  });
}

// Issue #276: the agent is read after every attempt, so a turn that moved to the Claude Code reviewer is named as its.
test("an agent read after every attempt: codex before the fault, claudeReviewer after it, names the retry by the reviewer", async () => {
  const { layer, ui, conversation } = await setup([]);
  const { attempt } = scripted(["fault", "fault", "ok"]);
  let current: "codex" | "claudeReviewer" = "codex";
  // The first attempt fails on Codex; the second fails after the turn moved to the Claude Code reviewer.
  const moving = (n: number) => attempt(n).pipe(Effect.tapError(() => Effect.sync(() => void (current = n === 1 ? "codex" : "claudeReviewer"))));
  const exit = await exitOf(withTransportRetry(Effect.sync(() => current), "review", "the review", moving, Effect.void), layer);
  assert.deepEqual(exit, Exit.succeed("reply 3"));
  const retrying = ui.notified.flatMap((e) => (e._tag === "TransportRetrying" ? [e.agent] : []));
  assert.deepEqual(retrying, ["codex", "claudeReviewer"]);
  assert.ok(conversation().includes(prompts.transportRetryLine("codex", 1, 2, 0.01, "stream disconnected before completion")));
  assert.ok(conversation().includes(prompts.transportRetryLine("claudeReviewer", 2, 2, 0.02, "stream disconnected before completion")));
});
