import { PREPARATION_VIEW_OFF } from "../src/preparationSwitch.ts";
import { PREPARATION_OFF } from "../src/preparationSwitch.ts";
import { runCommentKey } from "../src/itemComments.ts";
import { digestOf, markOf, preparationOf, preparedComments } from "../src/preparedComments.ts";
import { seededId } from "./fakeTracker.ts";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { test } from "node:test";
import { EVENT_WAIT_MS } from "./testTimeout.ts";
import { Deferred, Effect, Exit, Fiber, Layer, Option, Result, Schema } from "effect";
import { HttpServer } from "effect/http";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { identify, type MountTable } from "../src/hostDir.ts";
import { TrackerRateLimited } from "../src/errors.ts";
import { platformLayer } from "../src/platform.ts";
import { decodeClient as decodeClientMessage, decodeServer, FELL_BEHIND_FRAME, listedItemOf, ServerMessageSchema } from "../src/protocol.ts";
import type { ClientMessage, ListedItem, RunEvent, ServerMessage, Stamped } from "../src/protocol.ts";
import { type Broadcast, makeRunManager, type RunManager } from "../src/runManager.ts";
import { makeWebServer, OUTPUT_BACKLOG_BOUND, requestTarget } from "../src/webServer.ts";
import { SCROLLBACK_LINES } from "../src/liveOutput.ts";
import { askedInPlanReview, fakeTrackerOf, finished, MANAGER_ITEMS, type TestOptions, tempDir, tempRepo, testWiring, trackerAccessOf, questionOf, runDirOf, runDirsOf } from "./helpers.ts";
import { within } from "./suitePartsHarness.ts";
import type { FakeTracker } from "./fakeTracker.ts";
import { chainFrame, endItemsWaitFrame, endWaitFrame, holdFrame, itemsFrame, preparationFrame, queueFrame, startFrame as pageStartFrame } from "../web/src/tabs.ts";
import { editIdOf, type QueueEdit } from "../src/chainQueue.ts";
import type { ItemId } from "../src/tracker.ts";
import { listedState } from "../src/runMode.ts";
import { runInProgressText, termsChoiceLine, WAIT_ALREADY_ENDED_TEXT } from "../src/prompts.ts";
import { initialState, reduce, type TimelineEntry } from "../web/src/state.ts";
import { connectionNotices, messages as pageMessages } from "../web/src/notices.ts";
import { railView } from "../web/src/rail.ts";
import { choiceOf, isOpen } from "../src/uiState.ts";
import { codexReviewerLayer } from "../src/codex.ts";
import { codexThread } from "../src/codexExec.ts";
import type { AgentSdk } from "../src/sdk.ts";
import { FakeSdk } from "./fakeSdk.ts";
import { DEFAULT_SETTINGS, initialState as initialChain, OFF_SETTINGS } from "../src/chain.ts";
import type { ProcessKey } from "../src/liveOutput.ts";
const helloChain = initialChain(DEFAULT_SETTINGS);

const run = Effect.runPromise;
// Plan step 3.4: the server over NodeHttpServer.layerTest, with Node's WebSocket as the scripted client.
const noQuestions = { questions_for_user: [] };
const converging: TestOptions = { steps: [{ output: noQuestions, plan: "v1" }], reviews: [{ issues: [] }, { issues: [] }], execs: [finished] };
const withQuestion: TestOptions = askedInPlanReview({ steps: [{ output: { questions_for_user: [questionOf({ context: "c", question: "Which?", terms: [], options: [] })] }, plan: "v1" }, { output: noQuestions }], reviews: [{ issues: [] }, { issues: [] }], execs: [finished] });

/** The refined items the start frames of a test name, in turn (issue #120); reset with every manager. */
let started = 0;
/** The page's start frame for the next refined item of the project's tracker. */
const startFrame = (): ClientMessage => ({ type: "start", mode: "implementation", item: `${++started}` });
const managerOf = async (repo: string, scripts: TestOptions[], mounts: MountTable = [], tracker: FakeTracker = fakeTrackerOf(MANAGER_ITEMS)): Promise<RunManager> => {
  const queue = [...scripts];
  started = 0;
  return Effect.runPromise(makeRunManager((ui) => ({ ...testWiring(repo, { tracker, ...(queue.shift() ?? {}) }).wiring, ui: Effect.succeed(ui) }), repo, mounts, "test", trackerAccessOf(tracker), OFF_SETTINGS).pipe(Effect.provide(platformLayer)));
};
const dist = (): string => {
  const d = tempDir("pr-dist-");
  fs.writeFileSync(path.join(d, "index.html"), "<!doctype html><title>Interloq</title>");
  fs.mkdirSync(path.join(d, "assets"));
  fs.writeFileSync(path.join(d, "assets", "app.js"), "console.log(1)");
  return d;
};
/**
 * The server as src/web.ts wires it (finding 15 of docs/gui-review.md): the handler, then serveEffect, then the
 * finalizer that closes the tabs, so that it runs before the HTTP shutdown. `closingFirst` registers that finalizer
 * before serveEffect instead, to show that the order matters.
 */
const server = (manager: RunManager, distDir: string, body: (port: number) => Effect.Effect<void>, closingFirst = false) =>
  Effect.scoped(
    Effect.gen(function* () {
      const web = yield* makeWebServer(manager, distDir);
      if (closingFirst) yield* Effect.addFinalizer(() => web.closeAll);
      yield* HttpServer.serveEffect(web.handler);
      if (!closingFirst) yield* Effect.addFinalizer(() => web.closeAll);
      const address = (yield* HttpServer.HttpServer).address;
      yield* body(address._tag === "UnixPathAddress" ? 0 : address.port);
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest));
/** Serves the handler on an ephemeral port for the duration of `body`. */
const serve = (manager: RunManager, distDir: string, body: (port: number) => Promise<void>): Promise<void> =>
  Effect.runPromise(server(manager, distDir, (port) => Effect.promise(() => body(port))));

type Client = { messages: ServerMessage[]; send: (m: ClientMessage) => void; close: () => void };
const connect = (port: number): Promise<Client> =>
  new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const messages: ServerMessage[] = [];
    ws.onmessage = (e) => void messages.push(JSON.parse(String(e.data)));
    ws.onerror = () => reject(new Error("the WebSocket failed"));
    ws.onopen = () => resolve({ messages, send: (m) => ws.send(JSON.stringify(m)), close: () => ws.close() });
  });
const until = async (what: string, condition: () => boolean, ms = EVENT_WAIT_MS): Promise<void> => {
  for (let waited = 0; waited < ms; waited += 5) {
    if (condition()) return;
    await sleep(5);
  }
  throw new Error(`timed out waiting for ${what}`);
};
/** The events a client has of each run, from the replay and the live messages, as (seq, time, event) in arrival order. */
const perRun = (c: Client): Map<number, { seq: number; time: string; event: RunEvent }[]> => {
  const runs = new Map<number, { seq: number; time: string; event: RunEvent }[]>();
  const add = (run: number, seq: number, time: string, event: RunEvent) => runs.set(run, [...(runs.get(run) ?? []), { seq, time, event }]);
  for (const m of c.messages) {
    if (m.type === "replay") for (const r of m.runs) r.events.forEach((e, seq) => add(r.id, seq, e.time, e.event));
    if (m.type === "event") add(m.run, m.seq, m.time, m.event);
  }
  return runs;
};
/** Every run's events are exactly 0, 1, 2, … : no gap and no duplicate. */
const contiguous = (c: Client): void => {
  for (const [run, events] of perRun(c)) assert.deepEqual(events.map((e) => e.seq), events.map((_, i) => i), `run ${run} has a gap or a duplicate`);
};
const hasEnded = (c: Client, run: number) => (perRun(c).get(run) ?? []).some((e) => e.event._tag === "Ended");
const pending = (c: Client, run: number) => {
  const events = perRun(c).get(run) ?? [];
  const last = [...events].reverse().find((e) => e.event._tag === "Asked" || e.event._tag === "Answered");
  return last?.event._tag === "Asked" ? last.event : null;
};
const refusals = (c: Client) => c.messages.flatMap((m) => (m.type === "refused" ? [m.reason] : []));

test("on connect: hello and an empty replay", async () => {
  const repo = tempRepo();
  await serve(await managerOf(repo, []), dist(), async (port) => {
    const c = await connect(port);
    await until("two messages", () => c.messages.length >= 2);
    assert.deepEqual(c.messages.slice(0, 2), [{ type: "hello", preparation: PREPARATION_VIEW_OFF, chain: initialChain(OFF_SETTINGS), location: repo, current: { refinement: [], implementation: null }, incarnation: "test" }, { type: "replay", runs: [], ui: [] }]);
    c.close();
  });
});

