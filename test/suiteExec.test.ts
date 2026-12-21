// Issue #162: the whole suite run by Interloq, tested against real child processes, as src/codexExec.ts is: a stream's
// asynchronous 'error' event and a process group left behind are what a fake cannot reproduce.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { after, test } from "node:test";
import { Effect, Exit, Fiber, Result } from "effect";
import { type CommandLine, commandLineOf } from "../src/schema.ts";
import { SUITE_CLOSE_GRACE_MS, suiteRunner } from "../src/suiteExec.ts";
import { EVENT_WAIT_MS } from "./testTimeout.ts";

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "suite-exec-"));
after(() => fs.rmSync(DIR, { recursive: true, force: true }));
const line = (text: string): CommandLine => Result.getOrThrow(commandLineOf(text));
const COUNTS = path.join(DIR, "suite-1-counts.json");
const run = (command: string, ceilingMs = 10_000, env: Record<string, string | undefined> = process.env, countsFile = COUNTS) => Effect.runPromise(suiteRunner(env).run(line(command), DIR, ceilingMs, () => undefined, countsFile));
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const waitGone = async (pid: number): Promise<boolean> => {
  for (let i = 0; i < 50 && alive(pid); i++) await sleep(50);
  return !alive(pid);
};

/** Runs `body`, then asserts that nothing became an uncaught exception during it or in the 100 ms after it. */
const noneUncaught = async (body: () => Promise<void>): Promise<void> => {
  const uncaught: unknown[] = [];
  const listener = (e: unknown): void => void uncaught.push(e);
  process.on("uncaughtException", listener);
  try {
    await body();
    await sleep(100);
    assert.deepEqual(uncaught, []);
  } finally {
    process.off("uncaughtException", listener);
  }
};
const killQuietly = (pid: number | null): void => {
  if (pid === null) return;
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // Already gone.
  }
};

test("a command that exits 0 passes with its output", async () => {
  const result = await run("echo hello");
  assert.equal(result._tag, "Passed");
  assert.equal(result.output, "hello\n");
  assert.ok(result.ms >= 0);
});

test("a command that exits 3 fails with its exit code, and both streams are kept", async () => {
  const result = await run("echo out; echo err >&2; exit 3");
  assert.equal(result._tag, "Failed");
  assert.deepEqual(result._tag === "Failed" ? result.reason : null, { kind: "exit", code: 3 });
  assert.match(result.output, /out\n/u);
  assert.match(result.output, /err\n/u);
});

test("a command past the ceiling is killed with its process group and fails as timed out", async () => {
  const pidFile = path.join(DIR, "timed.pid");
  // The ceiling is 2 s so that the shell has written its pid file on a loaded machine; the suite run of 18 Oct 2026 missed it at 300 ms.
  const ceilingMs = 2000;
  const result = await run(`sleep 30 & echo $! > ${pidFile}; wait`, ceilingMs);
  assert.equal(result._tag, "Failed");
  assert.deepEqual(result._tag === "Failed" ? result.reason : null, { kind: "timedOut", ms: ceilingMs });
  const pid = Number(fs.readFileSync(pidFile, "utf8").trim());
  assert.ok(await waitGone(pid), "the background sleep of the suite was left running");
});

/** Waits until `ready` holds, polling every 20 ms up to `deadlineMs`; false if the deadline passed first. */
const until = async (ready: () => boolean, deadlineMs: number): Promise<boolean> => {
  const end = Date.now() + deadlineMs;
  while (!ready() && Date.now() < end) await sleep(20);
  return ready();
};
// The ceiling outlives each interrupted-run test, so the runner's own timeout, which also kills the group and stops
// reading, can never be what ends the run.
const BEYOND_THE_TEST_MS = 60_000;
const READY_DEADLINE_MS = EVENT_WAIT_MS;

/** Interrupts the run's fiber and asserts that it ended by the interruption, not with a result settled before it. */
const interruptAndAssert = async <A, E>(fiber: Fiber.Fiber<A, E>): Promise<void> => {
  await Effect.runPromise(Fiber.interrupt(fiber));
  const exit = await Effect.runPromise(Fiber.await(fiber));
  assert.ok(Exit.hasInterrupts(exit), `the run settled before its interruption: ${JSON.stringify(exit)}`);
};

