import assert from "node:assert/strict";
import { test } from "node:test";
import { ROLE_DISPLAY, roleAndAgent } from "../src/agents.ts";
import { callCosts, costWarningOf, renderUsage, summarizeUsage, type LimitWait, type UsageLine, type UsageLines } from "../src/usage.ts";

// Findings 9 and 27 of docs/functional-design-review.md; decision Q8 (unknown sessions counted separately).
const claude = (session: string | null, totalCostUsd: number, turns = 1): UsageLine => ({ agent: "claude", session, turns, totalCostUsd });
const only = (calls: readonly UsageLine[]): UsageLines => ({ calls, waits: [], notices: [], began: [], failures: [] });
const noWaits = { limitWaits: 0, waitedMs: 0, lastInterrupted: false, reviewerCalls: 0, reviewerSessions: 0, reviewerCostUsd: 0 };
const codex = (inputTokens: number, outputTokens: number): UsageLine => ({ agent: "codex", thread: "t", inputTokens, outputTokens });

test("summarizeUsage: each identified session counts its last running total; Codex tokens add", () => {
  const summary = summarizeUsage(only([claude("s-1", 0.5), codex(10, 5), claude("s-1", 1.25), claude("s-2", 0.25), codex(20, 1)]));
  assert.deepEqual(summary, { claudeCalls: 3, claudeSessions: 2, unidentifiedCalls: 0, costUsd: 1.5, codexTurns: 2, inputTokens: 30, outputTokens: 6, ...noWaits });
});

// Issue #276: a Claude Code reviewer's sessions are summarized apart from Claude Code's own, and warned about alike.
const reviewer = (session: string, totalCostUsd: number): UsageLine => ({ agent: "claudeReviewer", session, turns: 1, totalCostUsd });
test("summarizeUsage: a Claude Code reviewer's sessions count apart from Claude Code's (role names)", () => {
  const summary = summarizeUsage(only([claude("s-1", 1), reviewer("r-1", 0.5), reviewer("r-1", 0.75), reviewer("r-2", 0.25)]));
  assert.equal(summary.claudeCalls, 1);
  assert.equal(summary.costUsd, 1);
  assert.deepEqual([summary.reviewerCalls, summary.reviewerSessions, summary.reviewerCostUsd], [3, 2, 1]);
  assert.ok(renderUsage(summary, "u").includes(`${roleAndAgent("claudeReviewer")}: 3 calls in 2 sessions, total_cost_usd = 1.00`));
  const reviewerLine = `${roleAndAgent("claudeReviewer")}:`;
  assert.ok(renderUsage(summary, "u").includes(reviewerLine));
  assert.ok(!renderUsage(summarizeUsage(only([claude("s-1", 1)])), "u").includes(reviewerLine));
});
test("costWarningOf: a Claude Code reviewer's request is warned about by its own session", () => {
  assert.equal(costWarningOf([claude("s-1", 1), reviewer("r-1", 2), reviewer("r-1", 9)], "r-1", 5), 7);
});

test("summarizeUsage: lines without a session id are their own sessions and are counted (Q8)", () => {
  const summary = summarizeUsage(only([claude(null, 0.3), claude(null, 0.4), claude("s-1", 1)]));
  assert.equal(summary.unidentifiedCalls, 2);
  assert.equal(summary.claudeSessions, 1);
  assert.equal(summary.costUsd, 1.7);
});

test("renderUsage: the known text, plus the unidentified calls when there are any (role names)", () => {
  const known = renderUsage({ claudeCalls: 3, claudeSessions: 2, unidentifiedCalls: 0, costUsd: 1.5, codexTurns: 2, inputTokens: 30, outputTokens: 6, ...noWaits }, "plan-review/usage.jsonl");
  assert.equal(known, `${roleAndAgent("claude")}: 3 calls in 2 sessions, total_cost_usd = 1.50 (the sessions' last reported running totals, an estimate by the client). ${roleAndAgent("codex")}: 2 turns, 30 input tokens, 6 output tokens. Details: plan-review/usage.jsonl`);
  const unknown = renderUsage({ claudeCalls: 3, claudeSessions: 1, unidentifiedCalls: 2, costUsd: 1.7, codexTurns: 0, inputTokens: 0, outputTokens: 0, ...noWaits }, "plan-review/usage.jsonl");
  assert.ok(unknown.includes(`${roleAndAgent("claude")}: 3 calls in 1 sessions, 2 calls without a session id, total_cost_usd = 1.70`), unknown);
  assert.equal(renderUsage(summarizeUsage(only([])), "plan-review/usage.jsonl"), `${roleAndAgent("claude")}: 0 calls in 0 sessions, total_cost_usd = 0.00 (the sessions' last reported running totals, an estimate by the client). ${roleAndAgent("codex")}: 0 turns, 0 input tokens, 0 output tokens. Details: plan-review/usage.jsonl`);
});

