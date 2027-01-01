// Issue #309: a revision that rewords a recorded kept passage beyond its allowance no longer halts the run: after its
// repair turn it is accepted, and the next review's prompt names the correction and its recorded passage for the reviewer
// to verify; a correction actually lost is raised again as an ordinary issue.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect } from "effect";
import { planTexts, questionListTexts } from "../src/keptCorrections.ts";
import { nearPassage } from "../src/nearPassage.ts";
import { prepareQuestionList } from "../src/gatherRequirements.ts";
import { program } from "../src/program.ts";
import { applyAndJudge } from "../src/review.ts";
import { requirementsSubject } from "../src/subjects.ts";
import * as prompts from "../src/prompts.ts";
import * as S from "../src/schema.ts";
import { Store } from "../src/services.ts";
import type { SubjectId } from "../src/artifacts.ts";
import { waitUntil } from "./eventWait.ts";
import { entryOf, finished, issue, presentedQuestions, questionEntry, questionOf, respond, runTask, scriptedStart, summaryReply, tempRepo, testLayer, testWiring } from "./helpers.ts";

const keptOf = async (probe: { loadLog: (s?: SubjectId) => Promise<readonly S.LogEntry[]> }, id: string, subject?: SubjectId) => {
  const entry = (await probe.loadLog(subject)).filter((e) => e.id === id && !e.superseded).at(-1);
  return entry === undefined || entry.source === "user" ? null : entry.kept_passages;
};
const logOf = (dir: string) => (JSON.parse(fs.readFileSync(path.join(dir, "issue-log.json"), "utf8")) as { entries: S.LogEntry[] }).entries;
const keptIn = (dir: string, id: string) => {
  const e = logOf(dir).filter((x) => x.id === id && !x.superseded).at(-1);
  return e === undefined || e.source === "user" ? null : e.kept_passages;
};

// The replay of run 2026-12-21T12-23-17-314Z-implementation-274: round 2 accepts P1-R2-3 with this passage, and round 3's
// response and its repair both carry the reworded sentence, four character edits away where the allowance is two.
const RECORDED = "the emptied run never entering `continues`";
const REWORDED = "The emptied run never enters `continues`.";
const planOf = (s1: string, s2: string): S.Plan => ({ stages: [{ number: 1, title: "Plan", steps: [{ id: "S1", number: 1, label: "Queue", text: s1 }, { id: "S2", number: 2, label: "Log", text: s2 }] }] });
const answer = (id: string, passages: string[], p: S.Plan) => ({ ...respond([[id, "accepted"]]), [S.CORRECTION_PASSAGES_FIELD]: [{ id, passages }], plan: p });
const round3Plan = planOf(`The queue is read once. ${REWORDED}`, "Each try is logged.");
const note274: prompts.UnverifiedCorrections = { fileLabel: "plan.json", heading: "Planning phase 1", round: 3, corrections: [{ id: "P1-R2-3", passages: [RECORDED] }] };

