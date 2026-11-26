// Issue #261 (S31): the parts line, and the line of a dropped cut-off line, are written once on every exit of the suite
// phase: Stop task or the Stop answer of the suite question at any point after the close, and a store error there.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import { exitCodeOf } from "../src/program.ts";
import { describe, FileSystemError } from "../src/errors.ts";
import { haltRecord, suiteStoppedText, TRANSPORT_ANSWERS } from "../src/prompts.ts";
import type { StoreShape } from "../src/services.ts";
import { partsOf } from "../src/testCounts.ts";
import { announceLine, endedLine, gate, ONE, partsEvents, passed, startedLine, startRun, SUITE, timedOut, wholeParts } from "./suitePartsHarness.ts";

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
    await reached.promise;
    const stopping = r.stop();
    await new Promise((res) => setTimeout(res, 30));
    g.open();
    await stopping;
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
