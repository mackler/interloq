// Issue #280 (S13): a records-guard halt names the role of the agent whose call the guard covered: a Claude Code
// reviewer's turn, configured or fallback, whole part or code-review stage part, names the reviewer; the implementer's
// read-only call still names the implementer.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Clock, Effect } from "effect";
import { ROLE_DISPLAY, theRoleAndAgent } from "../src/agents.ts";
import { program } from "../src/program.ts";
import * as prompts from "../src/prompts.ts";
import { finished, haltReasonOf, issue, respond, scriptedStart, steppingClock, tempRepo, testWiring, type ReviewStep } from "./helpers.ts";
import { namesAgentBare } from "./roleNamesFixtures.ts";

const START = Date.UTC(2026, 11, 8, 20, 0);
const USAGE_LIMIT = "You've hit your usage limit. Visit https://chatgpt.com/codex/settings/usage to purchase more credits or try again later.";
const declined: ReviewStep = { issues: [], failure: USAGE_LIMIT };
const noQuestions = { questions_for_user: [] };
const oneStep = { stages: [{ number: 1, title: "the work", steps: [{ id: "S1", number: 1, label: "First", text: "Write test/first.test.ts." }] }] };
const MODEL = "claude-sonnet-5-5[1m]";

const halted = async (options: Parameters<typeof testWiring>[1]) => {
  const { wiring, probe } = testWiring(tempRepo(), options);
  const { clock } = steppingClock(START);
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)).pipe(Effect.provideService(Clock.Clock, clock)));
  assert.equal(code, 1);
  const reason = haltReasonOf(probe.ui.said.join("\n"));
  assert.ok(reason !== null, `no halt was said: ${probe.ui.said.join("\n")}`);
  assert.match(reason, /a record under plan-review\/ changed/);
  const conversation = fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8");
  assert.ok(conversation.includes(prompts.haltRecord(reason)), "the halt's record is not in conversation.md");
  return reason;
};
const namesTheReviewer = (reason: string): void => {
  assert.ok(reason.includes(theRoleAndAgent("claudeReviewer")), reason);
  assert.ok(!reason.includes(ROLE_DISPLAY.implementer.phrase), reason);
  assert.ok(!namesAgentBare(reason), reason);
};

test("a fallback reviewer's whole part that changes a guarded record: the halt names the reviewer", async () => {
  namesTheReviewer(await halted({ steps: [{ output: noQuestions, plan: "v1" }], reviews: [declined], fallbackReviews: [{ issues: [], editRecord: "plan.md" }], execs: [finished] }));
});

test("a configured Claude Code reviewer's turn that changes a guarded record: the halt names the reviewer", async () => {
  namesTheReviewer(await halted({ reviewer: { model: MODEL }, steps: [{ output: noQuestions, plan: "v1" }], reviews: [{ issues: [], editRecord: "plan.md" }], execs: [finished] }));
});

test("a fallback reviewer's code-review stage part that writes under the records: the halt names the reviewer", async () => {
  namesTheReviewer(
    await halted({
      steps: [{ output: { ...noQuestions, plan: oneStep } }],
      reviews: [{ issues: [] }, { issues: [] }],
      partReviews: { "stage-1": [declined] },
      fallbackReviews: [{ issues: [], editRecord: "work-review-1/stray.json" }],
      execs: [finished],
      execScripts: [{ reports: [["S1", "started"], ["S1", "done"]] }],
    }),
  );
});

test("a configured Claude Code reviewer's code-review stage part that writes under the records: the halt names the reviewer", async () => {
  namesTheReviewer(
    await halted({
      reviewer: { model: MODEL },
      steps: [{ output: { ...noQuestions, plan: oneStep } }],
      reviews: [{ issues: [] }, { issues: [] }],
      partReviews: { "stage-1": [{ issues: [], editRecord: "work-review-1/stray.json" }] },
      execs: [finished],
      execScripts: [{ reports: [["S1", "started"], ["S1", "done"]] }],
    }),
  );
});

test("the implementer's read-only work response that changes a guarded record: the halt still names the implementer", async () => {
  const reason = await halted({
    steps: [{ output: noQuestions, plan: "v1" }, { output: respond([["W1-R1-1", "rejected"]]), editRecord: { file: "plan.md", content: "changed" } }],
    reviews: [{ issues: [] }, { issues: [issue("W1-R1-1")] }],
    execs: [finished],
  });
  assert.ok(reason.includes(ROLE_DISPLAY.implementer.phrase), reason);
  assert.ok(!namesAgentBare(reason), reason);
});
