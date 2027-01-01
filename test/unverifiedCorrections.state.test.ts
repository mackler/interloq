// Issue #309: the state machine names, in the next review, the corrections the previous reply left without their
// recorded passages, and records the line before the round begins; a reversal, a restored passage and the developer's
// decision each leave a correction out.
import assert from "node:assert/strict";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { Result } from "effect";
import { advance as advanceState, decidedStartLog, initialState as freshState, withDecisions, type ReviewCommand, type ReviewEvent, type ReviewSetup, type ReviewState, roundCheckOf, type Transition } from "../src/reviewState.ts";
import { validateReview, type ValidatedRound } from "../src/round.ts";
import * as S from "../src/schema.ts";
import type { LogEntry, PlannerResponse, Review } from "../src/schema.ts";
import * as prompts from "../src/prompts.ts";
import { keptBaselineOf, restatable } from "../src/keptCorrections.ts";
import { decisionsReference } from "./decisionsReference.ts";
import { issue, questionOf, respond } from "./helpers.ts";

const setup: ReviewSetup = { subject: { plan: 1 }, heading: "Planning phase 1", fileLabel: "plan.json", dirName: "planning-1", phase: 1, idNumber: 1, proceed: "proceed to execution with the plan as it is", hasAmend: false, onAcceptance: "continue", leaveOnDecision: false, onUnchanged: null, disputesSettledBy: "user", maxRounds: 5, maxIdleRounds: 2, countMinor: true };
type TestEvent =
  | Exclude<ReviewEvent, Readonly<{ kind: "ReviewDecoded" | "ResponseDecoded" | "CorrectionDecoded" | "InvestigationDecoded" }>>
  | Readonly<{ kind: "ReviewDecoded"; review: Review }>
  | Readonly<{ kind: "ResponseDecoded" | "CorrectionDecoded" | "InvestigationDecoded"; response: PlannerResponse; costUsd: number | null }>;
const complete = (s: ReviewState, e: TestEvent): ReviewEvent => {
  switch (e.kind) {
    case "ReviewDecoded":
      return { ...e, validated: Result.getOrThrow(validateReview(e.review)) };
    case "ResponseDecoded":
    case "CorrectionDecoded":
    case "InvestigationDecoded":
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
  // Code review 1 of issue #309 (W1-R1-2-5): the reversal's dispute opens beside the review, so the round ends at its
  // boundary; read with no answer, the next round begins, and exactly one review is asked for.
  const atBoundary = run(begin(baseline), { kind: "ReviewDecoded", review: { issues: [issue("B")] } }, answer([["B", "rejected"]], [["A", []]], [["B", "A"]]), { kind: "FileObserved", hash: "h1", text: "b\n" });
  assert.equal(last(atBoundary).kind, "AwaitBoundary", atBoundary.commands.map((c) => c.kind).join(","));
  assert.ok(!mentions(atBoundary));
  const reversed = advance(atBoundary.state, { kind: "BoundaryReached", answers: [] });
  const reviewers = reversed.commands.filter((c) => c.kind === "CallReviewer") as Extract<ReviewCommand, { kind: "CallReviewer" }>[];
  assert.equal(reviewers.length, 1, reversed.commands.map((c) => c.kind).join(","));
  assert.equal(reviewers[0]!.unverified, null);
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
  // Code review 1 of issue #309 (W1-R1-2-6): judged against the round's effective log, which holds the restatement.
  assert.ok(!ts[4]!.state.current.cleared.has("A"));
  assert.deepEqual(keptIn(savedLogs(ts).at(-1)!, "A"), ["two tries"]);
  assert.equal(callOf(ts.at(-1)!).unverified, null);
  assert.deepEqual(notices(ts), []);
});

test("(d) an answer to Claude Code's own question supersedes nothing: the correction it drops keeps its review entry, cleared, and is named", () => {
  // Every Ask built from questions_for_user has id null, so no decision of the round's own pauses names an issue.
  const ts = throughPause(begin(baseline), replyOf([["B", "accepted"]], [["B", ["x"]]]), ["x is here"]);
  assert.ok(ts[4]!.state.current.cleared.has("A"));
  const saved = savedLogs(ts).at(-1)!;
  const currentA = saved.filter((e) => e.id === "A" && !e.superseded);
  assert.deepEqual(currentA.map((e) => [e.source, e.source === "user" ? null : e.kept_passages]), [["review", []]]);
  assert.ok(!saved.some((e) => e.id === "A" && e.source === "user"));
  assert.deepEqual(callOf(ts.at(-1)!).unverified?.corrections, [{ id: "A", passages: ["retry twice"] }]);
  assert.deepEqual(notices(ts), noticesOf(callOf(ts.at(-1)!).unverified!));
});

