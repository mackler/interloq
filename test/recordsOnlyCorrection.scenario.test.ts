// Issue #267: a code review whose every accepted correction both agents state changes only the execution's report
// amends the report and goes on as after a review with no counted issue: the final commands, the commit check and the
// run's end, with one planning phase and one execution phase. Any correction stated `work` re-plans as before.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { EVENT_WAIT_MS } from "./testTimeout.ts";
import { Effect } from "effect";
import type { CollectedIssue } from "../src/correctionScope.ts";
import { program } from "../src/program.ts";
import * as prompts from "../src/prompts.ts";
import type { QuestionOrigin } from "../src/question.ts";
import type { IssueId } from "../src/round.ts";
import { RUNS_DIR, type RunRoot } from "../src/artifacts.ts";
import * as S from "../src/schema.ts";
import type { SuiteResult } from "../src/suite.ts";
import { fakeTrackerOf, finished, issue, respond, scriptedItem, scriptedStart, type TestOptions, tempRepo, testWiring } from "./helpers.ts";

const noQuestions = { questions_for_user: [] };
const passed: SuiteResult = { _tag: "Passed", output: "all passed\n", ms: 1 };
const config = { suiteCommand: "script/test --all", endToEndCommand: "script/e2e --all" };
const read = (dir: string, name: string): string => fs.readFileSync(path.join(dir, name), "utf8");
const exists = (dir: string, name: string): boolean => fs.existsSync(path.join(dir, name));
const report: S.ExecOutcome = { ...finished, summary: "the navigation rail is labeled", testFirst: [{ step: "S1", tests: [{ test: "rail.test.ts", observed: "expected the name Notes" }], refactor: "nothing needed it" }] };
const ID = "W1-R1-1-1";
const AMENDED = "The name after selection was not recorded: the probe and its output were deleted in S3.";
// Issue #287: major, since a code review counts a minor issue only in its first cycle and these tests concern how later
// cycles end for other reasons; with countMinor true a minor issue counted as a major one does before issue #287.
const scoped = (id: string, scope: S.CorrectionScope) => ({ ...issue(id), severity: "major" as const, location: "S1", [S.CORRECTION_SCOPE_FIELD]: scope });
const disposition = (id: string, scope: S.CorrectionScope, action: S.Disposition["action"] = "partially_accepted") =>
  ({ id, action, rationale: `the report omits it (${id})`, duplicate_of: "", reverses: "", [S.CORRECTION_SCOPE_FIELD]: scope }) as never;
const response = (...dispositions: readonly never[]) => ({ output: respond([], { dispositions }) });
const amendment = (...ids: readonly string[]) => ({ output: { amendments: ids.map((id) => ({ id, text: AMENDED })) } });
const collected = (id: string, round: number, scope: S.CorrectionScope = "records"): CollectedIssue => ({ id: id as IssueId, round, scope, made: null, withoutReview: false });
/** The program over the scripted wiring; aborting `stop` interrupts it, so a case that ends or times out leaves nothing running (W2-R1-S9-3). */
const runProgram = (options: TestOptions, stop?: AbortSignal) => {
  const { wiring, probe } = testWiring(tempRepo(), { tracker: fakeTrackerOf([scriptedItem]), config, suite: [passed, passed, passed, passed], execs: [report, finished], execScripts: [{ reports: [["S1", "started"], ["S1", "done"]] }, {}], ...options });
  return { probe, code: Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project, "implementation"), wiring)), stop === undefined ? undefined : { signal: stop }) };
};
/** The end of a run's records, for an exit-code assertion's message: the last 3,000 characters of its conversation.md, which end with a halt's or a defect's record, then the last ten lines it said (suite run 1 of issue #269). */
const endedWith = (probe: ReturnType<typeof runProgram>["probe"]): string =>
  `${exists(probe.dir, "conversation.md") ? read(probe.dir, "conversation.md").slice(-3000) : "(no conversation.md)"}\n--- last lines said ---\n${probe.ui.said.slice(-10).join("\n")}`;
const rootOf = (dir: string): RunRoot => `${RUNS_DIR}/${path.basename(dir)}` as RunRoot;
/** S23 (W2-R2-S16-1): what the step part's follow-up review found written: the report's amendment and the batch's record. */
type AtReview = { amendment: unknown; record: S.InPlaceCorrectionFile | null };
const atReviewOf = (dir: string | null, n: number): AtReview => ({
  amendment: dir !== null && exists(dir, "execution-1/report-amendment.json") ? JSON.parse(read(dir, "execution-1/report-amendment.json")) : null,
  record: dir !== null && exists(dir, `work-review-1/in-place-${n}.json`) ? JSON.parse(read(dir, `work-review-1/in-place-${n}.json`)) : null,
});
const phasesBegun = (notified: readonly { _tag: string }[]) => notified.flatMap((e) => (e._tag === "PhaseBegan" ? [(e as unknown as { phase: { kind: string } }).phase.kind] : []));

