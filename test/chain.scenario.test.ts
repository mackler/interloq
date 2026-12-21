// Issue #147 (S10): the chain over the run manager, the scripted wiring and the fake tracker, in temporary repositories.
import { PREPARATION_KEPT_OFF } from "../src/preparationSwitch.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { describe as suite, test } from "node:test";
import { Clock, Deferred, Effect, Fiber, Layer, Result, Scope } from "effect";
import { platformLayer } from "../src/platform.ts";
import { makeStore } from "../src/store.ts";
import { runRootOf } from "../src/artifacts.ts";
import type { ItemId } from "../src/tracker.ts";
import { type Broadcast, type ChainPersistence, type EventBroadcast, makeRunManager, type Refusal, type RunManager } from "../src/runManager.ts";
import { type ChainSettings, type ChainState, cutoffOf, DEFAULT_SETTINGS, OFF_SETTINGS, type ParkNote, runLimitOf } from "../src/chain.ts";
import { editIdOf, EMPTY_QUEUE, type QueueChange } from "../src/chainQueue.ts";
import { loadChain, removeChain, saveChain } from "../src/chainFile.ts";
import { parkHalted } from "../src/parking.ts";
import type { StoreShape, UiShape } from "../src/services.ts";
import { chainEntryText, chainParkingText, itemNotReturnedLine, itemReturnedLine } from "../src/prompts.ts";
import { loadConfig } from "../src/config.ts";
import { describe } from "../src/errors.ts";
import { commentText, parseComment, runCommentKey } from "../src/itemComments.ts";
import { GitError as GitErrorOf, TrackerUnreachable } from "../src/errors.ts";
import { Tracker, type TrackerShape } from "../src/services.ts";
import type { RunEvent } from "../src/protocol.ts";
import type { FakeTracker } from "./fakeTracker.ts";
import { askedInPlanReview, fakeTrackerOf, finished, MANAGER_ITEMS, questionOf, startOf, steppingClock, type TestOptions, tempDir, tempRepo, testWiring } from "./helpers.ts";
import { seededId } from "./fakeTracker.ts";
import { waitUntil } from "./eventWait.ts";

const run = Effect.runPromise;
const noQuestions = { questions_for_user: [] };
const converging: TestOptions = { steps: [{ output: noQuestions, plan: "v1" }], reviews: [{ issues: [] }, { issues: [] }], execs: [finished] };
/** A run that halts at its first planning call, after its item was labeled implementing and its baseline written. */
const halting = (work: (repo: string) => void = () => {}): ((repo: string) => TestOptions) => (repo) => ({ steps: [{ sessionTooLong: "Prompt is too long", onCall: () => work(repo) }] });
/** A run that halts before its records exist: a malformed checkCommands refuses it before the item is labeled. */
const haltingEarly: TestOptions = { config: { checkCommands: "not a list" } as never };
const git = (repo: string, ...args: string[]) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
const committedWork = (repo: string) => {
  fs.writeFileSync(path.join(repo, "committed.txt"), "the run's commit\n");
  git(repo, "add", "committed.txt");
  git(repo, "commit", "-qm", "the run's own commit");
  fs.writeFileSync(path.join(repo, "left.txt"), "left uncommitted\n");
};

type Harness = { manager: RunManager; events: EventBroadcast[]; chains: ChainState[]; repo: string; tracker: FakeTracker };
type Script = TestOptions | ((repo: string) => TestOptions);
type Options = { uiOf?: (ui: UiShape) => UiShape; park?: (store: StoreShape, item: ItemId) => Effect.Effect<ParkNote>; settings?: ChainSettings; tracker?: FakeTracker; trackerOf?: (fake: FakeTracker) => TrackerShape; persistence?: ChainPersistence; repo?: string; defaults?: ChainSettings };

const identified = (): string => {
  const repo = tempRepo();
  git(repo, "config", "user.email", "t@t");
  git(repo, "config", "user.name", "t");
  return repo;
};
const harness = async (scripts: Script[], options: Options = {}): Promise<Harness> => {
  const repo = options.repo ?? identified();
  const tracker = options.tracker ?? fakeTrackerOf(MANAGER_ITEMS);
  const queue = [...scripts];
  const shared = path.join(tempDir("pr-shared-"), "config.json");
  fs.writeFileSync(shared, "{}");
  const shape = options.trackerOf?.(tracker) ?? tracker.tracker;
  const access = { sharedConfig: shared, tracker: () => Result.succeed(Layer.succeed(Tracker, shape)) };
  const wiringOf = () => {
    const next = queue.shift() ?? {};
    return testWiring(repo, { tracker, ...(typeof next === "function" ? next(repo) : next) }).wiring;
  };
  const manager = await run(makeRunManager((ui) => ({ ...wiringOf(), ui: Effect.succeed(options.uiOf?.(ui) ?? ui) }), repo, [], "test", access, options.defaults ?? DEFAULT_SETTINGS, undefined, options.persistence, options.park).pipe(Effect.provide(platformLayer)));
  const events: EventBroadcast[] = [];
  const chains: ChainState[] = [];
  const scope = await run(Scope.make());
  await run(manager.subscribe((b: Broadcast) => Effect.sync(() => void (b._tag === "event" ? events.push(b) : b._tag === "chain" ? chains.push(b.state) : undefined))).pipe(Scope.provide(scope)));
  if (options.settings !== undefined) await run(manager.setChain(options.settings));
  return { manager, events, chains, repo, tracker };
};
/** Waits for the condition, bounded by EVENT_WAIT_MS on a counting clock (issue #258). */
const until = (what: string, condition: () => boolean | Promise<boolean>): Promise<void> => waitUntil(condition, what);
const chainOf = (h: Harness) => run(h.manager.chain);
const startedRuns = (h: Harness) => h.events.filter((b) => b.event._tag === "Started").map((b) => ({ run: b.run, item: (b.event as Extract<RunEvent, { _tag: "Started" }>).item.id }));
const endCode = (h: Harness, id: number) => h.events.flatMap((b) => (b.run === id && b.event._tag === "Ended" ? [b.event.code] : []))[0];
const idle = (h: Harness) => until("the chain to end", async () => (await chainOf(h)).chain._tag === "Idle" && (await run(h.manager.current)).implementation === null);
const endedReason = async (h: Harness) => {
  const c = (await chainOf(h)).chain;
  return c._tag === "Idle" ? c.ended?._tag : `not idle: ${c._tag}`;
};
/**
 * Starts an implementation run of the item, on `clock` where one is given (issue #258): the manager forks the run inside
 * `start`, so the run, and any run the chain starts from its end, inherits that invocation's Clock.
 */
const begin = async (h: Harness, item: string, clock?: Clock.Clock): Promise<number> => {
  const starting = h.manager.start(startOf("implementation", item));
  const id = await run(clock === undefined ? starting : starting.pipe(Effect.provideService(Clock.Clock, clock)));
  assert.equal(typeof id, "number", `refused: ${(id as Refusal).refused}`);
  return id as number;
};
const refinedOrder = async (tracker: FakeTracker) => (await run(tracker.tracker.list("refined"))).map((i) => i.id as string);
const settings = (runs: number | null, cutoff: string | null = null): ChainSettings => ({
  enabled: true,
  limits: { runs: runs === null ? null : Result.getOrThrow(runLimitOf(runs)), cutoff: cutoff === null ? null : Result.getOrThrow(cutoffOf(cutoff)) },
});

test("a finished run starts the next refined item, the first of the order the tracker's list returned", async () => {
  const h = await harness([converging, converging], { settings: settings(2) });
  const order = await refinedOrder(h.tracker);
  await begin(h, order[0]!);
  await idle(h);
  // The seam: the item the chain started is the first the listing returned after the first item left it.
  assert.deepEqual(startedRuns(h).map((r) => r.item), [order[0], order.filter((i) => i !== order[0])[0]]);
  assert.equal(await endedReason(h), "RunLimitReached");
});

