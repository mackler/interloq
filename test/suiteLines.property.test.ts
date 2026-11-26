// Issue #261 (S1): properties of the counts file's lines: read back as written, cut anywhere, closed, closed in the file,
// and reported.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Option, Result } from "effect";
import fc from "fast-check";
import {
  closedParts,
  closingWrite,
  type CommandReport,
  encodeSuiteLine,
  partsOf,
  readSuiteLines,
  SUITE_LINE_VERSION,
  type SuiteLine,
  type SuitePart,
  type SuitePartState,
  suiteReportedOf,
} from "../src/testCounts.ts";
import { linesOf } from "./suiteLinesHelpers.ts";

const RUNS = { numRuns: 200, seed: 20261126 };
const arbAt = fc.date({ min: new Date("2000-01-01T00:00:00Z"), max: new Date("2100-01-01T00:00:00Z"), noInvalidDate: true }).map((d) => d.toISOString());
const arbCount = fc.nat({ max: 10_000 });
const arbReport = (name: string): fc.Arbitrary<CommandReport> =>
  fc.oneof(
    fc.record({
      _tag: fc.constant("Counted" as const),
      name: fc.constant(name),
      outcome: fc.constantFrom("passed" as const, "failed" as const),
      scope: fc.constantFrom("whole" as const, "selection" as const),
      counts: fc.record({ passed: arbCount, failed: arbCount, skipped: arbCount }, { noNullPrototype: true }),
    }, { noNullPrototype: true }),
    fc.record({ _tag: fc.constant("Uncounted" as const), name: fc.constant(name), outcome: fc.constantFrom("passed" as const, "failed" as const) }, { noNullPrototype: true }),
  );

type Plan = "none" | "start" | "startEnd" | "end";
type Generated = Readonly<{ names: readonly [string, ...string[]]; lines: readonly [SuiteLine, ...SuiteLine[]]; expected: readonly SuitePart[] }>;

/** A valid sequence: the announcement, then each part's start and end in any interleaving, with the parts they give. */
const arbSequence: fc.Arbitrary<Generated> = fc
  .uniqueArray(fc.constantFrom("npm run check", "npm run test:unit", "npm run test:cli", "npm run test:web", "npm run build", "e2e"), { minLength: 1, maxLength: 6 })
  .chain((names) =>
    fc
      .tuple(
        fc.tuple(...names.map((name) => fc.tuple(fc.constantFrom<Plan>("none", "start", "startEnd", "end"), arbReport(name), arbAt, arbAt))),
        arbAt,
      )
      .chain(([plans, announcedAt]) => {
        const ops = plans.flatMap(([plan], i) => (plan === "none" ? [] : plan === "startEnd" ? [i, i] : [i]));
        return fc.shuffledSubarray(ops, { minLength: ops.length, maxLength: ops.length }).map((order) => {
          const seen = new Map<number, number>();
          const events = order.map((i): SuiteLine => {
            const k = seen.get(i) ?? 0;
            seen.set(i, k + 1);
            const [plan, report, startAt, endAt] = plans[i]!;
            return plan === "end" || k === 1 ? { kind: "ended", report, at: endAt } : { kind: "started", name: names[i]!, at: startAt };
          });
          const expected = names.map((name, i): SuitePart => {
            const [plan, report, startAt, endAt] = plans[i]!;
            const state: SuitePartState =
              plan === "none"
                ? { _tag: "NotStarted" }
                : plan === "start"
                  ? { _tag: "Running", startedAt: startAt }
                  : { _tag: "Ended", startedAt: plan === "startEnd" ? startAt : null, endedAt: endAt, report };
            return { name, state };
          });
          const first = names as unknown as readonly [string, ...string[]];
          return { names: first, lines: [{ kind: "parts", version: SUITE_LINE_VERSION, names: first, at: announcedAt }, ...events] as const, expected };
        });
      }),
  );
const textOf = (lines: readonly SuiteLine[]): string => lines.map(encodeSuiteLine).join("");

test("a valid sequence reads back as written, and its parts are the fold of its events", () => {
  fc.assert(fc.property(arbSequence, (g) => {
    const lines = linesOf(textOf(g.lines), true);
    assert.deepEqual(lines, g.lines);
    assert.deepEqual(partsOf(lines), g.expected);
  }), RUNS);
});

test("a cut anywhere reads, with complete lines alone, exactly the lines it holds", () => {
  fc.assert(fc.property(arbSequence, fc.nat(), (g, n) => {
    // Built here, not by encodeSuiteLine, so the property does not take the writer's word for what a line is.
    const serialized = g.lines.map((line) => `${JSON.stringify(line)}\n`);
    const text = serialized.join("");
    const at = n % (text.length + 1);
    const cut = text.slice(0, at);
    const ends = serialized.reduce<number[]>((acc, line) => [...acc, (acc.at(-1) ?? 0) + line.length], []);
    const expected = g.lines.filter((_, i) => ends[i]! <= at);
    const read = readSuiteLines(cut, false);
    assert.ok(Result.isSuccess(read), JSON.stringify(cut));
    if (expected.length === 0) assert.ok(Option.isNone(read.success), JSON.stringify(cut));
    else assert.deepEqual(linesOf(cut, false), expected);
  }), RUNS);
});

test("closedParts leaves no part running or unstarted, keeps every ended part and fails none", () => {
  fc.assert(fc.property(arbSequence, arbAt, (g, at) => {
    const { parts } = closedParts(g.expected, at);
    parts.forEach((part, i) => {
      assert.ok(part.state._tag !== "Running" && part.state._tag !== "NotStarted");
      if (g.expected[i]!.state._tag === "Ended") assert.deepEqual(part, g.expected[i]);
      else assert.ok(part.state._tag === "Unfinished" || part.state._tag === "NotRun");
    });
  }), RUNS);
});

const arbTail = fc.oneof(fc.constant(""), fc.array(fc.constantFrom(" ", "\t", "\r"), { minLength: 1, maxLength: 5 }).map((cs) => cs.join("")));

test("the closing write, applied, gives a file the whole read accepts whose parts are the closed parts, dropping nothing", () => {
  fc.assert(fc.property(arbSequence, arbTail, arbAt, (g, tail, at) => {
    const text = textOf(g.lines) + tail;
    const closed = closedParts(partsOf(g.lines), at);
    const write = closingWrite(text, closed.lines);
    const after = write._tag === "Append" ? text + write.text : write._tag === "Rewrite" ? write.text : text;
    if (write._tag === "Rewrite") assert.equal(write.droppedFragment, false);
    assert.deepEqual(partsOf(linesOf(after, true)), closed.parts);
  }), RUNS);
});

test("an announced file reports exactly its ended parts in announcement order, or nothing where none ended", () => {
  fc.assert(fc.property(arbSequence, (g) => {
    const ended = g.expected.flatMap((p) => (p.state._tag === "Ended" ? [p.state.report] : []));
    const reported = suiteReportedOf(Option.some(textOf(g.lines)));
    assert.deepEqual(reported, ended.length === 0 ? { _tag: "NotReported" } : { _tag: "Reported", commands: ended });
  }), RUNS);
});