test("the page and its assets are served; any other path, and a path out of the build, is 404", async () => {
  const repo = tempRepo();
  await serve(await managerOf(repo, []), dist(), async (port) => {
    const get = (p: string) => fetch(`http://127.0.0.1:${port}${p}`);
    const page = await get("/");
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Interloq/);
    assert.equal((await get("/assets/app.js")).status, 200);
    assert.equal((await get("/nope")).status, 404);
    assert.equal((await get("/assets/..%2F..%2Fetc%2Fpasswd")).status, 404);
  });
});

// Finding 2 of docs/gui-review.md: a malformed target is a deliberate 400, not a defect (500).
test("a malformed percent escape or invalid UTF-8 escape is 400; traversal stays 404", async () => {
  const repo = tempRepo();
  await serve(await managerOf(repo, []), dist(), async (port) => {
    const get = (p: string) => fetch(`http://127.0.0.1:${port}${p}`);
    assert.equal((await get("/%ZZ")).status, 400);
    assert.equal((await get("/%C0%AF")).status, 400);
    assert.equal((await get("/../x")).status, 404);
    assert.equal((await get("/%2e%2e/x")).status, 404);
    assert.equal((await get("/assets/app.js")).status, 200);
  });
});

test("requestTarget decodes the path of a request target and reports a malformed one", () => {
  assert.deepEqual(requestTarget("/assets/a%20b.js"), Result.succeed("/assets/a b.js"));
  assert.deepEqual(requestTarget("/%ZZ"), Result.fail("malformed"));
  assert.deepEqual(requestTarget("/%C0%AF"), Result.fail("malformed"));
  assert.deepEqual(requestTarget("//["), Result.fail("malformed"));
});

test("a started run's events reach two clients in the same order with increasing seq", async () => {
  const repo = tempRepo();
  await serve(await managerOf(repo, [converging]), dist(), async (port) => {
    const a = await connect(port);
    const b = await connect(port);
    await until("the replays", () => a.messages.length >= 2 && b.messages.length >= 2);
    a.send(startFrame());
    await until("the end of run 1", () => hasEnded(a, 1) && hasEnded(b, 1));
    const events = (c: Client) => c.messages.filter((m) => m.type === "event");
    assert.deepEqual(events(a), events(b));
    contiguous(a);
    assert.equal(perRun(a).get(1)?.[0].event._tag, "Started");
    a.close();
    b.close();
  });
});

test("a client that connects mid-run gets the replay with the pending prompt and can answer; a second answer is ignored", async () => {
  const repo = tempRepo();
  await serve(await managerOf(repo, [withQuestion]), dist(), async (port) => {
    const a = await connect(port);
    a.send(startFrame());
    await until("the prompt", () => pending(a, 1) !== null);
    const late = await connect(port);
    await until("the replay", () => late.messages.some((m) => m.type === "replay"));
    const asked = pending(late, 1);
    assert.ok(asked !== null && asked._tag === "Asked" && asked.kind === "decision");
    assert.equal((late.messages[0] as { current: { implementation: number | null } }).current.implementation, 1);
    late.send({ type: "answer", incarnation: "test", run: 1, prompt: asked.prompt, text: "PostgreSQL" });
    a.send({ type: "answer", incarnation: "test", run: 1, prompt: asked.prompt, text: "SQLite" });
    await until("the end", () => hasEnded(a, 1));
    await until("the refusal of the second answer", () => refusals(a).length > 0);
    assert.match(refusals(a)[0], /already been answered/);
    assert.match(fs.readFileSync(path.join(runDirOf(repo), "user-decisions.md"), "utf8"), /Decision: PostgreSQL/);
    contiguous(a);
    contiguous(late);
    a.close();
    late.close();
  });
});

test("an event appended between the subscription and the snapshot reaches the client exactly once", async () => {
  const repo = tempRepo();
  const real = await managerOf(repo, [withQuestion]);
  let hook: Effect.Effect<void> = Effect.void;
  // The handler subscribes first, then reads the replay: the hook runs in between.
  const manager: RunManager = { ...real, replay: Effect.suspend(() => hook).pipe(Effect.andThen(real.replay)) };
  await serve(manager, dist(), async (port) => {
    const a = await connect(port);
    a.send(startFrame());
    await until("the prompt", () => pending(a, 1) !== null);
    const asked = pending(a, 1)!;
    hook = real.answer("test", 1, (asked as { prompt: number }).prompt, "PostgreSQL").pipe(Effect.andThen(Effect.sleep("20 millis")), Effect.asVoid);
    const b = await connect(port);
    hook = Effect.void;
    await until("the end on b", () => hasEnded(b, 1));
    contiguous(b);
    assert.equal((perRun(b).get(1) ?? []).filter((e) => e.event._tag === "Answered").length, 1);
    a.close();
    b.close();
  });
});

test("a run that ends between the subscription and the snapshot is received once, in the replay", async () => {
  const repo = tempRepo();
  const real = await managerOf(repo, [withQuestion]);
  let hook: Effect.Effect<void> = Effect.void;
  const manager: RunManager = { ...real, replay: Effect.suspend(() => hook).pipe(Effect.andThen(real.replay)) };
  await serve(manager, dist(), async (port) => {
    const a = await connect(port);
    a.send(startFrame());
    await until("the prompt", () => pending(a, 1) !== null);
    hook = real.stop("test", 1).pipe(Effect.asVoid);
    const b = await connect(port);
    hook = Effect.void;
    await until("b's replay", () => b.messages.some((m) => m.type === "replay"));
    await sleep(50);
    const replay = b.messages.find((m) => m.type === "replay");
    assert.ok(replay?.type === "replay" && replay.runs.length === 1 && replay.runs[0].events.at(-1)?.event._tag === "Ended");
    assert.equal(b.messages.filter((m) => m.type === "event").length, 0, "buffered events of the ended run were sent again");
    contiguous(b);
    a.close();
    b.close();
  });
});

test("a connection kept open across two runs receives run 2 from its Started, with no gap in either run", async () => {
  const repo = tempRepo();
  await serve(await managerOf(repo, [withQuestion, converging]), dist(), async (port) => {
    const a = await connect(port);
    a.send(startFrame());
    await until("the prompt", () => pending(a, 1) !== null);
    // A connection made well into run 1.
    const late = await connect(port);
    await until("the replay", () => late.messages.some((m) => m.type === "replay"));
    const replay = late.messages.find((m) => m.type === "replay");
    const atConnect = replay?.type === "replay" ? (replay.runs[0]?.events.length ?? 0) : 0;
    assert.ok(atConnect >= 5, `run 1 had only ${atConnect} events at the connection`);
    a.send({ type: "stop", incarnation: "test", run: 1 });
    await until("the end of run 1", () => hasEnded(late, 1));
    assert.equal((perRun(late).get(1) ?? []).find((e) => e.event._tag === "Ended")?.event._tag, "Ended");
    a.send(startFrame());
    await until("the end of run 2", () => hasEnded(late, 2) && hasEnded(a, 2));
    for (const c of [a, late]) {
      contiguous(c);
      assert.equal(perRun(c).get(2)?.[0].seq, 0);
      assert.equal(perRun(c).get(2)?.[0].event._tag, "Started");
    }
    // Issue #1: every event carries its publication time, live and replayed, and the tab that joined late has, for each
    // event of run 1, the time the tab that saw it live has.
    for (const c of [a, late]) for (const [run, events] of perRun(c)) for (const e of events) assert.ok(!Number.isNaN(Date.parse(e.time)), `run ${run} seq ${e.seq} has no time`);
    const timesOf = (c: Client) => (perRun(c).get(1) ?? []).map((e) => e.time);
    assert.deepEqual(timesOf(late), timesOf(a));
    assert.ok(atConnect > 0 && timesOf(late).length > atConnect, "run 1 reached the late tab both by replay and live");
    const ended1 = (perRun(a).get(1) ?? []).find((e) => e.event._tag === "Ended")?.event;
    assert.deepEqual(ended1, { _tag: "Ended", code: 130, ending: { _tag: "Interrupted", park: null, item: { _tag: "Returned" } } });
    a.close();
    late.close();
  });
});

test("an answer or a stop naming an ended run is refused; a frame that is not a message is refused", async () => {
  const repo = tempRepo();
  await serve(await managerOf(repo, [converging]), dist(), async (port) => {
    const a = await connect(port);
    a.send(startFrame());
    await until("the end", () => hasEnded(a, 1));
    a.send({ type: "answer", incarnation: "test", run: 1, prompt: 1, text: "late" });
    a.send({ type: "stop", incarnation: "test", run: 1 });
    await until("two refusals", () => refusals(a).length >= 2);
    assert.deepEqual(refusals(a).slice(0, 2).map((r) => /that run has ended/.test(r)), [true, true]);
    (a as unknown as { send: (m: unknown) => void }).send("not a message" as never);
    await until("the frame's refusal", () => refusals(a).length >= 3);
    assert.match(refusals(a)[2], /not a message|not JSON|Expected/);
    a.close();
  });
});

