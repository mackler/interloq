// Issue #276: the lines of the fallback and of a Claude Code reviewer's session refused as too long, from one value.
import assert from "node:assert/strict";
import { test } from "node:test";
import { theRoleAndAgent } from "../src/agents.ts";
import fc from "fast-check";
import * as prompts from "../src/prompts.ts";

test("the fallback's line names the heading, the cycle, Codex's message, the model and the pass, and the return to Codex (role names)", () => {
  fc.assert(
    fc.property(fc.string({ minLength: 1 }), fc.integer({ min: 1, max: 99 }), fc.string({ minLength: 1 }).filter((t) => t.trim() !== ""), fc.string({ minLength: 1 }), fc.constantFrom("check" as const, "review" as const), (heading, round, declined, model, pass) => {
      const line = prompts.fallbackReviewerLine(heading, round, declined, model, pass);
      for (const part of [heading, `cycle ${round}`, declined.trim(), model, `rest of this ${pass}`, `starts with ${theRoleAndAgent("codex")} again`]) assert.ok(line.includes(part), part);
    }),
  );
  assert.ok(prompts.fallbackReviewerLine("Code review 1", 2, "", "m", "review").includes(`${theRoleAndAgent("codex")} declined (a limit)`));
});

test("the too-long line names the session, the cause and the round going on in a new session", () => {
  const line = prompts.reviewSessionTooLongLine("Planning phase 1", 3, "r-9", "Prompt is too long ");
  for (const part of ["Planning phase 1", "r-9", "(Prompt is too long)", "round 3 goes on in a new session"]) assert.ok(line.includes(part), part);
});