test("a run that halted after implementing has its work committed on its branch, off the working branch, and the next item starts", async () => {
  const h = await harness([halting(committedWork), converging], { settings: settings(2) });
  const start = git(h.repo, "rev-parse", "HEAD");
  const [first] = await refinedOrder(h.tracker);
  const id = await begin(h, first!);
  await idle(h);
  assert.equal(endCode(h, id), 1);
  const branches = git(h.repo, "branch", "--list", `interloq/halted/${first}/*`, "--format=%(refname:short)").split("\n").filter((b) => b !== "");
  assert.equal(branches.length, 1);
  assert.match(git(h.repo, "show", "--name-only", "--format=", branches[0]!), /left\.txt/);
  assert.match(git(h.repo, "log", "--format=%s", branches[0]!), /the run's own commit/);
  assert.ok(git(h.repo, "merge-base", "--is-ancestor", start, "HEAD") === "");
  assert.ok(!fs.existsSync(path.join(h.repo, "committed.txt")) && !fs.existsSync(path.join(h.repo, "left.txt")));
  assert.equal(startedRuns(h).length, 2);
  const history = (await chainOf(h)).chain.history;
  assert.equal(history[0]?.outcome._tag === "Halted" && history[0].outcome.park._tag, "Parked");
});

test("a halted last item is parked before the chain ends with no item left", async () => {
  const only = MANAGER_ITEMS.filter((i) => i.id === "1");
  const h = await harness([halting(committedWork)], { tracker: fakeTrackerOf(only) });
  await begin(h, "1");
  await idle(h);
  assert.equal(await endedReason(h), "NoItems");
  assert.notEqual(git(h.repo, "branch", "--list", "interloq/halted/1/*"), "");
});

test("a run halted before its item was labeled is started again; halting twice ends the chain", async () => {
  const h = await harness([haltingEarly, haltingEarly, converging]);
  const [first] = await refinedOrder(h.tracker);
  await begin(h, first!);
  await idle(h);
  assert.deepEqual(startedRuns(h).map((r) => r.item), [first, first]);
  assert.equal(await endedReason(h), "HaltedTwice");
});

test("a run stopped with Stop task starts nothing", async () => {
  const h = await harness([{ steps: [{ output: noQuestions, plan: "v1", hang: true }] }, converging]);
  const id = await begin(h, "1");
  await until("the planning call", () => h.events.some((b) => b.run === id && b.event._tag === "Notified"));
  await run(h.manager.stop("test", id));
  await idle(h);
  assert.equal(endCode(h, id), 130);
  assert.equal(startedRuns(h).length, 1);
  assert.equal(await endedReason(h), "StoppedByDeveloper");
});

test("a question answered inside a run starts nothing until the run ends", async () => {
  const asking: TestOptions = askedInPlanReview({
    steps: [{ output: { questions_for_user: [questionOf({ context: "c", question: "Which database?", terms: [], options: [] })] }, plan: "v1" }, { output: noQuestions }],
    reviews: [{ issues: [] }, { issues: [] }],
    execs: [finished],
  });
  const h = await harness([asking, converging], { settings: settings(2) });
  const id = await begin(h, "1");
  await until("the question", () => h.events.some((b) => b.run === id && b.event._tag === "Asked"));
  await sleep(200);
  assert.equal(startedRuns(h).length, 1);
  const asked = h.events.find((b) => b.run === id && b.event._tag === "Asked")!.event as Extract<RunEvent, { _tag: "Asked" }>;
  await run(h.manager.answer("test", id, asked.prompt, "Postgres"));
  await idle(h);
  assert.equal(startedRuns(h).length, 2);
});

test("a run limit of 3 counts the developer's own run; a limit of 1 starts nothing", async () => {
  const three = await harness([converging, converging, converging, converging], { settings: settings(3) });
  await begin(three, "1");
  await idle(three);
  assert.equal(startedRuns(three).length, 3);
  assert.equal(await endedReason(three), "RunLimitReached");
  const one = await harness([converging, converging], { settings: settings(1) });
  await begin(one, "1");
  await idle(one);
  assert.equal(startedRuns(one).length, 1);
});

test("a passed cutoff ends the chain and says so, after a restart past it too", async () => {
  const h = await harness([converging, converging], { settings: settings(null, "2000-01-01T00:00:00.000Z") });
  await begin(h, "1");
  await idle(h);
  assert.equal(startedRuns(h).length, 1);
  assert.equal(await endedReason(h), "CutoffPassed");
  // A manager made from a saved Ready chain whose cutoff has passed starts nothing.
  const repo = identified();
  const ready: ChainState = { settings: settings(null, "2000-01-01T00:00:00.000Z"), generation: 1, queue: EMPTY_QUEUE, chain: { _tag: "Ready", generation: 1, count: 1, halts: [], history: [] } };
  await run(saveChain(repo, { chain: ready, preparation: PREPARATION_KEPT_OFF }).pipe(Effect.provide(platformLayer)));
  const restarted = await harness([converging], { repo });
  await idle(restarted);
  assert.equal(startedRuns(restarted).length, 0);
  assert.equal(await endedReason(restarted), "CutoffPassed");
});

test("turning the mode off while the listing is held starts nothing, and says no run was in progress", async () => {
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  let listings = 0;
  const h = await harness([converging, converging], {
    trackerOf: (fake) => ({ ...fake.tracker, list: (state) => Effect.suspend(() => (++listings >= 1 ? Effect.promise(() => held) : Effect.void)).pipe(Effect.andThen(fake.tracker.list(state))) }),
  });
  await begin(h, "1");
  await until("the chain's listing", async () => (await chainOf(h)).chain._tag === "Ready" && listings > 0);
  await run(h.manager.setChain(OFF_SETTINGS));
  release();
  await idle(h);
  await sleep(200);
  assert.equal(startedRuns(h).length, 1);
  const c = (await chainOf(h)).chain;
  assert.deepEqual(c._tag === "Idle" && c.ended, { _tag: "TurnedOff", running: null });
});

test("turning the mode off during a run leaves it running and starts nothing after it", async () => {
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  const h = await harness([{ ...converging, steps: [{ output: noQuestions, plan: "v1", gate: () => held }] }, converging]);
  const id = await begin(h, "1");
  await until("the planning call", () => h.events.some((b) => b.run === id && b.event._tag === "Notified"));
  const after = await run(h.manager.setChain(OFF_SETTINGS));
  assert.deepEqual(after.chain._tag === "Idle" && after.chain.ended, { _tag: "TurnedOff", running: "1" });
  assert.equal((await run(h.manager.current)).implementation, id);
  release();
  await idle(h);
  assert.equal(endCode(h, id), 0);
  assert.equal(startedRuns(h).length, 1);
});

test("a run started with the mode off starts nothing; a refinement runs beside the chain", async () => {
  const off = await harness([converging, converging], { defaults: OFF_SETTINGS });
  await begin(off, "1");
  await idle(off);
  assert.equal(startedRuns(off).length, 1);
  const refining: TestOptions = { mode: "refinement", steps: [{ output: { questions: [] } }] };
  const h = await harness([converging, refining, converging], { settings: settings(2) });
  await begin(h, "1");
  const refinement = await run(h.manager.start(startOf("refinement", "11")));
  assert.equal(typeof refinement, "number");
  await idle(h);
  assert.deepEqual(startedRuns(h).map((r) => r.item), ["1", "11", "2"]);
});

test("a restart: from Running or Starting nothing starts and the chain says the server ended; from Ready the item starts at once", async () => {
  for (const chain of [
    { _tag: "Running", run: 3, item: "4", title: "t", generation: 1, count: 1, halts: [], history: [] },
    { _tag: "Starting", item: "4", title: "t", from: "backlog", generation: 1, count: 1, halts: [], history: [] },
  ] as const) {
    const repo = identified();
    await run(saveChain(repo, { chain: { settings: DEFAULT_SETTINGS, generation: 1, queue: EMPTY_QUEUE, chain: chain as never }, preparation: PREPARATION_KEPT_OFF }).pipe(Effect.provide(platformLayer)));
    const h = await harness([converging], { repo });
    await idle(h);
    assert.equal(startedRuns(h).length, 0);
    assert.deepEqual((await chainOf(h)).chain._tag === "Idle" && (await chainOf(h)).chain, { _tag: "Idle", ended: { _tag: "ServerEnded", item: "4" }, history: [] });
    await until("the restored chain on disk", async () => {
      const onDisk = await run(loadChain(repo, OFF_SETTINGS).pipe(Effect.provide(platformLayer)));
      return onDisk.chain.chain._tag === "Idle" && onDisk.chain.chain.ended?._tag === "ServerEnded";
    });
  }
  const repo = identified();
  await run(saveChain(repo, { chain: { settings: settings(2), generation: 1, queue: EMPTY_QUEUE, chain: { _tag: "Ready", generation: 1, count: 1, halts: [], history: [] } }, preparation: PREPARATION_KEPT_OFF }).pipe(Effect.provide(platformLayer)));
  const h = await harness([converging], { repo });
  await idle(h);
  assert.equal(startedRuns(h).length, 1);
});

test("haltAll during a chained run leaves the file at Running, and the next manager starts nothing", async () => {
  const h = await harness([converging, { steps: [{ output: noQuestions, plan: "v1", hang: true }] }]);
  await begin(h, "1");
  await until("the chained run", () => startedRuns(h).length === 2);
  await run(h.manager.haltAll("write EPIPE"));
  const onDisk = await run(loadChain(h.repo, OFF_SETTINGS).pipe(Effect.provide(platformLayer)));
  assert.equal(onDisk.chain.chain._tag, "Running");
  const next = await harness([converging], { repo: h.repo });
  await idle(next);
  assert.equal(startedRuns(next).length, 0);
  assert.equal(await endedReason(next), "ServerEnded");
});

test("a manual start while a halted run's work is being parked is refused until it is on its branch", async () => {
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  let saves = 0;
  const live = (repo: string): ChainPersistence => ({
    save: (kept) => Effect.suspend(() => (kept.chain.chain._tag === "Parking" && ++saves === 1 ? Effect.promise(() => held) : Effect.void)).pipe(Effect.andThen(saveChain(repo, kept).pipe(Effect.provide(platformLayer), Effect.mapError(String)))),
    remove: Effect.void,
  });
  const repo = identified();
  const h = await harness([halting(committedWork), converging, converging], { repo, persistence: live(repo), settings: settings(2) });
  await begin(h, "1");
  await until("the parking", async () => (await chainOf(h)).chain._tag === "Parking");
  const refused = await run(h.manager.start(startOf("implementation", "3")));
  assert.deepEqual(refused, { refused: chainParkingText("1"), mode: "implementation" });
  release();
  await idle(h);
  assert.deepEqual(startedRuns(h).map((r) => r.item), ["1", "2"]);
});

test("persistence is ordered: a held save holds a start's Running, and the file ends at the newest state", async () => {
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  let saves = 0;
  const repo = identified();
  const persistence: ChainPersistence = {
    save: (kept) => Effect.suspend(() => (++saves === 1 ? Effect.promise(() => held) : Effect.void)).pipe(Effect.andThen(saveChain(repo, kept).pipe(Effect.provide(platformLayer), Effect.mapError(String)))),
    remove: Effect.void,
  };
  const h = await harness([{ ...converging, steps: [{ output: noQuestions, plan: "v1", hang: true }] }], { repo, persistence });
  // The first save, a change of the limits, is held.
  const configuring = Effect.runPromise(h.manager.setChain(settings(5)));
  await until("the held save", () => saves === 1);
  const starting = Effect.runPromise(h.manager.start(startOf("implementation", "1")));
  await sleep(300);
  assert.equal(startedRuns(h).length, 0, "the run's gate was released before its Running was saved");
  release();
  await Promise.all([configuring, starting]);
  await until("the run's start", () => startedRuns(h).length === 1);
  const onDisk = await run(loadChain(repo, OFF_SETTINGS).pipe(Effect.provide(platformLayer)));
  assert.equal(onDisk.chain.chain._tag, "Running");
  await run(h.manager.haltAll("end"));
  const next = await harness([converging], { repo });
  await idle(next);
  assert.equal(startedRuns(next).length, 0);
});

test("a failed save of Starting starts nothing and removes the file", async () => {
  const repo = identified();
  let removed = false;
  const persistence: ChainPersistence = {
    save: (kept) => (kept.chain.chain._tag === "Starting" ? Effect.fail("disk full") : saveChain(repo, kept).pipe(Effect.provide(platformLayer), Effect.mapError(String))),
    remove: Effect.sync(() => void (removed = true)),
  };
  const h = await harness([converging, converging], { repo, persistence });
  await begin(h, "1");
  await idle(h);
  assert.equal(startedRuns(h).length, 1);
  assert.equal(await endedReason(h), "SaveFailed");
  assert.ok(removed);
});

test("a failed save of a start's Running: with the file removed the run goes and the chain ends; with neither, the start is refused", async () => {
  const failing = (removal: Effect.Effect<void, string>): ChainPersistence => ({ save: (kept) => (kept.chain.chain._tag === "Running" ? Effect.fail("disk full") : Effect.void), remove: removal });
  const goes = await harness([converging], { persistence: failing(Effect.void) });
  const id = await begin(goes, "1");
  await idle(goes);
  assert.equal(endCode(goes, id), 0);
  assert.equal(await endedReason(goes), "SaveFailed");
  const refusedH = await harness([converging], { persistence: failing(Effect.fail("read-only")) });
  const result = await run(refusedH.manager.start(startOf("implementation", "1")));
  assert.equal(typeof result, "object");
  assert.equal((await run(refusedH.manager.current)).implementation, null);
  assert.equal(startedRuns(refusedH).length, 0);
});


test("a restart from Parking finishes the parking and continues with the next item", async () => {
  const repo = identified();
  const root = runRootOf("implementation", "1", "2026-10-20T10:00:00.000Z");
  const store = await run(makeStore(repo, root, []).pipe(Effect.provide(platformLayer)));
  await run(store.init("task"));
  await run(store.writeBaseline());
  committedWork(repo);
  const parking: ChainState = { settings: settings(2), generation: 1, queue: EMPTY_QUEUE, chain: { _tag: "Parking", item: "1" as ItemId, root, then: null, generation: 1, count: 1, halts: [{ item: "1" as ItemId, times: 1 }], history: [] } };
  await run(saveChain(repo, { chain: parking, preparation: PREPARATION_KEPT_OFF }).pipe(Effect.provide(platformLayer)));
  const tracker = fakeTrackerOf(MANAGER_ITEMS.map((i) => (i.id === "1" ? { ...i, state: "implementing" as const } : i)));
  const h = await harness([converging], { repo, tracker });
  await idle(h);
  assert.notEqual(git(repo, "branch", "--list", "interloq/halted/1/*"), "");
  assert.deepEqual(startedRuns(h).map((r) => r.item), ["2"]);
});

test("a cutoff that passes while the next item's read is held refuses that start with CutoffPassed", async () => {
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  let reads = 0;
  // A cutoff far ahead (issue #258: no read of the computer's clock); only that it is still to come matters.
  const cutoff = new Date(Date.UTC(2100, 0, 1)).toISOString();
  const h = await harness([converging, converging], {
    settings: settings(null, cutoff),
    trackerOf: (fake) => ({ ...fake.tracker, read: (id) => Effect.suspend(() => (++reads === 2 ? Effect.promise(() => held) : Effect.void)).pipe(Effect.andThen(fake.tracker.read(id))) }),
  });
  await begin(h, "1");
  await until("the chained start's read", () => reads === 2);
  // The limit moves into the past while the read waits; the reservation's guard reads the Clock and refuses.
  await run(h.manager.setChain(settings(null, "2000-01-01T00:00:00.000Z")));
  release();
  await idle(h);
  assert.equal(startedRuns(h).length, 1);
  assert.equal(await endedReason(h), "CutoffPassed");
});

// ---- work review 1 of issue #147, W1-R1-5: the continuation revalidated after its persist (S18) ----

/** A file left uncommitted by a halting run, and nothing committed. */
const leftOnly = (repo: string) => fs.writeFileSync(path.join(repo, "left.txt"), "left uncommitted\n");
/** A persistence over chain.json whose save fails while `failing()` is true; its removal removes the file. */
const flagged = (repo: string, failing: () => boolean): ChainPersistence => ({
  save: (kept) => Effect.suspend(() => (failing() ? Effect.fail("disk full") : saveChain(repo, kept).pipe(Effect.provide(platformLayer), Effect.mapError(String)))),
  remove: removeChain(repo).pipe(Effect.provide(platformLayer), Effect.mapError(String)),
});
const haltedBranches = (repo: string) => git(repo, "branch", "--list", "interloq/halted/*", "--format=%(refname:short)").split("\n").filter((b) => b !== "");

test("haltAll while the save of Parking is held: nothing is parked, and chain.json keeps Parking for the restart", async () => {
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  let holding = false;
  const repo = identified();
  const persistence: ChainPersistence = {
    save: (kept) =>
      Effect.suspend(() => (kept.chain.chain._tag === "Parking" && !holding ? ((holding = true), Effect.promise(() => held)) : Effect.void)).pipe(
        Effect.andThen(saveChain(repo, kept).pipe(Effect.provide(platformLayer), Effect.mapError(String))),
      ),
    remove: Effect.void,
  };
  const h = await harness([halting(leftOnly), converging], { repo, persistence });
  const start = git(repo, "rev-parse", "HEAD");
  await begin(h, "1");
  await until("the held save of Parking", () => holding);
  await run(h.manager.haltAll("write EPIPE"));
  release();
  await until("chain.json to hold the released save of Parking", async () => (await run(loadChain(repo, OFF_SETTINGS).pipe(Effect.provide(platformLayer)))).chain.chain._tag === "Parking");
  await sleep(500);
  assert.deepEqual(haltedBranches(repo), []);
  assert.equal(git(repo, "rev-parse", "HEAD"), start);
  assert.match(git(repo, "status", "--porcelain"), /left\.txt/);
  const onDisk = await run(loadChain(repo, OFF_SETTINGS).pipe(Effect.provide(platformLayer)));
  assert.equal(onDisk.chain.chain._tag, "Parking");
});

test("a failed save during a running parking keeps starts refused until the work is on its branch, then ends SaveFailed", async () => {
  let entered = () => {};
  const inside = new Promise<void>((r) => (entered = r));
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  let failing = false;
  const repo = identified();
  const park = (store: StoreShape, item: ItemId) => Effect.sync(entered).pipe(Effect.andThen(Effect.promise(() => held)), Effect.andThen(parkHalted(store, item)));
  const h = await harness([halting(leftOnly), converging], { repo, persistence: flagged(repo, () => failing), park });
  const start = git(repo, "rev-parse", "HEAD");
  await begin(h, "1");
  await inside;
  failing = true;
  await run(h.manager.setChain(settings(5)));
  assert.equal((await chainOf(h)).chain._tag, "Parking");
  assert.deepEqual(await run(h.manager.start(startOf("implementation", "3"))), { refused: chainParkingText("1"), mode: "implementation" });
  failing = false;
  release();
  await until("the chain to end", async () => (await chainOf(h)).chain._tag === "Idle");
  assert.equal(await endedReason(h), "SaveFailed");
  const branches = haltedBranches(repo);
  assert.equal(branches.length, 1);
  assert.match(branches[0]!, /^interloq\/halted\/1\//);
  assert.match(git(repo, "show", "--name-only", "--format=", branches[0]!), /left\.txt/);
  assert.equal(git(repo, "rev-parse", "HEAD"), start);
  assert.equal(typeof (await run(h.manager.start(startOf("implementation", "3")))), "number");
});

test("a failed save before the parking abandons it: nothing parked, the chain ends SaveFailed, and starts are accepted", async () => {
  let failing = false;
  const repo = identified();
  const h = await harness([halting((r) => (leftOnly(r), (failing = true))), converging], { repo, persistence: flagged(repo, () => failing) });
  const start = git(repo, "rev-parse", "HEAD");
  await begin(h, "1");
  await until("the chain to end", async () => (await chainOf(h)).chain._tag === "Idle" && (await run(h.manager.current)).implementation === null);
  assert.equal(await endedReason(h), "SaveFailed");
  assert.deepEqual(haltedBranches(repo), []);
  assert.equal(git(repo, "rev-parse", "HEAD"), start);
  failing = false;
  assert.equal(typeof (await run(h.manager.start(startOf("implementation", "3")))), "number");
});

// ---- work review 1 of issue #147, W1-R1-6: the concurrency scenarios S10 named (S19) ----

const hanging: TestOptions = { ...converging, steps: [{ output: noQuestions, plan: "v1", hang: true }] };
/** A tracker whose first listing waits for `held`; `listed()` says whether it was asked. */
const heldListing = (held: Promise<void>) => {
  let lists = 0;
  return {
    asked: () => lists > 0,
    trackerOf: (fake: FakeTracker): TrackerShape => ({ ...fake.tracker, list: (state) => Effect.suspend(() => (++lists === 1 ? Effect.promise(() => held) : Effect.void)).pipe(Effect.andThen(fake.tracker.list(state))) }),
  };
};

test("a chained start out of Ready waits for a held save of the limits before its run's gate, and the file ends at Running", async () => {
  let releaseList = () => {};
  const listing = heldListing(new Promise<void>((r) => (releaseList = r)));
  let releaseSave = () => {};
  const saveHeld = new Promise<void>((r) => (releaseSave = r));
  let holding = false;
  const repo = identified();
  const persistence: ChainPersistence = {
    save: (kept) =>
      Effect.suspend(() => (kept.chain.settings.limits.runs === 5 && !holding ? ((holding = true), Effect.promise(() => saveHeld)) : Effect.void)).pipe(
        Effect.andThen(saveChain(repo, kept).pipe(Effect.provide(platformLayer), Effect.mapError(String))),
      ),
    remove: Effect.void,
  };
  const h = await harness([converging, hanging], { repo, persistence, trackerOf: listing.trackerOf });
  const order = await refinedOrder(h.tracker);
  await begin(h, order[0]!);
  await until("the chain's listing", async () => listing.asked() && (await chainOf(h)).chain._tag === "Ready");
  const configuring = Effect.runPromise(h.manager.setChain(settings(5)));
  await until("the held save of the limits", () => holding);
  releaseList();
  await until("the chained start", async () => (await chainOf(h)).chain._tag !== "Ready");
  await sleep(300);
  assert.equal(startedRuns(h).length, 1, "the chained run's gate was released before its Running was saved");
  releaseSave();
  await configuring;
  await until("the chained run", () => startedRuns(h).length === 2);
  const second = order.filter((i) => i !== order[0])[0];
  assert.equal(startedRuns(h)[1]?.item, second);
  const onDisk = await run(loadChain(repo, OFF_SETTINGS).pipe(Effect.provide(platformLayer)));
  assert.equal(onDisk.chain.chain._tag === "Running" && onDisk.chain.chain.item, second);
  assert.equal(onDisk.chain.settings.limits.runs, 5);
  await run(h.manager.haltAll("end"));
  const next = await harness([converging], { repo });
  await idle(next);
  assert.equal(startedRuns(next).length, 0);
  assert.equal(await endedReason(next), "ServerEnded");
});

test("a continuation held at its listing after a manual start of another item starts nothing", async () => {
  let releaseList = () => {};
  const listing = heldListing(new Promise<void>((r) => (releaseList = r)));
  const h = await harness([converging, hanging, converging], { trackerOf: listing.trackerOf });
  const order = await refinedOrder(h.tracker);
  await begin(h, order[0]!);
  await until("the chain's listing", () => listing.asked());
  const manual = await begin(h, order[2]!);
  releaseList();
  await sleep(500);
  assert.deepEqual(startedRuns(h).map((r) => r.item), [order[0], order[2]]);
  const chain = (await chainOf(h)).chain;
  assert.equal(chain._tag, "Running");
  assert.deepEqual(chain._tag === "Running" && { run: chain.run, item: chain.item }, { run: manual, item: order[2] });
  await run(h.manager.haltAll("end"));
});

test("turning the mode off while the next item's read is held starts nothing and says no run was in progress", async () => {
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  let reads = 0;
  const h = await harness([converging, converging], {
    trackerOf: (fake) => ({ ...fake.tracker, read: (id) => Effect.suspend(() => (++reads === 2 ? Effect.promise(() => held) : Effect.void)).pipe(Effect.andThen(fake.tracker.read(id))) }),
  });
  await begin(h, "1");
  await until("the chained start's read", () => reads === 2);
  await run(h.manager.setChain(OFF_SETTINGS));
  release();
  await sleep(500);
  assert.equal((await run(h.manager.current)).implementation, null);
  assert.equal(startedRuns(h).length, 1);
  const chain = (await chainOf(h)).chain;
  assert.deepEqual(chain._tag === "Idle" && chain.ended, { _tag: "TurnedOff", running: null });
});

/**
 * A persistence whose saves, once armed, signal `entered` and then wait for `gate` before writing (work review 1 of the
 * run of 28 Oct 2026, W1-R1-2): a test interrupts a fiber while its save is held.
 */
const gatedPersistence = (repo: string) =>
  Effect.gen(function* () {
    const entered = yield* Deferred.make<void>();
    const gate = yield* Deferred.make<void>();
    let armed = false;
    const persistence: ChainPersistence = {
      save: (kept) =>
        Effect.suspend(() => (armed ? Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(gate))) : Effect.void)).pipe(
          Effect.andThen(saveChain(repo, kept).pipe(Effect.provide(platformLayer), Effect.mapError(String))),
        ),
      remove: Effect.void,
    };
    return { entered, gate, persistence, arm: () => void (armed = true) };
  });
