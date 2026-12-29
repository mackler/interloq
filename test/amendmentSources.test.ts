// Code review 2 of issue #296 (W2-R2-1): every text a code review's records hold is a source an issue filed from another
// project may not quote: each text field of a log entry, and each side of each hunk of a change record.
import assert from "node:assert/strict";
import { test } from "node:test";
import { diffCodeTexts, logEntryTexts, quotesRecords } from "../src/amendment.ts";
import type * as S from "../src/schema.ts";

const base = { id: "W1-R1-1", phase: 1, round: 1, problem: "M-PROBLEM", rationale: "M-RATIONALE", superseded: false } as const;
const review: S.LogEntry = {
  ...base,
  source: "review",
  severity: "major",
  location: "M-LOCATION",
  evidence: "M-EVIDENCE",
  action: "rejected",
  duplicate_of: null,
  reverses: null,
  file_change: null,
  task_dispute: false,
  work_effects: { reviewer: { kind: "differs", difference: "M-REVIEWER-DIFF" }, planner: { kind: "differs", difference: "M-PLANNER-DIFF" } },
  kept_passages: ["M-KEPT"],
  reviewer_position: { concern: "M-R-CONCERN", remedy: "M-R-REMEDY" },
  planner_position: { concern: "M-P-CONCERN", remedy: "M-P-REMEDY" },
  resolution: { text: "M-RESOLUTION", changes: ["M-CHANGE"] },
  investigations: [],
} as unknown as S.LogEntry;
const selfCorrection: S.LogEntry = {
  ...base,
  source: "self_correction",
  action: "accepted",
  file_change: null,
  kept_passages: ["M-KEPT"],
  planner_position: { concern: "M-P-CONCERN", remedy: "M-P-REMEDY" },
  resolution: { text: "M-RESOLUTION", changes: ["M-CHANGE"] },
  investigations: [],
} as unknown as S.LogEntry;
const user: S.LogEntry = { ...base, source: "user", action: "decided_by_user" } as unknown as S.LogEntry;

const has = (texts: readonly string[], markers: readonly string[]) => {
  for (const m of markers) assert.ok(texts.some((t) => t.includes(m)), `${m} in ${JSON.stringify(texts)}`);
};

test("logEntryTexts of a review entry gives every text field it holds", () => {
  has(logEntryTexts(review), ["M-PROBLEM", "M-RATIONALE", "M-LOCATION", "M-EVIDENCE", "M-REVIEWER-DIFF", "M-PLANNER-DIFF", "M-KEPT", "M-R-CONCERN", "M-R-REMEDY", "M-P-CONCERN", "M-P-REMEDY", "M-RESOLUTION", "M-CHANGE"]);
});

test("logEntryTexts of a self-correction and of a user entry gives every text field each holds", () => {
  has(logEntryTexts(selfCorrection), ["M-PROBLEM", "M-RATIONALE", "M-KEPT", "M-P-CONCERN", "M-P-REMEDY", "M-RESOLUTION", "M-CHANGE"]);
  has(logEntryTexts(user), ["M-PROBLEM", "M-RATIONALE"]);
});

const DIFF = [
  "diff --git a/src/a.ts b/src/a.ts",
  "index 1111111..2222222 100644",
  "--- a/src/a.ts",
  "+++ b/src/a.ts",
  "@@ -1,3 +1,4 @@",
  " context one",
  "-removed line",
  "+added alpha bravo charlie",
  "+delta echo foxtrot",
  "+golf hotel india",
  " context two",
  "@@ -10,2 +11,2 @@",
  "-old tail",
  "+new tail",
  "\\ No newline at end of file",
].join("\n");

test("diffCodeTexts gives each hunk's old and new side, with no prefix and no header line", () => {
  assert.deepEqual(diffCodeTexts(DIFF), ["context one\nremoved line\ncontext two", "context one\nadded alpha bravo charlie\ndelta echo foxtrot\ngolf hotel india\ncontext two", "old tail", "new tail"]);
});

test("a nine-word passage spanning three added lines is a quotation of the diff's sides, not of the raw diff", () => {
  const passage = "alpha bravo charlie delta echo foxtrot golf hotel india";
  assert.equal(quotesRecords(passage, [DIFF]), false);
  assert.equal(quotesRecords(passage, diffCodeTexts(DIFF)), true);
});
