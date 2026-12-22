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
import { cleanupAll, exitFallbackTargets, heldProcesses, isProcessId, spawnedPid, type Kill } from "./heldProcesses.ts";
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
  return spawnedPid(child.pid, "sleep 600");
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
  const held = heldProcesses(t);
  const named = sleeper();
  spawned.push(named);
  // The test holds the pid it spawned, so it registers it directly, beside the file (S74, S83); a detached sleeper leads its own group.
  held.group(named);
  fs.writeFileSync(file, String(named));
  held.pid(pid);
  held.group(group);
  held.pidFile(file);
  const targets = exitFallbackTargets();
  assert.ok(targets.includes(`pid:${pid}`), "the pid is in the exit fallback");
  assert.ok(targets.includes(`group:${group}`), "the group is in the exit fallback");
  assert.ok(targets.includes(`pidFile:${file}`), "the pid file is in the exit fallback");
  assert.ok(targets.includes(`group:${named}`), "the named sleeper's group is in the exit fallback");
  await held.cleanup();
  const after = exitFallbackTargets();
  assert.ok(
    !after.includes(`pid:${pid}`) && !after.includes(`group:${group}`) && !after.includes(`pidFile:${file}`) && !after.includes(`group:${named}`),
    "every released resource left the exit fallback",
  );
  for (const p of [pid, group, named]) await waitUntil(() => !alive(p), "the cleaned sleep's process gone");
});

test("a Held's cleanup leaves the exit-fallback entries another Held still owns", async (t) => {
  const spawned: number[] = [];
  t.after(() => {
    for (const pid of spawned) {
      killQuietly(-pid);
      killQuietly(pid);
    }
  });
  const pid = sleeper();
  spawned.push(pid);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "held-owners-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const pidFile = path.join(dir, "owned.pid");
  const groupFile = path.join(dir, "owned.group");
  fs.writeFileSync(pidFile, String(pid));
  fs.writeFileSync(groupFile, String(pid));
  const keys = [`pid:${pid}`, `group:${pid}`, `pidFile:${pidFile}`, `groupFile:${groupFile}`];
  const calls: Array<[number, string]> = [];
  const stub: Kill = (target, signal) => {
    calls.push([target, signal]);
  };
  const a = heldProcesses(t);
  const b = heldProcesses(t, stub);
  for (const held of [a, b]) {
    held.pid(pid);
    held.group(pid);
    held.pidFile(pidFile);
    held.groupFile(groupFile);
  }
  await b.cleanup();
  for (const key of keys) assert.ok(exitFallbackTargets().includes(key), `${key} is still in the exit fallback after the injected-kill Held's cleanup`);
  const c = heldProcesses(t);
  c.pid(pid);
  await c.cleanup();
  assert.ok(exitFallbackTargets().includes(`pid:${pid}`), "the pid is still listed while another default Held owns it");
  await a.cleanup();
  for (const key of keys) assert.ok(!exitFallbackTargets().includes(key), `${key} left the exit fallback once no owner remained`);
  await waitUntil(() => !alive(pid), "the sleep's process gone");
});

test("a pid file not yet written at cleanup stays in the exit fallback", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "held-unpublished-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const groupFile = path.join(dir, "unwritten.group");
  const pidFile = path.join(dir, "unwritten.pid");
  const held = heldProcesses(t);
  held.groupFile(groupFile);
  held.pidFile(pidFile);
  await held.cleanup();
  const targets = exitFallbackTargets();
  for (const key of [`groupFile:${groupFile}`, `pidFile:${pidFile}`]) assert.ok(targets.includes(key), `${key} is still in the exit fallback`);
});

