import assert from "node:assert/strict";
import { test } from "node:test";
import { closestText, CLOSEST_RUNS_NAMED } from "../src/closestText.ts";
import { LONG_CLOSEST_RUN, LONG_FIELD, LONG_PASSAGE, CLOSEST_TEXT_CPU_LIMIT_MS, measured } from "./longPassageFixture.ts";

// Issue #286: the closest text of a returned document to a passage Claude Code quoted and the check did not find.

test("the misquote of run #285 names both runs at distance 1, in document order", () => {
  const context = "Interloq copies the whole diff of the change (the list of every line the execution added or removed, kept in the file `changes.diff`).";
  const passage = "the diff of the change (the list of every line the execution added or removed, kept in the file";
  assert.deepEqual(closestText(passage, [context]), {
    kind: "close",
    runs: ["the whole diff of the change (the list of every line the execution added or removed, kept in the file", "diff of the change (the list of every line the execution added or removed, kept in the file"],
  });
});

test("equally close runs in several texts: the first three in document order", () => {
  assert.equal(CLOSEST_RUNS_NAMED, 3);
  assert.deepEqual(closestText("p q r s t", ["p q r s", "q r s t", "p q r t", "p q s t"]), { kind: "close", runs: ["p q r s", "q r s t", "p q r t"] });
});

test("two runs at distance 1 in one text: the earlier start first", () => {
  assert.deepEqual(closestText("a b c d e", ["a b c d zz a b c e"]), { kind: "close", runs: ["a b c d", "a b c e"] });
});

test("a run broken across lines is named as the field holds it", () => {
  assert.deepEqual(closestText("a b c d e", ["a b\n  c d"]), { kind: "close", runs: ["a b\n  c d"] });
});

test("a passage resembling nothing names none", () => {
  assert.deepEqual(closestText("one two three", ["four five six"]), { kind: "none" });
});

test("a closest run at half the passage's words is named; one beyond it is not", () => {
  assert.deepEqual(closestText("a b c d", ["a b x y"]), { kind: "close", runs: ["a b"] });
  assert.deepEqual(closestText("a b c d", ["a x y z"]), { kind: "none" });
});

test("a blank passage names none", () => {
  assert.deepEqual(closestText("  ", ["a b"]), { kind: "none" });
});

// Code review 1 of issue #286 (W1-R1-1, W1-R1-1-1, W1-R1-2-1): a large document's candidates never overflow the stack.
const ws = (count: number): string[] => Array.from({ length: count }, (_, i) => `w${i}`);
const cycleField = (words: number, period: number): string => Array.from({ length: words }, (_, i) => `w${i % period}`).join(" ");

test("(7) a 5,000-word field and a 30-word passage name the closest run", () => {
  const passage = [...ws(29), "fresh"].join(" ");
  let r!: ReturnType<typeof closestText>;
  assert.doesNotThrow(() => { r = closestText(passage, [cycleField(5000, 30)]); });
  assert.equal(r.kind, "close");
  assert.equal(r.kind === "close" ? r.runs[0] : null, ws(29).join(" "));
});

test("(8) one field of 6,500 equal words", () => {
  const passage = [...Array<string>(19).fill("a"), "b"].join(" ");
  let r!: ReturnType<typeof closestText>;
  assert.doesNotThrow(() => { r = closestText(passage, [Array<string>(6500).fill("a").join(" ")]); });
  assert.equal(r.kind, "close");
  assert.equal(r.kind === "close" ? r.runs[0] : null, Array<string>(19).fill("a").join(" "));
});

test("(9) 650 fields of 30 equal words", () => {
  const passage = [...Array<string>(19).fill("a"), "b"].join(" ");
  let r!: ReturnType<typeof closestText>;
  assert.doesNotThrow(() => { r = closestText(passage, Array.from({ length: 650 }, () => Array<string>(30).fill("a").join(" "))); });
  assert.equal(r.kind, "close");
  assert.ok(r.kind === "close" && r.runs[0] === Array<string>(19).fill("a").join(" ") && r.runs.length <= 3);
});

test("(10) a large field sharing no word names none", () => {
  let r!: ReturnType<typeof closestText>;
  assert.doesNotThrow(() => { r = closestText(ws(20).join(" "), ["x ".repeat(7000)]); });
  assert.deepEqual(r, { kind: "none" });
});

// Code review 1 of the run of 20 Dec 2026 of issue #267 (W1-R1-1): the search costs O(words × passage words), so a long
// dropped passage over a long field no longer holds the server for seconds.
// W2-R1-5-1: a warm search, the least of five calls after one warm-up, so a burst of load does not fail it.
test("(11) a long passage over a long field: closestText alone returns within its bound of processor time and names the closest run", () => {
  const { first, leastMs } = measured(() => closestText(LONG_PASSAGE, [LONG_FIELD]), 5);
  assert.deepEqual(first, { kind: "close", runs: [LONG_CLOSEST_RUN] });
  assert.ok(leastMs < CLOSEST_TEXT_CPU_LIMIT_MS, `closestText took ${Math.round(leastMs)} ms`);
});
