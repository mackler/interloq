// Issue #261 (S32): each line's update and its notification are one step, so a close never skips a line's SuiteParts;
// whether the announcement was read while the suite ran, and the instant the parts are closed at, come from the
// command's return, not from what follows it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import { exitCodeOf } from "../src/program.ts";
import type { StoreShape, UiShape } from "../src/services.ts";
import { partsOf, SUITE_PARTS_POLL_MS } from "../src/testCounts.ts";
import type { UiEvent } from "../src/uiEvents.ts";
import type { OutputEvent } from "../src/liveOutput.ts";
import { announceLine, endedLine, exitFailed, gate, iso, ONE, partsEvents, passed, passedResult, START, startedLine, startRun, timedOut, TWO, wholeParts } from "./suitePartsHarness.ts";

const NAMES = ["npm run a", "npm run b"] as const;
const states = (e: { parts: readonly { name: string; state: { _tag: string } }[] }) => e.parts.map((p) => p.state._tag).join(",");
const reached = () => {
  let resolve = (): void => {};
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
};
const held = (g: ReturnType<typeof gate>, r: ReturnType<typeof reached>) =>
  Effect.callback<void>((resume) => {
    r.resolve();
    void g.wait().then(() => resume(Effect.void));
  });

/** A Ui over the ScriptedUi whose chosen SuiteParts notification and the suite's Finished output are held on gates. */
const holdingUi =
  (holdParts: ((e: Extract<UiEvent, { _tag: "SuiteParts" }>) => boolean) | null, parts: ReturnType<typeof gate>, partsReached: ReturnType<typeof reached>, finished: ReturnType<typeof gate> | null, finishedReached: ReturnType<typeof reached>) =>
  (ui: UiShape): UiShape => {
    let once = false;
    return new Proxy(ui, {
      get(target, prop) {
        if (prop === "notify")
          return (e: UiEvent) =>
            e._tag === "SuiteParts" && holdParts !== null && !once && holdParts(e) ? ((once = true), held(parts, partsReached).pipe(Effect.andThen(target.notify(e)))) : target.notify(e);
        if (prop === "output" && finished !== null) return (e: OutputEvent) => (e._tag === "Finished" && e.key.startsWith("suite:1") ? held(finished, finishedReached).pipe(Effect.andThen(target.output(e))) : target.output(e));
        const value = Reflect.get(target, prop);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  };

for (const ending of ["passed", "stop"] as const) {
  test(`(13${ending === "stop" ? "b" : ""}) a close while a line's notification is held${ending === "stop" ? ", by Stop task" : ""}: every line told in file order, none skipped`, async () => {
    const notifyGate = gate();
    const notifyReached = reached();
    const stage = gate();
    const r = startRun(
      [{ stages: [{ append: (at) => announceLine(NAMES)(at) + startedLine("npm run a")(at) }, { append: (at) => endedLine(passed("npm run a"))(at) + startedLine("npm run b")(at) + endedLine(passed("npm run b"))(at), gate: stage.wait }], result: ending === "passed" ? passedResult : "hang" }],
      { ...ONE, wrapUi: holdingUi((e) => e.parts[0]?.state._tag === "Running", notifyGate, notifyReached, null, reached()) },
    );
    await r.suiteStarted();
    await r.linesWritten(2);
    await r.poll();
    await notifyReached.promise;
    stage.open();
    await r.linesWritten(5);
    const stopping = ending === "stop" ? r.stop() : Promise.resolve();
    await new Promise((res) => setTimeout(res, 50));
    notifyGate.open();
    await stopping;
    assert.equal(exitCodeOf(await r.exit()), ending === "passed" ? 0 : 130);
    assert.deepEqual(partsEvents(r.probe.ui.notified, 1).map(states), ["NotStarted,NotStarted", "Running,NotStarted", "Ended,NotStarted", "Ended,Running", "Ended,Ended"]);
    assert.deepEqual(partsOf(wholeParts(r.counts())).map((p) => p.state._tag), ["Ended", "Ended"]);
    if (ending === "passed") assert.deepEqual(r.record(1).parts.map((p) => p.state._tag), ["Ended", "Ended"]);
  });
}

const forecastOfSecond = (r: ReturnType<typeof startRun>) => {
  const second = partsEvents(r.probe.ui.notified, 2);
  assert.ok(second[0]?.forecast === true, JSON.stringify(second[0]));
  assert.deepEqual(second[0]!.parts.map((p) => p.name), [...NAMES]);
};
const whole = (at: string) => announceLine(NAMES)(at) + endedLine(passed("npm run a"))(at) + endedLine(passed("npm run b"))(at);

test("(14) a poll after the command returned reads the announcement: the next run is still forecast", async () => {
  const finished = gate();
  const finishedReached = reached();
  const r = startRun([{ stages: [{ append: whole }], result: exitFailed }, { stages: [{ append: whole }], result: passedResult }], { ...TWO, wrapUi: holdingUi(null, gate(), reached(), finished, finishedReached) });
  await finishedReached.promise;
  await r.held.sleepRegistered(SUITE_PARTS_POLL_MS);
  r.held.advance(SUITE_PARTS_POLL_MS);
  await r.partsSeen(1, 1);
  finished.open();
  assert.equal(exitCodeOf(await r.exit()), 0);
  forecastOfSecond(r);
});

test("(14b) a read that began before the command returned and ended after it: the next run is still forecast", async () => {
  const finished = gate();
  const finishedReached = reached();
  const readGate = gate();
  const readReached = reached();
  const stage = gate();
  let first = true;
  const holdRead = (store: StoreShape): StoreShape => ({
    ...store,
    readSuiteCounts: (n) => (n === 1 && first ? ((first = false), held(readGate, readReached).pipe(Effect.andThen(store.readSuiteCounts(n)))) : store.readSuiteCounts(n)),
  });
  const r = startRun([{ stages: [{ append: whole, gate: stage.wait }], result: exitFailed }, { stages: [{ append: whole }], result: passedResult }], {
    ...TWO,
    store: holdRead,
    wrapUi: holdingUi(null, gate(), reached(), finished, finishedReached),
  });
  await r.suiteStarted();
  await r.held.sleepRegistered(SUITE_PARTS_POLL_MS);
  r.held.advance(SUITE_PARTS_POLL_MS);
  await readReached.promise;
  stage.open();
  await finishedReached.promise;
  readGate.open();
  await r.partsSeen(1, 1);
  finished.open();
  assert.equal(exitCodeOf(await r.exit()), 0);
  forecastOfSecond(r);
});

for (const ending of ["timedOut", "stop"] as const) {
  test(`(15${ending === "stop" ? "b" : ""}) the parts are closed at the instant the command ${ending === "stop" ? "was interrupted" : "returned"}, not after its output was drained`, async () => {
    const notifyGate = gate();
    const notifyReached = reached();
    const finished = gate();
    const finishedReached = reached();
    const stage = gate();
    const r = startRun(
      [{ stages: [{ append: (at) => announceLine(NAMES)(at) + startedLine("npm run a")(at) + startedLine("npm run b")(at) + endedLine(passed("npm run a"))(at) }, { append: "", gate: stage.wait }], result: ending === "timedOut" ? timedOut : "hang" }],
      { ...ONE, wrapUi: holdingUi((e) => e.parts[0]?.state._tag === "Ended", notifyGate, notifyReached, finished, finishedReached) },
    );
    await r.suiteStarted();
    await r.linesWritten(4);
    await r.poll();
    await notifyReached.promise;
    const t = iso(START + SUITE_PARTS_POLL_MS);
    const stopping = ending === "stop" ? r.stop() : (stage.open(), Promise.resolve());
    await finishedReached.promise;
    r.held.advance(60_000);
    notifyGate.open();
    finished.open();
    await stopping;
    assert.equal(exitCodeOf(await r.exit()), ending === "stop" ? 130 : 0);
    const last = partsEvents(r.probe.ui.notified, 1).at(-1)!.parts[1]!.state;
    assert.ok(last._tag === "Unfinished" && last.endedAt === t, JSON.stringify(last));
    const closed = wholeParts(r.counts()).filter((l) => l.kind === "closed");
    assert.ok(closed.length > 0 && closed.every((l) => l.at === t), JSON.stringify(closed));
    if (ending === "timedOut") {
      const recorded = r.record(1).parts[1]!.state;
      assert.ok(recorded._tag === "Unfinished" && recorded.endedAt === t, JSON.stringify(recorded));
    }
  });
}
