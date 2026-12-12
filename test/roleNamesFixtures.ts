// Issue #280: the predicates of the role names' tests. An agent is named only in a parenthesis right after a role
// ("the reviewer (Codex)", "Reviewer (Claude Code, x)"); besides that, only "Codex CLI" and "Codex login" may stand bare.
import { ROLE_DISPLAY, ROLES, type Role } from "../src/agents.ts";

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const roleWords = ROLES.flatMap((r) => [ROLE_DISPLAY[r].name, ROLE_DISPLAY[r].phrase]);
const clause = new RegExp(`(${roleWords.map(escape).join("|")}) \\([^()]*\\)`, "gi");

/** The text with every agent clause after a role, and the program names "Codex CLI" and "Codex login", removed. */
export const withoutAgentClauses = (text: string): string => text.replace(clause, "$1").replace(/\bCodex (CLI|login)\b/g, "");
/** Whether the text names an agent anywhere but in a clause after a role. */
export const namesAgentBare = (text: string): boolean => /\b(codex|claude)\b/i.test(withoutAgentClauses(text));
export type ExpectedRole = Role | "both" | "none";
const hasRole = (text: string, role: Role): boolean => new RegExp(`\\b(${escape(ROLE_DISPLAY[role].name)}|${escape(ROLE_DISPLAY[role].phrase)})\\b`, "i").test(text);
/** Whether the text names the expected role (or both); `none` is always true. */
export const namesRole = (text: string, expected: ExpectedRole): boolean =>
  expected === "none" ? true : expected === "both" ? hasRole(text, "implementer") && hasRole(text, "reviewer") : hasRole(text, expected);
