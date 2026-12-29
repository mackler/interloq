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

// The least distance of the normalized passage to a substring of the normalized text whose length differs from the
// passage's by at most `slack`, neither beginning nor ending with a space. A substring whose length differs by more than
// `slack` is more than `slack` edits away, so this equals referenceMinimum whenever that minimum is at most `slack`; the
// boundary property's distances are at most allowedEdits + 2, below the slack it passes.
const boundedReferenceMinimum = (passage: string, text: string, slack: number): number => {
  const p = normalizedSpace(passage);
  const t = normalizedSpace(text);
  let best = Number.POSITIVE_INFINITY;
  for (let s = 0; s < t.length; s++) {
    if (t[s] === " ") continue;
    for (let e = Math.max(s + 1, s + p.length - slack); e <= Math.min(t.length, s + p.length + slack); e++) if (t[e - 1] !== " ") best = Math.min(best, levenshtein(p, t.slice(s, e)));
  }
  return best;
};

// One case of the boundary property: a slice of the base text of exactly `length` characters, with `kSeed` (taken
// modulo allowedEdits + 3) of its characters substituted at distinct positions by characters the base text never holds,
// so that the least distance to any substring is that count.
type BoundaryCase = Readonly<{ raw: string; startSeed: number; length: number; kSeed: number; posSeed: number; subs: readonly string[] }>;
type Built = Readonly<{ text: string; passage: string; k: number }>;
const built = (c: BoundaryCase): Built | null => {
  const t = normalizedSpace(c.raw);
  if (t.length < 60) return null;
  const start = c.startSeed % (t.length - c.length + 1);
  const taken = t.slice(start, start + c.length);
  if (taken.startsWith(" ") || taken.endsWith(" ")) return null;
  const k = c.kSeed % (allowedEdits(taken) + 3);
  const step = Math.floor(c.length / 5);
  const positions = new Set(Array.from({ length: k }, (_, i) => (c.posSeed + i * step) % c.length));
  const passage = taken.split("").map((ch, i) => (positions.has(i) ? c.subs[[...positions].indexOf(i) % c.subs.length]! : ch)).join("");
  return { text: t, passage, k };
};
const FIXED_BASE = "abcab".repeat(20);
const boundaryExamples: [BoundaryCase][] = [19, 20, 39, 40, 41].flatMap((length) => {
  const allowance = Math.floor(length / 20);
  return [allowance, allowance + 1].map((kSeed): [BoundaryCase] => [{ raw: FIXED_BASE, startSeed: 0, length, kSeed, posSeed: 1, subs: ["x", "y", "z"] }]);
});

test("nearPassage is exact, none beyond the allowance and near within it", () => {
  const cases = fc.record({
    raw: over("abc ", 120, 90),
    startSeed: fc.nat(),
    length: fc.oneof(fc.constantFrom(19, 20, 39, 40, 41), fc.integer({ min: 20, max: 45 })),
    kSeed: fc.nat({ max: 5 }),
    posSeed: fc.nat(),
    subs: fc.array(fc.constantFrom("x", "y", "z"), { minLength: 1, maxLength: 4 }),
  });
  const seen: { length: number; allowance: number; outcome: string }[] = [];
  fc.assert(
    fc.property(cases, (c) => {
      const b = built(c);
      fc.pre(b !== null);
      const { text, passage, k } = b!;
      assert.equal(normalizedSpace(passage).length, c.length);
      const allowance = allowedEdits(passage);
      const found = nearPassage(passage, [text]);
      seen.push({ length: c.length, allowance, outcome: found.kind });
      if (k === 0) return assert.deepEqual(found, { kind: "exact" });
      const reference = boundedReferenceMinimum(passage, text, allowance + 3);
      assert.equal(reference, k);
      if (reference > allowance) return assert.deepEqual(found, { kind: "none" });
      assert.equal(found.kind, "near");
      if (found.kind === "near") {
        assert.equal(found.edits, reference);
        assert.ok(text.includes(found.text));
      }
    }),
    { numRuns: 50, examples: boundaryExamples },
  );
  const reached = (allowance: number, outcome: string) => seen.some((s) => s.allowance === allowance && s.outcome === outcome);
  assert.ok(seen.some((s) => s.length === 20) && seen.some((s) => s.length === 40), "lengths 20 and 40 reached");
  for (const allowance of [1, 2]) for (const outcome of ["near", "none"]) assert.ok(reached(allowance, outcome), `allowance ${allowance}, ${outcome}`);
});
