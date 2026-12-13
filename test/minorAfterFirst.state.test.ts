// Issue #287: in a collecting code review a minor issue counts toward the agreement only in the review's first cycle;
// a later cycle whose only issues are minor is answered and then ends the review as a cycle with no counted issue does.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Result } from "effect";

import { advance as advanceState, initialState, type ReviewCommand, type ReviewEvent, type ReviewSetup, type ReviewState, roundCheckOf, type Transition } from "../src/reviewState.ts";
import { validateReview } from "../src/round.ts";
import * as prompts from "../src/prompts.ts";
import * as S from "../src/schema.ts";
import type { Action, PlannerResponse, Review } from "../src/schema.ts";
import { issue, respond } from "./helpers.ts";

const setup: ReviewSetup = { subject: { work: 1 }, heading: "Work review 1", fileLabel: "changes.diff", dirName: "work-review-1", phase: 1, idNumber: 1, proceed: null, hasAmend: false, onAcceptance: "collect", leaveOnDecision: true, onUnchanged: null, disputesSettledBy: "noWorkEffect", maxRounds: 9, maxIdleRounds: 9, countMinor: true };
type TestEvent = Exclude<ReviewEvent, Readonly<{ kind: "ReviewDecoded" | "ResponseDecoded" | "CorrectionDecoded" | "InvestigationDecoded" }>> | Readonly<{ kind: "ReviewDecoded"; review: Review }> | Readonly<{ kind: "ResponseDecoded" | "InvestigationDecoded"; response: PlannerResponse }>;
const complete = (s: ReviewState, e: TestEvent): ReviewEvent =>
  e.kind === "ReviewDecoded"
    ? { ...e, validated: Result.getOrThrow(validateReview(e.review)) }
    : e.kind === "ResponseDecoded" || e.kind === "InvestigationDecoded"
      ? ({ ...e, costUsd: 0.1, round: Result.getOrThrow(roundCheckOf(s)(e.response)) } as ReviewEvent)
      : (e as ReviewEvent);
const advance = (s: ReviewState, e: TestEvent): Transition => advanceState(s, complete(s, e));
const begin = (countMinor = true): Transition =>
  advance(initialState(setup, { maxRounds: 9, maxIdleRounds: 9, countMinor }), { kind: "Begin", hash: "h0", text: "", log: [] });
const last = (t: Transition): ReviewCommand => t.commands[t.commands.length - 1]!;
const said = (t: Transition): string => t.commands.flatMap((c) => (c.kind === "Say" ? [c.text] : c.kind === "Converse" ? [c.markdown] : [])).join("\n");

type Spec = readonly [id: string, scope: S.CorrectionScope, effect: "none" | "differs", severity?: "major" | "minor"];
const reviewOf = (...specs: Spec[]): TestEvent => ({
  kind: "ReviewDecoded",
  review: {
    issues: specs.map(([id, scope, effect, severity]) => ({ ...issue(id), severity: severity ?? "major", [S.CORRECTION_SCOPE_FIELD]: scope, [S.WORK_EFFECT_FIELD]: effect === "none" ? { kind: "none" } : { kind: "differs", difference: "d" } }) as Review["issues"][number]),
  },
});
type Answer = readonly [id: string, action: Action, scope: S.CorrectionScope, duplicateOf?: string, reverses?: string];
type SelfCorrection = readonly [id: string, newAction: "accepted" | "plan_error" | "rejected"];
const answerWith = (selfCorrections: readonly SelfCorrection[], ...pairs: Answer[]): TestEvent => ({
  kind: "ResponseDecoded",
  response: respond([], {
    dispositions: pairs.map(([id, action, scope, dup, rev]) => ({ id, action, rationale: "r", duplicate_of: dup ?? "", reverses: rev ?? "", concern: "c", remedy: "m", resolution: null, [S.CORRECTION_SCOPE_FIELD]: scope })) as never,
    self_corrections: selfCorrections.map(([id, new_action]) => ({ id, new_action, explanation: "e", concern: "c", remedy: "m", resolution: null })),
  }),
});
const answer = (...pairs: Answer[]): TestEvent => answerWith([], ...pairs);
const observed: TestEvent = { kind: "FileObserved", hash: "h0", text: "" };
/** The steps a test does not script: an investigation turn repeating the response, an observation, the boundary. */
const settle = (t: Transition, response: TestEvent): Transition => {
  let next = t;
  if (last(next).kind === "CallInvestigation") next = advance(next.state, { ...(response as object), kind: "InvestigationDecoded" } as never);
  if (last(next).kind === "ObserveFile") next = advance(next.state, observed);
  if (last(next).kind === "AwaitBoundary") next = advance(next.state, { kind: "BoundaryReached", answers: [] });
  return next;
};
const cycle = (t: Transition, review: TestEvent, response: TestEvent): Transition => settle(advance(advance(t.state, review).state, response), response);
const reviewerRound = (t: Transition): number | null => {
  const c = last(t);
  return c.kind === "CallReviewer" ? c.round : null;
};
const beginFrom = (continueFrom: Readonly<{ round: number }> | null, overrides: Partial<ReviewSetup> = {}, countMinor = true): Transition =>
  advance(initialState({ ...setup, ...overrides }, { maxRounds: 9, maxIdleRounds: 9, countMinor }, continueFrom), { kind: "Begin", hash: "h0", text: "", log: [] });
