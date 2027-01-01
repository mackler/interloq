// Issue #309: the state machine names, in the next review, the corrections the previous reply left without their
// recorded passages, and records the line before the round begins; a reversal, a restored passage and the developer's
// decision each leave a correction out.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Result } from "effect";
import { advance as advanceState, initialState as freshState, type ReviewCommand, type ReviewEvent, type ReviewSetup, type ReviewState, roundCheckOf, type Transition } from "../src/reviewState.ts";
import { validateReview, type ValidatedRound } from "../src/round.ts";
import * as S from "../src/schema.ts";
import type { LogEntry, PlannerResponse, Review } from "../src/schema.ts";
import * as prompts from "../src/prompts.ts";
import { issue, questionOf, respond } from "./helpers.ts";

const setup: ReviewSetup = { subject: { plan: 1 }, heading: "Planning phase 1", fileLabel: "plan.json", dirName: "planning-1", phase: 1, idNumber: 1, proceed: "proceed to execution with the plan as it is", hasAmend: false, onAcceptance: "continue", leaveOnDecision: false, onUnchanged: null, disputesSettledBy: "user", maxRounds: 5, maxIdleRounds: 2, countMinor: true };
type TestEvent =
  | Exclude<ReviewEvent, Readonly<{ kind: "ReviewDecoded" | "ResponseDecoded" | "CorrectionDecoded" }>>
  | Readonly<{ kind: "ReviewDecoded"; review: Review }>
  | Readonly<{ kind: "ResponseDecoded" | "CorrectionDecoded"; response: PlannerResponse; costUsd: number | null }>;
const complete = (s: ReviewState, e: TestEvent): ReviewEvent => {
  switch (e.kind) {
    case "ReviewDecoded":
      return { ...e, validated: Result.getOrThrow(validateReview(e.review)) };
    case "ResponseDecoded":
    case "CorrectionDecoded":
      return { ...e, round: Result.getOrThrow(roundCheckOf(s)(e.response)) as ValidatedRound };
    default:
      return e;
  }
};
const advance = (s: ReviewState, e: TestEvent): Transition => advanceState(s, complete(s, e));
const run = (first: Transition, ...events: TestEvent[]): Transition => events.reduce((t, e) => advance(t.state, e), first);
const begin = (log: LogEntry[], over: Partial<ReviewSetup> = {}): Transition =>
  advance({ ...freshState({ ...setup, ...over }, { maxRounds: 5, maxIdleRounds: 2, countMinor: true }), investigated: new Set(["A", "B"]) }, { kind: "Begin", hash: "h0", text: "a\n", log });
const kept = (id: string, passages: string[], action: "accepted" | "partially_accepted" = "accepted"): LogEntry =>
  ({ id: id as S.IssueId, phase: 1, round: 1, source: "review", severity: "major", location: "l", problem: "p", evidence: "e", action, rationale: "r", duplicate_of: null, reverses: null, reviewer_position: null, planner_position: null, resolution: null, investigations: [], superseded: false, file_change: null, task_dispute: false, work_effects: null, kept_passages: passages }) as LogEntry;
const replyOf = (dispositions: Parameters<typeof respond>[0], passages: [string, string[]][], reverses: [string, string][] = []): PlannerResponse => {
  const base = respond(dispositions);
  return { ...base, dispositions: base.dispositions.map((d) => ({ ...d, reverses: reverses.find(([by]) => by === d.id)?.[1] ?? "" })), [S.CORRECTION_PASSAGES_FIELD]: passages.map(([id, ps]) => ({ id, passages: ps })) } as PlannerResponse;
};
const answer = (...args: Parameters<typeof replyOf>): TestEvent => ({ kind: "ResponseDecoded", response: replyOf(...args), costUsd: 0.1 });
const last = (t: Transition): ReviewCommand => t.commands[t.commands.length - 1]!;
const callOf = (t: Transition) => {
  const c = last(t);
  assert.equal(c.kind, "CallReviewer", t.commands.map((x) => x.kind).join(","));
  return c as Extract<ReviewCommand, { kind: "CallReviewer" }>;
};
const mentions = (t: Transition) => t.commands.some((c) => (c.kind === "Say" && c.text.includes(prompts.UNVERIFIED_CORRECTIONS_HEADING)) || (c.kind === "Converse" && c.markdown.includes(prompts.UNVERIFIED_CORRECTIONS_HEADING)));
const baseline = [kept("A", ["retry twice"])];
const expected: prompts.UnverifiedCorrections = { fileLabel: "plan.json", heading: "Planning phase 1", round: 1, corrections: [{ id: "A", passages: ["retry twice"] }] };

