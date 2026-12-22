// Issue #210: the two values of bin/ilcli codex that must agree with the program, each tested against the program
// itself. The constants are read from the generated script, since that is what runs.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { Effect, Result } from "effect";
import { HttpServer } from "effect/http";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { findCodexExecutable } from "../src/codexExec.ts";
import type { CurrentRuns } from "../src/protocol.ts";
import type { RunManager } from "../src/runManager.ts";
import { makeWebServer } from "../src/webServer.ts";
import { initialState as initialChain, OFF_SETTINGS } from "../src/chain.ts";
import { PREPARATION_OFF } from "../src/preparationSwitch.ts";
import { tempDir } from "./helpers.ts";
import { heldProcesses } from "./heldProcesses.ts";
import { EVENT_WAIT_MS, TEST_TIMEOUT_MS } from "./testTimeout.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** A single-quoted assignment `NAME='…'` of the generated bin/ilcli, or null where it holds none. */
const constantOf = (name: string): string | null => {
  const text = fs.readFileSync(path.join(root, "bin", "ilcli"), "utf8");
  const found = new RegExp(`^${name}='(.*)'$`, "m").exec(text);
  return found === null ? null : found[1];
};

test("bin/ilcli's CODEX_RELATIVE_PATH is the binary the program starts for its reviews", () => {
  const executable = findCodexExecutable();
  assert.ok(Result.isSuccess(executable), "the Codex binary is installed");
  assert.equal(constantOf("CODEX_RELATIVE_PATH"), path.relative(root, executable.success.path));
});

const dist = (): string => {
  const d = tempDir("ilcli-codex-dist-");
  fs.writeFileSync(path.join(d, "index.html"), "<!doctype html><title>Interloq</title>");
  return d;
};

const managerOf = (current: CurrentRuns): RunManager => ({
  location: "/p",
  incarnation: "test",
  subscribe: () => Effect.void,
  replay: Effect.succeed({ runs: [], ui: [] }),
  current: Effect.succeed(current),
  start: () => Effect.succeed({ refused: "not in this test", mode: null }),
  listItems: () => Effect.succeed({ mode: "implementation", result: { _tag: "Unavailable", notice: "not in this test" } }),
  stop: () => Effect.succeed(null),
  answer: () => Effect.succeed(null),
  hold: () => Effect.succeed(null),
  endWait: () => Effect.succeed(null),
  endItemsWait: () => Effect.succeed(null),
  setUi: () => Effect.succeed(null),
  haltAll: () => Effect.succeed({ halted: [], unconfirmed: [] }),
  chain: Effect.succeed(initialChain(OFF_SETTINGS)),
  setChain: () => Effect.succeed(initialChain(OFF_SETTINGS)),
  editQueue: () => Effect.succeed(initialChain(OFF_SETTINGS)),
  preparation: Effect.succeed({ settings: PREPARATION_OFF, status: { _tag: "Off" } }),
  setPreparation: () => Effect.succeed({ settings: PREPARATION_OFF, status: { _tag: "Off" } }),
});

// A safety bound on the child process alone. The script ends itself within 2 s once Node has started it, but a loaded
// machine (the parallel stages of `npm test`) can delay Node's own start by seconds, so this limit is far above that.
const CHILD_LIMIT_MS = 60_000;
/**
 * The bound of the check of a connection only the script's own timer can end (issue #258, S55): a listener that accepts
 * and never answers. 15 times the script's 2 s timer, so the load cannot reach it, and below CHILD_LIMIT_MS, so a check
 * the timer did not end, killed at CHILD_LIMIT_MS, fails it.
 */
const SCRIPT_TIMER_DETECTION_MS = 30_000;
/**
 * The child limit of a real-server hello case (issue #258, S84): its copy of the script waits up to EVENT_WAIT_MS for
 * the hello, so the limit lies above that by 30 s, for Node's start under load, and below TEST_TIMEOUT_MS. When the
 * server answers, the script exits at once.
 */
const HELLO_CHILD_LIMIT_MS = EVENT_WAIT_MS + 30_000;
/** The run check's own timer, as RUN_CHECK_SCRIPT of bin/ilcli writes it. */
const SCRIPT_TIMER = "setTimeout(() => process.exit(0), 2000)";
/**
 * The run check with its timer set to `ms`: a hello case's copy, so a loaded machine cannot make the script's own 2 s
 * timer end it before the server's hello arrives. The replacement must occur exactly once and change the script, so a
 * change of the script's text fails the test rather than testing an unchanged timer.
 */
