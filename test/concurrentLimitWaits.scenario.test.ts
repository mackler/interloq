// Issue #264 (W2-R3-1): a code review's parts run at once (issue #252), so two waits for a usage limit can overlap. Each
// wait's end is notified by its own event (UsageLimitWaitEnded), whatever ends it, and the checkpoint's note is the
// active wait that ends latest, never cleared by another wait's end. The scripted turns fail by the adapter's mapping.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Clock, Effect, Exit, Fiber } from "effect";
import { exitCodeOf, program } from "../src/program.ts";
import type { StoreShape } from "../src/services.ts";
import type { UiEvent } from "../src/uiEvents.ts";
import { emptyRun, foldEvent, type RunView } from "../web/src/state.ts";
import { longWaitNoticeOf } from "../web/src/longWait.ts";
import { codexRetryTextAt, fakeTrackerOf, finished, heldClock, scriptedItem, scriptedStart, tempRepo, testWiring } from "./helpers.ts";

const RUN_LEVEL_MS = 60_000;
const START = Date.UTC(2026, 10, 27, 0, 13);
const refusalAt = (ms: number): string => `You've hit your usage limit. Visit https://chatgpt.com/codex/settings/usage to purchase more credits or ${codexRetryTextAt(ms, "UTC")}.`;
const LONG = refusalAt(START + 2 * 86_400_000);
const SHORT = refusalAt(START + 120_000);
type Waiting = Extract<UiEvent, { _tag: "UsageLimitWaiting" }>;
const waitingOf = (events: readonly UiEvent[]): Waiting[] => events.filter((e): e is Waiting => e._tag === "UsageLimitWaiting");
const endsOf = (events: readonly UiEvent[]): number[] => events.flatMap((e) => (e._tag === "UsageLimitWaitEnded" ? [e.wait] : []));

/** S26: the run's events folded through the page's reducer, as a tab folds them. */
const folded = (events: readonly UiEvent[]): RunView =>
  events.reduce(
    (r, event) => foldEvent(r, { time: new Date(START).toISOString(), event: { _tag: "Notified", event } }),
    foldEvent(emptyRun(1), { time: new Date(START).toISOString(), event: { _tag: "Started", task: "t", project: "/p", location: "/p", mode: "implementation", item: { id: "1", title: "t" } } as never }),
  );

/** Polls `done` every 10 ms in real time until it holds, failing with `why()` after `ms`. */
const within = async (ms: number, done: () => boolean, why: () => string): Promise<void> => {
  const deadline = Date.now() + ms;
  while (!done()) {
    if (Date.now() > deadline) throw new Error(why());
    await new Promise((r) => setTimeout(r, 10));
  }
};

/** An implementation run whose code review has a whole part refused until two days ahead and a step part two minutes ahead. */
export const overlapping = (store?: (s: StoreShape) => StoreShape) => {
  const { wiring, probe } = testWiring(tempRepo(), {
    tracker: fakeTrackerOf([scriptedItem]),
    steps: [{ output: { questions_for_user: [] }, plan: "v1" }],
    reviews: [{ issues: [] }, { issues: [], failure: LONG }, { issues: [] }],
    partReviews: { "stage-1": [{ issues: [], failure: SHORT }, { issues: [] }] },
    execs: [finished],
    execScripts: [{ reports: [["S1", "started"], ["S1", "done"]] }],
    ...(store === undefined ? {} : { store }),
  });
  const held = heldClock(START);
  const fiber = Effect.runFork(Effect.scoped(program(scriptedStart(probe.project), wiring)).pipe(Effect.provideService(Clock.Clock, held.clock)));
  const exit = () =>
    Promise.race([
      Effect.runPromise(Fiber.await(fiber)),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`the run did not end within ${RUN_LEVEL_MS / 1000} s`)), RUN_LEVEL_MS).unref()),
    ]);
  /** Both waits announced and asleep; the short one advanced past and the step part's next call made. Returns the two waits. */
  const shortEnded = async () => {
    await within(RUN_LEVEL_MS, () => waitingOf(probe.ui.notified).length >= 2, () => `two waits expected; said: ${JSON.stringify(probe.ui.said.slice(-5))}`);
    const waits = waitingOf(probe.ui.notified);
    const [long, short] = [...waits].sort((a, b) => b.untilMs - b.fromMs - (a.untilMs - a.fromMs));
    assert.ok(long !== undefined && short !== undefined);
    await held.sleepRegistered(long.untilMs - long.fromMs);
    await held.sleepRegistered(short.untilMs - short.fromMs);
    held.advance(short.untilMs - short.fromMs);
    await within(RUN_LEVEL_MS, () => probe.reviewer.partPrompts.length >= 2, () => "the step part was not called again");
    return { long, short };
  };
  const note = () => (JSON.parse(fs.readFileSync(path.join(probe.dir, "checkpoint.json"), "utf8")) as { waiting: unknown }).waiting;
  return { probe, held, fiber, exit, shortEnded, note };
};

