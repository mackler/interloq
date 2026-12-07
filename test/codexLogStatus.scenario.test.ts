// Issue #270: the halt of the implementation run of #261. A code review's parts, each refused once with a recorded 429
// whose CLI's exit text names websocket 403s, wait out the rate limit as behavior 14 says, nothing asked, and the run
// ends 0 once Codex accepts. The scripted turns fail by the adapter's own mapping (turnFailure of src/codex.ts).
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Clock, Effect, Fiber } from "effect";
import { CODEX_RATE_LIMIT_TYPE, USAGE_LIMIT_RETRY_SECONDS } from "../src/limitReset.ts";
import { program } from "../src/program.ts";
import { type CodexFailureText, codexFailureMessage, exitText } from "../src/codexArgs.ts";
import * as prompts from "../src/prompts.ts";
import { REVIEW_PURPOSE } from "../src/services.ts";
import type { UiEvent } from "../src/uiEvents.ts";
import { HALT, HALT_CAUSE, HALT_STDERR, HALTED_TEXT } from "./codexHalt270.ts";
import { limitEntries } from "./limitEntries.ts";
import { fakeTrackerOf, finished, heldClock, scriptedItem, scriptedStart, steppingClock, tempRepo, testWiring } from "./helpers.ts";

/** Polls `done` every 10 ms in real time until it holds, failing with `why()` after `ms`. */
const within = async (ms: number, done: () => boolean, why: () => string): Promise<void> => {
  const deadline = Date.now() + ms;
  while (!done()) {
    if (Date.now() > deadline) throw new Error(why());
    await new Promise((r) => setTimeout(r, 10));
  }
};

/**
 * The bound of a whole scripted run's progress in real time: 60 s, because 10 s failed under `npm test`'s load in suite
 * run 1 of issue #270, as `RUN_LEVEL_MS` of `test/suitePartsHarness.ts` for the same reason.
 */
const RUN_LEVEL_MS = 60_000;

const START = Date.UTC(2026, 10, 27, 0, 13);
const read = (dir: string, file: string) => fs.readFileSync(path.join(dir, file), "utf8");
type Waiting = Extract<UiEvent, { _tag: "UsageLimitWaiting" }>;

test("a code review whose two parts are refused with #261's halt waits for each, says the wait, and ends 0", { timeout: 3 * RUN_LEVEL_MS }, async () => {
  const { wiring, probe } = testWiring(tempRepo(), {
    tracker: fakeTrackerOf([scriptedItem]),
    steps: [{ output: { questions_for_user: [] }, plan: "v1" }],
    reviews: [{ issues: [] }, { issues: [], failure: HALT }, { issues: [] }],
    partReviews: { "step-S1": [{ issues: [], failure: HALT }, { issues: [] }] },
    execs: [finished],
    execScripts: [{ reports: [["S1", "started"], ["S1", "done"]] }],
  });
  // A held clock moves only when the test advances it, so both parts compute their deadlines from one instant and
  // each sleep is the whole retry interval, whatever order they register in.
  const { clock, advance, sleeps } = heldClock(START);
  const interval = USAGE_LIMIT_RETRY_SECONDS * 1000;
  const fiber = Effect.runFork(Effect.scoped(program(scriptedStart(probe.project), wiring)).pipe(Effect.provideService(Clock.Clock, clock)));
  let ended = false;
  try {
    await within(
      RUN_LEVEL_MS,
      () => sleeps().length >= 2,
      () => `two waits expected, sleeps: ${JSON.stringify(sleeps())}; last lines said: ${JSON.stringify(probe.ui.said.slice(-5))}`,
    );
    assert.deepEqual(sleeps(), [interval, interval]);
    advance(interval);
    const code = await Promise.race([
      Effect.runPromise(Fiber.join(fiber)),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`the run did not end within ${RUN_LEVEL_MS / 1000} s; sleeps: ${JSON.stringify(sleeps())}`)), RUN_LEVEL_MS).unref()),
    ]);
    ended = true;
    assert.equal(code, 0);
  } finally {
    if (!ended) await Effect.runPromise(Fiber.interrupt(fiber));
  }
  assert.deepEqual(probe.ui.asked, []);
  const waits = probe.ui.notified.filter((e): e is Waiting => e._tag === "UsageLimitWaiting");
  assert.deepEqual(
    waits.map((w) => [w.agent, w.purpose, w.limitType, w.basis.kind]),
    [
      ["codex", REVIEW_PURPOSE, CODEX_RATE_LIMIT_TYPE, "noKnownEnd"],
      ["codex", REVIEW_PURPOSE, CODEX_RATE_LIMIT_TYPE, "noKnownEnd"],
    ],
  );
  const conversation = read(probe.dir, "conversation.md");
  const refusal = prompts.limitRefusalLine("codex", HALTED_TEXT);
  // Issue #264: each wait with no known end quotes the refusal in its own line, with no separate refusal line.
  assert.ok(!conversation.includes(refusal), "a separate refusal line was written");
  for (const said of waits.map((w) => prompts.usageLimitWaitLine("codex", CODEX_RATE_LIMIT_TYPE, w.basis, w.untilMs, HALTED_TEXT))) {
    assert.ok(probe.ui.said.includes(said), said);
    assert.ok(conversation.includes(said), said);
  }
  const usageWaits = read(probe.dir, "usage.jsonl").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l.kind === "usage_limit_wait");
  assert.deepEqual(usageWaits.map((w) => [w.agent, w.limit_type, w.outcome]), [
    ["codex", CODEX_RATE_LIMIT_TYPE, "elapsed"],
    ["codex", CODEX_RATE_LIMIT_TYPE, "elapsed"],
  ]);
  assert.deepEqual(waits.map((w) => w.untilMs - w.fromMs), [interval, interval]);
  assert.deepEqual(sleeps(), [interval, interval]);
});

