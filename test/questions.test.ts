import * as prompts from "../src/prompts.ts";
import type { PauseOrigin } from "../src/question.ts";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import type * as S from "../src/schema.ts";
import { ack, finished, followUpOf, issue, opt, para, plain, questionEntry, respond, runFails, runTask, type ScriptedUi, summaryReply, tempRepo, term, testLayer, presentedQuestions, presentedSubjects , TEST_ROOT , runRefinement, refinementFails } from "./helpers.ts";
import { blocksText, piecesText, plainBlocks } from "../src/pieces.ts";

type QuestionEntry = typeof S.QuestionEntry.Type;
type ClarificationTurn = typeof S.ClarificationTurn.Type;

const noQuestions = { questions_for_user: [] };
const q = (id: string): QuestionEntry => questionEntry(id, `question ${id}?`, [["A", "a"], ["B", "b"]], { context: "c", reason: "the codebase does not determine it", default_answer: "A" });
const none = { id: "", context: [], history: [], text: [], explanations: [], options: [] };
const turn = (message: string, answered: string[], summary = ""): ClarificationTurn => ({
  message_to_user: message,
  current_question: none,
  asked_ids: answered,
  answered_ids: answered,
  complete: summary !== "",
  summary,
});
const read = (dir: string, name: string): string => fs.readFileSync(path.join(dir, name), "utf8");
/** Issue #184: the first clarification's closing reply that proposes this summary. */
const closing = (summary: string, message = "Complete.") => [{ output: summaryReply(summary, message) }];
/** Resolves once the clarification has presented agreed question `id`, read from a Ui bound after the layer is built. */
const presentedAgreed = (ui: () => ScriptedUi, id: string) => async (): Promise<void> => {
  while (!presentedQuestions(ui()).some((p) => p.origin.kind === "clarification" && p.origin.id === id)) await new Promise((r) => setTimeout(r, 5));
};

