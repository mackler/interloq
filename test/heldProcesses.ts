// The one cleanup of a test's held fixtures (issue #258, S52): processes, process groups, pid files read at cleanup,
// forked runners and other releases. node:test does not run a suspended async body's `finally` when the per-test
// timeout ends the test, so a fixture cleaned only there outlives a test that timed out; a fixture registered here is
// cleaned by the test's `after` hook, by the file's `after` hook through `cleanupAll`, and, as a last resort, by a
// synchronous kill at the process's exit. The helper reads no clock and holds no wait. It imports nothing from
// test/helpers.ts, whose file-level hook calls `cleanupAll`.
import * as fs from "node:fs";
import * as path from "node:path";
import type { TestContext } from "node:test";
import { Effect, Fiber } from "effect";

export type Held = Readonly<{
  /** A process to SIGKILL at cleanup. */
  pid: (pid: number) => void;
  /** A process group to SIGKILL at cleanup. */
  group: (pgid: number) => void;
  /**
   * A file the fixture writes a pid into, read at cleanup and, where it is then absent or holds no valid pid, read again
   * at the process's exit: an absent file may belong to a process already spawned that has not yet written its pid.
   */
  pidFile: (file: string) => void;
  /** A file the fixture writes its process group's leader pid into, read as `pidFile` is. */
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

/**
 * Every resource not yet released by its cleanup, for the kill at the process's exit, with the default Helds that own
 * it: a cleanup removes only its own claim, and the entry goes when no owner remains (S73).
 */
const fallback = new Map<string, Readonly<{ target: Target; owners: ReadonlySet<Held> }>>();
const adopt = (target: Target, owner: Held): void => {
  const entry = fallback.get(keyOf(target));
  fallback.set(keyOf(target), { target, owners: new Set([...(entry?.owners ?? []), owner]) });
};
const retire = (target: Target, owner: Held): void => {
  const entry = fallback.get(keyOf(target));
  if (entry === undefined) return;
  const owners = new Set([...entry.owners].filter((held) => held !== owner));
  if (owners.size === 0) fallback.delete(keyOf(target));
  else fallback.set(keyOf(target), { target, owners });
};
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
/**
 * The pid a fixture published in a file, or null where the file is absent, empty, or holds no process identifier: a
 * shell's redirection creates the file before `echo` writes into it, so the file's existence shows nothing.
 */
export const publishedPid = (file: string): number | null => {
  try {
    const pid = Number(fs.readFileSync(file, "utf8").trim());
    return isProcessId(pid) ? pid : null;
  } catch {
    return null;
  }
};
/**
 * Kills what a target names, synchronously, through `signal`. A pid file or group file absent, or holding no valid pid,
 * is unpublished: its process may be spawned and not yet have written its pid, so the caller keeps it for the exit.
 */
const kill = (signal: Kill, target: Target): "signaled" | "unpublished" => {
  switch (target.kind) {
    case "pid":
      killQuietly(signal, Number(target.value));
      return "signaled";
    case "group":
      killQuietly(signal, -Number(target.value));
      return "signaled";
    case "pidFile":
    case "groupFile": {
      const pid = publishedPid(target.value);
      if (pid === null) return "unpublished";
      killQuietly(signal, target.kind === "pidFile" ? pid : -pid);
      return "signaled";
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
    for (const { target } of fallback.values()) kill(processKill, target);
    for (const dir of deferred) fs.rmSync(dir, { recursive: true, force: true });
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
    if (signal === undefined) adopt(target, held);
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
      let outcome: "signaled" | "unpublished" = "signaled";
      await attempt(() => {
        outcome = kill(own, target);
      });
      if (signal === undefined && outcome === "signaled") retire(target, held);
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

/** The fixture directories whose removal waits for the exit handler, which reads their pid files first (S82). */
const deferred: string[] = [];
const inside = (dir: string, file: string): boolean => {
  const relative = path.relative(dir, file);
  return relative !== "" && !path.isAbsolute(relative) && !relative.startsWith("..");
};
/**
 * Removes a fixture directory, at once where no pid or group file inside it is still in the exit fallback, and
 * otherwise after the exit handler has read those files: a process that publishes its pid after its test's cleanup and
 * before this process exits is then still found.
 */
export const removeWhenReleased = (dir: string): void => {
  const unpublished = [...fallback.values()].some(({ target }) => (target.kind === "pidFile" || target.kind === "groupFile") && inside(dir, target.value));
  if (unpublished) {
    installExitHandler();
    deferred.push(dir);
  } else fs.rmSync(dir, { recursive: true, force: true });
};
