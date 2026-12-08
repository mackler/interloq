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
