// Issue #300: the batch request, the one request of the cycle after a batch of corrections made in place, and the
// validation its reply passes, written and tested together (Rules for changes).
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { Result, Schema } from "effect";
import * as prompts from "../src/prompts.ts";
import { recordPath } from "../src/artifacts.ts";
import { partCollisionValidation, reviewValidation } from "../src/round.ts";
import * as S from "../src/schema.ts";
import { TEST_ROOT } from "./helpers.ts";

const batchPart: prompts.ReviewPart = { _tag: "Batch", round: 2 };
const record: S.InPlaceCorrectionFile = {
  version: 2,
  phase: 1,
  round: 2,
  corrections: [
    { id: "W1-R1-1", round: 1, outcome: { kind: "records", text: "the check's result recorded" } },
    { id: "W1-R1-2", round: 1, outcome: { kind: "trivial", change: "the typo corrected", commit: "abc1234" } },
    { id: "W1-R1-3", round: 1, outcome: { kind: "notMade", reason: "the file is generated" } },
  ],
};
const diff = "diff --git a/a.md b/a.md\n+a line with ```` four backticks\n";

test("the batch part: its key, marker, id form and suffix", () => {
  assert.equal(prompts.reviewPartKey(batchPart), "batch");
  assert.equal(prompts.reviewPartLine(batchPart), "Interloq review part: batch.");
  assert.equal(prompts.idForm("W1", 3, batchPart), "W1-R3-");
});

test("the batch request names every correction with its outcome, the records, the batch's change, and the review's rules; its reply passes the validation", () => {
  const prompt = prompts.batchReviewPrompt(TEST_ROOT, 1, 3, record, diff);
  assert.ok(prompt.startsWith(prompts.reviewPartLine(batchPart)), prompt);
  for (const [id, text] of [["W1-R1-1", "the check's result recorded"], ["W1-R1-2", "abc1234"], ["W1-R1-2", "the typo corrected"], ["W1-R1-3", "the file is generated"]] as const) {
    assert.match(prompt, new RegExp(`${id}[^\\n]*${text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}`, "u"));
  }
  assert.ok(prompt.includes(recordPath(TEST_ROOT, { kind: "inPlaceCorrection", phase: 1, round: 2 })));
  assert.ok(prompt.includes(recordPath(TEST_ROOT, { kind: "batchChange", phase: 1, round: 2 })));
  assert.ok(prompt.includes(recordPath(TEST_ROOT, { kind: "reportAmendment", phase: 1 })));
  assert.ok(prompt.includes(`\`\`\`\`\`\n${diff}\n\`\`\`\`\``), "the diff is embedded whole in a fence of five backticks");
  assert.ok(prompt.includes("Do not modify any file."));
  for (const rule of [prompts.BATCH_ALONE_SENTENCE, prompts.correctionScopeReviewRule, prompts.MADE_IN_PLACE_RERAISE, prompts.WORK_ACCEPTED_NOT_REPEATED, prompts.LIFECYCLE_CHECK, prompts.workEffectReviewRule("work")]) {
    assert.ok(prompt.includes(rule), rule);
  }
  assert.ok(prompt.includes(`${prompts.idForm("W1", 3, batchPart)}1`));
  const reply = Schema.decodeUnknownSync(Schema.fromJsonString(S.WorkReview))(
    JSON.stringify({
      issues: [{ id: "W1-R3-1", severity: "major", location: "a.md", problem: "p", evidence: "e", concern: "x", remedy: "y", work_effect: { kind: "none" }, correction_scope: "trivial" }],
    }),
  );
  assert.ok(Result.isSuccess(reviewValidation(reply)));
  assert.ok(Result.isSuccess(partCollisionValidation(new Set(), prompts.idForm("W1", 3, batchPart))(reply)));
});

test("a batch that changed no file says so and embeds no fence", () => {
  const prompt = prompts.batchReviewPrompt(TEST_ROOT, 1, 3, record, "");
  assert.ok(prompt.includes(prompts.BATCH_CHANGED_NO_FILE), prompt);
  assert.doesNotMatch(prompt, /```/u);
});

test("property: the fence around the batch's change never occurs inside it", () => {
  fc.assert(
    fc.property(fc.array(fc.oneof(fc.constant("`"), fc.constant("``"), fc.constant("````"), fc.string()), { minLength: 1 }), (parts) => {
      const text = parts.join("");
      const fence = prompts.fenceFor(text);
      assert.ok(fence.length >= 3);
      assert.ok(!text.includes(fence));
    }),
  );
});