test("case 1, the run of item #139: a report-only correction is amended, the final commands run, and the run ends 0 with one planning and one execution phase", async () => {
  // The report as the execution phase saved it, read right after its first save, so a later rewrite is not taken for it (W1-R1-S2-1).
  const saved: { text: string | null } = { text: null };
  const { probe, code } = runProgram({
    steps: [{ output: noQuestions, plan: "v1" }, response(disposition(ID, "records")), amendment(ID)],
    // Issue #269: cycle 3 reviews the amendment.
    reviews: [{ issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }],
    partReviews: { "stage-1": [{ issues: [scoped(ID, "records")] }, { issues: [] }, { issues: [] }] },
    store: (store) => ({ ...store, saveExecution: (phase, outcome) => Effect.tap(store.saveExecution(phase, outcome), () => Effect.sync(() => (saved.text ??= read(probe.dir, "execution-1/result.json")))) }),
  });
  assert.equal(await code, 0);
  assert.ok(saved.text !== null, "the execution phase saved its report");
  assert.equal(read(probe.dir, "execution-1/result.json"), saved.text, "result.json is unchanged byte for byte at the run's end");
  const foreseen = (probe.ui.notified.filter((e) => e._tag === "PhasesForeseen").at(-1) as unknown as { phases: { kind: string }[] }).phases.map((p) => p.kind);
  assert.deepEqual(foreseen.filter((k) => k === "planning" || k === "execution"), ["planning", "execution"], "the last forecast foresees one planning and one execution phase");
  assert.ok(!exists(probe.dir, "planning-2"), "no planning phase 2");
  assert.ok(!exists(probe.dir, "execution-2"), "no execution phase 2");
  assert.deepEqual(phasesBegun(probe.ui.notified).filter((k) => k === "planning" || k === "execution"), ["planning", "execution"]);
  const amendmentFile = JSON.parse(read(probe.dir, "execution-1/report-amendment.json"));
  assert.deepEqual(amendmentFile, { version: 2, phase: 1, review: 1, amendments: [{ id: ID, round: 1, text: AMENDED }] });
  const prompt = [...probe.planner.history.entries()].flatMap(([session, sent]) => sent.filter((p) => p.includes("by an amendment of that report")).map((p) => [session, p, sent] as const));
  assert.equal(prompt.length, 1, "one amendment call");
  const [session, text, sent] = prompt[0]!;
  assert.notEqual(session, "test-session");
  // Issue #285: the responses each run on a session of their own, so the code review's session holds the amendment alone.
  assert.ok(!sent.some((p) => p.includes("contains a review of the work done in the project")), "in the work review's own session, apart from its responses");
  assert.ok(text.includes(report.summary) && text.includes("rail.test.ts") && text.includes("expected the name Notes"));
  assert.equal(probe.planner.capabilities.at(-1), "readOnly");
  const conversation = read(probe.dir, "conversation.md");
  assert.ok(conversation.includes(prompts.recordsAmendedLine("Work review 1", 2, [collected(ID, 1)])), conversation.slice(-2000));
  assert.ok(conversation.includes(prompts.reportAmendmentMarkdown([{ id: ID, round: 1, text: AMENDED }])));
  assert.ok(!conversation.includes("returns to planning"));
  // Issue #269: cycle 3 reviewed the amendment, after it was written, and the loop converged there.
  // Issue #273: cycle 3, after a batch of records alone, calls the whole-work request alone.
  assert.equal(probe.reviewer.partPrompts.length, 2, "the step's part in cycles 1 and 2 alone");
  assert.ok(exists(probe.dir, "work-review-1/in-place-2.json"), "the amendment's batch has its record");
  assert.ok(probe.reviewer.prompts.at(-1)!.includes("in-place-2.json") && !probe.reviewer.partPrompts[1]!.includes("in-place-2.json"), "cycle 3's whole-work prompt carries the batch's note");
  assert.ok(conversation.indexOf(prompts.reportAmendmentMarkdown([{ id: ID, round: 1, text: AMENDED }])) < conversation.indexOf(prompts.madeInPlaceConvergedLine("Work review 1", 3, [{ ...collected(ID, 1), made: 2 }])), conversation.slice(-2000));
  assert.deepEqual(probe.suite.runs.map((r) => r.command), [config.suiteCommand, config.endToEndCommand]);
  assert.ok(exists(probe.dir, "suite-1.log") && exists(probe.dir, "suite-2.log"));
  assert.equal((await Effect.runPromise(probe.tracker!.items)).find((i) => i.id === scriptedItem.id)?.state, "implemented");
});

const replans = (probe: ReturnType<typeof runProgram>["probe"]) => {
  assert.ok(exists(probe.dir, "planning-2"), "planning phase 2");
  assert.ok(!exists(probe.dir, "execution-1/report-amendment.json"), "no amendment");
  assert.ok(![...probe.planner.history.values()].flat().some((p) => p.includes("by an amendment of that report")), "no amendment call");
};

