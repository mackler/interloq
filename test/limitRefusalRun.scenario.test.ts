// Issue #264 (the report of the run of #261: 3,518 refusal lines in 13 hours): while one limit lasts, its repeated
// refusals are said and written as one line with a count and the time of the latest try, replaced in place, beside the
// first refusal's own lines. The scripted turns fail by the adapter's own mapping (turnFailure of src/codex.ts).
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Clock, Effect, Fiber } from "effect";
import { CODEX_USAGE_LIMIT_TYPE, USAGE_LIMIT_MARGIN_SECONDS, USAGE_LIMIT_RETRY_SECONDS } from "../src/limitReset.ts";
import { exitCodeOf, program } from "../src/program.ts";
import * as prompts from "../src/prompts.ts";
import type { UiEvent } from "../src/uiEvents.ts";
import { finished, runDirOf, scriptedStart, steppingClock, tempRepo, testWiring, type ReviewStep } from "./helpers.ts";

const START = Date.UTC(2026, 10, 10, 1, 10);
const RETRY_MS = USAGE_LIMIT_RETRY_SECONDS * 1000;
const MARGIN_MS = USAGE_LIMIT_MARGIN_SECONDS * 1000;
const UNREAD = "You've hit your usage limit. Try again later.";
const unread: ReviewStep = { issues: [], failure: UNREAD };
const noQuestions = { questions_for_user: [] };
type Waiting = Extract<UiEvent, { _tag: "UsageLimitWaiting" }>;
const waitingOf = (notified: readonly UiEvent[]): Waiting[] => notified.filter((e): e is Waiting => e._tag === "UsageLimitWaiting");
const occurrences = (text: string, part: string): number => text.split(part).length - 1;
const conversationAt = (project: string): string => fs.readFileSync(path.join(runDirOf(project), "conversation.md"), "utf8");
const implementation = (refusals: readonly ReviewStep[]) =>
  testWiring(tempRepo(), { steps: [{ output: noQuestions, plan: "v1" }], reviews: [...refusals, { issues: [] }, { issues: [] }], execs: [finished] });

test("(1) three refusals with an unread text: the first's lines and one aggregate line, current during the third wait", async () => {
  const { wiring, probe } = implementation([unread, unread, unread]);
  let during: string | null = null;
  let sleepCount = 0;
  const { clock } = steppingClock(START, () =>
    Effect.sync(() => {
      sleepCount++;
      if (sleepCount === 3) during = conversationAt(probe.project);
    }),
  );
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)).pipe(Effect.provideService(Clock.Clock, clock)));
  assert.equal(code, 0);
  const aggregate = prompts.limitRefusalsLine("codex", CODEX_USAGE_LIMIT_TYPE, 3, START, START + 2 * RETRY_MS, START + 3 * RETRY_MS);
  assert.ok(during !== null);
  const held: string = during;
  assert.equal(occurrences(held, aggregate), 1, held);
  assert.equal(occurrences(held, "refused the request 2 times"), 0, held);
  const conversation = conversationAt(probe.project);
  const [first] = waitingOf(probe.ui.notified);
  assert.ok(first !== undefined);
  const firstLine = prompts.usageLimitWaitLine("codex", CODEX_USAGE_LIMIT_TYPE, first.basis, first.untilMs, UNREAD);
  const tryingAgain = prompts.usageLimitTryingAgainLine("codex", CODEX_USAGE_LIMIT_TYPE);
  assert.equal(occurrences(conversation, firstLine), 1);
  assert.equal(occurrences(conversation, tryingAgain), 1, "a later wait's trying-again line was written");
  assert.equal(occurrences(conversation, aggregate), 1);
  assert.equal(occurrences(conversation, "Interloq makes try"), 1, "a later wait's line was written");
  assert.equal(waitingOf(probe.ui.notified).length, 3, "every wait is still announced to the page");
  assert.ok(probe.ui.said.includes(aggregate), "the aggregate line was not said");
});

test("(2) three refusals with the same recorded reset: one lifted line written, three lifts notified", async () => {
  const reset = START + 3_600_000;
  const same: ReviewStep = { issues: [], failure: UNREAD, failureReset: { kind: "instant", atMs: reset } };
  const { wiring, probe } = implementation([same, same, same]);
  const { clock, sleeps } = steppingClock(START);
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)).pipe(Effect.provideService(Clock.Clock, clock)));
  assert.equal(code, 0);
  const second = reset + MARGIN_MS;
  const third = second + MARGIN_MS;
  assert.deepEqual(sleeps, [reset + MARGIN_MS - START, MARGIN_MS, MARGIN_MS]);
  const conversation = conversationAt(probe.project);
  assert.equal(occurrences(conversation, prompts.limitRefusalLine("codex", UNREAD)), 1);
  assert.equal(occurrences(conversation, "has lifted"), 1, conversation);
  assert.equal(occurrences(conversation, prompts.limitRefusalsLine("codex", CODEX_USAGE_LIMIT_TYPE, 3, START, third, third + MARGIN_MS)), 1, conversation);
  assert.equal(occurrences(conversation, "Interloq waits until"), 1, conversation);
  assert.equal(probe.ui.notified.filter((e) => e._tag === "UsageLimitLifted").length, 3);
  void second;
});

test("(3) Stop task during the third wait ends the run with 130, the aggregate line naming 3", async () => {
  const { wiring, probe } = implementation([unread, unread, unread]);
  let reached: () => void = () => undefined;
  const waiting = new Promise<void>((r) => (reached = r));
  let sleepCount = 0;
  const { clock } = steppingClock(START, () => Effect.suspend(() => (++sleepCount === 3 ? (reached(), Effect.never) : Effect.void)));
  const fiber = Effect.runFork(Effect.scoped(program(scriptedStart(probe.project), wiring)).pipe(Effect.provideService(Clock.Clock, clock)));
  const ended = Effect.runPromise(Fiber.await(fiber)).then(() => assert.fail("the run ended before the third wait began"));
  await Promise.race([waiting, ended]);
  const exit = await Effect.runPromise(Fiber.interrupt(fiber).pipe(Effect.andThen(Fiber.await(fiber))));
  assert.equal(exitCodeOf(exit), 130);
  assert.equal(occurrences(conversationAt(probe.project), prompts.limitRefusalsLine("codex", CODEX_USAGE_LIMIT_TYPE, 3, START, START + 2 * RETRY_MS, START + 3 * RETRY_MS)), 1);
});

test("(4) a refusal, a transport fault, then a refusal: two runs of one refusal each, and no aggregate line", async () => {
  const { wiring, probe } = implementation([unread, { issues: [], fault: "stream disconnected" }, unread]);
  const { clock } = steppingClock(START);
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)).pipe(Effect.provideService(Clock.Clock, clock)));
  assert.equal(code, 0);
  const conversation = conversationAt(probe.project);
  assert.equal(occurrences(conversation, "times for its"), 0, conversation);
  assert.equal(occurrences(conversation, "Interloq makes try 1"), 2, conversation);
});