test("(1) the replay of run #274: the reworded passage is accepted, round 4's review is told to verify it, and the run ends 0", async () => {
  assert.equal(nearPassage(RECORDED, planTexts(round3Plan)).kind, "none", "the fixture's rewording is beyond its allowance");
  const { wiring, probe } = testWiring(tempRepo(), {
    steps: [
      { output: { questions_for_user: [], plan: planOf("The queue is read.", "Nothing is logged.") } },
      { output: answer("P1-R1-1", ["read once"], planOf("The queue is read once.", "Nothing is logged.")) },
      { output: answer("P1-R2-3", [RECORDED], planOf(`The queue is read once, ${RECORDED}.`, "Nothing is logged.")) },
      { output: answer("P1-R3-1", ["Each try is logged."], round3Plan) },
      { output: answer("P1-R3-1", ["Each try is logged."], round3Plan) },
    ],
    reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [issue("P1-R2-3")] }, { issues: [issue("P1-R3-1")] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
  const noteText = prompts.unverifiedCorrectionsReviewNote(note274);
  assert.ok(probe.reviewer.prompts[3]?.includes(noteText), probe.reviewer.prompts[3]);
  for (const p of probe.reviewer.prompts.slice(0, 3)) assert.ok(!p.includes(noteText));
  const conversation = fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8");
  assert.ok(conversation.includes(prompts.unverifiedCorrectionsLine(note274)), conversation.slice(-3000));
  assert.ok(!conversation.includes("Halted"));
  assert.deepEqual(keptIn(probe.dir, "P1-R2-3"), []);
});

/** A promise and its resolver, for an answer given when a step is reached. */
const signal = (): { promise: Promise<void>; resolve: () => void } => {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
};
const planRetry = (s1: string) => ({ stages: [{ number: 1, title: "Plan", steps: [{ id: "S1", number: 1, label: "Retry", text: s1 }, { id: "S2", number: 2, label: "Log", text: "We log each try." }] }] });

test("(2) a lost correction is raised again after the note, accepted and restored, and the run asks the developer nothing", async () => {
  const lost = { ...answer("P1-R2-1", ["log each try"], planRetry("The call is retried.")) };
  const { layer, probe } = testLayer(tempRepo(), {
    steps: [
      { output: { questions_for_user: [], plan: planRetry("The call fails at once.") } },
      { output: answer("P1-R1-1", ["retry twice"], planRetry("The call will retry twice.")) },
      { output: lost },
      { output: lost },
      { output: answer("P1-R1-1", ["retry twice"], planRetry("The call will retry twice.")) },
    ],
    reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [issue("P1-R2-1")] }, { issues: [issue("P1-R1-1")] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  assert.equal(await runTask(layer), 1);
  // Code review 1 of issue #309 (W1-R1-2-5): the note is shown to hold the correction, so it cannot be empty.
  const note = prompts.unverifiedCorrectionsReviewNote({ fileLabel: "plan.json", heading: "Planning phase 1", round: 2, corrections: [{ id: "P1-R1-1", passages: ["retry twice"] }] });
  assert.ok(note.includes(JSON.stringify("retry twice")) && note.includes("P1-R1-1"), note);
  assert.ok(probe.reviewer.prompts[2]?.includes(note), probe.reviewer.prompts[2]);
  assert.deepEqual(presentedQuestions(probe.ui), []);
  assert.deepEqual(await keptOf(probe, "P1-R1-1"), ["retry twice"]);
});

test("(3) the question list: a correction dropped by a response and by its repair is sent to the next question review", async () => {
  const q = (id: string, context: string): S.QuestionEntry => entryOf({ id, context, question: `question ${id}?`, reason: "r", proposed_answers: [{ label: "A", description: "a" }, { label: "B", description: "b" }], default_answer: "A" });
  const list = (context: string, more: S.QuestionEntry[] = []) => [q("Q1", context), ...more];
  const respondQ = (d: [string, "accepted"][], passages: [string, string[]][], questions: S.QuestionEntry[]) => ({ ...respond(d), [S.CORRECTION_PASSAGES_FIELD]: passages.map(([id, ps]) => ({ id, passages: ps })), questions });
  const dropped = list("The store is a file.", [q("Q2", "c")]);
  const { layer, probe } = testLayer(tempRepo(), {
    mode: "refinement",
    steps: [
      { output: { questions: list("The store is a file.") } },
      { output: respondQ([["Q-R1-1", "accepted"]], [["Q-R1-1", ["kept in memory"]]], list("The store is kept in memory.")) },
      { output: respondQ([["Q-R2-1", "accepted"]], [["Q-R2-1", []]], dropped) },
      { output: respondQ([["Q-R2-1", "accepted"]], [["Q-R2-1", []]], dropped) },
    ],
    reviews: [{ issues: [issue("Q-R1-1")] }, { issues: [issue("Q-R2-1")] }, { issues: [] }, { issues: [] }],
  });
  assert.equal(nearPassage("kept in memory", questionListTexts(dropped)).kind, "none");
  const exit = await Effect.runPromiseExit(Effect.gen(function* () {
    yield* (yield* Store).init("task");
    return yield* prepareQuestionList("task", "onRequest");
  }).pipe(Effect.provide(layer)));
  assert.equal(exit._tag, "Success", String(exit));
  // The third question review, the one after the response and its repair, names the correction to verify.
  assert.ok(probe.reviewer.prompts[2]?.includes(`- Q-R1-1: ${JSON.stringify("kept in memory")}`), probe.reviewer.prompts[2]);
  assert.ok(!probe.reviewer.prompts[1]?.includes("- Q-R1-1: "));
});

test("(4) an application of the developer's decision that drops a correction clears it and names it in the next review", async () => {
  const question = questionOf({ context: "c", question: "Which way should the log go?", terms: [], options: [{ label: "One", description: "d1" }, { label: "Two", description: "d2" }] });
  const { layer, probe } = testLayer(tempRepo(), {
    answers: ["1"],
    steps: [
      { output: { questions_for_user: [], plan: planRetry("The call fails at once.") } },
      { output: answer("P1-R1-1", ["retry twice"], planRetry("The call will retry twice.")) },
      { output: { ...answer("P1-R2-1", ["log each try"], planRetry("The call will retry twice.")), questions_for_user: [question] } },
      // The application of the developer's answer rewrites the step and drops the correction.
      { output: { questions_for_user: [], plan: planRetry("The call is retried.") } },
    ],
    reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [issue("P1-R2-1")] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  assert.equal(await runTask(layer), 1);
  const u = { fileLabel: "plan.json", heading: "Planning phase 1", round: 2, corrections: [{ id: "P1-R1-1", passages: ["retry twice"] }] } as const;
  assert.ok(probe.reviewer.prompts[2]?.includes(prompts.unverifiedCorrectionsReviewNote(u)), probe.reviewer.prompts[2]);
  const conversation = fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8");
  assert.ok(conversation.includes(prompts.unverifiedCorrectionsLine(u)), conversation.slice(-3000));
  assert.deepEqual(await keptOf(probe, "P1-R1-1"), []);
  assert.ok(!probe.planner.prompts.some((p) => p.includes(prompts.CLOSEST_TEXT_SENTENCE)), "no kept-corrections repair after the application");
});

// Code review 1 of issue #309 (W1-R1-2-2): a loss pending since an application at a boundary is withdrawn by the
// investigation reply that reverses it, through the review loop's interpreter.
test("(9) an application at a boundary drops a correction; an investigation reply after the Retry's corrective turn reverses it, and round 4 is told nothing of it", async () => {
  const round3Reviewed = signal();
  const applied = signal();
  const kept = planRetry("The call will retry twice.");
  const dropped = planRetry("The call is retried.");
  const withReverses = (r: S.PlannerResponse, id: string, reverses: string): S.PlannerResponse => ({ ...r, dispositions: r.dispositions.map((d) => (d.id === id ? { ...d, reverses } : d)) });
  const clarify = { ...respond([["P1-R1-2", "clarification_requested"]]), [S.CORRECTION_PASSAGES_FIELD]: [], plan: dropped };
  const { layer, probe } = testLayer(tempRepo(), {
    answers: [
      { beside: "Keep going as the reviewer asks.", when: () => round3Reviewed.promise },
      { beside: "retry", when: () => applied.promise },
    ],
    steps: [
      { output: { questions_for_user: [], plan: planRetry("The call fails at once.") } },
      { output: { ...respond([["P1-R1-1", "accepted"], ["P1-R1-2", "clarification_requested"]]), [S.CORRECTION_PASSAGES_FIELD]: [{ id: "P1-R1-1", passages: ["retry twice"] }], plan: kept } },
      { output: { ...respond([["P1-R2-1", "rejected"]]), [S.CORRECTION_PASSAGES_FIELD]: [], plan: kept } },
      { output: answer("P1-R1-2", [], kept) },
      { output: answer("P1-R1-2", [], kept) },
      // The application of the idle answer drops "retry twice"; it returns only once the Retry was taken.
      { output: { questions_for_user: [], plan: dropped }, onCall: () => applied.resolve(), gate: () => waitUntil(() => probe.ui.takes.some((t) => t.text === "retry"), "the Retry taken") },
      { output: clarify },
      { output: clarify },
      // It reverses P1-R1-1 and states it carries no passage.
      { output: withReverses({ ...respond([["P1-R1-2", "rejected"]]), [S.CORRECTION_PASSAGES_FIELD]: [{ id: "P1-R1-1", passages: [] }], plan: dropped } as S.PlannerResponse, "P1-R1-2", "P1-R1-1") },
    ],
    reviews: [{ issues: [issue("P1-R1-1"), issue("P1-R1-2")] }, { issues: [issue("P1-R2-1")] }, { issues: [issue("P1-R1-2")], onCall: () => round3Reviewed.resolve() }, { issues: [] }, { issues: [] }, { issues: [] }],
    execs: [finished],
    config: { maxIdleRounds: 1 },
  });
  assert.equal(await runTask(layer), 1);
  const conversation = fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8");
  assert.equal(conversation.split(`**${prompts.correctiveTurnHeading(1, 3)}**`).length - 1 + conversation.split(`**${prompts.correctiveTurnHeading(2, 3)}**`).length - 1, 2, conversation.slice(-6000));
  assert.equal(conversation.split(`**${prompts.investigationTurnHeading(3)}**`).length - 1, 1, conversation.slice(-6000));
  assert.ok(!(probe.reviewer.prompts[3] ?? "").includes("- P1-R1-1: "), probe.reviewer.prompts[3]);
  assert.ok(!conversation.split("\n").some((l) => l.includes(prompts.UNVERIFIED_CORRECTIONS_HEADING) && l.includes("P1-R1-1")), conversation.slice(-6000));
  assert.deepEqual(keptIn(probe.dir, "P1-R1-1"), []);
});

// Code review 1 of issue #309 (W1-R1-2-1): the developer's decision on a correction, read at a boundary of the round,
// survives the Retry's corrective reply, which rebuilds the round's log and is not held to the decided correction.
test("(7) a dispute answered for the reviewer's position at a boundary survives the Retry's corrective turn: no repair, no note, his entry current", async () => {
  const round3Reviewed = signal();
  const applied = signal();
  const kept = planRetry("The call will retry twice.");
  const dropped = planRetry("The call is retried.");
  const round3 = (p: S.Plan) => ({ ...respond([["P1-R1-1", "rejected"], ["P1-R3-1", "accepted"]]), [S.CORRECTION_PASSAGES_FIELD]: [{ id: "P1-R3-1", passages: ["We log each try."] }], plan: p });
  const { layer, probe } = testLayer(tempRepo(), {
    answers: [
      { beside: prompts.REVIEWER_POSITION, when: () => round3Reviewed.promise },
      { beside: "retry", when: () => applied.promise },
    ],
    steps: [
      { output: { questions_for_user: [], plan: planRetry("The call fails at once.") } },
      { output: { ...respond([["P1-R1-1", "partially_accepted"]]), [S.CORRECTION_PASSAGES_FIELD]: [{ id: "P1-R1-1", passages: ["retry twice"] }], plan: kept } },
      // Round 2 raises P1-R1-1 again: its investigation is recorded; round 3's rejection opens its dispute at once.
      { output: { ...respond([["P1-R1-1", "rejected"]]), [S.CORRECTION_PASSAGES_FIELD]: [], plan: kept } },
      { output: round3(kept) },
      { output: round3(kept) },
      // The application of the developer's answer, which returns only once the Retry was taken.
      { output: { questions_for_user: [], plan: dropped }, onCall: () => applied.resolve(), gate: () => waitUntil(() => probe.ui.takes.some((t) => t.text === "retry"), "the Retry taken") },
      { output: round3(dropped) },
      { output: round3(dropped) },
    ],
    reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [issue("P1-R1-1")] }, { issues: [issue("P1-R1-1"), issue("P1-R3-1")], onCall: () => round3Reviewed.resolve() }, { issues: [] }, { issues: [] }, { issues: [] }],
    execs: [finished],
    config: { maxIdleRounds: 5 },
  });
  assert.equal(await runTask(layer), 1);
  const conversation = fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8");
  for (const attempt of [1, 2]) assert.ok(conversation.includes(`**${prompts.correctiveTurnHeading(attempt, 3)}**`), `corrective turn ${attempt} of cycle 3`);
  const afterRetry = probe.planner.prompts.slice(probe.planner.prompts.findIndex((p) => p.includes("user-decisions.md has new entries")) + 1);
  assert.ok(!afterRetry.some((p) => p.includes(prompts.CLOSEST_TEXT_SENTENCE)), "no kept-corrections repair after the Retry");
  assert.ok(!(probe.reviewer.prompts[3] ?? "").includes("- P1-R1-1: "), probe.reviewer.prompts[3]);
  assert.deepEqual(logOf(probe.dir).filter((e) => e.id === "P1-R1-1" && !e.superseded).map((e) => e.source), ["user"]);
});

// Code review 1 of issue #309 (W1-R1-1): an application of a subject that keeps no corrections judges nothing and saves no log.
test("applyAndJudge of a subject that keeps no corrections applies, returns none and saves no log", async () => {
  let saves = 0;
  const { layer, probe } = testLayer(tempRepo(), {
    steps: [{ output: { requirements: "# Requirements\n\nApplied." } }],
    store: (store) => ({ ...store, saveLog: (subject, entries) => Effect.sync(() => void saves++).pipe(Effect.andThen(store.saveLog(subject, entries))) }),
  });
  await Effect.runPromise(Effect.flatMap(Store, (store) => store.init("task")).pipe(Effect.provide(layer)));
  const before = await probe.loadLog("requirements");
  const lost = await Effect.runPromise(applyAndJudge(requirementsSubject()).pipe(Effect.provide(layer)));
  assert.deepEqual(lost, []);
  assert.equal(saves, 0);
  assert.deepEqual(await probe.loadLog("requirements"), before);
  assert.equal(probe.planner.prompts.length, 1, "the application was made");
});

/**
 * Code review 1 of issue #309 (W1-R1-1): a plan review whose round 1 accepts P1-R1-1 ("retry twice") and P1-R1-3 ("log
 * each try") and rejects B and C, raised again in rounds 2 and 3, so their disputes open beside the run; round 4 raises
 * nothing. Each of the two answers for Codex's position is given once the review of plan.json has converged for the n-th
 * time, after its loop ended, so the run applies it and resumes the review.
 */
const lateAnswers = (applications: readonly S.Plan[], resumed: readonly { issues: ReturnType<typeof issue>[] }[], resumedSteps: readonly unknown[]) => {
  const converged = [signal(), signal()];
  let count = 0;
  const both = planOf2("The call will retry twice.", "We log each try.");
  return testLayer(tempRepo(), {
    answers: applications.map((_, k) => ({ beside: "1", when: () => converged[k]!.promise })),
    steps: [
      { output: { questions_for_user: [], plan: planOf2("The call fails at once.", "Nothing is logged.") } },
      { output: { ...respond([["P1-R1-1", "accepted"], ["P1-R1-3", "accepted"], ["B", "rejected"], ["C", "rejected"]]), [S.CORRECTION_PASSAGES_FIELD]: [{ id: "P1-R1-1", passages: ["retry twice"] }, { id: "P1-R1-3", passages: ["log each try"] }], plan: both } },
      { output: { ...respond([["B", "rejected"], ["C", "rejected"]]), [S.CORRECTION_PASSAGES_FIELD]: [], plan: both } },
      { output: { ...respond([["B", "rejected"], ["C", "rejected"]]), [S.CORRECTION_PASSAGES_FIELD]: [], plan: both } },
      ...applications.flatMap((p, k) => [{ output: { questions_for_user: [], plan: p } }, ...(k === 0 ? resumedSteps.map((output) => ({ output })) : [])]),
    ],
    reviews: [{ issues: [issue("P1-R1-1"), issue("P1-R1-3"), issue("B"), issue("C")] }, { issues: [issue("B"), issue("C")] }, { issues: [issue("B"), issue("C")] }, { issues: [] }, ...resumed, { issues: [] }, { issues: [] }, { issues: [] }],
    execs: [finished],
    config: { maxIdleRounds: 9 },
    store: (store) => ({
      ...store,
      converse: (markdown) => (markdown.includes("The review of plan.json has converged") ? store.converse(markdown).pipe(Effect.tap(() => Effect.sync(() => converged[count++]?.resolve()))) : store.converse(markdown)),
    }),
  });
};
const planOf2 = (s1: string, s2: string): S.Plan => ({ stages: [{ number: 1, title: "Plan", steps: [{ id: "S1", number: 1, label: "Retry", text: s1 }, { id: "S2", number: 2, label: "Log", text: s2 }] }] });

test("(5) an application of an answer taken after the loop ended clears the correction it drops and names it in the resumed loop's first review", async () => {
  const { layer, probe } = lateAnswers([planOf2("The call is retried.", "We log each try.")], [], []);
  assert.equal(await runTask(layer), 1);
  const u: prompts.UnverifiedCorrections = { fileLabel: "plan.json", heading: "Planning phase 1", round: 4, corrections: [{ id: "P1-R1-1", passages: ["retry twice"] }] };
  const note = prompts.unverifiedCorrectionsReviewNote(u);
  assert.ok(note.includes(JSON.stringify("retry twice")), note);
  assert.ok(probe.reviewer.prompts[4]?.includes(note), probe.reviewer.prompts[4]);
  assert.ok(fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8").includes(prompts.unverifiedCorrectionsLine(u)));
  assert.deepEqual(keptIn(probe.dir, "P1-R1-1"), []);
});

test("(6) two successive late applications: each resumed loop names what its own application dropped", async () => {
  const restored = { ...respond([["P1-R1-1", "accepted"]]), [S.CORRECTION_PASSAGES_FIELD]: [{ id: "P1-R1-1", passages: ["retry twice"] }], plan: planOf2("The call will retry twice.", "We log each try.") };
  const { layer, probe } = lateAnswers([planOf2("The call is retried.", "We log each try."), planOf2("The call will retry twice.", "Each try is logged.")], [{ issues: [issue("P1-R1-1")] }, { issues: [] }], [restored]);
  assert.equal(await runTask(layer), 1);
  const second = probe.reviewer.prompts[6] ?? "";
  assert.ok(second.includes(prompts.unverifiedCorrectionsReviewNote({ fileLabel: "plan.json", heading: "Planning phase 1", round: 6, corrections: [{ id: "P1-R1-3", passages: ["log each try"] }] })), second);
  assert.ok(!second.includes("- P1-R1-1: "), second);
  assert.deepEqual(keptIn(probe.dir, "P1-R1-3"), []);
});

// Code review 1 of issue #309 (W1-R1-1): the run's end applies through applyAndJudge too. Its one caller is the refinement
// run's requirements subject, which keeps no corrections, so nothing is judged: the answer is applied and reviewed once more.
test("(8) an answer arriving in the run's end withdrawal is applied to requirements.md and reviewed, no correction named", async () => {
  const q1 = questionEntry("Q1", "question Q1?", [["A", "a"], ["B", "b"]], { context: "c", default_answer: "A" });
  const marked = { ...respond([["Q-R1-1", "rejected", true]]), questions: [q1] };
  const ending = signal();
  let taken = false;
  const { wiring, probe } = testWiring(tempRepo(), {
    answers: [{ beside: "1", when: () => ending.promise }, "A"],
    steps: [{ output: { questions: [q1] } }, { output: marked }, { output: marked }, { output: marked }, { output: { requirements: "# Requirements\n\nQ1: A\n\nAmended by the answer." } }],
    closings: [{ output: summaryReply("# Requirements\n\nQ1: A", "Done.") }],
    reviews: [{ issues: [issue("Q-R1-1")] }, { issues: [issue("Q-R1-1")] }, { issues: [issue("Q-R1-1")] }, { issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }],
    config: { maxIdleRounds: 9 },
    mode: "refinement",
    // The dispute answered for Codex's position once the run's end is reached, so it arrives in withdrawAll's answers.
    openQuestions: (oq) => ({
      ...oq,
      withdrawAll: Effect.suspend(() => {
        if (taken) return oq.withdrawAll;
        taken = true;
        ending.resolve();
        return Effect.promise(() => waitUntil(() => probe.ui.takes.some((t) => t.text === "1"), "the answer at the run's end taken")).pipe(Effect.andThen(oq.withdrawAll));
      }),
    }),
  });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project, "refinement", undefined, "onRequest"), wiring))), 0);
  assert.match(fs.readFileSync(path.join(probe.dir, "requirements.md"), "utf8"), /Amended by the answer\./);
  const requirementsReviews = probe.reviewer.prompts.filter((p) => p.includes("requirements.md"));
  assert.ok(requirementsReviews.length >= 2, `${requirementsReviews.length} requirements reviews`);
  assert.ok(!probe.reviewer.prompts.some((p) => p.includes("no longer holds the passages recorded for these corrections")));
  assert.ok(!fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8").includes(prompts.UNVERIFIED_CORRECTIONS_HEADING));
});