test("case 2, a mixed review: a second correction stated work re-plans with both, the leave line naming each with its cycle", async () => {
  const { probe, code } = runProgram({
    steps: [{ output: noQuestions, plan: "v1" }, response(disposition(ID, "records"), disposition("W1-R1-1-2", "work")), { output: noQuestions }],
    reviews: [{ issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }],
    partReviews: { "stage-1": [{ issues: [scoped(ID, "records"), scoped("W1-R1-1-2", "work")] }, { issues: [] }, { issues: [] }] },
  });
  assert.equal(await code, 0, endedWith(probe));
  replans(probe);
  assert.ok(read(probe.dir, "conversation.md").includes(prompts.collectedLeaveLine("Work review 1", 2, [collected(ID, 1), collected("W1-R1-1-2", 1, "work")])));
});

test("case 3, a scope disagreement: Codex states records and Claude Code work, and the run re-plans", async () => {
  const { probe, code } = runProgram({
    steps: [{ output: noQuestions, plan: "v1" }, response(disposition(ID, "work")), { output: noQuestions }],
    reviews: [{ issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }],
    partReviews: { "stage-1": [{ issues: [scoped(ID, "records")] }, { issues: [] }, { issues: [] }] },
  });
  assert.equal(await code, 0, endedWith(probe));
  replans(probe);
});

test("case 4, a promoted id: accepted records in cycle 1 and work in cycle 2, then nothing in cycle 3, re-plans", async () => {
  const { probe, code } = runProgram({
    steps: [{ output: noQuestions, plan: "v1" }, response(disposition(ID, "records")), response(disposition(ID, "work", "accepted")), { output: noQuestions }],
    reviews: [{ issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }],
    partReviews: { "stage-1": [{ issues: [scoped(ID, "records")] }, { issues: [scoped(ID, "work")] }, { issues: [] }, { issues: [] }] },
  });
  assert.equal(await code, 0, endedWith(probe));
  replans(probe);
});

test("case 5, the amendment's validation: a reply missing the id is repaired; a second failure halts with RecordsAmendmentInvalid", async () => {
  const repaired = runProgram({
    steps: [{ output: noQuestions, plan: "v1" }, response(disposition(ID, "records")), { output: { amendments: [] } }, amendment(ID)],
    reviews: [{ issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }],
    partReviews: { "stage-1": [{ issues: [scoped(ID, "records")] }, { issues: [] }, { issues: [] }] },
  });
  assert.equal(await repaired.code, 0);
  assert.ok(exists(repaired.probe.dir, "execution-1/report-amendment.json"));
  assert.equal(repaired.probe.reviewer.partPrompts.length, 2, "cycle 3 reviews the amendment by the whole-work request alone (issue #273)");
  const halted = runProgram({
    steps: [{ output: noQuestions, plan: "v1" }, response(disposition(ID, "records")), { output: { amendments: [] } }, { output: { amendments: [] } }],
    reviews: [{ issues: [] }, { issues: [] }, { issues: [] }],
    partReviews: { "stage-1": [{ issues: [scoped(ID, "records")] }, { issues: [] }] },
  });
  assert.equal(await halted.code, 1);
  const conversation = read(halted.probe.dir, "conversation.md");
  assert.ok(conversation.includes(prompts.recordsAmendmentInvalidText([{ kind: "missing", id: ID }])), conversation.slice(-1500));
  assert.ok(!exists(halted.probe.dir, "planning-2"));
});

// Issue #267, S9 (W1-R1-1): a correction withdrawn by Claude Code's rejected self-correction in a later cycle, whose
// question is opened beside the review; the answers are read before any amendment.
const Z = "W1-R2-1-1";
const withdrawing = () => ({ output: respond([], { dispositions: [disposition(Z, "records", "rejected")], self_corrections: [{ id: ID, new_action: "rejected", explanation: "the report already says it", concern: "c", remedy: "m", resolution: null }] as never }) });
const withdrawalScript = (answers: TestOptions["answers"], after: readonly never[] = [], laterReviews = 0): TestOptions => ({
  steps: [{ output: noQuestions, plan: "v1" }, response(disposition(ID, "records")), withdrawing(), withdrawing(), ...after],
  reviews: Array.from({ length: 4 + laterReviews }, () => ({ issues: [] })),
  partReviews: { "stage-1": [{ issues: [scoped(ID, "records")] }, { issues: [scoped(Z, "records")] }, { issues: [] }, ...Array.from({ length: laterReviews }, () => ({ issues: [] }))] },
  answers,
});
/**
 * Settles with the first defined value `check` gives, checked every 20 ms; rejects naming `what` when `ms` (EVENT_WAIT_MS
 * unless its own deadline is under test) has passed or
 * `stop` aborts. Its deadline is a timer of its own, independent of `check`: a check still pending at the deadline does
 * not hold the poll, and a result that arrives after the poll settled is ignored. It clears its timers and its listener
 * on every exit, so it schedules nothing after it settles (W2-R1-S9-3, W4-R1-S24-2).
 */
