// Issue #268: the lines of the escalation on a full Codex context window, and the halt's text.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { theRoleAndAgent } from "../src/agents.ts";
import type { ContextFullStep } from "../src/contextFull.ts";
import { contextFullHaltText, contextFullLine, type ReviewPart } from "../src/prompts.ts";
import { CONTEXT_FULL_261 } from "./contextFull261.ts";
import { namesAgentBare } from "./roleNamesFixtures.ts";

type Step = Exclude<ContextFullStep, "halt">;
const STEPS: readonly Step[] = ["newThread", "anotherThread", "shorterRequest", "fallback"];
const CLAUSES: Readonly<Record<Step, string>> = {
  newThread: "starts a new thread",
  anotherThread: "tries once more in another new thread with the same request",
  shorterRequest: "tries a new thread with a shorter request",
  fallback: "goes to the fallback reviewer",
};
const STAGE: ReviewPart = { _tag: "Stage", number: 1, title: "t", steps: [{ id: "S1", label: "l", text: "x", record: null }] };
const AGENT_FREE = "stream closed: out of room";

test("each step's line names the heading, the part, the message, the round, the thread and its step", () => {
  for (const step of STEPS) {
    const held = contextFullLine("Code review", 3, "thread-a", `  ${AGENT_FREE}\n`, step, STAGE);
    assert.ok(held.startsWith("Code review (stage 1): "), held);
    assert.ok(held.includes(`(${AGENT_FREE})`), held);
    assert.ok(held.includes("thread thread-a"), held);
    assert.ok(held.includes(`round 3 ${CLAUSES[step]}`), held);
    const first = contextFullLine("Plan review", 2, null, AGENT_FREE, step);
    assert.ok(first.startsWith("Plan review: "), first);
    assert.ok(first.includes(`a new thread of ${theRoleAndAgent("codex")}`), first);
    assert.ok(contextFullLine("Code review", 2, null, AGENT_FREE, step, { _tag: "Whole" }).startsWith("Code review (the whole work): "));
    assert.ok(!namesAgentBare(held) && !namesAgentBare(first), held);
  }
});

test("the #261 message stands trimmed and unchanged in every step's line", () => {
  for (const step of STEPS) assert.ok(contextFullLine("Code review", 6, null, ` ${CONTEXT_FULL_261} `, step).includes(CONTEXT_FULL_261.trim()));
});

test("property: the line contains the heading, the round and the message, and the four steps' lines differ", () => {
  fc.assert(
    fc.property(fc.string({ minLength: 1, maxLength: 20 }), fc.integer({ min: 1, max: 99 }), fc.string({ maxLength: 60 }).filter((m) => m.trim().length > 0), (heading, round, message) => {
      const lines = STEPS.map((step) => contextFullLine(heading, round, null, message, step));
      for (const line of lines) {
        assert.ok(line.startsWith(heading));
        assert.ok(line.includes(`round ${round} `));
        assert.ok(line.includes(message.trim()));
      }
      assert.equal(new Set(lines).size, STEPS.length);
    }),
    { numRuns: 200 },
  );
});

test("the halt's text names the message and the count of new threads", () => {
  assert.ok(contextFullHaltText(` ${CONTEXT_FULL_261}`, 1).includes(CONTEXT_FULL_261.trim()));
  assert.ok(contextFullHaltText("m", 1).includes("1 new thread of"));
  assert.ok(contextFullHaltText("m", 2).includes("2 new threads of"));
  assert.ok(contextFullHaltText("m", 3).includes("no fallback reviewer could take the review"));
  assert.ok(!namesAgentBare(contextFullHaltText(AGENT_FREE, 2)));
});