/**
 * Interrupts `fiber`, which the test has seen inside an uninterruptible region, in the order the plan requires: the
 * interrupter started at once, shown still waiting while the save is held, then the gate released and the interrupter
 * awaited.
 */
const interruptHeld = <A, E>(fiber: Fiber.Fiber<A, E>, gate: Deferred.Deferred<void>) =>
  Effect.gen(function* () {
    const interrupter = yield* Effect.forkDetach(Fiber.interrupt(fiber), { startImmediately: true });
    assert.equal(yield* Effect.sync(() => interrupter.pollUnsafe()), undefined, "the interruption ended before the held save was released");
    yield* Deferred.succeed(gate, undefined);
    yield* Fiber.await(interrupter);
  });
const runsOnDisk = (repo: string) => run(loadChain(repo, OFF_SETTINGS).pipe(Effect.provide(platformLayer))).then((s) => s.chain.settings.limits.runs);
const runsRestored = async (repo: string) => {
  const next = await harness([converging], { repo });
  return (await chainOf(next)).settings.limits.runs;
};

test("setChain interrupted during its save: the settings it applied are in chain.json and a restart restores them", async () => {
  const repo = identified();
  const gated = await run(gatedPersistence(repo));
  const h = await harness([converging], { repo, persistence: gated.persistence });
  gated.arm();
  await run(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkDetach(h.manager.setChain(settings(4)), { startImmediately: true });
      yield* Deferred.await(gated.entered);
      yield* interruptHeld(fiber, gated.gate);
    }),
  );
  assert.equal(await runsOnDisk(repo), 4, "chain.json lacks the settings the interrupted change applied");
  assert.equal(await runsRestored(repo), 4);
});