const pollUntil = <A>(check: () => A | undefined | Promise<A | undefined>, what: string, stop: AbortSignal, ms = EVENT_WAIT_MS): Promise<A> =>
  new Promise<A>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const end = (settle: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      clearTimeout(timer);
      stop.removeEventListener("abort", onAbort);
      settle();
    };
    const onAbort = (): void => end(() => reject(new Error(`stopped before ${what}`)));
    const deadline = setTimeout(() => end(() => reject(new Error(`timed out after ${ms} ms: ${what}`))), ms);
    const tick = async (): Promise<void> => {
      let value: A | undefined;
      try { value = await check(); } catch (e) { end(() => reject(e)); return; }
      if (settled) return;
      if (value !== undefined) end(() => resolve(value));
      else timer = setTimeout(() => void tick(), 20);
    };
    if (stop.aborted) { onAbort(); return; }
    stop.addEventListener("abort", onAbort, { once: true });
    void tick();
  });
/** `promise`, or a rejection naming `what` after `ms` (EVENT_WAIT_MS unless its own deadline is under test) or when `stop` aborts; its timer is cleared as soon as either side settles. */
const bounded = <A>(promise: Promise<A>, what: string, stop: AbortSignal, ms = EVENT_WAIT_MS): Promise<A> =>
  new Promise<A>((resolve, reject) => {
    let settled = false;
    const end = (settle: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      stop.removeEventListener("abort", onAbort);
      settle();
    };
    const onAbort = (): void => end(() => reject(new Error(`stopped before ${what}`)));
    const timer = setTimeout(() => end(() => reject(new Error(`timed out after ${ms} ms: ${what}`))), ms);
    if (stop.aborted) { onAbort(); return; }
    stop.addEventListener("abort", onAbort, { once: true });
    promise.then((a) => end(() => resolve(a)), (e: unknown) => end(() => reject(e)));
  });
/** The handler of an inner wait's failure: it records the error and stops the program at once, so the case reports it promptly (W2-R1-S9-3). */
const failAndStop = (failures: unknown[], stop: AbortController) => (e: unknown): void => {
  failures.push(e);
  stop.abort();
};
const workLoopFinished = (probe: { ui: { notified: readonly { _tag: string }[] } } | null): true | undefined =>
  (probe?.ui.notified ?? []).some((e) => e._tag === "LoopFinished" && JSON.stringify((e as { subject?: unknown }).subject) === JSON.stringify({ work: 1 })) ? true : undefined;
/** Whether a presented question's origin is the disputed self-correction pause of `id`, the withdrawal's question. */
const isWithdrawalOf = (origin: QuestionOrigin, id: string): boolean => origin.kind === "pause" && origin.pause === "disputedSelfCorrection" && origin.id === id;
const amendmentAsked = (probe: ReturnType<typeof runProgram>["probe"]): boolean => [...probe.planner.history.values()].flat().some((p) => p.includes("by an amendment of that report"));

test("case 6, a withdrawal answered for Claude Code's position: no amendment, the withdrawn line, one planning and one execution phase", async () => {
  const stop = new AbortController();
  try {
    // The amendment reply is scripted so that a defective run writes the amendment rather than halting for want of a step.
    const { probe, code } = runProgram(withdrawalScript([{ beside: "2" }], [amendment(ID) as never]), stop.signal);
    assert.equal(await bounded(code, "the run's end", stop.signal), 0);
    assert.ok(!exists(probe.dir, "execution-1/report-amendment.json"), "no amendment");
    assert.ok(read(probe.dir, "conversation.md").includes(prompts.correctionsWithdrawnLine("Work review 1", [collected(ID, 1)])));
    assert.ok(!exists(probe.dir, "planning-2"));
    assert.deepEqual(phasesBegun(probe.ui.notified).filter((k) => k === "planning" || k === "execution"), ["planning", "execution"]);
  } finally {
    stop.abort();
  }
});

test("case 7, the withdrawal answered for Codex's position at the final boundary: no amendment call, a planning phase 2", async () => {
  const stop = new AbortController();
  try {
    const { probe, code } = runProgram(withdrawalScript([{ beside: "1" }], [{ output: noQuestions } as never], 3), stop.signal);
    // A defective run dies at a planning step it was not scripted for; the amendment's assertion comes first.
    const ended = await bounded(code, "the run's end", stop.signal).catch(() => -1);
    assert.ok(!amendmentAsked(probe), "no amendment call");
    assert.equal(ended, 0);
    assert.ok(!exists(probe.dir, "execution-1/report-amendment.json"));
    assert.ok(exists(probe.dir, "planning-2"));
  } finally {
    stop.abort();
  }
});

