// Issue #285: the scripted planner renews a view's session as the adapter does.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import { ScriptedPlanner, tempRepo, noReporter, noDecider, pathsOf } from "./helpers.ts";
import { Decider } from "../src/services.ts";
import * as S from "../src/schema.ts";

test("after renew a view's session is renewed-1 and its opening is unchanged", async () => {
  const root = new ScriptedPlanner(pathsOf(tempRepo()), [{ output: { questions_for_user: [] } }], []);
  const view = Effect.runSync(root.fresh);
  await Effect.runPromise(view.planning("the opening", S.PlanWriteResult).pipe(Effect.provideService(Decider, noDecider)));
  Effect.runSync(view.renew);
  assert.equal(Effect.runSync(view.sessionId), "renewed-1");
  assert.equal(Effect.runSync(view.opening), "the opening");
  assert.equal(Effect.runSync(root.sessionId), "test-session");
});

test("a scripted continued sessionTooLong with a renewal records the replacement's prompt under renewed-1", async () => {
  const root = new ScriptedPlanner(pathsOf(tempRepo()), [{ output: { questions_for_user: [] } }], [{ status: "finished", summary: "s", remainingWork: "", question: "", userInput: null, checks: [], testFirst: [] } as never], [{ sessionTooLong: "Prompt is too long" }, {}]);
  const view = Effect.runSync(root.fresh);
  await Effect.runPromise(view.planning("the opening", S.PlanWriteResult).pipe(Effect.provideService(Decider, noDecider)));
  const outcome = await Effect.runPromise(view.executing("implement", noReporter, (sent) => `R<${sent}>`).pipe(Effect.provideService(Decider, noDecider)));
  assert.equal(outcome.status, "finished");
  assert.deepEqual(root.history.get("renewed-1"), ["R<implement>"]);
  assert.equal(root.execSessions.at(-1), "renewed-1");
});

// S10 (W1-R1-2-1): the scripted planner's terms requests honor sessionTooLong as its other planning requests do.
const termsRun = (view: ScriptedPlanner, prompt: string, schema: typeof S.TermsWrite | typeof S.TermsResponse) =>
  Effect.runPromise(Effect.result(view.planning(prompt, schema)).pipe(Effect.provideService(Decider, noDecider)));
const tagOf = (r: Awaited<ReturnType<typeof termsRun>>): string => (r._tag === "Failure" ? (r.failure as { _tag: string })._tag : "Success");

test("S10 (a): a terms request scripted sessionTooLong as its view's first request is ClaudeSessionTooLong", async () => {
  const root = new ScriptedPlanner(pathsOf(tempRepo()), [], []);
  root.terms = [{ sessionTooLong: "Prompt is too long" }];
  const view = Effect.runSync(root.fresh) as ScriptedPlanner;
  assert.equal(tagOf(await termsRun(view, "write the terms", S.TermsWrite)), "ClaudeSessionTooLong");
});

test("S10 (b): a terms response scripted sessionTooLong after a request on the same view is PlannerSessionTooLong", async () => {
  const root = new ScriptedPlanner(pathsOf(tempRepo()), [], []);
  root.terms = [{ output: { entries: [] } }, { sessionTooLong: "Prompt is too long" }];
  const view = Effect.runSync(root.fresh) as ScriptedPlanner;
  await termsRun(view, "write the terms", S.TermsWrite);
  const result = await termsRun(view, "respond to the review", S.TermsResponse);
  assert.equal(tagOf(result), "PlannerSessionTooLong");
  assert.ok(result._tag === "Failure");
  const failure = result.failure as { session: string; sent: string };
  assert.equal(failure.session, Effect.runSync(view.sessionId));
  assert.equal(failure.sent, "respond to the review");
});

test("S10 (c): after renew a terms request scripted sessionTooLong is a first request again", async () => {
  const root = new ScriptedPlanner(pathsOf(tempRepo()), [], []);
  root.terms = [{ output: { entries: [] } }, { sessionTooLong: "Prompt is too long" }];
  const view = Effect.runSync(root.fresh) as ScriptedPlanner;
  await termsRun(view, "write the terms", S.TermsWrite);
  Effect.runSync(view.renew);
  assert.equal(tagOf(await termsRun(view, "respond again", S.TermsResponse)), "ClaudeSessionTooLong");
  assert.equal(Effect.runSync(view.sessionId), "renewed-1");
  assert.equal(Effect.runSync(view.opening), "write the terms");
});