test("question list is amended in review, the clarification runs, the summary is written, and the refinement ends (issue #120)", async () => {
  const { layer, probe } = testLayer(tempRepo(), {
    answers: ["1", "B, because of X"],
    steps: [
      { output: { questions: [q("Q1")] } },                                              // question list
      { output: { ...respond([["Q-R1-1", "accepted"]]), questions: [q("Q1"), q("Q2")] } }, // Codex: Q2 is missing
    ],
    closings: closing("# Requirements\n\nQ1: A\nQ2: B because of X"),
    reviews: [{ issues: [issue("Q-R1-1", "Q2 is missing")] }, { issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }],
  });
  await runRefinement(layer);

  const questions = JSON.parse(read(probe.dir, "questions.json"));
  assert.equal(questions.version, 2);
  assert.equal(questions.task, "task");
  assert.deepEqual(questions.questions.map((x: QuestionEntry) => x.id), ["Q1", "Q2"]);
  assert.match(read(probe.dir, "requirements.md"), /Q2: B because of X/);
  assert.equal((await probe.loadLog("questions"))[0].action, "accepted");
  assert.equal(probe.reviewer.phases, 5); // Bring Up to Date's check (issue #216), question review, the reading of its last sentences (issue #166), terms review (S17), requirements review: a refinement plans nothing
  assert.ok(probe.planner.clarificationPrompts.some((p) => p.includes("The user answers agreed question Q2 in writing:\nB, because of X")), probe.planner.clarificationPrompts.join("\n---\n"));
  assert.ok(!probe.planner.prompts.some((p) => /Produce an implementation plan/.test(p)), "a plan was asked for");
  const conversation = read(probe.dir, "conversation.md");
  assert.match(conversation, /## Agreed question list/);
  assert.match(conversation, /\*\*User:\*\* B, because of X/);
  assert.ok(conversation.includes(`### ${prompts.SUMMARY_WRITTEN_HEADING}`), conversation);
});

// Issue #83 (the developer's instruction of 4 Oct 2026): an empty agreed list is no reason to pause. Nothing is asked;
// requirements.md is written and the phase ends with "no conversation"; since issue #120 the refinement run then ends.
test("an empty agreed list asks nothing: requirements.md is written, the phase ends with no conversation, and nothing begins after it", async () => {
  const { layer, probe } = testLayer(tempRepo(), {
    answers: [],
    steps: [{ output: { questions: [] } }, { output: noQuestions, plan: "v1" }],
    reviews: [{ issues: [] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  await runRefinement(layer);
  assert.deepEqual(probe.ui.asked, [], "a prompt was asked");
  assert.deepEqual(presentedQuestions(probe.ui), [], "a question was presented");
  assert.match(read(probe.dir, "requirements.md"), /No question was needed/);
  assert.doesNotMatch(read(probe.dir, "requirements.md"), /the user added no information/);
  const tags = probe.ui.notified.map((e) => e._tag);
  const ended = probe.ui.notified.findIndex((e) => e._tag === "PhaseEnded" && e.phase.kind === "questions");
  assert.deepEqual(probe.ui.notified[ended], { _tag: "PhaseEnded", phase: { kind: "questions" }, result: "no conversation" });
  assert.ok(tags.indexOf("ClarificationOpened") === -1, "a clarification was opened");
  assert.ok(!probe.ui.notified.slice(ended).some((e) => e._tag === "PhaseBegan"), "a phase began after the question phase");
  assert.equal(probe.reviewer.phases, 2); // Bring Up to Date's check (issue #216) and the question review: no requirements review without a conversation
});

test("a gap that Claude Code accepts produces a follow-up clarification whose summary is written to the requirements file with no prompt", async () => {
  const { layer, probe } = testLayer(tempRepo(), {
    answers: ["A", "retries: 3"],
    closings: closing("Q1: A"),
    steps: [
      { output: { questions: [q("Q1")] } },
      { output: { ...respond([["G-R1-1", "accepted"]]), findings: [{ id: "G-R1-1", kind: "unresolved" }], requirements: null } },                      // requirements review response
      { output: turn("How many retries?", []) },                          // follow-up clarification
      { output: turn("Complete.", ["G-R1-1"], "Q1: A\nRetries: 3") },
      { output: noQuestions, plan: "v1" },
    ],
    reviews: [{ issues: [] }, { issues: [issue("G-R1-1", "retry count absent")] }, { issues: [] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  await runRefinement(layer);
  assert.equal(read(probe.dir, "requirements.md"), "Q1: A\nRetries: 3\n");
  // Issue #138: the only prompts are Q1 and the follow-up clarification's question; neither summary is put to the user.
  assert.equal(probe.ui.asked.length, 2, probe.ui.asked.join("\n---\n"));
  // The question review, the requirements review's first round, and its second round after the follow-up clarification.
  assert.ok(probe.reviewer.prompts.length >= 3, "the requirements review did not run a second round");
  assert.match(read(probe.dir, "conversation.md"), /## First clarification\n[\s\S]*## Follow-up clarification\n/);
  assert.equal((await probe.loadLog("requirements"))[0].id, "G-R1-1");
  // Issue #31 (G-R1-1): the requirements' change is measured from the response through the follow-up clarification.
  const [gap] = await probe.loadLog("requirements");
  assert.deepEqual(gap !== undefined && "file_change" in gap ? gap.file_change : undefined, { changed: true, added: 1, removed: 0 });
  // The user reads "User Decisions" and "More user decisions" (issue #113); conversation.md keeps its record headings.
  const headings = probe.ui.notified.flatMap((e) => (e._tag === "ClarificationOpened" || e._tag === "ClarificationTurn" ? [e.heading] : []));
  assert.deepEqual([...new Set(headings)], [prompts.clarificationHeading("first"), prompts.clarificationHeading("followUp")]);
  // Issue #21 (Q6, Q7): each clarification opens with its total, the agreed questions or the accepted gaps, and each
  // turn carries the count of answered questions against the total so far. Issue #184: the first clarification notifies
  // a turn only for a reply with a message, here the summary's, and counts each answer (ClarificationCounted).
  const counted = probe.ui.notified.flatMap((e) => (e._tag === "ClarificationOpened" ? [`opened ${e.stage} ${e.total}`] : e._tag === "ClarificationTurn" || e._tag === "ClarificationCounted" ? [`${e.answered} of ${e.total}`] : []));
  assert.deepEqual(counted, ["opened first 1", "1 of 1", "1 of 1", "opened followUp 1", "0 of 1", "1 of 1"]);
});

// Issue #30 (G-R1-1): the requirements go straight to the pause, without a corrective turn; its Retry is another clarification.
test("a gap accepted but the summary unchanged: the question is opened beside the review, which goes on (issue #243)", async () => {
  const { layer, probe } = testLayer(tempRepo(), {
    answers: ["A", "no change"],
    closings: closing("Q1: A"),
    steps: [
      { output: { questions: [q("Q1")] } },
      { output: { ...respond([["G-R1-1", "accepted"]]), findings: [{ id: "G-R1-1", kind: "unresolved" }], requirements: null } },
      { output: turn("How many retries?", []) },
      { output: turn("Complete.", ["G-R1-1"], "Q1: A") }, // the summary unchanged
    ],
    reviews: [{ issues: [] }, { issues: [issue("G-R1-1", "retry count absent")] }, { issues: [] }],
  });
  await runRefinement(layer);
  assert.equal(read(probe.dir, "requirements.md"), "Q1: A\n");
  assert.ok(presentedQuestions(probe.ui).some((p) => p.origin.kind === "unchanged"), "the question was not presented");
  assert.equal(probe.planner.prompts.some((p) => /did not change during your response/.test(p)), false, "a corrective turn was taken");
});

test("/done ends the clarification early", async () => {
  const { layer, probe } = testLayer(tempRepo(), {
    answers: ["/done"],
    steps: [{ output: { questions: [q("Q1")] } }],
    closings: closing("Open points: Q1 -> default A", "Ended."),
    reviews: [{ issues: [] }, { issues: [] }],
  });
  await runRefinement(layer);
  assert.ok(probe.planner.clarificationPrompts.some((p) => p.includes(prompts.clarificationDonePrompt)));
  assert.match(read(probe.dir, "requirements.md"), /default A/);
});

// Issue #21 (Q6): a follow-up question raises the total; issue #184: a reply carries it with an id of its own, here the
// closing reply after both agreed questions were answered.
test("a follow-up asked during the clarification raises its total", async () => {
  const { layer, probe } = testLayer(tempRepo(), {
    answers: ["A", "A", "3"],
    steps: [{ output: { questions: [q("Q1"), q("Q2")] } }],
    closings: [{ output: ack("", { follow_ups: [followUpOf("F1", "How many retries?", [])] }) }, ...closing("Q1: A\nRetries: 3\nQ2: A")],
    reviews: [{ issues: [] }, { issues: [] }],
  });
  await runRefinement(layer);
  const counts = probe.ui.notified.flatMap((e) => (e._tag === "ClarificationCounted" ? [`${e.answered} of ${e.total}`] : []));
  assert.deepEqual(counts, ["1 of 2", "2 of 2", "2 of 3", "3 of 3"]);
});

// S15 (issues #34, #58, #59): the question list is held to the rules inside behaviour 10's validation budget, at the
// first call, at a response to a review and at the application of the user's decisions; a second failure halts.
const blank = (id: string): QuestionEntry => ({ ...q(id), context: para(" ") });
test("a question list whose entry breaks a rule gets the validation repair turn at the first call; a second failure halts", async () => {
  const repaired = testLayer(tempRepo(), {
    answers: ["1"],
    steps: [
      { output: { questions: [blank("Q1")] } },
      { output: { questions: [q("Q1")] } },
    ],
    closings: closing("# Requirements\n\nQ1: A", "Done."),
    reviews: [{ issues: [] }, { issues: [] }],
  });
  await runRefinement(repaired.layer);
  assert.equal(repaired.probe.planner.prompts[1], prompts.questionRepairPrompt([{ where: "Q1", problems: [{ kind: "blankContext", subject: "" }] }]));
  const halted = testLayer(tempRepo(), { steps: [{ output: { questions: [blank("Q1")] } }, { output: { questions: [blank("Q1")] } }] });
  await refinementFails(halted.layer, "QuestionInvalid", /Q1: the context paragraph is empty/);
});

test("a response to the question review whose list breaks a rule gets the validation repair turn", async () => {
  const { layer, probe } = testLayer(tempRepo(), {
    answers: ["1", "1"],
    steps: [
      { output: { questions: [q("Q1")] } },
      { output: { ...respond([["Q-R1-1", "accepted"]]), questions: [q("Q1"), { ...q("Q2"), question: plain("Which one? It matters.") }] } },
      { output: { ...respond([["Q-R1-1", "accepted"]]), questions: [q("Q1"), q("Q2")] } },
    ],
    closings: closing("# Requirements\n\nA", "Done."),
    reviews: [{ issues: [issue("Q-R1-1", "Q2 is missing")] }, { issues: [] }, { issues: [] }, { issues: [] }],
  });
  await runRefinement(layer);
  assert.equal(probe.planner.prompts[2], prompts.questionRepairPrompt([{ where: "Q2", problems: [{ kind: "notLast", subject: "" }] }]));
  assert.deepEqual(JSON.parse(read(probe.dir, "questions.json")).questions.map((x: QuestionEntry) => piecesText(x.question)), ["question Q1?", "question Q2?"]);
});

// S16 (Q12): a question of the plan writer and a clarification question outside questions.json are held to the rules, with
// behaviour 10's validation repair turn and no Codex review; an agreed question and a turn that asks nothing are not.
// Issue #186: the first plan asks none, so the plan writer's question is the one of its response to the plan review.
test("a plan writer's question that breaks a rule gets the validation repair turn; a second failure halts", async () => {
  const bad = { context: para("c"), history: [], question: plain("Which database? Say."), explanations: [], options: [] };
  const good = { context: para("c"), history: [], question: plain("Which database?"), explanations: [], options: [] };
  const asking = (question: typeof bad) => ({ output: respond([["P1-R1-1", "rejected"]], { questions_for_user: [question] }) });
  const repaired = testLayer(tempRepo(), {
    answers: ["SQLite"],
    steps: [{ output: noQuestions, plan: "v1" }, asking(bad), asking(good), { output: noQuestions, plan: "v1" }],
    reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  await runTask(repaired.layer);
  assert.equal(repaired.probe.planner.prompts[2], prompts.questionRepairPrompt([{ where: "questions_for_user 1", problems: [{ kind: "notLast", subject: "" }] }]));
  const halted = testLayer(tempRepo(), { steps: [{ output: noQuestions, plan: "v1" }, asking(bad), asking(bad)], reviews: [{ issues: [issue("P1-R1-1")] }] });
  await runFails(halted.layer, "QuestionInvalid", /questions_for_user 1/);
});

// Issue #184: the follow-up arrives in the reply to the opening request, once Q1 is shown, and its repair turn is the
// next reply; an agreed question is presented from the records and never validated.
test("a clarification question outside questions.json is validated, an agreed one is not", async () => {
  const followUp = (context: string) => ack("A follow-up.", { follow_ups: [{ id: "F1", context: para(context), history: [], text: plain("Which port?"), explanations: [], options: [] }] });
  let ui: () => ScriptedUi = () => assert.fail("the Ui is not bound yet");
  const { layer, probe } = testLayer(tempRepo(), {
    answers: ["1", "8080"],
    steps: [{ output: { questions: [q("Q1")] } }],
    replies: [{ output: followUp(" "), gate: presentedAgreed(() => ui(), "Q1") }, { output: followUp("The service listens on a port.") }],
    closings: closing("# Requirements\n\nQ1: A; F1: 8080", "Done."),
    reviews: [{ issues: [] }, { issues: [] }],
  });
  ui = () => probe.ui;
  await runRefinement(layer);
  const repair = prompts.questionRepairPrompt([{ where: "F1", problems: [{ kind: "blankContext", subject: "" }] }]);
  assert.equal(probe.planner.clarificationPrompts.filter((p) => p === repair).length, 1, "the follow-up got one repair turn, the agreed question none");
});

// S35 (W1-R1-3): only a turn that asks nothing skips the validation of its question.
test("turnValidation: a turn with a blank id that asks a question is validated; one that asks nothing is not", async () => {
  const { turnValidation, asksNothing } = await import("../src/conversation.ts");
  const { Result } = await import("effect");
  const base = turn("m", []);
  const asking = { ...base, current_question: { ...none, text: [term("Choose one", "o"), ...plain(".")], explanations: [{ id: "o", term: "one", senses: [""] }] } };
  const failed = turnValidation([])(asking);
  assert.ok(Result.isFailure(failed));
  assert.equal(failed.failure.repair, prompts.questionRepairPrompt([{ where: "the current question", problems: [{ kind: "blankContext", subject: "" }, { kind: "notLast", subject: "" }, { kind: "blankSense", subject: 'sense 1 of the term "one"' }] }]));
  assert.ok(Result.isSuccess(turnValidation([])(base)));
  assert.ok(Result.isSuccess(turnValidation(["Q1"])({ ...base, current_question: { ...none, id: "Q1" } })));
  // The seam: turnDraft presents as a reply exactly the turns asksNothing names.
  const { turnDraft } = await import("../src/conversation.ts");
  const { normalizeTurn } = await import("../src/schemaNormalize.ts");
  for (const t of [base, asking, { ...base, current_question: { ...base.current_question, options: [opt("A", "a")] } }]) {
    assert.equal(turnDraft(normalizeTurn(t), { questions: [], terms: [] }).origin.kind === "reply", asksNothing(t.current_question), JSON.stringify(t.current_question));
  }
});

// Issue #184: in the first clarification such a question is a follow-up of a reply with a blank id.
test("a follow-up with a blank id asking an invalid question gets the repair turn; a second one halts with QuestionInvalid", async () => {
  const bad = ack("m", { follow_ups: [{ id: "", context: [], history: [], text: [term("Choose one", "o"), ...plain(".")], explanations: [{ id: "o", term: "one", senses: [""] }], options: [] }] });
  const halted = testLayer(tempRepo(), { steps: [{ output: { questions: [q("Q1")] } }], replies: [{ output: bad }, { output: bad }], reviews: [{ issues: [] }], answers: [{ wait: true }] });
  await refinementFails(halted.layer, "QuestionInvalid", /a follow-up question/);
});

// S7 of the task of issue #36: a follow-up question is pieces; a piece that refers to no explanation gets the repair turn.
test("S7: a follow-up with a dangling ref gets the validation repair turn, and the repaired one is presented with its pieces", async () => {
  const dangling = { id: "F1", context: para("The service, a web server, listens on a port."), history: [], text: [...plain("Which "), term("port", "p"), ...plain("?")], explanations: [], options: [] };
  const repaired = { ...dangling, explanations: [{ id: "p", term: "port", senses: ["The number a program listens on for connections."] }] };
  let ui: () => ScriptedUi = () => assert.fail("the Ui is not bound yet");
  const { layer, probe } = testLayer(tempRepo(), {
    answers: ["1", "8080"],
    steps: [{ output: { questions: [q("Q1")] } }],
    replies: [{ output: ack("A follow-up.", { follow_ups: [dangling] }), gate: presentedAgreed(() => ui(), "Q1") }, { output: ack("A follow-up.", { follow_ups: [repaired] }) }],
    closings: closing("# Requirements\n\nF1: 8080", "Done."),
    reviews: [{ issues: [] }, { issues: [] }],
  });
  ui = () => probe.ui;
  await runRefinement(layer);
  assert.ok(probe.planner.clarificationPrompts.includes(prompts.questionRepairPrompt([{ where: "F1", problems: [{ kind: "unknownRef", subject: "p" }] }])));
  const followUp = presentedQuestions(probe.ui).find((q) => q.origin.kind === "followUp");
  assert.deepEqual(followUp?.question, repaired.text);
  assert.deepEqual(followUp?.explanations, repaired.explanations);
});

// Issues #59, #91, #92 and #93 (5 Oct 2026): the seven rules reach the agent that writes the question list and the plan,
// and their criteria the reviewer of the question list, in a run of the question phase.
test("the seven rules of 5 Oct 2026 reach the writers of the question list and the plan, and their criteria the review", async () => {
  const { layer, probe } = testLayer(tempRepo(), {
    answers: ["1"],
    steps: [{ output: { questions: [q("Q1")] } }],
    closings: closing("# Requirements\n\nQ1: A"),
    reviews: [{ issues: [] }, { issues: [] }],
  });
  await runRefinement(layer);
  // Issue #120: the plan is written by an implementation run of its own. Issue #186: the first plan asks no question, so
  // the rules reach the plan writer in its response to the plan review, where questions_for_user stays.
  const implementation = testLayer(tempRepo(), { steps: [{ output: noQuestions, plan: "v1" }, { output: respond([["P1-R1-1", "rejected"]]) }], reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [] }, { issues: [] }], execs: [finished] });
  await runTask(implementation.layer);
  const ids = ["contextBearsOnChoice", "askOutcome", "readerConsequence", "statedWarrant", "developmentFacts", "readerInstructions", "namedActor"];
  const rules = ids.map((id) => prompts.QUESTION_RULES.find((r) => r.id === id));
  assert.ok(rules.every((r) => r !== undefined), "a rule is missing");
  const listPrompt = probe.planner.prompts[0];
  assert.match(implementation.probe.planner.prompts[0], /Produce an implementation plan/);
  const planPrompt = implementation.probe.planner.prompts[1];
  const reviewPrompt = probe.reviewer.prompts[0];
  for (const r of rules) {
    assert.ok(listPrompt.includes(r!.rule), r!.id);
    assert.ok(planPrompt.includes(r!.rule), r!.id);
    assert.ok(reviewPrompt.includes(r!.criterion), r!.id);
  }
});

// Issue #99 (S3): an entry's skip condition is described in the question list's prompt and checked by the program, with
// the validation repair turn of behaviour 10; the list is recorded in an order in which a question follows its premise.
const dependent = (id: string, question: string, answer: string): QuestionEntry => ({ ...q(id), skip_if: { question, answer } });
const skipConditionRun = (first: readonly QuestionEntry[], second: readonly QuestionEntry[]) =>
  testLayer(tempRepo(), {
    answers: ["1", "1"],
    steps: [
      { output: { questions: first } },
      { output: { questions: second } },
    ],
    closings: closing("# Requirements\n\nQ1: A", "Done."),
    reviews: [{ issues: [] }, { issues: [] }],
  });

test("a skip condition naming an unknown question, an unknown answer or forming a cycle gets the validation repair turn", async () => {
  const cases: readonly (readonly [readonly QuestionEntry[], import("../src/premises.ts").SkipProblem])[] = [
    [[q("Q1"), dependent("Q2", "Q9", "A")], { kind: "unknownQuestion", id: "Q2", names: "Q9" }],
    [[q("Q1"), dependent("Q2", "Q1", "Maybe")], { kind: "unknownAnswer", id: "Q2", question: "Q1", answer: "Maybe" }],
    [[dependent("Q1", "Q2", "B"), dependent("Q2", "Q1", "B")], { kind: "cycle", ids: ["Q1", "Q2"] }],
  ];
  for (const [list, problem] of cases) {
    const { layer, probe } = skipConditionRun(list, [q("Q1"), dependent("Q2", "Q1", "B")]);
    await runRefinement(layer);
    assert.equal(probe.planner.prompts[1], prompts.skipConditionRepairPrompt([problem]), problem.kind);
    assert.ok(probe.planner.prompts[1].includes(prompts.skipConditionProblemLine(problem)));
    assert.deepEqual(JSON.parse(read(probe.dir, "questions.json")).questions.map((x: QuestionEntry) => x.skip_if), [null, { question: "Q1", answer: "B" }]);
  }
  const halted = testLayer(tempRepo(), { steps: [{ output: { questions: [q("Q1"), dependent("Q2", "Q9", "A")] } }, { output: { questions: [q("Q1"), dependent("Q2", "Q9", "A")] } }] });
  await refinementFails(halted.layer, "SkipConditionInvalid", /Q2/);
});

test("a skip condition is checked at a response to the review and at the application of the user's decisions", async () => {
  const { questionSubject } = await import("../src/subjects.ts");
  const subject = questionSubject("task");
  const wrong = { ...respond([]), questions: [q("Q1"), dependent("Q2", "Q9", "A")] };
  // Issue #216: a subject's validation is a source; the question list's is a plain validation.
  const fixed = <T>(v: unknown): ((output: T) => ReturnType<NonNullable<Extract<typeof subject.respond.validate, Function>>>) => v as never;
  const responded = fixed<typeof wrong>(subject.respond.validate)(wrong);
  assert.ok(responded._tag === "Failure");
  assert.equal(responded.failure.repair, prompts.skipConditionRepairPrompt([{ kind: "unknownQuestion", id: "Q2", names: "Q9" }]));
  const applied = fixed<{ questions: typeof wrong.questions }>(subject.applyDecisions.validate)({ questions: wrong.questions });
  assert.ok(applied._tag === "Failure");
  assert.equal(applied.failure.error._tag, "SkipConditionInvalid");
});

test("a dependent question listed before its premise is recorded after it, and conversation.md names its condition", async () => {
  const { layer, probe } = testLayer(tempRepo(), {
    answers: ["1", "1"],
    steps: [
      { output: { questions: [dependent("Q2", "Q1", "B"), q("Q1")] } },
    ],
    closings: closing("# Requirements\n\nQ1: A", "Done."),
    reviews: [{ issues: [] }, { issues: [] }],
  });
  await runRefinement(layer);
  assert.deepEqual(JSON.parse(read(probe.dir, "questions.json")).questions.map((x: QuestionEntry) => x.id), ["Q1", "Q2"]);
  // Issue #184: Interloq presents the premise first.
  assert.deepEqual(presentedQuestions(probe.ui).flatMap((p) => (p.origin.kind === "clarification" ? [p.origin.id] : [])), ["Q1", "Q2"]);
  assert.ok(read(probe.dir, "conversation.md").includes(prompts.skipIfLine({ question: "Q1", answer: "B" })));
});

test("the description of skip_if in the question list's prompt states each requirement the program checks", () => {
  const listPrompt = prompts.questionListPrompt("task");
  assert.ok(listPrompt.includes(prompts.SKIP_IF_FIELD));
  const problems: readonly import("../src/premises.ts").SkipProblem[] = [
    { kind: "unknownQuestion", id: "Q2", names: "Q9" },
    { kind: "selfReference", id: "Q2" },
    { kind: "unknownAnswer", id: "Q2", question: "Q1", answer: "Maybe" },
    { kind: "cycle", ids: ["Q1", "Q2"] },
  ];
  for (const p of problems) {
    const clause = prompts.SKIP_IF_CLAUSES[p.kind];
    assert.ok(clause.length > 0, p.kind);
    assert.ok(prompts.SKIP_IF_FIELD.includes(clause), p.kind);
    assert.ok(prompts.skipConditionProblemLine(p).includes(clause), p.kind);
  }
  assert.ok(prompts.skipConditionRepairPrompt(problems).includes(prompts.SKIP_IF_FIELD));
});

// Issue #112: a disputed issue of the question list concerns how a question to the user is worded. It is not put to
// the user: the issue raised again after a partial acceptance (the pause of 7 Oct 2026) goes to Claude Code's response,
// conversation.md records it, and the review goes on to agree.
// Code review 2 of issue #280 (W2-R5-3-1): the settled dispute line, found in what the page was told by its pause's
// subject, equals its builder's output and goes on in lower case after its semicolon.
const settledDisputeLine = (said: readonly string[], conversation: string, origin: PauseOrigin): string => {
  const subject = prompts.pauseSubject(origin);
  const line = said.find((l) => l.includes(`: ${subject}. `));
  assert.ok(line !== undefined, `no settled line for ${subject}: ${JSON.stringify(said)}`);
  const heading = line.slice(0, line.indexOf(`: ${subject}. `));
  assert.equal(line, prompts.unmarkedDisputeLine(origin, heading));
  assert.ok(conversation.includes(line), "the line is in conversation.md");
  assert.doesNotMatch(line.slice(line.indexOf(subject) + subject.length), /; [A-Z]/, line);
  return line;
};

test("issue #112: an issue of the question list raised again after a partial acceptance is not put to the user", async () => {
  const amended = questionEntry("Q1", "question Q1, amended?", [["A", "a"], ["B", "b"]], { context: "c", reason: "the codebase does not determine it", default_answer: "A" });
  const { layer, probe } = testLayer(tempRepo(), {
    answers: ["1"],
    steps: [
      { output: { questions: [q("Q1")] } },
      { output: { ...respond([["Q-R1-1", "partially_accepted"]]), questions: [amended] } },
      { output: { ...respond([["Q-R1-1", "rejected"]]), questions: [amended] } },
    ],
    closings: closing("# Requirements\n\nQ1: A"),
    reviews: [{ issues: [issue("Q-R1-1", "a word needs explaining")] }, { issues: [issue("Q-R1-1", "a word still needs explaining")] }, { issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  await runRefinement(layer);
  assert.ok(presentedQuestions(probe.ui).every((x) => x.origin.kind !== "pause"), JSON.stringify(presentedSubjects(probe.ui)));
  const conversation = read(probe.dir, "conversation.md");
  assert.match(conversation, new RegExp(`\\*\\*${prompts.WORDING_DISPUTE_HEADING}\\*\\* Question review: issue Q-R1-1, raised again`));
  assert.ok(probe.ui.said.some((line) => /issue Q-R1-1, raised again/.test(line)));
  assert.ok(!(await probe.loadLog("questions")).some((e) => e.action === "decided_by_user"));
  assert.ok(probe.reviewer.prompts.some((p) => p === prompts.questionReviewPrompt(TEST_ROOT, 3, "continued")));
});

test("settled dispute line: issue #112: an issue of the question list raised again after a partial acceptance is not put to the user", async () => {
  const amended = questionEntry("Q1", "question Q1, amended?", [["A", "a"], ["B", "b"]], { context: "c", reason: "the codebase does not determine it", default_answer: "A" });
  const { layer, probe } = testLayer(tempRepo(), {
    answers: ["1"],
    steps: [
      { output: { questions: [q("Q1")] } },
      { output: { ...respond([["Q-R1-1", "partially_accepted"]]), questions: [amended] } },
      { output: { ...respond([["Q-R1-1", "rejected"]]), questions: [amended] } },
    ],
    closings: closing("# Requirements\n\nQ1: A"),
    reviews: [{ issues: [issue("Q-R1-1", "a word needs explaining")] }, { issues: [issue("Q-R1-1", "a word still needs explaining")] }, { issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  await runRefinement(layer);
  assert.ok(presentedQuestions(probe.ui).every((x) => x.origin.kind !== "pause"), JSON.stringify(presentedSubjects(probe.ui)));
  const conversation = read(probe.dir, "conversation.md");
  assert.match(conversation, new RegExp(`\\*\\*${prompts.WORDING_DISPUTE_HEADING}\\*\\* Question review: issue Q-R1-1, raised again`));
  assert.ok(probe.ui.said.some((line) => /issue Q-R1-1, raised again/.test(line)));
  assert.ok(!(await probe.loadLog("questions")).some((e) => e.action === "decided_by_user"));
  assert.ok(probe.reviewer.prompts.some((p) => p === prompts.questionReviewPrompt(TEST_ROOT, 3, "continued")));  settledDisputeLine(probe.ui.said, conversation, { pause: "reraised", id: "Q-R1-1" });
});

// Issue #156, the regression of the task: Codex asks for a question to be dropped because the task text answers it;
// Claude Code rejects it with the mark, since the text allows another reading; Codex raises it again. The developer is
// asked which reading the work should follow, with both readings as his options.
const DROP_Q1 = "Drop Q1: the task text already answers it, so the plan should do the removal.";
const OTHER_READING = "'Decide whether the app offers' can mean find out what the app does or choose what it should do; the task does not settle which.";
const markedRejection = (id: string, rationale: string, mark = true) => ({ ...respond([]), dispositions: respond([[id, "rejected", mark]]).dispositions.map((d) => ({ ...d, rationale })) });
/** Two context replies that do not match the schema: the context call falls back to the program's own context (W1-R1-1). */
const failedContext = [{ output: {} }, { output: {} }];
const pausesOf = (ui: Parameters<typeof presentedQuestions>[0]) => presentedQuestions(ui).filter((x) => x.origin.kind === "pause");

test("issue #156: a marked rejection of a request to drop a question, raised again, reaches the developer with both readings", async () => {
  const { layer, probe } = testLayer(tempRepo(), {
    answers: [{ beside: "1" }],
    steps: [
      { output: { questions: [q("Q1")] } },
      // Issue #38: the response that investigates the marked dispute raised again, before the developer is asked.
      { output: { ...markedRejection("Q-R1-1", OTHER_READING), questions: [q("Q1")] } },
      { output: { ...markedRejection("Q-R1-1", OTHER_READING), questions: [q("Q1")] } },
      { output: { ...markedRejection("Q-R1-1", OTHER_READING), questions: [q("Q1")] } },
      { output: { questions: [] } },
    ],
    reviews: [{ issues: [issue("Q-R1-1", DROP_Q1)] }, { issues: [issue("Q-R1-1", DROP_Q1)] }, { issues: [issue("Q-R1-1", DROP_Q1)] }, { issues: [] }, { issues: [] }],
    contexts: failedContext,
    config: { maxIdleRounds: 5 },
    execs: [finished],
  });
  await runRefinement(layer);
  const [pause] = pausesOf(probe.ui);
  assert.ok(pause !== undefined, JSON.stringify(presentedSubjects(probe.ui)));
  assert.deepEqual(pause.origin, { kind: "pause", heading: "Question review", pause: "reraised", id: "Q-R1-1", pass: prompts.passNoun("questions") });
  assert.equal(piecesText(pause.question), prompts.TASK_DISPUTE_QUESTION);
  const descriptions = pause.options.map((o) => piecesText(o.description)).join("\n");
  assert.ok(descriptions.includes(DROP_Q1), descriptions);
  assert.ok(descriptions.includes(OTHER_READING), descriptions);
  assert.ok(blocksText(pause.attached?.blocks ?? []).join("\n").includes(prompts.TASK_DISPUTE_FACT));
  // W1-R1-1: the context call falls back, and the program's own context names the reading of the task.
  assert.deepEqual(pause.context, { blocks: plainBlocks(prompts.taskDisputeContext("Question review")), by: "program" });
  const conversation = read(probe.dir, "conversation.md");
  assert.ok(!new RegExp(`\\*\\*${prompts.WORDING_DISPUTE_HEADING}\\*\\*[^\\n]*Q-R1-1`).test(conversation), conversation);
  assert.match(read(probe.dir, "user-decisions.md"), /Q-R1-1/);
});

test("issue #156: a marked rejection that Codex does not raise again asks nothing", async () => {
  const { layer, probe } = testLayer(tempRepo(), {
    answers: ["1"],
    steps: [
      { output: { questions: [q("Q1")] } },
      { output: { ...markedRejection("Q-R1-1", OTHER_READING), questions: [q("Q1")] } },
    ],
    closings: closing("# Requirements\n\nQ1: A"),
    reviews: [{ issues: [issue("Q-R1-1", DROP_Q1)] }, { issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  await runRefinement(layer);
  assert.deepEqual(pausesOf(probe.ui), []);
  assert.ok(!read(probe.dir, "conversation.md").includes(prompts.WORDING_DISPUTE_HEADING));
});

// P1-R1-3: a reversal settled while unmarked is asked when the corrective turn returns it rejected with the mark.
test("issue #156: a reversal settled unmarked is put to the developer when the corrective turn marks it", async () => {
  const amended = questionEntry("Q1", "question Q1, amended?", [["A", "a"], ["B", "b"]], { context: "c", reason: "the codebase does not determine it", default_answer: "A" });
  const reversal = (action: "partially_accepted" | "rejected", mark: boolean) => ({
    ...respond([]),
    dispositions: respond([["Q-R2-1", action, mark]]).dispositions.map((d) => ({ ...d, reverses: "Q-R1-1", rationale: OTHER_READING })),
    questions: [amended],
  });
  const { layer, probe } = testLayer(tempRepo(), {
    answers: ["1", "1"],
    steps: [
      { output: { questions: [q("Q1")] } },
      { output: { ...respond([["Q-R1-1", "accepted"]]), questions: [amended] } },
      { output: reversal("partially_accepted", false) },
      { output: reversal("rejected", true) },
      // Issue #38: the investigation turn of the marked reversal, and the response to the review that raises it again.
      { output: reversal("rejected", true) },
      { output: reversal("rejected", true) },
      { output: { questions: [amended] } },
    ],
    closings: closing("# Requirements\n\nQ1: A"),
    reviews: [{ issues: [issue("Q-R1-1", "Q1 is unclear.")] }, { issues: [issue("Q-R2-1", DROP_Q1)] }, { issues: [issue("Q-R2-1", DROP_Q1)] }, { issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }],
    config: { maxIdleRounds: 5 },
    contexts: failedContext,
    execs: [finished],
  });
  await runRefinement(layer);
  const conversation = read(probe.dir, "conversation.md");
  assert.match(conversation, new RegExp(`\\*\\*${prompts.WORDING_DISPUTE_HEADING}\\*\\* Question review: issue Q-R2-1 against the accepted correction for Q-R1-1`));
  const reversals = pausesOf(probe.ui).filter((x) => x.origin.kind === "pause" && x.origin.pause === "reversal");
  assert.equal(reversals.length, 1, JSON.stringify(presentedSubjects(probe.ui)));
  assert.equal(piecesText(reversals[0]!.question), prompts.TASK_DISPUTE_QUESTION);
  assert.deepEqual(reversals[0]!.context, { blocks: plainBlocks(prompts.taskDisputeContext("Question review")), by: "program" });
});

test("settled dispute line: issue #156: a reversal settled unmarked is put to the developer when the corrective turn marks it", async () => {
  const amended = questionEntry("Q1", "question Q1, amended?", [["A", "a"], ["B", "b"]], { context: "c", reason: "the codebase does not determine it", default_answer: "A" });
  const reversal = (action: "partially_accepted" | "rejected", mark: boolean) => ({
    ...respond([]),
    dispositions: respond([["Q-R2-1", action, mark]]).dispositions.map((d) => ({ ...d, reverses: "Q-R1-1", rationale: OTHER_READING })),
    questions: [amended],
  });
  const { layer, probe } = testLayer(tempRepo(), {
    answers: ["1", "1"],
    steps: [
      { output: { questions: [q("Q1")] } },
      { output: { ...respond([["Q-R1-1", "accepted"]]), questions: [amended] } },
      { output: reversal("partially_accepted", false) },
      { output: reversal("rejected", true) },
      // Issue #38: the investigation turn of the marked reversal, and the response to the review that raises it again.
      { output: reversal("rejected", true) },
      { output: reversal("rejected", true) },
      { output: { questions: [amended] } },
    ],
    closings: closing("# Requirements\n\nQ1: A"),
    reviews: [{ issues: [issue("Q-R1-1", "Q1 is unclear.")] }, { issues: [issue("Q-R2-1", DROP_Q1)] }, { issues: [issue("Q-R2-1", DROP_Q1)] }, { issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }],
    config: { maxIdleRounds: 5 },
    contexts: failedContext,
    execs: [finished],
  });
  await runRefinement(layer);
  const conversation = read(probe.dir, "conversation.md");
  assert.match(conversation, new RegExp(`\\*\\*${prompts.WORDING_DISPUTE_HEADING}\\*\\* Question review: issue Q-R2-1 against the accepted correction for Q-R1-1`));
  const reversals = pausesOf(probe.ui).filter((x) => x.origin.kind === "pause" && x.origin.pause === "reversal");
  assert.equal(reversals.length, 1, JSON.stringify(presentedSubjects(probe.ui)));
  assert.equal(piecesText(reversals[0]!.question), prompts.TASK_DISPUTE_QUESTION);
  assert.deepEqual(reversals[0]!.context, { blocks: plainBlocks(prompts.taskDisputeContext("Question review")), by: "program" });  settledDisputeLine(probe.ui.said, conversation, { pause: "reversal", id: "Q-R2-1", reverses: "Q-R1-1" });
});
