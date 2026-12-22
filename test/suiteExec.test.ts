// Issue #162: the whole suite run by Interloq, tested against real child processes, as src/codexExec.ts is: a stream's
// asynchronous 'error' event and a process group left behind are what a fake cannot reproduce.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { after, test, type TestContext } from "node:test";
import { Effect, Exit, Fiber, Result } from "effect";
import { type CommandLine, commandLineOf } from "../src/schema.ts";
import { SUITE_CLOSE_GRACE_MS, suiteRunner } from "../src/suiteExec.ts";
import { EVENT_WAIT_MS, TEST_TIMEOUT_MS } from "./testTimeout.ts";
import { cleanupAll, type Held, heldProcesses, removeWhenReleased } from "./heldProcesses.ts";

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "suite-exec-"));
// Held fixtures are released before their directory goes (issue #258, S53), so every pid file is still there to read.
after(async () => {
  try {
    await cleanupAll();
  } finally {
    // A directory holding a pid file still unpublished goes only after the exit handler has read it (S82).
    removeWhenReleased(DIR);
  }
});
const line = (text: string): CommandLine => Result.getOrThrow(commandLineOf(text));
const COUNTS = path.join(DIR, "suite-1-counts.json");
/** The ceiling of every command expected to end at once: a test of one asserts its result, never the ceiling. */
const QUICK_CEILING_MS = EVENT_WAIT_MS;
const run = (command: string, ceilingMs = QUICK_CEILING_MS, env: Record<string, string | undefined> = process.env, countsFile = COUNTS) => Effect.runPromise(suiteRunner(env).run(line(command), DIR, ceilingMs, () => undefined, countsFile));
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
/** Waits on the computer's clock until `ready` holds, polling every 20 ms up to `deadlineMs`; false if the deadline passed first. */
const until = async (ready: () => boolean, deadlineMs: number): Promise<boolean> => {
  const end = Date.now() + deadlineMs;
  while (!ready() && Date.now() < end) await sleep(20);
  return ready();
};
/** The bound of every wait for an event of a real process (issue #258): the shared EVENT_WAIT_MS. */
const READY_DEADLINE_MS = EVENT_WAIT_MS;
const waitGone = (pid: number): Promise<boolean> => until(() => !alive(pid), READY_DEADLINE_MS);
/**
 * The lifetime of every process a test must end itself, by an interruption, the runner's ceiling or a kill (issue #258):
 * longer than the wait for its disappearance (READY_DEADLINE_MS) and the hang guard (TEST_TIMEOUT_MS), so that it never
 * exits by itself while a broken kill is awaited.
 */
const HELD_LIFETIME_MS = 600_000;
const HELD_SECONDS = HELD_LIFETIME_MS / 1000;
/** Issue #219's suite run 4: starting node and its child took this long under load. */
const NODE_START_UNDER_LOAD_MS = 4_544;
/** The ceiling of the timed-out tests: at least twice NODE_START_UNDER_LOAD_MS, so the pid is written before it under load. */
const CEILING_UNDER_TEST_MS = 10_000;
/**
 * The ceiling of every run a test ends by interrupting it: beyond the hang guard, so that the runner's own ceiling, which
 * also kills the group and stops reading, can never end such a run before the test interrupts it.
 */
const INTERRUPTION_CEILING_MS = 2 * TEST_TIMEOUT_MS;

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
let pidFiles = 0;
/** A fresh path under DIR for a pid file named after `name`. */
const pidFileOf = (name: string): string => path.join(DIR, `${name}-${++pidFiles}.pid`);
/**
 * Registers the shell's process group with `held` through a pid file the shell writes at its start, and returns the
 * command prefixed by that write (issue #258, S53): the runner starts the shell as its group's leader, so the cleanup
 * ends the shell and every child left in its group, whatever the test's assertions did. The write prints nothing.
 */
const heldShell = (held: Held, command: string): string => {
  const file = pidFileOf("shell");
  held.groupFile(file);
  return `echo $$ > ${file}; ${command}`;
};

