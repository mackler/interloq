/**
 * nearestWithin and nearPassage of src/nearPassage.ts against a brute-force reference (issue #297): the least
 * Levenshtein distance of the normalized passage to every non-empty substring of the normalized text that neither begins
 * nor ends with a space; and the boundary of the allowance, cases on both sides of it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { allowedEdits, nearestWithin, nearPassage, normalizedSpace } from "../src/nearPassage.ts";

const levenshtein = (a: string, b: string): number => {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1), prev[j]! + 1, cur[j - 1]! + 1);
    prev = cur;
  }
  return prev[b.length]!;
};

const referenceMinimum = (passage: string, text: string): number => {
  const p = normalizedSpace(passage);
  const t = normalizedSpace(text);
  let best = Number.POSITIVE_INFINITY;
  for (let s = 0; s < t.length; s++) {
    if (t[s] === " ") continue;
    for (let e = s + 1; e <= t.length; e++) if (t[e - 1] !== " ") best = Math.min(best, levenshtein(p, t.slice(s, e)));
  }
  return best;
};

const over = (chars: string, max: number, min = 0) => fc.array(fc.constantFrom(...chars.split("")), { minLength: min, maxLength: max }).map((cs) => cs.join(""));

test("nearestWithin agrees with the brute-force reference", () => {
  fc.assert(
    fc.property(over("ab ", 15, 1), over("ab ", 40), fc.integer({ min: 0, max: 4 }), (passage, text, limit) => {
      fc.pre(normalizedSpace(passage) !== "");
      const reference = referenceMinimum(passage, text);
      const found = nearestWithin(passage, text, limit);
      if (reference > limit) return assert.equal(found, null);
      assert.notEqual(found, null);
      assert.equal(found!.edits, reference);
      assert.ok(normalizedSpace(text).includes(found!.text));
      assert.ok(found!.text.length > 0 && !found!.text.startsWith(" ") && !found!.text.endsWith(" "));
      assert.equal(levenshtein(normalizedSpace(passage), found!.text), found!.edits);
    }),
    { numRuns: 300 },
  );
});

const edited = (passage: string, edits: readonly Readonly<{ at: number; kind: number; ch: string }>[]): string =>
  edits.reduce((p, e) => {
    const i = e.at % (p.length + 1);
    return e.kind === 0 ? p.slice(0, i) + e.ch + p.slice(i) : e.kind === 1 ? p.slice(0, i) + p.slice(i + 1) : p.slice(0, i) + e.ch + p.slice(i + 1);
  }, passage);

test("nearPassage is exact, none beyond the allowance and near within it", () => {
  const cases = over("abc ", 80, 30).chain((text) =>
    fc.record({
      text: fc.constant(text),
      start: fc.nat({ max: text.length - 20 }),
      length: fc.integer({ min: 20, max: 45 }),
      edits: fc.array(fc.record({ at: fc.nat(), kind: fc.integer({ min: 0, max: 2 }), ch: fc.constantFrom("a", "b", "c", " ") }), { maxLength: 4 }),
    }),
  );
  fc.assert(
    fc.property(cases, ({ text, start, length, edits }) => {
      const taken = text.slice(start, start + length);
      const passage = edited(taken, edits.slice(0, allowedEdits(taken) + 2));
      fc.pre(normalizedSpace(passage) !== "");
      const found = nearPassage(passage, [text]);
      if (normalizedSpace(text).includes(normalizedSpace(passage))) return assert.deepEqual(found, { kind: "exact" });
      const reference = referenceMinimum(passage, text);
      if (reference > allowedEdits(passage)) return assert.deepEqual(found, { kind: "none" });
      assert.equal(found.kind, "near");
      if (found.kind === "near") assert.equal(found.edits, reference);
    }),
    { numRuns: 50 },
  );
});