test("setChain interrupted while waiting on the write permit: its settings are in chain.json and a restart restores them", async () => {
  const repo = identified();
  const gated = await run(gatedPersistence(repo));
  const h = await harness([converging], { repo, persistence: gated.persistence });
  gated.arm();
  await run(
    Effect.gen(function* () {
      const first = yield* Effect.forkDetach(h.manager.setChain(settings(4)), { startImmediately: true });
      yield* Deferred.await(gated.entered);
      const second = yield* Effect.forkDetach(h.manager.setChain(settings(6)), { startImmediately: true });
      yield* Effect.promise(() => until("the second change applied", async () => (await chainOf(h)).settings.limits.runs === 6));
      yield* interruptHeld(second, gated.gate);
      yield* Fiber.await(first);
    }),
  );
  assert.equal(await runsOnDisk(repo), 6, "chain.json lacks the settings the interrupted change applied");
  assert.equal(await runsRestored(repo), 6);
});

test("start interrupted during its Running save: the run is reserved, started and, once ended, holds no slot", async () => {
  const repo = identified();
  const gated = await run(gatedPersistence(repo));
  let releaseRun = () => {};
  const runHeld = new Promise<void>((r) => (releaseRun = r));
  const h = await harness([{ ...converging, steps: [{ output: noQuestions, plan: "v1", gate: () => runHeld }] }], { repo, persistence: gated.persistence, settings: settings(1) });
  const item = (await refinedOrder(h.tracker))[0]!;
  gated.arm();
  await run(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkDetach(h.manager.start(startOf("implementation", item)), { startImmediately: true });
      yield* Deferred.await(gated.entered);
      yield* interruptHeld(fiber, gated.gate);
    }),
  );
  const id = (await run(h.manager.current)).implementation;
  assert.equal(typeof id, "number", "no implementation run is reserved");
  assert.deepEqual(startedRuns(h), [{ run: id, item }]);
  const onDisk = await run(loadChain(repo, OFF_SETTINGS).pipe(Effect.provide(platformLayer)));
  assert.equal(onDisk.chain.chain._tag === "Running" && onDisk.chain.chain.item, item);
  releaseRun();
  await until("the run's end", () => endCode(h, id!) !== undefined);
  await until("no slot holding the run", async () => (await run(h.manager.current)).implementation !== id);
  assert.equal(endCode(h, id!), 0);
});

// Issue #192: a chained halt that made no commit returns its item to refined unless the chain claimed its parking.
const leftover = (repo: string) => fs.writeFileSync(path.join(repo, "left.txt"), "left uncommitted\n");
const stateOf = async (h: Harness, item: string) => (await run(h.tracker.items)).find((i) => i.id === item)?.state;
const parkBranches = (h: Harness, item: string) => git(h.repo, "branch", "--list", `interloq/halted/${item}/*`, "--format=%(refname:short)").split("\n").filter((b) => b !== "");
/** A Ui whose HALTED line is said only once `held` resolves, so a halted run ends only then. */
const holdingHalt = (held: Promise<void>) => (ui: UiShape): UiShape => ({ ...ui, say: (text) => (text.includes("HALTED:") ? Effect.promise(() => held).pipe(Effect.andThen(ui.say(text))) : ui.say(text)) });