/** Cycle 1: one major issue, accepted as work or rejected. */
const majorFirst = (action: Action): Transition => cycle(begin(), reviewOf(["W1-R1-1", "work", "differs"]), answer(["W1-R1-1", action, "work"]));

test("(a) cycle 1 of minor issues only goes on to cycle 2", () => {
  const t = cycle(begin(), reviewOf(["W1-R1-1", "work", "differs", "minor"], ["W1-R1-2", "work", "differs", "minor"]), answer(["W1-R1-1", "accepted", "work"], ["W1-R1-2", "accepted", "work"]));
  assert.equal(reviewerRound(t), 2);
});

test("(b) a later cycle of minor issues only, accepted, ends the review and leaves for the revision", () => {
  const two = advance(majorFirst("accepted").state, reviewOf(["W1-R2-1", "trivial", "differs", "minor"], ["W1-R2-2", "work", "differs", "minor"]));
  assert.equal(last(two).kind, "CallPlanner", JSON.stringify(last(two)));
  const t = settle(advance(two.state, answer(["W1-R2-1", "accepted", "trivial"], ["W1-R2-2", "accepted", "work"])), observed);
  assert.deepEqual(last(t), { kind: "Finish", result: "revise" });
  assert.ok(!t.commands.some((c) => c.kind === "CallReviewer"));
  assert.ok(said(t).includes("W1-R2-1, W1-R2-2 were collected"), said(t));
});

test("(c) a later cycle of minor issues rejected, nothing collected, converges with the minor line after the agreement block", () => {
  const t = cycle(majorFirst("rejected"), reviewOf(["W1-R2-1", "work", "differs", "minor"], ["W1-R2-2", "work", "differs", "minor"]), answer(["W1-R2-1", "rejected", "work"], ["W1-R2-2", "rejected", "work"]));
  assert.deepEqual(last(t), { kind: "Finish", result: "converged" });
  assert.ok(said(t).includes("No counted issue") || said(t).includes("no counted issue"), said(t));
  assert.ok(said(t).includes("W1-R2-1, W1-R2-2 were not accepted"), said(t));
  assert.ok(said(t).includes("only in its first cycle"), said(t));
});

test("(d) a later cycle's minor trivial correction, nothing pending as work, is made in place", () => {
  const t = cycle(majorFirst("rejected"), reviewOf(["W1-R2-1", "trivial", "differs", "minor"]), answer(["W1-R2-1", "accepted", "trivial"]));
  assert.equal(last(t).kind, "CorrectInPlace", JSON.stringify(last(t)));
  assert.equal((last(t) as Extract<ReviewCommand, { kind: "CorrectInPlace" }>).round, 2);
  assert.ok(said(t).includes("W1-R2-1 was collected"), said(t));
});

test("(e) a later cycle of minor issues with an effective self-correction goes on", () => {
  const t = cycle(majorFirst("accepted"), reviewOf(["W1-R2-1", "work", "differs", "minor"]), answerWith([["", "plan_error"]], ["W1-R2-1", "accepted", "work"]));
  assert.equal(reviewerRound(t), 3, JSON.stringify(last(t)));
});

