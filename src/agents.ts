// The agents that collaborate in a run, stated once (pure, no imports, also imported by the browser; issue #251). Every
// presentation of an agent derives from this table: the program's texts take `name`, the page `short` (issue #5), and a description of an agent its `role`. Adding
// an agent means an entry of AGENTS and AGENT_DISPLAY and its adapter's mapping of its refusals into a LimitRefusal of
// src/limitReset.ts; the limit's wait, its records and the page name no agent.

export const AGENTS = ["claude", "codex", "claudeReviewer"] as const;
export type Agent = (typeof AGENTS)[number];
/** Issue #276: the agents run by Claude Code, the coding agent and a Claude Code reviewer, whose usage lines share one shape. */
export const CLAUDE_AGENTS = ["claude", "claudeReviewer"] as const;
export type ClaudeAgent = (typeof CLAUDE_AGENTS)[number];
export const AGENT_DISPLAY: Readonly<Record<Agent, Readonly<{ name: string; short: string; role: string }>>> = {
  claude: { name: "Claude Code", short: "Claude", role: "the coding agent" },
  codex: { name: "Codex", short: "Codex", role: "the reviewing agent" },
  claudeReviewer: { name: "Claude Code reviewer", short: "Claude reviewer", role: "the reviewing agent" },
};