test("a chained run halted with nothing to keep is returned refined, parked as Nothing, and listed again until it halts twice", async () => {
  const only = MANAGER_ITEMS.filter((i) => i.id === "1");
  const h = await harness([halting(), halting()], { tracker: fakeTrackerOf(only) });
  await begin(h, "1");
  await idle(h);
  assert.deepEqual(startedRuns(h).map((r) => r.item), ["1", "1"]);
  assert.equal(await endedReason(h), "HaltedTwice");
  assert.equal(await stateOf(h, "1"), "refined");
  const history = (await chainOf(h)).chain.history;
  assert.equal(history[0]?.outcome._tag === "Halted" && history[0].outcome.park._tag, "NothingParked");
});

test("a chained run halted with leftovers and no commit keeps implementing, its work parked on its branch", async () => {
  const only = MANAGER_ITEMS.filter((i) => i.id === "1");
  const h = await harness([halting(leftover)], { tracker: fakeTrackerOf(only) });
  await begin(h, "1");
  await idle(h);
  assert.equal(await stateOf(h, "1"), "implementing");
  assert.equal(parkBranches(h, "1").length, 1);
  assert.equal(await endedReason(h), "NoItems");
});

test("the mode turned off after the claim: the work is still parked, the item stays implementing, and the chain ends TurnedOff", async () => {
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  const h = await harness([halting(leftover), converging], { uiOf: holdingHalt(held) });
  await begin(h, "1");
  await until("the claim", async () => {
    const c = (await chainOf(h)).chain;
    return c._tag === "Running" && c.claim._tag === "Claimed";
  });
  await run(h.manager.setChain(OFF_SETTINGS));
  release();
  await idle(h);
  assert.equal(parkBranches(h, "1").length, 1);
  assert.equal(await stateOf(h, "1"), "implementing");
  assert.equal(await endedReason(h), "TurnedOff");
  assert.equal(startedRuns(h).length, 1);
});

test("the mode turned off before the halt: no claim, the item returned refined, its leftovers kept, nothing parked", async () => {
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  const h = await harness([(repo) => ({ steps: [{ sessionTooLong: "Prompt is too long", onCall: () => leftover(repo), gate: () => held }] }), converging]);
  const id = await begin(h, "1");
  await until("the planning call", () => h.events.some((b) => b.run === id && b.event._tag === "Notified"));
  await run(h.manager.setChain(OFF_SETTINGS));
  release();
  await idle(h);
  assert.equal(await stateOf(h, "1"), "refined");
  assert.ok(fs.existsSync(path.join(h.repo, "left.txt")));
  assert.deepEqual(parkBranches(h, "1"), []);
});

test("a run started with the mode off that halts with leftovers and no commit is returned refined, its leftovers kept", async () => {
  const h = await harness([halting(leftover)], { defaults: OFF_SETTINGS });
  await begin(h, "1");
  await idle(h);
  assert.equal(await stateOf(h, "1"), "refined");
  assert.ok(fs.existsSync(path.join(h.repo, "left.txt")));
  assert.deepEqual(parkBranches(h, "1"), []);
});

// Issue #192 (S11): a claimed parking that keeps nothing returns the item to refined before the chain leaves Parking.
const entryOf = async (h: Harness, item: string) => (await chainOf(h)).chain.history.filter((e) => e.item === item).at(-1);
const conversationOf = (h: Harness, item: string) => {
  const root = (async () => (await entryOf(h, item))?.root)();
  return root.then((r) => fs.readFileSync(path.join(h.repo, "plan-review", r ?? "", "conversation.md"), "utf8"));
};
const storeFailure = { _tag: "FileSystemError", operation: "write", path: "parked.json", message: "disk full" } as never;

test("a failed save before the parking: the item returned refined, its leftover kept, the entry Returned, the line after the halt's record", async () => {
  let failing = false;
  const repo = identified();
  const only = fakeTrackerOf(MANAGER_ITEMS.filter((i) => i.id === "1"));
  const h = await harness([halting((r) => (leftOnly(r), (failing = true)))], { repo, tracker: only, persistence: flagged(repo, () => failing) });
  await begin(h, "1");
  await idle(h);
  assert.equal(await stateOf(h, "1"), "refined");
  assert.ok(fs.existsSync(path.join(repo, "left.txt")));
  assert.deepEqual((await entryOf(h, "1"))?.returned, { _tag: "Returned" });
  const record = await conversationOf(h, "1");
  assert.ok(record.endsWith(`${itemReturnedLine("1")}\n\n`), record.slice(-300));
  assert.ok(record.lastIndexOf("**Halted") < record.lastIndexOf(itemReturnedLine("1")));
});

test("ParkFailed before any git write returns the item refined", async () => {
  const only = fakeTrackerOf(MANAGER_ITEMS.filter((i) => i.id === "1"));
  const h = await harness([halting(leftOnly)], { tracker: only, park: () => Effect.succeed({ _tag: "ParkFailed", message: "refused" }) });
  await begin(h, "1");
  await idle(h);
  assert.equal(await stateOf(h, "1"), "refined");
  assert.deepEqual((await entryOf(h, "1"))?.returned, { _tag: "Returned" });
});

test("ParkFailed after the leftovers were committed keeps the item implementing", async () => {
  const only = fakeTrackerOf(MANAGER_ITEMS.filter((i) => i.id === "1"));
  const park = (store: StoreShape) => store.commitLeftovers("parked leftovers").pipe(Effect.as<ParkNote>({ _tag: "ParkFailed", message: "no branch" }), Effect.orElseSucceed((): ParkNote => ({ _tag: "ParkFailed", message: "x" })));
  const h = await harness([halting(leftOnly)], { tracker: only, park });
  await begin(h, "1");
  await idle(h);
  assert.equal(await stateOf(h, "1"), "implementing");
  assert.equal((await entryOf(h, "1"))?.returned, null);
});

test("ParkFailed after the reset, the work on its branch, keeps the item implementing", async () => {
  const only = fakeTrackerOf(MANAGER_ITEMS.filter((i) => i.id === "1"));
  const park = (store: StoreShape, item: ItemId) => parkHalted({ ...store, saveParked: (r) => (r._tag === "Parked" ? Effect.fail(storeFailure) : store.saveParked(r)) }, item);
  const repo = identified();
  const start = git(repo, "rev-parse", "HEAD");
  const h = await harness([halting(leftOnly)], { repo, tracker: only, park });
  await begin(h, "1");
  await idle(h);
  assert.equal(parkBranches(h, "1").length, 1);
  assert.equal(git(repo, "rev-parse", "HEAD"), start);
  assert.equal(await stateOf(h, "1"), "implementing");
  assert.equal((await entryOf(h, "1"))?.returned, null);
});

test("a return whose relabeling is unreachable on every attempt says NotReturned and the chain ends as before", async () => {
  const only = fakeTrackerOf(MANAGER_ITEMS.filter((i) => i.id === "1"));
  for (let i = 0; i < 20; i++) await run(only.failNext("setState", new TrackerUnreachable({ tracker: "fake", message: "down", status: null }), "refined"));
  const quick = (repo: string): TestOptions => ({ ...halting(leftOnly)(repo), config: { maxTrackerRetries: 1, trackerRetryDelaySeconds: 0.01 } });
  const h = await harness([quick], { tracker: only, park: () => Effect.succeed({ _tag: "ParkFailed", message: "refused" }) });
  await begin(h, "1");
  await idle(h);
  assert.equal((await entryOf(h, "1"))?.returned?._tag, "NotReturned");
  assert.equal(await endedReason(h), "ParkFailed");
});

// Work review 1 of issue #192 (W1-R1-1): a failed save after the claim keeps the claim, so the parking still runs.
const claimedThenFailedSave = async (recovers: boolean) => {
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  let failing = false;
  const repo = identified();
  const only = fakeTrackerOf(MANAGER_ITEMS.filter((i) => i.id === "1"));
  const h = await harness([halting(leftOnly)], { repo, tracker: only, uiOf: holdingHalt(held), persistence: flagged(repo, () => failing) });
  await begin(h, "1");
  await until("the claim", async () => {
    const c = (await chainOf(h)).chain;
    return c._tag === "Running" && c.claim._tag === "Claimed";
  });
  failing = true;
  await run(h.manager.setChain(settings(5)));
  if (recovers) failing = false;
  release();
  await idle(h);
  return h;
};

test("W1-R1-1 a failed save after the claim, the persistence recovering: the work is parked, the item stays implementing, the chain ends SaveFailed", async () => {
  const h = await claimedThenFailedSave(true);
  assert.equal(parkBranches(h, "1").length, 1);
  const parkedNote = JSON.parse(fs.readFileSync(path.join(h.repo, "plan-review", (await entryOf(h, "1"))?.root ?? "", "parked.json"), "utf8"));
  assert.equal(parkedNote._tag, "Parked");
  assert.equal(await stateOf(h, "1"), "implementing");
  assert.equal((await entryOf(h, "1"))?.returned, null);
  assert.equal(await endedReason(h), "SaveFailed");
});

test("W1-R1-1 a failed save after the claim, the persistence still failing: the parking is abandoned and the item returned refined", async () => {
  const h = await claimedThenFailedSave(false);
  assert.deepEqual(parkBranches(h, "1"), []);
  assert.equal(await stateOf(h, "1"), "refined");
  assert.match(git(h.repo, "status", "--porcelain"), /left\.txt/);
  assert.deepEqual((await entryOf(h, "1"))?.returned, { _tag: "Returned" });
  assert.equal(await endedReason(h), "SaveFailed");
});

