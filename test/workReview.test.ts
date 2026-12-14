import { NO_STEP_CHECKS } from "../src/schema.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect, Result } from "effect";
import { platformLayer } from "../src/platform.ts";
import { collectedLimitLine, limitNoProceedPrompt, execStopRevisionLine, planApplyDecisionsPrompt, withOffer, UNEXPLAINED_CHANGE_HEADING } from "../src/prompts.ts";
import type { RecordsChanged } from "../src/errors.ts";
import { readCheckpoint } from "../src/records.ts";
import { subjectHeading } from "../src/render.ts";
import type { ExecOutcome } from "../src/schema.ts";
import type { StoreShape } from "../src/services.ts";
import { finished, issue, respond, runFails, runTask, tempRepo, testLayer, presentedQuestions, presentedSubjects, TEST_ROOT, scriptedItem } from "./helpers.ts";
import { implementationRun } from "../src/run.ts";
import { refinementOf } from "../src/refinement.ts";

// Plan step 2.8: the work review after every execution phase (the task; decisions Q7, Q13, Q14, G-R1-1).
const noQuestions = { questions_for_user: [] };
const planWrite = (plan: string) => ({ output: noQuestions, plan });
const read = (dir: string, name: string): string => fs.readFileSync(path.join(dir, name), "utf8");
const json = (dir: string, name: string) => JSON.parse(read(dir, name));
const workLog = (dir: string) => json(dir, "work-review-log.json").entries as { id: string; round: number; phase: number; source: string; action: string; rationale: string }[];

/** Captures checkpoint.json when the next planning call begins; `verify` later decodes it against the records. */
const checkpointAtCall = (dir: () => string) => {
  let captured: string | null = null;
  return {
    onCall: () => {
      captured = fs.readFileSync(path.join(dir(), "checkpoint.json"), "utf8");
    },
    verify: async () => {
      assert.ok(captured !== null, "no checkpoint was captured");
      const file = path.join(dir(), "checkpoint.json");
      const later = fs.readFileSync(file, "utf8");
      fs.writeFileSync(file, captured);
      const checkpoint = await Effect.runPromise(readCheckpoint(dir()).pipe(Effect.provide(platformLayer)));
      fs.writeFileSync(file, later);
      return checkpoint;
    },
  };
};

/** A store whose saveResponse of a work review round changes the project afterwards (after planningCall's guard). */
const changeAfterResponse = (repo: string, change: (round: number) => void) => (store: StoreShape): StoreShape => ({
  ...store,
  saveResponse: (subject, round, response) =>
    store.saveResponse(subject, round, response).pipe(Effect.tap(() => Effect.sync(() => (typeof subject === "object" && "work" in subject ? change(round) : undefined)))),
});