// Issue #264 (W1-R1-S4-3, W2-R1-S10-1): one call refused twice for #261's limit, the second refusal's CLI exit text
// carrying other timestamps, is one run of refusals of the same limit: its first wait's lines and one aggregate line, no
// second wait line or trying-again line.
const LATER_STDERR = HALT_STDERR.replaceAll("2026-11-27T00:1", "2026-11-27T00:2");
const HALT_LATER: CodexFailureText = { kind: "recorded", cause: HALT_CAUSE, exit: exitText({ code: 1, signal: null }, LATER_STDERR) ?? "" };
test("a plan review refused twice with #261's halt writes the first wait's lines and one aggregate line, and ends 0", async () => {
  assert.notEqual(codexFailureMessage(HALT), codexFailureMessage(HALT_LATER), "the two refusals' messages must differ");
  const { wiring, probe } = testWiring(tempRepo(), {
    tracker: fakeTrackerOf([scriptedItem]),
    steps: [{ output: { questions_for_user: [] }, plan: "v1" }],
    reviews: [{ issues: [], failure: HALT }, { issues: [], failure: HALT_LATER }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  const { clock } = steppingClock(START);
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)).pipe(Effect.provideService(Clock.Clock, clock)));
  assert.equal(code, 0);
  const interval = USAGE_LIMIT_RETRY_SECONDS * 1000;
  const [first] = probe.ui.notified.filter((e): e is Waiting => e._tag === "UsageLimitWaiting");
  assert.ok(first !== undefined);
  const conversation = read(probe.dir, "conversation.md");
  assert.deepEqual(limitEntries(conversation), [
    prompts.usageLimitWaitLine("codex", CODEX_RATE_LIMIT_TYPE, first.basis, first.untilMs, HALTED_TEXT),
    prompts.usageLimitTryingAgainLine("codex", CODEX_RATE_LIMIT_TYPE),
    prompts.limitRefusalsLine("codex", CODEX_RATE_LIMIT_TYPE, 2, START, START + interval, START + 2 * interval),
  ]);
  assert.ok(!conversation.includes(prompts.limitRefusalLine("codex", HALTED_TEXT)), "a separate refusal line was written");
});

// Issue #270 (W1-R1-1): a plan review's recorded 503 whose CLI log names ENETDOWN carries no network code, so once its
// retries are used up the exhaustion question opens beside the call, and no wait for the network begins.
const R503: CodexFailureText = { kind: "recorded", cause: "HTTP 503 Service Unavailable", exit: exitText({ code: 1, signal: null }, "connect failed: ENETDOWN\n") ?? "" };
const openingBefore = (line: (sentinel: string) => string): string => {
  const sentinel = "\u0000";
  const text = line(sentinel);
  return text.slice(0, text.indexOf(sentinel));
};

test("a plan review's recorded 503 whose log names ENETDOWN opens the transport question and never waits for the network", async () => {
  const { wiring, probe } = testWiring(tempRepo(), {
    tracker: fakeTrackerOf([scriptedItem]),
    config: { maxTransportRetries: 1 },
    steps: [{ output: { questions_for_user: [] }, plan: "v1" }],
    reviews: [{ issues: [], failure: R503 }, { issues: [], failure: R503 }, { issues: [] }, { issues: [] }],
    partReviews: { "step-S1": [{ issues: [] }] },
    execs: [finished],
    execScripts: [{ reports: [["S1", "started"], ["S1", "done"]] }],
  });
  const { clock, sleeps } = steppingClock(START);
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)).pipe(Effect.provideService(Clock.Clock, clock)));
  assert.equal(code, 0);
  assert.deepEqual(probe.ui.notified.filter((e) => e._tag === "NetworkRetrying"), []);
  const transport = probe.ui.notified.flatMap((e) => (e._tag === "QuestionPresented" && e.question.origin.kind === "transport" ? [e.question.origin] : []));
  assert.deepEqual(transport.map((o) => [o.agent, o.attempts]), [["codex", 2]]);
  // The words networkRetryLine puts between the call and its network code, which no other line says.
  const sample = prompts.networkRetryLine("codex", "\u0000", "ENETDOWN", 1, 1);
  const networkWords = sample.slice(sample.indexOf("\u0000") + 1, sample.indexOf("ENETDOWN"));
  assert.ok(!probe.ui.said.some((line) => line.includes(networkWords)), networkWords);
  const conversation = read(probe.dir, "conversation.md");
  assert.ok(!conversation.includes(networkWords), networkWords);
  for (const answer of ["retry", "stop"] as const) {
    const decision = openingBefore((what) => prompts.transportDecisionLine(answer, "codex", what));
    assert.ok(!conversation.includes(decision), decision);
  }
  assert.deepEqual(sleeps, [5000, USAGE_LIMIT_RETRY_SECONDS * 1000]);
});
