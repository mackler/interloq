// Issue #273: a records-only objection Codex states changes nothing in the work, and every records-only objection once
// the execution's report was corrected in this code review, does not count toward the review's agreement, is amended in
// place, and is reviewed by no further cycle; since issue #300 a batch of records corrections alone is made without
// review, and the cycle after any other batch calls the batch request alone.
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

test("(a) a records issue Codex states changes nothing counts 0, gets a response, is amended, and the loop converges with no further cycle", () => {
  const reviewed = run(begin(), reviewOf(["A", "records", "none"]));
  assert.equal(counted(reviewed), 0);
  assert.equal(last(reviewed).kind, "CallPlanner");
  const t = run(reviewed, answer(["A", "accepted", "records"]), observed);
  assert.deepEqual(last(t), { kind: "AmendRecords", round: 1, issues: [entry("A", 1, "records", true)] });
  assert.ok(said(t).includes(prompts.recordsAmendedLine("Work review 1", 1, [entry("A", 1, "records", true)])), said(t));
  assert.ok(!said(t).includes(prompts.reviewConvergedMarkdown("Work review 1", 1, "changes.diff", prompts.passNoun({ work: 1 }))));
  // (e) the batch's event: every correction made without review.
  assert.deepEqual(batches(t), [{ _tag: "CorrectionsBatched", subject: { work: 1 }, round: 1, reviewed: [], withoutReview: ["A"], outcomeFollows: true }]);
  const ended = batched(t, amended);
  assert.deepEqual(last(ended), { kind: "Finish", result: "converged" });
  assert.ok(!ended.commands.some((c) => c.kind === "CallReviewer"));
  assert.ok(said(ended).includes(prompts.madeInPlaceConvergedLine("Work review 1", 1, [entry("A", 1, "records", true, 1)])), said(ended));
  assert.equal(ended.state.reportCorrected, true);
});

test("(b) Claude Code states work on it: the round goes on to a next cycle and the correction is pending work", () => {
  const t = run(begin(), reviewOf(["A", "records", "none"]), answer(["A", "accepted", "work"]), observed);
  assert.equal(call(t).round, 2);
  assert.deepEqual(t.state.collected, [entry("A", 1, "work", false)]);
  assert.ok(!said(t).includes(prompts.reviewConvergedMarkdown("Work review 1", 1, "changes.diff", prompts.passNoun({ work: 1 }))));
});

// Issue #300: a batch of records alone is made without review and ends the review, so the report's correction (Q2) is
// exercised by a first batch of a records correction beside a trivial edit, whose next cycle sends the batch request alone.
test("(c) after a first batch that corrected the report the next cycle calls the batch request alone, and a records issue raised again with an effect is made without review (Q2)", () => {
  let t = run(begin(), reviewOf(["A", "records", "differs"], ["B", "trivial", "differs"]));
  assert.equal(counted(t), 2);
  t = run(t, answer(["A", "accepted", "records"], ["B", "accepted", "trivial"]), observed);
  assert.equal(call(t).parts, "all");
  t = run(t, reviewOf());
  assert.deepEqual(last(t), { kind: "CorrectInPlace", round: 2, issues: [entry("A", 1, "records", false), entry("B", 1, "trivial", false)] });
  assert.deepEqual(batches(t).map((b) => [b.reviewed, b.withoutReview]), [[["A", "B"], []]]);
  t = batched(t, { kind: "CorrectedInPlace", outcomes: [{ id: "A", made: true }, { id: "B", made: true }] });
  assert.equal(call(t).parts, "batch");
  assert.deepEqual(call(t).withoutReview, []);
  t = run(t, reviewOf(["A", "records", "differs"]));
  assert.equal(counted(t), 0);
  assert.equal(last(t).kind, "CallPlanner");
  t = run(t, answer(["A", "accepted", "records"]), observed);
  assert.deepEqual(last(t), { kind: "AmendRecords", round: 3, issues: [entry("A", 3, "records", true)] });
  const ended = batched(t, amended);
  assert.deepEqual(last(ended), { kind: "Finish", result: "converged" });
});

