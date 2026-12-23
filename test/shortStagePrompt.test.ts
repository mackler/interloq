// Issue #268 (decision Q1, step 2): a code review stage part's shorter request names its steps by id, for Codex to read
// in plan.json and the run's records, instead of embedding their texts and test-first records.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Layer, Option, Schema } from "effect";
import fc from "fast-check";
import * as prompts from "../src/prompts.ts";
import type { ReviewPart, StageStep } from "../src/prompts.ts";
import * as S from "../src/schema.ts";
import { recordPath } from "../src/artifacts.ts";
import { Store, type StoreShape } from "../src/services.ts";
import { workSubject } from "../src/subjects.ts";
import { TEST_ROOT, workExecution } from "./helpers.ts";

const stageOf = (steps: readonly [StageStep, ...StageStep[]]): ReviewPart => ({ _tag: "Stage", number: 2, title: "Stage two", steps });
const recorded: StageStep = { id: "S3", label: "label three", text: "TEXT OF STEP THREE", record: { run: prompts.THIS_RUN, phase: 2, testFirst: [{ step: "S3", tests: [{ test: "t3", observed: "failed" }], refactor: "none" }] } };
const unrecorded: StageStep = { id: "S4", label: "label four", text: "TEXT OF STEP FOUR", record: null };
const STAGE = stageOf([recorded, unrecorded]);
const prompt = (part: ReviewPart, detail?: prompts.StageDetail): string =>
  detail === undefined ? prompts.workReviewPrompt(TEST_ROOT, 1, 1, false, "new", part, null) : prompts.workReviewPrompt(TEST_ROOT, 1, 1, false, "new", part, null, detail);

test("the by-reference request names each step by id and label, the plan and the record's file, and embeds no step text", () => {
  const short = prompt(STAGE, "byReference");
  assert.ok(short.startsWith(prompts.reviewPartLine(STAGE)), short.slice(0, 200));
  for (const st of [recorded, unrecorded]) {
    assert.ok(short.includes(st.id) && short.includes(st.label), st.id);
    assert.ok(!short.includes(st.text), st.text);
  }
  assert.ok(short.includes(recordPath(TEST_ROOT, { kind: "planFile" })));
  assert.ok(short.includes(recordPath(TEST_ROOT, { kind: "execution", phase: 2 })));
  assert.ok(short.includes("No execution phase reported a test-first record for step S4."));
  assert.ok(short.includes(prompts.STAGE_STEPS_BY_REFERENCE_SENTENCE));
  assert.ok(short.includes(prompts.STAGE_STEPS_SENTENCE) && short.includes(prompts.NAMED_TESTS_CHECK) && short.includes(prompts.TEST_FIRST_WORK_CRITERION));
});

test("the embedded request, the default, is unchanged; the whole part ignores the detail", () => {
  assert.equal(prompt(STAGE, "embedded"), prompt(STAGE));
  assert.ok(prompt(STAGE).includes(recorded.text));
  assert.equal(prompt(prompts.WHOLE_PART, "byReference"), prompt(prompts.WHOLE_PART, "embedded"));
});

const stepsArb = (minText: number): fc.Arbitrary<readonly [StageStep, ...StageStep[]]> =>
  fc.array(fc.tuple(fc.uuid(), fc.string({ minLength: minText, maxLength: minText + 200 })), { minLength: 1, maxLength: 4 }).map((xs) =>
    xs.map(([uuid, body], i) => ({ id: `S${i + 1}`, label: `label ${i + 1}`, text: `STEPTEXT-${uuid}-${body}`, record: i % 2 === 0 ? null : { run: prompts.THIS_RUN, phase: 1, testFirst: [] } })) as unknown as readonly [StageStep, ...StageStep[]],
  );

test("property: the by-reference request holds no step text, the embedded one every step text", () => {
  fc.assert(
    fc.property(stepsArb(0), (steps) => {
      const part = stageOf(steps);
      const short = prompt(part, "byReference");
      const full = prompt(part, "embedded");
      for (const st of steps) {
        assert.ok(!short.includes(`STEPTEXT-${st.text.slice(9, 45)}`));
        assert.ok(full.includes(st.text));
      }
    }),
    { numRuns: 100 },
  );
});

test("property: with step texts of 2,000 characters or more, the by-reference request is shorter", () => {
  fc.assert(
    fc.property(stepsArb(2000), (steps) => {
      const part = stageOf(steps);
      assert.ok(prompt(part, "byReference").length < prompt(part, "embedded").length);
    }),
    { numRuns: 30 },
  );
});

test("workSubject gives each stage part a shorter request and the whole part none", async () => {
  const plan: S.RecordedPlan = { stages: [{ number: 1, title: "one", steps: [{ id: "S1", number: 1, label: "l1", text: "t1", status: "done" }] }, { number: 2, title: "two", steps: [{ id: "S2", number: 1, label: "l2", text: "t2", status: "done" }] }] };
  const store = { loadPlan: () => Effect.succeed(Option.some(plan)), loadExecution: () => Effect.fail(new Error("none")) } as unknown as StoreShape;
  const subject = workSubject("t", 1, false, workExecution, S.NO_STEP_CHECKS, null, null);
  const parts = await Effect.runPromise((subject.reviewParts ?? Effect.succeed([])).pipe(Effect.provide(Layer.succeed(Store, store))) as unknown as Effect.Effect<readonly { part: ReviewPart; shortened: unknown }[]>);
  assert.deepEqual(parts.map((p) => [p.part._tag, p.shortened !== null]), [["Whole", false], ["Stage", true], ["Stage", true]]);
});

test("the by-reference request names the test-first field as execution-<k>/result.json stores it (W1-R1-2-1)", () => {
  const entry: S.ExecOutcome["testFirst"][number] = { step: "S1", tests: [{ test: "t1", observed: "failed" }], refactor: "none" };
  const outcome: S.ExecOutcome = { status: "finished", summary: "", question: "", remainingWork: "", userInput: null, checks: [], testFirst: [entry] };
  const encoded = Schema.encodeSync(S.ExecOutcome)(outcome) as unknown as Record<string, unknown>;
  const key = Object.keys(encoded).find((k) => Array.isArray(encoded[k]) && (encoded[k] as unknown[]).some((e) => (e as { step?: unknown }).step === "S1"));
  assert.ok(key !== undefined);
  const first: StageStep = { id: "S1", label: "label one", text: "TEXT ONE", record: { run: prompts.THIS_RUN, phase: 1, testFirst: [entry] } };
  const second: StageStep = { id: "S2", label: "label two", text: "TEXT TWO", record: { run: prompts.THIS_RUN, phase: 3, testFirst: [] } };
  const short = prompt(stageOf([first, second, unrecorded]), "byReference");
  for (const st of [first, second]) {
    assert.ok(short.includes(`in ${key} of ${recordPath(TEST_ROOT, { kind: "execution", phase: st.record?.phase ?? 0 })}`), st.id);
  }
  assert.ok(short.includes("No execution phase reported a test-first record for step S4."));
});
