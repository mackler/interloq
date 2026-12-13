// Issue #280 (S14): a Codex turn that fails with the CLI's plain exit text halts the run; the halt the page shows and
// conversation.md records names no agent bare.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect } from "effect";
import { exitText } from "../src/codexArgs.ts";
import { program } from "../src/program.ts";
import * as prompts from "../src/prompts.ts";
import { finished, haltReasonOf, scriptedStart, tempRepo, testWiring } from "./helpers.ts";
import { namesAgentBare } from "./roleNamesFixtures.ts";

test("a plan review's Codex turn failing with the CLI's exit text halts, and its halt names no agent bare", async () => {
  const { wiring, probe } = testWiring(tempRepo(), {
    steps: [{ output: { questions_for_user: [] }, plan: "v1" }],
    reviews: [{ issues: [], failure: exitText({ code: 1, signal: null }, "authentication failed")! }],
    execs: [finished],
  });
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)));
  assert.equal(code, 1);
  const reason = haltReasonOf(probe.ui.said.join("\n"));
  assert.ok(reason !== null, probe.ui.said.join("\n"));
  assert.ok(!namesAgentBare(reason), reason);
  const conversation = fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8");
  assert.ok(conversation.includes(prompts.haltRecord(reason)), conversation);
});
