// Issue #261 (S4): the suite phase reads the counts file while the suite runs, tells the page each line in order, closes
// the parts a suite run ended without, records them, and forecasts a suite that named its parts only at its end.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { Effect } from "effect";
import { exitCodeOf } from "../src/program.ts";
import { FileSystemError } from "../src/errors.ts";
import { FULL_SUITE_PHASE, suiteCountsLineDroppedLine, suitePartsLine } from "../src/prompts.ts";
import { encodeCountsFile, partsOf, SUITE_PARTS_POLL_MS, type SuitePart } from "../src/testCounts.ts";
import {
  announceLine,
  endedLine,
  exitFailed,
  gate,
  iso,
  partsEvents,
  passed,
  passedResult,
  releaseAll,
  track,
  START,
  startedLine,
  startRun,
  timedOut,
  TWO,
  until,
  type UntilClock,
  wholeParts,
  within,
  ONE,
} from "./suitePartsHarness.ts";

afterEach(() => releaseAll());

test("(0) within: a promise that never settles is reported by what was expected, within its deadline", async () => {
  const started = Date.now();
  await assert.rejects(within("marker", new Promise<never>(() => {}), 50), (e: Error) => e instanceof assert.AssertionError && e.message.includes("marker"));
  assert.ok(Date.now() - started < 1000);
});

test("(0b) releaseAll: a run whose interruption does not complete is reported by its label and stays tracked until it ends", async () => {
  let unblock = (): void => {};
  const blocker = new Promise<void>((r) => (unblock = r));
  track(Effect.runFork(Effect.uninterruptible(Effect.promise(() => blocker))), "marker run");
  try {
    const started = Date.now();
    await assert.rejects(releaseAll(50), (e: Error) => e instanceof assert.AssertionError && e.message.includes("marker run"));
    assert.ok(Date.now() - started < 1000);
  } finally {
    unblock();
    await releaseAll();
  }
});

test("(0c) until fails within its bound when its condition is slow", async () => {
  let t = 0;
  const clock: UntilClock = { now: () => t, sleep: async (ms) => { t += ms; } };
  let calls = 0;
  const slow = (): boolean => {
    calls += 1;
    t += 40;
    return false;
  };
  await assert.rejects(
    until(slow, "marker condition", 50, clock),
    (e: Error) => e instanceof assert.AssertionError && e.message.includes("no marker condition within 50 ms"),
  );
  assert.ok(calls <= 2, `the condition was called ${calls} times against a 50 ms bound`);
});

test("(0d) until does not call its condition again after a sleep that resumes past its bound", async () => {
  let t = 0;
  let sleeps = 0;
  const clock: UntilClock = {
    now: () => t,
    sleep: async (ms) => {
      sleeps += 1;
      t += sleeps === 1 ? 60 : ms;
    },
  };
  let calls = 0;
  const pred = (): boolean => {
    calls += 1;
    return calls > 1;
  };
  await assert.rejects(
    until(pred, "late condition", 50, clock),
    (e: Error) => e instanceof assert.AssertionError && e.message.includes("no late condition within 50 ms"),
  );
  assert.equal(calls, 1);
});

test("(0e) until with the real clock rejects a condition that never holds no earlier than its deadline and resolves one that already holds", async () => {
  const t0 = performance.now();
  await assert.rejects(
    until(() => false, "smoke condition", 50),
    (e: Error) => e instanceof assert.AssertionError && e.message.includes("no smoke condition within 50 ms"),
  );
  const elapsed = performance.now() - t0;
  assert.ok(elapsed >= 50, `until rejected after ${Math.round(elapsed)} ms, before its 50 ms deadline`);
  await until(() => true, "true condition", 50);
});

const NAMES = ["npm run a", "npm run b", "npm run c"] as const;
const states = (parts: readonly SuitePart[]): string[] => parts.map((p) => `${p.name}:${p.state._tag}`);
/** Whether conversation.md holds the parts line, under any label the run gave its suite, as a paragraph of its own. */
const holdsParagraph = (conversation: string, line: (label: string) => string): boolean =>
  [FULL_SUITE_PHASE, `${FULL_SUITE_PHASE} 1`].some((label) => conversation.includes(`${line(label).trim()}\n\n`));

