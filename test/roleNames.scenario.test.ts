// Issue #280: over whole runs, conversation.md and the page's lines name the reviewer and the implementer by role,
// whichever agent made a review: Codex's rounds and the fallback Claude Code reviewer's alike.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Clock, Effect } from "effect";
import { theRoleAndAgent } from "../src/agents.ts";
import { program } from "../src/program.ts";
import * as prompts from "../src/prompts.ts";
import { ack, finished, issue, questionEntry, questionOf, respond, runRefinement, scriptedStart, steppingClock, summaryReply, tempRepo, testLayer, testWiring } from "./helpers.ts";
import { namesAgentBare } from "./roleNamesFixtures.ts";

const USAGE_LIMIT = "You've hit your usage limit. Visit https://chatgpt.com/codex/settings/usage to purchase more credits or try again later.";
const noQuestions = { questions_for_user: [] };
const read = (dir: string, file: string) => fs.readFileSync(path.join(dir, file), "utf8");

test("a plan review finished by the fallback and a code review by Codex: every round is the reviewer's, every response the implementer's", async () => {
  const { wiring, probe } = testWiring(tempRepo(), {
    steps: [{ output: noQuestions, plan: "v1" }, { output: respond([["P1-R1-1", "accepted"]]), plan: "v2" }],
    reviews: [{ issues: [], failure: USAGE_LIMIT }, { issues: [] }],
    fallbackReviews: [{ issues: [issue("P1-R1-1")] }, { issues: [] }],
    execs: [finished],
  });
  const { clock } = steppingClock(Date.UTC(2026, 11, 8, 20, 0));
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)).pipe(Effect.provideService(Clock.Clock, clock)));
  assert.equal(code, 0);
  const conversation = read(probe.dir, "conversation.md");
  assert.ok(conversation.includes("### Reviewer"), conversation.slice(0, 3000));
  assert.ok(conversation.includes("### Implementer"));
  assert.doesNotMatch(conversation, /### (Codex|Claude Code)\b/);
  assert.ok(probe.ui.said.some((l) => l.includes("the reviewer review")), probe.ui.said.join("\n"));
  assert.ok(!probe.ui.said.some((l) => /\bCodex (review|check)\b/.test(l)), probe.ui.said.join("\n"));
  const fallback = probe.ui.said.find((l) => l.includes(USAGE_LIMIT));
  assert.ok(fallback !== undefined);
  const rest = fallback.replace(USAGE_LIMIT, "");
  assert.ok(rest.includes(theRoleAndAgent("codex")), rest);
  assert.ok(!namesAgentBare(rest), rest);
});

test("a refinement's records name the implementer's question list, terms and messages", async () => {
  const q = questionEntry("Q1", "question Q1?", [["A", "a"], ["B", "b"]], { context: "c", default_answer: "A" });
  const { layer, probe } = testLayer(tempRepo(), {
    answers: ["A"],
    steps: [{ output: { questions: [q] } }],
    replies: [{ output: ack("Noted.") }],
    closings: [{ output: summaryReply("# Requirements\n\nNone.", "Done.") }],
    reviews: [{ issues: [] }, { issues: [] }],
  });
  await runRefinement(layer, "task", "checked");
  const conversation = read(probe.dir, "conversation.md");
  assert.ok(conversation.includes("## Question list proposed by the implementer"), conversation.slice(0, 2000));
  assert.ok(conversation.includes("## Explanations of terms proposed by the implementer"));
  assert.ok(conversation.includes("**Implementer:**"));
  assert.doesNotMatch(conversation, /proposed by Claude Code|\*\*Claude Code:\*\*/);
});

test("a plan writer's question is recorded as a question from the implementer", async () => {
  const question = questionOf({ context: "c", question: "Which retention?", terms: [], options: [{ label: "Short", description: "a" }, { label: "Long", description: "b" }] });
  const { wiring, probe } = testWiring(tempRepo(), {
    answers: ["1"],
    steps: [{ output: noQuestions, plan: "v1" }, { output: { ...respond([["P1-R1-1", "accepted"]]), questions_for_user: [question] }, plan: "v2" }, { output: noQuestions, plan: "v3" }],
    reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)));
  const conversation = read(probe.dir, "conversation.md");
  assert.ok(conversation.includes("question from the implementer:"), conversation.slice(0, 3000));
  assert.ok(!conversation.includes("question from Claude Code"));
  void prompts;
});

// Issue #280 (S16, W1-R1-3-9): the run's first planning call carries no question since issue #186, so the first reply of a
// plan writer that can is the first call of a later planning phase, here planning phase 2 after an execution blocked.
test("the first reply of a planning phase carries a question recorded as a question from the implementer", async () => {
  const question = questionOf({ context: "c", question: "Which retention?", terms: [], options: [{ label: "Short", description: "a" }, { label: "Long", description: "b" }] });
  const blocked = { status: "blocked" as const, summary: "s", question: "the database is down", remainingWork: "S1", userInput: null, checks: [], testFirst: [] };
  const { wiring, probe } = testWiring(tempRepo(), {
    answers: ["1"],
    steps: [{ output: noQuestions, plan: "v1" }, { output: { questions_for_user: [question] }, plan: "v2" }, { output: noQuestions, plan: "v3" }],
    reviews: [{ issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }],
    execs: [blocked, finished],
  });
  await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)));
  const conversation = read(probe.dir, "conversation.md");
  assert.ok(conversation.includes("Planning 2"), conversation.slice(-3000));
  assert.ok(conversation.includes("question from the implementer:"), conversation.slice(-3000));
  assert.ok(!conversation.includes("question from Claude Code"));
});
