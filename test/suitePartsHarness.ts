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

/** A gate a stage awaits until the test opens it. */
export const gate = () => {
  let open = (): void => {};
  const promise = new Promise<void>((r) => {
    open = r;
  });
  return { wait: () => promise, open: () => open() };
};

const until = async (test: () => boolean, what: string, ms = 5000): Promise<void> => {
  for (let waited = 0; !test(); waited += 10) {
    if (waited >= ms) assert.fail(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
};

export type SuiteParts = Extract<UiEvent, { _tag: "SuiteParts" }>;
export const partsEvents = (notified: readonly UiEvent[], n?: number): readonly SuiteParts[] =>
  notified.filter((e): e is SuiteParts => e._tag === "SuiteParts" && (n === undefined || (e.phase.kind === "suite" && e.phase.n === n)));

/** Starts the run; the returned handles step the Clock, wait for the page and read the run's records. */
export const startRun = (suite: readonly ScriptedSuiteResult[], options: TestOptions = ONE) => {
  const held = heldClock(START);
  const { wiring, probe } = testWiring(tempRepo(), { ...options, suite, config: { suiteCommand: SUITE, ...options.config } });
  const fiber = Effect.runFork(Effect.scoped(program(scriptedStart(probe.project), wiring)).pipe(Effect.provideService(Clock.Clock, held.clock)));
  const countsFile = (n = 1) => path.join(probe.dir, `suite-${n}-counts.json`);
  const counts = (n = 1): string => (fs.existsSync(countsFile(n)) ? fs.readFileSync(countsFile(n), "utf8") : "");
  return {
    held,
    probe,
    fiber,
    counts,
    conversation: () => fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8"),
    record: (n = 1) => JSON.parse(fs.readFileSync(path.join(probe.dir, `suite-${n}.json`), "utf8")) as { parts: readonly SuitePart[]; reported: unknown },
    /** Waits until the poller sleeps, then lets one poll run and waits until it sleeps again (or 2 s). */
    poll: async () => {
      await Promise.race([held.sleepRegistered(SUITE_PARTS_POLL_MS), new Promise((r) => setTimeout(r, 2000))]);
      held.advance(SUITE_PARTS_POLL_MS);
      await Promise.race([held.sleepRegistered(SUITE_PARTS_POLL_MS), new Promise((r) => setTimeout(r, 2000))]);
    },
    /** Waits until the page was told at least `count` SuiteParts of suite run n. */
    partsSeen: (count: number, n?: number) => until(() => partsEvents(probe.ui.notified, n).length >= count, `${count} SuiteParts events`),
    /** Waits until suite run n's counts file holds at least `lines` newlines. */
    linesWritten: (lines: number, n = 1) => until(() => counts(n).split("\n").length - 1 >= lines, `${lines} lines in the counts file`),
    suiteStarted: (n = 1) => until(() => probe.suite.runs.length >= n, `suite run ${n}`),
    stop: () => Effect.runPromise(Fiber.interrupt(fiber)),
    exit: () => Effect.runPromise(Fiber.await(fiber)),
  };
};

/** The parts a counts file's whole text reads to. */
export const wholeParts = (text: string): readonly SuiteLine[] => {
  const read = readSuiteLines(text, true);
  assert.ok(Result.isSuccess(read) && Option.isSome(read.success), `expected the lines of ${JSON.stringify(text)}`);
  return read.success.value;
};