test("(1) three parts announced and run one at a time: all three not started first, then each start and end in order", async () => {
  const gates = [gate(), gate(), gate(), gate(), gate(), gate()];
  const r = startRun([
    {
      stages: [
        { append: announceLine(NAMES) },
        { append: startedLine("npm run a"), gate: gates[0]!.wait },
        { append: endedLine(passed("npm run a")), gate: gates[1]!.wait },
        { append: startedLine("npm run b"), gate: gates[2]!.wait },
        { append: endedLine(passed("npm run b")), gate: gates[3]!.wait },
        { append: startedLine("npm run c"), gate: gates[4]!.wait },
        { append: endedLine(passed("npm run c")), gate: gates[5]!.wait },
      ],
      result: passedResult,
    },
  ]);
  await r.suiteStarted();
  await r.poll();
  await r.partsSeen(1);
  for (const [i, g] of gates.entries()) {
    g.open();
    await r.linesWritten(i + 2);
    // The last stage returns at once and the close interrupts the poller, so it is read by the close, not a poll.
    if (i < gates.length - 1) await r.poll();
    await r.partsSeen(i + 2);
  }
  assert.equal(exitCodeOf(await r.exit()), 0);
  const seen = partsEvents(r.probe.ui.notified).map((e) => states(e.parts).join(" "));
  assert.deepEqual(seen, [
    "npm run a:NotStarted npm run b:NotStarted npm run c:NotStarted",
    "npm run a:Running npm run b:NotStarted npm run c:NotStarted",
    "npm run a:Ended npm run b:NotStarted npm run c:NotStarted",
    "npm run a:Ended npm run b:Running npm run c:NotStarted",
    "npm run a:Ended npm run b:Ended npm run c:NotStarted",
    "npm run a:Ended npm run b:Ended npm run c:Running",
    "npm run a:Ended npm run b:Ended npm run c:Ended",
  ]);
  const last = partsEvents(r.probe.ui.notified).at(-1)!.parts[0]!.state;
  assert.ok(last._tag === "Ended" && last.startedAt === iso(START + 500) && last.endedAt === iso(START + 1000), JSON.stringify(last));
  const tail = r.probe.ui.notified.filter((e) => e._tag === "SuiteParts" || e._tag === "SuiteCounted" || (e._tag === "PhaseEnded" && e.phase.kind === "suite")).slice(-3).map((e) => e._tag);
  assert.deepEqual(tail, ["SuiteParts", "SuiteCounted", "PhaseEnded"]);
  assert.ok(holdsParagraph(r.conversation(), (label) => suitePartsLine(label, partsEvents(r.probe.ui.notified).at(-1)!.parts)), r.conversation());
});

test("(2) a burst read at once is told one line at a time, and the close leaves the third part unfinished at the command's return", async () => {
  const burst = (at: string) =>
    [announceLine(NAMES), startedLine("npm run a"), startedLine("npm run b"), startedLine("npm run c"), endedLine(passed("npm run a")), endedLine(passed("npm run b"))]
      .map((f) => f(at))
      .join("");
  const g = gate();
  const r = startRun([{ stages: [{ append: burst }, { append: "", gate: g.wait }], result: passedResult }]);
  await r.suiteStarted();
  await r.linesWritten(6);
  await r.poll();
  // The held Clock moved only by the one poll, so the command returns at T.
  const T = START + SUITE_PARTS_POLL_MS;
  await r.partsSeen(6);
  g.open();
  await until(() => partsEvents(r.probe.ui.notified, 1).length >= 7, "the close's SuiteParts, the seventh of suite run 1");
  assert.equal(exitCodeOf(await r.exit()), 0);
  const events = partsEvents(r.probe.ui.notified, 1);
  assert.equal(events.length, 7);
  assert.deepEqual(
    events.map((e) => states(e.parts).map((s) => s.split(":")[1]).join(",")),
    ["NotStarted,NotStarted,NotStarted", "Running,NotStarted,NotStarted", "Running,Running,NotStarted", "Running,Running,Running", "Ended,Running,Running", "Ended,Ended,Running", "Ended,Ended,Unfinished"],
  );
  const third = events[6]!.parts[2]!.state;
  assert.ok(third._tag === "Unfinished" && third.endedAt === iso(T), JSON.stringify(third));
  const lines = wholeParts(r.counts());
  assert.deepEqual(lines.at(-1), { kind: "closed", name: "npm run c", state: "unfinished", at: iso(T) });
  assert.ok(lines.every((l) => !(l.kind === "closed" && l.state === "notRun")));
  assert.deepEqual(partsOf(lines), events[6]!.parts);
});

