// Issue #276: the Reviewer a configuration makes: its sessions' agent and model, and its fallback.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Layer } from "effect";
import { makeReviewer, makeReviewerWith } from "../src/reviewers.ts";
import * as S from "../src/schema.ts";
import { RunConfig, RunKind, Sdk, Store, Ui } from "../src/services.ts";
import { platformLayer } from "../src/platform.ts";
import { makeStore } from "../src/store.ts";
import { FakeSdk, init, messages, success } from "./fakeSdk.ts";
import { ScriptedUi, tempRepo, TEST_ROOT } from "./helpers.ts";

const SONNET: S.ClaudeReviewerSetting = { agent: "claude", model: "claude-sonnet-5-5[1m]", effort: "high" };
const reviewerOf = async (config: Partial<S.Config>) => {
  const store = await Effect.runPromise(makeStore(tempRepo(), TEST_ROOT, []).pipe(Effect.provide(platformLayer)));
  const deps = Layer.mergeAll(Layer.succeed(Store, store), Layer.succeed(Ui, new ScriptedUi([])), Layer.succeed(Sdk, new FakeSdk([], [])), Layer.succeed(RunConfig, { ...S.defaultConfig, ...config }), Layer.succeed(RunKind, { mode: "implementation" }));
  return Effect.runPromise(makeReviewer.pipe(Effect.provide(deps)));
};

test("the default reviewer is Codex with its model, and has no fallback", async () => {
  const reviewer = await reviewerOf({ codexModel: "gpt-x" });
  const session = await Effect.runPromise(reviewer.startPhase);
  assert.deepEqual([session.agent, session.model], ["codex", "gpt-x"]);
  assert.equal(reviewer.fallback, null);
});

test("a Claude Code reviewer's sessions name it and its model", async () => {
  const reviewer = await reviewerOf({ reviewer: SONNET });
  const session = await Effect.runPromise(reviewer.startPhase);
  assert.deepEqual([session.agent, session.model], ["claudeReviewer", SONNET.model]);
  assert.equal(reviewer.fallback, null);
});

test("Codex with a fallback reviewer: Codex's sessions, and the fallback's are the Claude Code reviewer's", async () => {
  const reviewer = await reviewerOf({ fallbackReviewer: SONNET });
  assert.equal((await Effect.runPromise(reviewer.startPhase)).agent, "codex");
  assert.ok(reviewer.fallback !== null);
  const fallback = await Effect.runPromise(reviewer.fallback);
  assert.deepEqual([fallback.agent, fallback.model], ["claudeReviewer", SONNET.model]);
});

// Issue #296 (S10): a fallback reviewer's sessions of the amendment read the installed Interloq directory too.
test("a fallback session of the amendment runs with readRules, one of the plan with readProject", async () => {
  const store = await Effect.runPromise(makeStore(tempRepo(), TEST_ROOT, []).pipe(Effect.provide(platformLayer)));
  await Effect.runPromise(store.init("task"));
  const ok = (id: string) => messages(init(id), success({ issues: [] }));
  const sdk = new FakeSdk([ok("f-1"), ok("f-2")], []);
  const deps = Layer.mergeAll(Layer.succeed(Store, store), Layer.succeed(Ui, new ScriptedUi([])), Layer.succeed(Sdk, sdk), Layer.succeed(RunConfig, { ...S.defaultConfig, fallbackReviewer: SONNET }), Layer.succeed(RunKind, { mode: "implementation" }));
  const reviewer = await Effect.runPromise(makeReviewerWith("/opt/interloq").pipe(Effect.provide(deps)));
  const fallbackFor = reviewer.fallbackFor;
  assert.ok(fallbackFor !== undefined && fallbackFor !== null);
  await Effect.runPromise(Effect.flatMap(fallbackFor("amendment"), (s) => s.review("review the draft", S.Review)));
  await Effect.runPromise(Effect.flatMap(fallbackFor({ plan: 1 }), (s) => s.review("review the plan", S.Review)));
  assert.deepEqual(sdk.calls[0]!.options.additionalDirectories, ["/opt/interloq"]);
  assert.equal(sdk.calls[1]!.options.additionalDirectories, undefined);
});
