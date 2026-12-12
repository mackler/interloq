// Issue #280: the restart line names the session's own agent by its role: a Claude Code reviewer's turn that passes
// reviewTurnInputLimit is "the reviewer (Claude Code)", never Codex's.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect } from "effect";
import { theRoleAndAgent } from "../src/agents.ts";
import { program } from "../src/program.ts";
import { finished, issue, respond, scriptedStart, tempRepo, testWiring } from "./helpers.ts";
import { namesAgentBare } from "./roleNamesFixtures.ts";

test("a Claude Code reviewer's turn past the limit restarts its session, the line naming the reviewer (Claude Code)", async () => {
  const { wiring, probe } = testWiring(tempRepo(), {
    reviewer: { model: "claude-sonnet-5-5[1m]" },
    config: { reviewTurnInputLimit: 10 },
    steps: [{ output: { questions_for_user: [] }, plan: "v1" }, { output: respond([["P1-R1-1", "accepted"]]), plan: "v2" }],
    reviews: [{ issues: [issue("P1-R1-1")], inputTokens: 100 }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
  const conversation = fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8");
  const said = probe.ui.said.filter((l) => l.includes("reviewTurnInputLimit"));
  assert.equal(said.length, 1, probe.ui.said.join("\n"));
  const line = said[0]!;
  assert.ok(line.includes(theRoleAndAgent("claudeReviewer")), line);
  assert.ok(!namesAgentBare(line), line);
  assert.ok(conversation.includes(line));
});