test("(a, g, h) a finished execution and a converged work review finish the run", async () => {
  const { layer, probe } = testLayer(tempRepo(), { steps: [planWrite("v1")], reviews: [{ issues: [] }, { issues: [] }], execs: [finished] });
  assert.equal(await runTask(layer), 1);
  assert.deepEqual(json(probe.dir, "work-review-1/review-1.json"), { issues: [] });
  assert.equal(json(probe.dir, "work-review-1/round-1.json").kind, "no_response");
  assert.deepEqual([json(probe.dir, "checkpoint.json").subject, json(probe.dir, "checkpoint.json").stage], ["work-review-1", "reviewed"]);
  assert.match(read(probe.dir, "work-review-1/changes.diff"), /\+implemented/);
  assert.match(read(probe.dir, "conversation.md"), /## Work review 1, round 1/);
  assert.ok(probe.ui.notified.some((e) => e._tag === "PhaseBegan" && e.phase.kind === "work" && e.phase.n === 1));
  assert.match(probe.reviewer.prompts[1], /work-review-1\/changes\.diff/);
  assert.equal(probe.reviewer.phases, 2, "the work review has its own thread");
});

test("(b) an accepted work issue leads to planning 2, execution 2 and a second work review", async () => {
  const repo = tempRepo();
  const capture = checkpointAtCall(() => path.join(repo, "plan-review", TEST_ROOT));
  const { layer, probe } = testLayer(repo, {
    steps: [planWrite("v1"), { output: respond([["W1-R1-1", "accepted"]]) }, { ...planWrite("v2"), onCall: capture.onCall }],
    reviews: [{ issues: [] }, { issues: [issue("W1-R1-1")] }, { issues: [] }, { issues: [] }, { issues: [] }],
    execs: [finished, finished],
  });
  assert.equal(await runTask(layer), 2);
  assert.match(probe.planner.prompts[2], /Work review 1 ended after cycle 2/);
  assert.match(probe.planner.prompts[2], /work-review-1\/round-1\.json/);
  assert.ok(!probe.planner.prompts.includes(planApplyDecisionsPrompt(TEST_ROOT, NO_STEP_CHECKS)), "a work review applied decisions with a planning call");
  assert.deepEqual(workLog(probe.dir).map((e) => [e.id, e.action]), [["W1-R1-1", "accepted"]]);
  // Issue #31, Q7: the work review is not measured.
  assert.deepEqual(json(probe.dir, "work-review-log.json").entries.map((e: { file_change: unknown }) => e.file_change), [null]);
  // Issue #252: the review collects, and leaves after cycle 2, which raised nothing.
  assert.equal((await capture.verify())?.stage, "reviewed");
});

// Issue #117: the execution ran in a session of its own; the work response, in another of its own (issue #122), is given its report.
test("issue #117: the work response's prompt carries the summary the execution, in its own session, returned", async () => {
  const done: ExecOutcome = { ...finished, summary: "the scripted summary of execution 1", remainingWork: "nothing left" };
  const { layer, probe } = testLayer(tempRepo(), {
    steps: [planWrite("v1"), { output: respond([["W1-R1-1", "accepted"]]) }, planWrite("v2")],
    reviews: [{ issues: [] }, { issues: [issue("W1-R1-1")] }, { issues: [] }, { issues: [] }, { issues: [] }],
    execs: [done, finished],
  });
  assert.equal(await runTask(layer), 2);
  assert.notEqual(probe.planner.execSessions[0], "test-session");
  const response = probe.planner.prompts[1];
  assert.match(response, /work-review-1\/review-1\.json/);
  assert.ok(response.includes(done.summary), response);
  assert.ok(response.includes(done.remainingWork));
  assert.ok(response.includes("v1"), "the plan as the execution's end left it");
  const responseSession = [...probe.planner.history].find(([, prompts]) => prompts.includes(response))?.[0];
  assert.ok(responseSession !== undefined && responseSession !== "test-session" && !probe.planner.execSessions.includes(responseSession), "the response ran on a session of its own, not the execution's");
});

test("(b2) an accepted self-correction of an earlier work issue leaves for planning 2", async () => {
  const repo = tempRepo();
  const capture = checkpointAtCall(() => path.join(repo, "plan-review", TEST_ROOT));
  const self = { self_corrections: [{ id: "W1-R1-1", new_action: "accepted" as const, explanation: "the earlier issue is valid", concern: "c", remedy: "r", resolution: null }] };
  const { layer, probe } = testLayer(repo, {
    steps: [planWrite("v1"), { output: respond([["W1-R1-1", "rejected"]]) }, { output: respond([["W1-R2-1", "rejected"]], self) }, { ...planWrite("v2"), onCall: capture.onCall }],
    reviews: [{ issues: [] }, { issues: [issue("W1-R1-1")] }, { issues: [issue("W1-R2-1")] }, { issues: [] }, { issues: [] }, { issues: [] }],
    execs: [finished, finished],
  });
  assert.equal(await runTask(layer), 2);
  assert.ok(workLog(probe.dir).some((e) => e.source === "self_correction" && e.id === "W1-R1-1" && e.action === "accepted"));
  assert.equal((await capture.verify())?.stage, "reviewed");
});

test("(b3) changes.diff is rewritten for every round: an outside change, recorded and not asked (issue #208), is in round 2's file", async () => {
  const repo = tempRepo();
  const { layer, probe } = testLayer(repo, {
    steps: [planWrite("v1"), { output: respond([["W1-R1-1", "rejected"]]) }],
    reviews: [{ issues: [] }, { issues: [issue("W1-R1-1")] }, { issues: [] }],
    execs: [finished],
    // Committed, so that the commit check of issue #176 does not send the plan back; changes.diff is against the baseline tree.
    store: changeAfterResponse(repo, () => {
      fs.appendFileSync(path.join(repo, "a.txt"), "outside change\n");
      execFileSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "outside", "--", "a.txt"]);
    }),
  });
  assert.equal(await runTask(layer), 1);
  assert.deepEqual(probe.ui.asked, []);
  const conversation = read(probe.dir, "conversation.md");
  assert.ok(conversation.includes(`**${UNEXPLAINED_CHANGE_HEADING}**`), conversation);
  assert.match(conversation, /cycle 1: changes\.diff changed/);
  assert.match(read(probe.dir, "work-review-1/changes.diff"), /\+outside change/);
});