test("(d) a mixed batch: CorrectInPlace, the next cycle calls the batch request alone, names the exempt id as made without review and not as exempt", () => {
  let t = run(begin(), reviewOf(["A", "records", "none"], ["B", "trivial", "differs"]));
  assert.equal(counted(t), 1);
  t = run(t, answer(["A", "accepted", "records"], ["B", "accepted", "trivial"]), observed, reviewOf());
  const issues = [entry("A", 1, "records", true), entry("B", 1, "trivial", false)];
  assert.deepEqual(last(t), { kind: "CorrectInPlace", round: 2, issues });
  assert.ok(said(t).includes(prompts.correctingInPlaceLine("Work review 1", 2, issues)));
  assert.deepEqual(batches(t).map((b) => [b.reviewed, b.withoutReview]), [[["B"], ["A"]]]);
  t = batched(t, { kind: "CorrectedInPlace", outcomes: [{ id: "A", made: true }, { id: "B", made: true }] });
  const c = call(t);
  assert.equal(c.parts, "batch");
  assert.deepEqual(c.withoutReview, ["A"]);
  assert.deepEqual(c.exempt, [{ id: "B", round: 2 }]);
});

test("(f) a records issue with an effect before any report correction counts as before", () => {
  assert.equal(counted(run(begin(), reviewOf(["A", "records", "differs"]))), 1);
});

test("(g) with countMinor off, a minor records issue is neither counted nor a closing round; a major one is", () => {
  assert.equal(counted(run(begin({}, false), reviewOf(["A", "records", "none", "minor"], ["B", "work", "differs"]))), 1);
  const minor = run(begin({}, false), reviewOf(["A", "records", "none", "minor"]));
  assert.equal(counted(minor), 0);
  assert.deepEqual(last(minor), { kind: "Finish", result: "converged" });
  assert.equal(minor.state.current.uncounted.size, 0);
  const major = run(begin({}, false), reviewOf(["A", "records", "none"]));
  assert.equal(counted(major), 0);
  assert.equal(last(major).kind, "CallPlanner");
  assert.deepEqual([...major.state.current.uncounted], ["A"]);
});

test("(h) a question open beside the review: a batch made wholly without review reads its answer before it finishes", () => {
  // Cycle 1 rejects a work issue, so the idle limit of 1 opens its question beside the review.
  let t = run(begin({ maxIdleRounds: 1 }), reviewOf(["Z", "work", "differs"]), answer(["Z", "rejected", "work"]), observed);
  assert.ok(t.state.beside.some((b) => b.question.kind === "idle"));
  t = drained(t);
  t = drained(run(t, reviewOf(["A", "records", "none"]), answer(["A", "accepted", "records"]), observed));
  assert.equal(last(t).kind, "AmendRecords");
  const held = batched(t, amended);
  assert.equal(last(held).kind, "AwaitBoundary");
  assert.ok(!said(held).includes("made 1 correction in place"), said(held));
  const key = held.state.beside.find((b) => b.question.kind === "idle")!.key;
  const ended = advance(held.state, { kind: "BoundaryReached", answers: [{ key, text: "go on" }] });
  assert.deepEqual(last(ended), { kind: "Finish", result: "converged" });
  assert.ok(said(ended).includes(prompts.madeInPlaceConvergedLine("Work review 1", 2, [entry("A", 2, "records", true, 2)])), said(ended));
});

test("(h) an answer for Codex's position read after a batch made wholly without review turns the end into revise, with no converged line", () => {
  // Z is rejected until its dispute opens beside the review.
  let t = begin();
  for (let k = 0; k < 4 && t.state.beside.every((b) => b.question.kind !== "dispute"); k++) {
    const reject = answer(["Z", "rejected", "work"]);
    t = settle(advance(drained(t).state, reviewOf(["Z", "work", "differs"])), reject);
    t = settle(advance(t.state, reject), reject);
  }
  assert.ok(t.state.beside.some((b) => b.question.kind === "dispute"), "a dispute is open beside the review");
  t = drained(run(drained(t), reviewOf(["A", "records", "none"]), answer(["A", "accepted", "records"]), observed));
  assert.equal(last(t).kind, "AmendRecords", JSON.stringify(last(t)));
  const held = batched(t, amended);
  assert.equal(last(held).kind, "AwaitBoundary");
  const key = held.state.beside.find((b) => b.question.kind === "dispute")!.key;
  const ended = advance(held.state, { kind: "BoundaryReached", answers: [{ key, text: prompts.REVIEWER_POSITION }] });
  assert.deepEqual(last(ended), { kind: "Finish", result: "revise" });
  assert.ok(!said(ended).includes("correction in place"), said(ended));
});