// Issue #120: a refusal reaches the tab whose action it was; a tab's items come from the tracker through the server.
test("a start in a project that does not exist is refused with the reason and its mode; an items frame gives the tab's items", async () => {
  const repo = tempRepo();
  await serve(await managerOf(path.join(repo, "missing"), []), dist(), async (port) => {
    const a = await connect(port);
    a.send({ type: "start", mode: "refinement", item: "11", terms: "checked" });
    await until("the refusal", () => refusals(a).length > 0);
    assert.match(refusals(a)[0], /does not exist/);
    assert.deepEqual(a.messages.filter((m) => m.type === "refused").map((m) => (m.type === "refused" ? m.mode : "?")), ["refinement"]);
    a.close();
  });
  await serve(await managerOf(repo, []), dist(), async (port) => {
    const a = await connect(port);
    a.send(itemsFrame("refinement"));
    await until("the items", () => a.messages.some((m) => m.type === "items"));
    assert.deepEqual(a.messages.find((m) => m.type === "items"), { type: "items", listing: 1, mode: "refinement", result: { _tag: "Listed", items: MANAGER_ITEMS.filter((i) => i.state === "unrefined").map((i) => ({ id: i.id, title: i.title, excerpt: "", url: Option.getOrNull(i.url), sentBack: 0, preparation: null })), terms: "onRequest" } });
    a.close();
  });
});

// Issue #219, the seam of a listing's rate-limit wait: the itemsWaiting frame decodes with the page's decoder, the page's
// endItemsWaitFrame with its wait id ends the wait, and the items frame follows.
test("a listing refused for the rate limit tells the tab its wait, which the page's frame ends, and then answers the items", async () => {
  const repo = tempRepo();
  const tracker = fakeTrackerOf(MANAGER_ITEMS);
  await run(tracker.failNext("list", new TrackerRateLimited({ tracker: "GitLab", status: 429, message: "GitLab answered GET the unrefined issues with status 429", reset: { _tag: "After", seconds: 3600 } })));
  const manager = await managerOf(repo, [], [], tracker);
  await serve(manager, dist(), async (port) => {
    const a = await connect(port);
    a.send(itemsFrame("refinement"));
    await until("the wait", () => a.messages.some((m) => m.type === "itemsWaiting"));
    const raw = a.messages.find((m) => m.type === "itemsWaiting")!;
    const waiting = Result.getOrThrow(decodeServer(JSON.stringify(raw)));
    assert.ok(waiting.type === "itemsWaiting" && waiting.mode === "refinement" && waiting.tracker === "GitLab" && waiting.stated);
    a.send(endItemsWaitFrame(manager.incarnation, waiting.wait));
    await until("the items", () => a.messages.some((m) => m.type === "items"));
    const items = a.messages.find((m) => m.type === "items")!;
    assert.ok(items.type === "items" && items.result._tag === "Listed");
    assert.deepEqual(refusals(a), []);
    a.close();
  });
});

// Work review 1 of issue #219 (W1-R1-1): a listing whose concurrent comment reads are refused for the rate limit sends
// its tab one itemsWaiting frame; the page's frame ending that wait answers the items.
test("a listing with several comment reads refused for the rate limit sends one itemsWaiting frame, whose end answers the items", async () => {
  const repo = tempRepo();
  const note = { id: seededId(), body: "a developer's note", created: "2026-10-28T00:00:00Z" };
  const tracker = fakeTrackerOf(MANAGER_ITEMS.map((i) => (i.state === "unrefined" ? { ...i, comments: [note] } : i)));
  for (let n = 0; n < 4; n++) await run(tracker.failNext("comments", new TrackerRateLimited({ tracker: "GitLab", status: 429, message: "GitLab answered GET the notes with status 429", reset: { _tag: "After", seconds: 3600 } })));
  const manager = await managerOf(repo, [], [], tracker);
  await serve(manager, dist(), async (port) => {
    const a = await connect(port);
    a.send(itemsFrame("refinement"));
    await until("the wait", () => a.messages.some((m) => m.type === "itemsWaiting"));
    await sleep(100);
    const waits = a.messages.filter((m) => m.type === "itemsWaiting");
    assert.equal(waits.length, 1);
    const waiting = Result.getOrThrow(decodeServer(JSON.stringify(waits[0])));
    assert.ok(waiting.type === "itemsWaiting");
    a.send(endItemsWaitFrame(manager.incarnation, waiting.wait));
    await until("the items", () => a.messages.some((m) => m.type === "items"));
    const items = a.messages.find((m) => m.type === "items")!;
    assert.ok(items.type === "items" && items.result._tag === "Listed");
    assert.equal(a.messages.filter((m) => m.type === "itemsWaiting").length, 1);
    a.close();
  });
});

// Work review 2 of issue #219 (W2-R1-1): two listings of one mode on one socket each name their own listing, so the
// page can tell which listing an answer ends; a listing's later wait carries the same listing, and ending it while the
// earlier one has run out is not refused.
test("two listings of one mode name distinct listings, and a listing's later wait carries its listing and can be ended", async () => {
  const repo = tempRepo();
  const tracker = fakeTrackerOf(MANAGER_ITEMS);
  const limited = (seconds: number) => new TrackerRateLimited({ tracker: "GitLab", status: 429, message: "GitLab answered GET the unrefined issues with status 429", reset: { _tag: "After", seconds } });
  await run(tracker.failNext("list", limited(3600)));
  const manager = await managerOf(repo, [], [], tracker);
  await serve(manager, dist(), async (port) => {
    const a = await connect(port);
    a.send(itemsFrame("refinement"));
    await until("the first wait", () => a.messages.some((m) => m.type === "itemsWaiting"));
    a.send(itemsFrame("refinement"));
    await until("the second listing's items", () => a.messages.some((m) => m.type === "items"));
    const waiting = Result.getOrThrow(decodeServer(JSON.stringify(a.messages.find((m) => m.type === "itemsWaiting"))));
    const answered = Result.getOrThrow(decodeServer(JSON.stringify(a.messages.find((m) => m.type === "items"))));
    assert.ok(waiting.type === "itemsWaiting" && answered.type === "items");
    assert.notEqual(answered.listing, waiting.listing);
    a.close();
  });

  const second = fakeTrackerOf(MANAGER_ITEMS);
  await run(second.failNext("list", limited(0)));
  await run(second.failNext("list", limited(3600)));
  const other = await managerOf(tempRepo(), [], [], second);
  await serve(other, dist(), async (port) => {
    const b = await connect(port);
    b.send(itemsFrame("refinement"));
    await until("the second wait", () => b.messages.filter((m) => m.type === "itemsWaiting").length === 2);
    const waits = b.messages.filter((m) => m.type === "itemsWaiting").map((m) => Result.getOrThrow(decodeServer(JSON.stringify(m))));
    assert.ok(waits[0].type === "itemsWaiting" && waits[1].type === "itemsWaiting");
    assert.equal(waits[1].listing, waits[0].listing);
    assert.notEqual(waits[1].wait, waits[0].wait);
    b.send(endItemsWaitFrame(other.incarnation, waits[1].wait));
    await until("the items", () => b.messages.some((m) => m.type === "items"));
    const items = Result.getOrThrow(decodeServer(JSON.stringify(b.messages.find((m) => m.type === "items"))));
    assert.ok(items.type === "items" && items.listing === waits[0].listing);
    assert.deepEqual(refusals(b), []);
    b.close();
  });
});

