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
