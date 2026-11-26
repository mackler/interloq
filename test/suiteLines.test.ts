// Issue #261 (S1): the counts file as lines, by example: the encoder, the reader, the transitions, the close, the closing
// write and the times.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Option, Result, Schema } from "effect";
import {
  appliedLine,
  closedParts,
  closingWrite,
  type CommandReport,
  encodeSuiteLine,
  partsOf,
  readSuiteLines,
  SUITE_LINE_VERSION,
  type SuiteLine,
  SuiteLineSchema,
  type SuitePart,
  type SuitePartState,
  SuitePartSchema,
} from "../src/testCounts.ts";
import { linesOf } from "./suiteLinesHelpers.ts";

const T0 = "2026-11-26T10:00:00.000Z";
const T1 = "2026-11-26T10:00:01.000Z";
const T2 = "2026-11-26T10:00:02.000Z";
const T3 = "2026-11-26T10:00:03.000Z";
const passed = (name: string, n = 3): CommandReport => ({ _tag: "Counted", name, outcome: "passed", scope: "whole", counts: { passed: n, failed: 0, skipped: 0 } });

const announce = (names: readonly [string, ...string[]], at = T0): SuiteLine => ({ kind: "parts", version: SUITE_LINE_VERSION, names, at });
const started = (name: string, at = T1): SuiteLine => ({ kind: "started", name, at });
const ended = (report: CommandReport, at = T2): SuiteLine => ({ kind: "ended", report, at });
const closed = (name: string, state: "unfinished" | "notRun", at = T3): SuiteLine => ({ kind: "closed", name, state, at });
const textOf = (lines: readonly SuiteLine[]): string => lines.map(encodeSuiteLine).join("");

const refusal = (text: string, whole = true): string => {
  const read = readSuiteLines(text, whole);
  assert.ok(Result.isFailure(read), `expected a refusal of ${JSON.stringify(text)}`);
  assert.ok(read.failure.length > 0);
  return read.failure;
};

const ALL_KINDS: readonly SuiteLine[] = [announce(["a", "b"]), started("a"), ended(passed("a")), closed("b", "notRun"), closed("a", "unfinished")];

test("encodeSuiteLine writes compact JSON and one newline, and decodes back to the line", () => {
  for (const line of ALL_KINDS) {
    assert.equal(encodeSuiteLine(line), `${JSON.stringify(line)}\n`);
    assert.deepEqual(Schema.decodeUnknownSync(SuiteLineSchema)(JSON.parse(encodeSuiteLine(line))), line);
  }
});

test("the reader gives the lines in file order, a trailing fragment read only by the whole read", () => {
  const lines = [announce(["a", "b"]), started("a"), ended(passed("a"))];
  assert.deepEqual(linesOf(textOf(lines), false), lines);
  const fragment = JSON.stringify(started("b"));
  assert.deepEqual(linesOf(textOf(lines) + fragment, false), lines);
  assert.deepEqual(linesOf(textOf(lines) + fragment, true), [...lines, started("b")]);
  const cut = textOf(lines) + fragment.slice(0, 10);
  assert.deepEqual(linesOf(cut, false), lines);
  refusal(cut, true);
  assert.deepEqual(linesOf(`${textOf(lines)}  \t\r`, true), lines);
});

test("no announcement is none: an empty file, a prefix of no complete line, the legacy file", () => {
  for (const text of ["", encodeSuiteLine(announce(["a"])).slice(0, 12), '{\n  "version": 2,\n  "commands": []\n}\n']) {
    const read = readSuiteLines(text, false);
    assert.ok(Result.isSuccess(read) && Option.isNone(read.success), JSON.stringify(text));
  }
});

test("the reader refuses a line without its time, an excess property, a second announcement, a duplicate and an unannounced name", () => {
  const head = encodeSuiteLine(announce(["a", "b"]));
  refusal(`${head}${JSON.stringify({ kind: "started", name: "a" })}\n`);
  refusal(`${head}${JSON.stringify({ ...started("a"), extra: 1 })}\n`);
  refusal(head + encodeSuiteLine(announce(["a"])));
  refusal(encodeSuiteLine(announce(["a", "a"])));
  refusal(head + encodeSuiteLine(started("c")));
});

const EVENTS = { started: started("a", T2), ended: ended(passed("a"), T2), unfinished: closed("a", "unfinished", T2), notRun: closed("a", "notRun", T2) } as const;
const TO_STATE: Readonly<Record<SuitePartState["_tag"], readonly SuiteLine[]>> = {
  NotStarted: [],
  Running: [started("a", T1)],
  Ended: [started("a", T1), ended(passed("a"), T1)],
  Unfinished: [started("a", T1), closed("a", "unfinished", T1)],
  NotRun: [closed("a", "notRun", T1)],
};
const ALLOWED: ReadonlySet<string> = new Set(["NotStarted/started", "NotStarted/ended", "Running/ended", "Running/unfinished", "NotStarted/notRun"]);
const EXPECTED: Readonly<Record<string, SuitePartState>> = {
  "NotStarted/started": { _tag: "Running", startedAt: T2 },
  "NotStarted/ended": { _tag: "Ended", startedAt: null, endedAt: T2, report: passed("a") },
  "Running/ended": { _tag: "Ended", startedAt: T1, endedAt: T2, report: passed("a") },
  "Running/unfinished": { _tag: "Unfinished", startedAt: T1, endedAt: T2 },
  "NotStarted/notRun": { _tag: "NotRun" },
};