// Issue #120, the seam of the start: the frame the page builds from a listed item (web/src/tabs.ts), the mode and item of
// the run the server starts, and the item the run reads from the tracker, all derived from one fixture item.
for (const mode of ["refinement", "implementation"] as const) {
  test(`the page's start frame for a listed ${mode} item starts a ${mode} run of that item, which reads that item`, async () => {
    const repo = tempRepo();
    const fixture = MANAGER_ITEMS.find((i) => i.state === listedState(mode))!;
    const listed: ListedItem = listedItemOf({ ...fixture, activity: Option.none() }, 0);
    const tracker = fakeTrackerOf(MANAGER_ITEMS);
    await serve(await managerOf(repo, [{ steps: [{ hang: true }] }], [], tracker), dist(), async (port) => {
      const a = await connect(port);
      await until("the replay", () => a.messages.some((m) => m.type === "replay"));
      a.send(mode === "refinement" ? pageStartFrame({ mode, item: listed, terms: "checked" }) : pageStartFrame({ mode, item: listed }));
      await until("Started", () => (perRun(a).get(1) ?? []).length > 0);
      const started = perRun(a).get(1)![0].event;
      assert.ok(started._tag === "Started");
      assert.deepEqual([started.mode, started.item], [mode, { id: fixture.id, title: fixture.title }]);
      await until("the run's own read", () => Effect.runSync(tracker.reads).length >= 2);
      assert.deepEqual(Effect.runSync(tracker.reads), [fixture.id, fixture.id], "the manager's check and the run's read");
      a.send({ type: "stop", incarnation: "test", run: 1 });
      await until("the end", () => hasEnded(a, 1));
      a.close();
    });
  });
}
// Issue #142, the seam of the choice of terms: the frame the page builds with the choice its control shows reaches the
// refinement run, which records that choice; an implementation frame carrying a choice is no frame of the protocol.
test("the page's refinement start frame with onRequest starts a run whose choice is onRequest", async () => {
  const repo = tempRepo();
  const fixture = MANAGER_ITEMS.find((i) => i.state === "unrefined")!;
  await serve(await managerOf(repo, [{ steps: [{ hang: true }] }]), dist(), async (port) => {
    const a = await connect(port);
    await until("the replay", () => a.messages.some((m) => m.type === "replay"));
    a.send(pageStartFrame({ mode: "refinement", item: listedItemOf({ ...fixture, activity: Option.none() }, 0), terms: "onRequest" }));
    await until("the choice recorded", () => runDirsOf(repo).length > 0 && fs.existsSync(path.join(runDirOf(repo), "conversation.md")) && fs.readFileSync(path.join(runDirOf(repo), "conversation.md"), "utf8").includes(termsChoiceLine("onRequest")));
    a.send({ type: "stop", incarnation: "test", run: 1 });
    await until("the end", () => hasEnded(a, 1));
    a.close();
  });
  assert.ok(Result.isFailure(decodeClientMessage(JSON.stringify({ type: "start", mode: "implementation", item: "1", terms: "checked" }))));
  assert.ok(Result.isFailure(decodeClientMessage(JSON.stringify({ type: "start", mode: "refinement", item: "1" }))));
  assert.ok(Result.isSuccess(decodeClientMessage(JSON.stringify({ type: "start", mode: "refinement", item: "1", terms: "unchecked" }))));
});
// W2-R1-3 of work review 2 (issue #120, S21): a tracker that never answers a listing holds back no later frame of the
// tab: the server forks the items and start frames, as it forks a stop, so the read loop returns to the next frame at once.
const stalledListing = (): FakeTracker => {
  const base = fakeTrackerOf(MANAGER_ITEMS);
  return { ...base, tracker: { ...base.tracker, list: () => Effect.never } };
};
const itemsArrived = (c: Client) => c.messages.some((m) => m.type === "items");

test("a listing the tracker never answers does not hold back a stop of the other mode's run", async () => {
  const repo = tempRepo();
  await serve(await managerOf(repo, [{ steps: [{ hang: true }] }], [], stalledListing()), dist(), async (port) => {
    const a = await connect(port);
    a.send(startFrame());
    await until("Started", () => (perRun(a).get(1) ?? []).length > 0);
    a.send({ type: "items", mode: "refinement" });
    a.send({ type: "stop", incarnation: "test", run: 1 });
    await until("the end", () => hasEnded(a, 1));
    const ended = perRun(a).get(1)!.find((e) => e.event._tag === "Ended")!.event;
    assert.ok(ended._tag === "Ended" && ended.code === 130);
    assert.ok(!itemsArrived(a), "the stalled listing answered");
    a.close();
  });
});

test("a listing the tracker never answers does not hold back an answer to the other mode's run", async () => {
  const repo = tempRepo();
  await serve(await managerOf(repo, [withQuestion], [], stalledListing()), dist(), async (port) => {
    const a = await connect(port);
    a.send(startFrame());
    await until("the prompt", () => pending(a, 1) !== null);
    const asked = pending(a, 1)!;
    a.send({ type: "items", mode: "refinement" });
    a.send({ type: "answer", incarnation: "test", run: 1, prompt: asked.prompt, text: "PostgreSQL" });
    // The answer reaching the run promptly is what a stalled listing must not hold back: the manager publishes the
    // run's Answered event when it takes the answer, so a held-back answer would never produce it.
    await until("the answer taken", () => (perRun(a).get(1) ?? []).some((e) => e.event._tag === "Answered" && e.event.prompt === asked.prompt));
    // The rest of the run (plan review, execution, work review) runs over the scripted agents, bounded by EVENT_WAIT_MS.
    await until("the end", () => hasEnded(a, 1));
    assert.match(fs.readFileSync(path.join(runDirOf(repo), "user-decisions.md"), "utf8"), /Decision: PostgreSQL/);
    assert.ok(!itemsArrived(a), "the stalled listing answered");
    a.close();
  });
});

// Finding 11 of docs/gui-review.md, connection cancellation: a start whose connection closes at once leaves either no
// run or a run that the next tab sees, can stop, and after which it can start another.
test("a client that sends start and closes at once leaves the server in a state the next client can recover from", async () => {
  const repo = tempRepo();
  const hanging: TestOptions = { steps: [{ hang: true }] };
  await serve(await managerOf(repo, [hanging, hanging, hanging, converging]), dist(), async (port) => {
    for (let i = 0; i < 3; i++) {
      const quick = await connect(port);
      quick.send(startFrame());
      quick.close();
      await sleep(20 * i);
      const next = await connect(port);
      await until("hello", () => next.messages.some((m) => m.type === "hello"));
      const hello = next.messages.find((m) => m.type === "hello");
      const current = hello?.type === "hello" ? hello.current.implementation : null;
      if (current !== null) {
        next.send({ type: "stop", incarnation: "test", run: current });
        await until(`the end of run ${current}`, () => hasEnded(next, current));
      }
      assert.deepEqual(refusals(next), []);
      next.close();
    }
    // A quick start may reach the server after the next tab's hello (on a loaded machine it does): its run then begins
    // later, and the last tab sees it live, stops it, and starts its own, as finding 11 requires of a recovering tab.
    const last = await connect(port);
    await until("hello", () => last.messages.some((m) => m.type === "hello"));
    const hello = last.messages.find((m) => m.type === "hello");
    const running = (): number[] => [
      ...new Set([...(hello?.type === "hello" && hello.current.implementation !== null ? [hello.current.implementation] : []), ...perRun(last).keys()]),
    ].filter((run) => !hasEnded(last, run));
    const after = startFrame();
    const afterStarted = () => [...perRun(last).values()].some((events) => events[0]?.event._tag === "Started" && after.type === "start" && events[0].event.item.id === after.item);
    for (let attempt = 0; attempt < 5 && !afterStarted(); attempt++) {
      for (const run of running()) {
        last.send({ type: "stop", incarnation: "test", run });
        await until(`the end of run ${run}`, () => hasEnded(last, run));
      }
      const before = refusals(last).length;
      last.send(after);
      await until("the start's outcome", () => afterStarted() || refusals(last).length > before);
    }
    assert.ok(afterStarted(), `no run 'after' started; refusals: ${JSON.stringify(refusals(last))}`);
    assert.deepEqual(
      refusals(last).filter((r) => r !== runInProgressText("implementation")),
      [],
      "a start was refused for another reason than a late run in progress",
    );
    last.close();
  });
});

// Finding 15 of docs/gui-review.md: the server can be stopped while a tab holds its WebSocket.
type Watched = Client & { closedAt: () => number | null; raw: readonly string[] };
const watch = (port: number): Promise<Watched> =>
  new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const messages: ServerMessage[] = [];
    const raw: string[] = [];
    let closedAt: number | null = null;
    ws.onmessage = (e) => {
      raw.push(String(e.data));
      messages.push(JSON.parse(String(e.data)));
    };
    ws.onclose = () => void (closedAt = messages.length);
    ws.onerror = () => reject(new Error("the WebSocket failed"));
    ws.onopen = () => resolve({ messages, send: (m) => ws.send(JSON.stringify(m)), close: () => ws.close(), closedAt: () => closedAt, raw });
  });
const serving = async (closingFirst: boolean) => {
  const repo = tempRepo();
  const portOf = await run(Deferred.make<number>());
  const fiber = Effect.runFork(server(await managerOf(repo, []), dist(), (port) => Deferred.succeed(portOf, port).pipe(Effect.andThen(Effect.never)), closingFirst));
  const client = await watch(await run(Deferred.await(portOf)));
  await until("hello", () => client.messages.some((m) => m.type === "hello"));
  const interruption = Effect.runFork(Fiber.interrupt(fiber));
  return { client, interruption };
};

test("interrupting the server with a tab connected completes at once, and the tab is told before its socket closes", async () => {
  const { client, interruption } = await serving(false);
  assert.ok(Exit.isSuccess(await within("the server's interruption", run(Fiber.await(interruption)))), "the server did not finish with a tab connected");
  await until("the close", () => client.closedAt() !== null);
  const closing = client.messages.findIndex((m) => m.type === "closing");
  assert.ok(closing >= 0, "the tab was not told that the server is closing");
  assert.ok(closing < client.closedAt()!, "the notice came after the close");
});