// Work review 1 of issue #192 (W1-R1-2): an unreadable configuration when the item would be returned is said, not silent.
test("W1-R1-2 a configuration unreadable at the return: NotReturned with its cause, the line written, the item kept implementing", async () => {
  const only = fakeTrackerOf(MANAGER_ITEMS.filter((i) => i.id === "1"));
  const repo = identified();
  const park = () =>
    Effect.sync((): ParkNote => {
      fs.mkdirSync(path.join(repo, "plan-review"), { recursive: true });
      fs.writeFileSync(path.join(repo, "plan-review", "config.json"), "{ not json");
      return { _tag: "NothingParked" };
    });
  const h = await harness([halting(leftOnly)], { repo, tracker: only, settings: settings(1), park });
  await begin(h, "1");
  await idle(h);
  const shared = path.join(tempDir("pr-shared-"), "config.json");
  fs.writeFileSync(shared, "{}");
  const failure = await run(loadConfig(h.repo, shared).pipe(Effect.flip, Effect.provide(platformLayer)));
  const cause = describe(failure);
  assert.deepEqual((await entryOf(h, "1"))?.returned, { _tag: "NotReturned", cause });
  const record = await conversationOf(h, "1");
  assert.ok(record.endsWith(`${itemNotReturnedLine("1", cause, null)}\n\n`), record.slice(-300));
  assert.equal(await stateOf(h, "1"), "implementing");
  assert.equal(await endedReason(h), "RunLimitReached");
});

// Work review 2 of issue #192 (W2-R1-1): once the run's body has ended, its ending runs uninterruptibly, so a Stop task
// after the parking was claimed leaves the halt a halt and the claimed work parked.
test("W2-R1-1 Stop task after the claim: the run ends 1 with its halt's record, its work is parked, the item stays implementing", async () => {
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  const only = fakeTrackerOf(MANAGER_ITEMS.filter((i) => i.id === "1"));
  const h = await harness([halting(leftover)], { uiOf: holdingHalt(held), settings: settings(1), tracker: only });
  const id = await begin(h, "1");
  await until("the claim", async () => {
    const c = (await chainOf(h)).chain;
    return c._tag === "Running" && c.claim._tag === "Claimed";
  });
  const stopping = run(h.manager.stop("test", id));
  await sleep(50);
  release();
  await stopping;
  await idle(h);
  assert.equal(endCode(h, id), 1);
  const record = await conversationOf(h, "1");
  assert.ok(record.includes("**Halted (exit code 1):**"), record.slice(-800));
  assert.equal(parkBranches(h, "1").length, 1);
  assert.equal(await stateOf(h, "1"), "implementing");
  assert.equal(await endedReason(h), "RunLimitReached");
});

// Issue #186: a send-back's parking ran inside the run, while the manager's implementation slot was held; the chain
// takes it as given and starts the next refined item.
suite("issue #186: a send-back in a chain", () => {
  const MISSING = "The requirements do not say how long a note is kept.";
  const verdict: TestOptions = { steps: [{ output: { reply: { kind: "notRefined", missing: MISSING } } }], reviews: [{ issues: [] }] };
  const record = (asked: boolean) => ({ id: seededId(), body: commentText({ _tag: "RefinementRecord", key: runCommentKey("refinement-run"), date: "2026-10-28", asked }), created: "2026-10-28T00:00:00Z" });
  /** The refined items, each refined by a run that asked the developer nothing: a verdict on one is the guard's stop. */
  const unasked = () => fakeTrackerOf(MANAGER_ITEMS.map((i) => (i.state === "refined" ? { ...i, comments: [record(false)] } : i)));
  const itemOf = async (h: Harness, id: string) => (await run(h.tracker.items)).find((i) => i.id === id);
  const sendBacks = async (h: Harness, id: string) => ((await itemOf(h, id))?.comments ?? []).filter((c) => parseComment(c.body)?._tag === "SentBack").length;

  test("a verdict that stands sends the first item back with one comment, and the chain starts the second", async () => {
    const h = await harness([verdict, converging], { settings: settings(2) });
    const order = await refinedOrder(h.tracker);
    await begin(h, order[0]!);
    await idle(h);
    assert.equal((await itemOf(h, order[0]!))?.state, "unrefined");
    assert.equal(await sendBacks(h, order[0]!), 1);
    assert.deepEqual(startedRuns(h).map((r) => r.item), [order[0], order[1]]);
    const history = (await chainOf(h)).chain.history;
    assert.equal(history[0]?.outcome._tag, "SentBack");
  });

  test("a guard stop keeps the item implementing with its work parked by the run, and the chain starts the second", async () => {
    const h = await harness([verdict, converging], { settings: settings(2), tracker: unasked() });
    const order = await refinedOrder(h.tracker);
    const id = await begin(h, order[0]!);
    await idle(h);
    assert.equal(endCode(h, id), 1);
    assert.equal((await itemOf(h, order[0]!))?.state, "implementing");
    assert.deepEqual(startedRuns(h).map((r) => r.item), [order[0], order[1]]);
    const history = (await chainOf(h)).chain.history;
    assert.deepEqual(history[0]?.outcome, { _tag: "Halted", park: { _tag: "NothingParked" } });
    assert.equal(history[0]?.returned, null, "the manager did not try to return the item");
  });

  // Work review 1 (W1-R1-5): a guard-stopped item stays implementing, so it is listed again only once relabeled refined,
  // for example by the developer by hand; here the chain's next listing relabels it first. Its second guard stop in the
  // same chain ends the chain HaltedTwice.
  test("a second guard stop of the same item, relabeled refined during the chain, ends the chain HaltedTwice", async () => {
    const tracker = unasked();
    const order = await refinedOrder(tracker);
    const first = order[0]! as ItemId;
    let relabeled = false;
    const h = await harness([verdict, verdict, converging], {
      settings: settings(null),
      tracker,
      trackerOf: (fake) => ({
        ...fake.tracker,
        list: (state) =>
          Effect.gen(function* () {
            const item = (yield* fake.tracker.read(first));
            if (state === "refined" && !relabeled && item.state === "implementing") {
              relabeled = true;
              yield* fake.tracker.setState(first, "refined");
            }
            return yield* fake.tracker.list(state);
          }),
      }),
    });
    await begin(h, first);
    await idle(h);
    assert.ok(relabeled, "the item was relabeled refined before the chain's listing");
    const runs = startedRuns(h);
    assert.deepEqual(runs.map((r) => r.item), [first, first]);
    for (const r of runs) assert.equal(endCode(h, r.run), 1);
    assert.equal(await endedReason(h), "HaltedTwice");
    assert.equal((await itemOf(h, first))?.state, "implementing");
  });

  test("a send-back whose parking fails ends the chain with ParkFailed and starts nothing", async () => {
    // A repository on an unborn branch: the baseline has no start commit to return the working branch to.
    const repo = tempDir("pr-unborn-");
    git(repo, "init", "-q");
    const h = await harness([verdict, converging], { settings: settings(2), repo });
    const order = await refinedOrder(h.tracker);
    await begin(h, order[0]!);
    await idle(h);
    assert.equal(await endedReason(h), "ParkFailed");
    assert.equal(startedRuns(h).length, 1);
    assert.equal((await itemOf(h, order[0]!))?.state, "implementing");
  });

  test("with the mode off a send-back still parks and relabels, and nothing starts", async () => {
    const h = await harness([verdict, converging], { settings: OFF_SETTINGS });
    const order = await refinedOrder(h.tracker);
    await begin(h, order[0]!);
    await until("the run to end", async () => (await run(h.manager.current)).implementation === null);
    await sleep(100);
    assert.equal((await itemOf(h, order[0]!))?.state, "unrefined");
    assert.equal(await sendBacks(h, order[0]!), 1);
    assert.equal(startedRuns(h).length, 1);
  });
});

// ---- Issue #185: a chained run whose question goes unanswered within the wait ----

/** A repository whose questions wait one second, read by the manager from the project's own configuration. */
const waitingRepo = (): string => {
  const repo = identified();
  fs.mkdirSync(path.join(repo, "plan-review"), { recursive: true });
  fs.writeFileSync(path.join(repo, "plan-review", "config.json"), JSON.stringify({ answerTimeoutSeconds: 1 }));
  return repo;
};
/** A run whose plan writer asks a question no one answers. */
const unanswered = (extra: Partial<TestOptions> = {}): TestOptions =>
  askedInPlanReview({ steps: [{ output: { questions_for_user: [questionOf({ context: "c", question: "Which retention?", terms: [], options: [] })] }, plan: "v1" }, { output: noQuestions }], reviews: [{ issues: [] }, { issues: [] }], execs: [finished], ...extra });
const stateIn = async (tracker: FakeTracker, item: string) => (await run(tracker.items)).find((i) => i.id === item)!.state;
/** Issue #258: the instant at which the abandonment scenarios' clock starts; its every sleep completes at once. */
const INSTANT_START = Date.UTC(2026, 0, 1);
const instantClock = () => steppingClock(INSTANT_START);
/** The run's countdown started on the instant clock and its one-second wait was slept there. */
const countedDownOn = (h: Harness, id: number, instant: ReturnType<typeof instantClock>): void => {
  const asked = h.events.flatMap((b) => (b.run === id && b.event._tag === "Asked" && b.event.countdown !== null ? [b.event.countdown] : []))[0];
  assert.ok(asked !== undefined, "the run's question counted nothing down");
  assert.equal(asked.fromMs, INSTANT_START, "the countdown did not start on the instant clock");
  assert.ok(instant.sleeps.includes(1000), `the countdown's wait was not slept on the instant clock: ${JSON.stringify(instant.sleeps)}`);
};