test("(c) exit (iii): a decision on a reraised work issue leaves for planning 2 with a valid decided checkpoint", async () => {
  const repo = tempRepo();
  const capture = checkpointAtCall(() => path.join(repo, "plan-review", TEST_ROOT));
  const { layer, probe } = testLayer(repo, {
    answers: [{ beside: "act on it" }],
    // Issue #38: the point is put to the developer after its investigation, when Codex raises it a third time.
    steps: [planWrite("v1"), { output: respond([["W1-R1-1", "rejected"]]) }, { output: respond([["W1-R1-1", "rejected"]]) }, { output: respond([["W1-R1-1", "rejected"]]) }, { ...planWrite("v2"), onCall: capture.onCall }],
    reviews: [{ issues: [] }, { issues: [issue("W1-R1-1")] }, { issues: [issue("W1-R1-1")] }, { issues: [issue("W1-R1-1")] }, { issues: [] }, { issues: [] }],
    execs: [finished, finished],
    config: { maxIdleRounds: 5 },
  });
  assert.equal(await runTask(layer), 2);
  assert.match(presentedSubjects(probe.ui)[0], /issue W1-R1-1, raised again/);
  assert.deepEqual(workLog(probe.dir).at(-1)?.action, "decided_by_user");
  assert.match(read(probe.dir, "user-decisions.md"), /act on it/);
  assert.equal((await capture.verify())?.stage, "decided");
});

// Issue #38: a second clarification first has its investigation turn; logged with its record, it is asked when Codex
// raises the point again, and the decision leaves as at a point raised again (exit iii).
test("(c1) a decision on a second clarification, asked after its investigation, leaves with the round logged and a valid decided checkpoint", async () => {
  const repo = tempRepo();
  const capture = checkpointAtCall(() => path.join(repo, "plan-review", TEST_ROOT));
  const { layer, probe } = testLayer(repo, {
    answers: [{ beside: "this is what I mean" }],
    // Issue #38: the second clarification has its investigation turn, and is put to the developer when Codex raises it again.
    steps: [planWrite("v1"), { output: respond([["W1-R1-1", "clarification_requested"]]) }, { output: respond([["W1-R1-1", "clarification_requested"]]) }, { output: respond([["W1-R1-1", "clarification_requested"]]) }, { output: respond([["W1-R1-1", "clarification_requested"]]) }, { ...planWrite("v2"), onCall: capture.onCall }],
    reviews: [{ issues: [] }, { issues: [issue("W1-R1-1")] }, { issues: [issue("W1-R1-1")] }, { issues: [issue("W1-R1-1")] }, { issues: [] }, { issues: [] }],
    execs: [finished, finished],
    config: { maxIdleRounds: 5 },
  });
  assert.equal(await runTask(layer), 2);
  const round2 = workLog(probe.dir).filter((e) => e.round === 2);
  assert.deepEqual(round2.map((e) => [e.source, e.action]), [["review", "clarification_requested"]]);
  const recorded = round2[0] as unknown as { investigations: readonly { pause: string }[] };
  assert.ok(recorded.investigations.some((i) => i.pause === "secondClarification"));
  assert.ok(workLog(probe.dir).some((e) => e.round === 3 && e.source === "user" && e.action === "decided_by_user"));
  assert.equal((await capture.verify())?.stage, "decided");
});