test("an empty entry for a recorded correction is sent with the next review, its line recorded before RoundBegan", () => {
  const t = run(begin(baseline), { kind: "ReviewDecoded", review: { issues: [issue("B")] } }, answer([["B", "accepted"]], [["B", ["x"]], ["A", []]]), { kind: "FileObserved", hash: "h1", text: "b\n" });
  assert.deepEqual(callOf(t).unverified, expected);
  const line = prompts.unverifiedCorrectionsLine(expected);
  const sayAt = t.commands.findIndex((c) => c.kind === "Say" && c.text === `${prompts.UNVERIFIED_CORRECTIONS_HEADING} ${line}`);
  const converseAt = t.commands.findIndex((c) => c.kind === "Converse" && c.markdown === `**${prompts.UNVERIFIED_CORRECTIONS_HEADING}** ${line}\n\n`);
  const begunAt = t.commands.findIndex((c) => c.kind === "Notify" && c.event._tag === "RoundBegan");
  assert.ok(sayAt >= 0 && converseAt >= 0 && sayAt < begunAt && converseAt < begunAt, t.commands.map((c) => c.kind).join(","));
});

test("an entry that keeps the passage, and a reversal of the id, send nothing and record no line", () => {
  const keeps = run(begin(baseline), { kind: "ReviewDecoded", review: { issues: [issue("B")] } }, answer([["B", "accepted"]], [["B", ["x"]], ["A", ["retry twice"]]]), { kind: "FileObserved", hash: "h1", text: "b\n" });
  assert.equal(callOf(keeps).unverified, null);
  assert.ok(!mentions(keeps));
  const reversed = run(begin(baseline), { kind: "ReviewDecoded", review: { issues: [issue("B")] } }, answer([["B", "rejected"]], [["A", []]], [["B", "A"]]), { kind: "FileObserved", hash: "h1", text: "b\n" });
  const reviewers = reversed.commands.filter((c) => c.kind === "CallReviewer") as Extract<ReviewCommand, { kind: "CallReviewer" }>[];
  for (const c of reviewers) assert.equal(c.unverified, null);
  assert.ok(!mentions(reversed));
});

test("a corrective reply that restores the passage after a response that emptied it sends nothing: the final reply decides", () => {
  const measured = begin(baseline, { onUnchanged: "corrective" });
  const unchanged = run(measured, { kind: "ReviewDecoded", review: { issues: [issue("B")] } }, answer([["B", "accepted"]], [["B", []], ["A", []]]), { kind: "FileObserved", hash: "h0", text: "a\n" });
  assert.equal(last(unchanged).kind, "CallCorrective", unchanged.commands.map((c) => c.kind).join(","));
  const t = run(unchanged, { kind: "CorrectionDecoded", response: replyOf([["B", "accepted"]], [["B", []], ["A", ["retry twice"]]]), costUsd: 0.1 }, { kind: "FileObserved", hash: "h1", text: "b\n" });
  assert.equal(callOf(t).unverified, null);
  assert.ok(!mentions(t));
});