test("abandon: a chained run's question unanswered for the wait ends 2, its item's label refined, and the chain starts the next item", async () => {
  const h = await harness([unanswered(), converging], { repo: waitingRepo(), settings: settings(2) });
  const order = await refinedOrder(h.tracker);
  const instant = instantClock();
  const id = await begin(h, order[0]!, instant.clock);
  await idle(h);
  countedDownOn(h, id, instant);
  assert.equal(endCode(h, id), 2);
  assert.equal(await stateIn(h.tracker, order[0]!), "refined");
  assert.deepEqual(startedRuns(h).map((r) => r.item), [order[0], order[1]]);
  const entry = (await chainOf(h)).chain.history[0]!;
  assert.deepEqual(entry.outcome._tag === "Abandoned" && entry.outcome.label, { _tag: "SetRefined" });
});

test("abandon: with only the abandoned item left refined, the chain ends NoItems instead of starting it again", async () => {
  const only = fakeTrackerOf([MANAGER_ITEMS[0]!]);
  const h = await harness([unanswered()], { repo: waitingRepo(), tracker: only });
  const instant = instantClock();
  const id = await begin(h, MANAGER_ITEMS[0]!.id, instant.clock);
  await idle(h);
  countedDownOn(h, id, instant);
  assert.equal(endCode(h, id), 2);
  assert.equal(startedRuns(h).length, 1);
  assert.equal(await endedReason(h), "NoItems");
});

test("abandon: the label request failing after its repeats asks nothing, and the chain still starts the next item", async () => {
  const tracker = fakeTrackerOf(MANAGER_ITEMS);
  const order = await refinedOrder(tracker);
  for (let i = 0; i < 2; i++) await run(tracker.failNext("setState", new TrackerUnreachable({ tracker: "fake", message: "down", status: null }), "refined"));
  const h = await harness([unanswered({ config: { maxTrackerRetries: 1, trackerRetryDelaySeconds: 0.01 } }), converging], { repo: waitingRepo(), tracker, settings: settings(2) });
  const instant = instantClock();
  const id = await begin(h, order[0]!, instant.clock);
  await idle(h);
  countedDownOn(h, id, instant);
  assert.equal(endCode(h, id), 2);
  assert.equal(await stateIn(tracker, order[0]!), "implementing");
  assert.deepEqual(startedRuns(h).map((r) => r.item), [order[0], order[1]]);
  assert.ok(!h.events.some((b) => b.run === id && b.event._tag === "Asked" && b.event.kind === "transport"));
});

test("abandon: a parking that fails ends the chain ParkFailed, the item implementing and its entry KeptImplementing, before and after a restart", async () => {
  const failing = (s: StoreShape): StoreShape => ({ ...s, commitLeftovers: () => Effect.fail(new GitErrorOf({ args: ["commit"], message: "refused" })) });
  const repo = waitingRepo();
  const h = await harness([unanswered({ store: failing })], { repo, settings: settings(2) });
  const order = await refinedOrder(h.tracker);
  const instant = instantClock();
  const id = await begin(h, order[0]!, instant.clock);
  await idle(h);
  countedDownOn(h, id, instant);
  assert.equal(endCode(h, id), 2);
  assert.equal(await endedReason(h), "ParkFailed");
  assert.equal(await stateIn(h.tracker, order[0]!), "implementing");
  const live = await chainOf(h);
  // The chain's save is detached from the run's end, so the restart waits for the file to hold the ended chain.
  await until("the ended chain on disk", async () => {
    const onDisk = await run(loadChain(repo, OFF_SETTINGS).pipe(Effect.provide(platformLayer)));
    return onDisk.chain.chain._tag === "Idle" && onDisk.chain.chain.ended?._tag === "ParkFailed" && onDisk.chain.chain.history.length > 0;
  });
  for (const state of [live, await chainOf(await harness([], { repo, tracker: h.tracker }))]) {
    const entry = state.chain.history[0]!;
    assert.deepEqual(entry.outcome._tag === "Abandoned" && entry.outcome.label, { _tag: "KeptImplementing" });
    const text = chainEntryText(entry);
    assert.ok(text.includes("`implementing`") && !text.includes("set to `refined`"), text);
  }
});

// Work review 1 of issue #185 (W1-R1-2): a parking that fails is never lost to a record that cannot be written.
test("abandon: a parking that fails and its line cannot be written ends the chain ParkFailed, its entry KeptImplementing, no second item started", async () => {
  let parkingFailed = false;
  const failing = (s: StoreShape): StoreShape => ({
    ...s,
    commitLeftovers: () => Effect.andThen(Effect.sync(() => (parkingFailed = true)), Effect.fail(new GitErrorOf({ args: ["commit"], message: "refused" }))),
    converse: (markdown) => (parkingFailed ? Effect.fail(new GitErrorOf({ args: ["append"], message: "disk full" })) : s.converse(markdown)),
  });
  const h = await harness([unanswered({ store: failing }), converging], { repo: waitingRepo(), settings: settings(2) });
  const order = await refinedOrder(h.tracker);
  const instant = instantClock();
  const id = await begin(h, order[0]!, instant.clock);
  await idle(h);
  countedDownOn(h, id, instant);
  assert.equal(endCode(h, id), 2);
  assert.equal(await endedReason(h), "ParkFailed");
  assert.equal(await stateIn(h.tracker, order[0]!), "implementing");
  const entry = (await chainOf(h)).chain.history[0]!;
  assert.deepEqual(entry.outcome._tag === "Abandoned" && entry.outcome.label, { _tag: "KeptImplementing" });
  assert.equal(startedRuns(h).length, 1);
});

// ---- issue #196: the queue (S5) ----

suite("issue #196: the chain's queue", () => {
  let edits = 0;
  const change = (h: Harness, c: QueueChange): Promise<ChainState> => run(h.manager.editQueue({ id: Result.getOrThrow(editIdOf(`test:${++edits}`)), change: c }));
  const add = (h: Harness, item: string) => change(h, { _tag: "Add", item: item as ItemId, title: `title ${item}` });
  const toQueue = async (h: Harness, items: readonly string[]) => {
    await change(h, { _tag: "Source", source: "queue" });
    for (const item of items) await add(h, item);
  };
  const queued = async (h: Harness) => (await chainOf(h)).queue.entries.map((e) => e.item as string);
  const onDisk = (repo: string) => run(loadChain(repo, OFF_SETTINGS).pipe(Effect.provide(platformLayer))).then((k) => k.chain.queue);
  const heldReads = (n: number) => {
    let release = () => {};
    const held = new Promise<void>((r) => (release = r));
    let reads = 0;
    return {
      release: () => release(),
      reads: () => reads,
      trackerOf: (fake: FakeTracker): TrackerShape => ({ ...fake.tracker, read: (id) => Effect.suspend(() => (++reads === n ? Effect.promise(() => held) : Effect.void)).pipe(Effect.andThen(fake.tracker.read(id))) }),
    };
  };

  test("the chain starts the queue's head, not the tracker's next item, and the head leaves the queue", async () => {
    const h = await harness([converging, converging], { settings: settings(2) });
    const order = await refinedOrder(h.tracker);
    const rest = order.slice(1).reverse();
    await toQueue(h, rest);
    await begin(h, order[0]!);
    await idle(h);
    assert.notEqual(rest[0], order[1]);
    assert.deepEqual(startedRuns(h).map((r) => r.item), [order[0], rest[0]]);
    assert.deepEqual(await queued(h), rest.slice(1));
  });

  test("a queue edited during a run leaves the run untouched, and only the next start follows the edit", async () => {
    let release = () => {};
    const held = new Promise<void>((r) => (release = r));
    // The run publishes until its planning call reaches the gate, so its events are counted only once it is held there.
    let gated = false;
    const gate = (): Promise<void> => {
      gated = true;
      return held;
    };
    const h = await harness([{ ...converging, steps: [{ output: noQuestions, plan: "v1", gate }] }, converging], { settings: settings(2) });
    await change(h, { _tag: "Source", source: "queue" });
    const id = await begin(h, "1");
    await until("the planning call held at its gate", () => gated);
    const before = h.events.filter((b) => b.run === id).length;
    await add(h, "4");
    await add(h, "5");
    await add(h, "6");
    await change(h, { _tag: "Move", item: "6" as ItemId, before: "4" as ItemId });
    await change(h, { _tag: "Remove", item: "4" as ItemId });
    assert.equal((await run(h.manager.current)).implementation, id);
    assert.equal(h.events.filter((b) => b.run === id).length, before);
    assert.equal(startedRuns(h).length, 1);
    release();
    await idle(h);
    assert.equal(endCode(h, id), 0);
    assert.deepEqual(startedRuns(h).map((r) => r.item), ["1", "6"]);
  });

  test("the queue survives a restart, and from Ready the queue's head starts", async () => {
    const first = await harness([]);
    await toQueue(first, ["5", "3"]);
    const again = await harness([], { repo: first.repo });
    assert.deepEqual((await chainOf(again)).queue.source, "queue");
    assert.deepEqual(await queued(again), ["5", "3"]);
    const repo = identified();
    const queue = (await chainOf(first)).queue;
    await run(saveChain(repo, { chain: { settings: settings(2), generation: 1, queue, chain: { _tag: "Ready", generation: 1, count: 1, halts: [], history: [] } }, preparation: PREPARATION_KEPT_OFF }).pipe(Effect.provide(platformLayer)));
    const h = await harness([converging], { repo });
    await idle(h);
    assert.deepEqual(startedRuns(h).map((r) => r.item), ["5"]);
  });

  test("a queued head found moved by its start's read is skipped with Moved, and the next queued item starts", async () => {
    const reads = heldReads(2);
    const h = await harness([converging, converging], { settings: settings(2), trackerOf: reads.trackerOf });
    await toQueue(h, ["5", "3"]);
    await begin(h, "1");
    await until("the chained start's read", () => reads.reads() === 2);
    await run(h.tracker.edit("5" as ItemId, (i) => ({ ...i, state: "implemented" })));
    reads.release();
    await idle(h);
    assert.deepEqual(startedRuns(h).map((r) => r.item), ["1", "3"]);
    const history = (await chainOf(h)).chain.history;
    assert.ok(history.some((e) => e.item === "5" && e.outcome._tag === "Skipped" && e.outcome.reason._tag === "Moved"), JSON.stringify(history));
    assert.deepEqual(await queued(h), []);
  });

  test("a head removed from the queue while its start's read is held is not started; the reservation chooses the new head", async () => {
    const reads = heldReads(2);
    const h = await harness([converging, converging], { settings: settings(2), trackerOf: reads.trackerOf });
    await toQueue(h, ["5", "3"]);
    await begin(h, "1");
    await until("the chained start's read", () => reads.reads() === 2);
    await change(h, { _tag: "Remove", item: "5" as ItemId });
    reads.release();
    await idle(h);
    assert.deepEqual(startedRuns(h).map((r) => r.item), ["1", "3"]);
  });

  test("an empty queue, and a queue of items not listed, end the chain QueueEmpty and start nothing outside it", async () => {
    const empty = await harness([converging, converging]);
    await change(empty, { _tag: "Source", source: "queue" });
    await begin(empty, "1");
    await idle(empty);
    assert.equal(startedRuns(empty).length, 1);
    assert.equal(await endedReason(empty), "QueueEmpty");
    const stale = await harness([converging, converging]);
    await toQueue(stale, ["90"]);
    await begin(stale, "1");
    await idle(stale);
    assert.equal(startedRuns(stale).length, 1);
    assert.equal(await endedReason(stale), "QueueEmpty");
    assert.equal((await chainOf(stale)).chain.history.at(-1)?.outcome._tag, "Skipped");
  });

  test("two edits sent at once are both kept, in the state and in chain.json", async () => {
    const h = await harness([]);
    await Promise.all([add(h, "4"), add(h, "6")]);
    assert.deepEqual([...(await queued(h))].sort(), ["4", "6"]);
    await until("both edits on disk", async () => (await onDisk(h.repo)).entries.length === 2);
  });

  test("with the mode off a manual start consumes its queued item, saved before the run's gate; a start whose save and removal fail is refused", async () => {
    let release = () => {};
    const held = new Promise<void>((r) => (release = r));
    let armed = false;
    let holding = false;
    const repo = identified();
    const persistence: ChainPersistence = {
      save: (kept) =>
        Effect.suspend(() => (armed && !holding ? ((holding = true), Effect.promise(() => held)) : Effect.void)).pipe(Effect.andThen(saveChain(repo, kept).pipe(Effect.provide(platformLayer), Effect.mapError(String)))),
      remove: Effect.void,
    };
    const h = await harness([converging], { repo, persistence, defaults: OFF_SETTINGS });
    await toQueue(h, ["1", "2"]);
    armed = true;
    const starting = run(h.manager.start(startOf("implementation", "1")));
    await until("the held save", () => holding);
    await sleep(300);
    assert.equal(startedRuns(h).length, 0, "the run's gate was released before its consumption was saved");
    release();
    assert.equal(typeof (await starting), "number");
    assert.deepEqual((await onDisk(repo)).entries.map((e) => e.item), ["2"]);
    await idle(h);
    const restarted = await harness([], { repo });
    assert.deepEqual(await queued(restarted), ["2"]);
    const failing: ChainPersistence = { save: (kept) => (kept.chain.queue.entries.length === 1 ? Effect.fail("disk full") : Effect.void), remove: Effect.fail("read-only") };
    const refusedH = await harness([converging], { persistence: failing, defaults: OFF_SETTINGS });
    await toQueue(refusedH, ["1", "2"]);
    const result = await run(refusedH.manager.start(startOf("implementation", "1")));
    assert.equal(typeof result, "object");
    assert.equal(startedRuns(refusedH).length, 0);
  });
});

