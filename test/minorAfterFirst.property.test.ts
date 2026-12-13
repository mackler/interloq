// Issue #287 (property): a collecting code review never ends at its first cycle, and ends at the response of the
// first later cycle whose issues are all minor, and not before.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Result } from "effect";

import { advance as advanceState, initialState, type ReviewCommand, type ReviewEvent, type ReviewSetup, type ReviewState, roundCheckOf, type Transition } from "../src/reviewState.ts";
import * as prompts from "../src/prompts.ts";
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
 * W1-R1-2-1, W2-R1-5-1 (property): a later cycle of minor issues only, whatever disputes its response raises against a
 * generated cycle 1 (a repetition under a new id not accepted, a reversal, a second clarification request), schedules no
 * investigation and ends the review at its response. Both cycles are driven by hand, so a CallInvestigation is never
 * answered silently, and every command from cycle 2's review onward is kept. Cycle 1 has three or four issues (at least one
 * major, one minor rejected and one minor accepted; W3-R1-7-1), and cycle 2's shapes are drawn with it, a second
 * clarification request only against a cycle-1 issue whose clarification was requested.
 */
type Shape = "fresh" | "repeats" | "reverses" | "clarifiesAgain";
type FirstIssue = Readonly<{ minor: boolean; action: "accepted" | "rejected" | "clarification_requested" }>;
/** Answers each command in order, keeping every one, from the given transition's commands to Finish or CallReviewer. */
const driveFrom = (t: Transition, response: TestEvent): Readonly<{ end: Transition; commands: readonly ReviewCommand[] }> => {
  let next = t;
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
const firstIssue = fc.record({ minor: fc.boolean(), action: fc.constantFrom<FirstIssue["action"]>("accepted", "rejected", "clarification_requested") });
test("(property) a later minor-only cycle's disputes are not investigated, and the review ends at its response", () => {
  let clarifiesAgainDrawn = 0;
  fc.assert(
    fc.property(
      fc
        .array(firstIssue, { minLength: 2, maxLength: 4 })
        .filter((c) => c.some((g) => !g.minor) && c.some((g) => g.minor && g.action === "rejected") && c.some((g) => g.minor && g.action === "accepted"))
        .chain((first) => {
          // Each clarifiesAgain shape uses its own cycle-1 target whose clarification was requested.
          const have = first.filter((g) => g.action === "clarification_requested").length;
          const kinds: readonly Shape[] = have > 0 ? ["fresh", "repeats", "reverses", "clarifiesAgain"] : ["fresh", "repeats", "reverses"];
          return fc
            .array(fc.constantFrom<Shape>(...kinds), { minLength: 1, maxLength: 3 })
            .filter((shapes) => shapes.filter((s) => s === "clarifiesAgain").length <= have)
            .map((shapes) => [first, shapes] as const);
        }),
      ([first, shapes]) => {
        if (shapes.includes("clarifiesAgain")) clarifiesAgainDrawn++;
        assert.ok(first.length >= 3 && first.length <= 4, String(first.length));
        const ids = first.map((_, i) => `W1-R1-${i + 1}`);
        const of = (p: (g: FirstIssue) => boolean): readonly string[] => ids.filter((_, i) => p(first[i]!));
        const rejected = of((g) => g.action === "rejected");
        const accepted = of((g) => g.action === "accepted");
        const clarified = [...of((g) => g.action === "clarification_requested")];

        const responseOne = answer(...first.map((g, i): Answer => [ids[i]!, g.action, "work"]));
        const one = driveFrom(advance(advance(begin().state, reviewOf(...first.map((g, i): Spec => [ids[i]!, "work", "differs", g.minor ? "minor" : "major"]))).state, responseOne), responseOne);
        assert.equal(reviewerRound(one.end), 2, JSON.stringify(last(one.end)));

        const raised: Spec[] = [];
        const answers: Answer[] = [];
        shapes.forEach((shape, j) => {
          const id = `W1-R2-${j + 1}`;
          if (shape === "clarifiesAgain") {
            const target = clarified.shift()!;
            raised.push([target, "work", "differs", "minor"]);
            answers.push([target, "clarification_requested", "work"]);
            return;
          }
          raised.push([id, "work", "differs", "minor"]);
          answers.push(
            shape === "repeats" ? [id, "rejected", "work", rejected[j % rejected.length]!] : shape === "reverses" ? [id, "rejected", "work", "", accepted[j % accepted.length]!] : [id, "rejected", "work"],
          );
        });
        const response = answer(...answers);
        const reviewed = advance(one.end.state, reviewOf(...raised));
        const two = driveFrom(advance(reviewed.state, response), response);
        const commands = [...reviewed.commands, ...two.commands];
        assert.ok(!commands.some((c) => c.kind === "CallInvestigation"), JSON.stringify(commands.map((c) => c.kind)));
        assert.equal(last(two.end).kind, "Finish", JSON.stringify(last(two.end)));
        assert.ok(!commands.some((c) => c.kind === "CallReviewer"), "no cycle 3");
      },
    ),
    { numRuns: 100 },
  );
  assert.ok(clarifiesAgainDrawn > 0, "clarifiesAgain drawn");
});

/**
 * W2-R2-1, W2-R2-2-1 (property): cycle 1's corrections, each records, check or trivial and accepted with that scope, are
 * all withdrawn by rejected self-corrections in a later cycle of fresh minor issues rejected: the review converges, makes
 * nothing, and names the cycle's minor issues after the withdrawal line.
 */
const IN_PLACE_SCOPES = ["records", "check", "trivial"] as const;
test("(property) a later minor-only cycle that withdraws every pending correction names its minor issues", () => {
  fc.assert(
    fc.property(
      fc.array(fc.record({ minor: fc.boolean(), scope: fc.constantFrom(...IN_PLACE_SCOPES) }), { minLength: 1, maxLength: 3 }),
      fc.integer({ min: 1, max: 3 }),
      (first, later) => {
        const ids = first.map((_, i) => `W1-R1-${i + 1}`);
        const responseOne = answer(...first.map((g, i): Answer => [ids[i]!, "accepted", g.scope]));
        const one = driveFrom(advance(advance(begin().state, reviewOf(...first.map((g, i): Spec => [ids[i]!, g.scope, "differs", g.minor ? "minor" : "major"]))).state, responseOne), responseOne);
        assert.equal(reviewerRound(one.end), 2, JSON.stringify(last(one.end)));
        const minorIds = Array.from({ length: later }, (_, j) => `W1-R2-${j + 1}`);
        const response = answerWith(
          ids.map((id): SelfCorrection => [id, "rejected"]),
          ...minorIds.map((id): Answer => [id, "rejected", "work"]),
        );
        const reviewed = advance(one.end.state, reviewOf(...minorIds.map((id): Spec => [id, "work", "differs", "minor"])));
        const two = driveFrom(advance(reviewed.state, response), response);
        const commands = [...reviewed.commands, ...two.commands];
        assert.deepEqual(last(two.end), { kind: "Finish", result: "converged" });
        assert.ok(!commands.some((c) => c.kind === "AmendRecords" || c.kind === "CorrectInPlace"), JSON.stringify(commands.map((c) => c.kind)));
        const line = prompts.minorConvergedLine("Work review 1", 2, { collected: [], notAccepted: minorIds });
        const sayAt = commands.findIndex((c) => c.kind === "Say" && c.text.includes(line));
        assert.ok(sayAt >= 0, "the minor line said");
        assert.ok(commands.some((c) => c.kind === "Converse" && c.markdown.includes(line)), "the minor line written");
        const withdrawnAt = commands.findIndex((c) => c.kind === "Say" && c.text.includes("withdrawn"));
        assert.ok(withdrawnAt >= 0 && withdrawnAt < sayAt, "the withdrawal line said before it");
      },
    ),
    { numRuns: 100 },
  );
});
