// Issue #261: the harness of the suite-parts scenarios: an implementation run over testWiring on a held Clock, whose
// suite writes its counts file in stages; bounded waits for the page's notifications and for the file's lines.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { Clock, Effect, Fiber } from "effect";
import { program } from "../src/program.ts";
import { encodeSuiteLine, readSuiteLines, SUITE_LINE_VERSION, SUITE_PARTS_POLL_MS, type CommandReport, type SuiteLine, type SuitePart } from "../src/testCounts.ts";
import type { SuiteResult } from "../src/suite.ts";
import type { UiEvent } from "../src/uiEvents.ts";
import type { StoreShape } from "../src/services.ts";
import { FileSystemError } from "../src/errors.ts";
import { Option, Result } from "effect";
import { finished, heldClock, scriptedStart, type ScriptedSuiteResult, tempRepo, type TestOptions, testWiring } from "./helpers.ts";

export const START = Date.UTC(2026, 10, 26, 9, 0, 0);
export const iso = (ms: number): string => new Date(ms).toISOString();
const noQuestions = { questions_for_user: [] };
/** One iteration: a plan, its review, an execution and its code review, each finding nothing. */
export const ONE: TestOptions = { steps: [{ output: noQuestions, plan: "v1" }], reviews: [{ issues: [] }, { issues: [] }], execs: [finished] };
/** Two iterations, the second after a failed suite run. */
export const TWO: TestOptions = {
  steps: [{ output: noQuestions, plan: "v1" }, { output: noQuestions, plan: "v2" }],
  reviews: [{ issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }],
  execs: [finished, finished],
};
export const SUITE = "./suite.sh";
export const timedOut: SuiteResult = { _tag: "Failed", reason: { kind: "timedOut", ms: 2_400_000 }, output: "", ms: 2_400_000 };
export const exitFailed: SuiteResult = { _tag: "Failed", reason: { kind: "exit", code: 1 }, output: "not ok\n", ms: 10 };
export const passedResult: SuiteResult = { _tag: "Passed", output: "all passed\n", ms: 10 };

export const passed = (name: string, n = 3): CommandReport => ({ _tag: "Counted", name, outcome: "passed", scope: "whole", counts: { passed: n, failed: 0, skipped: 0 } });
export const announceLine = (names: readonly [string, ...string[]]) => (at: string) => encodeSuiteLine({ kind: "parts", version: SUITE_LINE_VERSION, names, at });
export const startedLine = (name: string) => (at: string) => encodeSuiteLine({ kind: "started", name, at });
export const endedLine = (report: CommandReport) => (at: string) => encodeSuiteLine({ kind: "ended", report, at });

/** The gates and the runs of the current test, released and interrupted by `releaseAll` whatever its outcome. */
let openGates: (() => void)[] = [];
let tracked: { fiber: Fiber.Fiber<unknown, unknown>; label: string }[] = [];
let runsStarted = 0;

/** Tracks a fiber under a label until `releaseAll` has interrupted it. */
export const track = (fiber: Fiber.Fiber<unknown, unknown>, label: string): void => {
  tracked = [...tracked, { fiber, label }];
};

/** A gate a stage awaits until the test opens it. */
export const gate = () => {
  let open = (): void => {};
  const promise = new Promise<void>((r) => {
    open = r;
  });
  openGates = [...openGates, () => open()];
  return { wait: () => promise, open: () => open() };
};

/**
 * Opens every gate and interrupts every tracked run, each test file calling it after each test. A run leaves the tracked
 * list only when its own interruption completes; where some are still alive after `ms`, it rejects naming their labels,
 * and they stay tracked, so the next call tries them again and a stuck run is never forgotten.
 */
export const releaseAll = async (ms = 2000): Promise<void> => {
  const gates = openGates;
  openGates = [];
  gates.forEach((open) => open());
  const all = Promise.all(
    tracked.map((t) =>
      Effect.runPromise(Fiber.interrupt(t.fiber)).then(() => {
        tracked = tracked.filter((u) => u !== t);
      }),
    ),
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((r) => {
    timer = setTimeout(() => r("late"), ms);
  });
  const outcome = await Promise.race([all.then(() => "done" as const), late]).finally(() => clearTimeout(timer));
  if (outcome === "late") throw new assert.AssertionError({ message: `runs still alive after ${ms} ms: ${tracked.map((t) => t.label).join(", ")}` });
};

/** `p`, or a failure naming what was expected when it has not settled within `ms`. */
export const within = <A>(what: string, p: Promise<A>, ms = 2000): Promise<A> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new assert.AssertionError({ message: `no ${what} within ${ms} ms` })), ms);
  });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
};

