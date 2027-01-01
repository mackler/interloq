// Issue #309: the line and the review note naming the corrections a reply left without their recorded passages, both
// derived from one value: every id and passage, the cycle and the next, the singular and plural forms, linear in length.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import * as prompts from "../src/prompts.ts";

const one: prompts.UnverifiedCorrections = { fileLabel: "plan.json", heading: "Planning phase 1", round: 3, corrections: [{ id: "P1-R2-3", passages: ["the emptied run never entering `continues`"] }] };
const two: prompts.UnverifiedCorrections = { ...one, corrections: [{ id: "P1-R1-1", passages: ["retry twice", "log each try"] }, { id: "P1-R2-3", passages: ["never entering"] }] };

test("the line names every id and passage as code, the cycle, the reviewer and the next cycle, in the singular", () => {
  const line = prompts.unverifiedCorrectionsLine(one);
  assert.ok(line.startsWith(`${prompts.cycleHeading("Planning phase 1", 3)}: plan.json`), line);
  assert.ok(line.includes("P1-R2-3") && line.includes(prompts.codeSpan(one.corrections[0].passages[0]!)), line);
  assert.ok(line.includes("cycle 4") && line.includes("the correction still stands") && line.includes(" it."), line);
  assert.ok(line.includes("the reviewer"), line);
});

test("the line in the plural says each correction and them", () => {
  const line = prompts.unverifiedCorrectionsLine(two);
  for (const c of two.corrections) for (const p of c.passages) assert.ok(line.includes(prompts.codeSpan(p)), p);
  assert.ok(line.includes("each correction still stands") && line.includes(" them."), line);
});

test("the note names every id and quotes every passage, the round and the file, and allows raising a lost one again", () => {
  const note = prompts.unverifiedCorrectionsReviewNote(two);
  assert.ok(note.startsWith("In round 3, Claude Code's revision of plan.json"), note);
  for (const c of two.corrections) {
    assert.ok(note.includes(`- ${c.id}: ${c.passages.map((p) => JSON.stringify(p)).join(", ")}`), note);
  }
  assert.ok(note.includes("raise an issue under that correction's id"), note);
});

const overhead = 700;
const perCorrection = 8;
const perPassage = 2;
const bound = (u: prompts.UnverifiedCorrections) => overhead + u.fileLabel.length * 2 + u.corrections.reduce((n, c) => n + c.id.length + perCorrection + c.passages.reduce((m, p) => m + JSON.stringify(p).length + perPassage, 0), 0);

test("every passage is quoted in the note and in the line, and the note's length is linear in its input", () => {
  const id = fc.stringMatching(/^[A-Z][0-9]-R[0-9]-[0-9]$/);
  const passage = fc.string({ minLength: 1, maxLength: 40 });
  fc.assert(
    fc.property(fc.array(fc.record({ id, passages: fc.array(passage, { minLength: 1, maxLength: 3 }) }), { minLength: 1, maxLength: 5 }), (cs) => {
      const u: prompts.UnverifiedCorrections = { fileLabel: "plan.json", heading: "h", round: 1, corrections: [cs[0]!, ...cs.slice(1)] };
      const note = prompts.unverifiedCorrectionsReviewNote(u);
      const line = prompts.unverifiedCorrectionsLine(u);
      for (const c of cs) for (const p of c.passages) {
        assert.ok(note.includes(JSON.stringify(p)), p);
        assert.ok(line.includes(prompts.codeSpan(p)), p);
      }
      assert.ok(note.length <= bound(u), `${note.length} > ${bound(u)}`);
    }),
    { numRuns: 200 },
  );
});

test("the worst input of 500 corrections with passages of 10,000 characters keeps the same bound", () => {
  const cs = Array.from({ length: 500 }, (_, k) => ({ id: `P1-R1-${k}`, passages: [`${k} `.padEnd(10000, "x")] }));
  const u: prompts.UnverifiedCorrections = { fileLabel: "plan.json", heading: "h", round: 1, corrections: [cs[0]!, ...cs.slice(1)] };
  const note = prompts.unverifiedCorrectionsReviewNote(u);
  assert.ok(note.length <= bound(u), `${note.length} > ${bound(u)}`);
  for (const c of cs) assert.ok(note.includes(`- ${c.id}: `), c.id);
});