test("case 8, the withdrawal unanswered when the loop ends and answered for Codex's position after it: no amendment naming the id, and the run revises", async () => {
  // The late answer waits for the work review's LoopFinished, a signal independent of the withdrawn line under test. Every
  // wait is bounded and the case's controller stops the polls and the program when it ends, so a run that never ends the
  // loop fails promptly and leaves nothing running (W2-R1-S9-3).
  const stop = new AbortController();
  const ref: { probe: ReturnType<typeof runProgram>["probe"] | null } = { probe: null };
  const failures: unknown[] = [];
  let answered: () => void = () => {};
  const given = new Promise<void>((r) => (answered = r));
  try {
    const script = withdrawalScript([{ beside: "1", when: async () => { try { await pollUntil(() => workLoopFinished(ref.probe), "the work review's LoopFinished", stop.signal); } catch (e) { failAndStop(failures, stop)(e); } finally { answered(); } } }], [{ output: noQuestions } as never], 3);
    const gate = async (): Promise<void> => {
      try { await bounded(given, "the late answer", stop.signal); } catch (e) { failAndStop(failures, stop)(e); }
      await new Promise((r) => setTimeout(r, 200));
    };
    const { probe, code } = runProgram({ ...script, suite: [{ gate, result: passed }, passed, passed, passed, passed, passed] }, stop.signal);
    ref.probe = probe;
    const ended = await bounded(code, "the run's end", stop.signal).catch(() => -1);
    assert.deepEqual(failures.map(String), []);
    assert.ok(read(probe.dir, "conversation.md").includes(prompts.correctionsWithdrawnLine("Work review 1", [collected(ID, 1)])), "the withdrawn line");
    assert.ok(![...probe.planner.history.values()].flat().some((p) => p.includes("by an amendment of that report") && p.includes(ID)), "no amendment call names the id");
    assert.equal(ended, 0);
    assert.ok(!exists(probe.dir, "execution-1/report-amendment.json") || !read(probe.dir, "execution-1/report-amendment.json").includes(ID), "no amendment names the id");
    assert.ok(exists(probe.dir, "planning-2"), "the run revises");
  } finally {
    stop.abort();
    answered();
  }
});

// Issue #267, S10 (W1-R1-S3-1, W1-R1-S3-2): the amendment call reads the report through the Store and every entry of each id.
const amendmentPrompts = (probe: ReturnType<typeof runProgram>["probe"]): readonly string[] => [...probe.planner.history.values()].flat().filter((p) => p.includes("by an amendment of that report"));

test("case 9, the amendment call reads the report the Store loads, not the one the execution phase held", async () => {
  const stop = new AbortController();
  try {
    const MARKER = "MARKER-OF-THE-SAVED-REPORT";
    const { probe, code } = runProgram({
      steps: [{ output: noQuestions, plan: "v1" }, response(disposition(ID, "records")), amendment(ID)],
      reviews: [{ issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }],
      partReviews: { "stage-1": [{ issues: [scoped(ID, "records")] }, { issues: [] }, { issues: [] }] },
      store: (store) => ({ ...store, loadExecution: (phase: number) => Effect.map(store.loadExecution(phase), (o) => ({ ...o, summary: `${o.summary} ${MARKER}` })) }),
    }, stop.signal);
    assert.equal(await bounded(code, "the run's end", stop.signal), 0);
    const [prompt] = amendmentPrompts(probe);
    assert.ok(prompt?.includes(MARKER), "the prompt carries the report as the Store loads it");
    assert.equal(probe.reviewer.partPrompts.length, 2, "cycle 3 reviews the amendment by the whole-work request alone (issue #273)");
  } finally {
    stop.abort();
  }
});

test("case 10, an id accepted in part in cycle 1, raised again and rejected in cycle 2: the prompt carries both entries and the amendment names cycle 1", async () => {
  const stop = new AbortController();
  try {
    const CYCLE_1 = "the report omits the name after selection";
    const CYCLE_2 = "nothing further is missing from the report";
    const { probe, code } = runProgram({
      steps: [
        { output: noQuestions, plan: "v1" },
        response({ ...(disposition(ID, "records") as object), rationale: CYCLE_1 } as never),
        response({ ...(disposition(ID, "records", "rejected") as object), rationale: CYCLE_2 } as never),
        amendment(ID),
      ],
      reviews: [{ issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }],
      partReviews: { "stage-1": [{ issues: [scoped(ID, "records")] }, { issues: [scoped(ID, "records")] }, { issues: [] }, { issues: [] }] },
    }, stop.signal);
    assert.equal(await bounded(code, "the run's end", stop.signal), 0);
    const [prompt] = amendmentPrompts(probe);
    assert.ok(prompt?.includes(CYCLE_1), "cycle 1's entry is in the prompt");
    assert.ok(prompt?.includes(CYCLE_2), "cycle 2's entry is in the prompt");
    assert.deepEqual(JSON.parse(read(probe.dir, "execution-1/report-amendment.json")).amendments, [{ id: ID, round: 1, text: AMENDED }]);
    const conversation = read(probe.dir, "conversation.md");
    assert.ok(conversation.includes(prompts.reportAmendmentMarkdown([{ id: ID, round: 1, text: AMENDED }])));
    assert.ok(conversation.includes(prompts.recordsAmendedLine("Work review 1", 3, [collected(ID, 1)])), conversation.slice(-1500));
    assert.equal(probe.reviewer.partPrompts.length, 3, "cycle 4 reviews the amendment by the whole-work request alone (issue #273)");
  } finally {
    stop.abort();
  }
});

// Issue #267, S17 (W2-R1-S9-1): a withdrawal whose question opens in a cycle before the final review, answered there.

