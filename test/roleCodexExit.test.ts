// Issue #280 (S14): the Codex CLI's exit text, carried into the halts, retries, refusals and thread lines Interloq shows,
// names no agent bare; the classification does not depend on its prefix. The agent outputs in these fixtures name no
// agent, so any agent name in the texts shown is Interloq's own.
import assert from "node:assert/strict";
import { test } from "node:test";
import { theRoleAndAgent } from "../src/agents.ts";
import { codexFailureMessage, exitText, plainFailure } from "../src/codexArgs.ts";
import { turnFailure } from "../src/codex.ts";
import { describe } from "../src/errors.ts";
import { agentUnreachableText, limitRefusalLine, threadResumeFailedLine, transportRetryLine } from "../src/prompts.ts";
import { classifyCodex } from "../src/transport.ts";
import { namesAgentBare } from "./roleNamesFixtures.ts";

const bare = (text: string): void => assert.ok(!namesAgentBare(text), text);
const exitOf = (code: number | null, signal: string | null, stderr: string): string => exitText({ code, signal }, stderr)!;

test("a plain failure's halt names the reviewer (Codex) and no agent bare, for an exit code and a signal", () => {
  for (const exit of [exitOf(1, null, "authentication failed"), exitOf(null, "SIGTERM", "authentication failed")]) {
    const error = turnFailure(plainFailure(exit));
    const text = describe(error as Parameters<typeof describe>[0]);
    assert.ok(text.includes(theRoleAndAgent("codex")), text);
    bare(text);
  }
});

test("a recorded transport fault's retry and unreachable lines name no agent bare", () => {
  const failure = { kind: "recorded" as const, cause: "HTTP 503 Service Unavailable", exit: exitOf(1, null, "Reading prompt from stdin...") };
  const error = turnFailure(failure);
  assert.equal(error._tag, "TransportFault");
  bare(transportRetryLine("codex", 1, 3, 5, error.message));
  bare(agentUnreachableText("codex", 3, error.message));
});

test("a recorded usage limit's refusal line names no agent bare", () => {
  const failure = { kind: "recorded" as const, cause: "You've hit your usage limit. Try again later.", exit: exitOf(1, null, "Reading prompt from stdin...") };
  const error = turnFailure(failure);
  assert.equal(error._tag, "UsageLimited");
  bare(limitRefusalLine("codex", codexFailureMessage(failure)));
});

test("a resume refusal's thread line names no agent bare", () => {
  const exit = exitOf(1, null, "thread/resume failed: list_turns is not supported");
  const error = turnFailure(plainFailure(exit), null, { kind: "unknown" }, "th-1");
  assert.equal(error._tag, "CodexThreadNotResumable");
  bare(threadResumeFailedLine("Planning", 2, "th-1", exit));
});

test("the classification of an exit is unchanged by its prefix", () => {
  assert.equal(classifyCodex(exitOf(1, null, "error: stream disconnected before completion")).kind, "transport");
  assert.equal(classifyCodex(exitOf(1, null, "401 Unauthorized")).kind, "permanent");
});