// Issue #68: the waits for a usage limit count as actually spent.
const wait = (fromMs: number, untilMs: number, endedMs: number, outcome: LimitWait["outcome"] = "lifted"): LimitWait => ({ agent: "claude", limitType: "five_hour", basis: outcome === "elapsed" ? "noKnownEnd" : "reset", fromMs, untilMs, endedMs, outcome });
const WEEK = 7 * 24 * 3600 * 1000;

test("summarizeUsage: an interrupted wait for a weekly limit counts the minute it lasted, not the week", () => {
  const summary = summarizeUsage({ calls: [], waits: [wait(0, WEEK, 60_000, "interrupted")] });
  assert.equal(summary.limitWaits, 1);
  assert.equal(summary.waitedMs, 60_000);
  assert.equal(summary.lastInterrupted, true);
});

test("summarizeUsage: a late wakeup counts its actual duration, beyond the scheduled one", () => {
  assert.equal(summarizeUsage({ calls: [], waits: [wait(0, 1000, 1001)] }).waitedMs, 1001);
});

test("renderUsage: the waits, only when there was one, with the last interrupted named (role names)", () => {
  const plain = renderUsage(summarizeUsage(only([])), "plan-review/usage.jsonl");
  const two = renderUsage(summarizeUsage({ calls: [], waits: [wait(0, 3_600_000, 3_600_000), wait(0, 1_800_000, 1_800_000)] }), "plan-review/usage.jsonl");
  assert.equal(two, `${plain} Waited for the agents' usage limits: 2 times, 1:30:00 in all.`);
  const interrupted = renderUsage(summarizeUsage({ calls: [], waits: [wait(0, WEEK, 60_000, "interrupted")] }), "plan-review/usage.jsonl");
  assert.equal(interrupted, `${plain} Waited for the agents' usage limits: 1 time, 1:00 in all (the last interrupted).`);
});

// Issue #280 (S15, W1-R1-3-5): the waits of two agents are counted together, and their sentence names no role.
test("renderUsage: the waits of the implementer and the reviewer, named by no role (role names)", () => {
  const claudeWait: LimitWait = { ...wait(0, 3_600_000, 3_600_000), agent: "claude" };
  const codexWait: LimitWait = { ...wait(0, 1_800_000, 1_800_000), agent: "codex", limitType: "codex_usage_limit" };
  const text = renderUsage(summarizeUsage({ calls: [], waits: [claudeWait, codexWait] }), "plan-review/usage.jsonl");
  const sentence = text.slice(text.indexOf("Waited for"));
  assert.ok(sentence.startsWith("Waited for the agents' usage limits: 2 times"), text);
  assert.ok(!sentence.includes(ROLE_DISPLAY.implementer.phrase) && !sentence.includes(ROLE_DISPLAY.implementer.name), sentence);
});

// Issue #170: a wait whose end was not stated, which ran to its end, counts like one that lifted.
test("summarizeUsage: an elapsed wait counts and sums like a lifted one", () => {
  const elapsed = summarizeUsage({ calls: [], waits: [wait(0, 300_000, 300_000, "elapsed"), wait(0, 300_000, 300_000, "elapsed")] });
  const lifted = summarizeUsage({ calls: [], waits: [wait(0, 300_000, 300_000), wait(0, 300_000, 300_000)] });
  assert.deepEqual(elapsed, lifted);
  assert.equal(elapsed.limitWaits, 2);
  assert.equal(elapsed.waitedMs, 600_000);
});