test("case 13, a withdrawal answered for Claude Code's position in cycle 3, before the final review: recorded before cycle 4, the other correction amended", async () => {
  const stop = new AbortController();
  const failures: unknown[] = [];
  try {
    const B = "W1-R3-1-1";
    const ref0: { probe: ReturnType<typeof runProgram>["probe"] | null } = { probe: null };
    // The answer is given only once A's withdrawal question is presented (W3-R1-S17-1).
    const withdrawalPresented = (): number | undefined => {
      const shown = (ref0.probe?.ui.notified ?? []).find((e) => e._tag === "QuestionPresented" && isWithdrawalOf(e.question.origin, ID));
      return shown?._tag === "QuestionPresented" ? shown.question.number : undefined;
    };
    // The gate as it was started, so the case awaits its outcome even where the run ends without the answer.
    const gated: { wait: Promise<unknown> | null } = { wait: null };
    const when = async (): Promise<void> => {
      try {
        await (gated.wait = pollUntil(withdrawalPresented, "the presentation of the withdrawal question", stop.signal));
      } catch (e) {
        failAndStop(failures, stop)(e);
        throw e;
      }
    };
    const atCycle4: { log: string | null } = { log: null };
    const atCycle5: { seen: AtReview | null } = { seen: null };
    const ref: { dir: () => string | null } = { dir: () => null };
    const { probe, code } = runProgram({
      steps: [{ output: noQuestions, plan: "v1" }, response(disposition(ID, "records")), withdrawing(), withdrawing(), response(disposition(B, "records")), amendment(B)],
      // The investigation turn of cycle 2 is reviewed by the whole-work request again, so five whole-work reviews in all.
      // Issue #273: cycle 5 follows a batch of records alone, so its whole-work review is the one that finds the batch's record.
      reviews: Array.from({ length: 6 }, () => ({ issues: [], onCall: () => { const at = atReviewOf(ref.dir(), 4); if (at.record !== null) atCycle5.seen ??= at; } })),
      partReviews: { "stage-1": [{ issues: [scoped(ID, "records")] }, { issues: [scoped(Z, "records")] }, { issues: [scoped(B, "records")] }, { issues: [], onCall: () => { const dir = ref.dir(); atCycle4.log ??= dir !== null && exists(dir, "work-review-log.json") ? read(dir, "work-review-log.json") : ""; } }] },
      answers: [{ beside: "2", when }],
    }, stop.signal);
    ref.dir = () => probe.dir;
    ref0.probe = probe;
    const ended = await bounded(code, "the run's end", stop.signal).catch((e: unknown) => e);
    // Whether the gate failed first: its failAndStop recorded the failure and aborted the run before the outer wait settled.
    const causedBy = failures.slice();
    // Stop the program, and a gate still polling, before awaiting the gate (W6-R1-S24-1).
    stop.abort();
    await gated.wait?.catch(() => {});
    if (causedBy.length === 0 && typeof ended !== "number") throw ended;
    assert.deepEqual(failures.map(String), []);
    assert.equal(ended, 0, ended === 0 ? "" : read(probe.dir, "conversation.md").slice(-3000));
    const number = withdrawalPresented();
    const take = probe.ui.takes.find((t) => t.text === "2");
    assert.ok(number !== undefined && take !== undefined, "the withdrawal question was presented and answered");
    const presentedAt = probe.ui.order.indexOf(`presented ${number}`);
    const takenAt = probe.ui.order.indexOf(`taken ${take.prompt}`);
    assert.ok(presentedAt !== -1 && presentedAt < takenAt, `the question is presented before its answer is taken: ${JSON.stringify(probe.ui.order)}`);
    assert.ok(atCycle4.log !== null, "cycle 4's review was called");
    const userEntries = (JSON.parse(atCycle4.log!).entries as { source: string; id: string }[]).filter((e) => e.source === "user" && e.id === ID);
    assert.equal(userEntries.length, 1, "the developer's decision on the withdrawn id is in the log before cycle 4's review");
    const amended = JSON.parse(read(probe.dir, "execution-1/report-amendment.json"));
    assert.deepEqual(amended.amendments, [{ id: B, round: 3, text: AMENDED }]);
    assert.ok(!JSON.stringify(amended).includes(ID));
    const conversation = read(probe.dir, "conversation.md");
    assert.ok(conversation.includes(prompts.correctionsWithdrawnLine("Work review 1", [collected(ID, 1)])), conversation.slice(-2000));
    assert.ok(conversation.includes(prompts.recordsAmendedLine("Work review 1", 4, [collected(B, 3)])), conversation.slice(-2000));
    assert.ok(!exists(probe.dir, "planning-2"));
    assert.deepEqual(phasesBegun(probe.ui.notified).filter((k) => k === "planning" || k === "execution"), ["planning", "execution"]);
    // S16 (W1-R1-S3-4): the step part's cycle 5 reviews the amendment of B, written at cycle 4's end.
    assert.equal(probe.reviewer.partPrompts.length, 4, "the step part's cycles 1 to 4; cycle 5 follows a batch of records alone (issue #273)");
    // S23 (W2-R2-S16-1): when cycle 5 reviews, the amendment of B and its batch's record are written, and its prompt carries that record's note.
    const seen5 = atCycle5.seen;
    assert.ok(seen5 !== null && seen5.record !== null, "the batch's record exists when cycle 5 reviews");
    assert.deepEqual((seen5.amendment as { amendments: unknown }).amendments, [{ id: B, round: 3, text: AMENDED }]);
    assert.ok(probe.reviewer.prompts.at(-1)!.includes(prompts.inPlaceReviewText(seen5.record, rootOf(probe.dir))), "cycle 5's whole-work prompt carries the amendment's note");
    assert.deepEqual([probe.reviewer.prompts.length, probe.reviewer.partReviews["stage-1"]!.length], [6, 0], "every scripted review consumed");
  } finally {
    stop.abort();
  }
});