test("a command that exits 0 passes with its output", async (t) => {
  const held = heldProcesses(t);
  const result = await run(heldShell(held, "echo hello"));
  assert.equal(result._tag, "Passed");
  assert.equal(result.output, "hello\n");
  assert.ok(result.ms >= 0);
});

test("a command that exits 3 fails with its exit code, and both streams are kept", async (t) => {
  const held = heldProcesses(t);
  const result = await run(heldShell(held, "echo out; echo err >&2; exit 3"));
  assert.equal(result._tag, "Failed");
  assert.deepEqual(result._tag === "Failed" ? result.reason : null, { kind: "exit", code: 3 });
  assert.match(result.output, /out\n/u);
  assert.match(result.output, /err\n/u);
});

test("a command past the ceiling is killed with its process group and fails as timed out", async (t) => {
  const held = heldProcesses(t);
  const pidFile = pidFileOf("timed");
  held.pidFile(pidFile);
  // The suite run of 18 Oct 2026 missed the pid file at a ceiling of 300 ms; CEILING_UNDER_TEST_MS leaves the load room.
  const result = await run(heldShell(held, `sleep ${HELD_SECONDS} & echo $! > ${pidFile}; wait`), CEILING_UNDER_TEST_MS);
  assert.equal(result._tag, "Failed");
  assert.deepEqual(result._tag === "Failed" ? result.reason : null, { kind: "timedOut", ms: CEILING_UNDER_TEST_MS });
  const pid = Number(fs.readFileSync(pidFile, "utf8").trim());
  assert.ok(await waitGone(pid), "the background sleep of the suite was left running");
});

/** The ceiling of the two grace tests, which the result of a run that waited for it would reach (requirements.md). */
const BEYOND_THE_TEST_MS = 60_000;

/** Interrupts the run's fiber and asserts that it ended by the interruption, not with a result settled before it. */
const interruptAndAssert = async <A, E>(fiber: Fiber.Fiber<A, E>): Promise<void> => {
  await Effect.runPromise(Fiber.interrupt(fiber));
  const exit = await Effect.runPromise(Fiber.await(fiber));
  assert.ok(Exit.hasInterrupts(exit), `the run settled before its interruption: ${JSON.stringify(exit)}`);
};

test("an interrupted run kills its process group, and nothing is uncaught", async (t) => {
  const held = heldProcesses(t);
  // The shell prints the background sleep's pid on stdout; the test interrupts only once onOutput has delivered it, so
  // a loaded machine cannot interrupt before the pid exists (suite run 1 of issue #49 read a pid file never written).
  let printed = "";
  const fiber = Effect.runFork(suiteRunner(process.env).run(line(heldShell(held, `sleep ${HELD_SECONDS} & echo $!; wait`)), DIR, INTERRUPTION_CEILING_MS, (text) => void (printed += text), COUNTS));
  held.fiber(fiber);
  await noneUncaught(async () => {
    const pidOf = (): RegExpExecArray | null => /^(\d+)\n/u.exec(printed);
    assert.ok(await until(() => pidOf() !== null, READY_DEADLINE_MS), `the shell printed no pid within ${READY_DEADLINE_MS} ms: ${JSON.stringify(printed)}`);
    const pid = Number(pidOf()?.[1]);
    held.pid(pid);
    await interruptAndAssert(fiber);
    assert.ok(await waitGone(pid), "the suite's process was left running");
  });
});

test("the command runs in the given directory with the given environment", async (t) => {
  const held = heldProcesses(t);
  const result = await run(heldShell(held, "pwd; echo $SUITE_PROBE"), QUICK_CEILING_MS, { ...process.env, SUITE_PROBE: "probe-value" });
  assert.equal(result._tag, "Passed");
  assert.equal(result.output, `${fs.realpathSync(DIR)}\nprobe-value\n`);
});