test("an interrupted run kills its process group, and nothing is uncaught", async () => {
  // The shell prints the background sleep's pid on stdout; the test interrupts only once onOutput has delivered it, so
  // a loaded machine cannot interrupt before the pid exists (suite run 1 of issue #49 read a pid file never written).
  let printed = "";
  const fiber = Effect.runFork(suiteRunner(process.env).run(line("sleep 30 & echo $!; wait"), DIR, BEYOND_THE_TEST_MS, (t) => void (printed += t), COUNTS));
  try {
    await noneUncaught(async () => {
      const pidOf = (): RegExpExecArray | null => /^(\d+)\n/u.exec(printed);
      assert.ok(await until(() => pidOf() !== null, READY_DEADLINE_MS), `the shell printed no pid within ${READY_DEADLINE_MS} ms: ${JSON.stringify(printed)}`);
      const pid = Number(pidOf()?.[1]);
      await interruptAndAssert(fiber);
      assert.ok(await waitGone(pid), "the suite's process was left running");
    });
  } finally {
    await Effect.runPromise(Fiber.interrupt(fiber));
  }
});

test("the command runs in the given directory with the given environment", async () => {
  const result = await run("pwd; echo $SUITE_PROBE", 10_000, { ...process.env, SUITE_PROBE: "probe-value" });
  assert.equal(result._tag, "Passed");
  assert.equal(result.output, `${fs.realpathSync(DIR)}\nprobe-value\n`);
});

test("a directory that does not exist fails as not started", async () => {
  const result = await Effect.runPromise(suiteRunner(process.env).run(line("true"), path.join(DIR, "missing"), 1000, () => undefined, COUNTS));
  assert.equal(result._tag, "Failed");
  assert.equal(result._tag === "Failed" ? result.reason.kind : null, "notStarted");
});

// W2-R1-1: a descendant in a process group of its own survives the group's kill and holds the output open; the result
// must not wait for it. The command prints the descendant's pid, which the test kills itself so that it leaks nowhere.
/** How long the detached descendant lives; the command that starts it is built from it, so the two cannot disagree. */
const DESCENDANT_LIFETIME_MS = 30_000;
const DETACHED = `node -e "const c=require('child_process').spawn('sleep',['${DESCENDANT_LIFETIME_MS / 1000}'],{detached:true,stdio:'inherit'});console.log('pid='+c.pid);c.unref()"`;
/**
 * The bound of every detached-descendant test's result (issue #258): below the descendant's lifetime and the 60 s ceiling,
 * so a result that waited for the descendant (a missing grace, a missing ceiling) fails; 7.5 times SUITE_CLOSE_GRACE_MS,
 * so the load cannot. Issue #219's suite run 4 took 4,544 ms under load, starting node to spawn the descendant included.
 */
const GRACE_DETECTION_BOUND_MS = DESCENDANT_LIFETIME_MS / 2;
const withDetached = async (command: string, ceilingMs: number, check: (result: Awaited<ReturnType<typeof run>>, elapsed: number) => void): Promise<void> => {
  let pid: number | null = null;
  try {
    await noneUncaught(async () => {
      const started = Date.now();
      const result = await run(command, ceilingMs);
      const elapsed = Date.now() - started;
      const found = /pid=(\d+)/u.exec(result.output);
      pid = found === null ? null : Number(found[1]);
      assert.ok(pid !== null, `the output names no detached pid: ${result.output}`);
      check(result, elapsed);
    });
  } finally {
    killQuietly(pid);
  }
};

test("the detection bound lies below the descendant's lifetime and the ceiling, and many times the grace", () => {
  assert.ok(GRACE_DETECTION_BOUND_MS < DESCENDANT_LIFETIME_MS, "a result that waited for the descendant would pass");
  assert.ok(GRACE_DETECTION_BOUND_MS < BEYOND_THE_TEST_MS, "a result that waited for the ceiling would pass");
  assert.ok(GRACE_DETECTION_BOUND_MS >= 5 * SUITE_CLOSE_GRACE_MS, "the load could exceed the bound");
});

test("the ceiling bounds a run whose detached descendant holds the output open", async () => {
  // A ceiling of 2 s, so that node has printed the pid on a loaded machine; the shell and the descendant both live
  // DESCENDANT_LIFETIME_MS, so a result under GRACE_DETECTION_BOUND_MS is the ceiling's.
  const ceilingMs = 2000;
  await withDetached(`${DETACHED}; sleep ${DESCENDANT_LIFETIME_MS / 1000}`, ceilingMs, (result, elapsed) => {
    assert.deepEqual(result._tag === "Failed" ? result.reason : null, { kind: "timedOut", ms: ceilingMs });
    assert.ok(elapsed < GRACE_DETECTION_BOUND_MS, `the result took ${elapsed} ms`);
  });
});

test("a shell that exits while a detached descendant holds the output passes within the grace", async () => {
  await withDetached(DETACHED, 60_000, (result, elapsed) => {
    assert.equal(result._tag, "Passed");
    assert.ok(elapsed < GRACE_DETECTION_BOUND_MS, `the result took ${elapsed} ms`);
  });
});