test("a developer's decision on the correction, read at the round's boundary, leaves it out", () => {
  // A correction accepted in part is raised again and rejected: a dispute opened beside the review, answered at its boundary.
  const steps: Transition[] = [begin([kept("A", ["retry twice"], "partially_accepted")])];
  for (const e of [{ kind: "ReviewDecoded", review: { issues: [issue("A")] } }, answer([["A", "rejected"]], [["A", []]]), { kind: "FileObserved", hash: "h1", text: "b\n" }] as TestEvent[]) steps.push(advance(steps.at(-1)!.state, e));
  const t = steps.at(-1)!;
  assert.equal(last(t).kind, "AwaitBoundary", t.commands.map((c) => c.kind).join(","));
  const dispute = steps.flatMap((x) => x.commands).find((c) => c.kind === "OpenBeside" && c.beside.question.kind === "dispute") as Extract<ReviewCommand, { kind: "OpenBeside" }> | undefined;
  assert.ok(dispute !== undefined);
  const answered = advance(t.state, { kind: "BoundaryReached", answers: [{ key: dispute.beside.key, text: "keep it" }] });
  assert.equal(last(answered).kind, "ApplyDecisions", answered.commands.map((c) => c.kind).join(","));
  const applied = advance(answered.state, { kind: "DecisionsApplied", appliedTexts: null } as TestEvent);
  const decided = applied.commands.some((c) => c.kind === "CallReviewer") ? applied : advance(applied.state, { kind: "FileObserved", hash: "h2", text: "c\n" });
  const reviewers = decided.commands.filter((c) => c.kind === "CallReviewer") as Extract<ReviewCommand, { kind: "CallReviewer" }>[];
  assert.ok(reviewers.length > 0, decided.commands.map((c) => c.kind).join(","));
  for (const c of reviewers) assert.equal(c.unverified, null);
  assert.ok(!mentions(decided));
});

// Issue #309 (S6): an application of the user's decisions that no longer holds a recorded passage clears the correction's
// kept_passages and names it in the next review; a later corrective or investigation reply may restore or withdraw it.
const question = questionOf({ context: "c", question: "Which way?", terms: [], options: [{ label: "One", description: "d1" }, { label: "Two", description: "d2" }] });
const withQuestion = (r: PlannerResponse): PlannerResponse => ({ ...r, questions_for_user: [question] });
const savedLogs = (ts: readonly Transition[]) => ts.flatMap((t) => t.commands.flatMap((c) => (c.kind === "SaveLog" ? [c.log] : [])));
const keptIn = (l: readonly LogEntry[], id: string) => {
  const e = l.filter((x) => x.id === id && !x.superseded).at(-1);
  return e === undefined || e.source === "user" ? null : e.kept_passages;
};
/** Steps events through, keeping every transition. */
const steps = (first: Transition, events: readonly TestEvent[]): Transition[] => events.reduce<Transition[]>((ts, e) => [...ts, advance(ts.at(-1)!.state, e)], [first]);
/** The pause path: a response with a question of Claude Code's, answered, applied with the given texts, then the file observed. */
const throughPause = (start: Transition, reply: PlannerResponse, appliedTexts: readonly string[] | null, after: readonly TestEvent[] = [{ kind: "FileObserved", hash: "h1", text: "b\n" }]) =>
  steps(start, [
    { kind: "ReviewDecoded", review: { issues: [issue("B")] } },
    { kind: "ResponseDecoded", response: withQuestion(reply), costUsd: 0.1 },
    { kind: "DecisionGiven", text: "One" },
    { kind: "DecisionsApplied", appliedTexts },
    ...after,
  ]);

test("(a) an application that drops a correction accepted earlier clears it in the saved log and names it in the next review", () => {
  const ts = throughPause(begin(baseline), replyOf([["B", "accepted"]], [["B", ["x"]]]), ["x is here"]);
  assert.equal(ts[3]!.commands.at(-1)?.kind, "ApplyDecisions", ts[3]!.commands.map((c) => c.kind).join(","));
  const saved = savedLogs(ts).at(-1)!;
  assert.deepEqual([keptIn(saved, "A"), keptIn(saved, "B")], [[], ["x"]]);
  const t = ts.at(-1)!;
  assert.deepEqual(callOf(t).unverified, expected);
  assert.ok(mentions(t));
});