test("a directory that does not exist fails as not started", async () => {
  const result = await Effect.runPromise(suiteRunner(process.env).run(line("true"), path.join(DIR, "missing"), QUICK_CEILING_MS, () => undefined, COUNTS));
  assert.equal(result._tag, "Failed");
  assert.equal(result._tag === "Failed" ? result.reason.kind : null, "notStarted");
});

// W2-R1-1: a descendant in a process group of its own survives the group's kill and holds the output open; the result
// must not wait for it. The command prints the descendant's pid, which the test kills itself so that it leaks nowhere.
/** How long the detached descendant lives; the command that starts it is built from it, so the two cannot disagree. */
const DESCENDANT_LIFETIME_MS = 30_000;
/** A command that starts a detached descendant living `ms`, writes its pid to `pidFile` and prints it. */
const detached = (ms: number, pidFile: string): string =>
  `node -e "const c=require('child_process').spawn('sleep',['${ms / 1000}'],{detached:true,stdio:'inherit'});require('fs').writeFileSync('${pidFile}',String(c.pid));console.log('pid='+c.pid);c.unref()"`;
/**
 * The bound of the two grace tests' result (issue #258): below the descendant's lifetime and the grace tests' 60 s
 * ceiling, so a result that waited for the descendant (a missing grace) fails; 7.5 times SUITE_CLOSE_GRACE_MS, so the load
 * cannot. Issue #219's suite run 4 took 4,544 ms under load, starting node to spawn the descendant included.
 */
const GRACE_DETECTION_BOUND_MS = DESCENDANT_LIFETIME_MS / 2;
/**
 * The bound of the ceiling-with-descendant test's result: below HELD_LIFETIME_MS, so a run the ceiling did not end fails;
 * at least 5 times SUITE_CLOSE_GRACE_MS past CEILING_UNDER_TEST_MS, so the ceiling, its grace and the load stay under it.
 */
const CEILING_DETECTION_BOUND_MS = 45_000;
/**
 * Runs the command `build` makes of a detached descendant's command (`detached(lifetime, pidFile)` given that pid file),
 * the descendant's pid file and the shell's group registered with `held` before the run, so the cleanup never depends on
 * the result or an assertion.
 */
const withDetached = async (
  t: TestContext,
  build: (descendant: (ms: number) => string) => string,
  ceilingMs: number,
  check: (result: Awaited<ReturnType<typeof run>>, elapsed: number) => void,
): Promise<void> => {
  const held = heldProcesses(t);
  const descendantFile = pidFileOf("descendant");
  held.pidFile(descendantFile);
  const command = heldShell(held, build((ms) => detached(ms, descendantFile)));
  await noneUncaught(async () => {
    const started = Date.now();
    const result = await run(command, ceilingMs);
    const elapsed = Date.now() - started;
    assert.ok(/pid=(\d+)/u.test(result.output), `the output names no detached pid: ${result.output}`);
    check(result, elapsed);
  });
};

test("the detection bound lies below the descendant's lifetime and the ceiling, and many times the grace", () => {
  assert.ok(GRACE_DETECTION_BOUND_MS < DESCENDANT_LIFETIME_MS, "a result that waited for the descendant would pass");
  assert.ok(GRACE_DETECTION_BOUND_MS < BEYOND_THE_TEST_MS, "a result that waited for the ceiling would pass");
  assert.ok(GRACE_DETECTION_BOUND_MS >= 5 * SUITE_CLOSE_GRACE_MS, "the load could exceed the bound");
  assert.ok(CEILING_UNDER_TEST_MS >= 2 * NODE_START_UNDER_LOAD_MS, "the ceiling could end the run before the pid is written under load");
  assert.ok(CEILING_DETECTION_BOUND_MS - CEILING_UNDER_TEST_MS >= 5 * SUITE_CLOSE_GRACE_MS, "the ceiling's grace and the load could exceed the bound");
  assert.ok(CEILING_DETECTION_BOUND_MS < HELD_LIFETIME_MS, "a run the ceiling did not end would pass");
  assert.ok(HELD_LIFETIME_MS > READY_DEADLINE_MS && HELD_LIFETIME_MS > TEST_TIMEOUT_MS, "a held process could exit by itself while a broken kill is awaited");
  assert.ok(INTERRUPTION_CEILING_MS > TEST_TIMEOUT_MS, "the runner's ceiling could end an interrupted run before the test interrupts it");
});