test("a shell that exits 3 while a detached descendant holds the output fails with 3 within the grace", async () => {
  await withDetached(`${DETACHED}; exit 3`, 60_000, (result, elapsed) => {
    assert.deepEqual(result._tag === "Failed" ? result.reason : null, { kind: "exit", code: 3 });
    assert.ok(elapsed < GRACE_DETECTION_BOUND_MS, `the result took ${elapsed} ms`);
  });
});

// W3-R1-2: Stop task during the suite stops reading its output, even when a detached descendant holds it. The writer
// writes every 50 ms into the inherited output; once the runner destroys its read ends, the next write fails with EPIPE,
// uncaught in the writer, and the writer exits. While the output is still read, it lives on.
test("an interrupted run stops reading an output a detached descendant holds, and nothing is uncaught", async () => {
  const pidFile = path.join(DIR, "writer.pid");
  const writer = path.join(DIR, "writer.js");
  fs.writeFileSync(writer, `require("fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => process.stdout.write("x"), 50);`);
  const command = `node -e "require('child_process').spawn(process.execPath,[${JSON.stringify(writer).replaceAll('"', "'")}],{detached:true,stdio:'inherit'}).unref()"; sleep 20`;
  let pid: number | null = null;
  const fiber = Effect.runFork(suiteRunner(process.env).run(line(command), DIR, BEYOND_THE_TEST_MS, () => undefined, COUNTS));
  try {
    await noneUncaught(async () => {
      assert.ok(await until(() => fs.existsSync(pidFile), READY_DEADLINE_MS), `the detached writer wrote no pid file within ${READY_DEADLINE_MS} ms`);
      const writerPid = Number(fs.readFileSync(pidFile, "utf8").trim());
      pid = writerPid;
      await sleep(200);
      await interruptAndAssert(fiber);
      assert.ok(await waitGone(writerPid), "the detached writer is still alive: its output is still read");
    });
  } finally {
    await Effect.runPromise(Fiber.interrupt(fiber));
    killQuietly(pid);
  }
});

// W2-R1-2: spawn throws synchronously on a NUL character; the edge stays total and reports the run as not started.
test("a command spawn refuses synchronously fails as not started, and nothing is uncaught", async () => {
  await noneUncaught(async () => {
    // The cast bypasses commandLineOf on purpose, to reach the edge with a value the constructor refuses.
    const result = await Effect.runPromise(suiteRunner(process.env).run("echo ok\u0000" as CommandLine, DIR, 1000, () => undefined, COUNTS));
    assert.equal(result._tag, "Failed");
    assert.equal(result._tag === "Failed" ? result.reason.kind : null, "notStarted");
  });
});

test("issue #49: onOutput receives every chunk of both streams in order, together the result's output, and nothing after an interruption", async () => {
  const chunks: string[] = [];
  const result = await Effect.runPromise(suiteRunner(process.env).run(line("echo one; sleep 0.1; echo two >&2; sleep 0.1; echo three"), DIR, 10_000, (t) => void chunks.push(t), COUNTS));
  assert.ok(chunks.length >= 3, `chunks: ${JSON.stringify(chunks)}`);
  assert.equal(chunks.join(""), result.output);
  assert.equal(result.output, "one\ntwo\nthree\n");
  const late: string[] = [];
  const fiber = Effect.runFork(suiteRunner(process.env).run(line("echo first; sleep 0.5; echo after"), DIR, 10_000, (t) => void late.push(t), COUNTS));
  for (let i = 0; i < 100 && late.length === 0; i++) await sleep(10);
  await Effect.runPromise(Fiber.interrupt(fiber));
  await sleep(800);
  assert.deepEqual(late, ["first\n"]);
});

// Issue #39 (S7): the command is told, in INTERLOQ_TEST_COUNTS_FILE, the file to write its counts to, beside the
// environment it inherits.
test("the command receives the counts file's path in INTERLOQ_TEST_COUNTS_FILE", async () => {
  const counts = path.join(DIR, "named-counts.json");
  const result = await run(`printf '%s' "$INTERLOQ_TEST_COUNTS_FILE" > counts-path.txt; printf '%s' "$KEPT" > kept.txt`, 10_000, { ...process.env, KEPT: "yes" }, counts);
  assert.equal(result._tag, "Passed");
  assert.equal(fs.readFileSync(path.join(DIR, "counts-path.txt"), "utf8"), counts);
  assert.equal(fs.readFileSync(path.join(DIR, "kept.txt"), "utf8"), "yes");
});
