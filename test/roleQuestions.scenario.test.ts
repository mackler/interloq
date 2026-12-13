// Issue #280: the questions Interloq composes reach the page naming the implementer and the reviewer: the program's own
// question, origin line, facts and context, where no context call rephrased them.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { ROLE_DISPLAY } from "../src/agents.ts";
import { blocksText, piecesText } from "../src/pieces.ts";
import { renderQuestionRecord } from "../src/render.ts";
import type { PresentedQuestion } from "../src/question.ts";
import type { UiEvent } from "../src/uiEvents.ts";
import * as prompts from "../src/prompts.ts";
import { Effect } from "effect";
import { program } from "../src/program.ts";
import { finished, issue, respond, runTask, scriptedStart, tempRepo, testLayer, testWiring } from "./helpers.ts";
import type { PlanningStep } from "./helpers.ts";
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

// A context call that cannot succeed: its reply and its repair both fail the schema, so the program's own context is shown.
const failingContexts = (n: number): PlanningStep[] => Array.from({ length: 2 * n }, () => ({ output: {} }));
const differs = (difference: string) => ({ kind: "differs", difference }) as const;

test("(b) a repeated issue in the plan review, the program's own context shown: the question names the roles", async () => {
  // The plan subject sets disputesSettledBy "noWorkEffect": both agents state that the work differs, so the pause is asked.
  const raised = { ...issue("P1-R1-1"), work_effect: differs("the reviewer's change") };
  const rejected = () => {
    const r = respond([["P1-R1-1", "rejected"]]);
    return { ...r, dispositions: r.dispositions.map((d) => ({ ...d, work_effect: differs("the implementer's plan") })) };
  };
  const { layer, probe } = testLayer(tempRepo(), {
    steps: [{ output: noQuestions, plan: "v1" }, { output: rejected() }, { output: rejected() }, { output: rejected() }, { output: rejected() }],
    reviews: [{ issues: [raised] }, { issues: [raised] }, { issues: [raised] }, { issues: [] }, { issues: [] }],
    contexts: failingContexts(10),
    execs: [finished],
  });
  await runTask(layer);
  const pauses = probe.ui.notified.flatMap((e) => (e._tag === "QuestionPresented" && e.question.origin.kind === "pause" ? [e.question] : []));
  const disputed = pauses.find((q) => q.origin.kind === "pause" && q.origin.pause === "reraised");
  assert.ok(disputed !== undefined, `no disputed pause was presented: ${pauses.map((q) => prompts.originLine(q.origin, null)).join(" | ")}`);
  assert.equal(disputed.context.by, "program");
  const shown: readonly [string, string][] = [
    ["question", piecesText(disputed.question)],
    ["origin", prompts.originLine(disputed.origin, null)],
    ["facts", disputed.attached === null ? "" : blocksText(disputed.attached.blocks).join(" ")],
    ["context", blocksText(disputed.context.blocks).join(" ")],
  ];
  for (const [name, t] of shown) {
    assert.ok(namesRole(t, "both"), `${name}: ${t}`);
    assert.ok(!namesAgentBare(t), `${name}: ${t}`);
  }
  for (const q of pauses) for (const t of texts(q)) assert.ok(!namesAgentBare(t), t);
});

test("(c) unknown settings: a permission request's explanations of its unknown settings name the implementer", async () => {
  const { wiring, probe } = testWiring(tempRepo(), {
    answers: ["1"],
    steps: [{ output: noQuestions, plan: "v1" }, { output: respond([]) }],
    reviews: [{ issues: [] }, { issues: [] }],
    execScripts: [{ permission: { tool: "Bash", input: { command: "ls", weirdKey: "x", "odd\nname": "y" } } }],
    contexts: failingContexts(1),
    execs: [finished],
  });
  await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)));
  const q = presented(probe.ui.notified, "permission");
  assert.ok(q !== undefined, "no permission question was presented");
  assert.equal(q.context.by, "program");
  assert.ok(q.explanations.length >= 2, JSON.stringify(q.explanations));
  for (const e of q.explanations)
    for (const sense of e.senses) {
      assert.ok(sense.includes(ROLE_DISPLAY.implementer.phrase), sense);
      assert.ok(!namesAgentBare(sense), sense);
    }
  for (const t of blocksText(q.context.blocks)) assert.ok(!namesAgentBare(t), t);
  const record = renderQuestionRecord(q);
  const conversation = fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8");
  assert.ok(conversation.includes(record), "the question's record is not in conversation.md");
  assert.ok(record.includes(ROLE_DISPLAY.implementer.phrase), record);
  assert.ok(!namesAgentBare(record), record);
});

// Code review 3 of issue #280 (S29): with the program's own options shown, each description continues the preamble in
// lower case, and Retry's names the implementer.
test("(d) unchanged options lower case: the program's options of the unchanged question begin in lower case", async () => {
  const { layer, probe } = testLayer(tempRepo(), {
    steps: [{ output: noQuestions, plan: "v1" }, { output: respond([["P1-R1-1", "accepted"]]) }, { output: respond([["P1-R1-1", "accepted"]]) }],
    reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [] }, { issues: [] }],
    contexts: failingContexts(5),
    execs: [finished],
  });
  await runTask(layer);
  const q = presented(probe.ui.notified, "unchanged");
  assert.ok(q !== undefined, "no unchanged question was presented");
  assert.equal(q.context.by, "program");
  const descriptions = q.options.map((o) => piecesText(o.description));
  for (const d of descriptions) assert.match(d, /^[a-z]/, d);
  const retry = q.options.find((o) => piecesText(o.label) === prompts.UNCHANGED_RETRY);
  assert.ok(retry !== undefined, descriptions.join(" | "));
  assert.ok(piecesText(retry.description).includes(ROLE_DISPLAY.implementer.phrase), piecesText(retry.description));
});
