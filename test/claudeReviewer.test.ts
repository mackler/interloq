// Issue #276: the Claude Code reviewer over the fake SDK: one session per review loop, resumed by its later turns,
// read-only, its failures Claude Code's and named by the reviewer's agent.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { HookCallback, HookJSONOutput, Options, PreToolUseHookInput } from "@anthropic-ai/claude-agent-sdk";
import { Effect, Exit, Layer, Schema } from "effect";
import { decidesNothing, makeClaudeReviewerSessions, makeClaudeReviewerSessionsFor } from "../src/claudeReviewer.ts";
import * as prompts from "../src/prompts.ts";
import * as S from "../src/schema.ts";
import { RunConfig, RunKind, Sdk, Store, type StoreShape, Ui } from "../src/services.ts";
import { FileSystemError } from "../src/errors.ts";
import { platformLayer } from "../src/platform.ts";
import { makeStore } from "../src/store.ts";
import { FakeSdk, failure, init, limitError, limitResult, messages, type Script, successWithUsage } from "./fakeSdk.ts";
import { ScriptedUi, tempRepo, TEST_ROOT } from "./helpers.ts";

const SETTING: S.ClaudeReviewerSetting = { agent: "claude", model: "claude-sonnet-5-5[1m]", effort: "high" };
const USAGE = { input_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 };
const reviewed = (sessionId: string, issues: unknown[] = []): Script => messages(init(sessionId, "claude-sonnet-5-5"), successWithUsage({ issues }, USAGE));
const tooLong = (sessionId: string): Script => messages(init(sessionId), { type: "result", subtype: "success", is_error: true, result: "Prompt is too long", total_cost_usd: 0, num_turns: 1 } as never);