/** The boundary path: A accepted in part is raised again and rejected, a dispute answered at the boundary and applied. */
const throughBeside = (log: LogEntry[], appliedTexts: readonly string[] | null) => {
  const ts = steps(begin(log), [{ kind: "ReviewDecoded", review: { issues: [issue("A")] } }, { kind: "ResponseDecoded", response: replyOf([["A", "rejected"]], [["A", ["retry twice"]]]), costUsd: 0.1 }, { kind: "FileObserved", hash: "h1", text: "b\n" }]);
  const dispute = ts.flatMap((x) => x.commands).find((c) => c.kind === "OpenBeside" && c.beside.question.kind === "dispute") as Extract<ReviewCommand, { kind: "OpenBeside" }>;
  return steps(ts.at(-1)!, [{ kind: "BoundaryReached", answers: [{ key: dispute.beside.key, text: "keep it" }] }, { kind: "DecisionsApplied", appliedTexts }, { kind: "FileObserved", hash: "h2", text: "c\n" }]);
};
const besideLog = [kept("A", ["retry twice"], "partially_accepted"), kept("C", ["keep me"])];

test("(e) an application at a boundary clears a dropped correction in a SaveLog before it observes, and the next review names it; the decided id is not named", () => {
  const ts = throughBeside(besideLog, ["nothing of either"]);
  const applied = ts.at(-2)!;
  const kinds = applied.commands.map((c) => c.kind);
  assert.ok(kinds.indexOf("SaveLog") >= 0 && kinds.indexOf("SaveLog") < kinds.indexOf("ObserveFile"), kinds.join(","));
  assert.deepEqual(keptIn(savedLogs([applied]).at(-1)!, "C"), []);
  const call = ts.flatMap((x) => x.commands).filter((c) => c.kind === "CallReviewer").at(-1) as Extract<ReviewCommand, { kind: "CallReviewer" }>;
  assert.deepEqual(call.unverified?.corrections, [{ id: "C", passages: ["keep me"] }]);
});

test("(f) an application with no texts, or with texts holding every passage, changes nothing of the log; one lacking a passage clears and names it", () => {
  const none = throughPause(begin(baseline), replyOf([["B", "accepted"]], [["B", ["x"]]]), null);
  const all = throughPause(begin(baseline), replyOf([["B", "accepted"]], [["B", ["x"]]]), ["retry twice", "x"]);
  for (const ts of [none, all]) assert.deepEqual([[...ts[4]!.state.current.cleared], ts[4]!.state.current.appliedUnverified], [[], []]);
  assert.deepEqual(savedLogs(none).at(-1), savedLogs(all).at(-1));
  assert.deepEqual([keptIn(savedLogs(none).at(-1)!, "A"), callOf(none.at(-1)!).unverified, callOf(all.at(-1)!).unverified], [["retry twice"], null, null]);
  assert.deepEqual([notices(none), notices(all)], [[], []]);
  const beside = throughBeside(besideLog, null);
  assert.deepEqual(keptIn(beside.at(-1)!.state.log, "C"), ["keep me"]);
  // The paired control: texts lacking one recorded passage clear and name that correction.
  const lacking = throughPause(begin(baseline), replyOf([["B", "accepted"]], [["B", ["x"]]]), ["x"]);
  assert.deepEqual([...lacking[4]!.state.current.cleared], ["A"]);
  assert.deepEqual(keptIn(savedLogs(lacking).at(-1)!, "A"), []);
  assert.deepEqual(callOf(lacking.at(-1)!).unverified, expected);
  assert.deepEqual(notices(lacking), noticesOf(expected));
});

