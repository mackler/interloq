import assert from "node:assert/strict";
import { test } from "node:test";
import { closestText, CLOSEST_RUNS_NAMED } from "../src/closestText.ts";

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