test("(i) in a closing round, a rejection or an acceptance as work sends the review to a next cycle with no agreement block", () => {
  for (const reply of [answer(["A", "rejected", "records"]), answer(["A", "accepted", "work"])]) {
    const t = run(begin(), reviewOf(["A", "records", "none"]), reply, observed);
    assert.equal(call(t).round, 2);
    assert.ok(!said(t).includes(prompts.reviewConvergedMarkdown("Work review 1", 1, "changes.diff", prompts.passNoun({ work: 1 }))));
  }
});

test("(j) a mixed batch, then a work correction: the loop leaves with revise and still names the correction made without review as made", () => {
  let t = run(begin(), reviewOf(["A", "records", "none"], ["B", "trivial", "differs"]), answer(["A", "accepted", "records"], ["B", "accepted", "trivial"]), observed, reviewOf());
  t = batched(t, { kind: "CorrectedInPlace", outcomes: [{ id: "A", made: true }, { id: "B", made: true }] });
  t = run(t, reviewOf(["C", "work", "differs"]), answer(["C", "accepted", "work"]), observed, reviewOf());
  assert.deepEqual(last(t), { kind: "Finish", result: "revise" });
  assert.deepEqual(exemptOf(t.state.collected).map((m) => m.id).sort(), ["A", "B"]);
});

test("(k) an id made without review and accepted again as trivial is work over its history: it is pending work and never named as made without review", () => {
  // The plan's case (k) assumed such an id could be made again in a reviewed batch; agreedOver makes it work, so it is planned.
  let u = run(begin(), reviewOf(["A", "records", "none"], ["B", "trivial", "differs"]), answer(["A", "accepted", "records"], ["B", "accepted", "trivial"]), observed, reviewOf());
  u = batched(u, { kind: "CorrectedInPlace", outcomes: [{ id: "A", made: true }, { id: "B", made: true }] });
  assert.deepEqual(call(u).withoutReview, ["A"]);
  u = run(u, reviewOf(["A", "trivial", "differs"]), answer(["A", "accepted", "trivial"]), observed);
  assert.deepEqual(call(u).withoutReview, []);
  assert.ok(!call(u).exempt.some((m) => m.id === "A"), JSON.stringify(call(u).exempt));
  assert.ok(u.state.collected.some((c) => c.id === "A" && c.made === null && c.scope === "work" && !c.withoutReview));
  assert.deepEqual(last(run(u, reviewOf())), { kind: "Finish", result: "revise" });
});

test("(l) a correction made without review reported not made in a mixed batch becomes pending work, and the loop does not converge", () => {
  let t = run(begin(), reviewOf(["A", "records", "none"], ["B", "trivial", "differs"]), answer(["A", "accepted", "records"], ["B", "accepted", "trivial"]), observed, reviewOf());
  t = batched(t, { kind: "CorrectedInPlace", outcomes: [{ id: "A", made: false }, { id: "B", made: true }] });
  assert.deepEqual(t.state.collected.find((c) => c.id === "A"), entry("A", 1, "work", false));
  assert.equal(call(t).round, 3);
  assert.deepEqual(last(run(t, reviewOf())), { kind: "Finish", result: "revise" });
});

// Issue #273, W1-R1-1-2 (P2-R1-1): a closing round that leaves for planning names its own cycle as raising no counted issue.
test("(o) a closing round beside a pending work correction leaves with revise, its line naming the cycle as raising no counted issue", () => {
  let t = run(begin(), reviewOf(["W", "work", "differs"]), answer(["W", "accepted", "work"]), observed);
  assert.equal(call(t).round, 2);
  t = drained(run(t, reviewOf(["A", "records", "none"])));
  assert.equal(counted(t), 0);
  t = drained(settle(advance(t.state, answer(["A", "accepted", "records"])), answer(["A", "accepted", "records"])));
  assert.deepEqual(last(t), { kind: "Finish", result: "revise" });
  assert.ok(said(t).includes("raised no counted issue in cycle 2"), said(t));
  assert.ok(!said(t).includes("raised none in cycle 2"), said(t));
});