/**
 * The boundary path of code review 1 of issue #309, reachable through advance: round 1 raises B (accepted in part
 * earlier, rejected: a dispute opened beside the review) and `accepted` (accepted); the file is unchanged by the response
 * and by the automatic corrective turn, so round 1's unchanged question opens beside B's dispute. At the first boundary
 * B's dispute is answered for Codex's position and applied with `appliedTexts`; the file is observed; at the second a
 * Retry of round 1's unchanged question leads to the round's second corrective turn, whose reply is `corrective`.
 */
const throughRetry = (log: LogEntry[], accepted: string, reply: PlannerResponse, appliedTexts: readonly string[], corrective: PlannerResponse, afterCorrective: readonly TestEvent[] = [{ kind: "FileObserved", hash: "h2", text: "c\n" }]) => {
  const toBoundary = steps(begin(log, { onUnchanged: "corrective" }), [
    { kind: "ReviewDecoded", review: { issues: [issue("B"), issue(accepted)] } },
    { kind: "ResponseDecoded", response: reply, costUsd: 0.1 },
    { kind: "FileObserved", hash: "h0", text: "a\n" },
    { kind: "CorrectionDecoded", response: reply, costUsd: 0.1 },
    { kind: "FileObserved", hash: "h0", text: "a\n" },
  ]);
  const opened = toBoundary.flatMap((t) => t.commands).filter((c) => c.kind === "OpenBeside") as Extract<ReviewCommand, { kind: "OpenBeside" }>[];
  const dispute = opened.find((c) => c.beside.question.kind === "dispute");
  const unchanged = opened.find((c) => c.beside.question.kind === "unchanged");
  assert.ok(dispute !== undefined && unchanged !== undefined, opened.map((c) => c.beside.question.kind).join(","));
  assert.equal(toBoundary.at(-1)!.commands.at(-1)?.kind, "AwaitBoundary");
  const applied = steps(toBoundary.at(-1)!, [{ kind: "BoundaryReached", answers: [{ key: dispute.beside.key, text: "keep it" }] }, { kind: "DecisionsApplied", appliedTexts }, { kind: "FileObserved", hash: "h1", text: "b\n" }]);
  assert.equal(applied[1]!.commands.at(-1)?.kind, "ApplyDecisions", applied[1]!.commands.map((c) => c.kind).join(","));
  assert.equal(applied.at(-1)!.commands.at(-1)?.kind, "AwaitBoundary");
  const retried = advance(applied.at(-1)!.state, { kind: "BoundaryReached", answers: [{ key: unchanged.beside.key, text: "retry" }] });
  const call = retried.commands.at(-1);
  assert.ok(call?.kind === "CallCorrective" && call.attempt === 2, retried.commands.map((c) => c.kind).join(","));
  const after = steps(retried, [{ kind: "CorrectionDecoded", response: corrective, costUsd: 0.1 }, ...afterCorrective]);
  // Every transition of the case once, from Begin to the last: `applied` starts at toBoundary's last, `after` at the Retry's.
  return { boundary: applied, after, history: [...toBoundary, ...applied.slice(1), ...after] };
};
const recordedLines = (ts: readonly Transition[]) => ts.flatMap((t) => t.commands.flatMap((c) => (c.kind === "Say" && c.text.startsWith(prompts.UNVERIFIED_CORRECTIONS_HEADING) ? [c.text] : [])));
type Notice = Readonly<{ kind: "Say" | "Converse"; text: string }>;
/** Code review 2 of issue #309 (W2-R1-3-1): every Say and Converse of the unverified-corrections line, in order. */
const notices = (ts: readonly Transition[]): Notice[] =>
  ts.flatMap((t) =>
    t.commands.flatMap((c): Notice[] =>
      c.kind === "Say" && c.text.startsWith(prompts.UNVERIFIED_CORRECTIONS_HEADING)
        ? [{ kind: "Say", text: c.text }]
        : c.kind === "Converse" && c.markdown.includes(prompts.UNVERIFIED_CORRECTIONS_HEADING)
          ? [{ kind: "Converse", text: c.markdown }]
          : [],
    ),
  );
/** The pair recordedLine produces for the corrections a review is asked to verify. */
const noticesOf = (u: prompts.UnverifiedCorrections): Notice[] => {
  const line = prompts.unverifiedCorrectionsLine(u);
  return [
    { kind: "Say", text: `${prompts.UNVERIFIED_CORRECTIONS_HEADING} ${line}` },
    { kind: "Converse", text: `**${prompts.UNVERIFIED_CORRECTIONS_HEADING}** ${line}\n\n` },
  ];
};
const disputedLog = (...more: LogEntry[]) => [kept("B", [], "partially_accepted"), ...more];