// Issue #249: turning the switch on during an implementation run adopts it, so the chain starts the next refined item after it.
const heldConverging = (held: Promise<void>): TestOptions => ({ ...converging, steps: [{ output: noQuestions, plan: "v1", gate: () => held }] });
const planningCalled = (h: Harness, id: number) => until("the planning call", () => h.events.some((b) => b.run === id && b.event._tag === "Notified"));
const gateOf = () => {
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  return { held, release };
};

test("#249 a run started with the switch off, adopted when the switch is turned on, finishes and the next refined item starts", async () => {
  const { held, release } = gateOf();
  const h = await harness([heldConverging(held), converging], { defaults: OFF_SETTINGS });
  const id = await begin(h, "1");
  await planningCalled(h, id);
  const after = await run(h.manager.setChain(settings(2)));
  assert.deepEqual(after.chain._tag === "Running" && { run: after.chain.run, item: after.chain.item, count: after.chain.count }, { run: id, item: "1", count: 1 });
  release();
  await idle(h);
  assert.deepEqual(startedRuns(h).map((r) => r.item), ["1", "2"]);
  assert.equal(await endedReason(h), "RunLimitReached");
});

test("#249 an adopted run that halts has its work parked and the chain continues", async () => {
  const { held, release } = gateOf();
  const h = await harness([(repo) => ({ steps: [{ sessionTooLong: "Prompt is too long", onCall: () => committedWork(repo), gate: () => held }] }), converging], { defaults: OFF_SETTINGS });
  const id = await begin(h, "1");
  await planningCalled(h, id);
  await run(h.manager.setChain(settings(2)));
  release();
  await idle(h);
  assert.equal(endCode(h, id), 1);
  assert.equal(parkBranches(h, "1").length, 1);
  assert.equal(await stateOf(h, "1"), "implementing");
  const history = (await chainOf(h)).chain.history;
  assert.deepEqual(history.map((e) => [e.item, e.outcome._tag]), [["1", "Halted"], ["2", "Finished"]]);
  assert.deepEqual(startedRuns(h).map((r) => r.item), ["1", "2"]);
  assert.equal(await endedReason(h), "RunLimitReached");
});

test("#249 the adoption is saved before it is acknowledged, and a restart finds it and ends it ServerEnded", async () => {
  const { held, release } = gateOf();
  const h = await harness([heldConverging(held), converging], { defaults: OFF_SETTINGS });
  const id = await begin(h, "1");
  await planningCalled(h, id);
  await run(h.manager.setChain(settings(2)));
  const onDisk = await run(loadChain(h.repo, OFF_SETTINGS).pipe(Effect.provide(platformLayer)));
  assert.deepEqual(onDisk.chain.chain._tag === "Running" && { run: onDisk.chain.chain.run, item: onDisk.chain.chain.item, count: onDisk.chain.chain.count }, { run: id, item: "1", count: 1 });
  assert.equal(onDisk.chain.settings.enabled, true);
  const next = await harness([converging], { repo: h.repo, defaults: OFF_SETTINGS });
  await idle(next);
  assert.equal(startedRuns(next).length, 0);
  const restarted = (await chainOf(next)).chain;
  assert.deepEqual(restarted._tag === "Idle" && restarted.ended, { _tag: "ServerEnded", item: "1" });
  release();
  await idle(h);
});

test("#249 a run whose ending already asked to claim its parking is not adopted: the switch is only armed", async () => {
  const { held, release } = gateOf();
  const only = MANAGER_ITEMS.filter((i) => i.id === "1");
  const h = await harness([halting(leftover)], { defaults: OFF_SETTINGS, tracker: fakeTrackerOf(only), uiOf: holdingHalt(held) });
  const id = await begin(h, "1");
  // The item, labeled implementing before the planning call, is returned refined only after the claim was asked and refused.
  await planningCalled(h, id);
  await until("the item returned refined", async () => (await stateOf(h, "1")) === "refined");
  assert.equal((await run(h.manager.current)).implementation, id);
  const after = await run(h.manager.setChain(DEFAULT_SETTINGS));
  assert.deepEqual(after.chain, { _tag: "Idle", ended: null, history: [] });
  release();
  await idle(h);
  await sleep(200);
  assert.equal(await stateOf(h, "1"), "refined");
  assert.deepEqual(parkBranches(h, "1"), []);
  assert.equal(startedRuns(h).length, 1);
});

test("#249 turning the switch on with no run in progress starts nothing", async () => {
  const h = await harness([converging], { defaults: OFF_SETTINGS });
  const after = await run(h.manager.setChain(DEFAULT_SETTINGS));
  assert.deepEqual(after.chain, { _tag: "Idle", ended: null, history: [] });
  await idle(h);
  await sleep(200);
  assert.equal(startedRuns(h).length, 0);
});

test("#249 while the server is closing after a fault, a settings change leaves the chain and its file as they are", async () => {
  const { held } = gateOf();
  const h = await harness([heldConverging(held)]);
  const id = await begin(h, "1");
  await planningCalled(h, id);
  await run(h.manager.haltAll("write EPIPE"));
  const after = await run(h.manager.setChain(OFF_SETTINGS));
  assert.equal(after.chain._tag, "Running");
  assert.equal(after.settings.enabled, true);
  const onDisk = await run(loadChain(h.repo, OFF_SETTINGS).pipe(Effect.provide(platformLayer)));
  assert.equal(onDisk.chain.chain._tag, "Running");
  assert.equal(onDisk.chain.settings.enabled, true);
  const next = await harness([converging], { repo: h.repo });
  await idle(next);
  assert.equal(await endedReason(next), "ServerEnded");
});
