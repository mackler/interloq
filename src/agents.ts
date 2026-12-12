// The agents that collaborate in a run, stated once (pure, no imports, also imported by the browser; issue #251). Every
// presentation of an agent as such derives from this table (who acted derives from ROLE_DISPLAY below, issue #280): the program's texts take `name`, and the page `short` (issue #5). Adding
// an agent means an entry of AGENTS and AGENT_DISPLAY and its adapter's mapping of its refusals into a LimitRefusal of
// src/limitReset.ts; the limit's wait, its records and the page name no agent.

export const AGENTS = ["claude", "codex", "claudeReviewer"] as const;
export type Agent = (typeof AGENTS)[number];
/** Issue #276: the agents run by Claude Code, the coding agent and a Claude Code reviewer, whose usage lines share one shape. */
export const CLAUDE_AGENTS = ["claude", "claudeReviewer"] as const;
export type ClaudeAgent = (typeof CLAUDE_AGENTS)[number];
export const AGENT_DISPLAY: Readonly<Record<Agent, Readonly<{ name: string; short: string; program: string }>>> = {
  claude: { name: "Claude Code", short: "Claude", program: "Claude Code" },
  codex: { name: "Codex", short: "Codex", program: "Codex" },
  claudeReviewer: { name: "Claude Code reviewer", short: "Claude reviewer", program: "Claude Code" },
};

// Issue #280: the roles an agent holds in a run. Whoever acted is presented by its role, from ROLE_DISPLAY; an agent as
// such (a limit, a refusal, a session) by its role and its program in a parenthesis, "the reviewer (Codex)".
export const ROLES = ["implementer", "reviewer"] as const;
export type Role = (typeof ROLES)[number];
/** `name` starts a sentence or labels a thing; `phrase` stands inside a sentence. */
export const ROLE_DISPLAY: Readonly<Record<Role, Readonly<{ name: string; phrase: string }>>> = {
  implementer: { name: "Implementer", phrase: "the implementer" },
  reviewer: { name: "Reviewer", phrase: "the reviewer" },
};
export const roleOf = (agent: Agent): Role => {
  switch (agent) {
    case "claude":
      return "implementer";
    case "codex":
    case "claudeReviewer":
      return "reviewer";
  }
};
export const roleName = (agent: Agent): string => ROLE_DISPLAY[roleOf(agent)].name;
export const roleAndAgent = (agent: Agent): string => `${roleName(agent)} (${AGENT_DISPLAY[agent].program})`;
export const theRoleAndAgent = (agent: Agent): string => `${ROLE_DISPLAY[roleOf(agent)].phrase} (${AGENT_DISPLAY[agent].program})`;