// Invalid pid and group values throw, and a pid file holding an invalid value is never signaled; a Held without the
// stub shows that a refused identifier leaves the exit fallback unchanged.
test("an invalid process identifier is refused and never signaled", async (t) => {
  const calls: Array<[number, string]> = [];
  const stub: Kill = (target, signal) => {
    calls.push([target, signal]);
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "held-invalid-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const held = heldProcesses(t, stub);
  for (const bad of [-1, 0, 1, 1.5, Number.NaN]) assert.throws(() => held.pid(bad), /process identifier/, `held.pid(${bad}) throws`);
  for (const bad of [1, -5]) assert.throws(() => held.group(bad), /process identifier/, `held.group(${bad}) throws`);
  const minusOne = path.join(dir, "minus-one.pid");
  const one = path.join(dir, "one.pid");
  fs.writeFileSync(minusOne, "-1");
  fs.writeFileSync(one, "1");
  held.pidFile(minusOne);
  held.groupFile(one);
  held.pidFile(one);
  held.groupFile(minusOne);
  held.pid(4242);
  held.group(4243);
  await held.cleanup();
  assert.deepEqual(calls, [[4242, "SIGKILL"], [-4243, "SIGKILL"]]);
  const real = heldProcesses(t);
  const before = exitFallbackTargets();
  assert.throws(() => real.pid(-1), /process identifier/);
  assert.throws(() => real.pid(1), /process identifier/);
  assert.throws(() => real.group(1), /process identifier/);
  assert.deepEqual(exitFallbackTargets(), before, "a refused identifier leaves the exit fallback unchanged");
});

test("a spawn with no pid fails before anything is registered", () => {
  assert.throws(() => spawnedPid(undefined, "sleep 600"), /sleep 600/);
  assert.throws(() => spawnedPid(-1, "x"), /x/);
  assert.equal(spawnedPid(4242, "x"), 4242);
  assert.equal(isProcessId(2), true);
});

const FIXTURE = path.join(import.meta.dirname, "heldProcesses.fixture.ts");

test("held processes are gone after a test times out or fails early", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "held-child-"));
  const named = (): number[] =>
    ["timeout.pid", "early.pid", "group.pid", "group.spawned", "files.spawned"].flatMap((name) => {
      const file = path.join(dir, name);
      const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim() : "";
      return text === "" ? [] : [Number(text)];
    });
  const killNamed = (): void => {
    for (const pid of named().filter(isProcessId)) {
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
    for (const name of ["timeout.pid", "early.pid"]) {
      const pid = Number(fs.readFileSync(path.join(dir, name), "utf8").trim());
      await waitUntil(() => !alive(pid), `${name}'s process gone`);
    }
    // The gated shell publishes its pid only now, after the child run ended (S74).
    fs.writeFileSync(path.join(dir, "group.gate"), "");
    const spawned = Number(fs.readFileSync(path.join(dir, "group.spawned"), "utf8").trim());
    await waitUntil(() => !alive(spawned), "group.spawned's process gone");
    const filesSpawned = Number(fs.readFileSync(path.join(dir, "files.spawned"), "utf8").trim());
    await waitUntil(() => !alive(filesSpawned), "files.spawned's process gone");
    assert.equal(fs.existsSync(path.join(dir, "files")), false, "the exit handler removed the fixture directory after reading its pid file");
    assert.equal(fs.readFileSync(path.join(dir, "order.txt"), "utf8"), "present", "the fixture was released before its directory was removed");
    const rejected = JSON.parse(fs.readFileSync(path.join(dir, "reject.json"), "utf8")) as ReadonlyArray<{ status: string; message: string | null }>;
    assert.deepEqual(rejected, [0, 1, 2].map(() => ({ status: "rejected", message: "held cleanup refused" })));
  } finally {
    killNamed();
  }
});

const FIBERS_FIXTURE = path.join(import.meta.dirname, "heldFibers.fixture.ts");

test("a failed wait leaves no forked work running without --test-force-exit", async () => {
  // A leaked fiber or gate holds a live timer, which keeps the child alive until execFile kills it.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== "NODE_TEST_CONTEXT"));
  const ended = await new Promise<{ error: (Error & { killed?: boolean; signal?: NodeJS.Signals | null; code?: unknown }) | null; stdout: string }>((resolve) => {
    execFile(process.execPath, ["--test", "--test-timeout=3000", FIBERS_FIXTURE], { env, timeout: EVENT_WAIT_MS }, (error, stdout) => resolve({ error, stdout }));
  });
  assert.ok(ended.error !== null, "the child run failed, its two tests having failed");
  assert.equal(ended.error.killed, false, "the child ended by itself");
  assert.equal(ended.error.signal ?? null, null, "the child was not killed by a signal");
  assert.notEqual(ended.error.code, 0);
  // node:test reports the test its timeout ended as cancelled, the other as failed.
  assert.match(ended.stdout, /fail 1\n/u, `the failed wait's test failed: ${ended.stdout}`);
  assert.match(ended.stdout, /cancelled 1\n/u, `the unending wait's test was ended by its timeout: ${ended.stdout}`);
});