test("(c4) exit (ii), idle rounds: the decision leaves for planning 2; the log holds the round once and the decided checkpoint is valid", async () => {
  const repo = tempRepo();
  let resolve2 = () => {};
  const round2 = { promise: new Promise<void>((r) => (resolve2 = r)), resolve: () => resolve2() };
  const capture = checkpointAtCall(() => path.join(repo, "plan-review", TEST_ROOT));
  const { layer, probe } = testLayer(repo, {
    answers: [{ beside: "decide", when: () => round2.promise }],
    config: { maxIdleRounds: 1, maxRounds: 9 },
    steps: [planWrite("v1"), { output: respond([["W1-R1-1", "rejected"]]) }, { output: respond([["W1-R2-1", "rejected"]]) }, { ...planWrite("v2"), onCall: capture.onCall }],
    reviews: [{ issues: [] }, { issues: [issue("W1-R1-1")] }, { issues: [issue("W1-R2-1")], onCall: () => round2.resolve() }, { issues: [] }, { issues: [] }],
    execs: [finished, finished],
  });
  assert.equal(await runTask(layer), 2);
  assert.equal(workLog(probe.dir).filter((e) => e.id === "W1-R1-1" && e.source === "review").length, 1);
  assert.equal((await capture.verify())?.stage, "decided");
});

test("(d) an empty decision at the idle pause continues the work review", async () => {
  const { layer, probe } = testLayer(tempRepo(), {
    answers: [""],
    config: { maxIdleRounds: 1 },
    steps: [planWrite("v1"), { output: respond([["W1-R1-1", "rejected"]]) }],
    reviews: [{ issues: [] }, { issues: [issue("W1-R1-1")] }, { issues: [] }],
    execs: [finished],
  });
  assert.equal(await runTask(layer), 1);
  assert.equal(probe.reviewer.prompts.length, 3);
});

test("(e) issue #252: a work review at its round limit leaves for planning with no question, extending nothing", async () => {
  const { layer, probe } = testLayer(tempRepo(), {
    config: { maxRounds: 1, maxIdleRounds: 5 },
    steps: [planWrite("v1"), { output: respond([["W1-R1-1", "rejected"]]) }, planWrite("v2")],
    reviews: [{ issues: [] }, { issues: [issue("W1-R1-1")] }, { issues: [] }, { issues: [] }],
    execs: [finished, finished],
  });
  assert.equal(await runTask(layer), 2);
  assert.ok(!probe.ui.asked.includes(withOffer(limitNoProceedPrompt)), "no limit question");
  assert.ok(read(probe.dir, "conversation.md").includes(collectedLimitLine("Work review 1", 1)));
});

test("(f) a Codex turn of the work review that changes the project halts with ProjectChanged", async () => {
  const { layer } = testLayer(tempRepo(), { steps: [planWrite("v1")], reviews: [{ issues: [] }, { issues: [], touchProject: true }], execs: [finished] });
  await runFails(layer, "ProjectChanged");
});

test("(f2) a Codex turn that edits only changes.diff halts with ReviewedFileChanged", async () => {
  const { layer } = testLayer(tempRepo(), { steps: [planWrite("v1")], reviews: [{ issues: [] }, { issues: [], editRecord: "work-review-1/changes.diff" }], execs: [finished] });
  await runFails(layer, "ReviewedFileChanged", /changes\.diff/);
});

test("(f3) the same edit during a repair turn halts the same way", async () => {
  const { layer } = testLayer(tempRepo(), {
    steps: [planWrite("v1")],
    reviews: [{ issues: [] }, { issues: [], raw: "not a review" }, { issues: [], editRecord: "work-review-1/changes.diff" }],
    execs: [finished],
  });
  await runFails(layer, "ReviewedFileChanged", /changes\.diff/);
});

