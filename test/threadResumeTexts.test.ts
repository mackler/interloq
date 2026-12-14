// Issue #262: the line said and written when Codex could not resume a review thread.
import assert from "node:assert/strict";
import { test } from "node:test";
import { theRoleAndAgent } from "../src/agents.ts";
import fc from "fast-check";
import { resumeRefusedToFallbackLine, threadResumeFailedLine } from "../src/prompts.ts";

const MESSAGE = "thread/resume failed: list_turns is not supported yet (code -32601)";

test("the line names the heading, the thread, the trimmed message, the round and the part (role names)", () => {
  const whole = threadResumeFailedLine("Code review", 2, "thread-a", `  ${MESSAGE}\n`);
  assert.ok(whole.startsWith("Code review: "), whole);
  assert.ok(whole.includes("thread-a"), whole);
  assert.ok(whole.includes(`(${MESSAGE})`), whole);
  assert.ok(whole.includes(`round 2 starts a new thread of ${theRoleAndAgent("codex")}`), whole);
  assert.ok(threadResumeFailedLine("Code review", 2, "t", MESSAGE, { _tag: "Whole" }).startsWith("Code review (the whole work): "));
  assert.ok(threadResumeFailedLine("Code review", 2, "t", MESSAGE, { _tag: "Stage", number: 1, title: "t", steps: [{ id: "S1", label: "l", text: "x", record: null }] }).startsWith("Code review (stage 1): "));
});

test("property: the line contains the thread id and the message trimmed", () => {
  fc.assert(
    fc.property(fc.string({ minLength: 1, maxLength: 30 }), fc.string({ maxLength: 60 }).filter((m) => m.trim().length > 0), fc.integer({ min: 1, max: 99 }), (thread, message, round) => {
      const line = threadResumeFailedLine("Plan review", round, thread, message);
      assert.ok(line.includes(thread));
      assert.ok(line.includes(message.trim()));
    }),
    { numRuns: 200 },
  );
});

test("after the loop fell back, the line says the round goes to the fallback reviewer, naming no new thread (W1-R1-1)", () => {
  const stage = { _tag: "Stage", number: 1, title: "t", steps: [{ id: "S1", label: "l", text: "x", record: null }] } as const;
  const line = resumeRefusedToFallbackLine("Code review", 3, "thread-b", `  ${MESSAGE}\n`, stage);
  assert.ok(line.startsWith("Code review (stage 1): "), line);
  assert.ok(line.includes("thread-b") && line.includes(`(${MESSAGE})`) && line.includes("round 3 goes to the fallback reviewer"), line);
  assert.ok(!line.includes("starts a new thread"), line);
  assert.ok(!line.replaceAll(theRoleAndAgent("codex"), "").includes("Codex"), line);
  assert.ok(resumeRefusedToFallbackLine("Plan review", 1, "t", MESSAGE).startsWith("Plan review: "));
});
