// Issue #261 (S31): the parts line, and the line of a dropped cut-off line, are written once on every exit of the suite
// phase: Stop task or the Stop answer of the suite question at any point after the close, and a store error there.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, test } from "node:test";
import { Effect } from "effect";
import { exitCodeOf } from "../src/program.ts";
import { describe, FileSystemError } from "../src/errors.ts";
import { haltRecord, suiteStoppedText, TRANSPORT_ANSWERS } from "../src/prompts.ts";
import type { StoreShape } from "../src/services.ts";
import { partsOf, SUITE_PARTS_POLL_MS } from "../src/testCounts.ts";
import { announceLine, endedLine, failingReads, gate, iso, ONE, partsEvents, passed, passedResult, releaseAll, START, startedLine, startRun, SUITE, timedOut, until, wholeParts, within } from "./suitePartsHarness.ts";

afterEach(() => releaseAll());

const NAMES = ["npm run a", "npm run b", "npm run c"] as const;
const countOf = (text: string, part: string): number => text.split(part).length - 1;
const PARTS_LINE = ", its parts: ";
const DROPPED = "cut-off last line was dropped";
type Held = "appendSuiteCounts" | "saveSuiteLog" | "readSuiteCounts" | "saveSuiteRecord";

/**
 * A store whose chosen call is held on a gate (`reached` resolving when it is reached) or fails: readSuiteCounts only for
 * its first call after saveSuiteLog, the read of what the command reported, never a poll's.
 */
const wrapped = (method: Held, mode: "hold" | "fail", g: ReturnType<typeof gate>, reached: () => void) => (store: StoreShape): StoreShape => {
  let logged = false;
  const chosen = (call: Held): boolean => call === method && (call !== "readSuiteCounts" || logged);
  const intercept = <A>(call: Held, effect: Effect.Effect<A, import("../src/services.ts").StoreError>) =>
    Effect.suspend(() => {
      if (!chosen(call)) return effect;
      if (call === "readSuiteCounts") logged = false;
      reached();
      if (mode === "fail") return Effect.fail(new FileSystemError({ operation: "write", path: call, message: "injected failure" }));
      return Effect.callback<void>((resume) => void g.wait().then(() => resume(Effect.void))).pipe(Effect.andThen(effect));
    });
  return {
    ...store,
    appendSuiteCounts: (n, text) => intercept("appendSuiteCounts", store.appendSuiteCounts(n, text)),
    saveSuiteLog: (n, text) => intercept("saveSuiteLog", store.saveSuiteLog(n, text)).pipe(Effect.tap(() => Effect.sync(() => (logged = true)))),
    readSuiteCounts: (n) => intercept("readSuiteCounts", store.readSuiteCounts(n)),
    saveSuiteRecord: (n, record) => intercept("saveSuiteRecord", store.saveSuiteRecord(n, record)),
  };
};
const reachedPromise = () => {
  let resolve = (): void => {};
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
};

const firstRun = (append: (at: string) => string) => [{ stages: [{ append }], result: timedOut }];
const agree = (r: ReturnType<typeof startRun>, n = 1) => assert.deepEqual(partsEvents(r.probe.ui.notified, n).at(-1)!.parts, partsOf(wholeParts(r.counts(n))));

for (const method of ["appendSuiteCounts", "saveSuiteLog", "readSuiteCounts", "saveSuiteRecord"] as const) {
  test(`(10) Stop task while ${method} is held: the parts line once, the counts file and the page agree, exit 130`, async () => {
    const g = gate();
    const reached = reachedPromise();
    const r = startRun(firstRun((at) => announceLine(NAMES)(at) + startedLine("npm run a")(at)), { ...ONE, store: wrapped(method, "hold", g, reached.resolve) });
    await r.suiteStarted();
    await within(`the held ${method}`, reached.promise);
    const { requested, done } = r.requestStop();
    await within("the stop request", requested);
    g.open();
    await within("the run's end after Stop task", done);
    assert.equal(exitCodeOf(await r.exit()), 130);
    assert.equal(countOf(r.conversation(), PARTS_LINE), 1, r.conversation());
    agree(r);
  });
}

