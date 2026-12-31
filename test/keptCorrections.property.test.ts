import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import * as K from "../src/keptCorrections.ts";
import type { IssueId } from "../src/schema.ts";
import * as prompts from "../src/prompts.ts";
import { referenceClosest } from "./closestTextReference.ts";
import { nearPassage } from "../src/nearPassage.ts";

const word = fc.stringMatching(/^[a-z]{1,6}$/);
const words = fc.array(word, { minLength: 1, maxLength: 5 });
const space = fc.constantFrom(" ", "  ", "\n", "\t", " \n ");
const spaced = (ws: readonly string[], seps: readonly string[]) => ws.map((w, i) => (i === 0 ? w : seps[i % seps.length] + w)).join("");

test("occursInTexts is invariant under any re-spacing of the passage and the text", () => {
  fc.assert(
    fc.property(words, words, words, fc.array(space, { minLength: 1, maxLength: 3 }), fc.array(space, { minLength: 1, maxLength: 3 }), (before, passage, after, s1, s2) => {
      const text = [...before, ...passage, ...after];
      assert.equal(K.occursInTexts(spaced(passage, s1), [spaced(text, s2)]), true);
      assert.equal(K.occursInTexts(passage.join(" "), [text.join(" ")]), K.occursInTexts(spaced(passage, s2), [spaced(text, s1)]));
    }),
    { numRuns: 200 },
  );
});

const corrections = fc.uniqueArray(fc.stringMatching(/^P1-R[1-9]-[1-9]$/), { maxLength: 4 }).chain((ids) =>
  fc.tuple(...ids.map((i) => fc.uniqueArray(words.map((w) => `${i} ${w.join(" ")} .`), { minLength: 1, maxLength: 2 }).map((passages) => ({ id: i, passages })))),
);

test("a reply keeping every baseline passage, with an entry per accepted disposition found in it, has no problems", () => {
  fc.assert(
    fc.property(corrections, fc.uniqueArray(fc.stringMatching(/^P1-R9-[1-9]$/), { maxLength: 3 }), (baseline, accepted) => {
      const texts = [...baseline.flatMap((c) => c.passages.map((p) => `before ${p} after`)), ...accepted.map((a) => `new ${a} text`)];
      const problems = K.keptCorrectionProblems({
        baseline,
        restatable: new Set(baseline.map((c) => c.id)),
        dispositions: accepted.map((a) => ({ id: a as IssueId, action: "accepted" as const, reverses: null })),
        entries: accepted.map((a) => ({ id: a, passages: [`${a} text`] })),
        texts,
      });
      assert.deepEqual(problems, []);
    }),
    { numRuns: 200 },
  );
});

// Issue #308: a dropped recorded passage is refused exactly where nearPassage finds nothing near it; otherwise its
// correction is restated with passages the texts hold.
test("removing one baseline passage gives one correctionMissing for its id where nothing is near it, none where it is reversed or restated", () => {
  fc.assert(
    fc.property(corrections.filter((c) => c.length > 0), fc.nat(), fc.constantFrom("none", "reversed", "restated"), (baseline, pick, exemption) => {
      const dropped = baseline[pick % baseline.length];
      const gone = dropped.passages[0];
      const texts = baseline.flatMap((c) => c.passages).filter((p) => p !== gone);
      const outcome = K.keptCorrectionsOutcome({
        baseline,
        restatable: new Set(baseline.map((c) => c.id)),
        dispositions: exemption === "reversed" ? [{ id: "P1-R9-9" as IssueId, action: "rejected", reverses: dropped.id as IssueId }] : [],
        entries: exemption === "restated" ? [{ id: dropped.id, passages: [] }] : [],
        texts,
      });
      const missing = outcome.problems.filter((p) => p.kind === "correctionMissing");
      if (exemption !== "none") return assert.deepEqual(missing, []);
      const near = nearPassage(gone, texts).kind;
      if (near === "none") {
        assert.deepEqual(missing.map((p) => p.id), [dropped.id]);
        assert.equal(missing[0].passage, gone);
      } else {
        assert.deepEqual(missing, []);
        const restated = outcome.entries.filter((e) => e.id === dropped.id);
        assert.equal(restated.length, near === "near" ? 1 : 0);
        for (const e of restated) for (const p of e.passages) assert.ok(K.occursInTexts(p, texts), p);
      }
    }),
    { numRuns: 200, examples: [[[{ id: "P1-R1-1", passages: ["P1-R1-1 abcdef ghijkl .", "P1-R1-1 abcdef ghijkm ."] }], 0, "none"]] },
  );
});

