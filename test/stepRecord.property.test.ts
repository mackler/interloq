import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { stepRecordOf, type PhaseTestFirst } from "../src/stepRecord.ts";
import type { StepRecord } from "../src/prompts.ts";
import { EARLIER_ROOT } from "./helpers.ts";

// Issue #292: stepRecordOf against a reference written plainly.

const STEPS = ["S1", "S2", "S3"] as const;
const entryArb = fc.record({ step: fc.constantFrom(...STEPS), tests: fc.constant([{ test: "t", observed: "o" }]), refactor: fc.string({ maxLength: 3 }) });
const phasesArb = fc.array(fc.record({ phase: fc.integer({ min: 1, max: 9 }), testFirst: fc.array(entryArb, { maxLength: 3 }) }), { maxLength: 4 });

const reference = (step: string, own: readonly PhaseTestFirst[], earlier: readonly PhaseTestFirst[] | null): StepRecord | null => {
  for (const p of own) {
    const mine = p.testFirst.filter((e) => e.step === step);
    if (mine.length > 0) return { run: { _tag: "ThisRun" }, phase: p.phase, testFirst: mine };
  }
  for (const p of earlier ?? []) {
    const mine = p.testFirst.filter((e) => e.step === step);
    if (mine.length > 0) return { run: { _tag: "EarlierRun", root: EARLIER_ROOT }, phase: p.phase, testFirst: mine };
  }
  return null;
};

test("property: this run's first phase with an entry, else the earlier run's, else none; only the step's entries", () => {
  fc.assert(
    fc.property(fc.constantFrom(...STEPS), phasesArb, fc.option(phasesArb, { nil: null }), (step, own, earlier) => {
      const got = stepRecordOf(step, own, earlier === null ? null : { root: EARLIER_ROOT, phases: earlier });
      assert.deepEqual(got, reference(step, own, earlier));
      if (got !== null) assert.ok(got.testFirst.every((e) => e.step === step));
    }),
    { numRuns: 200 },
  );
});
