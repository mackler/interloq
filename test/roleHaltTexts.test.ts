// Issue #280: the halt texts the page shows after "HALTED: " and conversation.md records name the implementer and the
// reviewer; the Claude Code errors carry their agent, decoded as the implementer where an older record lacks it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { guardedCallPhrase } from "../src/prompts.ts";
import { AGENTS, type ClaudeAgent, CLAUDE_AGENTS, ROLE_DISPLAY, roleAndAgent, roleOf, theRoleAndAgent } from "../src/agents.ts";
import { AcceptedWithoutChange, AgentReplyInvalid, ClaudeCallFailed, ClaudeSessionTooLong, CodexCallFailed, decodeRunError, describe, ProjectChanged, RecordsChanged, ReviewedFileChanged } from "../src/errors.ts";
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
  for (const call of ["workResponse", "context"] as const) {
    const implementer = describe(new RecordsChanged({ call, changes: changed }));
    assert.ok(namesRole(implementer, "implementer") && !namesAgentBare(implementer), implementer);
  }
  const reviewer = describe(new RecordsChanged({ call: "reviewTurn", changes: changed }));
  assert.ok(namesRole(reviewer, "reviewer"), reviewer);
  assert.ok(reviewer.includes(theRoleAndAgent("claudeReviewer")), reviewer);
  assert.ok(!reviewer.includes(ROLE_DISPLAY.implementer.phrase), reviewer);
  assert.ok(!namesAgentBare(reviewer), reviewer);
});

test("RecordsChanged decodes its call", () => {
  const changed = [{ kind: "removed", path: "requirements.md" }];
  assert.deepEqual(decodeRunError({ _tag: "RecordsChanged", call: "context", changes: changed }), { _tag: "RecordsChanged", call: "context", changes: changed });
  assert.deepEqual(decodeRunError({ _tag: "RecordsChanged", call: "reviewTurn", changes: changed }), { _tag: "RecordsChanged", call: "reviewTurn", changes: changed });
  // Issue #265: the call is required, and only a guarded call decodes.
  assert.equal(decodeRunError({ _tag: "RecordsChanged", changes: [] }), null);
  assert.equal(decodeRunError({ _tag: "RecordsChanged", call: "codex", changes: [] }), null);
});

// Code review 3 (S31): the texts the refactor of the halts' shared sentence must keep, written out as literals.
test("halt texts kept by the refactor", () => {
  assert.equal(
    describe(new ProjectChanged({ during: "planning", fileLabel: null, changes: [] })),
    "the project outside plan-review/ changed during a planning-phase call. Either the implementer changed it, or another process did (for example another session of the implementer (Claude Code) in the same project).",
  );
  const review = "the project or plan.json changed during a review. Either the reviewer changed it, or another process did.";
  assert.equal(describe(new ProjectChanged({ during: "review", fileLabel: "plan.json", changes: [] })), review);
  assert.equal(describe(new ReviewedFileChanged({ fileLabel: "plan.json", changes: [] })), review);
  assert.equal(
    describe(new RecordsChanged({ call: "workResponse", changes: [] })),
    `a record under plan-review/ changed during ${guardedCallPhrase("workResponse")} of the implementer, which may not change a record. Either the implementer changed it, or another process did.`,
  );
  assert.equal(
    describe(new RecordsChanged({ call: "context", changes: [] })),
    `a record under plan-review/ changed during ${guardedCallPhrase("context")} of the implementer, which may not change a record. Either the implementer changed it, or another process did.`,
  );
  assert.equal(
    describe(new RecordsChanged({ call: "reviewTurn", changes: [] })),
    "a record under plan-review/ changed during a review turn of the reviewer (Claude Code) (a review turn may not change any file). Either the reviewer changed it, or another process did.",
  );
});

// Code review 3 (S34, W3-R5-5-1): a reply invalid twice names its agent's role, as src/review.ts builds the error.
test("AgentReplyInvalid names the role of its agent", () => {
  for (const a of AGENTS) {
    const text = describe(new AgentReplyInvalid({ agent: theRoleAndAgent(a), issue: "schema mismatch", files: ["invalid-replies/a.json"] }));
    assert.ok(namesRole(text, roleOf(a)), text);
    assert.ok(text.includes(theRoleAndAgent(a)), text);
    assert.ok(!namesAgentBare(text), text);
  }
});