// Issue #286: the repair prompt names the closest text of the returned file; the check itself stays verbatim.

test("(P2) a source run with one fresh word inserted, or one interior word removed, is named by the repair prompt", () => {
  const pool = Array.from({ length: 20 }, (_, i) => `w${i}`);
  const others = fc.array(fc.constantFrom("o1", "o2", "o3", "o4"), { maxLength: 6 });
  fc.assert(
    fc.property(
      fc.shuffledSubarray(pool, { minLength: 5, maxLength: 9 }),
      others,
      others,
      fc.array(others.map((ws) => ws.join(" ")), { maxLength: 3 }),
      fc.boolean(),
      fc.nat(),
      (run, before, after, otherTexts, insert, at) => {
        const k = run.length;
        const passageWords = insert ? [...run.slice(0, 1 + (at % (k - 1))), "fresh", ...run.slice(1 + (at % (k - 1)))] : run.filter((_, i) => i !== 2 + (at % (k - 4)));
        const source = run.join(" ");
        const texts = [...otherTexts, [...before, source, ...after].join(" ")];
        const repair = prompts.keptCorrectionsRepairPrompt([{ kind: "passageNotInReply", id: "Q-R1-1", passage: passageWords.join(" ") }], texts);
        assert.ok(repair.includes(JSON.stringify(source)), repair);
      },
    ),
    { numRuns: 200 },
  );
});

const docWord = fc.constantFrom("a", "b", "c", "d", "e");
const docText = fc.tuple(fc.array(docWord, { maxLength: 8 }), fc.array(space, { minLength: 1, maxLength: 3 })).map(([w, s]) => spaced(w, s));

test("(P3) the closest text never makes a passage found: a passage is found exactly where it stands verbatim, whitespace aside", () => {
  fc.assert(
    fc.property(fc.array(docWord, { minLength: 1, maxLength: 5 }), fc.array(docText, { maxLength: 4 }), (passageWords, texts) => {
      const passage = passageWords.join(" ");
      const found = texts.some((t) => K.normalizedSpace(t).includes(K.normalizedSpace(passage)));
      assert.equal(K.occursInTexts(passage, texts), found);
      const problems = K.keptCorrectionProblems({ baseline: [], restatable: new Set(), dispositions: [{ id: "P1-R1-1" as IssueId, action: "accepted", reverses: null }], entries: [{ id: "P1-R1-1", passages: [passage] }], texts });
      assert.equal(problems.some((p) => p.kind === "passageNotInReply"), !found);
      const blank = K.keptCorrectionProblems({ baseline: [], restatable: new Set(), dispositions: [{ id: "P1-R1-1" as IssueId, action: "accepted", reverses: null }], entries: [{ id: "P1-R1-1", passages: ["  "] }], texts });
      assert.deepEqual(blank.map((p) => p.kind), ["passageBlank"]);
    }),
    { numRuns: 200 },
  );
});

test("(P4) the prompt's line of a missing passage quotes exactly the reference's closest runs, or names none", () => {
  fc.assert(
    fc.property(fc.array(docWord, { minLength: 1, maxLength: 6 }), fc.array(docText, { maxLength: 4 }), fc.constantFrom("passageNotInReply" as const, "correctionMissing" as const), (passageWords, texts, kind) => {
      const passage = passageWords.join(" ");
      fc.pre(!K.occursInTexts(passage, texts));
      const problem = { kind, id: "P1-R1-1", passage };
      const reference = referenceClosest(passage, texts);
      const repair = prompts.keptCorrectionsRepairPrompt([problem], texts);
      // Read what the prompt delivers, independently of closestTextClause (code review 1 of issue #286, W1-R1-2-2).
      const prefix = `- ${prompts.keptCorrectionProblemText(problem)}; `;
      const line = repair.split("\n").find((l) => l.startsWith(prefix));
      assert.ok(line !== undefined && line.endsWith("."), repair);
      const remainder = line.slice(prefix.length, -1);
      if (reference.min === null || 2 * reference.min > passageWords.length) {
        assert.equal(remainder, "no text of the file resembles it");
        return;
      }
      const lead = reference.runs.length === 1 ? "the closest text of the file is " : "the closest texts of the file, equally close, are ";
      assert.ok(remainder.startsWith(lead), remainder);
      const quoted = [...remainder.slice(lead.length).matchAll(/"(?:[^"\\]|\\.)*"/g)].map((m) => JSON.parse(m[0]) as string);
      assert.deepEqual(quoted, reference.runs);
    }),
    { numRuns: 300 },
  );
});

