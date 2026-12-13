// Issue #288: in a collecting code review, an issue the implementer accepts as a repetition (duplicate_of) of a
// correction accepted in an earlier cycle and still pending does not keep the review going; a repetition of a correction
// made in place still counts, and a repetition not accepted keeps behavior 7's re-raise pause.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Result } from "effect";
import fc from "fast-check";
import { advance as advanceState, initialState, type ReviewCommand, type ReviewEvent, type ReviewSetup, type ReviewState, roundCheckOf, type Transition } from "../src/reviewState.ts";
import { validateReview } from "../src/round.ts";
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
type Answer = readonly [id: string, action: Action, scope: S.CorrectionScope, duplicateOf?: string];
type SelfCorrection = readonly [id: string, newAction: "accepted" | "plan_error"];
const answerWith = (selfCorrections: readonly SelfCorrection[], ...pairs: Answer[]): TestEvent => ({
  kind: "ResponseDecoded",
  response: respond([], {
    dispositions: pairs.map(([id, action, scope, dup]) => ({ id, action, rationale: "r", duplicate_of: dup ?? "", reverses: "", concern: "c", remedy: "m", resolution: null, [S.CORRECTION_SCOPE_FIELD]: scope })) as never,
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

/** Cycle 1 of #280's code review 3: the header defect (major, work) and the joined lines (minor, trivial), both accepted. */
const cycleOne = (countMinor = true): Transition =>
  cycle(begin(countMinor), reviewOf(["W1-R1-1", "work", "differs"], ["W1-R1-1-1", "trivial", "differs", "minor"]), answer(["W1-R1-1", "accepted", "work"], ["W1-R1-1-1", "accepted", "trivial"]));

test("(1) #280's case: a cycle that repeats both pending corrections ends the review and leaves for the revision", () => {
  const one = cycleOne();
  assert.equal(reviewerRound(one), 2);
  const t = cycle(one, reviewOf(["W1-R2-1", "work", "differs"], ["W1-R2-1-1", "trivial", "differs", "minor"]), answer(["W1-R2-1", "accepted", "work", "W1-R1-1"], ["W1-R2-1-1", "accepted", "trivial", "W1-R1-1-1"]));
  assert.deepEqual(last(t), { kind: "Finish", result: "revise" });
  assert.ok(said(t).includes("other than repetitions of corrections already collected"), said(t));
  assert.ok(said(t).includes("W1-R2-1 repeats W1-R1-1"), said(t));
  assert.ok(said(t).includes("W1-R2-1-1 repeats W1-R1-1-1"), said(t));
  // The leave line names the cycle-1 corrections among those the revision carries out.
  assert.ok(said(t).includes("(W1-R1-1, W1-R1-1-1, cycle 1;"), said(t));
});

test("(2) a repetition of a correction made in place still counts", () => {
  let t = cycle(begin(), reviewOf(["T", "trivial", "differs"], ["R", "records", "differs"]), answer(["T", "accepted", "trivial"], ["R", "accepted", "records"]));
  t = advance(t.state, reviewOf());
  assert.equal(last(t).kind, "CorrectInPlace", JSON.stringify(last(t)));
  t = settle(advance(t.state, { kind: "CorrectedInPlace", outcomes: [{ id: "T", made: true }, { id: "R", made: true }] }), observed);
  assert.equal(reviewerRound(t), 3);
  t = cycle(t, reviewOf(["X", "trivial", "differs"]), answer(["X", "accepted", "trivial", "T"]));
  assert.equal(reviewerRound(t), 4, JSON.stringify(last(t)));
});

test("(3) a rejected repetition keeps the review going", () => {
  const reply = answer(["W1-R2-1", "rejected", "work", "W1-R1-1"]);
  const t = cycle(cycleOne(), reviewOf(["W1-R2-1", "work", "differs"]), reply);
  assert.equal(reviewerRound(t), 3, JSON.stringify(last(t)));
});

test("(4) a pending repetition beside a fresh accepted counted issue goes on to the next cycle", () => {
  const t = cycle(cycleOne(), reviewOf(["W1-R2-1", "work", "differs"], ["W1-R2-2", "work", "differs"]), answer(["W1-R2-1", "accepted", "work", "W1-R1-1"], ["W1-R2-2", "accepted", "work"]));
  assert.equal(reviewerRound(t), 3);
});

test("(5) a pending repetition beside a fresh minor issue the severity rule leaves out ends the review", () => {
  const t = cycle(cycleOne(false), reviewOf(["W1-R2-1", "work", "differs"], ["W1-R2-2", "work", "differs", "minor"]), answer(["W1-R2-1", "accepted", "work", "W1-R1-1"], ["W1-R2-2", "accepted", "work"]));
  assert.deepEqual(last(t), { kind: "Finish", result: "revise" });
});

test("(6) a pending repetition beside a fresh records issue made without review ends the review, the line naming the repetition", () => {
  const t = cycle(cycleOne(), reviewOf(["W1-R2-1", "work", "differs"], ["W1-R2-2", "records", "none"]), answer(["W1-R2-1", "accepted", "work", "W1-R1-1"], ["W1-R2-2", "accepted", "records"]));
  assert.deepEqual(last(t), { kind: "Finish", result: "revise" });
  assert.ok(said(t).includes("raised no counted issue in cycle 2 other than repetitions of corrections already collected"), said(t));
  assert.ok(!said(t).includes("raised only"), said(t));
});

test("(7) issue #273's closing round with no repetition and a fresh severity-excluded accepted issue goes on as before", () => {
  const t = cycle(begin(false), reviewOf(["A", "records", "none"], ["B", "work", "differs", "minor"]), answer(["A", "accepted", "records"], ["B", "accepted", "work"]));
  assert.equal(reviewerRound(t), 2);
});

const cycleOneIds = ["W1-R1-1", "W1-R1-2", "W1-R1-3"];
type Kind = "repeat" | "partial" | "rejected" | "fresh";
test("(property) cycle 2 goes on exactly where some counted issue is not an accepted repetition of a pending correction", () => {
  fc.assert(
    fc.property(
      fc.array(fc.constantFrom<S.CorrectionScope>("work", "trivial", "records"), { minLength: 1, maxLength: 3 }).filter((ss) => ss.includes("work")),
      fc.array(fc.record({ kind: fc.constantFrom<Kind>("repeat", "partial", "rejected", "fresh"), target: fc.nat() }), { minLength: 1, maxLength: 4 }),
      fc.option(fc.constantFrom<"accepted" | "plan_error">("accepted", "plan_error")),
      (scopes, issues, selfAction) => {
        const ids = cycleOneIds.slice(0, scopes.length);
        let t = cycle(begin(), reviewOf(...ids.map((id, i): Spec => [id, scopes[i]!, "differs"])), answer(...ids.map((id, i): Answer => [id, "accepted", scopes[i]!])));
        assert.equal(reviewerRound(t), 2);
        const raised = issues.map((g, i) => ({ ...g, id: `W1-R2-${i + 1}`, of: ids[g.target % ids.length]! }));
        // An effective self-correction of an id cycle 2 does not review: a cycle-1 id no cycle-2 issue repeats, else a
        // generated id (validateRound turns "" with plan_error into W1-S2-1).
        const unrepeated = ids.find((id) => !raised.some((g) => g.kind !== "fresh" && g.of === id));
        const selfCorrections: readonly SelfCorrection[] = selfAction === null ? [] : [unrepeated === undefined ? ["", "plan_error"] : [unrepeated, selfAction]];
        const reply = answerWith(selfCorrections, ...raised.map((g): Answer => (g.kind === "fresh" ? [g.id, "accepted", "work"] : [g.id, g.kind === "repeat" ? "accepted" : g.kind === "partial" ? "partially_accepted" : "rejected", "work", g.of])));
        t = cycle(t, reviewOf(...raised.map((g): Spec => [g.id, "work", "differs"])), reply);
        const goesOn = raised.some((g) => g.kind === "rejected" || g.kind === "fresh") || selfAction !== null;
        if (goesOn) assert.equal(reviewerRound(t), 3, JSON.stringify(last(t)));
        else {
          assert.deepEqual(last(t), { kind: "Finish", result: "revise" });
          assert.ok(said(t).includes("already collected"), said(t));
          for (const g of raised) assert.ok(said(t).includes(`${g.id} repeats ${g.of}`), said(t));
        }
      },
    ),
    { numRuns: 60 },
  );
});

test("(property) a repetition of a correction made in place always leads to the next cycle", () => {
  fc.assert(
    fc.property(fc.constantFrom<Action>("accepted", "partially_accepted"), fc.constantFrom<S.CorrectionScope>("work", "trivial"), (action, scope) => {
      let t = cycle(begin(), reviewOf(["T", "trivial", "differs"]), answer(["T", "accepted", "trivial"]));
      t = advance(t.state, reviewOf());
      t = settle(advance(t.state, { kind: "CorrectedInPlace", outcomes: [{ id: "T", made: true }] }), observed);
      assert.equal(reviewerRound(t), 3);
      t = cycle(t, reviewOf(["X", scope, "differs"]), answer(["X", action, scope, "T"]));
      assert.equal(reviewerRound(t), 4, JSON.stringify(last(t)));
    }),
    { numRuns: 20 },
  );
});
