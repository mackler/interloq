// Issue #280: the questions Interloq composes reach the page naming the implementer and the reviewer: the program's own
// question, origin line, facts and context, where no context call rephrased them.
import assert from "node:assert/strict";
import { test } from "node:test";
import { blocksText, piecesText } from "../src/pieces.ts";
import type { PresentedQuestion } from "../src/question.ts";
import type { UiEvent } from "../src/uiEvents.ts";
import * as prompts from "../src/prompts.ts";
import { finished, issue, respond, runTask, tempRepo, testLayer } from "./helpers.ts";
import { namesAgentBare, namesRole } from "./roleNamesFixtures.ts";

const noQuestions = { questions_for_user: [] };
const presented = (events: readonly UiEvent[], kind: PresentedQuestion["origin"]["kind"]): PresentedQuestion | undefined =>
  events.flatMap((e) => (e._tag === "QuestionPresented" && e.question.origin.kind === kind ? [e.question] : []))[0];
const texts = (q: PresentedQuestion): readonly string[] => [piecesText(q.question), prompts.originLine(q.origin, null), ...blocksText(q.context.blocks), ...(q.attached === null ? [] : blocksText(q.attached.blocks))].map(String);

test("(a) the plan's accepted issue left unchanged after its corrective turn: the question beside the review names the implementer", async () => {
  const { layer, probe } = testLayer(tempRepo(), {
    steps: [{ output: noQuestions, plan: "v1" }, { output: respond([["P1-R1-1", "accepted"]]) }, { output: respond([["P1-R1-1", "accepted"]]) }],
    reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  await runTask(layer);
  const q = presented(probe.ui.notified, "unchanged");
  assert.ok(q !== undefined, "no unchanged question was presented");
  const [question, origin, ...rest] = texts(q);
  assert.ok(namesRole(question!, "implementer"), question);
  assert.ok(namesRole(origin!, "implementer"), origin);
  for (const t of [question!, origin!, ...rest]) assert.ok(!namesAgentBare(t), t);
});

test("(b) a repeated issue in the plan review, the program's own context shown: the question names the roles", async () => {
  const { layer, probe } = testLayer(tempRepo(), {
    steps: [{ output: noQuestions, plan: "v1" }, { output: respond([["P1-R1-1", "rejected"]]) }, { output: respond([["P1-R1-1", "rejected"]]) }, { output: respond([["P1-R1-1", "rejected"]]) }],
    reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [issue("P1-R1-1")] }, { issues: [issue("P1-R1-1")] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  await runTask(layer);
  const pauses = probe.ui.notified.flatMap((e) => (e._tag === "QuestionPresented" && e.question.origin.kind === "pause" ? [e.question] : []));
  const disputed = pauses.find((q) => q.origin.kind === "pause" && q.origin.pause === "reraised");
  assert.ok(disputed !== undefined, `no disputed pause was presented: ${pauses.map((q) => prompts.originLine(q.origin, null)).join(" | ")}`);
  assert.ok(namesRole(prompts.originLine(disputed.origin, null), "both"), prompts.originLine(disputed.origin, null));
  for (const q of pauses) for (const t of texts(q)) assert.ok(!namesAgentBare(t), t);
});