const sessions = async (scripts: Script[], storeOverride: Partial<StoreShape> = {}) => {
  const made = await Effect.runPromise(makeStore(tempRepo(), TEST_ROOT, []).pipe(Effect.provide(platformLayer)));
  await Effect.runPromise(made.init("task"));
  const store = { ...made, ...storeOverride };
  const ui = new ScriptedUi([]);
  const sdk = new FakeSdk(scripts, []);
  const deps = Layer.mergeAll(Layer.succeed(Store, store), Layer.succeed(Ui, ui), Layer.succeed(Sdk, sdk), Layer.succeed(RunConfig, { ...S.defaultConfig, claudeModel: "claude-opus-5-5" }), Layer.succeed(RunKind, { mode: "implementation" }));
  const start = await Effect.runPromise(makeClaudeReviewerSessions(SETTING).pipe(Effect.provide(deps)));
  return { start, sdk, ui };
};
const preToolHook = (options: Options): HookCallback => options.hooks!.PreToolUse![0]!.hooks[0]!;
const decision = async (options: Options, tool: string): Promise<string | undefined> => {
  const out: HookJSONOutput = await preToolHook(options)({ hook_event_name: "PreToolUse", tool_name: tool, tool_input: {} } as PreToolUseHookInput, undefined, { signal: new AbortController().signal });
  return (out as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision;
};

test("a session's first turn starts an SDK session with the reviewer's model, effort and role sentence; its second resumes it", async () => {
  const { start, sdk } = await sessions([reviewed("r-1"), reviewed("r-1", [{ id: "x" }])]);
  const session = await Effect.runPromise(start);
  assert.equal(session.agent, "claudeReviewer");
  assert.equal(session.model, "claude-sonnet-5-5[1m]");
  const first = await Effect.runPromise(session.review("review the plan", S.Review));
  assert.deepEqual(JSON.parse(first.text), { issues: [] });
  assert.equal(first.inputTokens, 125);
  await Effect.runPromise(session.review("round 2", S.Review));
  const [a, b] = sdk.calls;
  assert.equal(a!.options.model, "claude-sonnet-5-5[1m]");
  assert.equal(a!.options.effort, "high");
  assert.ok(a!.prompt.startsWith(prompts.CLAUDE_REVIEWER_ROLE), a!.prompt);
  assert.equal(a!.options.resume, undefined);
  assert.equal(b!.options.resume, "r-1");
});

test("two starts make two sessions", async () => {
  const { start, sdk } = await sessions([reviewed("r-1"), reviewed("r-2"), reviewed("r-2")]);
  const one = await Effect.runPromise(start);
  const two = await Effect.runPromise(start);
  await Effect.runPromise(one.review("a", S.Review));
  await Effect.runPromise(two.review("b", S.Review));
  await Effect.runPromise(two.review("c", S.Review));
  assert.deepEqual(sdk.calls.map((c) => c.options.resume ?? null), [null, null, "r-2"]);
});

test("the reviewer reads with Read, Grep and Glob and is denied every other tool", async () => {
  const { start, sdk } = await sessions([reviewed("r-1")]);
  await Effect.runPromise((await Effect.runPromise(start)).review("a", S.Review));
  const options = sdk.calls[0]!.options;
  for (const tool of ["Read", "Grep", "Glob", "StructuredOutput"]) assert.equal(await decision(options, tool), undefined, tool);
  for (const tool of ["Edit", "Write", "Bash", "NotebookEdit"]) assert.equal(await decision(options, tool), "deny", tool);
});

const failureOf = async <A, E>(effect: Effect.Effect<A, E>): Promise<E & { _tag: string }> => {
  const exit = await Effect.runPromiseExit(effect);
  assert.ok(Exit.isFailure(exit));
  const reason = exit.cause.reasons.find((r) => r._tag === "Fail");
  assert.ok(reason !== undefined && reason._tag === "Fail");
  return reason.error as E & { _tag: string };
};

test("a usage limit is the reviewer's UsageLimited, and a failed request ClaudeCallFailed", async () => {
  const limited = await sessions([messages(init("r-1"), limitError(), limitResult())]);
  const e = await failureOf((await Effect.runPromise(limited.start)).review("a", S.Review));
  assert.equal(e._tag, "UsageLimited");
  assert.equal((e as unknown as { agent: string }).agent, "claudeReviewer");
  const failed = await sessions([messages(init("r-1"), failure())]);
  assert.equal((await failureOf((await Effect.runPromise(failed.start)).review("a", S.Review)))._tag, "ClaudeCallFailed");
});

test("too long on a session's first turn is ClaudeSessionTooLong; on a later turn ReviewSessionTooLong; the first carries its agent", async () => {
  const first = await sessions([tooLong("r-1")]);
  const firstError = await failureOf((await Effect.runPromise(first.start)).review("a", S.Review));
  assert.equal(firstError._tag, "ClaudeSessionTooLong");
  assert.equal((firstError as unknown as { agent: string }).agent, "claudeReviewer");
  const later = await sessions([reviewed("r-1"), tooLong("r-1")]);
  const session = await Effect.runPromise(later.start);
  await Effect.runPromise(session.review("a", S.Review));
  const e = await failureOf(session.review("b", S.Review));
  assert.equal(e._tag, "ReviewSessionTooLong");
  assert.equal((e as unknown as { session: string }).session, "r-1");
});

test("the reply's text decodes in the schema given", async () => {
  const { start } = await sessions([messages(init("r-1"), successWithUsage({ issues: [{ id: "P1-R1-1", severity: "minor", location: "S1", problem: "p", evidence: "e", concern: "c", remedy: "r" }] }, USAGE))]);
  const reply = await Effect.runPromise((await Effect.runPromise(start)).review("a", S.Review));
  assert.ok(Schema.decodeUnknownExit(Schema.fromJsonString(S.Review))(reply.text)._tag === "Success");
});

const throwing = (error: unknown): Script => () => (async function* () {
  yield init("r-1");
  throw error;
})();

test("a transport fault of the reviewer's request is TransportFault with the agent claudeReviewer", async () => {
  const { start } = await sessions([throwing(Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }))]);
  const e = await failureOf((await Effect.runPromise(start)).review("a", S.Review));
  assert.equal(e._tag, "TransportFault");
  assert.equal((e as unknown as { agent: string }).agent, "claudeReviewer");
});