test("(b) a correction newly accepted in this round and dropped by the application is cleared and named", () => {
  const ts = throughPause(begin(baseline), replyOf([["B", "accepted"]], [["B", ["x marks it"]]]), ["retry twice"]);
  assert.deepEqual(keptIn(savedLogs(ts).at(-1)!, "B"), []);
  assert.deepEqual(callOf(ts.at(-1)!).unverified, { ...expected, corrections: [{ id: "B", passages: ["x marks it"] }] });
});

test("(c) a correction restated in the response with a new passage the application holds is neither named nor cleared", () => {
  const ts = throughPause(begin(baseline), replyOf([["B", "accepted"]], [["B", ["x"]], ["A", ["two tries"]]]), ["two tries", "x"]);
  assert.deepEqual(keptIn(savedLogs(ts).at(-1)!, "A"), ["two tries"]);
  assert.equal(callOf(ts.at(-1)!).unverified, null);
});

/** The boundary path: A accepted in part is raised again and rejected, a dispute answered at the boundary and applied. */
const throughBeside = (log: LogEntry[], appliedTexts: readonly string[] | null) => {
  const ts = steps(begin(log), [{ kind: "ReviewDecoded", review: { issues: [issue("A")] } }, { kind: "ResponseDecoded", response: replyOf([["A", "rejected"]], [["A", ["retry twice"]]]), costUsd: 0.1 }, { kind: "FileObserved", hash: "h1", text: "b\n" }]);
  const dispute = ts.flatMap((x) => x.commands).find((c) => c.kind === "OpenBeside" && c.beside.question.kind === "dispute") as Extract<ReviewCommand, { kind: "OpenBeside" }>;
  return steps(ts.at(-1)!, [{ kind: "BoundaryReached", answers: [{ key: dispute.beside.key, text: "keep it" }] }, { kind: "DecisionsApplied", appliedTexts }, { kind: "FileObserved", hash: "h2", text: "c\n" }]);
};
const besideLog = [kept("A", ["retry twice"], "partially_accepted"), kept("C", ["keep me"])];

test("(d, e) an application at a boundary clears a dropped correction in a SaveLog before it observes, and the next review names it; the decided id is not named", () => {
  const ts = throughBeside(besideLog, ["nothing of either"]);
  const applied = ts.at(-2)!;
  const kinds = applied.commands.map((c) => c.kind);
  assert.ok(kinds.indexOf("SaveLog") >= 0 && kinds.indexOf("SaveLog") < kinds.indexOf("ObserveFile"), kinds.join(","));
  assert.deepEqual(keptIn(savedLogs([applied]).at(-1)!, "C"), []);
  const call = ts.flatMap((x) => x.commands).filter((c) => c.kind === "CallReviewer").at(-1) as Extract<ReviewCommand, { kind: "CallReviewer" }>;
  assert.deepEqual(call.unverified?.corrections, [{ id: "C", passages: ["keep me"] }]);
});

test("(f) an application with no texts, or with texts holding every passage, changes nothing of the log", () => {
  const none = throughPause(begin(baseline), replyOf([["B", "accepted"]], [["B", ["x"]]]), null);
  const all = throughPause(begin(baseline), replyOf([["B", "accepted"]], [["B", ["x"]]]), ["retry twice", "x"]);
  assert.deepEqual(savedLogs(none).at(-1), savedLogs(all).at(-1));
  assert.deepEqual([keptIn(savedLogs(none).at(-1)!, "A"), callOf(none.at(-1)!).unverified, callOf(all.at(-1)!).unverified], [["retry twice"], null, null]);
  const beside = throughBeside(besideLog, null);
  assert.deepEqual(keptIn(beside.at(-1)!.state.log, "C"), ["keep me"]);
});