const earlyEnd = (result: typeof timedOut | "hang", extra: { append: string | ((at: string) => string) }[] = []) => {
  const g = gate();
  return {
    g,
    run: startRun([
      {
        stages: [
          { append: (at) => [announceLine(NAMES), startedLine("npm run a"), endedLine(passed("npm run a")), startedLine("npm run b")].map((f) => f(at)).join("") },
          ...extra.map((s) => ({ ...s, gate: g.wait })),
          ...(extra.length === 0 ? [{ append: "", gate: g.wait }] : []),
        ],
        result,
      },
    ]),
  };
};

const assertClosed = (r: ReturnType<typeof startRun>, closedAt: string) => {
  const last = partsEvents(r.probe.ui.notified, 1).at(-1)!.parts;
  assert.deepEqual(states(last), ["npm run a:Ended", "npm run b:Unfinished", "npm run c:NotRun"]);
  const b = last[1]!.state;
  assert.ok(b._tag === "Unfinished" && b.endedAt === closedAt, JSON.stringify(b));
  const lines = wholeParts(r.counts());
  assert.deepEqual(lines.slice(-2).map((l) => (l.kind === "closed" ? `${l.name}:${l.state}:${l.at}` : l.kind)), [`npm run b:unfinished:${closedAt}`, `npm run c:notRun:${closedAt}`]);
  assert.deepEqual(partsOf(lines), last);
};

test("(3) an early end by the time limit: the ended part kept, the running one unfinished, the unstarted one not run, none failed", async () => {
  const { g, run: r } = earlyEnd(timedOut);
  await r.suiteStarted();
  await r.linesWritten(4);
  await r.poll();
  await r.partsSeen(4);
  g.open();
  assert.equal(exitCodeOf(await r.exit()), 0);
  assertClosed(r, iso(START + 500));
  assert.deepEqual(r.record(1).parts, partsEvents(r.probe.ui.notified, 1).at(-1)!.parts);
  const ended = r.probe.ui.notified.find((e) => e._tag === "PhaseEnded" && e.phase.kind === "suite");
  assert.ok(ended !== undefined && ended._tag === "PhaseEnded" && ended.result === "failed");
  assert.ok(holdsParagraph(r.conversation(), (label) => suitePartsLine(label, r.record(1).parts)), r.conversation());
});

test("(4) the same ended by Stop task: closed the same way, its closing lines written and the parts line recorded", async () => {
  const { run: r } = earlyEnd("hang");
  await r.suiteStarted();
  await r.linesWritten(4);
  await r.poll();
  await r.partsSeen(4);
  await r.stop();
  assert.equal(exitCodeOf(await r.exit()), 130);
  assertClosed(r, iso(START + 500));
  assert.ok(holdsParagraph(r.conversation(), (label) => suitePartsLine(label, partsEvents(r.probe.ui.notified, 1).at(-1)!.parts)), r.conversation());
});

test("(5) Stop task right after a write no poll saw: that end is shown with its report and no closing line names it", async () => {
  const g = gate();
  const r = startRun([{ stages: [{ append: (at) => announceLine(NAMES)(at) + startedLine("npm run a")(at) }, { append: endedLine(passed("npm run a")), gate: g.wait }], result: "hang" }]);
  await r.suiteStarted();
  await r.linesWritten(2);
  await r.poll();
  await r.partsSeen(2);
  g.open();
  await r.linesWritten(3);
  await r.stop();
  assert.equal(exitCodeOf(await r.exit()), 130);
  const last = partsEvents(r.probe.ui.notified, 1).at(-1)!.parts;
  assert.deepEqual(states(last), ["npm run a:Ended", "npm run b:NotRun", "npm run c:NotRun"]);
  assert.ok(wholeParts(r.counts()).every((l) => !(l.kind === "closed" && l.name === "npm run a")));
});