// Issue #170: the rate-limit notices change no count, cost or wait.
test("summarizeUsage, callCosts and costWarningOf ignore the rate-limit notices", () => {
  const calls: UsageLine[] = [{ agent: "claude", session: "s", turns: 2, totalCostUsd: 1 }, { agent: "claude", session: "s", turns: 1, totalCostUsd: 9 }];
  const notices = [{ agent: "claude" as const, session: "s", info: { status: "rejected", resetsAt: 5 } }, { agent: "claude" as const, session: null, info: { status: "allowed" } }];
  const lines: UsageLines = { calls, waits: [], notices, began: [], failures: [] };
  assert.deepEqual(summarizeUsage(lines), summarizeUsage({ calls, waits: [] }));
});

// Issue #122: the cost of each Claude Code call, attributed to its session, and the warning it decides.
// The main session of the run of 9 Oct 2026 (the task's table): each call's time and cost.
const RUN_OF_9_OCT: readonly (readonly [string, number])[] = [
  ["23:43:56", 1.08], ["23:46:58", 1.05], ["23:48:20", 0.2], ["23:49:36", 0.2], ["23:57:33", 1.15], ["00:16:20", 0.05], ["00:24:06", 2.55],
  ["00:27:57", 2.08], ["08:16:28", 4.67], ["08:19:14", 5.48], ["08:23:31", 5.49], ["09:20:54", 6.8], ["09:24:04", 4.16], ["09:28:03", 4.71], ["09:56:59", 0],
];
/** The session's lines: running totals, as usage.jsonl records them, built from the table's costs. */
const runningTotals = (session: string, costs: readonly number[]): readonly UsageLine[] =>
  costs.reduce<{ total: number; lines: readonly UsageLine[] }>(({ total, lines }, c) => ({ total: total + c, lines: [...lines, claude(session, total + c)] }), { total: 0, lines: [] }).lines;
const near = (a: number | null, b: number): void => assert.ok(a !== null && Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test("callCosts: the run of 9 Oct 2026 gives back each call's cost", () => {
  const costs = callCosts(runningTotals("main", RUN_OF_9_OCT.map(([, c]) => c)));
  assert.equal(costs.length, RUN_OF_9_OCT.length);
  costs.forEach((c, i) => {
    assert.equal(c.session, "main");
    near(c.costUsd, RUN_OF_9_OCT[i][1]);
  });
});

test("costWarningOf with 5: the run of 9 Oct 2026 warns at 08:19:14, 08:23:31 and 09:20:54 and at no other call", () => {
  const lines = runningTotals("main", RUN_OF_9_OCT.map(([, c]) => c));
  const warned = RUN_OF_9_OCT.flatMap(([time], i) => (costWarningOf(lines.slice(0, i + 1), "main", 5) === null ? [] : [time]));
  assert.deepEqual(warned, ["08:19:14", "08:23:31", "09:20:54"]);
  near(costWarningOf(lines.slice(0, 12), "main", 5), 6.8);
});

test("callCosts: two interleaved sessions are measured apart; Codex lines are skipped", () => {
  const costs = callCosts([claude("a", 1), codex(1, 1), claude("b", 2), claude("a", 4), claude("b", 2.5)]);
  assert.deepEqual(costs.map((c) => c.session), ["a", "b", "a", "b"]);
  [1, 2, 3, 0.5].forEach((expected, i) => near(costs[i].costUsd, expected));
});

test("costWarningOf reads the session's own last line, not the file's last line", () => {
  const lines = [claude("main", 1), claude("main", 8), claude("fresh", 0.1)];
  near(costWarningOf(lines, "main", 5), 7);
  assert.equal(costWarningOf(lines, "fresh", 5), null);
  assert.equal(costWarningOf(lines, "other", 5), null);
  assert.equal(costWarningOf([claude("main", 5)], "main", 5), null, "a cost equal to the amount does not exceed it");
});

test("callCosts: a line without a session costs its total; a null total costs null and the next is measured from the last number", () => {
  const nullTotal: UsageLine = { agent: "claude", session: "a", turns: 1, totalCostUsd: null };
  const costs = callCosts([claude(null, 0.3), claude("a", 1), nullTotal, claude("a", 2.5)]);
  assert.equal(costs[0].session, null);
  near(costs[0].costUsd, 0.3);
  near(costs[1].costUsd, 1);
  assert.equal(costs[2].costUsd, null);
  near(costs[3].costUsd, 1.5);
  near(costWarningOf([claude(null, 6)], null, 5), 6);
});
