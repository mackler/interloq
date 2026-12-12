// Issue #280: the questions Interloq composes, their origin line, question, lead, fallback context, facts, history and
// options, name the implementer and the reviewer, never an agent bare.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { theRoleAndAgent } from "../src/agents.ts";
import * as prompts from "../src/prompts.ts";
import type { PauseOrigin, QuestionOrigin } from "../src/question.ts";
import { type ExpectedRole, namesAgentBare, namesRole } from "./roleNamesFixtures.ts";

const free = fc.stringMatching(/^[a-z0-9 ]{1,20}$/).filter((s) => !/codex|claude/i.test(s));
const pauses: readonly [PauseOrigin, ExpectedRole][] = [
  [{ pause: "reraised", id: "P1-R1-1" }, "both"],
  [{ pause: "secondClarification", id: "P1-R1-1" }, "implementer"],
  [{ pause: "disputedSelfCorrection", id: "P1-R1-1" }, "implementer"],
  [{ pause: "reversal", id: "P1-R2-1", reverses: "P1-R1-1" }, "reviewer"],
  [{ pause: "repeatedUnderNewId", id: "P1-R2-1", repeats: "P1-R1-1" }, "both"],
  [{ pause: "authorityResolution", id: "P1-R1-1" }, "implementer"],
  [{ pause: "idle", idle: 2 }, "implementer"],
];
const origins: readonly [QuestionOrigin, ExpectedRole][] = [
  [{ kind: "clarification", id: "Q1" }, "both"],
  [{ kind: "followUp", id: "F1" }, "implementer"],
  [{ kind: "reply" }, "implementer"],
  [{ kind: "planner", heading: "Planning" }, "implementer"],
  [{ kind: "relayed" }, "implementer"],
  [{ kind: "permission", tool: "Bash", input: "ls" }, "implementer"],
  [{ kind: "pause", heading: "Planning", pass: "review", pause: "reraised", id: "P1-R1-1" }, "both"],
  [{ kind: "limit", heading: "Planning", pass: "review", limit: 5 }, "reviewer"],
  [{ kind: "unchanged", heading: "Planning", pass: "review", fileLabel: "plan.json", accepted: ["A"] }, "implementer"],
  [{ kind: "transport", agent: "codex", what: "a review", attempts: 3, fault: "x" }, "reviewer"],
  [{ kind: "tracker", tracker: "GitHub", what: "reading item 1", attempts: 3, fault: "x" }, "none"],
  [{ kind: "suiteStopped", command: "npm test", suite: 2, stops: 2, reason: "x" }, "none"],
];
type Row = Readonly<{ name: string; text: string; role: ExpectedRole }>;
const rows: readonly Row[] = [
  ...origins.map(([o, role]): Row => ({ name: `originLine ${o.kind}`, text: prompts.originLine(o, null), role: o.kind === "pause" || o.kind === "limit" || o.kind === "unchanged" || o.kind === "transport" || o.kind === "tracker" || o.kind === "suiteStopped" ? "none" : role })),
  ...origins.map(([o, role]): Row => ({ name: `fallbackContext ${o.kind}`, text: prompts.fallbackContext(o), role: role === "none" ? "none" : "both" })),
  ...pauses.map(([p, role]): Row => ({ name: `pauseLead ${p.pause}`, text: prompts.pauseLead(p), role })),
  ...pauses.map(([p]): Row => ({ name: `pauseQuestion ${p.pause}`, text: prompts.pauseQuestion(p, "review"), role: "none" })),
  { name: "TASK_DISPUTE_QUESTION", text: prompts.TASK_DISPUTE_QUESTION, role: "both" },
  { name: "REPLY_QUESTION", text: prompts.REPLY_QUESTION, role: "implementer" },
  { name: "INTERLOQ_SENTENCE", text: prompts.INTERLOQ_SENTENCE, role: "both" },
  { name: "taskDisputeContext", text: prompts.taskDisputeContext("Question review"), role: "both" },
  { name: "TASK_DISPUTE_FACT", text: prompts.TASK_DISPUTE_FACT, role: "both" },
  { name: "TASK_DISPUTE_ENTRY_MARK", text: prompts.TASK_DISPUTE_ENTRY_MARK, role: "implementer" },
  { name: "CODEX_SAYS", text: prompts.CODEX_SAYS, role: "reviewer" },
  { name: "unchangedQuestion", text: prompts.unchangedQuestion("Planning", "plan.json"), role: "implementer" },
  { name: "limitQuestion", text: prompts.limitQuestion("Planning", 5), role: "reviewer" },
  { name: "limitOptionDescriptions", text: Object.values(prompts.limitOptionDescriptions("p")).join(" "), role: "both" },
  { name: "PERMISSION_DENY_DESCRIPTION", text: prompts.PERMISSION_DENY_DESCRIPTION, role: "implementer" },
  { name: "permissionQuestion", text: prompts.permissionQuestion("Bash", { command: "ls" }), role: "implementer" },
  { name: "limitFacts", text: prompts.limitFacts("Planning", 5, [1, 2], "review"), role: "reviewer" },
  { name: "unchangedFacts", text: prompts.unchangedFacts("Planning", "plan.json", ["A"], "review"), role: "both" },
  { name: "RESOLUTION_PROPOSED", text: prompts.RESOLUTION_PROPOSED, role: "implementer" },
  { name: "TERMS_OFFER_LINE", text: prompts.TERMS_OFFER_LINE, role: "implementer" },
  { name: "followClaudeCodeKeeps", text: prompts.followClaudeCodeKeeps({ reviewer: { kind: "none" }, planner: { kind: "none" } }), role: "none" },
  { name: "followCodexCost true", text: prompts.followCodexCost(true), role: "both" },
  { name: "followCodexCost false", text: prompts.followCodexCost(false), role: "implementer" },
];
const freeRows = (a: string, b: string, c: string): readonly Row[] => [
  { name: "reviewEntryLine", text: prompts.reviewEntryLine(1, a, "rejected it", b), role: "both" },
  { name: "selfCorrectionLine", text: prompts.selfCorrectionLine(1, "withdrew it", a), role: "implementer" },
  { name: "reviewerPositionLine", text: prompts.reviewerPositionLine(a, b), role: "reviewer" },
  { name: "plannerPositionLine", text: prompts.plannerPositionLine(a, b), role: "implementer" },
  { name: "claudeAnswers", text: prompts.claudeAnswers(a, c), role: "implementer" },
  { name: "workEffectsFact", text: prompts.workEffectsFact({ reviewer: { kind: "differs", difference: a as never }, planner: { kind: "none" } }), role: "both" },
  { name: "followCodexChanges", text: prompts.followCodexChanges({ reviewer: { kind: "differs", difference: a as never }, planner: { kind: "none" } }), role: "both" },
  { name: "reviewerEffectLine", text: prompts.reviewerEffectLine({ kind: "differs", difference: b }), role: "reviewer" },
  { name: "plannerEffectLine", text: prompts.plannerEffectLine({ kind: "none" }), role: "implementer" },
];

test("each composed question's text names the roles, and no agent stands bare", () => {
  for (const r of rows) {
    assert.ok(namesRole(r.text, r.role), `${r.name}: no ${r.role} in ${r.text}`);
    assert.ok(!namesAgentBare(r.text), `${r.name}: an agent stands bare in ${r.text}`);
  }
  assert.ok(prompts.INTERLOQ_SENTENCE.includes(theRoleAndAgent("claude")), prompts.INTERLOQ_SENTENCE);
  fc.assert(
    fc.property(free, free, free, (a, b, c) => {
      for (const r of freeRows(a, b, c)) {
        assert.ok(namesRole(r.text, r.role), `${r.name}: no ${r.role} in ${r.text}`);
        assert.ok(!namesAgentBare(r.text), `${r.name}: an agent stands bare in ${r.text}`);
      }
    }),
    { numRuns: 30 },
  );
});
