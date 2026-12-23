import assert from "node:assert/strict";
import { test } from "node:test";
import { stepRecordOf, type PhaseTestFirst } from "../src/stepRecord.ts";
import { THIS_RUN } from "../src/prompts.ts";
import { EARLIER_ROOT } from "./helpers.ts";

// Issue #292: this run's latest record first, then the earlier run's, else none.

const entry = (step: string, observed: string) => ({ step, tests: [{ test: "t", observed }], refactor: "r" });
const phase = (n: number, ...testFirst: ReturnType<typeof entry>[]): PhaseTestFirst => ({ phase: n, testFirst });

test("this run's latest phase with an entry gives the record", () => {
  assert.deepEqual(stepRecordOf("S1", [phase(2, entry("S1", "two")), phase(1, entry("S1", "one"))], null), { run: THIS_RUN, phase: 2, testFirst: [entry("S1", "two")] });
});

test("with no own entry, the earlier run's latest phase with one gives the record", () => {
  const earlier = { root: EARLIER_ROOT, phases: [phase(3, entry("S1", "three")), phase(1, entry("S1", "one"))] };
  assert.deepEqual(stepRecordOf("S1", [phase(1)], earlier), { run: { _tag: "EarlierRun", root: EARLIER_ROOT }, phase: 3, testFirst: [entry("S1", "three")] });
});

test("this run's own entry wins over the earlier run's", () => {
  const earlier = { root: EARLIER_ROOT, phases: [phase(1, entry("S1", "earlier"))] };
  assert.deepEqual(stepRecordOf("S1", [phase(1, entry("S1", "own"))], earlier), { run: THIS_RUN, phase: 1, testFirst: [entry("S1", "own")] });
});

test("neither run's entry gives none", () => {
  assert.equal(stepRecordOf("S1", [phase(1)], { root: EARLIER_ROOT, phases: [phase(1)] }), null);
  assert.equal(stepRecordOf("S1", [], null), null);
});

test("a phase whose entries name only other steps is skipped, and only the step's entries are kept", () => {
  assert.deepEqual(stepRecordOf("S1", [phase(3, entry("S2", "x")), phase(2, entry("S1", "y"), entry("S2", "z"))], null), { run: THIS_RUN, phase: 2, testFirst: [entry("S1", "y")] });
});
