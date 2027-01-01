// Issue #232: a correction accepted in a review loop stays in the reviewed document after every later response of the
// loop; a response that drops it gets the validation repair turn, and since issue #309 a second drop is accepted, the
// correction keeping no recorded passage.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { CLOSEST_TEXT_SENTENCE, keptCorrectionsRepairPrompt, passageReplacedNote, unverifiedCorrectionsLine, unverifiedCorrectionsReviewNote } from "../src/prompts.ts";
import { occursInTexts, planTexts, questionListTexts } from "../src/keptCorrections.ts";
import type { SubjectId } from "../src/artifacts.ts";
import * as S from "../src/schema.ts";
import { Cause, Effect, Exit } from "effect";
import { closestText } from "../src/closestText.ts";
import { nearPassage } from "../src/nearPassage.ts";
import { prepareQuestionList } from "../src/gatherRequirements.ts";
import { Store } from "../src/services.ts";
import { LONG_CLOSEST_RUN, LONG_FAR_PASSAGE, LONG_FIELD, LONG_PASSAGE } from "./longPassageFixture.ts";
import { questions285, reply1of285, reply2of285, review285 } from "./run285Replies.ts";
import { entryOf, finished, presentedQuestions, issue, respond, runFails, runRefinement, runTask, summaryReply, tempRepo, testLayer } from "./helpers.ts";

const noQuestions = { questions_for_user: [] };
type Disposition = [string, "accepted" | "partially_accepted" | "rejected"];
const answer = (dispositions: Disposition[], passages: [string, string[]][], p: S.Plan, reverses: [string, string][] = []) => {
  const base = respond(dispositions);
  return {
    ...base,
    dispositions: base.dispositions.map((d) => ({ ...d, reverses: reverses.find(([by]) => by === d.id)?.[1] ?? "" })),
    [S.CORRECTION_PASSAGES_FIELD]: passages.map(([id, ps]) => ({ id, passages: ps })),
    plan: p,
  };
};
const plan = (s1: string, s2: string): S.Plan => ({ stages: [{ number: 1, title: "Plan", steps: [{ id: "S1", number: 1, label: "Retry", text: s1 }, { id: "S2", number: 2, label: "Log", text: s2 }] }] });
// The repair prompt names the closest text of the refused reply's plan (issue #286); in these scenarios that reply is
// "The call is retried." or "The call fails at once.", neither close to "retry twice", so both give the same prompt.
const dropped = keptCorrectionsRepairPrompt([{ kind: "correctionMissing", id: "P1-R1-1", passage: "retry twice" }], planTexts(plan("The call is retried.", "We log each try.")));
const keptOf = async (probe: { loadLog: (s?: SubjectId) => Promise<readonly S.LogEntry[]> }, id: string, subject?: SubjectId) => {
  const entry = (await probe.loadLog(subject)).filter((e) => e.id === id && !e.superseded).at(-1);
  return entry === undefined || entry.source === "user" ? null : entry.kept_passages;
};
const round1 = answer([["P1-R1-1", "accepted"]], [["P1-R1-1", ["retry twice"]]], plan("The call will retry twice.", "Nothing is logged."));

