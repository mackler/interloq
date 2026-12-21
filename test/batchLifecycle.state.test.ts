// Work review 2 of the run of 20 Dec 2026 of issue #267 (W2-R2-1): a batch of corrections made in place is announced as
// scheduled before its call, its outcome after it, and no line claims a review no cycle made.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Result } from "effect";
import fc from "fast-check";
import { advance as advanceState, exemptOf, initialState, type ReviewCommand, type ReviewEvent, type ReviewSetup, type ReviewState, roundCheckOf, type Transition } from "../src/reviewState.ts";
import { type IssueId, validateReview } from "../src/round.ts";
import * as S from "../src/schema.ts";
import type { Action, PlannerResponse, Review } from "../src/schema.ts";
import * as prompts from "../src/prompts.ts";
import type { CollectedIssue } from "../src/correctionScope.ts";
import type { UiEvent } from "../src/uiEvents.ts";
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
const run = (first: Transition, ...events: TestEvent[]): Transition => events.reduce((t, e) => advance(t.state, e), first);
const begin = (extra: Partial<ReviewSetup> = {}, countMinor = true): Transition =>
  advance(initialState({ ...setup, ...extra }, { maxRounds: extra.maxRounds ?? 9, maxIdleRounds: extra.maxIdleRounds ?? 9, countMinor }), { kind: "Begin", hash: "h0", text: "", log: [] });
const last = (t: Transition): ReviewCommand => t.commands[t.commands.length - 1]!;
const said = (t: Transition): string => t.commands.flatMap((c) => (c.kind === "Say" ? [c.text] : c.kind === "Converse" ? [c.markdown] : [])).join("\n");
const notified = (t: Transition): readonly UiEvent[] => t.commands.flatMap((c) => (c.kind === "Notify" ? [c.event] : []));
const counted = (t: Transition): number | undefined => notified(t).flatMap((e) => (e._tag === "ReviewReceived" ? [e.counted] : [])).at(-1);
const batches = (t: Transition) => notified(t).flatMap((e) => (e._tag === "CorrectionsBatched" ? [e] : []));
const call = (t: Transition): Extract<ReviewCommand, { kind: "CallReviewer" }> => {
  const c = last(t);
  assert.equal(c.kind, "CallReviewer", JSON.stringify(c));
  return c as Extract<ReviewCommand, { kind: "CallReviewer" }>;
};

type Effect = "none" | "differs";
type Spec = readonly [id: string, scope: S.CorrectionScope, effect: Effect, severity?: "major" | "minor"];
const effectOf = (e: Effect) => (e === "none" ? { kind: "none" } : { kind: "differs", difference: "d" });
const reviewOf = (...specs: Spec[]): TestEvent => ({
  kind: "ReviewDecoded",
  review: { issues: specs.map(([id, scope, effect, severity]) => ({ ...issue(id), severity: severity ?? "major", [S.CORRECTION_SCOPE_FIELD]: scope, [S.WORK_EFFECT_FIELD]: effectOf(effect) }) as Review["issues"][number]) },
});
const answer = (...pairs: (readonly [string, Action, S.CorrectionScope])[]): TestEvent => ({
  kind: "ResponseDecoded",
  response: respond([], { dispositions: pairs.map(([id, action, scope]) => ({ id, action, rationale: "r", duplicate_of: "", reverses: "", [S.CORRECTION_SCOPE_FIELD]: scope })) as never }),
});
const observed: TestEvent = { kind: "FileObserved", hash: "h0", text: "" };
const amended: TestEvent = { kind: "RecordsAmended" };
/** A batch event, then the observation after it where the loop asks for one. */
const batched = (t: Transition, e: TestEvent): Transition => {
  const next = advance(t.state, e);
  return last(next).kind === "ObserveFile" ? advance(next.state, observed) : next;
};
/** The steps a test does not script: an investigation turn repeating the response, an observation. */
const settle = (t: Transition, response: TestEvent): Transition => {
  let next = t;
  if (last(next).kind === "CallInvestigation") next = advance(next.state, { ...(response as object), kind: "InvestigationDecoded" } as never);
  if (last(next).kind === "ObserveFile") next = advance(next.state, observed);
  return next;
};
const drained = (t: Transition): Transition => (last(t).kind === "AwaitBoundary" ? advance(t.state, { kind: "BoundaryReached", answers: [] }) : t);
const entry = (id: string, round: number, scope: S.CorrectionScope, withoutReview: boolean, made: number | null = null): CollectedIssue => ({ id: id as IssueId, round, scope, made, withoutReview });