const measuredBegin = () => begin(baseline, { onUnchanged: "corrective" });
test("(g) an id pending from an application at a boundary and derived from the round is named once", () => {
  const reply = replyOf([["B", "rejected"], ["E", "accepted"]], [["E", ["x"]]]);
  const { boundary, after, history } = throughRetry(disputedLog(...baseline), "E", reply, ["x only"], replyOf([["B", "rejected"], ["E", "accepted"]], [["E", ["x"]], ["A", []]]));
  assert.deepEqual(keptIn(savedLogs(boundary).at(-1)!, "A"), []);
  const t = after.at(-1)!;
  assert.deepEqual(keptIn(savedLogs(after).at(-1)!, "A"), []);
  assert.deepEqual(callOf(t).unverified?.corrections, [{ id: "A", passages: ["retry twice"] }]);
  assert.deepEqual(notices(history), noticesOf(callOf(t).unverified!));
});

test("(g) a correction the application of the round's pauses dropped, left without an entry by the corrective reply, is named once with its response passage", () => {
  const ts = throughPause(measuredBegin(), replyOf([["B", "accepted"]], [["B", ["x"]]]), ["retry twice"], [{ kind: "FileObserved", hash: "h0", text: "a\n" }]);
  assert.equal(ts.at(-1)!.commands.at(-1)?.kind, "CallCorrective", ts.at(-1)!.commands.map((c) => c.kind).join(","));
  // The log logStep saves after DecisionsApplied, before the file is observed and the corrective turn called.
  assert.deepEqual(keptIn(savedLogs(ts).at(-1)!, "B"), []);
  const after = steps(ts.at(-1)!, [{ kind: "CorrectionDecoded", response: replyOf([["B", "accepted"]], []), costUsd: 0.1 }, { kind: "FileObserved", hash: "h1", text: "b\n" }]);
  assert.deepEqual(keptIn(savedLogs(after).at(-1)!, "B"), []);
  assert.deepEqual(callOf(after.at(-1)!).unverified?.corrections, [{ id: "B", passages: ["x"] }]);
  assert.deepEqual(notices([...ts, ...after.slice(1)]), noticesOf(callOf(after.at(-1)!).unverified!));
});

test("(h) a corrective reply that restores a correction the application dropped keeps its passage and names nothing", () => {
  const ts = throughPause(measuredBegin(), replyOf([["B", "accepted"]], [["B", ["x"]]]), ["retry twice"], [{ kind: "FileObserved", hash: "h0", text: "a\n" }]);
  // After the application, before the corrective turn: B cleared and pending.
  assert.ok(ts[4]!.state.current.cleared.has("B"));
  assert.deepEqual(ts[4]!.state.current.appliedUnverified, [{ id: "B", passages: ["x"] }]);
  assert.equal(ts.at(-1)!.commands.at(-1)?.kind, "CallCorrective", ts.at(-1)!.commands.map((c) => c.kind).join(","));
  assert.deepEqual(notices(ts), []);
  const after = steps(ts.at(-1)!, [{ kind: "CorrectionDecoded", response: replyOf([["B", "accepted"]], [["B", ["x"]]]), costUsd: 0.1 }, { kind: "FileObserved", hash: "h1", text: "b\n" }]);
  assert.deepEqual(keptIn(savedLogs(after).at(-1)!, "B"), ["x"]);
  assert.equal(callOf(after.at(-1)!).unverified, null);
  assert.deepEqual(notices(after.slice(1)), []);
});

test("(i) a corrective reply that leaves it without passages keeps it cleared and names it with the passage the response recorded", () => {
  const ts = throughPause(measuredBegin(), replyOf([["B", "accepted"]], [["B", ["x"]]]), ["retry twice"], [{ kind: "FileObserved", hash: "h0", text: "a\n" }]);
  const after = steps(ts.at(-1)!, [{ kind: "CorrectionDecoded", response: replyOf([["B", "accepted"]], [["B", []]]), costUsd: 0.1 }, { kind: "FileObserved", hash: "h1", text: "b\n" }]);
  assert.deepEqual(keptIn(savedLogs(after).at(-1)!, "B"), []);
  assert.deepEqual(callOf(after.at(-1)!).unverified?.corrections, [{ id: "B", passages: ["x"] }]);
});

