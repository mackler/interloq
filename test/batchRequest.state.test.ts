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

type Correction = Readonly<{ scope: S.CorrectionScope; made: boolean; none: boolean }>;
type Raised = Readonly<{ id: string; scope: S.CorrectionScope; effect: Effect }>;
const raisedSpec = (r: Raised): Spec => [r.id, r.scope, r.effect, "major"];
/**
 * W1-R1-2-1: the state machine driven by its own last command, through one to three batches of every kind, asserting
 * the parts of every review request against a model of when a batch was made.
 */
test("property: over sequences of batches, every request after a batch that continues is the batch request alone, and a batch made wholly without review ends the review", () => {
  const correction = fc.record({ scope: fc.constantFrom<S.CorrectionScope>("records", "trivial"), made: fc.boolean(), none: fc.boolean() });
  const sequence = fc.array(fc.array(correction, { minLength: 1, maxLength: 3 }), { minLength: 1, maxLength: 3 });
  fc.assert(
    fc.property(sequence, (spec: readonly (readonly Correction[])[]) => {
      // Each batch's corrections as raised: a later batch's first correction is a counted trivial issue, raised by the batch request.
      const raised: Raised[][] = spec.map((batch, b) =>
        batch.map((c, i): Raised => {
          const id = `B${b + 1}C${i + 1}`;
          if (b > 0 && i === 0) return { id, scope: "trivial", effect: "differs" };
          return { id, scope: c.scope, effect: c.scope === "records" && c.none ? "none" : "differs" };
        }),
      );
      const madeOf = new Map(spec.flatMap((batch, b) => batch.map((c, i) => [raised[b]![i]!.id, raised[b]![i]!.scope === "records" || c.made] as const)));
      const scopeOf = new Map(raised.flat().map((r) => [r.id, r.scope] as const));
      // The reviews to give, in order; an empty review once none is left.
      const queue: Raised[][] = [raised[0]!, []];
      let lastReview: Raised[] = [];
      let lastResponse: TestEvent = answer();
      let batchIndex = 0;
      let afterBatch = false;
      let expectFinish = false;
      let batchesMade = 0;
      let t = begin();
      for (let steps = 0; ; steps++) {
        assert.ok(steps < 200, "the review did not end within 200 transitions");
        const c = last(t);
        switch (c.kind) {
          case "CallReviewer": {
            assert.ok(!expectFinish, `a review request after a batch made wholly without review (cycle ${c.round})`);
            assert.equal(c.parts, afterBatch ? "batch" : "all", `cycle ${c.round}`);
            afterBatch = false;
            lastReview = queue.shift() ?? [];
            t = advance(t.state, reviewOf(...lastReview.map(raisedSpec)));
            break;
          }
          case "CallPlanner":
            lastResponse = answer(...lastReview.map((r) => [r.id, "accepted", r.scope] as const));
            t = advance(t.state, lastResponse);
            break;
          case "CallInvestigation":
            t = advance(t.state, { ...(lastResponse as object), kind: "InvestigationDecoded" } as never);
            break;
          case "ObserveFile":
            t = advance(t.state, observed);
            break;
          case "AwaitBoundary":
            t = advance(t.state, { kind: "BoundaryReached", answers: [] });
            break;
          case "AmendRecords":
            assert.ok(c.issues.every((i) => scopeOf.get(i.id) === "records"), "an amendment of a correction that is not records");
            batchesMade++;
            expectFinish = true;
            t = advance(t.state, amended);
            break;
          case "CorrectInPlace": {
            batchesMade++;
            const outcomes = c.issues.map((i) => [i.id, madeOf.get(i.id) ?? true] as const);
            afterBatch = true;
            batchIndex++;
            const continues = outcomes.every(([, made]) => made) && batchIndex < raised.length;
            // The batch request raises the next batch's first correction alone; the full cycle after it the rest.
            const rest = continues ? raised[batchIndex]!.slice(1) : [];
            queue.splice(0, queue.length, ...(continues ? [[raised[batchIndex]![0]!], ...(rest.length === 0 ? [] : [rest]), []] : []));
            t = advance(t.state, fixed(...outcomes));
            break;
          }
          case "Finish": {
            assert.ok(!afterBatch, "the review finished where a batch was due its review");
            if (expectFinish) assert.equal(c.result, "converged");
            // Every batch up to the first that ends the sequence was reached.
            const ends = spec.findIndex((batch, b) => raised[b]!.every((r) => r.scope === "records") || raised[b]!.some((r, i) => r.scope === "trivial" && !batch[i]!.made));
            assert.equal(batchesMade, ends === -1 ? spec.length : ends + 1, `batches made (${c.result})`);
            return;
          }
          default:
            assert.fail(`unexpected command ${c.kind}`);
        }
      }
    }),
    { numRuns: 100 },
  );
});
