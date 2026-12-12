// Issue #280: a configured Claude Code reviewer whose first turn is refused as too long halts the run, and the halt
// names the reviewer (Claude Code), on the page and in conversation.md.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect } from "effect";
import { theRoleAndAgent } from "../src/agents.ts";
import { program } from "../src/program.ts";
import { finished, scriptedStart, tempRepo, testWiring } from "./helpers.ts";
import { namesAgentBare } from "./roleNamesFixtures.ts";

test("a Claude Code reviewer's first turn refused as too long: the halt names the reviewer (Claude Code)", async () => {
  const { wiring, probe } = testWiring(tempRepo(), { reviewer: { model: "claude-sonnet-5-5[1m]" }, steps: [{ output: { questions_for_user: [] }, plan: "v1" }], reviews: [{ issues: [], sessionTooLong: true }], execs: [finished] });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 1);
  const conversation = fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8");
  const record = conversation.slice(conversation.lastIndexOf("**Halted (exit code 1):**"));
  assert.ok(record.includes(theRoleAndAgent("claudeReviewer")), record);
  assert.ok(!namesAgentBare(record), record);
  const halted = probe.ui.said.find((l) => l.includes("HALTED: "));
  assert.ok(halted !== undefined && halted.includes(theRoleAndAgent("claudeReviewer")) && !namesAgentBare(halted.slice(0, halted.indexOf("State is preserved"))), halted);
});
