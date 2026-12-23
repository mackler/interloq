// Issue #282 (the developer's decision of 11 Dec 2026): a code review's parts are the whole work and one part per stage
// with a step recorded done, in plan order, every done step in exactly one part, with its record.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { type StepRecord, THIS_RUN } from "../src/prompts.ts";
import type * as S from "../src/schema.ts";
import { stagePartsOf } from "../src/subjects.ts";

const STATUSES: readonly S.RecordedStep["status"][] = ["pending", "started", "done", "unfinished"];
const planArb: fc.Arbitrary<S.RecordedPlan> = fc
  .array(fc.array(fc.constantFrom(...STATUSES), { maxLength: 4 }), { maxLength: 5 })
  .map((stages) => {
    let k = 0;
    return {
      stages: stages.map((statuses, i) => ({
        number: i + 1,
        title: `stage ${i + 1}`,
        steps: statuses.map((status, j) => ({ id: `S${++k}`, number: j + 1, label: `label ${k}`, text: `text ${k}`, status })),
      })),
    };
  });
const recordOf = (id: string): StepRecord | null => (id.endsWith("1") ? { run: THIS_RUN, phase: 1, testFirst: [] } : null);

test("issue #282 (property): the whole first, one part per stage with a step done in plan order, each done step once with its record", () => {
  fc.assert(
    fc.property(planArb, (plan) => {
      const parts = stagePartsOf(plan, recordOf);
      assert.equal(parts[0]?._tag, "Whole");
      const stages = parts.slice(1).map((p) => (p._tag === "Stage" ? p : assert.fail("a part after the whole is a stage")));
      assert.deepEqual(stages.map((p) => p.number), plan.stages.filter((st) => st.steps.some((x) => x.status === "done")).map((st) => st.number));
      const done = plan.stages.flatMap((st) => st.steps.filter((x) => x.status === "done").map((x) => x.id));
      assert.deepEqual(stages.flatMap((p) => p.steps.map((x) => x.id)), done);
      for (const p of stages) for (const x of p.steps) assert.deepEqual(x.record, recordOf(x.id));
    }),
    { numRuns: 300 },
  );
});

test("issue #282: a plan with no step done gives the whole work alone", () => {
  assert.deepEqual(stagePartsOf({ stages: [{ number: 1, title: "t", steps: [{ id: "S1", number: 1, label: "l", text: "x", status: "pending" }] }] }, recordOf), [{ _tag: "Whole" }]);
});
