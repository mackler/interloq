// Issue #280: every line about one agent as such names the role and the agent ("Reviewer (Codex): …"), and no agent
// stands bare; a line about no agent names none. Each row states its expected role and its expected agent clause.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { AGENT_DISPLAY, AGENTS, CLAUDE_AGENTS, ROLE_DISPLAY, roleAndAgent, roleOf, theRoleAndAgent, type Agent } from "../src/agents.ts";
import * as prompts from "../src/prompts.ts";
import { describeEvent } from "../src/uiEvents.ts";
import { renderUsage, type UsageSummary } from "../src/usage.ts";
import { NETWORK_CODES } from "../src/transport.ts";
import {
  CODEX_CAPACITY_TYPE,
  CODEX_QUOTA_TYPE,
  CODEX_RATE_LIMIT_TYPE,
  CODEX_USAGE_LIMIT_TYPE,
  type LimitWaitBasis,
  type TimeZoneName,
  timeZoneOf,
} from "../src/limitReset.ts";
import { Result } from "effect";
import { type ExpectedRole, namesAgentBare, namesRole } from "./roleNamesFixtures.ts";

const free = fc.stringMatching(/^[a-z0-9 ]{0,20}$/).filter((s) => !/codex|claude/i.test(s));
const agent = fc.constantFrom(...AGENTS);
const claudeAgent = fc.constantFrom(...CLAUDE_AGENTS);
const reviewing = fc.constantFrom<Agent>("codex", "claudeReviewer");
const limitType = fc.constantFrom<string | null>(
  null,
  "five_hour",
  "seven_day",
  CODEX_RATE_LIMIT_TYPE,
  CODEX_CAPACITY_TYPE,
  CODEX_USAGE_LIMIT_TYPE,
  CODEX_QUOTA_TYPE,
);
const zone = fc.constantFrom<TimeZoneName | null>(null, ...(["UTC", "Europe/Berlin"] as const).map((z) => Result.getOrThrow(timeZoneOf(z))));
const ms = fc.integer({ min: 0, max: 2_000_000_000_000 });
const basis: fc.Arbitrary<LimitWaitBasis> = fc.oneof(
  zone.map((z) => ({ kind: "reset" as const, assumedZone: z })),
  fc.tuple(ms, zone).map(([n, z]) => ({ kind: "pastReset" as const, namedMs: n, assumedZone: z })),
  fc.tuple(fc.integer({ min: 1, max: 9 }), fc.option(fc.tuple(ms, zone).map(([n, z]) => ({ namedMs: n, assumedZone: z })), { nil: null })).map(([a, p]) => ({ kind: "noKnownEnd" as const, attempt: a, passed: p })),
);

type Row = Readonly<{ name: string; arb: fc.Arbitrary<Readonly<{ text: string; agent: Agent | null; role: ExpectedRole }>> }>;
const byAgent = <T,>(gen: fc.Arbitrary<T>, f: (a: Agent, x: T) => string, agents: fc.Arbitrary<Agent> = agent) =>
  fc.tuple(agents, gen).map(([a, x]) => ({ text: f(a, x), agent: a, role: roleOf(a) as ExpectedRole }));
const fixed = (text: string, role: ExpectedRole) => fc.constant({ text, agent: null, role });

