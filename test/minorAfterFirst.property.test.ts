// Issue #287 (property): a collecting code review never ends at its first cycle, and ends at the response of the
// first later cycle whose issues are all minor, and not before.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Result } from "effect";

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
type Answer = readonly [id: string, action: Action, scope: S.CorrectionScope, duplicateOf?: string, reverses?: string];
type SelfCorrection = readonly [id: string, newAction: "accepted" | "plan_error"];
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
import fc from "fast-check";

type Gen = Readonly<{ minor: boolean; action: "accepted" | "partially_accepted" | "rejected" }>;
test("(property) the review ends at the first cycle after the first whose issues are all minor, and never before", () => {
  fc.assert(
    fc.property(
      fc
        .array(fc.array(fc.record({ minor: fc.boolean(), action: fc.constantFrom<Gen["action"]>("accepted", "partially_accepted", "rejected") }), { minLength: 1, maxLength: 3 }), { minLength: 1, maxLength: 5 })
        .filter((cycles) => cycles[0]!.some((g) => g.minor)),
      (cycles) => {
        let t = advance(initialState(setup, { maxRounds: 30, maxIdleRounds: 30, countMinor: true }), { kind: "Begin", hash: "h0", text: "", log: [] });
        const endsAt = cycles.findIndex((c, k) => k >= 1 && c.every((g) => g.minor));
        for (const [k, gens] of cycles.entries()) {
          const n = k + 1;
          const ids = gens.map((_, i) => `W1-R${n}-${i + 1}`);
          t = cycle(t, reviewOf(...gens.map((g, i): Spec => [ids[i]!, "work", "differs", g.minor ? "minor" : "major"])), answer(...gens.map((g, i): Answer => [ids[i]!, g.action, "work"])));
          if (k === endsAt) {
            assert.equal(last(t).kind, "Finish", `cycle ${n}: ${JSON.stringify(last(t))}`);
            assert.ok(!t.commands.some((c) => c.kind === "CallReviewer"), `cycle ${n}`);
            return;
          }
          assert.equal(reviewerRound(t), n + 1, `cycle ${n}: ${JSON.stringify(last(t))}`);
        }
      },
    ),
    { numRuns: 200 },
  );
});

/**
 * W1-R1-2-1 (property): a later cycle of minor issues only, whatever disputes its response raises against cycle 1 (a
 * repetition under a new id not accepted, a reversal, a second clarification request), schedules no investigation and
 * ends the review at its response. Driven by hand, so a CallInvestigation is never answered silently.
 */
type Shape = "fresh" | "repeats" | "reverses" | "clarifiesAgain";
test("(property) a later minor-only cycle's disputes are not investigated, and the review ends at its response", () => {
  fc.assert(
    fc.property(fc.array(fc.constantFrom<Shape>("fresh", "repeats", "reverses", "clarifiesAgain"), { minLength: 1, maxLength: 3 }), (shapes) => {
      // Cycle 1: a major issue accepted, a minor issue rejected, a minor issue accepted, a minor issue whose clarification is requested.
      const one = cycle(
        begin(),
        reviewOf(["W1-R1-1", "work", "differs"], ["W1-R1-2", "work", "differs", "minor"], ["W1-R1-3", "work", "differs", "minor"], ["W1-R1-4", "work", "differs", "minor"]),
        answer(["W1-R1-1", "accepted", "work"], ["W1-R1-2", "rejected", "work"], ["W1-R1-3", "accepted", "work"], ["W1-R1-4", "clarification_requested", "work"]),
      );
      assert.equal(reviewerRound(one), 2);
      const clarifies = shapes.includes("clarifiesAgain");
      const raised: Spec[] = [];
      const answers: Answer[] = [];
      shapes.forEach((shape, i) => {
        if (shape === "clarifiesAgain") return;
        const id = `W1-R2-${i + 1}`;
        raised.push([id, "work", "differs", "minor"]);
        answers.push(shape === "repeats" ? [id, "rejected", "work", "W1-R1-2"] : shape === "reverses" ? [id, "rejected", "work", "", "W1-R1-3"] : [id, "rejected", "work"]);
      });
      if (clarifies) {
        raised.push(["W1-R1-4", "work", "differs", "minor"]);
        answers.push(["W1-R1-4", "clarification_requested", "work"]);
      }
      const response = answer(...answers);
      let next = advance(advance(one.state, reviewOf(...raised)).state, response);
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
      assert.ok(!commands.some((c) => c.kind === "CallInvestigation"), JSON.stringify(commands.map((c) => c.kind)));
      assert.equal(last(next).kind, "Finish", JSON.stringify(last(next)));
      assert.ok(!commands.some((c) => c.kind === "CallReviewer"), "no cycle 3");
    }),
    { numRuns: 100 },
  );
});