// Issue #267, S20 (W2-R2-S9-1), and issue #269: an answer to the loop's own idle question given while the amendment is
// written is accepted, since the next cycle reviews the amendment, and read at that cycle's boundary; one given after the
// loop has converged is not kept, as an answer after the loop's end is not.
test("case 11, an answer to the review's idle question given while the amendment is written is accepted and leaves for planning; one given after the loop converged is not kept", async () => {
  {
    const stop = new AbortController();
    const failures: unknown[] = [];
    let inFlight: () => void = () => {};
    const amending = new Promise<void>((r) => (inFlight = r));
    const ref: { probe: ReturnType<typeof runProgram>["probe"] | null } = { probe: null };
    try {
      const gate = async (): Promise<void> => {
        inFlight();
        try { await pollUntil(() => ((ref.probe?.ui.takes ?? []).some((t) => t.text === "1") ? true : undefined), "the idle answer's take", stop.signal); } catch (e) { failAndStop(failures, stop)(e); }
      };
      const { probe, code } = runProgram({
        config: { ...config, maxIdleRounds: 1 },
        steps: [{ output: noQuestions, plan: "v1" }, response(disposition(ID, "records")), response(disposition(Z, "records", "rejected")), { ...amendment(ID), gate }, { output: noQuestions }],
        reviews: Array.from({ length: 8 }, () => ({ issues: [] })),
        partReviews: { "stage-1": [{ issues: [scoped(ID, "records")] }, { issues: [scoped(Z, "records")] }, { issues: [] }, { issues: [] }, { issues: [] }] },
        answers: [{ beside: "1", when: () => bounded(amending, "the amendment call", stop.signal).catch(failAndStop(failures, stop)) }],
      }, stop.signal);
      ref.probe = probe;
      const ended = await bounded(code, "the run's end", stop.signal).catch((e: unknown) => e);
      assert.deepEqual(failures.map(String), []);
      assert.deepEqual(probe.ui.takes.filter((t) => t.text === "1").map((t) => t.taken), ["kept"], "the answer is accepted");
      assert.equal(ended, 0, ended === 0 ? "" : read(probe.dir, "conversation.md").slice(-3000));
      assert.ok(read(probe.dir, "conversation.md").includes("**User decision**"), "the decision is recorded");
      assert.deepEqual(JSON.parse(read(probe.dir, "execution-1/report-amendment.json")).amendments, [{ id: ID, round: 1, text: AMENDED }]);
      assert.ok(exists(probe.dir, "planning-2"), "the next cycle's boundary applies the decision, which leaves for planning");
    } finally {
      stop.abort();
      inFlight();
    }
  }
  {
    const stop = new AbortController();
    const failures: unknown[] = [];
    const ref: { probe: ReturnType<typeof runProgram>["probe"] | null } = { probe: null };
    let answered: () => void = () => {};
    const given = new Promise<void>((r) => (answered = r));
    try {
      const gate = async (): Promise<void> => {
        try { await bounded(given, "the late answer", stop.signal); } catch (e) { failAndStop(failures, stop)(e); }
        await new Promise((r) => setTimeout(r, 200));
      };
      const { probe, code } = runProgram({
        config: { ...config, maxIdleRounds: 1 },
        steps: [{ output: noQuestions, plan: "v1" }, response(disposition(ID, "records")), response(disposition(Z, "records", "rejected")), amendment(ID)],
        reviews: Array.from({ length: 5 }, () => ({ issues: [] })),
        partReviews: { "stage-1": [{ issues: [scoped(ID, "records")] }, { issues: [scoped(Z, "records")] }, { issues: [] }, { issues: [] }] },
        answers: [{ beside: "1", when: async () => { try { await pollUntil(() => workLoopFinished(ref.probe), "the work review's LoopFinished", stop.signal); } catch (e) { failAndStop(failures, stop)(e); } finally { answered(); } } }],
        suite: [{ gate, result: passed }, passed, passed, passed],
      }, stop.signal);
      ref.probe = probe;
      const ended = await bounded(code, "the run's end", stop.signal).catch((e: unknown) => e);
      assert.deepEqual(failures.map(String), []);
      assert.equal(ended, 0, ended === 0 ? "" : read(probe.dir, "conversation.md").slice(-3000));
      // The idle question is withdrawn when the loop ends, so the late answer is refused or never taken; never kept.
      assert.ok(probe.ui.takes.filter((t) => t.text === "1").every((t) => t.taken === "refused"), "the answer after the loop is not kept");
      assert.ok(!read(probe.dir, "conversation.md").includes("**User decision**"), "no decision recorded");
      assert.ok(!exists(probe.dir, "planning-2"));
      assert.deepEqual(phasesBegun(probe.ui.notified).filter((k) => k === "planning" || k === "execution"), ["planning", "execution"]);
    } finally {
      stop.abort();
      answered();
    }
  }
});