// Issue #273, W1-R1-2-1: with countMinor off, a minor records issue Codex states changes nothing is accepted beside a
// major one in a closing round; both are made without review and no further cycle follows.
test("(n) a closing round ends where every accepted correction is made without review, a minor one that never counted included", () => {
  let t = run(begin({}, false), reviewOf(["A", "records", "none"], ["B", "records", "none", "minor"]));
  assert.equal(counted(t), 0);
  assert.equal(last(t).kind, "CallPlanner");
  t = drained(settle(advance(t.state, answer(["A", "accepted", "records"], ["B", "accepted", "records"])), answer(["A", "accepted", "records"], ["B", "accepted", "records"])));
  assert.deepEqual(last(t), { kind: "AmendRecords", round: 1, issues: [entry("A", 1, "records", true), entry("B", 1, "records", true)] });
  const ended = drained(batched(t, amended));
  assert.deepEqual(last(ended), { kind: "Finish", result: "converged" });
  assert.ok(!ended.commands.some((c) => c.kind === "CallReviewer"));
  // The boundary: B accepted as work is pending work, so the next cycle runs.
  const work = run(begin({}, false), reviewOf(["A", "records", "none"], ["B", "records", "none", "minor"]), answer(["A", "accepted", "records"], ["B", "accepted", "work"]), observed);
  assert.equal(call(work).round, 2);
});

// The property: generated cycles of code-review issues against a reference model of counting, collection and batches.
type GenIssue = Readonly<{ scope: S.CorrectionScope; effect: Effect; minor: boolean; accept: boolean; agree: boolean }>;
const genIssue = fc.record({ scope: fc.constantFrom<S.CorrectionScope>("records", "records", "trivial", "work"), effect: fc.constantFrom<Effect>("none", "differs"), minor: fc.boolean(), accept: fc.boolean(), agree: fc.boolean() });
const genMade = fc.array(fc.boolean(), { minLength: 12, maxLength: 12 });
const genCycle = fc.record({ issues: fc.array(genIssue, { maxLength: 3 }), made: genMade });
type GenCycle = Readonly<{ issues: readonly GenIssue[]; made: readonly boolean[] }>;
// W2-R1-6-1: the closing shape of case (n), a major and a minor records issue Codex states change nothing, both
// accepted, the minor one agreed records or accepted as work; independent draws produce it well under 1% of runs.
const closingCycle = (agree: boolean, made: readonly boolean[]): GenCycle => ({
  issues: [
    { scope: "records", effect: "none", minor: false, accept: true, agree: true },
    { scope: "records", effect: "none", minor: true, accept: true, agree },
  ],
  made,
});
const genClosingCycle = fc.record({ agree: fc.boolean(), made: genMade }).map(({ agree, made }) => closingCycle(agree, made));
const genAnyCycle = fc.oneof({ arbitrary: genCycle, weight: 3 }, { arbitrary: genClosingCycle, weight: 1 });
const noneMade: readonly boolean[] = Array.from({ length: 12 }, () => false);