test("(a) a later response that rewrites the step for another issue and drops the correction gets the repair turn, which restores it", async () => {
  const { layer, probe } = testLayer(tempRepo(), {
    steps: [
      { output: { ...noQuestions, plan: plan("The call fails at once.", "Nothing is logged.") } },
      { output: round1 },
      { output: answer([["P1-R2-1", "accepted"]], [["P1-R2-1", ["log each try"]]], plan("The call is retried.", "We log each try.")) },
      { output: answer([["P1-R2-1", "accepted"]], [["P1-R2-1", ["log each try"]]], plan("The call will retry twice.", "We log each try.")) },
    ],
    reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [issue("P1-R2-1")] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  assert.equal(await runTask(layer), 1);
  assert.equal(probe.planner.prompts[3], dropped);
  assert.match(fs.readFileSync(path.join(probe.dir, "plan.json"), "utf8"), /retry twice/);
  assert.deepEqual(await keptOf(probe, "P1-R1-1"), ["retry twice"]);
  assert.deepEqual(await keptOf(probe, "P1-R2-1"), ["log each try"]);
});

test("(b) a repair reply that drops it again is accepted: the run goes on, the correction keeps no passage, the reply kept in invalid-replies/", async () => {
  const lost = answer([["P1-R2-1", "accepted"]], [["P1-R2-1", ["log each try"]]], plan("The call is retried.", "We log each try."));
  const { layer, probe } = testLayer(tempRepo(), {
    steps: [{ output: { ...noQuestions, plan: plan("The call fails at once.", "Nothing is logged.") } }, { output: round1 }, { output: lost }, { output: lost }],
    reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [issue("P1-R2-1")] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  assert.equal(await runTask(layer), 1);
  assert.equal(probe.planner.prompts[3], dropped);
  assert.ok(fs.readdirSync(path.join(probe.dir, "invalid-replies")).length > 0);
  assert.deepEqual(await keptOf(probe, "P1-R1-1"), []);
  assert.deepEqual(await keptOf(probe, "P1-R2-1"), ["log each try"]);
  const conversation = fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8");
  assert.ok(!conversation.includes("Halted"));
  // Issue #309: the third plan review is asked to verify the correction, and the line says so.
  const unverified = { fileLabel: "plan.json", heading: "Planning phase 1", round: 2, corrections: [{ id: "P1-R1-1", passages: ["retry twice"] }] } as const;
  assert.ok(probe.reviewer.prompts[2]?.includes(unverifiedCorrectionsReviewNote(unverified)), probe.reviewer.prompts[2]);
  assert.ok(conversation.includes(unverifiedCorrectionsLine(unverified)), conversation.slice(-3000));
});

test("(c) a response that rewords the correction and restates it takes no repair turn, and the log keeps the new passage", async () => {
  const { layer, probe } = testLayer(tempRepo(), {
    steps: [
      { output: { ...noQuestions, plan: plan("The call fails at once.", "Nothing is logged.") } },
      { output: round1 },
      { output: answer([["P1-R2-1", "accepted"]], [["P1-R2-1", ["log each try"]], ["P1-R1-1", ["make two retry attempts"]]], plan("We make two retry attempts.", "We log each try.")) },
    ],
    reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [issue("P1-R2-1")] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  assert.equal(await runTask(layer), 1);
  assert.ok(!probe.planner.prompts.includes(dropped));
  assert.deepEqual(await keptOf(probe, "P1-R1-1"), ["make two retry attempts"]);
});

test("(d) a response whose rejection validly reverses the correction takes no repair turn; the reversal pause is asked", async () => {
  const { layer, probe } = testLayer(tempRepo(), {
    answers: ["", "", "", ""],
    steps: [
      { output: { ...noQuestions, plan: plan("The call fails at once.", "Nothing is logged.") } },
      { output: round1 },
      { output: answer([["P1-R2-1", "rejected"]], [], plan("The call fails at once.", "Nothing is logged."), [["P1-R2-1", "P1-R1-1"]]) },
      // Issue #38: the investigation turn, then the response to the review that raises the reversal again.
      { output: answer([["P1-R2-1", "rejected"]], [], plan("The call fails at once.", "Nothing is logged."), [["P1-R2-1", "P1-R1-1"]]) },
      { output: answer([["P1-R2-1", "rejected"]], [], plan("The call fails at once.", "Nothing is logged."), [["P1-R2-1", "P1-R1-1"]]) },
    ],
    reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [issue("P1-R2-1")] }, { issues: [issue("P1-R2-1")] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  await runTask(layer);
  assert.ok(!probe.planner.prompts.includes(dropped));
  assert.ok(presentedQuestions(probe.ui).some((q) => q.origin.kind === "pause" && "pause" in q.origin && q.origin.pause === "reversal"), JSON.stringify(presentedQuestions(probe.ui).map((q) => q.origin)));
});

test("(e) a corrective reply that drops a recorded passage gets the repair turn too", async () => {
  const unchanged = answer([["P1-R2-1", "accepted"]], [["P1-R2-1", []]], plan("The call will retry twice.", "Nothing is logged."));
  const { layer, probe } = testLayer(tempRepo(), {
    steps: [
      { output: { ...noQuestions, plan: plan("The call fails at once.", "Nothing is logged.") } },
      { output: round1 },
      { output: unchanged }, // accepted with plan.json unchanged: the corrective turn follows
      { output: answer([["P1-R2-1", "accepted"]], [["P1-R2-1", []]], plan("The call is retried.", "We log each try.")) },
      { output: answer([["P1-R2-1", "accepted"]], [["P1-R2-1", []]], plan("The call will retry twice.", "We log each try.")) },
    ],
    reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [issue("P1-R2-1")] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  assert.equal(await runTask(layer), 1);
  assert.match(probe.planner.prompts[3] ?? "", /did not change during your response/);
  assert.equal(probe.planner.prompts[4], dropped);
});

test("(f) the question list: a correction in a question's context dropped by a later response is restored by the repair turn", async () => {
  const q = (id: string, context: string): S.QuestionEntry => entryOf({ id, context, question: `question ${id}?`, reason: "r", proposed_answers: [{ label: "A", description: "a" }, { label: "B", description: "b" }], default_answer: "A" });
  const list = (context: string, more: S.QuestionEntry[] = []) => [q("Q1", context), ...more];
  const respondQ = (d: Disposition[], passages: [string, string[]][], questions: S.QuestionEntry[]) => ({ ...respond(d), [S.CORRECTION_PASSAGES_FIELD]: passages.map(([id, ps]) => ({ id, passages: ps })), questions });
  const { layer, probe } = testLayer(tempRepo(), {
    answers: ["A", "A"],
    steps: [
      { output: { questions: list("The store is a file.") } },
      { output: respondQ([["Q-R1-1", "accepted"]], [["Q-R1-1", ["kept in memory"]]], list("The store is kept in memory.")) },
      { output: respondQ([["Q-R2-1", "accepted"]], [["Q-R2-1", []]], list("The store is a file.", [q("Q2", "c")])) },
      { output: respondQ([["Q-R2-1", "accepted"]], [["Q-R2-1", []]], list("The store is kept in memory.", [q("Q2", "c")])) },
    ],
    closings: [{ output: summaryReply("Q1: A") }],
    reviews: [{ issues: [issue("Q-R1-1")] }, { issues: [issue("Q-R2-1")] }, { issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  await runRefinement(layer);
  assert.equal(probe.planner.prompts[3], keptCorrectionsRepairPrompt([{ kind: "correctionMissing", id: "Q-R1-1", passage: "kept in memory" }], questionListTexts(list("The store is a file.", [q("Q2", "c")]))));
  assert.deepEqual(await keptOf(probe, "Q-R1-1", "questions"), ["kept in memory"]);
});

test("(g) the anchor survives a self-correction of the same id: a later response that drops it gets the repair turn", async () => {
  const selfCorrected = { ...answer([["P1-R2-1", "accepted"]], [["P1-R2-1", []]], plan("The call will retry twice, then stop.", "Nothing is logged.")), self_corrections: [{ id: "P1-R1-1", new_action: "plan_error", explanation: "stop after the second" }] };
  const { layer, probe } = testLayer(tempRepo(), {
    steps: [
      { output: { ...noQuestions, plan: plan("The call fails at once.", "Nothing is logged.") } },
      { output: round1 },
      { output: selfCorrected },
      { output: answer([["P1-R3-1", "accepted"]], [["P1-R3-1", []]], plan("The call is retried.", "We log each try.")) },
      { output: answer([["P1-R3-1", "accepted"]], [["P1-R3-1", []]], plan("The call will retry twice.", "We log each try.")) },
    ],
    reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [issue("P1-R2-1")] }, { issues: [issue("P1-R3-1")] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  await runTask(layer);
  assert.equal(probe.planner.prompts[4], dropped);
});

test("(h) a rejection whose reverses names its own id is no reversal: the drop gets the repair turn", async () => {
  const { layer, probe } = testLayer(tempRepo(), {
    steps: [
      { output: { ...noQuestions, plan: plan("The call fails at once.", "Nothing is logged.") } },
      { output: round1 },
      { output: answer([["P1-R1-1", "rejected"]], [], plan("The call fails at once.", "Nothing is logged."), [["P1-R1-1", "P1-R1-1"]]) },
      { output: answer([["P1-R1-1", "rejected"]], [], plan("The call will retry twice.", "Nothing is logged.")) },
    ],
    reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [issue("P1-R1-1")] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  await runTask(layer);
  assert.equal(probe.planner.prompts[3], dropped);
});

test("(i) a re-raised issue rejected with its correction reworded and restated keeps the new wording, which a later response keeps", async () => {
  const { layer, probe } = testLayer(tempRepo(), {
    steps: [
      { output: { ...noQuestions, plan: plan("The call fails at once.", "Nothing is logged.") } },
      { output: round1 },
      { output: answer([["P1-R1-1", "rejected"]], [["P1-R1-1", ["make two retry attempts"]]], plan("We make two retry attempts.", "Nothing is logged.")) },
      { output: answer([["P1-R3-1", "accepted"]], [["P1-R3-1", ["log each try"]]], plan("We make two retry attempts.", "We log each try.")) },
    ],
    reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [issue("P1-R1-1")] }, { issues: [issue("P1-R3-1")] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  await runTask(layer);
  assert.ok(!probe.planner.prompts.includes(dropped));
  assert.deepEqual(await keptOf(probe, "P1-R1-1"), ["make two retry attempts"]);
});

// Run #285's question list replayed: its list, its first reply (refused by the rules), then the replies given.
const replay285 = async (later: readonly unknown[]) => {
  const { layer, probe } = testLayer(tempRepo(), {
    mode: "refinement",
    steps: [{ output: { questions: questions285 } }, { output: reply1of285 }, ...later.map((output) => ({ output }))],
    reviews: [review285 as never, { issues: [] }],
  });
  const exit = await Effect.runPromiseExit(Effect.gen(function* () {
    yield* (yield* Store).init("task");
    return yield* prepareQuestionList("task", "onRequest");
  }).pipe(Effect.provide(layer)));
  return { exit, probe };
};

// Issue #286 (decision Q1): the check of kept corrections has a repair turn of its own beside the shared validation's,
// and its prompt names the closest text of the returned file for each passage not found.
// Issue #297: its plan counted run #285's own misquote 6 edits from the question's text, but it is 2 edits from the
// substring beginning inside "whole", so it is accepted (scenario (j2)), and (j) replays a farther misquote, beyond its
// allowance, to keep the repair turn.
test("(j) the replay of run #285: the rules' repair turn, then the kept-corrections repair naming the text with \"whole\", and no halt", async () => {
  const original = "the diff of the change (the list of every line the execution added or removed, kept in the file";
  const misquote = "the diff of a change (the list of each line the execution added or removed, kept in the file";
  const farther = { ...reply2of285, correction_passages: reply2of285.correction_passages.map((e) => ({ id: e.id, passages: e.passages.map((p) => (p === original ? misquote : p)) })) };
  const texts = questionListTexts(reply2of285.questions as unknown as readonly S.QuestionEntry[]);
  const named = closestText(misquote, texts);
  assert.equal(named.kind, "close");
  const exact = named.kind === "close" ? named.runs[0] : "";
  assert.match(exact, /whole diff of the change/);
  const repaired = { ...farther, correction_passages: farther.correction_passages.map((e) => ({ id: e.id, passages: e.passages.map((p) => (p === misquote ? exact : p)) })) };
  const { exit, probe } = await replay285([farther, repaired]);
  assert.ok(Exit.isSuccess(exit), Exit.isFailure(exit) ? Cause.pretty(exit.cause) : "");
  const expected = keptCorrectionsRepairPrompt([{ kind: "passageNotInReply", id: "Q-R1-3", passage: misquote }], texts);
  assert.ok(probe.planner.prompts.includes(expected), probe.planner.prompts.join("\n----\n").slice(-4000));
  assert.ok(expected.includes("the whole diff of the change"));
  assert.match(fs.readFileSync(path.join(probe.dir, "questions.json"), "utf8"), /whole diff of the change \(the list of every line/);
  assert.equal(fs.readdirSync(path.join(probe.dir, "invalid-replies")).length, 2);
});

test("(j2) run #285's own reply: its misquote, 2 characters from the question's text, is taken from the file with no repair turn", async () => {
  const original = "the diff of the change (the list of every line the execution added or removed, kept in the file";
  const kept = original.slice(2);
  const texts = questionListTexts(reply2of285.questions as unknown as readonly S.QuestionEntry[]);
  const exactRepair = { ...reply2of285, correction_passages: reply2of285.correction_passages.map((e) => ({ id: e.id, passages: e.passages.map((p) => (p === original ? kept : p)) })) };
  const { exit, probe } = await replay285([reply2of285, exactRepair]);
  const repair = keptCorrectionsRepairPrompt([{ kind: "passageNotInReply", id: "Q-R1-3", passage: original }], texts);
  assert.ok(!probe.planner.prompts.includes(repair));
  assert.ok(Exit.isSuccess(exit), Exit.isFailure(exit) ? Cause.pretty(exit.cause) : "");
  assert.equal(fs.readdirSync(path.join(probe.dir, "invalid-replies")).length, 1);
  const passages = (await keptOf(probe, "Q-R1-3", "questions")) ?? [];
  assert.ok(passages.includes(kept) && !passages.includes(original), JSON.stringify(passages));
  assert.ok(occursInTexts(kept, texts));
  assert.ok(fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8").includes(passageReplacedNote({ kind: "named", id: "Q-R1-3", named: original, kept, edits: 2 })));
});

const missingDisposition = (p: S.Plan) => answer([], [], p);

test("(k) a response refused for its round, whose repair drops a recorded passage, gets the kept-corrections repair and passes", async () => {
  const lost = answer([["P1-R2-1", "accepted"]], [["P1-R2-1", ["log each try"]]], plan("The call is retried.", "We log each try."));
  const good = answer([["P1-R2-1", "accepted"]], [["P1-R2-1", ["log each try"]]], plan("The call will retry twice.", "We log each try."));
  const { layer, probe } = testLayer(tempRepo(), {
    steps: [{ output: { ...noQuestions, plan: plan("The call fails at once.", "Nothing is logged.") } }, { output: round1 }, { output: missingDisposition(plan("The call is retried.", "We log each try.")) }, { output: lost }, { output: good }],
    reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [issue("P1-R2-1")] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  assert.equal(await runTask(layer), 1);
  assert.match(probe.planner.prompts[3] ?? "", /cannot accept it/);
  assert.notEqual(probe.planner.prompts[3], dropped);
  assert.equal(probe.planner.prompts[4], dropped);
});

test("(l) one reply takes all three repair turns, schema, round and kept corrections, then passes", async () => {
  const lost = answer([["P1-R2-1", "accepted"]], [["P1-R2-1", ["log each try"]]], plan("The call is retried.", "We log each try."));
  const good = answer([["P1-R2-1", "accepted"]], [["P1-R2-1", ["log each try"]]], plan("The call will retry twice.", "We log each try."));
  const { plan: _dropped, ...noPlan } = lost;
  const { layer, probe } = testLayer(tempRepo(), {
    steps: [{ output: { ...noQuestions, plan: plan("The call fails at once.", "Nothing is logged.") } }, { output: round1 }, { output: noPlan }, { output: missingDisposition(plan("The call is retried.", "We log each try.")) }, { output: lost }, { output: good }],
    reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [issue("P1-R2-1")] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  assert.equal(await runTask(layer), 1);
  assert.match(probe.planner.prompts[3] ?? "", /did not match/i);
  assert.match(probe.planner.prompts[4] ?? "", /cannot accept it/);
  assert.equal(probe.planner.prompts[5], dropped);
});

// Code review 1 of issue #286 (W1-R1-1): over a document of thousands of words the repair prompt is built without
// overflowing the stack, so the refused reply is recorded and gets the kept-corrections repair turn.
test("(m) a large plan: a dropped passage gets the repair turn naming the closest run, and the run ends without a halt", async () => {
  const ws = Array.from({ length: 29 }, (_, i) => `w${i}`).join(" ");
  // Issue #308: "freshly", not "fresh", so that the recorded passage lies beyond its allowance of character edits.
  const big = `${ws} freshly`;
  const field = Array.from({ length: 5000 }, (_, i) => `w${i % 30}`).join(" ");
  const { layer, probe } = testLayer(tempRepo(), {
    steps: [
      { output: { ...noQuestions, plan: plan("Start.", field) } },
      { output: answer([["P1-R1-1", "accepted"]], [["P1-R1-1", [big]]], plan(`Do ${big}.`, field)) },
      { output: answer([["P1-R2-1", "accepted"]], [["P1-R2-1", ["w0 w1"]]], plan(`Do ${ws}.`, field)) },
      // The repair restores the passage and keeps round 2's change, so plan.json differs from round 1's.
      { output: answer([["P1-R2-1", "accepted"]], [["P1-R2-1", ["w0 w1"]]], plan(`Do ${big} now.`, field)) },
    ],
    reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [issue("P1-R2-1")] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  let code: number | undefined;
  await assert.doesNotReject(async () => { code = await runTask(layer); });
  assert.equal(code, 1);
  assert.ok(fs.readdirSync(path.join(probe.dir, "invalid-replies")).length > 0);
  assert.ok(probe.planner.prompts[3]!.includes(JSON.stringify(ws)));
});

// Code review 1 of the run of 20 Dec 2026 of issue #267 (W1-R1-1): a long dropped passage over a long step still gets
// the repair turn naming the closest run; the time of the search is bounded by (11) of test/closestText.test.ts and the
// validation's test in test/keptCorrections.test.ts.
test("(n) a long dropped passage in a large plan: the repair turn names the closest run and the run ends without a halt", async () => {
  const { layer, probe } = testLayer(tempRepo(), {
    steps: [
      { output: { ...noQuestions, plan: plan("Start.", LONG_FIELD) } },
      { output: answer([["P1-R1-1", "accepted"]], [["P1-R1-1", [LONG_FAR_PASSAGE]]], plan(`Do ${LONG_FAR_PASSAGE}.`, LONG_FIELD)) },
      { output: answer([["P1-R2-1", "accepted"]], [["P1-R2-1", ["w0 w1"]]], plan("Do it.", LONG_FIELD)) },
      { output: answer([["P1-R2-1", "accepted"]], [["P1-R2-1", ["w0 w1"]]], plan(`Do ${LONG_FAR_PASSAGE} now.`, LONG_FIELD)) },
    ],
    reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [issue("P1-R2-1")] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  let code: number | undefined;
  await assert.doesNotReject(async () => { code = await runTask(layer); });
  assert.equal(code, 1);
  assert.ok(fs.readdirSync(path.join(probe.dir, "invalid-replies")).length > 0);
  assert.ok(probe.planner.prompts[3]!.includes(JSON.stringify(LONG_CLOSEST_RUN)));
});

// Issue #308: (n)'s first inputs, with LONG_PASSAGE recorded in round 1: round 2's plan holds LONG_FIELD alone, five
// character edits from the passage, within its allowance, so the plan's text is kept with no repair turn.
test("(n2) a long recorded passage within its allowance of a large plan is kept by the plan's text, with no repair turn", async () => {
  const { layer, probe } = testLayer(tempRepo(), {
    steps: [
      { output: { ...noQuestions, plan: plan("Start.", LONG_FIELD) } },
      { output: answer([["P1-R1-1", "accepted"]], [["P1-R1-1", [LONG_PASSAGE]]], plan(`Do ${LONG_PASSAGE}.`, LONG_FIELD)) },
      { output: answer([["P1-R2-1", "accepted"]], [["P1-R2-1", ["w0 w1"]]], plan("Do it.", LONG_FIELD)) },
      { output: answer([["P1-R2-1", "accepted"]], [["P1-R2-1", ["w0 w1"]]], plan(`Do ${LONG_PASSAGE} now.`, LONG_FIELD)) },
    ],
    reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [issue("P1-R2-1")] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  await assert.doesNotReject(async () => { await runTask(layer); });
  assert.ok(!probe.planner.prompts.some((p) => p.includes(CLOSEST_TEXT_SENTENCE)), "no repair turn");
  const text = fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8");
  assert.ok(!text.includes("CorrectionDropped"));
  const kept = await keptOf(probe, "P1-R1-1");
  assert.ok(kept !== null && kept.length === 1 && occursInTexts(kept[0]!, [LONG_FIELD]), JSON.stringify(kept)?.slice(0, 200));
  const near = nearPassage(LONG_PASSAGE, [LONG_FIELD]);
  assert.ok(near.kind === "near");
  assert.ok(text.includes(passageReplacedNote({ kind: "recorded", id: "P1-R1-1", recorded: LONG_PASSAGE, kept: near.text, edits: near.edits })));
});