test("(6) a valid final end without its newline: read, and the file read whole afterwards", async () => {
  const { g, run: r } = earlyEnd(timedOut, [{ append: (at) => endedLine(passed("npm run b"))(at).trimEnd() }]);
  await r.suiteStarted();
  await r.linesWritten(4);
  await r.poll();
  await r.partsSeen(4);
  g.open();
  assert.equal(exitCodeOf(await r.exit()), 0);
  const parts = partsOf(wholeParts(r.counts()));
  assert.deepEqual(states(parts), ["npm run a:Ended", "npm run b:Ended", "npm run c:NotRun"]);
});

test("(6a) a valid start without its newline, then the time limit: that part unfinished, the next not run, the first's outcome kept", async () => {
  const g = gate();
  const r = startRun([{ stages: [{ append: (at) => announceLine(NAMES)(at) + endedLine(passed("npm run a"))(at) }, { append: (at) => startedLine("npm run b")(at).trimEnd(), gate: g.wait }], result: timedOut }]);
  await r.suiteStarted();
  await r.linesWritten(2);
  await r.poll();
  await r.partsSeen(2);
  g.open();
  assert.equal(exitCodeOf(await r.exit()), 0);
  assert.deepEqual(states(partsOf(wholeParts(r.counts()))), ["npm run a:Ended", "npm run b:Unfinished", "npm run c:NotRun"]);
});

const cutOff = (at: string) => endedLine(passed("npm run a"))(at).slice(0, 20);

test("(6b) a cut-off final line after the rest was polled: dropped, the parts closed, the file rewritten, the drop recorded", async () => {
  const g = gate();
  const r = startRun([{ stages: [{ append: (at) => announceLine(NAMES)(at) + startedLine("npm run a")(at) + startedLine("npm run b")(at) }, { append: cutOff, gate: g.wait }], result: timedOut }]);
  await r.suiteStarted();
  await r.linesWritten(3);
  await r.poll();
  await r.partsSeen(3);
  g.open();
  assert.equal(exitCodeOf(await r.exit()), 0);
  assert.deepEqual(states(partsEvents(r.probe.ui.notified, 1).at(-1)!.parts), ["npm run a:Unfinished", "npm run b:Unfinished", "npm run c:NotRun"]);
  const text = r.counts();
  assert.ok(text.endsWith("\n"));
  assert.deepEqual(states(partsOf(wholeParts(text))), ["npm run a:Unfinished", "npm run b:Unfinished", "npm run c:NotRun"]);
  assert.ok(holdsParagraph(r.conversation(), suiteCountsLineDroppedLine), r.conversation());
  assert.ok(holdsParagraph(r.conversation(), (label) => suitePartsLine(label, r.record(1).parts)), r.conversation());
});

test("(6c) a cut-off final line before any poll, then Stop task: the ended part kept, the rest not run, the file rewritten", async () => {
  const r = startRun([{ stages: [{ append: (at) => announceLine(NAMES)(at) + endedLine(passed("npm run a"))(at) + startedLine("npm run b")(at).slice(0, 15) }], result: "hang" }]);
  await r.suiteStarted();
  await r.linesWritten(2);
  await r.stop();
  assert.equal(exitCodeOf(await r.exit()), 130);
  assert.deepEqual(states(partsEvents(r.probe.ui.notified, 1).at(-1)!.parts), ["npm run a:Ended", "npm run b:NotRun", "npm run c:NotRun"]);
  assert.deepEqual(states(partsOf(wholeParts(r.counts()))), ["npm run a:Ended", "npm run b:NotRun", "npm run c:NotRun"]);
});

