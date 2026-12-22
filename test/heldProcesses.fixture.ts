// The fixture file of test/heldProcesses.test.ts (issue #258, S52), run in a child `node --test`: each test holds a
// fixture and then times out, fails early or rejects its cleanup, so the parent can show the fixtures gone afterward.
// Named so that `test/*.test.ts` does not run it.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { cleanupAll, heldProcesses, spawnedPid } from "./heldProcesses.ts";
import { tempDir } from "./helpers.ts";

const DIR = process.env["HELD_PID_DIR"] ?? "";
const never = (): Promise<void> => new Promise<void>(() => {});

/** A `sleep 600` in its own process group, its stdio ignored and unreferenced, so nothing of it keeps the runner alive. */
const sleeper = (): number => {
  const child = spawn("sleep", ["600"], { detached: true, stdio: "ignore" });
  child.unref();
  return spawnedPid(child.pid, "sleep 600");
};

test("a test that times out", async (t) => {
  const held = heldProcesses(t);
  const pid = sleeper();
  held.pid(pid);
  fs.writeFileSync(path.join(DIR, "timeout.pid"), String(pid));
  await never();
});

test("a test that fails early", (t) => {
  const held = heldProcesses(t);
  const pid = sleeper();
  held.pid(pid);
  fs.writeFileSync(path.join(DIR, "early.pid"), String(pid));
  assert.fail("the fixture's early failure");
});

test("a group named by a file", async (t) => {
  const held = heldProcesses(t);
  const file = path.join(DIR, "group.pid");
  const gate = path.join(DIR, "group.gate");
  held.groupFile(file);
  // The shell publishes its pid only once the parent opens the gate, after this run has ended (S74).
  const child = spawn("sh", ["-c", `while [ ! -e '${gate}' ]; do sleep 0.05; done; echo $$ > '${file}'; exec sleep 600`], { detached: true, stdio: "ignore" });
  child.unref();
  const pid = spawnedPid(child.pid, "the gated shell");
  // A detached child leads its own group: held directly from its spawn, the file registration beside it.
  held.group(pid);
  fs.writeFileSync(path.join(DIR, "group.spawned"), String(pid));
  await never();
});

test("a test that times out holding a temporary directory", async (t) => {
  const held = heldProcesses(t);
  const dir = tempDir("held-order-");
  held.finalizer(async () => {
    fs.writeFileSync(path.join(DIR, "order.txt"), fs.existsSync(dir) ? "present" : "absent");
  });
  await never();
});

test("a cleanup that rejects", async (t) => {
  const held = heldProcesses(t);
  let open: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  held.finalizer(async () => {
    await gate;
    throw new Error("held cleanup refused");
  });
  const outcomes = Promise.allSettled([held.cleanup(), held.cleanup(), cleanupAll()]);
  open();
  const settled = await outcomes;
  fs.writeFileSync(
    path.join(DIR, "reject.json"),
    JSON.stringify(settled.map((s) => ({ status: s.status, message: s.status === "rejected" ? String((s.reason as Error).message) : null }))),
  );
});