test("(10b) the Stop answer of the suite question while suite run 3's log is held: the parts line once with its own label, the halt recorded, exit 1", async () => {
  const g = gate();
  const reached = reachedPromise();
  let logs = 0;
  const thirdLog = (store: StoreShape): StoreShape => ({
    ...store,
    saveSuiteLog: (n, text) =>
      Effect.suspend(() => {
        logs += 1;
        if (logs !== 3) return store.saveSuiteLog(n, text);
        reached.resolve();
        return Effect.callback<void>((resume) => void g.wait().then(() => resume(Effect.void))).pipe(Effect.andThen(store.saveSuiteLog(n, text)));
      }),
  });
  const lines = (at: string) => announceLine(NAMES)(at) + startedLine("npm run a")(at);
  const r = startRun([{ stages: [{ append: lines }], result: timedOut }, { stages: [{ append: lines }], result: timedOut }, { stages: [{ append: lines }], result: timedOut }], {
    ...ONE,
    store: thirdLog,
    answers: [{ beside: TRANSPORT_ANSWERS.stop, when: () => reached.promise }],
  });
  await r.suiteStarted(3);
  await within("suite run 3's held saveSuiteLog", reached.promise);
  const code = exitCodeOf(await r.exit());
  g.open();
  assert.equal(code, 1);
  const conversation = r.conversation();
  assert.ok(conversation.includes(haltRecord(suiteStoppedText(SUITE, 2, 2, "it ran longer than 40 minutes and was stopped"))), conversation);
  assert.equal(countOf(conversation, `Full test suite 3${PARTS_LINE}`), 1, conversation);
  agree(r, 3);
});

for (const method of ["saveSuiteLog", "saveSuiteRecord", "readSuiteCounts"] as const) {
  for (const cut of [false, true]) {
    test(`(17${cut ? "b" : ""}) ${method} fails${cut ? " after a cut-off last line" : ""}: the halt recorded, the parts line once, the page and the file agree`, async () => {
      const g = gate();
      const append = (at: string) =>
        announceLine(NAMES)(at) + endedLine(passed("npm run a"))(at) + startedLine("npm run b")(at) + (cut ? startedLine("npm run c")(at).slice(0, 12) : "");
      const r = startRun(firstRun(append), { ...ONE, store: wrapped(method, "fail", g, () => {}) });
      assert.equal(exitCodeOf(await r.exit()), 1);
      const conversation = r.conversation();
      assert.ok(conversation.includes(haltRecord(describe(new FileSystemError({ operation: "write", path: method, message: "injected failure" })))), conversation);
      assert.equal(countOf(conversation, PARTS_LINE), 1, conversation);
      assert.ok(conversation.includes(`${PARTS_LINE.trim()}`) && /its parts: [^\n]*\.\n\n/u.test(conversation), conversation);
      if (cut) {
        assert.equal(countOf(conversation, DROPPED), 1, conversation);
        assert.match(conversation, new RegExp(`${DROPPED}\\.\\n\\n`, "u"));
      }
      agree(r);
    });
  }
}

for (const [label, ending, unterminated] of [
  ["18", "normal", false],
  ["18b", "stop", false],
  ["18c", "normal", true],
  ["18d", "stop", true],
] as const) {
  test(`(${label}) the close's read fails${unterminated ? " after an unterminated last line" : ""}${ending === "stop" ? ", by Stop task" : ""}: the counts file left as the command wrote it, the parts closed from what was polled`, async () => {
    const reads = failingReads();
    const g = gate();
    const hold = gate();
    let armedInStage: boolean | null = null;
    const lastWritten = reachedPromise();
    const first = (at: string) => announceLine(NAMES)(at) + startedLine("npm run a")(at);
    const lastText = (at: string) => endedLine(passed("npm run a"))(at) + (unterminated ? startedLine("npm run b")(at).trimEnd() : "");
    const last = (at: string) => {
      reads.failNextReadSuiteCounts();
      return lastText(at);
    };
    // Ungated, so it runs right after the last writing stage, while the command is still held by `hold`.
    const acknowledge = () => {
      armedInStage = reads.armed();
      lastWritten.resolve();
      return "";
    };
    const r = startRun(
      [{ stages: [{ append: first }, { append: last, gate: g.wait }, { append: acknowledge }, { append: () => "", gate: hold.wait }], result: ending === "normal" ? timedOut : "hang" }],
      {
        ...ONE,
        store: reads.store,
      },
    );
    await r.suiteStarted();
    await r.linesWritten(2);
    await r.poll();
    await r.partsSeen(2);
    // The held Clock moved only by the one poll.
    const T = START + SUITE_PARTS_POLL_MS;
    const expected = first(iso(START)) + lastText(iso(T));
    const t = iso(T);
    if (ending === "normal") {
      g.open();
      hold.open();
      assert.equal(exitCodeOf(await r.exit()), 0);
      assert.equal(armedInStage, true);
    } else {
      // The command is held after its last bytes by the following stage's gate; Stop task lands once they are written.
      g.open();
      await within("the last writing stage's bytes", lastWritten.promise);
      assert.equal(r.counts(), expected);
      assert.equal(reads.armed(), true);
      const { requested, done } = r.requestStop();
      await within("the stop request", requested);
      hold.open();
      await within("the run's end after Stop task", done);
      assert.equal(exitCodeOf(await r.exit()), 130);
    }
    assert.equal(r.counts(), expected);
    const parts = partsEvents(r.probe.ui.notified, 1).at(-1)!.parts;
    assert.deepEqual(parts.map((p) => `${p.name}:${p.state._tag}`), ["npm run a:Unfinished", "npm run b:NotRun", "npm run c:NotRun"]);
    const a = parts[0]!.state;
    assert.ok(a._tag === "Unfinished" && a.endedAt === t, JSON.stringify(a));
    const conversation = r.conversation();
    assert.equal(countOf(conversation, PARTS_LINE), 1, conversation);
    assert.ok(!conversation.includes(DROPPED), conversation);
  });
}

