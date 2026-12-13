// Issue #285 (requirement 1): an execution call refused as too long on its continued session is resumed in a new session
// with the phase's executePrompt and then the continuation, never the continuation alone; the run goes on.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect } from "effect";
import { program } from "../src/program.ts";
import * as prompts from "../src/prompts.ts";
import type * as S from "../src/schema.ts";
import { finished, scriptedStart, tempRepo, type TestOptions, testWiring } from "./helpers.ts";

const TOO_LONG = "Prompt is too long";
const noQuestions = { questions_for_user: [] };
const read = (dir: string, name: string): string => fs.readFileSync(path.join(dir, name), "utf8");
const continuing = (remainingWork: string): S.ExecCallOutcome => ({ status: "continuing", summary: "part done", remainingWork, checks: [], testFirst: [] });
const run = async (options: TestOptions) => {
  const { wiring, probe } = testWiring(tempRepo(), options);
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)));
  return { code, probe };
};
const inOrder = (text: string, parts: readonly string[]): void => {
  let at = -1;
  for (const part of parts) {
    const found = text.indexOf(part, at + 1);
    assert.ok(found > at, `not found in order: ${part.slice(0, 100)}`);
    at = found;
  }
};

test("(a) a continuing phase's second call refused is resumed in a new session with executePrompt then the continuation; the run ends 0", async () => {
  const { code, probe } = await run({
    steps: [{ output: noQuestions, plan: "v1" }],
    reviews: [{ issues: [] }, { issues: [] }],
    execs: [continuing("S1 and the rest"), finished],
    execScripts: [{ reports: [["S1", "started"]] }, { sessionTooLong: TOO_LONG }, {}],
  });
  assert.equal(code, 0, read(probe.dir, "conversation.md").slice(-2000));
  const [execute] = probe.planner.execPrompts;
  const fresh = probe.planner.history.get("renewed-1")?.[0] ?? "";
  inOrder(fresh, [prompts.FRESH_SESSION_SENTENCE, execute!, prompts.executionContinuingPrompt("S1 and the rest")]);
  const plan = JSON.parse(read(probe.dir, "plan.json")).plan;
  assert.notEqual(plan.stages[0].steps[0].status, "pending", "the step reported before the refusal stays recorded");
  assert.ok(probe.ui.said.some((l) => l.includes("was too long (Prompt is too long)")), probe.ui.said.join("\n"));
  assert.ok(read(probe.dir, "conversation.md").includes("was too long (Prompt is too long)"));
});

test("(b) the replacement refused again, as a first request, halts with 1 (role names)", async () => {
  const { code, probe } = await run({
    steps: [{ output: noQuestions, plan: "v1" }],
    reviews: [{ issues: [] }],
    execs: [continuing("S1")],
    execScripts: [{}, { sessionTooLong: TOO_LONG }, { sessionTooLong: TOO_LONG }],
  });
  assert.equal(code, 1);
  assert.ok(probe.ui.said.some((l) => l.includes(`HALTED: ${prompts.sessionTooLongText("claude", TOO_LONG)}`)));
  assert.ok(read(probe.dir, "conversation.md").includes(prompts.haltRecord(prompts.sessionTooLongText("claude", TOO_LONG))));
});