const withTimer = (script: string, ms: number): string => {
  assert.equal(script.split(SCRIPT_TIMER).length, 2, "RUN_CHECK_SCRIPT holds its 2 s timer exactly once");
  const copy = script.replace(SCRIPT_TIMER, `setTimeout(() => process.exit(0), ${String(ms)})`);
  assert.notEqual(copy, script, "the copy's timer differs from the script's");
  return copy;
};

// `signal` is the signal that killed the child (SIGTERM at the limit), null where it exited by itself.
type Checked = Readonly<{ stdout: string; code: number; signal: string | null }>;
const check = (script: string, port: number, limitMs = CHILD_LIMIT_MS): Promise<Checked> =>
  new Promise((resolve) => {
    execFile(process.execPath, ["-e", script, String(port)], { timeout: limitMs }, (error, stdout) => {
      resolve({
        stdout,
        code: error === null ? 0 : typeof error.code === "number" ? error.code : -1,
        signal: error === null ? null : (error.signal ?? null),
      });
    });
  });

const checkAgainst = (current: CurrentRuns, script: string, limitMs = CHILD_LIMIT_MS): Promise<Checked> =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const web = yield* makeWebServer(managerOf(current), dist());
        yield* HttpServer.serveEffect(web.handler);
        yield* Effect.addFinalizer(() => web.closeAll);
        const address = (yield* HttpServer.HttpServer).address;
        const port = address._tag === "UnixPathAddress" ? 0 : address.port;
        return yield* Effect.promise(() => check(script, port, limitMs));
      }),
    ).pipe(Effect.provide(NodeHttpServer.layerTest)),
  );

test("bin/ilcli's RUN_CHECK_SCRIPT reads the real server's hello: an implementation run in progress, or none", async () => {
  const script = constantOf("RUN_CHECK_SCRIPT");
  assert.ok(script !== null, "bin/ilcli holds RUN_CHECK_SCRIPT");
  // The hello cases run a copy whose timer is EVENT_WAIT_MS; the refused connection below keeps the script unchanged.
  assert.ok(HELLO_CHILD_LIMIT_MS > EVENT_WAIT_MS && HELLO_CHILD_LIMIT_MS < TEST_TIMEOUT_MS, "the hello cases' child limit lies above the copy's timer and below the hang guard");
  const hello = withTimer(script, EVENT_WAIT_MS);
  assert.deepEqual(await checkAgainst({ refinement: [], implementation: 7 }, hello, HELLO_CHILD_LIMIT_MS), { stdout: "implementation\n", code: 0, signal: null });
  assert.deepEqual(await checkAgainst({ refinement: [3], implementation: null }, hello, HELLO_CHILD_LIMIT_MS), { stdout: "", code: 0, signal: null });
  // A port nothing listens on: a server's own port, freed.
  const free = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const address = (yield* HttpServer.HttpServer).address;
        return address._tag === "UnixPathAddress" ? 1 : address.port;
      }),
    ).pipe(Effect.provide(NodeHttpServer.layerTest)),
  );
  // A refused connection ends the script through its error handler: it prints nothing and exits 0.
  assert.deepEqual(await check(script, free), { stdout: "", code: 0, signal: null });
});

/**
 * A listener on the loopback address that accepts each TCP connection, keeps the socket and never answers, so a
 * WebSocket to it stays connecting with neither a hello nor an error. It is released through `heldProcesses`, so it
 * closes on success, failure and timeout alike.
 */
const silentListener = async (t: TestContext): Promise<number> => {
  const sockets: net.Socket[] = [];
  const server = net.createServer((socket) => void sockets.push(socket));
  heldProcesses(t).finalizer(
    () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  return typeof address === "object" && address !== null ? address.port : 0;
};

test("bin/ilcli's RUN_CHECK_SCRIPT ends a connection that never answers by its own timer", async (t) => {
  const script = constantOf("RUN_CHECK_SCRIPT");
  assert.ok(script !== null, "bin/ilcli holds RUN_CHECK_SCRIPT");
  const port = await silentListener(t);
  const started = Date.now();
  // Only the script's 2 s timer ends this check: it prints nothing and exits 0. The measured interval
  // includes Node's start, since `started` is read before `check` launches the child. SCRIPT_TIMER_DETECTION_MS,
  // 15 times the script's 2 s timer and below CHILD_LIMIT_MS, leaves headroom for that start under load, while a
  // check the timer did not end still fails it.
  assert.deepEqual(await check(script, port), { stdout: "", code: 0, signal: null });
  assert.ok(Date.now() - started < SCRIPT_TIMER_DETECTION_MS, "the check of a connection that never answers was not ended by its own timer");
});