const stop = (status: ExecOutcome["status"], userInput: string | null): ExecOutcome => ({ status, summary: "partial", question: "Which database?", remainingWork: "the rest", userInput, checks: [], testFirst: [] });

test("(i) a needs_input stop is recorded, then the work review runs and converges, then planning 2; the run does not finish there", async () => {
  const { layer, probe } = testLayer(tempRepo(), {
    steps: [planWrite("v1"), planWrite("v2")],
    reviews: [{ issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }],
    execs: [stop("needs_input", "PostgreSQL"), finished],
  });
  assert.equal(await runTask(layer), 2);
  assert.match(read(probe.dir, "user-decisions.md"), /stop in execution phase 1 \(needs_input\)[\s\S]*PostgreSQL/);
  assert.match(probe.reviewer.prompts[1], /work-review-1\/changes\.diff/);
  assert.match(probe.planner.prompts[1], /user's input for this stop/);
  assert.match(probe.planner.prompts[1], /Work review 1 found no issue in the work so far/);
});

test("(j) an aborted execution asks nothing: the work review runs, then planning 2 from Claude Code's account (issue #181, Q6)", async () => {
  const { layer, probe } = testLayer(tempRepo(), {
    steps: [planWrite("v1"), planWrite("v2")],
    reviews: [{ issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }],
    execs: [stop("aborted", null), finished],
  });
  assert.equal(await runTask(layer), 2);
  assert.deepEqual(probe.ui.asked, []);
  assert.equal(probe.reviewer.prompts.length, 4);
  assert.ok(!fs.existsSync(path.join(probe.dir, "user-decisions.md")) || !/stop in execution phase 1/.test(read(probe.dir, "user-decisions.md")));
  const line = execStopRevisionLine("Implementation 1", "aborted");
  assert.ok(probe.ui.said.includes(line), probe.ui.said.join("\n"));
  assert.ok(read(probe.dir, "conversation.md").includes(line));
  assert.match(probe.planner.prompts[1], /status aborted, and the user was not asked/);
  assert.match(probe.planner.prompts[1], /Summary: partial/);
  assert.match(probe.planner.prompts[1], /What it needed: Which database\?/);
  assert.doesNotMatch(probe.planner.prompts[1], /user's input for this stop/);
});

test("(k) a stop and a work review that leaves with revise: planning 2's prompt names both", async () => {
  const { layer, probe } = testLayer(tempRepo(), {
    steps: [planWrite("v1"), { output: respond([["W1-R1-1", "accepted"]]) }, planWrite("v2")],
    reviews: [{ issues: [] }, { issues: [issue("W1-R1-1")] }, { issues: [] }, { issues: [] }, { issues: [] }],
    execs: [stop("needs_input", "PostgreSQL"), finished],
  });
  assert.equal(await runTask(layer), 2);
  assert.match(probe.planner.prompts[2], /user's input for this stop/);
  assert.match(probe.planner.prompts[2], /Work review 1 ended after cycle 2/);
});

// Stage A (finding 1 of docs/gui-review.md): a work response is read-only. The hook denies the edit (test/claude.test.ts);
// these detection tests bypass the hook deliberately and show that the program halts on the change it finds.
const rejectingResponse = (step: object = {}) => ({ output: respond([["W1-R1-1", "rejected"]]), ...step });
const workResponseRun = (step: object, extraReviews: object[] = []) =>
  testLayer(tempRepo(), { steps: [planWrite("v1"), rejectingResponse(step)], reviews: [{ issues: [] }, { issues: [issue("W1-R1-1")] }, ...extraReviews] as never, execs: [finished] });

test("(A) a work response and its repair turn are read-only calls; the plan's calls keep their records capability", async () => {
  const { layer, probe } = testLayer(tempRepo(), {
    steps: [planWrite("v1"), { output: { not: "a response" } }, rejectingResponse()],
    reviews: [{ issues: [] }, { issues: [issue("W1-R1-1")] }, { issues: [] }],
    execs: [finished],
  });
  assert.equal(await runTask(layer), 1);
  assert.deepEqual(probe.planner.capabilities, ["records", "readOnly", "readOnly"]);
});

for (const [label, file, content] of [
  ["plan.md", "plan.md", "a replacement plan"],
  ["requirements.md", "requirements.md", "new requirements"],
  ["changes.diff", "work-review-1/changes.diff", "a forged diff"],
  ["checkpoint.json", "checkpoint.json", "{}"],
  ["a new file", "notes/new.md", "n"],
  ["a deleted record", "work-review-1/review-1.json", null],
] as const) {
  test(`(A) a work response that changes ${label} halts the run with RecordsChanged`, async () => {
    const { layer } = workResponseRun({ editRecord: { file, content } });
    const error = await runFails(layer, "RecordsChanged", new RegExp(file.replace(/[.]/g, "\\.")), /work response/);
    assert.equal((error as RecordsChanged).call, "workResponse");
  });
}

test("(A) a plan response that writes under plan-review/ is not a read-only call and passes", async () => {
  const { layer } = testLayer(tempRepo(), {
    steps: [planWrite("v1"), { output: respond([["P1-R1-1", "accepted"]]), plan: "v2", editRecord: { file: "notes.md", content: "v2" } }],
    reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  assert.equal(await runTask(layer), 1);
});

test("(A) the program's own writes during a read-only call do not halt it: usage.jsonl and the invalid reply before a repair", async () => {
  const { layer } = testLayer(tempRepo(), {
    steps: [planWrite("v1"), { output: { not: "a response" }, usage: true }, rejectingResponse({ usage: true })],
    reviews: [{ issues: [] }, { issues: [issue("W1-R1-1")] }, { issues: [] }],
    execs: [finished],
  });
  assert.equal(await runTask(layer), 1);
});

test("(A, Q1) the work response of round 2 receives the round-2 review, the round-1 log entry and the current changes.diff", async () => {
  const { layer, probe } = testLayer(tempRepo(), {
    steps: [planWrite("v1"), rejectingResponse(), { output: respond([["W1-R2-1", "rejected"]]) }],
    reviews: [{ issues: [] }, { issues: [issue("W1-R1-1", "first problem")] }, { issues: [issue("W1-R2-1", "second problem")] }, { issues: [] }],
    execs: [finished],
    answers: [""],
  });
  assert.equal(await runTask(layer), 1);
  const prompt = probe.planner.prompts[2];
  assert.ok(prompt.includes("second problem"), "the round-2 review");
  assert.ok(prompt.includes("rationale W1-R1-1"), "the round-1 log entry");
  assert.ok(prompt.includes(read(probe.dir, "work-review-1/changes.diff")), "the current changes.diff");
  assert.match(prompt, /\+implemented/);
});

// W1-R1-1: behaviour 12 names the two halts separately; a project change during a read-only response is ProjectChanged.
test("(A) a work response that changes the project halts the run with ProjectChanged, not RecordsChanged", async () => {
  const { layer } = workResponseRun({ touchProject: true });
  await runFails(layer, "ProjectChanged");
});

// Issue #26 (plan step S19): the work review's Codex turn and its read-only response are retried; the guards hold their
// baselines across the attempts, and the records guard accounts for the program's own writes through the journal.
import * as prompts from "../src/prompts.ts";
import type { Config } from "../src/schema.ts";

const fault = "stream disconnected before completion";
const quick: Partial<Config> = { maxTransportRetries: 1, transportRetryDelaySeconds: 0.01 };
const duringBackoff = (effect: () => void) => (s: StoreShape): StoreShape => ({
  ...s,
  converse: (markdown) => s.converse(markdown).pipe(Effect.tap(() => Effect.sync(() => (markdown.includes("connection lost, retry") ? effect() : undefined)))),
});
const conversation = (repo: string) => path.join(repo, "plan-review", TEST_ROOT, "conversation.md");

test("(d, #26) changes.diff edited during the exhaustion pause, then Retry again: ReviewedFileChanged, and no further turn", async () => {
  const repo = tempRepo();
  const { layer, probe } = testLayer(repo, {
    steps: [planWrite("v1")],
    reviews: [{ issues: [] }, { issues: [], fault }, { issues: [], fault }, { issues: [] }],
    execs: [finished],
    // Issue #243: the exhaustion's question is beside further tries; Retry again answered there after the edit.
    answers: [{ beside: prompts.TRANSPORT_ANSWERS.retry, when: async () => fs.appendFileSync(path.join(repo, "plan-review", TEST_ROOT, "work-review-1", "changes.diff"), "forged\n") }],
    config: quick,
  });
  await runFails(layer, "ReviewedFileChanged");
  assert.equal(probe.reviewer.prompts.length, 3);
});

test("(g, #26) a read-only work response that faults is retried and succeeds, though the retry line was written meanwhile", async () => {
  const { layer, probe } = testLayer(tempRepo(), {
    steps: [planWrite("v1"), rejectingResponse({ fault }), rejectingResponse()],
    reviews: [{ issues: [] }, { issues: [issue("W1-R1-1")] }, { issues: [] }],
    execs: [finished],
    config: quick,
  });
  assert.equal(await runTask(layer), 1);
  assert.deepEqual(probe.planner.capabilities, ["records", "readOnly", "readOnly"]);
});

test("(h, #26) a read-only work response whose retries are exhausted, then Retry again answered beside further tries: it succeeds", async () => {
  // Issue #243: the exhaustion's question is beside further tries, without Help me decide.
  const { layer, probe } = testLayer(tempRepo(), {
    steps: [planWrite("v1"), rejectingResponse({ fault }), rejectingResponse({ fault }), rejectingResponse()],
    reviews: [{ issues: [] }, { issues: [issue("W1-R1-1")] }, { issues: [] }, { issues: [] }, { issues: [] }],
    execs: [finished],
    answers: [{ beside: prompts.TRANSPORT_ANSWERS.retry }],
    config: quick,
  });
  assert.equal(await runTask(layer), 1);
  assert.ok(!fs.existsSync(path.join(probe.dir, "decision-1")));
  assert.ok(probe.ui.notified.some((e) => e._tag === "QuestionPresented" && e.question.origin.kind === "transport"));
});

test("(i, #26) an external edit of conversation.md during the backoff, after the retry line: RecordsChanged", async () => {
  const repo = tempRepo();
  const { layer, probe } = testLayer(repo, {
    steps: [planWrite("v1"), rejectingResponse({ fault }), rejectingResponse()],
    reviews: [{ issues: [] }, { issues: [issue("W1-R1-1")] }, { issues: [] }],
    execs: [finished],
    config: quick,
    store: duringBackoff(() => fs.appendFileSync(conversation(repo), "an outside edit\n")),
  });
  await runFails(layer, "RecordsChanged", /conversation\.md/);
  assert.equal(probe.planner.prompts.length, 2);
});

test("(j, #26) an external edit of conversation.md during the exhaustion pause, before the answer is appended: RecordsChanged", async () => {
  const repo = tempRepo();
  const { layer, probe } = testLayer(repo, {
    steps: [planWrite("v1"), rejectingResponse({ fault }), rejectingResponse({ fault }), rejectingResponse()],
    reviews: [{ issues: [] }, { issues: [issue("W1-R1-1")] }, { issues: [] }],
    execs: [finished],
    // Issue #243: the exhaustion's question is beside further tries; Retry again answered there after the edit.
    answers: [{ beside: prompts.TRANSPORT_ANSWERS.retry, when: async () => fs.appendFileSync(conversation(repo), "an outside edit\n") }],
    config: quick,
  });
  await runFails(layer, "RecordsChanged", /conversation\.md/);
  assert.equal(probe.planner.prompts.length, 3);
});

// Issue #122 (G-R1-1): the work response, in a session of its own that can read no file, is given the task, the
// requirements the run wrote and the user's decisions in its prompt.
test("issue #122: the work response's prompt carries the task, the run's requirements and a decision taken at a stop", async () => {
  const task = "The scripted task of item 1";
  const requirements = Result.getOrThrow(refinementOf("# Requirements\n\nThe confirmed requirement R1."));
  const { layer, probe } = testLayer(tempRepo(), {
    steps: [planWrite("v1"), { output: respond([["W1-R1-1", "accepted"]]) }, planWrite("v2")],
    reviews: [{ issues: [] }, { issues: [issue("W1-R1-1")] }, { issues: [] }, { issues: [] }, { issues: [] }],
    execs: [stop("needs_input", "PostgreSQL"), finished],
  });
  assert.deepEqual(await Effect.runPromise(implementationRun(task, scriptedItem.id, requirements, NO_STEP_CHECKS).pipe(Effect.provide(layer))), { _tag: "Finished", phases: 2 });
  const response = probe.planner.prompts[1];
  assert.match(response, /work-review-1\/review-1\.json/);
  assert.ok(response.includes(task), "the task");
  assert.ok(response.includes("The confirmed requirement R1."), "the requirements");
  assert.ok(response.includes("PostgreSQL"), "the decision taken at the stop");
});

// Issue #122: the signature that identified the halts of issues #117 and #122, pinned. A work response that fails
// permanently leaves the review recorded, the round without a response, and no work-review section in conversation.md.
for (const [failure, tag] of [[{ callFailed: "Claude Code returned an error result" }, "ClaudeCallFailed"], [{ sessionTooLong: "Prompt is too long" }, "ClaudeSessionTooLong"]] as const) {
  test(`issue #122: a work response failing with ${tag} leaves round 1 without a response and no work-review section`, async () => {
    const { layer, probe } = testLayer(tempRepo(), {
      // Issue #285 (decision Q1): a response refused as too long is made once more by path; that try refused too halts.
      steps: [planWrite("v1"), failure, ...("sessionTooLong" in failure ? [failure] : [])],
      reviews: [{ issues: [] }, { issues: [issue("W1-R1-1")] }],
      execs: [finished],
    });
    await runFails(layer, tag);
    assert.deepEqual(json(probe.dir, "work-review-1/review-1.json"), { issues: [issue("W1-R1-1")] });
    assert.equal(json(probe.dir, "work-review-1/round-1.json").kind, "no_response");
    const checkpoint = json(probe.dir, "checkpoint.json");
    assert.deepEqual([checkpoint.subject, checkpoint.phase, checkpoint.round, checkpoint.stage], ["work-review-1", 1, 1, "reviewed"]);
    const conversation = read(probe.dir, "conversation.md");
    assert.ok(!conversation.includes(`## ${subjectHeading({ work: 1 })}`), "a work-review section was written");
    assert.ok(conversation.includes(`## ${subjectHeading({ plan: 1 })}`), "the planning phase's section is there");
  });
}

// Issue #285 (requirement 2): each code-review response starts a new session, so its prompt alone carries everything
// its answer needs: the task, the requirements, the user's decisions, the review, the log entries, the diff, the
// execution's report and the plan.
test("issue #285: workRespondPrompt is self-contained", () => {
  const records = { changes: "diff --git a/x b/x\n+the changed line", requirements: "# Requirements\n\nR1 holds.", decisions: "## Decision\n\nPostgreSQL" };
  const review = { issues: [{ ...issue("W1-R2-1", "the problem raised now"), evidence: "e" }] } as never;
  const log = [{ id: "W1-R1-1", phase: 1, round: 1, source: "review", severity: "major", location: "s", problem: "the problem logged earlier", evidence: "e", action: "rejected", rationale: "the rationale logged", duplicate_of: null, reverses: null, reviewer_position: null, planner_position: null, resolution: null, investigations: [], superseded: false, task_dispute: false, work_effects: null, kept_passages: [], file_change: null }] as never;
  const execution = { outcome: { ...finished, summary: "the execution's summary", remainingWork: "nothing left" }, plan: "# Plan\n\n1. S1 (done): the scripted step\n" };
  const text = prompts.workRespondPrompt(TEST_ROOT, 1, 2, { review, log, records }, execution, "The task text of item 1");
  for (const part of ["The task text of item 1", records.requirements, records.decisions, records.changes, "the problem raised now", "the problem logged earlier", "the rationale logged", "the execution's summary", execution.plan]) assert.ok(text.includes(part), part);
});