test("the ceiling bounds a run whose detached descendant holds the output open", async (t) => {
  // The shell and the descendant both live HELD_LIFETIME_MS, so a result under CEILING_DETECTION_BOUND_MS is the ceiling's.
  await withDetached(t, (descendant) => `${descendant(HELD_LIFETIME_MS)}; sleep ${HELD_SECONDS}`, CEILING_UNDER_TEST_MS, (result, elapsed) => {
    assert.deepEqual(result._tag === "Failed" ? result.reason : null, { kind: "timedOut", ms: CEILING_UNDER_TEST_MS });
    assert.ok(elapsed < CEILING_DETECTION_BOUND_MS, `the result took ${elapsed} ms`);
  });
});

test("a shell that exits while a detached descendant holds the output passes within the grace", async (t) => {
  await withDetached(t, (descendant) => descendant(DESCENDANT_LIFETIME_MS), BEYOND_THE_TEST_MS, (result, elapsed) => {
    assert.equal(result._tag, "Passed");
    assert.ok(elapsed < GRACE_DETECTION_BOUND_MS, `the result took ${elapsed} ms`);
  });
});

test("a shell that exits 3 while a detached descendant holds the output fails with 3 within the grace", async (t) => {
  await withDetached(t, (descendant) => `${descendant(DESCENDANT_LIFETIME_MS)}; exit 3`, BEYOND_THE_TEST_MS, (result, elapsed) => {
    assert.deepEqual(result._tag === "Failed" ? result.reason : null, { kind: "exit", code: 3 });
    assert.ok(elapsed < GRACE_DETECTION_BOUND_MS, `the result took ${elapsed} ms`);
  });
});

// W3-R1-2: Stop task during the suite stops reading its output, even when a detached descendant holds it. The writer
// writes every 50 ms into the inherited output; once the runner destroys its read ends, the next write fails with EPIPE,
// uncaught in the writer, and the writer exits. While the output is still read, it lives on.
test("an interrupted run stops reading an output a detached descendant holds, and nothing is uncaught", async (t) => {
  const held = heldProcesses(t);
  const pidFile = pidFileOf("writer");
  held.pidFile(pidFile);
  const writer = path.join(DIR, "writer.js");
  fs.writeFileSync(writer, `require("fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => process.stdout.write("x"), 50);`);
  const command = heldShell(held, `node -e "require('child_process').spawn(process.execPath,[${JSON.stringify(writer).replaceAll('"', "'")}],{detached:true,stdio:'inherit'}).unref()"; sleep ${HELD_SECONDS}`);
  const fiber = Effect.runFork(suiteRunner(process.env).run(line(command), DIR, INTERRUPTION_CEILING_MS, () => undefined, COUNTS));
  held.fiber(fiber);
  await noneUncaught(async () => {
    assert.ok(await until(() => fs.existsSync(pidFile), READY_DEADLINE_MS), `the detached writer wrote no pid file within ${READY_DEADLINE_MS} ms`);
    const writerPid = Number(fs.readFileSync(pidFile, "utf8").trim());
    await sleep(200);
    await interruptAndAssert(fiber);
    assert.ok(await waitGone(writerPid), "the detached writer is still alive: its output is still read");
  });
});

// W2-R1-2: spawn throws synchronously on a NUL character; the edge stays total and reports the run as not started.
test("a command spawn refuses synchronously fails as not started, and nothing is uncaught", async () => {
  await noneUncaught(async () => {
    // The cast bypasses commandLineOf on purpose, to reach the edge with a value the constructor refuses.
    const result = await Effect.runPromise(suiteRunner(process.env).run("echo ok\u0000" as CommandLine, DIR, QUICK_CEILING_MS, () => undefined, COUNTS));
    assert.equal(result._tag, "Failed");
    assert.equal(result._tag === "Failed" ? result.reason.kind : null, "notStarted");
  });
});