test("every part state crossed with every event: five pairs allowed, fifteen refused", () => {
  for (const [state, prefix] of Object.entries(TO_STATE)) {
    for (const [event, line] of Object.entries(EVENTS)) {
      const key = `${state}/${event}`;
      const text = textOf([announce(["a"]), ...prefix, line]);
      if (ALLOWED.has(key)) {
        const lines = linesOf(text, true);
        assert.deepEqual(appliedLine(partsOf(lines.slice(0, -1)), line), [{ name: "a", state: EXPECTED[key] }], key);
        assert.deepEqual(partsOf(lines), [{ name: "a", state: EXPECTED[key] }], key);
      } else refusal(text);
    }
  }
});

test("closedParts on an early end: the ended part kept, the running one unfinished, the unstarted one not run, none failed", () => {
  const parts = partsOf(linesOf(textOf([announce(["a", "b", "c"]), started("a"), ended(passed("a")), started("b")]), true));
  const result = closedParts(parts, T3);
  const expected: readonly SuitePart[] = [
    { name: "a", state: { _tag: "Ended", startedAt: T1, endedAt: T2, report: passed("a") } },
    { name: "b", state: { _tag: "Unfinished", startedAt: T1, endedAt: T3 } },
    { name: "c", state: { _tag: "NotRun" } },
  ];
  assert.deepEqual(result.parts, expected);
  assert.deepEqual(result.lines, [closed("b", "unfinished"), closed("c", "notRun")]);
});

test("closingWrite: each of its five cases", () => {
  const base = textOf([announce(["a", "b"]), started("a")]);
  const lines = [closed("a", "unfinished"), closed("b", "notRun")];
  const added = textOf(lines);
  assert.deepEqual(closingWrite(base, lines), { _tag: "Append", text: added });
  assert.deepEqual(closingWrite(base, []), { _tag: "Nothing" });
  assert.deepEqual(closingWrite(`${base} \t\r`, lines), { _tag: "Rewrite", text: base + added, droppedFragment: false });
  assert.deepEqual(closingWrite(`${base} \t`, []), { _tag: "Nothing" });
  const head = encodeSuiteLine(announce(["a", "b"]));
  const valid = JSON.stringify(started("a"));
  assert.deepEqual(closingWrite(head + valid, lines), { _tag: "Append", text: `\n${added}` });
  assert.deepEqual(closingWrite(head + valid.slice(0, 9), [closed("a", "notRun"), closed("b", "notRun")]), {
    _tag: "Rewrite",
    text: head + textOf([closed("a", "notRun"), closed("b", "notRun")]),
    droppedFragment: true,
  });
  assert.deepEqual(closingWrite(`${head}not json\n{"kind"`, lines), { _tag: "Nothing" });
});

const BAD_TIMES = [
  "2026-13-01T00:00:00Z",
  "2026-02-30T00:00:00Z",
  "2026-02-29T00:00:00Z",
  "2026-11-26T24:00:00Z",
  "2026-11-26T12:60:00Z",
  "2026-11-26T12:00:60Z",
  "2026-11-26T12:00:00+24:00",
  "2026-11-26T12:00:00+05:60",
];
const GOOD_TIMES = ["2028-02-29T23:59:59.999+05:30", new Date(Date.UTC(2026, 10, 26, 8, 1, 2, 3)).toISOString()];

test("a time that is not a real instant is refused in every line and every persisted state; real ones are accepted", () => {
  const decodeLine = Schema.decodeUnknownResult(SuiteLineSchema);
  const decodePart = Schema.decodeUnknownResult(SuitePartSchema);
  const forms = (at: string): readonly unknown[] => [announce(["a"], at), started("a", at), ended(passed("a"), at), closed("a", "notRun", at)];
  const states = (at: string): readonly unknown[] => [
    { name: "a", state: { _tag: "Running", startedAt: at } },
    { name: "a", state: { _tag: "Ended", startedAt: at, endedAt: at, report: passed("a") } },
    { name: "a", state: { _tag: "Unfinished", startedAt: at, endedAt: at } },
  ];
  for (const at of BAD_TIMES) {
    for (const line of forms(at)) assert.ok(Result.isFailure(decodeLine(line)), `${at} in ${JSON.stringify(line)}`);
    for (const part of states(at)) assert.ok(Result.isFailure(decodePart(part)), `${at} in ${JSON.stringify(part)}`);
  }
  for (const at of GOOD_TIMES) {
    for (const line of forms(at)) assert.ok(Result.isSuccess(decodeLine(line)), at);
    for (const part of states(at)) assert.ok(Result.isSuccess(decodePart(part)), at);
  }
});