// Issue #297: a named passage built from a field with random character edits is refused exactly where nearPassage finds
// nothing within its allowance; otherwise its entry is rewritten to a text the field holds.
test("(P5) a named passage is refused exactly where nearPassage is none, and otherwise its rewritten entry is in the texts", () => {
  const field = fc.array(fc.constantFrom("a", "b", "c", " "), { minLength: 40, maxLength: 70 }).map((cs) => cs.join(""));
  fc.assert(
    fc.property(
      field,
      fc.nat(),
      fc.array(fc.record({ at: fc.nat(), ch: fc.constantFrom("a", "b", "c", "x") }), { maxLength: 4 }),
      (text, start, edits) => {
        const from = start % 20;
        const passage = edits.reduce((p, e) => { const i = e.at % p.length; return p.slice(0, i) + e.ch + p.slice(i + 1); }, text.slice(from, from + 40));
        fc.pre(passage.trim() !== "");
        const input = { baseline: [], restatable: new Set<string>(), dispositions: [{ id: "A" as IssueId, action: "accepted" as const, reverses: null }], entries: [{ id: "A", passages: [passage] }], texts: [text] };
        const outcome = K.keptCorrectionsOutcome(input);
        const refused = outcome.problems.some((p) => p.kind === "passageNotInReply");
        assert.equal(refused, nearPassage(passage, [text]).kind === "none");
        if (!refused) assert.ok(K.occursInTexts(outcome.entries[0]!.passages[0]!, [text]));
      },
    ),
    { numRuns: 200 },
  );
});

test("(P6) a recorded passage is refused exactly where nearPassage is none, restated where near, and left alone where exact", () => {
  const field = fc.array(fc.constantFrom("a", "b", "c", " "), { minLength: 40, maxLength: 70 }).map((cs) => cs.join(""));
  fc.assert(
    fc.property(
      field,
      fc.nat(),
      fc.array(fc.record({ at: fc.nat(), ch: fc.constantFrom("a", "b", "c", "x") }), { maxLength: 4 }),
      (text, start, edits) => {
        const from = start % 20;
        const passage = edits.reduce((p, e) => { const i = e.at % p.length; return p.slice(0, i) + e.ch + p.slice(i + 1); }, text.slice(from, from + 40));
        fc.pre(passage.trim() !== "");
        const outcome = K.keptCorrectionsOutcome({ baseline: [{ id: "A", passages: [passage] }], restatable: new Set(["A"]), dispositions: [], entries: [], texts: [text] });
        const kind = nearPassage(passage, [text]).kind;
        if (kind === "none") assert.deepEqual(outcome.problems.map((p) => [p.kind, p.id]), [["correctionMissing", "A"]]);
        else assert.deepEqual(outcome.problems, []);
        if (kind === "near") {
          assert.deepEqual(outcome.entries.map((e) => e.id), ["A"]);
          assert.ok(K.occursInTexts(outcome.entries[0]!.passages[0]!, [text]));
          assert.deepEqual(outcome.replacements.map((r) => r.kind), ["recorded"]);
        } else assert.deepEqual([outcome.entries, outcome.replacements], [[], []]);
      },
    ),
    { numRuns: 200, examples: [["abcabcabc abcabcabc abcabcabc abcabcabc abcabc", 0, []], ["abcabcabc abcabcabc abcabcabc abcabcabc abcabc", 0, [{ at: 5, ch: "x" }]]] },
  );
});