test("(7) a suite that reports only at its end is forecast in its second run, and the forecast is withdrawn before its counts", async () => {
  const legacy = encodeCountsFile({ version: 2, commands: [passed("npm run x"), passed("npm run y")] });
  const r = startRun([{ stages: [{ append: legacy }], result: exitFailed }, { stages: [{ append: legacy }], result: passedResult }], TWO);
  assert.equal(exitCodeOf(await r.exit()), 0);
  assert.deepEqual(partsEvents(r.probe.ui.notified, 1), []);
  const second = r.probe.ui.notified.slice(r.probe.ui.notified.findIndex((e) => e._tag === "PhaseBegan" && e.phase.kind === "suite" && e.phase.n === 2));
  const first = second.find((e) => e._tag === "SuiteParts");
  assert.ok(first !== undefined && first._tag === "SuiteParts" && first.forecast, JSON.stringify(first));
  assert.deepEqual(first.parts, [{ name: "npm run x", state: { _tag: "NotStarted" } }, { name: "npm run y", state: { _tag: "NotStarted" } }]);
  const counted = second.findIndex((e) => e._tag === "SuiteCounted");
  const withdrawn = second.findIndex((e) => e._tag === "SuiteParts" && e.parts.length === 0);
  assert.ok(withdrawn >= 0 && withdrawn < counted, "no withdrawal before the counts");
});

const twiceLegacy = encodeCountsFile({ version: 2, commands: [passed("npm test"), passed("npm test")] });

test("(7c) a legacy file naming npm test twice: forecast with both names, withdrawn before its counts", async () => {
  const r = startRun([{ stages: [{ append: twiceLegacy }], result: exitFailed }, { stages: [{ append: twiceLegacy }], result: passedResult }], TWO);
  assert.equal(exitCodeOf(await r.exit()), 0);
  const second = partsEvents(r.probe.ui.notified, 2);
  assert.ok(second[0]?.forecast === true, JSON.stringify(second[0]));
  assert.deepEqual(second[0]!.parts.map((p) => p.name), ["npm test", "npm test"]);
  const events = r.probe.ui.notified;
  const withdrawn = events.findIndex((e) => e._tag === "SuiteParts" && e.phase.kind === "suite" && e.phase.n === 2 && e.parts.length === 0);
  const counted = events.findIndex((e) => e._tag === "SuiteCounted" && e.phase.kind === "suite" && e.phase.n === 2);
  assert.ok(withdrawn >= 0 && withdrawn < counted, "no withdrawal before the counts");
});

test("(7d) the same ended by Stop task in its second run: the phase's last SuiteParts withdraws the forecast", async () => {
  const r = startRun([{ stages: [{ append: twiceLegacy }], result: exitFailed }, { stages: [{ append: twiceLegacy }], result: "hang" }], TWO);
  await r.suiteStarted(2);
  await r.partsSeen(1, 2);
  await r.stop();
  assert.equal(exitCodeOf(await r.exit()), 130);
  const second = partsEvents(r.probe.ui.notified, 2);
  assert.ok(second[0]?.forecast === true, JSON.stringify(second[0]));
  assert.deepEqual(second.at(-1)!.parts, []);
});

test("(7b) a line-format file written at the end: forecast in the second run, whose last parts are its own", async () => {
  const whole = (at: string) => announceLine(["npm run x", "npm run y"])(at) + endedLine(passed("npm run x"))(at) + endedLine(passed("npm run y"))(at);
  const r = startRun([{ stages: [{ append: whole }], result: exitFailed }, { stages: [{ append: whole }], result: passedResult }], TWO);
  assert.equal(exitCodeOf(await r.exit()), 0);
  const second = partsEvents(r.probe.ui.notified, 2);
  assert.ok(second[0]?.forecast === true, JSON.stringify(second[0]));
  assert.deepEqual(second[0]!.parts.map((p) => p.name), ["npm run x", "npm run y"]);
  assert.deepEqual(states(second.at(-1)!.parts), ["npm run x:Ended", "npm run y:Ended"]);
  assert.equal(second.at(-1)!.forecast, false);
});

