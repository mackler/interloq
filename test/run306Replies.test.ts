/**
 * Issue #308: the round-3 reply of the implementation run of #306 (plan-review/runs/2026-12-30T23-56-07-758Z-
 * implementation-306, planning phase 1), which rewrote the plan's punctuation and so changed two passages recorded in
 * earlier rounds (P1-R1-2 by 3 character edits in 167 characters, P1-R2-2 by 1 in about 70). Copied byte for byte into
 * test/fixtures/run306/: issue-log.json as round 3 began, plan.json as round 2 left it, and planning-1's review-3.json
 * and cc-3.json. Both corrections stood in the plan, so the check of kept corrections accepts the reply, taking the
 * plan's text in place of each recorded passage.
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect, type Layer, Result, Schema } from "effect";
import { keptBaselineOf, keptCorrectionsValidation, occursInTexts, planTexts, restatable } from "../src/keptCorrections.ts";
import { CLOSEST_TEXT_SENTENCE, PASSAGE_TAKEN_HEADING } from "../src/prompts.ts";
import { readLog } from "../src/records.ts";
import { reviewLoop } from "../src/review.ts";
import { type Services, Store } from "../src/services.ts";
import { planSubject } from "../src/subjects.ts";
import * as S from "../src/schema.ts";
import type { IssueId, LogEntry } from "../src/schema.ts";
import { TEST_ROOT, tempRepo, testLayer } from "./helpers.ts";

const fixture = (name: string): string => fs.readFileSync(new URL(`./fixtures/run306/${name}`, import.meta.url), "utf8");
const cc3 = (): S.PlanResponse => Schema.decodeUnknownSync(S.PlanResponse)(JSON.parse(fixture("planning-1/cc-3.json")));
const logOf = (text: string): readonly LogEntry[] => Result.getOrThrow(readLog("issue-log.json", text));
const currentKept = (log: readonly LogEntry[], id: string): readonly string[] => {
  const e = log.filter((x) => x.id === id && !x.superseded).at(-1);
  assert.ok(e !== undefined && e.source !== "user", id);
  return e.kept_passages;
};
const RESTATED = ["P1-R1-2", "P1-R2-2"];

test("the round-3 reply of run #306 is accepted, P1-R1-2's and P1-R2-2's passages taken from the plan", () => {
  const log = logOf(fixture("issue-log.json"));
  const reply = cc3();
  const validation = keptCorrectionsValidation<S.PlanResponse>(
    { baseline: keptBaselineOf(log, 1), restatable: restatable(log, 1), dispositionsOf: (r) => r.dispositions.map((d) => ({ id: d.id as IssueId, action: d.action, reverses: d.reverses === "" ? null : (d.reverses as IssueId) })) },
    (r) => planTexts(r.plan),
    (r) => r[S.CORRECTION_PASSAGES_FIELD],
    (r, entries) => ({ ...r, [S.CORRECTION_PASSAGES_FIELD]: entries }),
  );
  const result = validation(reply);
  assert.ok(Result.isSuccess(result), Result.isFailure(result) ? result.failure.repair : "");
  const { value, notes } = result.success;
  assert.equal(notes.length, 2);
  for (const id of RESTATED) assert.ok(notes.some((n) => n.includes(PASSAGE_TAKEN_HEADING) && n.includes(`The passage recorded for ${id} earlier`)), id);
  const entries = value[S.CORRECTION_PASSAGES_FIELD];
  for (const id of RESTATED) {
    const e = entries.find((x) => x.id === id);
    assert.ok(e !== undefined, id);
    for (const p of e.passages) assert.ok(occursInTexts(p, planTexts(reply.plan)), `${id}: ${p}`);
  }
  assert.ok(entries.find((x) => x.id === "P1-R1-2")!.passages.some((p) => p.includes("folds as an ordinary answer. The dashboard's")));
  assert.ok(entries.find((x) => x.id === "P1-R2-2")!.passages.some((p) => p.includes("`preparation.json`, in the preparation's records directory")));
});

test("the review loop replays run #306's rounds 3 and 4 and converges with nothing halted", async () => {
  const review3 = JSON.parse(fixture("planning-1/review-3.json")) as S.EffectReview;
  const output = JSON.parse(fixture("planning-1/cc-3.json")) as unknown;
  const { layer, probe } = testLayer(tempRepo(), { steps: [{ output }, { output }], reviews: [review3, { issues: [] }] });
  const end = await Effect.runPromise(
    Effect.gen(function* () {
      yield* (yield* Store).init("task");
      fs.writeFileSync(path.join(probe.dir, "issue-log.json"), fixture("issue-log.json"));
      fs.writeFileSync(path.join(probe.dir, "plan.json"), fixture("plan.json"));
      return yield* reviewLoop(planSubject(TEST_ROOT, 1, false, null, S.NO_STEP_CHECKS), { result: "converged", round: 2, made: [], pending: [] });
    }).pipe(Effect.provide(layer as Layer.Layer<Services>)),
  );
  assert.deepEqual(end, { result: "converged", round: 4, made: [], pending: [] });
  assert.ok(!probe.planner.prompts.some((p) => p.includes(CLOSEST_TEXT_SENTENCE)), "no repair turn of the kept corrections (CLOSEST_TEXT_SENTENCE is in its prompt alone)");
  const conversation = fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8");
  assert.ok(!conversation.includes("CorrectionDropped"));
  for (const id of RESTATED) assert.ok(conversation.includes(`The passage recorded for ${id} earlier`), id);
  const before = logOf(fixture("issue-log.json"));
  const after = logOf(fs.readFileSync(path.join(probe.dir, "issue-log.json"), "utf8"));
  const plan = (JSON.parse(fs.readFileSync(path.join(probe.dir, "plan.json"), "utf8")) as { plan: S.Plan }).plan;
  for (const id of RESTATED) {
    const kept = currentKept(after, id);
    assert.ok(kept.length > 0, id);
    for (const p of kept) assert.ok(occursInTexts(p, planTexts(plan)), `${id}: ${p}`);
    assert.notDeepEqual(kept, currentKept(before, id), id);
  }
  const invalid = path.join(probe.dir, "invalid-replies");
  assert.ok(!fs.existsSync(invalid) || fs.readdirSync(invalid).length === 0);
});