test("case 12, a dispute in the run's registry, unanswered when the loop amends and ends, answered after it for Codex's position: the run revises", async () => {
  const B = "W1-R1-1-2";
  const stop = new AbortController();
  const ref: { probe: ReturnType<typeof runProgram>["probe"] | null } = { probe: null };
  const failures: unknown[] = [];
  const atCycle4: { seen: AtReview | null } = { seen: null };
  let answered: () => void = () => {};
  const given = new Promise<void>((r) => (answered = r));
  try {
    const gate = async (): Promise<void> => {
      try { await bounded(given, "the late answer", stop.signal); } catch (e) { failAndStop(failures, stop)(e); }
      await new Promise((r) => setTimeout(r, 200));
    };
    const { probe, code } = runProgram({
      steps: [{ output: noQuestions, plan: "v1" }, response(disposition(ID, "records"), disposition(B, "records")), withdrawing(), withdrawing(), amendment(B), { output: noQuestions }],
      // Issue #273: cycle 4 follows a batch of records alone, so its whole-work review is the one that finds the batch's record.
      reviews: Array.from({ length: 7 }, () => ({ issues: [], onCall: () => { const at = atReviewOf(ref.probe?.dir ?? null, 3); if (at.record !== null) atCycle4.seen ??= at; } })),
      partReviews: { "stage-1": [{ issues: [scoped(ID, "records"), scoped(B, "records")] }, { issues: [scoped(Z, "records")] }, { issues: [] }, { issues: [] }] },
      answers: [{ beside: "1", when: async () => { try { await pollUntil(() => workLoopFinished(ref.probe), "the work review's LoopFinished", stop.signal); } catch (e) { failAndStop(failures, stop)(e); } finally { answered(); } } }],
      suite: [{ gate, result: passed }, passed, passed, passed, passed, passed],
    }, stop.signal);
    ref.probe = probe;
    const ended = await bounded(code, "the run's end", stop.signal).catch((e: unknown) => e);
    assert.deepEqual(failures.map(String), []);
    assert.ok(exists(probe.dir, "execution-1/report-amendment.json"), read(probe.dir, "conversation.md").slice(-5000));
    assert.deepEqual(JSON.parse(read(probe.dir, "execution-1/report-amendment.json")).amendments, [{ id: B, round: 1, text: AMENDED }], "the loop amended the correction still standing");
    assert.equal(ended, 0, ended === 0 ? "" : read(probe.dir, "conversation.md").slice(-3000));
    assert.ok(probe.ui.takes.some((t) => t.text === "1" && t.taken === "kept"), "the dispute's answer is kept after the loop");
    assert.ok(exists(probe.dir, "planning-2"), "the run revises");
    // S16 (W1-R1-S3-3): the step part's cycle 4 reviews the amendment of B, written at cycle 3's end, before the loop converges.
    assert.equal(probe.reviewer.partPrompts.length, 4, "the step part's cycles 1 to 3 of code review 1 and its cycle of code review 2; cycle 4 follows a batch of records alone (issue #273)");
    // S23 (W2-R2-S16-1): when cycle 4 reviews, the amendment of B and its batch's record are written, and its prompt carries that record's note.
    const seen4 = atCycle4.seen;
    assert.ok(seen4 !== null && seen4.record !== null, "the batch's record exists when cycle 4 reviews");
    assert.deepEqual((seen4.amendment as { amendments: unknown }).amendments, [{ id: B, round: 1, text: AMENDED }]);
    assert.ok(probe.reviewer.prompts.some((p) => p.includes(prompts.inPlaceReviewText(seen4.record!, rootOf(probe.dir)))), "cycle 4's whole-work prompt carries the amendment's note");
    assert.deepEqual([probe.reviewer.prompts.length, probe.reviewer.partReviews["stage-1"]!.length], [7, 0], "every scripted review consumed");
  } finally {
    stop.abort();
    answered();
  }
});

// Issue #267, S30 (W4-R1-S24-2): pollUntil's deadline holds whatever its check does.
test("pollUntil rejects at its deadline while an asynchronous check is pending, and ignores a late result", async () => {
  const a = new AbortController();
  try {
    const never = pollUntil(() => new Promise<true | undefined>(() => {}), "a check that never settles", a.signal, 20);
    await assert.rejects(bounded(never, "pollUntil's deadline", a.signal, 1_000), /timed out after 20 ms: a check that never settles/);
  } finally {
    a.abort();
  }
  const b = new AbortController();
  try {
    let calls = 0;
    const late = pollUntil(() => { calls += 1; return new Promise<true | undefined>((r) => setTimeout(() => r(true), 70)); }, "a late check", b.signal, 20);
    await assert.rejects(bounded(late, "pollUntil's deadline", b.signal, 1_000), /timed out after 20 ms: a late check/);
    const after = calls;
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(calls, after, "no further call of the check after the poll settled");
  } finally {
    b.abort();
  }
});
