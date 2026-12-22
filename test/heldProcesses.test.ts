// The one cleanup of held fixtures (issue #258, S52): concurrent cleanups share one completion, a cleaned fixture leaves
// the exit fallback, and a child test run shows a fixture's processes gone after its test timed out, failed early or
// rejected its cleanup. Each test kills what it spawned with its own teardown, independent of heldProcesses, so a
// regressed helper strands nothing.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { cleanupAll, exitFallbackTargets, heldProcesses } from "./heldProcesses.ts";
import { waitUntil } from "./eventWait.ts";
import { EVENT_WAIT_MS } from "./testTimeout.ts";

/** Whether a process exists: signal 0 throws once it is gone. */
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const killQuietly = (target: number): void => {
  try {
    process.kill(target, "SIGKILL");
  } catch {
    // already gone
  }
};
const sleeper = (): number => {
  const child = spawn("sleep", ["600"], { detached: true, stdio: "ignore" });
  child.unref();
  return child.pid ?? -1;
};
const turns = async (n: number): Promise<void> => {
  for (let i = 0; i < n; i++) await new Promise<void>((resolve) => setImmediate(resolve));
};

test("concurrent cleanup calls share one completion", async (t) => {
  let open: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  t.after(() => open());
  const held = heldProcesses(t);
  let entered = 0;
  held.finalizer(async () => {
    entered += 1;
    await gate;
  });
  const settled = [false, false, false];
  const calls = [held.cleanup(), held.cleanup(), cleanupAll()].map((p, i) => p.then(() => { settled[i] = true; }));
  await turns(20);
  assert.deepEqual(settled, [false, false, false], "no cleanup settled before its finalizer's gate opened");
  assert.equal(entered, 1, "the finalizer was entered once");
  open();
  await Promise.all(calls);
  assert.deepEqual(settled, [true, true, true]);
});

test("a cleaned fixture leaves the exit fallback", async (t) => {
  const spawned: number[] = [];
  t.after(() => {
    for (const pid of spawned) {
      killQuietly(-pid);
      killQuietly(pid);
    }
  });
  const pid = sleeper();
  spawned.push(pid);
  const group = sleeper();
  spawned.push(group);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "held-fallback-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "named.pid");
  const named = sleeper();
  spawned.push(named);
  fs.writeFileSync(file, String(named));
  const held = heldProcesses(t);
  held.pid(pid);
  held.group(group);
  held.pidFile(file);
  const targets = exitFallbackTargets();
  assert.ok(targets.includes(`pid:${pid}`), "the pid is in the exit fallback");
  assert.ok(targets.includes(`group:${group}`), "the group is in the exit fallback");
  assert.ok(targets.includes(`pidFile:${file}`), "the pid file is in the exit fallback");
  await held.cleanup();
  const after = exitFallbackTargets();
  assert.ok(!after.includes(`pid:${pid}`) && !after.includes(`group:${group}`) && !after.includes(`pidFile:${file}`), "every released resource left the exit fallback");
  for (const p of [pid, group, named]) await waitUntil(() => !alive(p), "the cleaned sleep's process gone");
});

const FIXTURE = path.join(import.meta.dirname, "heldProcesses.fixture.ts");

test("held processes are gone after a test times out or fails early", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "held-child-"));
  const named = (): number[] =>
    ["timeout.pid", "early.pid", "group.pid"].flatMap((name) => {
      const file = path.join(dir, name);
      const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim() : "";
      return text === "" ? [] : [Number(text)];
    });
  const killNamed = (): void => {
    for (const pid of named()) {
      killQuietly(-pid);
      killQuietly(pid);
    }
  };
  t.after(() => {
    killNamed();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  try {
    // The child runs its own tests: the parent runner's NODE_TEST_CONTEXT would make it report to this run instead.
    const { NODE_TEST_CONTEXT: _context, ...env } = process.env;
    const code = await new Promise<number | null>((resolve) => {
      execFile(
        process.execPath,
        ["--test", "--test-force-exit", "--test-timeout=3000", FIXTURE],
        { env: { ...env, HELD_PID_DIR: dir }, timeout: EVENT_WAIT_MS },
        (error) => resolve(error === null ? 0 : typeof error.code === "number" ? error.code : -1),
      );
    });
    assert.notEqual(code, 0, "the child run failed, its fixtures having timed out or failed");
    for (const name of ["timeout.pid", "early.pid", "group.pid"]) {
      const pid = Number(fs.readFileSync(path.join(dir, name), "utf8").trim());
      await waitUntil(() => !alive(pid), `${name}'s process gone`);
    }
    assert.equal(fs.readFileSync(path.join(dir, "order.txt"), "utf8"), "present", "the fixture was released before its directory was removed");
    const rejected = JSON.parse(fs.readFileSync(path.join(dir, "reject.json"), "utf8")) as ReadonlyArray<{ status: string; message: string | null }>;
    assert.deepEqual(rejected, [0, 1, 2].map(() => ({ status: "rejected", message: "held cleanup refused" })));
  } finally {
    killNamed();
  }
});
