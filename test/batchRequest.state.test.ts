// Issue #300: the cycle after a batch made in place reviews it alone, by one request; a batch of records corrections
// alone is made without review and ends the review converged.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Result } from "effect";
import fc from "fast-check";
import { advance as advanceState, initialState, type ReviewCommand, type ReviewEvent, type ReviewSetup, type ReviewState, roundCheckOf, type Transition } from "../src/reviewState.ts";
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
const H = "Work review 1";
const fixed = (...outcomes: (readonly [string, boolean])[]): TestEvent => ({ kind: "CorrectedInPlace", outcomes: outcomes.map(([id, made]) => ({ id, made })) });
/** A cycle-1 review of the given issues, all accepted with their scope, then a cycle 2 that raises nothing. */
const toBatch = (...specs: (readonly [string, S.CorrectionScope])[]): Transition =>
  run(begin(), reviewOf(...specs.map(([id, scope]): Spec => [id, scope, "differs"])), answer(...specs.map(([id, scope]) => [id, "accepted", scope] as const)), observed, reviewOf());

test("(a) after a batch with a trivial edit made, the next cycle calls the batch request alone and says so", () => {
  let t = toBatch(["A", "trivial"]);
  assert.equal(last(t).kind, "CorrectInPlace");
  assert.match(said(t), /cycle 3 is to review them alone, in one request/);
  t = batched(t, fixed(["A", true]));
  const c = call(t);
  assert.equal(c.round, 3);
  assert.equal(c.parts, "batch");
  assert.ok(said(t).includes(prompts.batchNextLine(H, { round: 2, made: ["A"], notMade: [] }, ["A"])), said(t));
  assert.match(prompts.batchNextLine(H, { round: 2, made: ["A"], notMade: [] }, ["A"]), /cycle 3 is to review this batch alone, in one request\./);
});

test("(a') a trivial correction reported not made is still judged by the batch request", () => {
  let t = toBatch(["A", "trivial"]);
  t = batched(t, fixed(["A", false]));
  assert.equal(call(t).parts, "batch");
  assert.ok(said(t).includes(prompts.batchNextLine(H, { round: 2, made: [], notMade: ["A"] }, ["A"])), said(t));
});

test("(b) a mixed batch of records and trivial corrections is reviewed whole by the batch request", () => {
  let t = toBatch(["A", "records"], ["B", "trivial"]);
  assert.equal(last(t).kind, "CorrectInPlace");
  t = batched(t, fixed(["A", true], ["B", true]));
  assert.equal(call(t).parts, "batch");
});

test("(c) a records-only batch is made without review and the review ends converged with no further request", () => {
  let t = toBatch(["A", "records"]);
  assert.deepEqual(last(t), { kind: "AmendRecords", round: 2, issues: [entry("A", 1, "records", true)] });
  assert.deepEqual(batches(t).map((b) => [b.reviewed, b.withoutReview]), [[[], ["A"]]]);
  assert.match(said(t), /no further cycle is to follow/);
  t = batched(t, amended);
  assert.deepEqual(last(t), { kind: "Finish", result: "converged" });
  assert.ok(!t.commands.some((c) => c.kind === "CallReviewer"));
  assert.ok(said(t).includes(prompts.batchNextLine(H, { round: 2, made: ["A"], notMade: [] }, [])), said(t));
});

test("(c') a records-only batch with a question open beside the review reads the answers first, then finishes", () => {
  const t = toBatch(["A", "records"]);
  const open: ReviewState = { ...t.state, beside: [{ key: "R1/limit" as never, question: { kind: "limit", limit: 9 } }] };
  const after = advance(open, amended);
  const observedAfter = last(after).kind === "ObserveFile" ? advance(after.state, observed) : after;
  assert.equal(last(observedAfter).kind, "AwaitBoundary");
  const ended = advance(observedAfter.state, { kind: "BoundaryReached", answers: [] });
  assert.deepEqual(last(ended), { kind: "Finish", result: "converged" });
});

test("(d) a batch cycle that raises a counted issue leads to a full cycle, and the next batch is again reviewed alone", () => {
  let t = batched(toBatch(["A", "trivial"]), fixed(["A", true]));
  assert.equal(call(t).parts, "batch");
  t = run(t, reviewOf(["B", "trivial", "differs"]), answer(["B", "accepted", "trivial"]), observed);
  assert.equal(call(t).parts, "all");
  t = run(t, reviewOf());
  assert.equal(last(t).kind, "CorrectInPlace");
  t = batched(t, fixed(["B", true]));
  assert.equal(call(t).parts, "batch");
});

test("property: after every batch the review finishes with no request exactly where every correction was made without review, and is otherwise reviewed alone", () => {
  const scope = fc.constantFrom<S.CorrectionScope>("records", "trivial");
  fc.assert(
    fc.property(fc.array(fc.array(fc.record({ scope, made: fc.boolean() }), { minLength: 1, maxLength: 3 }), { minLength: 1, maxLength: 3 }), (batchesSpec) => {
      let t = begin();
      let n = 0;
      for (const batch of batchesSpec) {
        assert.ok(t.commands.every((c) => c.kind !== "CallReviewer" || c.parts === "all" || c.round > 1), "a batch request before any batch");
        const ids = batch.map(() => `I${++n}`);
        t = run(t, reviewOf(...batch.map((b, i): Spec => [ids[i]!, b.scope, "differs"])), answer(...batch.map((b, i) => [ids[i]!, "accepted", b.scope] as const)));
        t = settle(t, answer());
        assert.equal(call(t).parts, "all");
        t = run(t, reviewOf());
        t = drained(t);
        const command = last(t);
        if (command.kind === "Finish") return;
        const allRecords = batch.every((b) => b.scope === "records");
        assert.equal(command.kind, allRecords ? "AmendRecords" : "CorrectInPlace");
        const pending = command.kind === "AmendRecords" || command.kind === "CorrectInPlace" ? command.issues : [];
        t = batched(t, allRecords ? amended : fixed(...pending.map((c) => [c.id, batch[ids.indexOf(c.id)]?.made ?? true] as const)));
        t = drained(t);
        if (last(t).kind === "Finish") {
          assert.ok(allRecords, "only a records-only batch finishes with no request");
          assert.ok(!t.commands.some((c) => c.kind === "CallReviewer"));
          return;
        }
        assert.ok(!allRecords, "a records-only batch is never reviewed");
        assert.equal(call(t).parts, "batch");
        // The batch request raises nothing new; a correction not made is work and leaves for planning at the next end.
        t = run(t, reviewOf());
        t = drained(t);
        if (last(t).kind === "Finish") return;
      }
    }),
    { numRuns: 100 },
  );
});