test("the closing finalizer registered before serveEffect runs after the HTTP shutdown, which waits for the tab", async () => {
  const { client, interruption } = await serving(true);
  // Its interruption must not complete: a bound of 2 s on its non-completion, which load can only make truer.
  const done = run(Fiber.await(interruption).pipe(Effect.timeout("2 seconds"), Effect.exit));
  assert.ok(Exit.isFailure(await done), "the server finished although the finalizer order was wrong");
  client.close();
});

// Finding 13 of docs/gui-review.md: a tab that falls behind by the bound is told, disconnected and recovers by replay.
/**
 * Finding 13: a tab of a fake run that falls behind its queue's bound of 3 in a burst of events; `body` is given the slow
 * tab once its socket closed, the port, the listeners and the replayed events.
 */
const fallBehind = async (body: (slow: Watched, port: number, listeners: readonly unknown[], events: readonly Stamped[]) => Promise<void>): Promise<void> => {
  const listeners: ((b: Broadcast) => Effect.Effect<void>)[] = [];
  const time = "2026-09-27T14:00:00.000Z";
  const events: Stamped[] = [{ time, event: { _tag: "Started", project: "/p", location: "/p", task: "t", mode: "implementation", item: { id: "1", title: "t" } } }, ...Array.from({ length: 20 }, (_, i): Stamped => ({ time, event: { _tag: "Said", text: `line ${i}` } }))];
  const fake: RunManager = {
    location: "/p",
    incarnation: "test",
    subscribe: (listener) => Effect.acquireRelease(Effect.sync(() => void listeners.push(listener)), () => Effect.sync(() => void listeners.splice(listeners.indexOf(listener), 1))).pipe(Effect.asVoid),
    replay: Effect.succeed({ runs: [{ id: 1, events }], ui: [] }),
    current: Effect.succeed({ refinement: [], implementation: 1 }),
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
  };
  await run(
    Effect.scoped(
      Effect.gen(function* () {
        const web = yield* makeWebServer(fake, dist(), 3);
        yield* HttpServer.serveEffect(web.handler);
        yield* Effect.addFinalizer(() => web.closeAll);
        const address = (yield* HttpServer.HttpServer).address;
        const port = address._tag === "UnixPathAddress" ? 0 : address.port;
        yield* Effect.promise(async () => {
          const slow = await watch(port);
          await until("the subscription", () => listeners.length === 1);
          // A burst of events, faster than the tab's forwarding: its queue holds 3. The session may end during it.
          const listener = listeners[0];
          await run(Effect.forEach(Array.from({ length: 20 }, (_, i) => i + 21), (seq) => listener({ _tag: "event", run: 1, seq, time, event: { _tag: "Said", text: `later ${seq}` } }), { discard: true }));
          await until("the close", () => slow.closedAt() !== null);
          await body(slow, port, listeners, events);
        });
      }),
    ).pipe(Effect.provide(NodeHttpServer.layerTest)),
  );
};

test("a tab that falls behind by its queue's bound is told, its socket is closed, and a reconnect gets the whole replay", () =>
  fallBehind(async (slow, port, listeners, events) => {
    // Issue #13: told by a frame of its own, never by a refusal of no mode distinguished by its wording.
    assert.ok(slow.messages.some((m) => isDeepStrictEqual(m, FELL_BEHIND_FRAME)), `messages: ${JSON.stringify(slow.messages.map((m) => m.type))}`);
    assert.deepEqual(slow.messages.filter((m) => m.type === "refused" && m.mode === null), []);
    await until("the listener's removal", () => listeners.length === 0);
    const again = await connect(port);
    await until("the replay", () => again.messages.some((m) => m.type === "replay"));
    const replay = again.messages.find((m) => m.type === "replay");
    assert.equal(replay?.type === "replay" ? replay.runs[0].events.length : 0, events.length);
    again.close();
  }));

// Issue #13, the seam of requirement 5: the frame the real server writes to a tab that fell behind, decoded as the page
// decodes it and folded by the page's reducer, is a connection notice, which the next connection's hello withdraws.
test("the fallen-behind frame the server sends is a connection notice in the page", () =>
  fallBehind(async (slow) => {
    const view = slow.raw.reduce((state, text) => {
      const decoded = decodeServer(text);
      assert.ok(Result.isSuccess(decoded), `a frame the page could not read: ${text.slice(0, 200)}`);
      return reduce(state, decoded.success);
    }, initialState);
    assert.deepEqual(connectionNotices(view.notices).map((n) => n.kind), [{ _tag: "Connection", condition: { _tag: "FellBehind" } }]);
    assert.deepEqual(pageMessages(view.notices), []);
    assert.equal(view.connection, "reconnecting");
    const hello = slow.messages.find((m) => m.type === "hello");
    assert.ok(hello !== undefined);
    assert.deepEqual(connectionNotices(reduce(view, hello).notices), []);
  }));

// Issue #87 (decision G-R1-1): the seam of the shared state. Two tabs of one run, and a third that connects later, fold
// the server's frames with the page's own reducer and agree on which entries are open; an entry of one decision is a
// different entry from one of another decision with the same id. The state is the server's, held beside the run, so the
// run here waits in its first call and reaches no decision: the state's key, not the run's events, is what is tested.
test("tabs of one run agree on the open entries, live and from the replay, keyed by decision and entry", async () => {
  const repo = tempRepo();
  await serve(await managerOf(repo, [{ steps: [{ hang: true }] }]), dist(), async (port) => {
    const a = await connect(port);
    const b = await connect(port);
    await until("the replays", () => a.messages.length >= 2 && b.messages.length >= 2);
    a.send(startFrame());
    await until("the run's start in both tabs", () => (perRun(a).get(1)?.length ?? 0) > 1 && (perRun(b).get(1)?.length ?? 0) > 1);
    const incarnation = (a.messages[0] as Extract<ServerMessage, { type: "hello" }>).incarnation;
    const view = (c: Client) => c.messages.reduce(reduce, initialState).modes.implementation.runs.at(-1) ?? null;
    const e1 = (decision: number) => ({ _tag: "DecisionEntry" as const, decision, entry: "e1" });
    a.send({ type: "ui", incarnation, run: 1, flag: { scope: e1(1), open: true } });
    await until("the state in both tabs", () => view(a)?.ui.version === 1 && view(b)?.ui.version === 1);
    for (const c of [a, b]) {
      assert.equal(isOpen(view(c)!.ui, e1(1)), true);
      assert.equal(isOpen(view(c)!.ui, e1(2)), false, "decision 2's entry e1 is another entry");
    }
    // A change interleaved with the run's events: every tab ends with the same view.
    b.send({ type: "ui", incarnation, run: 1, flag: { scope: e1(2), open: true } });
    b.send({ type: "ui", incarnation, run: 1, flag: { scope: e1(1), open: false } });
    await until("the second state in both tabs", () => view(a)?.ui.version === 3 && view(b)?.ui.version === 3);
    const c = await connect(port);
    await until("the third tab's replay", () => c.messages.length >= 2);
    assert.deepEqual(view(c)!.ui, view(a)!.ui);
    assert.deepEqual(view(b)!.ui, view(a)!.ui);
    assert.deepEqual([isOpen(view(c)!.ui, e1(1)), isOpen(view(c)!.ui, e1(2))], [false, true]);
    contiguous(a);
    a.send({ type: "stop", incarnation, run: 1 });
    await until("the end of run 1", () => hasEnded(a, 1));
    for (const x of [a, b, c]) x.close();
  });
});

// Issue #63: a rail phase the user closed reaches every tab, live and from the replay, as closed, beside an open entry
// of a decision of the same run; a phase nobody touched stays untouched.
test("tabs of one run agree that a rail phase is closed, live and from the replay, beside an open decision entry", async () => {
  const repo = tempRepo();
  await serve(await managerOf(repo, [{ steps: [{ hang: true }] }]), dist(), async (port) => {
    const a = await connect(port);
    const b = await connect(port);
    await until("the replays", () => a.messages.length >= 2 && b.messages.length >= 2);
    a.send(startFrame());
    await until("the run's start in both tabs", () => (perRun(a).get(1)?.length ?? 0) > 1 && (perRun(b).get(1)?.length ?? 0) > 1);
    const incarnation = (a.messages[0] as Extract<ServerMessage, { type: "hello" }>).incarnation;
    const view = (c: Client) => c.messages.reduce(reduce, initialState).modes.implementation.runs.at(-1) ?? null;
    const phase = { _tag: "RailPhase" as const, phase: "planning-1" };
    const entry = { _tag: "DecisionEntry" as const, decision: 1, entry: "e1" };
    a.send({ type: "ui", incarnation, run: 1, flag: { scope: phase, open: false } });
    b.send({ type: "ui", incarnation, run: 1, flag: { scope: entry, open: true } });
    await until("both states in both tabs", () => view(a)?.ui.version === 2 && view(b)?.ui.version === 2);
    const c = await connect(port);
    await until("the third tab's replay", () => c.messages.length >= 2);
    for (const x of [a, b, c]) {
      assert.equal(choiceOf(view(x)!.ui, phase), "closed");
      assert.equal(choiceOf(view(x)!.ui, entry), "open");
      assert.equal(choiceOf(view(x)!.ui, { _tag: "RailPhase", phase: "execution-1" }), "untouched");
    }
    a.send({ type: "stop", incarnation, run: 1 });
    await until("the end of run 1", () => hasEnded(a, 1));
    for (const x of [a, b, c]) x.close();
  });
});