test("(f) a later cycle's fresh major issue beside minor ones counts alone and goes on", () => {
  const reviewed = advance(majorFirst("accepted").state, reviewOf(["W1-R2-1", "work", "differs"], ["W1-R2-2", "work", "differs", "minor"], ["W1-R2-3", "work", "differs", "minor"]));
  const received = reviewed.commands.find((c) => c.kind === "Notify" && c.event._tag === "ReviewReceived") as Extract<ReviewCommand, { kind: "Notify" }>;
  assert.equal((received.event as { counted: number }).counted, 1);
  const t = settle(advance(reviewed.state, answer(["W1-R2-1", "accepted", "work"], ["W1-R2-2", "accepted", "work"], ["W1-R2-3", "accepted", "work"])), observed);
  assert.equal(reviewerRound(t), 3);
});

test("(g) a later cycle's minor records issue with no effect is set apart as minor, not uncounted, and ends the review", () => {
  const reviewed = advance(majorFirst("accepted").state, reviewOf(["W1-R2-1", "records", "none", "minor"]));
  assert.deepEqual([...reviewed.state.current.uncounted], []);
  assert.deepEqual([...reviewed.state.current.minor], ["W1-R2-1"]);
  const t = settle(advance(reviewed.state, answer(["W1-R2-1", "accepted", "work"])), observed);
  assert.deepEqual(last(t), { kind: "Finish", result: "revise" });
});

test("(h) with countMinor false a later cycle of minor issues ends at its review with no response", () => {
  const one = cycle(begin(false), reviewOf(["W1-R1-1", "work", "differs"]), answer(["W1-R1-1", "accepted", "work"]));
  const t = advance(one.state, reviewOf(["W1-R2-1", "work", "differs", "minor"]));
  assert.deepEqual(last(t), { kind: "Finish", result: "revise" });
  assert.ok(!t.commands.some((c) => c.kind === "CallPlanner"));
});

test("(i) a loop that does not collect counts a later cycle's minor issues and goes on", () => {
  const one = cycle(beginFrom(null, { onAcceptance: "continue", leaveOnDecision: false }), reviewOf(["W1-R1-1", "work", "differs"]), answer(["W1-R1-1", "accepted", "work"]));
  assert.equal(reviewerRound(one), 2);
  const reviewed = advance(one.state, reviewOf(["W1-R2-1", "work", "differs", "minor"]));
  assert.equal(last(reviewed).kind, "CallPlanner");
  const t = settle(advance(reviewed.state, answer(["W1-R2-1", "accepted", "work"])), observed);
  assert.equal(reviewerRound(t), 3, JSON.stringify(last(t)));
});

test("(j) a loop continuing the review's rounds sets its first round's minor issues apart", () => {
  const t = cycle(beginFrom({ round: 3 }), reviewOf(["W1-R4-1", "work", "differs", "minor"]), answer(["W1-R4-1", "accepted", "work"]));
  assert.deepEqual(last(t), { kind: "Finish", result: "revise" });
});

test("(k) a later cycle's minor records issues made without review converge, the line naming them collected", () => {
  let t = cycle(majorFirst("rejected"), reviewOf(["W1-R2-1", "records", "none", "minor"], ["W1-R2-2", "records", "none", "minor"]), answer(["W1-R2-1", "accepted", "records"], ["W1-R2-2", "accepted", "records"]));
  assert.equal(last(t).kind, "AmendRecords", JSON.stringify(last(t)));
  t = settle(advance(t.state, { kind: "RecordsAmended" }), observed);
  assert.deepEqual(last(t), { kind: "Finish", result: "converged" });
  assert.ok(said(t).includes("W1-R2-1, W1-R2-2 were collected"), said(t));
});

/**
 * W1-R1-2-1: drives a cycle's response by hand, answering each command in order and keeping every command, so a
 * CallInvestigation is visible (settle answers it silently). Stops at Finish or the next CallReviewer.
 */