const rows: readonly Row[] = [
  { name: "transportRetryLine", arb: byAgent(free, (a, f) => prompts.transportRetryLine(a, 1, 3, 5, f)) },
  { name: "usageLimitWaitLine", arb: byAgent(fc.tuple(limitType, basis, ms, fc.option(free, { nil: null })), (a, [l, b, u, m]) => prompts.usageLimitWaitLine(a, l, b, u, m)) },
  { name: "limitRefusalsLine", arb: byAgent(fc.tuple(limitType, ms), (a, [l, t]) => prompts.limitRefusalsLine(a, l, 2, t, t, t)) },
  { name: "longWaitEndText", arb: byAgent(fc.tuple(limitType, ms), (a, [l, t]) => prompts.longWaitEndText(a, l, t, t + 7_200_000)) },
  { name: "usageLimitTryingAgainLine", arb: byAgent(limitType, (a, l) => prompts.usageLimitTryingAgainLine(a, l)) },
  { name: "limitRefusalLine", arb: byAgent(free, (a, m) => prompts.limitRefusalLine(a, m)) },
  { name: "waitEndedLine usageLimit", arb: byAgent(limitType, (a, l) => prompts.waitEndedLine({ kind: "usageLimit", agent: a, limitType: l })) },
  { name: "waitEndedLine retry", arb: byAgent(fc.constant(0), (a) => prompts.waitEndedLine({ kind: "retry", agent: a })) },
  { name: "waitEndedLine network", arb: byAgent(fc.constant(0), (a) => prompts.waitEndedLine({ kind: "network", agent: a })) },
  { name: "backgroundRetryLine", arb: byAgent(free, (a, w) => prompts.backgroundRetryLine(a, w, 2, 300)) },
  { name: "networkRetryLine", arb: byAgent(fc.tuple(free, fc.constantFrom(...NETWORK_CODES)), (a, [w, c]) => prompts.networkRetryLine(a, w, c, 1, 5)) },
  { name: "usageLimitLiftedLine", arb: byAgent(limitType, (a, l) => prompts.usageLimitLiftedLine(a, l, 60_000)) },
  { name: "transportRecoveredLine", arb: byAgent(fc.constant(0), (a) => prompts.transportRecoveredLine(a)) },
  { name: "transportExhaustedQuestion", arb: byAgent(free, (a, w) => prompts.transportExhaustedQuestion(a, w)) },
  { name: "transportDecisionLine", arb: byAgent(free, (a, w) => prompts.transportDecisionLine("retry", a, w)) },
  { name: "transportDecisionLine stop", arb: byAgent(free, (a, w) => prompts.transportDecisionLine("stop", a, w)) },
  { name: "originLine transport", arb: byAgent(free, (a, w) => prompts.originLine({ kind: "transport", agent: a, what: w, attempts: 3, fault: "x" }, null)) },
  { name: "agentUnreachableText", arb: byAgent(free, (a, f) => prompts.agentUnreachableText(a, 3, f)) },
  { name: "transportFacts", arb: byAgent(free, (a, w) => prompts.transportFacts(a, w, 3, "x")) },
  { name: "transportBesideLine", arb: byAgent(free, (a, w) => prompts.transportBesideLine(a, w, 2, 300)) },
  { name: "threadRestartLine", arb: byAgent(free, (a, h) => prompts.threadRestartLine(h, 2, 600, 500, a), reviewing) },
  { name: "threadResumeFailedLine", arb: byAgent(free, (_a, h) => prompts.threadResumeFailedLine(h, 2, "t-1", "x"), fc.constant<Agent>("codex")) },
  { name: "reviewSessionTooLongLine", arb: byAgent(free, (_a, h) => prompts.reviewSessionTooLongLine(h, 2, "s-1", "x"), fc.constant<Agent>("claudeReviewer")) },
  { name: "costWarningLine", arb: byAgent(fc.option(free, { nil: null }), (a, s) => prompts.costWarningLine(a as "claude" | "claudeReviewer", s, 6, 5), claudeAgent) },
  { name: "sessionReplacedLine", arb: byAgent(free, (_a, s) => prompts.sessionReplacedLine(s, "x"), fc.constant<Agent>("claude")) },
  { name: "CODEX_REASONING_NAME", arb: fc.constant({ text: prompts.CODEX_REASONING_NAME, agent: "codex" as Agent, role: "reviewer" as ExpectedRole }) },
  { name: "describeEvent AgentCallStarted", arb: byAgent(fc.constant(0), (a) => describeEvent({ _tag: "AgentCallStarted", agent: a, purpose: "review", callId: "c-1" })) },
  { name: "describeEvent ToolUsed", arb: byAgent(free, (a, t) => describeEvent({ _tag: "ToolUsed", agent: a, tool: "Read", target: t, callId: "c-1" })) },
  { name: "describeEvent AgentCallEnded", arb: byAgent(fc.boolean(), (a, ok) => describeEvent({ _tag: "AgentCallEnded", agent: a, ok, callId: "c-1" })) },
  { name: "describeEvent AgentReconnecting", arb: byAgent(free, (a, d) => describeEvent({ _tag: "AgentReconnecting", agent: a, by: "sdk", attempt: 1, of: 3, delayMs: 100, detail: d, callId: "c-1" })) },
  { name: "UNREADABLE_EVENT_TEXT", arb: fixed(prompts.UNREADABLE_EVENT_TEXT, "none") },
  { name: "describeEvent ClaudeSaid", arb: free.map((t) => ({ text: describeEvent({ _tag: "ClaudeSaid", text: t, running: [] }), agent: null, role: "implementer" as ExpectedRole })) },
];

test("each line about an agent names its role and agent, and no agent stands bare (role names)", () => {
  for (const row of rows)
    fc.assert(
      fc.property(row.arb, ({ text, agent: a, role }) => {
        assert.ok(namesRole(text, role), `${row.name}: no ${role} in ${text}`);
        assert.ok(!namesAgentBare(text), `${row.name}: an agent stands bare in ${text}`);
        if (a !== null) assert.ok(text.includes(roleAndAgent(a)) || text.includes(theRoleAndAgent(a)), `${row.name}: no ${roleAndAgent(a)} in ${text}`);
      }),
      { numRuns: 30 },
    );
});

// S15 (W1-R1-3-6): the fallback's line names the declining reviewer (Codex) and the fallback with its model.
test("fallbackReviewerLine names the declining reviewer and the fallback with its model (role names)", () => {
  fc.assert(
    fc.property(free, free, free, fc.constantFrom<prompts.PassNoun>("check", "review"), (heading, declined, model, pass) => {
      const text = prompts.fallbackReviewerLine(heading, 2, declined, model, pass);
      assert.ok(namesRole(text, "reviewer"), text);
      assert.ok(!namesAgentBare(text), text);
      assert.ok(text.includes(theRoleAndAgent("codex")), text);
      assert.ok(text.includes(`${ROLE_DISPLAY.reviewer.phrase} (${AGENT_DISPLAY.claudeReviewer.program}, ${model})`), text);
    }),
    { numRuns: 30 },
  );
});

const summary = (over: Partial<UsageSummary>): UsageSummary => ({ claudeCalls: 2, reviewerCalls: 1, reviewerSessions: 1, reviewerCostUsd: 1, claudeSessions: 1, unidentifiedCalls: 0, costUsd: 3, codexTurns: 4, inputTokens: 10, outputTokens: 5, limitWaits: 2, waitedMs: 60_000, lastInterrupted: false, ...over });

test("the usage summary names each agent by role and agent, and the waits by no agent (role names)", () => {
  const text = renderUsage(summary({}), "usage.jsonl");
  assert.ok(text.includes(roleAndAgent("claude")) && text.includes(roleAndAgent("claudeReviewer")) && text.includes(roleAndAgent("codex")), text);
  assert.ok(!namesAgentBare(text), text);
  assert.match(text, /Waited for the agents' usage limits: 2 times/);
  assert.doesNotMatch(text.slice(text.indexOf("Waited")), /implementer/i);
});