test("(8) a suite that announces nothing and has no earlier run tells no parts and appends nothing", async () => {
  const r = startRun([passedResult], ONE);
  assert.equal(exitCodeOf(await r.exit()), 0);
  assert.deepEqual(partsEvents(r.probe.ui.notified), []);
  assert.equal(r.counts(), "");
});

test("(9) a stage's function receives the Clock's time", async () => {
  const g = gate();
  const r = startRun([{ stages: [{ append: announceLine(["npm run a"]) }, { append: startedLine("npm run a"), gate: g.wait }], result: passedResult }]);
  await r.suiteStarted();
  await r.linesWritten(1);
  r.held.advance(1234);
  g.open();
  await r.linesWritten(2);
  const lines = wholeParts(r.counts());
  assert.deepEqual(lines.slice(0, 2).map((l) => l.at), [iso(START), iso(START + 1234)]);
  assert.equal(exitCodeOf(await r.exit()), 0);
});

for (const ending of ["normal", "stop"] as const) {
  test(`(11) the cut-off line with the rewrite failing, ${ending === "normal" ? "on a normal end" : "by Stop task"}: no drop recorded, the file as it was, the ending unchanged`, async () => {
    const g = gate();
    const failing = (store: import("../src/services.ts").StoreShape) => ({ ...store, writeSuiteCounts: () => Effect.fail(new FileSystemError({ operation: "rename", path: "suite-1-counts.json", message: "refused" })) });
    const r = startRun(
      [{ stages: [{ append: (at) => announceLine(NAMES)(at) + startedLine("npm run a")(at) + startedLine("npm run b")(at) }, { append: cutOff, gate: g.wait }], result: ending === "normal" ? timedOut : "hang" }],
      { ...ONE, store: failing },
    );
    await r.suiteStarted();
    await r.linesWritten(3);
    await r.poll();
    await r.partsSeen(3);
    const polled = r.counts();
    const fragment = cutOff(iso(r.held.clock.currentTimeMillisUnsafe()));
    g.open();
    await until(() => r.counts() === polled + fragment, "the cut-off fragment in the counts file");
    const before = r.counts();
    if (ending === "stop") await r.stop();
    assert.equal(exitCodeOf(await r.exit()), ending === "normal" ? 0 : 130);
    assert.equal(r.counts(), before);
    assert.ok(!r.conversation().includes("cut-off last line was dropped"));
  });
}

for (const ending of ["normal", "stop"] as const) {
  test(`(16${ending === "stop" ? "b" : ""}) a whitespace tail of spaces, a tab and a carriage return, ${ending === "normal" ? "then the time limit" : "then Stop task"}: the file read whole afterwards, nothing dropped`, async () => {
    const g = gate();
    const r = startRun([{ stages: [{ append: (at) => announceLine(NAMES)(at) + endedLine(passed("npm run a"))(at) + startedLine("npm run b")(at) }, { append: "  \t\r", gate: g.wait }], result: ending === "normal" ? timedOut : "hang" }]);
    await r.suiteStarted();
    await r.linesWritten(3);
    await r.poll();
    await r.partsSeen(3);
    const polled = r.counts();
    g.open();
    // On the time limit the close may rewrite the tail at once; Stop task must land only once the tail is written.
    if (ending === "stop") {
      await until(() => r.counts() === polled + "  \t\r", "the whitespace tail in the counts file");
      await r.stop();
    }
    assert.equal(exitCodeOf(await r.exit()), ending === "normal" ? 0 : 130);
    const parts = partsOf(wholeParts(r.counts()));
    assert.deepEqual(states(parts), ["npm run a:Ended", "npm run b:Unfinished", "npm run c:NotRun"]);
    assert.deepEqual(partsEvents(r.probe.ui.notified, 1).at(-1)!.parts, parts);
    assert.ok(!r.conversation().includes("cut-off last line was dropped"));
    if (ending === "normal") {
      assert.deepEqual(r.record(1).reported, { _tag: "Reported", commands: [passed("npm run a")] });
      assert.deepEqual(r.record(1).parts, parts);
      assert.ok(r.probe.ui.notified.some((e) => e._tag === "SuiteCounted"));
    }
  });
}