const drive = (t: Transition, response: TestEvent): Readonly<{ end: Transition; commands: readonly ReviewCommand[] }> => {
  let next = advance(t.state, response);
  const commands: ReviewCommand[] = [...next.commands];
  for (let i = 0; i < 20; i++) {
    const c = last(next);
    if (c.kind === "Finish" || c.kind === "CallReviewer") break;
    if (c.kind === "CallInvestigation") next = advance(next.state, { ...(response as object), kind: "InvestigationDecoded" } as never);
    else if (c.kind === "ObserveFile") next = advance(next.state, observed);
    else if (c.kind === "AwaitBoundary") next = advance(next.state, { kind: "BoundaryReached", answers: [] });
    else break;
    commands.push(...next.commands);
  }
  return { end: next, commands };
};
const cycleTwo = (one: Transition, review: TestEvent, response: TestEvent) => drive(advance(one.state, review), response);
const endsWithoutInvestigation = (r: ReturnType<typeof drive>, opened: ReadonlySet<string>): void => {
  assert.ok(!r.commands.some((c) => c.kind === "CallInvestigation"), JSON.stringify(r.commands.map((c) => c.kind)));
  assert.deepEqual(last(r.end), { kind: "Finish", result: "revise" });
  assert.ok(!r.commands.some((c) => c.kind === "CallReviewer"), "no cycle 3");
  assert.ok(!r.commands.some((c) => c.kind === "CloseBeside" && opened.has(c.key as string)), "no entry of cycle 1 closed");
  assert.ok(r.end.state.collected.some((c) => c.id === "W1-R1-1" && c.made === null), "the major correction pending");
};
const openedIn = (t: Transition): ReadonlySet<string> => new Set(t.state.beside.map((b) => b.key as string));

/** Cycle 1 of (l): a major issue accepted as work and a minor issue rejected. */
const disputeOne = (): Transition => cycle(begin(), reviewOf(["W1-R1-1", "work", "differs"], ["W1-R1-2", "work", "differs", "minor"]), answer(["W1-R1-1", "accepted", "work"], ["W1-R1-2", "rejected", "work"]));
const repetitionAnswer = answer(["W1-R2-1", "rejected", "work", "W1-R1-2"]);

test("(l) a later minor-only cycle whose response repeats a rejected issue under a new id is not investigated", () => {
  const one = disputeOne();
  endsWithoutInvestigation(cycleTwo(one, reviewOf(["W1-R2-1", "work", "differs", "minor"]), repetitionAnswer), openedIn(one));
});

test("(m) a later minor-only cycle whose response reverses an accepted correction is not investigated", () => {
  const one = cycle(begin(), reviewOf(["W1-R1-1", "work", "differs"], ["W1-R1-2", "work", "differs", "minor"]), answer(["W1-R1-1", "accepted", "work"], ["W1-R1-2", "accepted", "work"]));
  endsWithoutInvestigation(cycleTwo(one, reviewOf(["W1-R2-1", "work", "differs", "minor"]), answer(["W1-R2-1", "rejected", "work", "", "W1-R1-2"])), openedIn(one));
});

test("(n) a later minor-only cycle whose response requests a clarification a second time is not investigated", () => {
  const one = cycle(begin(), reviewOf(["W1-R1-1", "work", "differs"], ["W1-R1-2", "work", "differs", "minor"]), answer(["W1-R1-1", "accepted", "work"], ["W1-R1-2", "clarification_requested", "work"]));
  endsWithoutInvestigation(cycleTwo(one, reviewOf(["W1-R1-2", "work", "differs", "minor"]), answer(["W1-R1-2", "clarification_requested", "work"])), openedIn(one));
});

test("(o) with an effective self-correction beside, the repetition is still investigated", () => {
  const r = cycleTwo(disputeOne(), reviewOf(["W1-R2-1", "work", "differs", "minor"]), answerWith([["W1-R1-1", "plan_error"]], ["W1-R2-1", "rejected", "work", "W1-R1-2"]));
  assert.ok(r.commands.some((c) => c.kind === "CallInvestigation"), JSON.stringify(r.commands.map((c) => c.kind)));
});

test("(p) with an uncounted records issue not accepted beside, the repetition is still investigated", () => {
  const r = cycleTwo(disputeOne(), reviewOf(["W1-R2-1", "work", "differs", "minor"], ["W1-R2-2", "records", "none"]), answer(["W1-R2-1", "rejected", "work", "W1-R1-2"], ["W1-R2-2", "rejected", "records"]));
  assert.ok(r.commands.some((c) => c.kind === "CallInvestigation"), JSON.stringify(r.commands.map((c) => c.kind)));
});