test("issue #49: onOutput receives every chunk of both streams in order, together the result's output, and nothing after an interruption", async (t) => {
  const held = heldProcesses(t);
  // Each later write waits for a gate the test creates only once onOutput delivered the write before it, so the order and
  // the chunk count hold however long the test process is delayed.
  const gate = (name: string): string => path.join(DIR, `${name}.gate`);
  const waitFor = (file: string): string => `while [ ! -e ${file} ]; do sleep 0.05; done`;
  const chunks: string[] = [];
  // A shell that outlived its interruption stops polling once its gates exist.
  held.finalizer(async () => {
    for (const name of ["g1", "g2"]) if (!fs.existsSync(gate(name))) fs.writeFileSync(gate(name), "");
  });
  const first = Effect.runFork(
    suiteRunner(process.env).run(line(heldShell(held, `echo one; ${waitFor(gate("g1"))}; echo two >&2; ${waitFor(gate("g2"))}; echo three`)), DIR, QUICK_CEILING_MS, (text) => void chunks.push(text), COUNTS),
  );
  held.fiber(first);
  assert.ok(await until(() => chunks.join("") === "one\n", READY_DEADLINE_MS), `chunks: ${JSON.stringify(chunks)}`);
  fs.writeFileSync(gate("g1"), "");
  assert.ok(await until(() => chunks.join("") === "one\ntwo\n", READY_DEADLINE_MS), `chunks: ${JSON.stringify(chunks)}`);
  fs.writeFileSync(gate("g2"), "");
  const result = await Effect.runPromise(Fiber.join(first));
  assert.ok(chunks.length >= 3, `chunks: ${JSON.stringify(chunks)}`);
  assert.equal(chunks.join(""), result.output);
  assert.equal(result.output, "one\ntwo\nthree\n");
  // The second half: the shell prints `after` only once `release` exists, which the test creates after the interruption,
  // and then stays alive until it is killed, since `hold` is never created.
  const late: string[] = [];
  const fiber = Effect.runFork(
    suiteRunner(process.env).run(line(heldShell(held, `echo first $$; ${waitFor(gate("release"))}; echo after; ${waitFor(gate("hold"))}`)), DIR, INTERRUPTION_CEILING_MS, (text) => void late.push(text), COUNTS),
  );
  held.fiber(fiber);
  assert.ok(await until(() => late.length > 0, READY_DEADLINE_MS), `no first chunk within ${READY_DEADLINE_MS} ms`);
  const shellLine = /^first (\d+)\n$/u.exec(late[0] ?? "");
  assert.ok(shellLine !== null, `the first chunk: ${JSON.stringify(late)}`);
  const pid = Number(shellLine[1]);
  held.pid(pid);
  await interruptAndAssert(fiber);
  fs.writeFileSync(gate("release"), "");
  assert.ok(await until(() => !alive(pid), READY_DEADLINE_MS), "the shell survived the interruption");
  assert.deepEqual(late, [`first ${pid}\n`]);
});

// Issue #39 (S7): the command is told, in INTERLOQ_TEST_COUNTS_FILE, the file to write its counts to, beside the
// environment it inherits.
test("the command receives the counts file's path in INTERLOQ_TEST_COUNTS_FILE", async (t) => {
  const held = heldProcesses(t);
  const counts = path.join(DIR, "named-counts.json");
  const result = await run(heldShell(held, `printf '%s' "$INTERLOQ_TEST_COUNTS_FILE" > counts-path.txt; printf '%s' "$KEPT" > kept.txt`), QUICK_CEILING_MS, { ...process.env, KEPT: "yes" }, counts);
  assert.equal(result._tag, "Passed");
  assert.equal(fs.readFileSync(path.join(DIR, "counts-path.txt"), "utf8"), counts);
  assert.equal(fs.readFileSync(path.join(DIR, "kept.txt"), "utf8"), "yes");
});
