// The one cleanup of a test's held fixtures (issue #258, S52): processes, process groups, pid files read at cleanup,
// forked runners and other releases. node:test does not run a suspended async body's `finally` when the per-test
// timeout ends the test, so a fixture cleaned only there outlives a test that timed out; a fixture registered here is
// cleaned by the test's `after` hook, by the file's `after` hook through `cleanupAll`, and, as a last resort, by a
// synchronous kill at the process's exit. The helper reads no clock and holds no wait. It imports nothing from
// test/helpers.ts, whose file-level hook calls `cleanupAll`.
import * as fs from "node:fs";
import type { TestContext } from "node:test";
import { Effect, Fiber } from "effect";

export type Held = Readonly<{
  /** A process to SIGKILL at cleanup. */
  pid: (pid: number) => void;
  /** A process group to SIGKILL at cleanup. */
  group: (pgid: number) => void;
  /** A file the fixture writes a pid into, read only at cleanup; absent means the process never started. */
  pidFile: (file: string) => void;
  /** A file the fixture writes its process group's leader pid into, read only at cleanup. */
  groupFile: (file: string) => void;
  /** A forked runner, interrupted at cleanup. */
  fiber: (fiber: Fiber.Fiber<unknown, unknown>) => void;
  /** Any other release (a gate to open, a fiber to join), run at cleanup in reverse registration order. */
  finalizer: (release: () => Promise<void>) => void;
  /** Runs once; every call, the first included, returns the same completion or rejection. */
  cleanup: () => Promise<void>;
}>;

type Target = Readonly<{ kind: "pid" | "group" | "pidFile" | "groupFile"; value: string }>;
const keyOf = (target: Target): string => `${target.kind}:${target.value}`;

/** Every resource not yet released by its cleanup, for the kill at the process's exit. */
const fallback = new Map<string, Target>();
/** Every Held whose cleanup has not settled. */
const active = new Set<Held>();

/** How a Held signals its targets: `process.kill` by default, a recording stub in the helper's own tests. */
export type Kill = (target: number, signal: "SIGKILL") => void;

/**
 * Whether a value names one process a fixture may own: a safe integer greater than 1. Zero and negative values name
 * process groups or every process, and 1 is init, whose group would be `-1`, every process the runner may signal.
 */
export const isProcessId = (value: number): boolean => Number.isSafeInteger(value) && value > 1;

/** A spawned child's pid, or a thrown error naming the command, so a failed spawn fails its test before anything is registered. */
export const spawnedPid = (pid: number | undefined, what: string): number => {
  if (pid === undefined || !isProcessId(pid)) throw new Error(`${what} did not start: its process identifier is ${String(pid)}`);
  return pid;
};
const checkedId = (value: number, what: string): number => {
  if (!isProcessId(value)) throw new Error(`${what} ${String(value)} is not a process identifier a fixture may own`);
  return value;
};

const killQuietly = (signal: Kill, target: number): void => {
  if (!isProcessId(Math.abs(target))) return;
  try {
    signal(target, "SIGKILL");
  } catch {
    // already gone
  }
};
const pidIn = (file: string): number | null => {
  try {
    const pid = Number(fs.readFileSync(file, "utf8").trim());
    return isProcessId(pid) ? pid : null;
  } catch {
    return null;
  }
};
/** Kills what a target names, synchronously, through `signal`; an absent pid file names nothing. */
const kill = (signal: Kill, target: Target): void => {
  switch (target.kind) {
    case "pid":
      return killQuietly(signal, Number(target.value));
    case "group":
      return killQuietly(signal, -Number(target.value));
    case "pidFile": {
      const pid = pidIn(target.value);
      return pid === null ? undefined : killQuietly(signal, pid);
    }
    case "groupFile": {
      const pid = pidIn(target.value);
      return pid === null ? undefined : killQuietly(signal, -pid);
    }
  }
};
const processKill: Kill = (target, signal) => {
  process.kill(target, signal);
};

let exitHandlerInstalled = false;
const installExitHandler = (): void => {
  if (exitHandlerInstalled) return;
  exitHandlerInstalled = true;
  process.once("exit", () => {
    for (const target of fallback.values()) kill(processKill, target);
  });
};

/**
 * The Held of one test. `signal` is the helper's own tests' seam: a Held given one signals only through it and
 * registers nothing in the exit fallback, so a synthetic identifier never reaches `process.kill`; none is given in use.
 */
export const heldProcesses = (t: TestContext, signal?: Kill): Held => {
  installExitHandler();
  const own = signal ?? processKill;
  const targets: Target[] = [];
  const fibers: Fiber.Fiber<unknown, unknown>[] = [];
  const finalizers: (() => Promise<void>)[] = [];
  const register = (target: Target): void => {
    targets.push(target);
    if (signal === undefined) fallback.set(keyOf(target), target);
  };
  let running: Promise<void> | null = null;
  const run = async (): Promise<void> => {
    const errors: unknown[] = [];
    const attempt = async (step: () => unknown): Promise<void> => {
      try {
        await step();
      } catch (error) {
        errors.push(error);
      }
    };
    for (const release of [...finalizers].reverse()) await attempt(release);
    for (const fiber of fibers) await attempt(() => Effect.runPromise(Fiber.interrupt(fiber)));
    for (const target of targets) {
      await attempt(() => kill(own, target));
      fallback.delete(keyOf(target));
    }
    if (errors.length > 0) throw errors[0];
  };
  const held: Held = {
    pid: (pid) => register({ kind: "pid", value: String(checkedId(pid, "the pid")) }),
    group: (pgid) => register({ kind: "group", value: String(checkedId(pgid, "the process group")) }),
    pidFile: (file) => register({ kind: "pidFile", value: file }),
    groupFile: (file) => register({ kind: "groupFile", value: file }),
    fiber: (fiber) => {
      fibers.push(fiber);
    },
    finalizer: (release) => {
      finalizers.push(release);
    },
    cleanup: () => {
      running ??= run().finally(() => {
        active.delete(held);
      });
      return running;
    },
  };
  active.add(held);
  t.after(() => held.cleanup());
  return held;
};

/** Calls every registered cleanup (each starts or returns its own completion), awaits them all, then rethrows the first rejection. */
export const cleanupAll = async (): Promise<void> => {
  const results = await Promise.allSettled([...active].map((held) => held.cleanup()));
  const rejected = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
  if (rejected !== undefined) throw rejected.reason;
};

/** A read-only view of the exit fallback's resources, each `pid:<n>`, `group:<n>`, `pidFile:<path>` or `groupFile:<path>`. */
export const exitFallbackTargets = (): readonly string[] => [...fallback.keys()];