const made = (t: Transition) => notified(t).flatMap((e) => (e._tag === "CorrectionsMade" ? [e] : []));
const CLAIMS = ["were made", "was made", "reviewed by", "reviews them", "reviews it"];

test("W2-R2-1 (a) CorrectionsBatched, with outcomeFollows, precedes CorrectInPlace, and nothing says the corrections were made before the batch event", () => {
  const t = run(begin(), reviewOf(["A", "check", "differs"]), answer(["A", "accepted", "check"]), observed, reviewOf());
  assert.equal(last(t).kind, "CorrectInPlace");
  const kinds = t.commands.map((c) => (c.kind === "Notify" ? c.event._tag : c.kind));
  assert.ok(kinds.indexOf("CorrectionsBatched") < kinds.indexOf("CorrectInPlace"), kinds.join());
  assert.deepEqual(batches(t), [{ _tag: "CorrectionsBatched", subject: { work: 1 }, round: 2, reviewed: ["A"], withoutReview: [], outcomeFollows: true }]);
  assert.deepEqual(made(t), []);
  assert.equal(t.state.reviewedThrough, 2);
});

test("W2-R2-1 (b) a correction reported not made: CorrectionsMade names it in notMade, and the recorded line names it as left for planning", () => {
  let t = run(begin(), reviewOf(["A", "check", "differs"], ["B", "check", "differs"]), answer(["A", "accepted", "check"], ["B", "accepted", "check"]), observed, reviewOf());
  t = batched(t, { kind: "CorrectedInPlace", outcomes: [{ id: "A", made: true }, { id: "B", made: false }] });
  assert.deepEqual(made(t), [{ _tag: "CorrectionsMade", subject: { work: 1 }, round: 2, made: ["A"], notMade: ["B"] }]);
  const line = prompts.batchMadeLine("Work review 1", { round: 2, made: ["A"], notMade: ["B"] });
  assert.ok(said(t).includes(line), said(t));
  assert.ok(line.includes("left for planning"), line);
  for (const claim of ["reviewed by", "reviews"]) assert.ok(!line.includes(claim), line);
});

test("W2-R2-1 (c) the round limit right after a batch: the loop leaves with revise and no review, and names the correction made in place and not reviewed", () => {
  let t = run(begin({ maxRounds: 2 }), reviewOf(["A", "check", "differs"]), answer(["A", "accepted", "check"]), observed, reviewOf());
  assert.equal(last(t).kind, "CorrectInPlace");
  t = batched(t, { kind: "CorrectedInPlace", outcomes: [{ id: "A", made: true }] });
  assert.deepEqual(last(t), { kind: "Finish", result: "revise" });
  assert.ok(!t.commands.some((c) => c.kind === "CallReviewer"));
  assert.ok(said(t).includes("The correction of A, cycle 1 was made in place and not reviewed."), said(t));
  assert.ok(!said(t).includes("reviewed by"), said(t));
});

test("W2-R2-1 (d) a boundary answer read right after a batch that leaves for planning names the correction made in place and not reviewed", () => {
  // Cycle 1 rejects a work issue, so the idle limit of 1 opens its question beside the review.
  let t = drained(run(begin({ maxIdleRounds: 1 }), reviewOf(["Z", "work", "differs"]), answer(["Z", "rejected", "work"]), observed));
  t = drained(run(t, reviewOf(["A", "check", "differs"]), answer(["A", "accepted", "check"]), observed));
  t = drained(run(t, reviewOf()));
  assert.equal(last(t).kind, "CorrectInPlace", JSON.stringify(last(t)));
  const held = batched(t, { kind: "CorrectedInPlace", outcomes: [{ id: "A", made: true }] });
  assert.equal(last(held).kind, "AwaitBoundary");
  const key = held.state.beside.find((b) => b.question.kind === "idle")!.key;
  const ended = advance(held.state, { kind: "BoundaryReached", answers: [{ key, text: "change the approach" }] });
  assert.deepEqual(last(ended), { kind: "Finish", result: "revise" });
  assert.ok(said(ended).includes("The correction of A, cycle 2 was made in place and not reviewed."), said(ended));
});

test("W2-R2-1 (e) where the batch call halts, nothing written after the scheduled line claims the corrections made or reviewed", () => {
  for (const scope of ["records", "check"] as const) {
    const t = run(begin(), reviewOf(["A", scope, "differs"]), answer(["A", "accepted", scope]), observed, reviewOf());
    assert.ok(["AmendRecords", "CorrectInPlace"].includes(last(t).kind), last(t).kind);
    assert.deepEqual(made(t), []);
    for (const claim of CLAIMS) assert.ok(!said(t).includes(claim), `${claim}: ${said(t)}`);
  }
});
