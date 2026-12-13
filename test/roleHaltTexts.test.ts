// Issue #280: the halt texts the page shows after "HALTED: " and conversation.md records name the implementer and the
// reviewer; the Claude Code errors carry their agent, decoded as the implementer where an older record lacks it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type ClaudeAgent, CLAUDE_AGENTS, ROLE_DISPLAY, roleAndAgent, theRoleAndAgent } from "../src/agents.ts";
import { AcceptedWithoutChange, ClaudeCallFailed, ClaudeSessionTooLong, CodexCallFailed, decodeRunError, describe, ProjectChanged, RecordsChanged, ReviewedFileChanged } from "../src/errors.ts";
import * as prompts from "../src/prompts.ts";
import { type ExpectedRole, namesAgentBare, namesRole } from "./roleNamesFixtures.ts";

const changes = [{ kind: "content_changed" as const, path: "a.txt" }];
const samples: readonly [string, Parameters<typeof describe>[0], ExpectedRole][] = [
  ["ProjectChanged planning", new ProjectChanged({ during: "planning", fileLabel: null, changes }), "implementer"],
  ["ProjectChanged review", new ProjectChanged({ during: "review", fileLabel: "plan.json", changes }), "reviewer"],
  ["ReviewedFileChanged", new ReviewedFileChanged({ fileLabel: "plan.json", changes }), "reviewer"],
  ["AcceptedWithoutChange", new AcceptedWithoutChange({ fileLabel: "plan.json", accepted: 2 }), "implementer"],
  ["CodexCallFailed", new CodexCallFailed({ message: "turn failed" }), "reviewer"],
];

test("each halt text names its role, and no agent stands bare", () => {
  for (const [name, error, role] of samples) {
    const text = describe(error);
    assert.ok(namesRole(text, role), `${name}: ${text}`);
    assert.ok(!namesAgentBare(text), `${name}: ${text}`);
  }
  assert.ok(describe(new CodexCallFailed({ message: "x" })).includes(theRoleAndAgent("codex")));
});

test("the Claude Code errors name their agent by its role", () => {
  for (const agent of CLAUDE_AGENTS) {
    for (const error of [new ClaudeCallFailed({ message: "authentication failed", agent }), new ClaudeSessionTooLong({ message: "Prompt is too long", agent })]) {
      const text = describe(error);
      assert.ok(text.includes(roleAndAgent(agent)) || text.includes(theRoleAndAgent(agent)), text);
      assert.ok(!namesAgentBare(text), text);
      assert.ok(prompts.haltRecord(text).includes(text));
    }
  }
  const decides = describe(new ClaudeCallFailed({ message: prompts.REVIEWER_DECIDES_NOTHING, agent: "claudeReviewer" }));
  assert.ok(decides.includes(theRoleAndAgent("claudeReviewer")) && !namesAgentBare(decides), decides);
});

test("a recorded Claude Code error without its agent decodes as the implementer's; a current one round-trips", () => {
  assert.equal((decodeRunError({ _tag: "ClaudeCallFailed", message: "m" }) as { agent?: ClaudeAgent } | null)?.agent, "claude");
  assert.equal((decodeRunError({ _tag: "ClaudeSessionTooLong", message: "m" }) as { agent?: ClaudeAgent } | null)?.agent, "claude");
  assert.equal((decodeRunError({ _tag: "ClaudeCallFailed", message: "m", agent: "claudeReviewer" }) as { agent?: ClaudeAgent } | null)?.agent, "claudeReviewer");
});

// Issue #280 (S13): RecordsChanged names the role of the agent whose call the records guard covered.
test("RecordsChanged names the role of its agent", () => {
  const changed = [{ kind: "content_changed" as const, path: "plan.md" }];
  const implementer = describe(new RecordsChanged({ agent: "claude", changes: changed }));
  assert.ok(namesRole(implementer, "implementer") && !namesAgentBare(implementer), implementer);
  const reviewer = describe(new RecordsChanged({ agent: "claudeReviewer", changes: changed }));
  assert.ok(namesRole(reviewer, "reviewer"), reviewer);
  assert.ok(reviewer.includes(theRoleAndAgent("claudeReviewer")), reviewer);
  assert.ok(!reviewer.includes(ROLE_DISPLAY.implementer.phrase), reviewer);
  assert.ok(!namesAgentBare(reviewer), reviewer);
});

test("RecordsChanged decodes its agent", () => {
  const changed = [{ kind: "removed", path: "requirements.md" }];
  assert.deepEqual(decodeRunError({ _tag: "RecordsChanged", changes: changed }), { _tag: "RecordsChanged", agent: "claude", changes: changed });
  assert.deepEqual(decodeRunError({ _tag: "RecordsChanged", agent: "claudeReviewer", changes: changed }), { _tag: "RecordsChanged", agent: "claudeReviewer", changes: changed });
});