// W2-R4-S4-1: a record that could not be written during the reviewer's turn keeps its own typed error.
test("a usage line that cannot be written fails the turn with that FileSystemError, not ClaudeCallFailed", async () => {
  const refused = new FileSystemError({ operation: "write", path: "usage.jsonl", message: "disk full" });
  const { start } = await sessions([reviewed("r-1")], { recordUsage: () => Effect.fail(refused) });
  const e = await failureOf((await Effect.runPromise(start)).review("a", S.Review));
  assert.equal(e._tag, "FileSystemError");
  assert.deepEqual(e, refused);
});

// Issue #285: the planner now refuses a continued session with PlannerSessionTooLong; the reviewer maps it by its own count.
test("issue #285: a first turn refused after a transport fault on it is still ClaudeSessionTooLong; a later turn ReviewSessionTooLong", async () => {
  const faulted = await sessions([throwing(Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" })), tooLong("r-1")]);
  const session = await Effect.runPromise(faulted.start);
  assert.equal((await failureOf(session.review("a", S.Review)))._tag, "TransportFault");
  assert.equal((await failureOf(session.review("a", S.Review)))._tag, "ClaudeSessionTooLong");
  const later = await sessions([reviewed("r-1"), tooLong("r-1")]);
  const second = await Effect.runPromise(later.start);
  await Effect.runPromise(second.review("a", S.Review));
  assert.equal((await failureOf(second.review("b", S.Review)))._tag, "ReviewSessionTooLong");
});

// Issue #280 (S16, W1-R1-3-12): the Decider of a reviewer's turn fails as the Claude Code reviewer, never as the implementer.
test("decidesNothing carries its agent", async () => {
  for (const e of [await failureOf(decidesNothing.decide({} as never)), await failureOf(decidesNothing.explain({} as never))]) {
    assert.equal(e._tag, "ClaudeCallFailed");
    assert.equal((e as unknown as { agent: string }).agent, "claudeReviewer");
    assert.equal((e as unknown as { message: string }).message, prompts.REVIEWER_DECIDES_NOTHING);
  }
});

// Issue #296 (S10): a Claude Code reviewer's sessions of the amendment read the installed Interloq directory; every
// other subject's read the project alone.
test("a session of the amendment runs its turn with readRules and the rules root, one of the plan with readProject and none", async () => {
  const made = await Effect.runPromise(makeStore(tempRepo(), TEST_ROOT, []).pipe(Effect.provide(platformLayer)));
  await Effect.runPromise(made.init("task"));
  const sdk = new FakeSdk([reviewed("r-1"), reviewed("r-2")], []);
  const deps = Layer.mergeAll(Layer.succeed(Store, made), Layer.succeed(Ui, new ScriptedUi([])), Layer.succeed(Sdk, sdk), Layer.succeed(RunConfig, S.defaultConfig), Layer.succeed(RunKind, { mode: "implementation" }));
  const startFor = await Effect.runPromise(makeClaudeReviewerSessionsFor(SETTING, "/opt/interloq").pipe(Effect.provide(deps)));
  await Effect.runPromise(Effect.flatMap(startFor("amendment"), (s) => s.review("review the draft", S.Review)));
  await Effect.runPromise(Effect.flatMap(startFor({ plan: 1 }), (s) => s.review("review the plan", S.Review)));
  const [amendment, plan] = sdk.calls;
  assert.deepEqual(amendment!.options.additionalDirectories, ["/opt/interloq"]);
  assert.equal(await decision(amendment!.options, "Write"), "deny");
  assert.equal(await decision(amendment!.options, "Read"), undefined);
  assert.equal(plan!.options.additionalDirectories, undefined);
});