test("(property) uncounted records issues are made without review, never pending after their batch, and the review ends as the model says", () => {
  fc.assert(
    fc.property(fc.array(genAnyCycle, { minLength: 1, maxLength: 6 }), fc.boolean(), (cycles, countMinor) => {
      let t = begin({}, countMinor);
      let reportCorrected = false;
      let pending: { id: string; scope: S.CorrectionScope; withoutReview: boolean }[] = [];
      for (const [k, cycle] of cycles.entries()) {
        const round = k + 1;
        const ids = cycle.issues.map((_, i) => `W1-R${round}-${i + 1}`);
        t = advance(t.state, reviewOf(...cycle.issues.map((g, i): Spec => [ids[i]!, g.scope, g.effect, g.minor ? "minor" : "major"])));
        // Issue #287: a minor issue counts only in the review's first cycle; a later cycle's are set apart.
        const severityCounts = (g: GenIssue): boolean => !g.minor || (countMinor && round === 1);
        const minorIds = ids.filter((_, i) => countMinor && round > 1 && cycle.issues[i]!.minor);
        const uncounted = (g: GenIssue): boolean => g.scope === "records" && (reportCorrected || g.effect === "none");
        const modelCounted = cycle.issues.filter((g) => severityCounts(g) && !uncounted(g)).length;
        const closingIds = ids.filter((_, i) => severityCounts(cycle.issues[i]!) && uncounted(cycle.issues[i]!));
        assert.equal(counted(t), modelCounted);
        assert.ok(counted(t)! >= 0);
        let end = modelCounted === 0 && closingIds.length === 0 && minorIds.length === 0;
        if (!end) {
          assert.equal(last(t).kind, "CallPlanner", JSON.stringify(last(t)));
          const reply = answer(...cycle.issues.map((g, i): readonly [string, Action, S.CorrectionScope] => [ids[i]!, g.accept ? "accepted" : "rejected", g.agree ? g.scope : g.scope === "work" ? "records" : "work"]));
          t = settle(advance(t.state, reply), reply);
          const collected = cycle.issues.flatMap((g, i) => {
            if (!g.accept) return [];
            const agreed = g.agree ? g.scope : "work";
            return [{ id: ids[i]!, scope: agreed, withoutReview: uncounted(g) && agreed === "records" }];
          });
          pending = [...pending, ...collected];
          if (modelCounted === 0) {
            const closes = closingIds.every((id) => collected.some((c) => c.id === id && c.withoutReview)) && collected.every((c) => c.withoutReview || minorIds.includes(c.id));
            if (closes) end = true;
            else assert.equal(last(t).kind, "CallReviewer", JSON.stringify(last(t)));
          } else assert.equal(last(t).kind, "CallReviewer", JSON.stringify(last(t)));
        }
        for (const c of t.state.collected) if (c.withoutReview) assert.equal(c.scope, "records");
        if (!end) continue;
        t = drained(t);
        // The end of the review: revise where work is pending, the batch where anything else is, else convergence.
        if (pending.length === 0) {
          assert.deepEqual(last(t), { kind: "Finish", result: "converged" });
          return;
        }
        if (pending.some((c) => c.scope === "work")) {
          assert.deepEqual(last(t), { kind: "Finish", result: "revise" });
          // W1-R1-1-2: a closing round that leaves names its own cycle as raising no counted issue, a review with none as none.
          const closingRound = modelCounted === 0 && (closingIds.length > 0 || minorIds.length > 0);
          const leaveText = said(t);
          assert.equal(leaveText.includes(`raised no counted issue in cycle ${round}`), closingRound, leaveText);
          assert.equal(leaveText.includes(`raised none in cycle ${round}`), !closingRound, leaveText);
          return;
        }
        const allRecords = pending.every((c) => c.scope === "records");
        assert.equal(last(t).kind, allRecords ? "AmendRecords" : "CorrectInPlace");
        // Issue #300: a batch of records alone is made without review.
        if (allRecords) pending = pending.map((c) => ({ ...c, withoutReview: true }));
        const made = (i: number): boolean => allRecords || cycle.made[i]!;
        t = batched(t, allRecords ? amended : { kind: "CorrectedInPlace", outcomes: pending.map((c, i) => ({ id: c.id, made: made(i) })) });
        if (pending.some((c, i) => c.scope === "records" && made(i))) reportCorrected = true;
        const notMade = pending.filter((_, i) => !made(i));
        const reviewed = pending.filter((c, i) => made(i) && !c.withoutReview);
        for (const c of t.state.collected) if (c.made !== null) assert.ok(!t.state.collected.some((p) => p.id === c.id && p.made === null && p.withoutReview));
        if (notMade.length === 0 && reviewed.length === 0) {
          assert.deepEqual(last(t), { kind: "Finish", result: "converged" });
          assert.ok(!t.commands.some((c) => c.kind === "CallReviewer"));
          return;
        }
        assert.equal(call(t).parts, "batch");
        pending = notMade.map((c) => ({ ...c, scope: "work", withoutReview: false }));
      }
    }),
    {
      numRuns: 200,
      examples: [
        [[closingCycle(true, noneMade)], false],
        [[closingCycle(false, noneMade)], false],
      ],
    },
  );
});
