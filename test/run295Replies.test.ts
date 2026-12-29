/**
 * Issue #297: the two replies that halted the implementation run of #295 (plan-review/runs/2026-12-22T12-47-53-755Z-
 * implementation-295, planning phase 7, round 1), copied byte for byte from its invalid-replies/ into
 * test/fixtures/run295/: claude-5.json, the first response, refused for its `sed` passage, and claude-6.json, the repair
 * reply, refused for `lines ~64–06` where the plan says `lines ~64–106`. The plan carries every correction in both, so the
 * check of kept corrections accepts each, taking the plan's text in place of the mis-copied passage.
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { test } from "node:test";
import { Result, Schema } from "effect";
import { keptCorrectionsValidation, occursInTexts, planTexts } from "../src/keptCorrections.ts";
import * as S from "../src/schema.ts";
import type { IssueId } from "../src/schema.ts";

const replyOf = (name: string): S.PlanResponse =>
  Schema.decodeUnknownSync(S.PlanResponse)(JSON.parse(fs.readFileSync(new URL(`./fixtures/run295/${name}`, import.meta.url), "utf8")));
const validation = keptCorrectionsValidation<S.PlanResponse>(
  { baseline: [], restatable: new Set(), dispositionsOf: (r) => r.dispositions.map((d) => ({ id: d.id as IssueId, action: d.action, reverses: null })) },
  (r) => planTexts(r.plan),
  (r) => r[S.CORRECTION_PASSAGES_FIELD],
  (r, entries) => ({ ...r, [S.CORRECTION_PASSAGES_FIELD]: entries }),
);
const accepted = (name: string) => {
  const reply = replyOf(name);
  const result = validation(reply);
  assert.ok(Result.isSuccess(result), Result.isFailure(result) ? result.failure.repair : "");
  const passages = result.success.value[S.CORRECTION_PASSAGES_FIELD];
  for (const e of passages) for (const p of e.passages) assert.ok(occursInTexts(p, planTexts(reply.plan)), `${e.id}: ${p}`);
  return { passages, notes: result.success.notes };
};

test("the repair reply of run #295 is accepted, its P7-R1-4 passage taken from the plan", () => {
  const { passages, notes } = accepted("claude-6.json");
  const p74 = passages.find((e) => e.id === "P7-R1-4")!.passages;
  assert.ok(p74.some((p) => p.includes("lines ~64–106")), JSON.stringify(p74));
  assert.ok(!p74.some((p) => p.includes("lines ~64–06")), JSON.stringify(p74));
  assert.equal(notes.length, 1);
  assert.ok(notes[0]!.includes("P7-R1-4") && notes[0]!.includes("1 character apart"), notes[0]);
});

test("the first reply of run #295 is accepted, its sed passage taken from the plan", () => {
  const { passages, notes } = accepted("claude-5.json");
  const sed = passages.find((e) => e.id === "P7-R1-4")!.passages[1]!;
  assert.ok(sed.startsWith("sed -n"), sed);
  // Its P7-R1-1 passage "No scenario test …" is a second slip of one character: the plan has "no scenario test …" in
  // lower case, so both are taken from the plan.
  assert.equal(notes.length, 2);
  assert.ok(notes.some((n) => n.includes("P7-R1-4") && n.includes("1 character apart")), notes.join(""));
  assert.ok(notes.some((n) => n.includes("P7-R1-1")), notes.join(""));
});