test("(j) a loss pending from a boundary's application is dropped by a corrective reply that restates it, kept by one that does not", () => {
  // A is first accepted in round 1 with a passage that already stood in the plan, so the response leaves the file unchanged.
  const reply = replyOf([["B", "rejected"], ["A", "accepted"]], [["A", ["retry twice"]]]);
  const restated = throughRetry(disputedLog(), "A", reply, ["nothing"], replyOf([["B", "rejected"], ["A", "accepted"]], [["A", ["retry twice"]]]));
  assert.deepEqual(keptIn(savedLogs(restated.boundary).at(-1)!, "A"), []);
  assert.deepEqual(keptIn(savedLogs(restated.after).at(-1)!, "A"), ["retry twice"]);
  assert.equal(callOf(restated.after.at(-1)!).unverified, null);
  assert.deepEqual(notices(restated.history), []);
  const left = throughRetry(disputedLog(), "A", reply, ["nothing"], replyOf([["B", "rejected"], ["A", "accepted"]], []));
  assert.deepEqual(keptIn(savedLogs(left.after).at(-1)!, "A"), []);
  assert.deepEqual(callOf(left.after.at(-1)!).unverified?.corrections, [{ id: "A", passages: ["retry twice"] }]);
  assert.deepEqual(notices(left.history), noticesOf(callOf(left.after.at(-1)!).unverified!));
});

// Code review 1 of issue #309 (W1-R1-2-2): only an investigation reply may set reverses on a disposition it investigates;
// a reversal there withdraws a loss pending since an application at a boundary.
test("(k) a loss pending from a boundary's application is withdrawn by an investigation reply that reverses it", () => {
  const clarified = { ...kept("P", []), round: 0, action: "clarification_requested" } as LogEntry;
  const reply = replyOf([["B", "rejected"], ["P", "accepted"]], [["P", []]]);
  const { after } = throughRetry(disputedLog(clarified, ...baseline), "P", reply, ["nothing"], replyOf([["B", "rejected"], ["P", "clarification_requested"]], [["A", []]]), []);
  assert.equal(after.at(-1)!.commands.at(-1)?.kind, "CallInvestigation", after.at(-1)!.commands.map((c) => c.kind).join(","));
  const ts = steps(after.at(-1)!, [{ kind: "InvestigationDecoded", response: replyOf([["B", "rejected"], ["P", "rejected"]], [["A", []]], [["P", "A"]]), costUsd: 0.1 }]);
  // The round goes on to its next review: the file observed, a boundary read with no answer.
  for (let k = 0; k < 4 && !ts.at(-1)!.commands.some((c) => c.kind === "CallReviewer"); k++) {
    const next = ts.at(-1)!.commands.at(-1)?.kind;
    ts.push(advance(ts.at(-1)!.state, next === "AwaitBoundary" ? { kind: "BoundaryReached", answers: [] } : { kind: "FileObserved", hash: `h${3 + k}`, text: `${k}\n` }));
  }
  const call = ts.at(-1)!.commands.find((c) => c.kind === "CallReviewer") as Extract<ReviewCommand, { kind: "CallReviewer" }> | undefined;
  assert.ok(call !== undefined, ts.at(-1)!.commands.map((c) => c.kind).join(","));
  assert.ok(!(call.unverified?.corrections ?? []).some((c) => c.id === "A"), JSON.stringify(call.unverified));
  assert.deepEqual(recordedLines(ts), call.unverified === null ? [] : [`${prompts.UNVERIFIED_CORRECTIONS_HEADING} ${prompts.unverifiedCorrectionsLine(call.unverified)}`]);
  assert.deepEqual(keptIn(savedLogs(ts).at(-1)!, "A"), []);
});