test("(a) the short wait's end leaves the long wait's note and notifies only its own end; the long wait's end clears it", { timeout: 3 * RUN_LEVEL_MS }, async () => {
  const { probe, held, fiber, exit, shortEnded, note } = overlapping();
  try {
    const { long, short } = await shortEnded();
    assert.deepEqual(note(), { agent: "codex", limit_type: long.limitType, basis: "reset", from: new Date(long.fromMs).toISOString(), until: new Date(long.untilMs).toISOString() });
    assert.deepEqual(endsOf(probe.ui.notified), [short.wait]);
    // S26: after the short wait lifted and the step part's call started again, the page still announces the long wait.
    assert.equal(longWaitNoticeOf(folded(probe.ui.notified))?.untilMs, long.untilMs);
    held.advance(long.untilMs - long.fromMs - (short.untilMs - short.fromMs));
    assert.equal(exitCodeOf(await exit()), 0);
    assert.equal(note(), null);
    assert.deepEqual(endsOf(probe.ui.notified), [short.wait, long.wait]);
    assert.deepEqual(folded(probe.ui.notified).limitWaits, []);
  } finally {
    await Effect.runPromise(Fiber.interrupt(fiber));
  }
});

test("(b) the long wait ended early after the short one lifted: the note cleared, its end notified, the run ends 0", { timeout: 3 * RUN_LEVEL_MS }, async () => {
  const { probe, fiber, exit, shortEnded, note } = overlapping();
  try {
    const { long, short } = await shortEnded();
    assert.equal(await Effect.runPromise(probe.ui.endWait(long.wait)), "ended");
    assert.equal(exitCodeOf(await exit()), 0);
    assert.equal(note(), null);
    assert.deepEqual(endsOf(probe.ui.notified), [short.wait, long.wait]);
    assert.deepEqual(folded(probe.ui.notified).limitWaits, []);
    assert.deepEqual(folded(probe.ui.notified).limitWaits, []);
  } finally {
    await Effect.runPromise(Fiber.interrupt(fiber));
  }
});

test("(c) Stop task after the short wait lifted: 130, the note cleared, an end for every begun wait", { timeout: 3 * RUN_LEVEL_MS }, async () => {
  const { probe, fiber, exit, shortEnded, note } = overlapping();
  await shortEnded();
  await Effect.runPromise(Fiber.interrupt(fiber));
  assert.equal(exitCodeOf(await exit()), 130);
  assert.equal(note(), null);
  assert.deepEqual([...endsOf(probe.ui.notified)].sort(), waitingOf(probe.ui.notified).map((w) => w.wait).sort());
  assert.deepEqual(folded(probe.ui.notified).limitWaits, []);
});

test("(d) Stop task while a wait's line is being written: every begun wait's end is notified after it", { timeout: 3 * RUN_LEVEL_MS }, async () => {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((r) => (release = r));
  let reached: () => void = () => undefined;
  const atHold = new Promise<void>((r) => (reached = r));
  let held = false;
  const store = (s: StoreShape): StoreShape => ({
    ...s,
    converse: (markdown) =>
      !held && markdown.includes("Interloq waits until") ? ((held = true), reached(), Effect.promise(() => gate).pipe(Effect.andThen(s.converse(markdown)))) : s.converse(markdown),
  });
  const { probe, fiber, exit } = overlapping(store);
  await atHold;
  const stopping = Effect.runPromise(Fiber.interrupt(fiber));
  await new Promise((r) => setTimeout(r, 100));
  release();
  await stopping;
  const ended = await exit();
  assert.ok(Exit.isFailure(ended));
  assert.equal(exitCodeOf(ended), 130);
  const events = probe.ui.notified;
  for (const w of waitingOf(events)) {
    const begun = events.indexOf(w);
    assert.ok(events.some((e, i) => i > begun && e._tag === "UsageLimitWaitEnded" && e.wait === w.wait), `no end event after wait ${w.wait}`);
  }
  assert.ok(waitingOf(events).length >= 1);
  assert.deepEqual(folded(events).limitWaits, []);
});