// Issue #39 (S10): the Full test suite row's open state is the run's shared state. Under the developer's decision P1-R2-2
// of 9 Nov 2026 (issue #261, S14) an untouched row whose suite ended with a counted command opens itself. Tab A closes and
// then opens the row; tab B folds the frames it receives with the page's reducer, and the rail it computes over a suite
// entry with counted commands shows the row open, then closed, then open.
test("tabs of one run agree that the Full test suite row is closed, then open", async () => {
  const repo = tempRepo();
  await serve(await managerOf(repo, [{ steps: [{ hang: true }] }]), dist(), async (port) => {
    const a = await connect(port);
    const b = await connect(port);
    await until("the replays", () => a.messages.length >= 2 && b.messages.length >= 2);
    a.send(startFrame());
    await until("the run's start in both tabs", () => (perRun(a).get(1)?.length ?? 0) > 1 && (perRun(b).get(1)?.length ?? 0) > 1);
    const incarnation = (a.messages[0] as Extract<ServerMessage, { type: "hello" }>).incarnation;
    const view = (c: Client) => c.messages.reduce(reduce, initialState).modes.implementation.runs.at(-1) ?? null;
    const suite: TimelineEntry = {
      phase: { kind: "suite", n: 1 }, label: "Full test suite", groups: [], steps: [], state: "done", plan: null,
      began: null, ended: null, currentStep: null, lastStarted: null, acted: [], record: null,
      result: "passed",
      counts: [{ _tag: "Counted", name: "npm run test:unit", outcome: "passed", scope: "whole", counts: { passed: 10, failed: 0, skipped: 1 } }],
      parts: null,
    };
    const rowOpen = (c: Client): boolean => {
      const node = railView({ ...view(c)!, timeline: [suite] }, false, false).phases[0].node;
      return node._tag === "Disclosure" && node.open;
    };
    assert.equal(rowOpen(b), true, "the untouched row opens itself (P1-R2-2)");
    const scope = { _tag: "RailPhase" as const, phase: "suite-1" };
    a.send({ type: "ui", incarnation, run: 1, flag: { scope, open: false } });
    await until("the closed state in tab B", () => view(b)?.ui.version === 1);
    assert.equal(rowOpen(b), false);
    a.send({ type: "ui", incarnation, run: 1, flag: { scope, open: true } });
    await until("the opened state in tab B", () => view(b)?.ui.version === 2);
    assert.equal(rowOpen(b), true);
    a.send({ type: "stop", incarnation, run: 1 });
    await until("the end of run 1", () => hasEnded(a, 1));
    for (const x of [a, b]) x.close();
  });
});

