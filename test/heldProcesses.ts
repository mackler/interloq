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

const killQuietly = (target: number): void => {
  try {
    process.kill(target, "SIGKILL");
  } catch {
    // already gone
  }
};
const pidIn = (file: string): number | null => {
  try {
    const pid = Number(fs.readFileSync(file, "utf8").trim());
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
};
/** Kills what a target names, synchronously; an absent pid file names nothing. */
const kill = (target: Target): void => {
  switch (target.kind) {
    case "pid":
      return killQuietly(Number(target.value));
    case "group":
      return killQuietly(-Number(target.value));
    case "pidFile": {
      const pid = pidIn(target.value);
      return pid === null ? undefined : killQuietly(pid);
    }
    case "groupFile": {
      const pid = pidIn(target.value);
      return pid === null ? undefined : killQuietly(-pid);
    }
  }
};

let exitHandlerInstalled = false;
const installExitHandler = (): void => {
  if (exitHandlerInstalled) return;
  exitHandlerInstalled = true;
  process.once("exit", () => {
    for (const target of fallback.values()) kill(target);
  });
};

export const heldProcesses = (t: TestContext): Held => {
  installExitHandler();
  const targets: Target[] = [];
  const fibers: Fiber.Fiber<unknown, unknown>[] = [];
  const finalizers: (() => Promise<void>)[] = [];
  const register = (target: Target): void => {
    targets.push(target);
    fallback.set(keyOf(target), target);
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
      await attempt(() => kill(target));
      fallback.delete(keyOf(target));
    }
    if (errors.length > 0) throw errors[0];
  };
  const held: Held = {
    pid: (pid) => register({ kind: "pid", value: String(pid) }),
    group: (pgid) => register({ kind: "group", value: String(pgid) }),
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
