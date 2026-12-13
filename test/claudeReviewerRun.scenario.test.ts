// Issue #276: runs whose every review is made by a Claude Code reviewer name it and its model, and record its usage.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect } from "effect";
import { program } from "../src/program.ts";
import { theRoleAndAgent } from "../src/agents.ts";
import { fallbackReviewerLine } from "../src/prompts.ts";
import type { UiEvent } from "../src/uiEvents.ts";
import { fakeTrackerOf, finished, scriptedItem, scriptedStart, tempRepo, testWiring } from "./helpers.ts";

const MODEL = "claude-sonnet-5-5[1m]";
// The opening of the fallback line, which a run reviewed by Claude Code from the start never says.
const DECLINED = `${theRoleAndAgent("codex")} declined`;
/** The positive control of each test's exclusion: DECLINED occurs in the fallback line, so its absence means something. */
const assertDeclinedOpensFallbackLine = (): void =>
  assert.ok(fallbackReviewerLine("Planning", 1, "usage limit", MODEL, "review").includes(DECLINED), "DECLINED is not the opening of fallbackReviewerLine");
const named = (events: readonly UiEvent[]) => events.flatMap((e) => (e._tag === "ModelNamed" ? [e.model] : []));
const usageAgents = (dir: string) => fs.readFileSync(path.join(dir, "usage.jsonl"), "utf8").trim().split("\n").map((l) => (JSON.parse(l) as { agent?: string }).agent);

test("an implementation run reviewed by a Claude Code reviewer ends 0, naming it and its model, never Codex's", async () => {
  const { wiring, probe } = testWiring(tempRepo(), { reviewer: { model: MODEL }, steps: [{ output: { questions_for_user: [] }, plan: "v1" }], reviews: [{ issues: [] }, { issues: [] }], execs: [finished] });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
  const models = named(probe.ui.notified);
  assert.ok(models.some((m) => m.agent === "claudeReviewer" && m.name === MODEL), JSON.stringify(models));
  assert.ok(!models.some((m) => m.agent === "codex"), JSON.stringify(models));
  assertDeclinedOpensFallbackLine();
  assert.ok(!fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8").includes(DECLINED));
  assert.ok(usageAgents(probe.dir).includes("claudeReviewer"));
});

test("a refinement run reviewed by a Claude Code reviewer names it and its model", async () => {
  const tracker = fakeTrackerOf([{ ...scriptedItem, state: "unrefined" }]);
  const { wiring, probe } = testWiring(tempRepo(), { reviewer: { model: MODEL }, steps: [{ output: { questions: [] } }], reviews: [{ issues: [] }], tracker, mode: "refinement" });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project, "refinement"), wiring))), 0);
  const models = named(probe.ui.notified);
  assert.ok(models.some((m) => m.agent === "claudeReviewer" && m.name === MODEL), JSON.stringify(models));
  assert.ok(!models.some((m) => m.agent === "codex"), JSON.stringify(models));
  assertDeclinedOpensFallbackLine();
  assert.ok(!fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8").includes(DECLINED));
  assert.ok(usageAgents(probe.dir).includes("claudeReviewer"));
});
