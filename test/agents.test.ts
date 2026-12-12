// Issue #276: every agent has a display entry, and no two agents share a name, so a line naming an agent names one.
import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENT_DISPLAY, AGENTS, CLAUDE_AGENTS } from "../src/agents.ts";

test("every agent has a display entry, and no two share a name or a short name", () => {
  assert.deepEqual(Object.keys(AGENT_DISPLAY).sort(), [...AGENTS].sort());
  assert.equal(new Set(AGENTS.map((a) => AGENT_DISPLAY[a].name)).size, AGENTS.length);
  assert.equal(new Set(AGENTS.map((a) => AGENT_DISPLAY[a].short)).size, AGENTS.length);
});

test("the Claude agents are agents, and the reviewer is named the Claude Code reviewer", () => {
  for (const a of CLAUDE_AGENTS) assert.ok((AGENTS as readonly string[]).includes(a));
  assert.equal(AGENT_DISPLAY.claudeReviewer.name, "Claude Code reviewer");
});

// Issue #280: the roles, stated once beside the agents.
import fc from "fast-check";
import { ROLES, ROLE_DISPLAY, roleOf, roleName, roleAndAgent, theRoleAndAgent } from "../src/agents.ts";

test("roleOf: Claude Code implements, Codex and the Claude Code reviewer review", () => {
  assert.equal(roleOf("claude"), "implementer");
  assert.equal(roleOf("codex"), "reviewer");
  assert.equal(roleOf("claudeReviewer"), "reviewer");
});

test("every role has a display entry naming no agent", () => {
  assert.deepEqual(Object.keys(ROLE_DISPLAY).sort(), [...ROLES].sort());
  for (const r of ROLES) {
    assert.doesNotMatch(ROLE_DISPLAY[r].name, /codex|claude/i);
    assert.doesNotMatch(ROLE_DISPLAY[r].phrase, /codex|claude/i);
  }
});

test("roleName and the role-and-agent texts derive from the two tables", () => {
  fc.assert(
    fc.property(fc.constantFrom(...AGENTS), (a) => {
      const role = ROLE_DISPLAY[roleOf(a)];
      assert.equal(roleName(a), role.name);
      assert.equal(roleAndAgent(a), `${role.name} (${AGENT_DISPLAY[a].program})`);
      assert.equal(theRoleAndAgent(a), `${role.phrase} (${AGENT_DISPLAY[a].program})`);
    }),
  );
  assert.equal(roleAndAgent("codex"), "Reviewer (Codex)");
  assert.equal(theRoleAndAgent("claudeReviewer"), "the reviewer (Claude Code)");
});
