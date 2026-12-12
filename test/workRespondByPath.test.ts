// Issue #285 (requirement 3, decision Q1): the code review's response made once more with the change named by its path,
// which Claude Code may read and not change; every other part of the prompt as the embedded form has it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { recordPath } from "../src/artifacts.ts";
import * as prompts from "../src/prompts.ts";
import { TEST_ROOT, workExecution } from "./helpers.ts";

const DIFF = "diff --git a/x.ts b/x.ts\n+the first changed line\n+the second changed line";
const context = { review: { issues: [] }, log: [], records: { changes: DIFF, requirements: "R1 holds.", decisions: "PostgreSQL" } } as const;
const embedded = prompts.workRespondPrompt(TEST_ROOT, 1, 2, context, workExecution, "the task");
const byPath = prompts.workRespondPrompt(TEST_ROOT, 1, 2, context, workExecution, "the task", prompts.CHANGE_BY_PATH);
const path = recordPath(TEST_ROOT, { kind: "changes", phase: 1 });

test("the by-path form names the diff's path, allows reading, and holds no line of the diff", () => {
  assert.ok(byPath.includes(path));
  assert.ok(byPath.includes(prompts.CHANGE_BY_PATH_SENTENCE));
  for (const line of DIFF.split("\n")) assert.ok(!byPath.includes(line), line);
  assert.ok(!byPath.includes("You cannot use any tool in this response"));
});

test("the by-path form keeps every other section of the embedded form", () => {
  for (const part of ["the task", "R1 holds.", "PostgreSQL", workExecution.plan, prompts.WORK_EFFECT_RESPONSE_RULE, prompts.CORRECTION_SCOPE_RESPONSE_RULE]) assert.ok(byPath.includes(part), part);
});

test("the embedded form is unchanged by default", () => {
  assert.equal(prompts.workRespondPrompt(TEST_ROOT, 1, 2, context, workExecution, "the task", prompts.CHANGE_EMBEDDED), embedded);
  assert.ok(embedded.includes(DIFF));
  assert.ok(!embedded.includes(prompts.CHANGE_BY_PATH_SENTENCE));
});