test("(g) an id pending from an application and derived from the round is named once", () => {
  const ts = steps(begin(baseline), [{ kind: "ReviewDecoded", review: { issues: [issue("B")] } }, answer([["B", "accepted"]], [["B", ["x"]], ["A", []]])]);
  const pending: ReviewState = { ...ts.at(-1)!.state, unverified: [{ id: "A", passages: ["retry twice"] }] };
  const t = advance(pending, { kind: "FileObserved", hash: "h1", text: "b\n" });
  assert.deepEqual(callOf(t).unverified, expected);
  assert.deepEqual(t.state.unverified, []);
});

const measuredBegin = () => begin(baseline, { onUnchanged: "corrective" });
test("(h) a corrective reply that restores a correction the application dropped keeps its passage and names nothing", () => {
  const ts = throughPause(measuredBegin(), replyOf([["B", "accepted"]], [["B", ["x"]]]), ["retry twice"], [{ kind: "FileObserved", hash: "h0", text: "a\n" }]);
  assert.equal(ts.at(-1)!.commands.at(-1)?.kind, "CallCorrective", ts.at(-1)!.commands.map((c) => c.kind).join(","));
  const after = steps(ts.at(-1)!, [{ kind: "CorrectionDecoded", response: replyOf([["B", "accepted"]], [["B", ["x"]]]), costUsd: 0.1 }, { kind: "FileObserved", hash: "h1", text: "b\n" }]);
  assert.deepEqual(keptIn(savedLogs(after).at(-1)!, "B"), ["x"]);
  assert.equal(callOf(after.at(-1)!).unverified, null);
});

test("(i) a corrective reply that leaves it without passages keeps it cleared and names it with the passage the response recorded", () => {
  const ts = throughPause(measuredBegin(), replyOf([["B", "accepted"]], [["B", ["x"]]]), ["retry twice"], [{ kind: "FileObserved", hash: "h0", text: "a\n" }]);
  const after = steps(ts.at(-1)!, [{ kind: "CorrectionDecoded", response: replyOf([["B", "accepted"]], [["B", []]]), costUsd: 0.1 }, { kind: "FileObserved", hash: "h1", text: "b\n" }]);
  assert.deepEqual(keptIn(savedLogs(after).at(-1)!, "B"), []);
  assert.deepEqual(callOf(after.at(-1)!).unverified?.corrections, [{ id: "B", passages: ["x"] }]);
});

test("(j) a loss pending from a boundary's application is dropped by a corrective reply that restates it, kept by one that does not", () => {
  const correcting = steps(measuredBegin(), [{ kind: "ReviewDecoded", review: { issues: [issue("B")] } }, answer([["B", "accepted"]], [["B", []]]), { kind: "FileObserved", hash: "h0", text: "a\n" }]).at(-1)!;
  assert.equal(correcting.commands.at(-1)?.kind, "CallCorrective", correcting.commands.map((c) => c.kind).join(","));
  // The loss of D pending since an application at an earlier boundary; D is not in this round's judged baseline.
  const pending: ReviewState = { ...correcting.state, unverified: [{ id: "D", passages: ["d passage"] }] };
  const restated = steps({ state: pending, commands: [] }, [{ kind: "CorrectionDecoded", response: replyOf([["B", "accepted"]], [["B", []], ["D", ["d again"]]]), costUsd: 0.1 }, { kind: "FileObserved", hash: "h1", text: "b\n" }]);
  assert.equal(callOf(restated.at(-1)!).unverified, null);
  // No entry and no disposition for D, which is not judged: neither restored nor withdrawn.
  const left = steps({ state: pending, commands: [] }, [{ kind: "CorrectionDecoded", response: replyOf([["B", "accepted"]], [["B", []]]), costUsd: 0.1 }, { kind: "FileObserved", hash: "h1", text: "b\n" }]);
  assert.deepEqual(callOf(left.at(-1)!).unverified?.corrections, [{ id: "D", passages: ["d passage"] }]);
});