/** The clock `until` measures its bound on and sleeps with; `REAL_CLOCK` by default, a test's own clock in (0c) and (0d). */
export type UntilClock = Readonly<{ now: () => number; sleep: (ms: number) => Promise<void> }>;
export const REAL_CLOCK: UntilClock = {
  now: () => performance.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/**
 * Waits until `test` holds, or fails naming what was waited for. The bound is measured on `clock` (`performance.now()`
 * and a 10 ms timer by default), so a slow condition or a timer that resumes late never stretches it, and the condition
 * is never called again once the bound has passed.
 */
export const until = async (test: () => boolean, what: string, ms = 2000, clock: UntilClock = REAL_CLOCK): Promise<void> => {
  const deadline = clock.now() + ms;
  const late = (): boolean => clock.now() >= deadline;
  if (test()) return;
  for (;;) {
    if (late()) assert.fail(`no ${what} within ${ms} ms`);
    await clock.sleep(10);
    if (late()) assert.fail(`no ${what} within ${ms} ms`);
    if (test()) return;
  }
};

/**
 * The run-level bound: it bounds only the wait for suite run n's start (`suiteStarted`) and for the run's end (`exit`),
 * which cover the scripted run's planning, reviews, execution and git and tracker work, never a suite event; a 2 s bound
 * there would fail under `npm test`'s parallel load when nothing is wrong. Every suite event is waited for 2 s after the
 * suite run it concerns started. It is 60 s, about four times the slowest scripted run observed beside `npm test`'s other
 * stages (comparable runs took 4 to 15 s): a 10 s bound failed scenarios (6c), (9) and (19) in the first suite run of
 * issue #261's run of 26 Nov 2026 with runs that were slow, not stuck.
 */
export const RUN_LEVEL_MS = 60_000;

export type SuiteParts = Extract<UiEvent, { _tag: "SuiteParts" }>;
export const partsEvents = (notified: readonly UiEvent[], n?: number): readonly SuiteParts[] =>
  notified.filter((e): e is SuiteParts => e._tag === "SuiteParts" && (n === undefined || (e.phase.kind === "suite" && e.phase.n === n)));

/** Starts the run; the returned handles step the Clock, wait for the page and read the run's records. */
export const startRun = (suite: readonly ScriptedSuiteResult[], options: TestOptions = ONE) => {
  const held = heldClock(START);
  const { wiring, probe } = testWiring(tempRepo(), { ...options, suite, config: { suiteCommand: SUITE, ...options.config } });
  const fiber = Effect.runFork(Effect.scoped(program(scriptedStart(probe.project), wiring)).pipe(Effect.provideService(Clock.Clock, held.clock)));
  runsStarted += 1;
  track(fiber, `suite-parts run ${runsStarted}`);
  const advancePoll = async (): Promise<void> => {
    await within("poller's sleep", held.sleepRegistered(SUITE_PARTS_POLL_MS));
    held.advance(SUITE_PARTS_POLL_MS);
  };
  const pollSettled = (): Promise<void> => within("poller's next sleep after its poll", held.sleepRegistered(SUITE_PARTS_POLL_MS));
  const countsFile = (n = 1) => path.join(probe.dir, `suite-${n}-counts.json`);
  const counts = (n = 1): string => (fs.existsSync(countsFile(n)) ? fs.readFileSync(countsFile(n), "utf8") : "");
  return {
    held,
    probe,
    fiber,
    counts,
    conversation: () => fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8"),
    record: (n = 1) => JSON.parse(fs.readFileSync(path.join(probe.dir, `suite-${n}.json`), "utf8")) as { parts: readonly SuitePart[]; reported: unknown },
    /** Waits until the poller sleeps and lets one poll run. */
    advancePoll,
    /** Waits until the poller sleeps again after its poll. */
    pollSettled,
    /** One whole poll: `advancePoll`, then `pollSettled`; never while the test holds a notification the poll makes. */
    poll: async () => {
      await advancePoll();
      await pollSettled();
    },
    /** Waits until the page was told at least `count` SuiteParts of suite run n. */
    partsSeen: (count: number, n?: number) => until(() => partsEvents(probe.ui.notified, n).length >= count, `${count} SuiteParts events`),
    /** Waits until suite run n's counts file holds at least `lines` newlines. */
    linesWritten: (lines: number, n = 1) => until(() => counts(n).split("\n").length - 1 >= lines, `${lines} lines in the counts file`),
    suiteStarted: (n = 1) => until(() => probe.suite.runs.length >= n, `suite run ${n}`, RUN_LEVEL_MS),
    /** Stop task, awaited to its end: never while the test holds a gate the interrupted run must pass. */
    stop: () => within("the run's end after Stop task", Effect.runPromise(Fiber.interrupt(fiber))),
    /** Stop task whose request (`requested`) is acknowledged apart from its completion (`done`). */
    requestStop: (): { requested: Promise<void>; done: Promise<void> } => {
      let acknowledge = (): void => {};
      const requested = new Promise<void>((r) => (acknowledge = r));
      const done = Effect.runPromise(Effect.sync(acknowledge).pipe(Effect.andThen(Fiber.interrupt(fiber))));
      return { requested, done };
    },
    exit: (ms = RUN_LEVEL_MS) => within("the run's end", Effect.runPromise(Fiber.await(fiber)), ms),
  };
};

/** The parts a counts file's whole text reads to. */
export const wholeParts = (text: string): readonly SuiteLine[] => {
  const read = readSuiteLines(text, true);
  assert.ok(Result.isSuccess(read) && Option.isSome(read.success), `expected the lines of ${JSON.stringify(text)}`);
  return read.success.value;
};

/**
 * S42: a Store wrapper whose next readSuiteCounts, once armed by `failNextReadSuiteCounts`, fails with a FileSystemError;
 * later reads succeed. `armed` says whether that failure is still to come.
 */
export const failingReads = () => {
  let pending = false;
  return {
    failNextReadSuiteCounts: (): void => {
      pending = true;
    },
    armed: (): boolean => pending,
    store: (store: StoreShape): StoreShape => ({
      ...store,
      readSuiteCounts: (n) =>
        Effect.suspend(() => {
          if (!pending) return store.readSuiteCounts(n);
          pending = false;
          return Effect.fail(new FileSystemError({ operation: "read", path: `suite-${n}-counts.json`, message: "injected read failure" }));
        }),
    }),
  };
};