// Code review 1 of issue #309 (W1-R1-2-1): the developer's decision on a correction, read at a boundary of the round,
// survives a later corrective reply of that round, which rebuilds the round's log; the correction is never named.
test("(l) a decision read at a boundary survives the Retry's corrective reply: his entry current, the correction not named", () => {
  const reply = replyOf([["B", "rejected"], ["E", "accepted"]], [["E", ["x"]]]);
  const { boundary, after } = throughRetry([kept("B", ["retry twice"], "partially_accepted")], "E", reply, ["x"], replyOf([["B", "rejected"], ["E", "accepted"]], [["E", ["x"]], ["B", []]]));
  assert.ok(boundary.some((t) => t.commands.some((c) => c.kind === "AcknowledgeDisputes")), "B's dispute answered at the first boundary");
  assert.deepEqual(boundary[1]!.state.current.boundaryDecisions.map((d) => [d.id, d.decision]), [["B", "keep it"]]);
  const saved = savedLogs(after).at(-1)!;
  assert.deepEqual(saved.filter((e) => e.id === "B" && !e.superseded).map((e) => e.source), ["user"]);
  const call = callOf(after.at(-1)!);
  assert.ok(!(call.unverified?.corrections ?? []).some((c) => c.id === "B"), JSON.stringify(call.unverified));
  assert.deepEqual(recordedLines(after), call.unverified === null ? [] : [`${prompts.UNVERIFIED_CORRECTIONS_HEADING} ${prompts.unverifiedCorrectionsLine(call.unverified)}`]);
});

test("(m) decidedStartLog of a round whose boundary decided a correction holds it neither in the baseline nor as restatable", () => {
  const reply = replyOf([["B", "rejected"], ["E", "accepted"]], [["E", ["x"]]]);
  const { boundary } = throughRetry([kept("B", ["retry twice"], "partially_accepted")], "E", reply, ["x"], reply);
  const state = boundary.at(-1)!.state;
  assert.ok(keptBaselineOf(state.current.startLog, 1).some((c) => c.id === "B"), "the fixture's start log protects B");
  const decided = decidedStartLog(state);
  assert.ok(!keptBaselineOf(decided, 1).some((c) => c.id === "B"));
  assert.ok(!restatable(decided, 1).has("B"));
});

test("(n) withDecisions over the worst input agrees with the reference", () => {
  const entries: LogEntry[] = Array.from({ length: 10000 }, (_, k) => ({ ...kept(`I${k % 1000}`, [`p${k}`]), phase: 1 + (k % 3), round: 1 + Math.floor(k / 1000), superseded: k < 9000 }) as LogEntry);
  const decisions = Array.from({ length: 500 }, (_, k) => ({ subject: "s", id: (k % 7 === 0 ? null : `I${(k * 13) % 100}`) as S.IssueId | null, decision: `d${k}`, phase: 1 + (k % 2), round: 20 + k }));
  // Compared without assert's diff, which over 10,000 entries takes minutes to print.
  const actual = withDecisions(entries, decisions);
  const reference = decisionsReference(entries, decisions);
  assert.ok(isDeepStrictEqual(actual, reference), `${actual.length} entries against the reference's ${reference.length}`);
});

// Code review 1 of issue #309 (W1-R1-1): a resumed loop given the corrections a late application dropped names them in
// its first review, its line before RoundBegan; one the developer decided is not named.
test("(o) initialState's unverified corrections are named in the first review of the resumed loop, unless decided", () => {
  const resumed = (log: LogEntry[]) => advance(freshState(setup, { maxRounds: 5, maxIdleRounds: 2, countMinor: true }, { round: 4 }, [{ id: "A", passages: ["retry twice"] }]), { kind: "Begin", hash: "h0", text: "a\n", log });
  const t = resumed([kept("A", [])]);
  const call = callOf(t);
  assert.deepEqual(call.unverified, { ...expected, round: 4 });
  const lineAt = t.commands.findIndex((c) => c.kind === "Say" && c.text.startsWith(prompts.UNVERIFIED_CORRECTIONS_HEADING));
  const begunAt = t.commands.findIndex((c) => c.kind === "Notify" && c.event._tag === "RoundBegan");
  assert.ok(lineAt >= 0 && lineAt < begunAt, t.commands.map((c) => c.kind).join(","));
  assert.equal(callOf(resumed(withDecisions([kept("A", [])], [{ subject: "s", id: "A" as S.IssueId, decision: "as you said", phase: 1, round: 3 }]) as LogEntry[])).unverified, null);
});
