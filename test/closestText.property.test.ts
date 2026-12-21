import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { closestText, runLcs, seaweedExits } from "../src/closestText.ts";
import { referenceClosest } from "./closestTextReference.ts";

// Issue #286: the closest text agrees with a brute-force reference over every run of every text, with no length bound.

const word = fc.constantFrom("a", "b", "c", "d", "e", "f");
const space = fc.constantFrom(" ", "  ", "\n", " \n\t");
const textOf = (words: readonly string[], spaces: readonly string[]): string => words.map((w, i) => (i === 0 ? w : `${spaces[i % spaces.length]}${w}`)).join("");
const textArb = fc.tuple(fc.array(word, { maxLength: 10 }), fc.array(space, { minLength: 1, maxLength: 3 })).map(([w, s]) => textOf(w, s));

test("closestText names exactly the reference's runs, each verbatim from one text", () => {
  fc.assert(
    fc.property(fc.array(word, { minLength: 1, maxLength: 7 }), fc.array(textArb, { maxLength: 4 }), (passageWords, texts) => {
      const passage = passageWords.join(" ");
      const reference = referenceClosest(passage, texts);
      const result = closestText(passage, texts);
      if (reference.runs.length === 0) assert.deepEqual(result, { kind: "none" });
      else {
        assert.equal(result.kind, "close");
        if (result.kind !== "close") return;
        assert.deepEqual([...result.runs], [...reference.runs]);
        assert.ok(result.runs.length <= 3);
        for (const run of result.runs) assert.ok(texts.some((t) => t.includes(run)));
      }
      assert.equal(result.kind === "none", reference.min === null || 2 * reference.min > passageWords.length);
    }),
    { numRuns: 400 },
  );
});

// Code review 1 of the run of 20 Dec 2026 of issue #267 (W1-R1-1): one seaweed combing gives the LCS of the passage and
// every run of the text.
const lcs = (a: readonly string[], b: readonly string[]): number => {
  let row = new Array<number>(b.length + 1).fill(0);
  for (const x of a) {
    const next = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) next[j] = x === b[j - 1] ? row[j - 1]! + 1 : Math.max(row[j]!, next[j - 1]!);
    row = next;
  }
  return row[b.length]!;
};
const small = fc.constantFrom("a", "b", "c");

test("property: runLcs over seaweedExits equals the dynamic-programming LCS of the passage and every run", () => {
  fc.assert(
    fc.property(fc.array(small, { maxLength: 8 }), fc.array(small, { maxLength: 12 }), (wanted, words) => {
      const exits = seaweedExits(wanted, words);
      for (let i = 0; i <= words.length; i++)
        for (let j = i; j <= words.length; j++) assert.equal(runLcs(exits, i, j), lcs(wanted, words.slice(i, j)), `[${i}, ${j})`);
    }),
    { numRuns: 500 },
  );
});