// Issue #87, work review 1 (W1-R1-2): the seam of the shared state over a run that reaches two real decisions whose
// analyses both contain the entry e1, with a change of the shared state sent while the run's events of an answer are
// being published. Every tab, a late one included, folds the server's frames into the same whole view.
test("two real decisions sharing entry e1: interleaved with run events, every tab reduces to the same whole view", async () => {
  const repo = tempRepo();
  const el = (text: string) => ({ text, counterarguments: [] });
  const entry = (id: string, title: string) => ({ id, title, comparative_condition: el(`c ${title}`), starting_cause: el("s"), intermediate_steps: el("i"), threshold: el("t"), effect_on_persons: el("e"), reason_the_effect_matters: el("r"), extent: { per_person: el("p"), persons_affected: el("a"), likelihood: el("l"), timing: el("w") } });
  const analysis = (decision: string, x: string, y: string, title: string) => ({
    decision,
    columns: [
      { kind: "argued", option: x, advantages: [entry("e1", title)], disadvantages: [] },
      { kind: "argued", option: y, advantages: [], disadvantages: [entry("e2", `${title} costs.`)] },
    ],
    recommendation: { option: "", reason: "" },
  });
  const options = (x: string, y: string) => [{ label: x, description: `${x} it is` }, { label: y, description: `${y} it is` }];
  const script: TestOptions = askedInPlanReview({
    steps: [
      { output: { questions_for_user: [questionOf({ context: "c", question: "Which database?", terms: [], options: options("SQLite", "PostgreSQL") }), questionOf({ context: "c", question: "Which cache?", terms: [], options: options("Redis", "Memcached") })] }, plan: "v1" },
      { output: analysis("Which database?", "SQLite", "PostgreSQL", "The first decision's advantage.") },
      { output: analysis("Which cache?", "Redis", "Memcached", "The second decision's advantage.") },
      { output: noQuestions },
    ],
    reviews: [{ issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });;
  const analyzed = (c: Client, decision: number) =>
    (perRun(c).get(1) ?? []).some((e) => e.event._tag === "Notified" && e.event.event._tag === "DecisionAnalyzed" && e.event.event.decision === decision);
  const askedAfter = (c: Client, decision: number) => {
    const events = perRun(c).get(1) ?? [];
    const at = events.findIndex((e) => e.event._tag === "Notified" && e.event.event._tag === "DecisionAnalyzed" && e.event.event.decision === decision);
    const asked = pending(c, 1);
    return at >= 0 && asked !== null && events.findIndex((e) => e.event === asked) > at ? asked : null;
  };
  await serve(await managerOf(repo, [script]), dist(), async (port) => {
    const a = await connect(port);
    const b = await connect(port);
    await until("the replays", () => a.messages.length >= 2 && b.messages.length >= 2);
    const incarnation = (a.messages[0] as Extract<ServerMessage, { type: "hello" }>).incarnation;
    const answer = (c: Client, text: string) => c.send({ type: "answer", incarnation, run: 1, prompt: pending(c, 1)!.prompt, text });
    const e1 = (decision: number) => ({ _tag: "DecisionEntry" as const, decision, entry: "e1" });
    const ui = (c: Client, decision: number, open: boolean) => c.send({ type: "ui", incarnation, run: 1, flag: { scope: e1(decision), open } });
    a.send(startFrame());
    await until("the first question", () => pending(a, 1) !== null);
    answer(a, "/decide");
    await until("decision 1's analysis and its question asked again", () => askedAfter(a, 1) !== null && askedAfter(b, 1) !== null);
    ui(a, 1, true);
    await until("the state in both tabs", () => [a, b].every((c) => c.messages.some((m) => m.type === "ui" && m.state.version === 1)));
    // B's answer publishes run events; A's changes are sent at once, so they interleave with them.
    const first = pending(b, 1)!.prompt;
    answer(b, "1");
    ui(a, 1, false);
    ui(a, 1, true);
    await until("the second question", () => (pending(a, 1)?.prompt ?? first) > first && !analyzed(a, 2));
    answer(a, "/decide");
    await until("decision 2's analysis and its question in both tabs", () => askedAfter(a, 2) !== null && askedAfter(b, 2) !== null);
    await until("the last state in both tabs", () => [a, b].every((c) => c.messages.some((m) => m.type === "ui" && m.state.version === 3)));
    const c = await connect(port);
    await until("the third tab's replay", () => c.messages.some((m) => m.type === "replay"));
    const view = (x: Client) => x.messages.reduce(reduce, initialState).modes.implementation.runs.at(-1) ?? null;
    const [va, vb, vc] = [view(a), view(b), view(c)];
    assert.deepEqual(vb, va, "tab B's view differs from tab A's");
    assert.deepEqual(vc, va, "the late tab's view differs from tab A's");
    for (const v of [va, vb, vc]) {
      assert.equal(v?.analysis?.event.decision, 2);
      assert.deepEqual([isOpen(v!.ui, e1(1)), isOpen(v!.ui, e1(2))], [true, false]);
    }
    contiguous(a);
    a.send({ type: "stop", incarnation, run: 1 });
    await until("the end of run 1", () => hasEnded(a, 1));
    for (const x of [a, b, c]) x.close();
  });
});

// Issue #29, the seam: the location the server puts in hello and on Started is the one the page's reducer folds.
test("the identification the server sends in hello and on Started, decoded and folded by the page, is the manager's", async () => {
  const repo = tempRepo();
  const mounts: MountTable = [{ root: "/host/proj", point: path.dirname(repo) }];
  const manager = await managerOf(repo, [converging], mounts);
  await serve(manager, dist(), async (port) => {
    const c = await connect(port);
    await until("hello and replay", () => c.messages.length >= 2);
    c.send(startFrame());
    await until("the run's end", () => hasEnded(c, 1));
    const decoded = c.messages.map((m) => Schema.decodeUnknownSync(ServerMessageSchema)(m));
    const state = decoded.reduce(reduce, initialState);
    assert.equal(state.location, manager.location);
    assert.equal(state.location, identify(mounts, repo));
    assert.equal(state.modes.implementation.runs.at(-1)?.location, identify(mounts, repo));
    assert.equal(state.modes.implementation.runs.at(-1)?.project, repo);
    c.close();
  });
});

// Issue #158: a Codex CLI that exits before its prompt is written failed the write with EPIPE, an uncaught exception
// that ended the server and both runs. Now the turn fails as a transport fault and is retried, and the server serves on.
test("a Codex CLI that exits before reading its prompt: the turn is retried, the run ends 0, and the server still serves", async () => {
  const repo = tempRepo();
  const bin = tempDir("pr-codex-");
  const marker = path.join(bin, "first-done");
  const cli = path.join(bin, "codex");
  const review = JSON.stringify({ type: "item.completed", item: { id: "m", type: "agent_message", text: JSON.stringify({ issues: [] }) } });
  fs.writeFileSync(
    cli,
    `#!/bin/sh
if [ ! -e ${marker} ]; then : > ${marker}; exit 3; fi
cat > /dev/null
echo '{"type":"thread.started","thread_id":"th-1"}'
echo '${review}'
echo '{"type":"turn.completed","usage":{"input_tokens":1,"cached_input_tokens":0,"output_tokens":1}}'
`,
    { mode: 0o755 },
  );
  // The prompt padded beyond a pipe's buffer, so the first write is still pending when the CLI exits.
  const padding = " ".repeat(2 * 1024 * 1024);
  const fake = new FakeSdk();
  const sdk: AgentSdk = {
    inheritedEnv: fake.inheritedEnv,
    localTimeZone: fake.localTimeZone,
    readOutputTail: (p) => fake.readOutputTail(p),
    query: (p) => fake.query(p),
    stepReporter: (h) => fake.stepReporter(h),
    startThread: (options) => {
      const thread = codexThread(Result.succeed({ path: cli, pathDirs: [] }), options ?? {}, process.env);
      return {
        get id() {
          return thread.id;
        },
        runStreamed: (input, turnOptions) => thread.runStreamed(input + padding, turnOptions),
      };
    },
  };
  const tracker = fakeTrackerOf(MANAGER_ITEMS);
  const manager = await Effect.runPromise(
    makeRunManager(
      (ui) => {
        const { wiring } = testWiring(repo, { tracker, mode: "refinement", steps: [{ output: { questions: [] } }], config: { transportRetryDelaySeconds: 0.01 } });
        return { ...wiring, ui: Effect.succeed(ui), sdk, agents: Layer.merge(wiring.agents, codexReviewerLayer) };
      },
      repo,
      [],
      "test",
      trackerAccessOf(tracker),
      OFF_SETTINGS,
    ).pipe(Effect.provide(platformLayer)),
  );
  await serve(manager, dist(), async (port) => {
    const a = await connect(port);
    a.send({ type: "start", mode: "refinement", item: "11", terms: "checked" });
    await until("the run's end", () => [...perRun(a).values()].some((events) => events.some((e) => e.event._tag === "Ended")));
    const events = [...perRun(a).values()][0].map((e) => e.event);
    const retry = events.find((e) => e._tag === "Notified" && e.event._tag === "TransportRetrying");
    assert.ok(retry !== undefined && retry._tag === "Notified" && retry.event._tag === "TransportRetrying" && retry.event.agent === "codex", "the Codex turn was retried");
    assert.match(retry.event.fault, /EPIPE/);
    assert.deepEqual(events.find((e) => e._tag === "Ended"), { _tag: "Ended", code: 0, ending: { _tag: "Completed", work: { _tag: "Refined" } } });
    a.close();
    assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 200);
    const b = await connect(port);
    await until("hello", () => b.messages.some((m) => m.type === "hello"));
    b.close();
  });
});

// Issue #147 (S11): the seam of the chain's settings. The frame the page builds, sent over the real server, changes the
// manager's state, and every connected tab receives the same chain frame, folded by the page's own reducer.
test("the chain frame the page builds changes the manager's chain, and every tab receives the same state", async () => {
  const repo = tempRepo();
  const manager = await managerOf(repo, []);
  await serve(manager, dist(), async (port) => {
    const a = await connect(port);
    const b = await connect(port);
    await until("the replays", () => a.messages.length >= 2 && b.messages.length >= 2);
    const hello = a.messages[0] as Extract<ServerMessage, { type: "hello" }>;
    assert.deepEqual(hello.chain, await Effect.runPromise(manager.chain));
    const cutoff = "2026-10-21T07:00:00.000Z";
    a.send(chainFrame({ enabled: true, runs: 3, cutoff }));
    const chainOf = (c: Client) => c.messages.reduce(reduce, initialState).chain;
    await until("the chain in both tabs", () => chainOf(a)?.settings.enabled === true && chainOf(b)?.settings.enabled === true);
    const state = await Effect.runPromise(manager.chain);
    assert.deepEqual(state.settings, { enabled: true, limits: { runs: 3, cutoff: Date.parse(cutoff) } });
    assert.deepEqual(chainOf(a), state);
    assert.deepEqual(chainOf(b), state);
    a.close();
    b.close();
  });
});

// Issue #191: two refinements started from one tab both run; a second tab's hello lists both.
test("two refinement start frames of two unrefined items both start, with distinct run ids, and a later hello lists both", async () => {
  const repo = tempRepo();
  await serve(await managerOf(repo, [{ steps: [{ hang: true }] }, { steps: [{ hang: true }] }]), dist(), async (port) => {
    const a = await connect(port);
    await until("the replay", () => a.messages.some((m) => m.type === "replay"));
    a.send({ type: "start", mode: "refinement", item: "11", terms: "checked" });
    a.send({ type: "start", mode: "refinement", item: "12", terms: "checked" });
    const startedRuns = () => a.messages.flatMap((m) => (m.type === "event" && m.event._tag === "Started" ? [m.run] : []));
    await until("two Started events", () => startedRuns().length === 2);
    assert.equal(new Set(startedRuns()).size, 2);
    assert.deepEqual(refusals(a), []);
    const b = await connect(port);
    await until("the hello", () => b.messages.some((m) => m.type === "hello"));
    const hello = b.messages.find((m) => m.type === "hello");
    assert.deepEqual(hello?.type === "hello" ? [...hello.current.refinement].sort() : [], [...startedRuns()].sort());
    for (const r of startedRuns()) a.send({ type: "stop", incarnation: "test", run: r });
    await until("both ends", () => startedRuns().every((r) => hasEnded(a, r)));
    a.close();
    b.close();
  });
});

// Issue #185: the seam of the hold frame: the frame the page builds reaches the manager with the same run and prompt.
test("the page's hold frame reaches the manager's hold with its incarnation, run and prompt", async () => {
  const holds: [string, number, number][] = [];
  const real = await managerOf(tempRepo(), []);
  const fake: RunManager = { ...real, hold: (of, id, prompt) => Effect.sync(() => void holds.push([of, id, prompt])).pipe(Effect.as(null)) };
  await serve(fake, dist(), async (port) => {
    const a = await connect(port);
    await until("the replay", () => a.messages.some((m) => m.type === "replay"));
    a.send(holdFrame("test", 3, 7));
    await until("the hold", () => holds.length === 1);
    assert.deepEqual(holds, [["test", 3, 7]]);
    a.close();
  });
});

// Issue #49: the live output reaches a tab outside its bounded event queue and outside the replay.
// Issue #221: a tab that falls behind loses no output its 1,000-line scrollback could show.
test("the per-tab output backlog holds at least the panel's scrollback", () => {
  assert.ok(OUTPUT_BACKLOG_BOUND >= SCROLLBACK_LINES, `${OUTPUT_BACKLOG_BOUND} < ${SCROLLBACK_LINES}`);
});

test("output frames reach the tab outside its event queue: a burst never closes it, its ends arrive, each with its run", async () => {
  const listeners: ((b: Broadcast) => Effect.Effect<void>)[] = [];
  const time = "2026-10-30T07:00:00.000Z";
  const started = (id: number): Stamped => ({ time, event: { _tag: "Started", project: "/p", location: "/p", task: "t", mode: id === 1 ? "refinement" : "implementation", item: { id: `${id}`, title: "t" } } });
  const fake: RunManager = {
    location: "/p",
    incarnation: "test",
    subscribe: (listener) => Effect.acquireRelease(Effect.sync(() => void listeners.push(listener)), () => Effect.sync(() => void listeners.splice(listeners.indexOf(listener), 1))).pipe(Effect.asVoid),
    replay: Effect.succeed({ runs: [{ id: 1, events: [started(1)] }, { id: 2, events: [started(2)] }], ui: [] }),
    current: Effect.succeed({ refinement: [1], implementation: 2 }),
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
  };
  const key = "suite:1" as ProcessKey;
  const other = "claude:t1" as ProcessKey;
  await run(
    Effect.scoped(
      Effect.gen(function* () {
        const web = yield* makeWebServer(fake, dist(), 3);
        yield* HttpServer.serveEffect(web.handler);
        yield* Effect.addFinalizer(() => web.closeAll);
        const address = (yield* HttpServer.HttpServer).address;
        const port = address._tag === "UnixPathAddress" ? 0 : address.port;
        yield* Effect.promise(async () => {
          const tab = await watch(port);
          await until("the subscription", () => listeners.length === 1);
          const emit = (b: Broadcast) => run(listeners[0]!(b));
          await emit({ _tag: "output", run: 2, event: { _tag: "Started", key, name: "suite" } });
          await emit({ _tag: "output", run: 1, event: { _tag: "Started", key: other, name: "ls" } });
          await run(Effect.forEach(Array.from({ length: 5_000 }, (_, i) => i), (i) => listeners[0]!({ _tag: "output", run: 2, event: { _tag: "Printed", key, name: "suite", text: `line ${i}\n` } }), { discard: true }));
          await emit({ _tag: "output", run: 1, event: { _tag: "Finished", key: other, name: "ls", status: { _tag: "Succeeded" } } });
          await emit({ _tag: "output", run: 2, event: { _tag: "Finished", key, name: "suite", status: { _tag: "Exited", code: 0 } } });
          const outputs = () => tab.messages.flatMap((m) => (m.type === "output" ? [m] : []));
          await until("both ends", () => outputs().filter((m) => m.event._tag === "Finished").length === 2);
          assert.equal(tab.closedAt(), null);
          assert.deepEqual(refusals(tab), []);
          const of = (run: number) => outputs().filter((m) => m.run === run).map((m) => m.event);
          assert.deepEqual(of(1).map((e) => e._tag), ["Started", "Finished"]);
          const suite = of(2);
          assert.equal(suite[0]?._tag, "Started");
          assert.equal(suite.at(-1)?._tag, "Finished");
          assert.deepEqual(suite.at(-2), { _tag: "Printed", key, name: "suite", text: "line 4999\n" });
          // A reconnection's replay holds none of it.
          const again = await connect(port);
          await until("the replay", () => again.messages.some((m) => m.type === "replay"));
          assert.ok(!again.messages.some((m) => m.type === "output"));
          assert.ok(!JSON.stringify(again.messages).includes("line 4999"));
          again.close();
        });
      }),
    ).pipe(Effect.provide(NodeHttpServer.layerTest)),
  );
});

// Issue #131 (S17): the preparation's switch over the real server: a tab's frame changes the manager's switch, every tab
// receives the preparation frame, the hello carries the view, and each Refinement item's mark crosses the seam.
test("a tab's preparation frame turns the manager's switch on, and every tab receives the same view", async () => {
  const repo = tempRepo();
  const manager = await managerOf(repo, []);
  await serve(manager, dist(), async (port) => {
    const a = await connect(port);
    const b = await connect(port);
    await until("the replays", () => a.messages.length >= 2 && b.messages.length >= 2);
    const hello = a.messages[0] as Extract<ServerMessage, { type: "hello" }>;
    assert.deepEqual(hello.preparation, await Effect.runPromise(manager.preparation));
    a.send(preparationFrame(true));
    const viewOf = (c: Client) => c.messages.filter((m): m is Extract<ServerMessage, { type: "preparation" }> => m.type === "preparation").at(-1)?.view;
    await until("the view in both tabs", () => viewOf(a)?.settings.enabled === true && viewOf(b)?.settings.enabled === true);
    assert.equal((await Effect.runPromise(manager.preparation)).settings.enabled, true);
    a.close();
    b.close();
  });
});

test("the Refinement items frame carries each item's mark as the comments give it (the seam with preparationOf and markOf)", async () => {
  const repo = tempRepo();
  const target = MANAGER_ITEMS.find((i) => i.state === "unrefined")!;
  const key = runCommentKey("2026-10-01T00-00-00-000Z-preparation-x");
  const texts = Result.getOrThrow(preparedComments(key, [], { _tag: "SetAside", key, digest: digestOf(target), generation: 0, date: "d", cause: { _tag: "Paused", phase: "questions", question: "Raise the limit?" } }));
  const comments = texts.map((c, i) => ({ id: seededId(`s-${i}`), body: c.text, created: "t" }));
  const tracker = fakeTrackerOf(MANAGER_ITEMS.map((i) => (i.id === target.id ? { ...i, comments } : i)));
  await serve(await managerOf(repo, [], [], tracker), dist(), async (port) => {
    const a = await connect(port);
    await until("the replay", () => a.messages.some((m) => m.type === "replay"));
    a.send(itemsFrame("refinement"));
    await until("the items", () => a.messages.some((m) => m.type === "items"));
    const items = a.messages.find((m): m is Extract<ServerMessage, { type: "items" }> => m.type === "items")!;
    assert.ok(items.result._tag === "Listed");
    if (items.result._tag !== "Listed") return;
    const listed = items.result.items.find((i) => i.id === target.id)!;
    assert.deepEqual(listed.preparation, markOf(preparationOf(comments, target, 0)));
    assert.equal(listed.preparation?._tag, "SetAside");
    assert.ok(items.result.items.filter((i) => i.id !== target.id).every((i) => i.preparation === null));
    a.close();
  });
});

// Issue #215: the seam of the endWait frame: the page's frame, built from the hello's incarnation, the run and the wait its
// event announced, reaches the waiting run, which makes its call again; every tab sees the early end; a second press is refused.
test("the page's endWait frame ends the run's usage-limit wait; the same frame again is refused as already ended", async () => {
  const limited = { limit: { reset: { kind: "instant" as const, atMs: Date.UTC(2100, 0, 1) }, limitType: "five_hour" } };
  let attempted = false;
  const manager = await managerOf(tempRepo(), [{ steps: [limited, { hang: true, onCall: () => void (attempted = true) }] }]);
  await serve(manager, dist(), async (port) => {
    const a = await connect(port);
    await until("the hello", () => a.messages.some((m) => m.type === "hello"));
    const hello = a.messages.find((m) => m.type === "hello");
    assert.ok(hello !== undefined && hello.type === "hello");
    a.send({ type: "start", mode: "implementation", item: "2" });
    const notified = () => a.messages.flatMap((m) => (m.type === "event" && m.event._tag === "Notified" ? [{ run: m.run, event: m.event.event }] : []));
    await until("the wait", () => notified().some((n) => n.event._tag === "UsageLimitWaiting"));
    const waiting = notified().find((n) => n.event._tag === "UsageLimitWaiting")!;
    assert.ok(waiting.event._tag === "UsageLimitWaiting");
    const wait = waiting.event.wait;
    const frame = endWaitFrame(hello.incarnation, waiting.run, wait);
    a.send(frame);
    await until("the early end", () => notified().some((n) => n.event._tag === "WaitEndedEarly" && n.event.wait === wait));
    await until("the next attempt", () => attempted);
    a.send(frame);
    await until("the refusal", () => a.messages.some((m) => m.type === "refused"));
    assert.deepEqual(a.messages.find((m) => m.type === "refused"), { type: "refused", reason: WAIT_ALREADY_ENDED_TEXT, mode: "implementation" });
    a.send({ type: "stop", incarnation: hello.incarnation, run: waiting.run });
    await until("the run's end", () => a.messages.some((m) => m.type === "event" && m.event._tag === "Ended"));
    a.close();
  });
});

// Issue #196 (S6): the seam of the queue's edit. The frame the page builds, sent over the real server, reaches the
// manager, and the chain frame every tab receives carries the entry and the edit's id among the applied ones.
test("the queue frame the page builds edits the manager's queue, and every tab's chain frame carries the entry and the edit's id", async () => {
  const repo = tempRepo();
  const manager = await managerOf(repo, []);
  await serve(manager, dist(), async (port) => {
    const a = await connect(port);
    const b = await connect(port);
    await until("the replays", () => a.messages.length >= 2 && b.messages.length >= 2);
    const edit: QueueEdit = { id: Result.getOrThrow(editIdOf("page-a:1")), change: { _tag: "Add", item: "3" as ItemId, title: "three" } };
    a.send(queueFrame(edit));
    const queueOf = (c: Client) => c.messages.flatMap((m) => (m.type === "chain" ? [m.state.queue] : [])).at(-1);
    await until("the queue in both tabs", () => queueOf(a)?.applied.includes(edit.id) === true && queueOf(b)?.applied.includes(edit.id) === true);
    for (const c of [a, b]) assert.deepEqual(queueOf(c)?.entries, edit.change._tag === "Add" ? [{ item: edit.change.item, title: edit.change.title }] : []);
    assert.deepEqual((await Effect.runPromise(manager.chain)).queue, queueOf(a));
    a.close();
    b.close();
  });
});