test("(q) the round's log records no investigation for the repetition the review ended on", () => {
  const r = cycleTwo(disputeOne(), reviewOf(["W1-R2-1", "work", "differs", "minor"]), repetitionAnswer);
  const entries = r.end.state.log.filter((e) => e.id === "W1-R2-1");
  assert.ok(entries.length > 0);
  for (const e of entries) assert.deepEqual("investigations" in e ? e.investigations : [], [], JSON.stringify(e));
});

/**
 * W2-R2-1, W2-R2-2-1: a later minor-only cycle whose response withdraws, by a rejected self-correction, the last pending
 * correction (none made in place) still names its minor issues, after the withdrawal line.
 */
const withdrawalNamesMinor = (commands: readonly ReviewCommand[], end: Transition, round: number, minorId: string): void => {
  assert.deepEqual(last(end), { kind: "Finish", result: "converged" });
  assert.ok(!commands.some((c) => c.kind === "AmendRecords" || c.kind === "CorrectInPlace"), JSON.stringify(commands.map((c) => c.kind)));
  const line = prompts.minorConvergedLine("Work review 1", round, { collected: [], notAccepted: [minorId] });
  const sayAt = commands.findIndex((c) => c.kind === "Say" && c.text.includes(line));
  assert.ok(sayAt >= 0, "the minor line said");
  assert.ok(commands.some((c) => c.kind === "Converse" && c.markdown.includes(line)), "the minor line written");
  const withdrawnAt = commands.findIndex((c) => c.kind === "Say" && c.text.includes("W1-R1-1") && c.text.includes("withdrawn"));
  assert.ok(withdrawnAt >= 0 && withdrawnAt < sayAt, "the withdrawal line said before it");
};
for (const scope of ["records", "check", "trivial"] as const)
  test(`(t) ${scope}: a later minor-only cycle that withdraws the last pending correction names its minor issues`, () => {
    const one = cycle(begin(), reviewOf(["W1-R1-1", scope, "differs", "minor"]), answer(["W1-R1-1", "accepted", scope]));
    assert.equal(reviewerRound(one), 2);
    const r = cycleTwo(one, reviewOf(["W1-R2-1", "work", "differs", "minor"]), answerWith([["W1-R1-1", "rejected"]], ["W1-R2-1", "rejected", "work"]));
    withdrawalNamesMinor(r.commands, r.end, 2, "W1-R2-1");
  });

test("(u) the same withdrawal ending after the finishing boundary names the cycle's minor issues", () => {
  const start = advance(initialState(setup, { maxRounds: 9, maxIdleRounds: 1, countMinor: true }), { kind: "Begin", hash: "h0", text: "", log: [] });
  const one = cycle(start, reviewOf(["W1-R1-1", "trivial", "differs", "minor"]), answer(["W1-R1-1", "accepted", "trivial"]));
  assert.equal(reviewerRound(one), 2);
  const two = cycle(one, reviewOf(["W1-R2-1", "work", "differs"]), answer(["W1-R2-1", "rejected", "work"]));
  assert.equal(reviewerRound(two), 3, JSON.stringify(last(two)));
  const response = answerWith([["W1-R1-1", "rejected"]], ["W1-R3-1", "rejected", "work"]);
  const reviewed = advance(two.state, reviewOf(["W1-R3-1", "work", "differs", "minor"]));
  const answered = advance(reviewed.state, response);
  const commands: ReviewCommand[] = [...answered.commands];
  let next = answered;
  while (last(next).kind === "ObserveFile" || last(next).kind === "CallInvestigation") {
    next = last(next).kind === "ObserveFile" ? advance(next.state, observed) : advance(next.state, { ...(response as object), kind: "InvestigationDecoded" } as never);
    commands.push(...next.commands);
  }
  assert.equal(last(next).kind, "AwaitBoundary", JSON.stringify(commands.map((c) => c.kind)));
  assert.equal(next.state.step.name, "finishingAtBoundary");
  const ended = advance(next.state, { kind: "BoundaryReached", answers: [] });
  withdrawalNamesMinor([...commands, ...ended.commands], ended, 3, "W1-R3-1");
});