// Issue #261 (S65): the harness's removing stage really deletes the counts file, so scenarios 19 and 19b test an absent file.
test("(19-fixture) the staged suite's removing stage deletes the counts file", async () => {
  const removeGate = gate();
  const hold = gate();
  const r = startRun([{ stages: [{ append: announceLine(NAMES) }, { append: "", remove: true, gate: removeGate.wait }, { append: () => "", gate: hold.wait }], result: "hang" }]);
  await r.suiteStarted();
  await r.linesWritten(1);
  removeGate.open();
  await until(() => !fs.existsSync(path.join(r.probe.dir, "suite-1-counts.json")), "the counts file removed");
  await r.stop();
});

for (const [label, ending] of [
  ["19", "normal"],
  ["19b", "stop"],
] as const) {
  test(`(${label}) the counts file removed after its announcement was read${ending === "stop" ? ", by Stop task" : ""}: it stays absent, the parts closed from what was polled`, async () => {
    const removeGate = gate();
    const hold = gate();
    const first = (at: string) => announceLine(NAMES)(at) + startedLine("npm run a")(at);
    const file = (): string => path.join(r.probe.dir, "suite-1-counts.json");
    const r = startRun([
      ending === "normal"
        ? { stages: [{ append: first }, { append: "", remove: true, gate: removeGate.wait }], result: timedOut }
        : { stages: [{ append: first }, { append: "", remove: true, gate: removeGate.wait }, { append: () => "", gate: hold.wait }], result: "hang" },
    ]);
    await r.suiteStarted();
    await r.linesWritten(2);
    await r.poll();
    await r.partsSeen(1);
    assert.equal(partsEvents(r.probe.ui.notified, 1).at(-1)!.parts[0]!.state._tag, "Running");
    const T = iso(START + SUITE_PARTS_POLL_MS);
    removeGate.open();
    if (ending === "normal") {
      assert.equal(exitCodeOf(await r.exit()), 0);
    } else {
      await until(() => !fs.existsSync(file()), "the counts file removed");
      const { requested, done } = r.requestStop();
      await within("the stop request", requested);
      await within("the run's end after Stop task", done);
      assert.equal(exitCodeOf(await r.exit()), 130);
    }
    assert.equal(fs.existsSync(file()), false, "the close recreated the counts file");
    const parts = partsEvents(r.probe.ui.notified, 1).at(-1)!.parts;
    assert.deepEqual(parts.map((p) => `${p.name}:${p.state._tag}`), ["npm run a:Unfinished", "npm run b:NotRun", "npm run c:NotRun"]);
    const a = parts[0]!.state;
    assert.ok(a._tag === "Unfinished" && a.endedAt === T, JSON.stringify(a));
    if (ending === "normal") assert.deepEqual(r.record(1).parts, parts);
    const conversation = r.conversation();
    assert.equal(countOf(conversation, PARTS_LINE), 1, conversation);
    assert.match(conversation, /its parts: [^\n]*\.\n\n/u);
    assert.ok(!conversation.includes(DROPPED), conversation);
  });
}

test("(19c) a suite that never writes its counts file leaves none and tells the page no parts", async () => {
  const r = startRun([{ stages: [], result: passedResult }]);
  assert.equal(exitCodeOf(await r.exit()), 0);
  assert.equal(fs.existsSync(path.join(r.probe.dir, "suite-1-counts.json")), false);
  assert.equal(partsEvents(r.probe.ui.notified).length, 0);
});
