// Issue #269, S34: the registry's entry of a dispute the review loop opens beside the run carries the ids its decision
// concerns, its own id and, for a repetition under a new id, the earlier id it repeats.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { IssueId } from "../src/round.ts";
import { openDisputeOf } from "../src/review.ts";
import type { BesideKey, DisputeAsk } from "../src/reviewState.ts";
import * as prompts from "../src/prompts.ts";

const options = [
  { label: prompts.REVIEWER_POSITION, description: "make the change", matches: ["1"] },
  { label: prompts.PLANNER_POSITION, description: "keep it", matches: ["2"] },
] as unknown as DisputeAsk["options"];
const askOf = (id: string, facts: unknown): DisputeAsk => ({ asks: { kind: "pause", facts: facts as never }, id: id as IssueId, options, taskDispute: false });

test("S34: a dispute under its own id targets that id; the other fields as the interpreter set them", () => {
  const d = askOf("A", { pause: "reraised", id: "A" });
  const entry = openDisputeOf("k" as BesideKey, "Work review 1", { work: 1 }, 1, 3, d, null);
  assert.deepEqual(entry.targets, ["A"]);
  assert.equal(entry.key, "k");
  assert.equal(entry.round, 3);
  assert.equal(entry.id, "A");
  assert.equal(entry.reviewer, "make the change");
  assert.equal(entry.planner, "keep it");
  assert.deepEqual(entry.owner, { _tag: "Run" });
  assert.deepEqual(openDisputeOf("k" as BesideKey, "Work review 1", { work: 1 }, 1, 3, d, 2).owner, { _tag: "Decision", decision: 2 });
});

test("S34: a repetition under a new id targets the new id and the id it repeats", () => {
  const d = askOf("N", { pause: "repeatedUnderNewId", id: "N", repeats: "A" });
  assert.deepEqual(openDisputeOf("k" as BesideKey, "Work review 1", { work: 1 }, 1, 4, d, null).targets, ["N", "A"]);
});
