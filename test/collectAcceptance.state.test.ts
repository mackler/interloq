import assert from "node:assert/strict";
import { test } from "node:test";
import { Result } from "effect";
import fc from "fast-check";
import { advance as advanceState, initialState, type ReviewCommand, type ReviewEvent, type ReviewSetup, type ReviewState, roundCheckOf, type Transition } from "../src/reviewState.ts";
import { type IssueId, validateReview } from "../src/round.ts";
import * as S from "../src/schema.ts";
import type { Action, LogEntry, PlannerResponse, Review } from "../src/schema.ts";
import * as prompts from "../src/prompts.ts";
import type { CollectedIssue } from "../src/correctionScope.ts";
import { issue, respond } from "./helpers.ts";

// Issue #252, S3 (requirements Q1): a collecting review does not leave at the first cycle with a correction due; it runs
// cycles until one raises no counted issue and then leaves with every accepted finding, or converges where none was
// accepted, the round limit bounding it.

const setup: ReviewSetup = { subject: { work: 1 }, heading: "Work review 1", fileLabel: "changes.diff", dirName: "work-review-1", phase: 1, idNumber: 1, proceed: null, hasAmend: false, onAcceptance: "collect", leaveOnDecision: true, onUnchanged: null, disputesSettledBy: "noWorkEffect", maxRounds: 5, maxIdleRounds: 9, countMinor: true };
type TestEvent = Exclude<ReviewEvent, Readonly<{ kind: "ReviewDecoded" | "ResponseDecoded" | "CorrectionDecoded" }>> | Readonly<{ kind: "ReviewDecoded"; review: Review }> | Readonly<{ kind: "ResponseDecoded"; response: PlannerResponse }>;
const complete = (s: ReviewState, e: TestEvent): ReviewEvent =>
  e.kind === "ReviewDecoded"
    ? { ...e, validated: Result.getOrThrow(validateReview(e.review)) }
    : e.kind === "ResponseDecoded"
      ? { ...e, costUsd: 0.1, round: Result.getOrThrow(roundCheckOf(s)(e.response)) }
      : e;
const advance = (s: ReviewState, e: TestEvent): Transition => advanceState(s, complete(s, e));
const run = (first: Transition, ...events: TestEvent[]): Transition => events.reduce((t, e) => advance(t.state, e), first);
const begin = (extra: Partial<ReviewSetup> = {}, maxRounds = 5, log: LogEntry[] = []): Transition =>
  advance(initialState({ ...setup, ...extra }, { maxRounds, maxIdleRounds: 9, countMinor: true }), { kind: "Begin", hash: "h0", text: "", log });
const last = (t: Transition): ReviewCommand => t.commands[t.commands.length - 1]!;
const reviewOf = (...ids: string[]): TestEvent => ({ kind: "ReviewDecoded", review: { issues: ids.map((id) => issue(id)) } });
const answer = (pairs: [string, Action][]): TestEvent => ({ kind: "ResponseDecoded", response: respond(pairs as [string, "accepted"][]) });
const observed: TestEvent = { kind: "FileObserved", hash: "h0", text: "" };
const said = (t: Transition): string => t.commands.flatMap((c) => (c.kind === "Say" ? [c.text] : c.kind === "Converse" ? [c.markdown] : [])).join("\n");
const opensLimit = (t: Transition): boolean => t.commands.some((c) => c.kind === "OpenBeside" && c.beside.question.kind === "limit");

test("S3 (1): a round with an accepted issue is followed by the next round's review, not by the end", () => {
  const t = run(begin(), reviewOf("A"), answer([["A", "accepted"]]), observed);
  assert.equal(last(t).kind, "CallReviewer");
  assert.deepEqual(t.state.collected, [{ id: "A", round: 1, scope: "work", made: null }]);
});

test("S3 (2): a later review with no counted issue leaves with revise and the collected line, and no agreement block", () => {
  const t = run(begin(), reviewOf("A"), answer([["A", "accepted"]]), observed, reviewOf());
  assert.deepEqual(last(t), { kind: "Finish", result: "revise" });
  const text = said(t);
  assert.ok(text.includes(prompts.collectedLeaveLine("Work review 1", 2, [{ id: "A" as IssueId, round: 1, scope: "work", made: null }])));
  assert.ok(!text.includes(prompts.reviewConvergedMarkdown("Work review 1", 2, "changes.diff", prompts.passNoun({ work: 1 }))));
});

test("S3 (3): a collecting loop with nothing accepted converges at a review with no counted issue", () => {
  const t = run(begin(), reviewOf("A"), answer([["A", "rejected"]]), observed, reviewOf());
  assert.deepEqual(last(t), { kind: "Finish", result: "converged" });
});

test("S3 (4): at the limit with a finding collected, the review leaves with revise and opens no limit question", () => {
  const t = run(begin({}, 2), reviewOf("A"), answer([["A", "accepted"]]), observed, reviewOf("B"), answer([["B", "rejected"]]), observed);
  assert.deepEqual(last(t), { kind: "Finish", result: "revise" });
  assert.ok(!opensLimit(t));
  assert.ok(said(t).includes(prompts.collectedLimitLine("Work review 1", 2)));
});

test("S3 (5): a cycle whose only counted issue is a clarification raised again under its id does not end the loop", () => {
  const t = run(begin(), reviewOf("A"), answer([["A", "clarification_requested"]]), observed, reviewOf("A"));
  assert.notEqual(last(t).kind, "Finish");
});

test("S3 (6): leave behaves as before: one round with an acceptance ends with revise", () => {
  const t = run(begin({ onAcceptance: "leave" }), reviewOf("A"), answer([["A", "accepted"]]));
  assert.deepEqual(last(t), { kind: "Finish", result: "revise" });
});

test("S3 (7): a collecting loop at its limit with nothing accepted leaves with revise; a continuing one is extended", () => {
  const collect = run(begin({}, 1), reviewOf("A"), answer([["A", "rejected"]]), observed);
  assert.deepEqual(last(collect), { kind: "Finish", result: "revise" });
  assert.ok(!opensLimit(collect));
  assert.equal(collect.state.limit, 1);
  const cont = run(begin({ onAcceptance: "continue", subject: { plan: 1 }, dirName: "planning-1", proceed: "proceed" }, 1), reviewOf("A"), answer([["A", "rejected"]]), observed);
  assert.equal(last(cont).kind, "CallReviewer");
  assert.ok(opensLimit(cont));
  assert.equal(cont.state.limit, 2);
});

test("S3 (property): a collecting loop ends only at a review with no counted issue or at the limit, revise exactly where a correction was due or the limit was reached", () => {
  const cycle = fc.record({ issues: fc.integer({ min: 0, max: 2 }), accept: fc.boolean() });
  fc.assert(
    fc.property(fc.array(cycle, { minLength: 1, maxLength: 6 }), fc.integer({ min: 1, max: 4 }), (cycles, maxRounds) => {
      let t = begin({}, maxRounds);
      let due = false;
      for (const [k, c] of cycles.entries()) {
        const round = k + 1;
        const ids = Array.from({ length: c.issues }, (_, i) => `W1-R${round}-${i + 1}`);
        t = advance(t.state, reviewOf(...ids));
        if (c.issues === 0) {
          assert.deepEqual(last(t), { kind: "Finish", result: due ? "revise" : "converged" });
          return;
        }
        assert.notEqual(last(t).kind, "Finish");
        t = run(t, answer(ids.map((id) => [id, c.accept ? "accepted" : "rejected"])), observed);
        due = due || c.accept;
        if (round >= maxRounds) {
          assert.deepEqual(last(t), { kind: "Finish", result: "revise" });
          return;
        }
        assert.equal(last(t).kind, "CallReviewer");
      }
    }),
    { numRuns: 300 },
  );
});

// Issue #267: a collecting review whose every collected correction both agents stated records-only amends the
// execution's report and converges; any correction stated work, a disagreement or a self-correction re-plans.
const scopedReview = (...issues: readonly (readonly [string, S.CorrectionScope])[]): TestEvent => ({ kind: "ReviewDecoded", review: { issues: issues.map(([id, scope]) => ({ ...issue(id), [S.CORRECTION_SCOPE_FIELD]: scope })) } });
const scopedAnswer = (pairs: readonly (readonly [string, Action, S.CorrectionScope])[], selfCorrections: PlannerResponse["self_corrections"] = []): TestEvent => ({
  kind: "ResponseDecoded",
  response: respond([], { self_corrections: selfCorrections, dispositions: pairs.map(([id, action, scope]) => ({ id, action, rationale: "r", duplicate_of: "", reverses: "", [S.CORRECTION_SCOPE_FIELD]: scope }) as never) }),
});
const amended: TestEvent = { kind: "RecordsAmended" };
const records = (id: string, round: number) => ({ id: id as IssueId, round, scope: "records" as const, made: null });

test("issue #267 (1), issue #269: a correction both agents state records amends the report, and the next cycle reviews it before the loop converges", () => {
  const before = run(begin(), scopedReview(["A", "records"]), scopedAnswer([["A", "partially_accepted", "records"]]), observed, reviewOf());
  assert.deepEqual(last(before), { kind: "AmendRecords", round: 2, issues: [records("A", 1)] });
  assert.ok(said(before).includes(prompts.recordsAmendedLine("Work review 1", 2, [records("A", 1)])));
  assert.ok(!said(before).includes(prompts.collectedLeaveLine("Work review 1", 2, [records("A", 1)])));
  const t = advance(before.state, amended);
  assert.equal(last(t).kind, "CallReviewer");
  assert.deepEqual(t.state.collected, [{ ...records("A", 1), made: 2 }]);
  const ended = advance(t.state, reviewOf());
  assert.deepEqual(last(ended), { kind: "Finish", result: "converged" });
  assert.ok(said(ended).includes(prompts.madeInPlaceConvergedLine("Work review 1", 3, [{ ...records("A", 1), made: 2 }])));
  assert.ok(!said(ended).includes(prompts.reviewConvergedMarkdown("Work review 1", 3, "changes.diff", prompts.passNoun({ work: 1 }))));
});

// Issue #269: checks and trivial edits are made in place too, and reviewed in the next cycle; a work correction leaves with all.
const scoped = (id: string, round: number, scope: S.CorrectionScope, made: number | null = null) => ({ id: id as IssueId, round, scope, made });
const corrected = (...outcomes: readonly (readonly [string, boolean])[]): TestEvent => ({ kind: "CorrectedInPlace", outcomes: outcomes.map(([id, made]) => ({ id, made })) });

test("issue #269 (1): check and trivial corrections, then a review with no counted issue, are made in place with the line", () => {
  const t = run(begin(), scopedReview(["A", "check"], ["B", "trivial"], ["C", "records"]), scopedAnswer([["A", "accepted", "check"], ["B", "accepted", "trivial"], ["C", "accepted", "records"]]), observed, reviewOf());
  const issues = [scoped("A", 1, "check"), scoped("B", 1, "trivial"), scoped("C", 1, "records")];
  assert.deepEqual(last(t), { kind: "CorrectInPlace", round: 2, issues });
  assert.ok(said(t).includes(prompts.correctingInPlaceLine("Work review 1", 2, issues)));
  const next = advance(t.state, corrected(["A", true], ["B", true], ["C", true]));
  assert.equal(last(next).kind, "CallReviewer");
  assert.ok(next.commands.some((c) => c.kind === "Checkpoint"));
  const made = issues.map((i) => ({ ...i, made: 2 }));
  const ended = advance(next.state, reviewOf());
  assert.deepEqual(last(ended), { kind: "Finish", result: "converged" });
  assert.ok(said(ended).includes(prompts.madeInPlaceConvergedLine("Work review 1", 3, made)));
});

test("issue #269 (2): a correction reported not made becomes work, and the next end leaves for planning naming both", () => {
  const t = run(begin(), scopedReview(["A", "check"], ["B", "trivial"]), scopedAnswer([["A", "accepted", "check"], ["B", "accepted", "trivial"]]), observed, reviewOf());
  const next = advance(t.state, corrected(["A", true], ["B", false]));
  assert.equal(last(next).kind, "CallReviewer");
  const ended = advance(next.state, reviewOf());
  assert.deepEqual(last(ended), { kind: "Finish", result: "revise" });
  assert.ok(said(ended).includes(prompts.collectedLeaveLine("Work review 1", 3, [scoped("B", 1, "work")], [scoped("A", 1, "check", 2)])));
});

test("issue #269 (3): a correction made in cycle 2 and a work correction accepted in cycle 3 leave together, the line naming both", () => {
  const t = run(begin(), scopedReview(["A", "check"]), scopedAnswer([["A", "accepted", "check"]]), observed, reviewOf());
  const next = advance(t.state, corrected(["A", true]));
  const ended = run(next, scopedReview(["B", "work"]), scopedAnswer([["B", "accepted", "work"]]), observed, reviewOf());
  assert.deepEqual(last(ended), { kind: "Finish", result: "revise" });
  const line = prompts.collectedLeaveLine("Work review 1", 4, [scoped("B", 3, "work")], [scoped("A", 1, "check", 2)]);
  assert.ok(said(ended).includes(line), said(ended));
  assert.ok(line.includes("A") && line.includes("B"));
});

test("issue #269 (4): differing kinds of one id are work; a correction re-accepted after it was made is pending again", () => {
  const differing = run(begin(), scopedReview(["A", "check"]), scopedAnswer([["A", "accepted", "check"]]), observed, scopedReview(["A", "trivial"]), scopedAnswer([["A", "accepted", "trivial"]]), observed);
  assert.deepEqual(differing.state.collected, [scoped("A", 1, "work")]);
  const t = run(begin(), scopedReview(["A", "check"]), scopedAnswer([["A", "accepted", "check"]]), observed, reviewOf());
  const again = run(advance(t.state, corrected(["A", true])), scopedReview(["A", "check"]), scopedAnswer([["A", "accepted", "check"]]), observed, reviewOf());
  assert.deepEqual(last(again), { kind: "CorrectInPlace", round: 4, issues: [scoped("A", 3, "check")] });
});

test("issue #269 (5): CorrectedInPlace outside a batch changes nothing", () => {
  const t = run(begin(), reviewOf("A"));
  const after = advance(t.state, corrected(["A", true]));
  assert.deepEqual(after.commands, []);
});

test("issue #267 (2): a work correction, a disagreement or a self-correction still leaves with revise and the new leave line", () => {
  const work = run(begin(), scopedReview(["A", "records"], ["B", "work"]), scopedAnswer([["A", "accepted", "records"], ["B", "accepted", "work"]]), observed, reviewOf());
  assert.deepEqual(last(work), { kind: "Finish", result: "revise" });
  assert.ok(said(work).includes(prompts.collectedLeaveLine("Work review 1", 2, [records("A", 1), { id: "B" as IssueId, round: 1, scope: "work", made: null }])));
  const disagreement = run(begin(), scopedReview(["A", "records"]), scopedAnswer([["A", "accepted", "work"]]), observed, reviewOf());
  assert.deepEqual(last(disagreement), { kind: "Finish", result: "revise" });
  const self = run(begin(), scopedReview(["A", "records"]), scopedAnswer([["A", "accepted", "records"]], [{ id: "", new_action: "plan_error", explanation: "x", concern: "c", remedy: "m", resolution: null } as never]), observed, reviewOf());
  assert.deepEqual(last(self), { kind: "Finish", result: "revise" });
});

test("issue #267 (3): an id accepted records and then work is work; nothing collected converges; the limit still leaves", () => {
  const promoted = run(begin(), scopedReview(["A", "records"]), scopedAnswer([["A", "accepted", "records"]]), observed, scopedReview(["A", "work"]), scopedAnswer([["A", "accepted", "work"]]), observed, reviewOf());
  assert.deepEqual(last(promoted), { kind: "Finish", result: "revise" });
  assert.deepEqual(promoted.state.collected, [{ id: "A", round: 1, scope: "work", made: null }]);
  assert.deepEqual(last(run(begin(), reviewOf())), { kind: "Finish", result: "converged" });
  const limit = run(begin({}, 1), scopedReview(["A", "records"]), scopedAnswer([["A", "accepted", "records"]]), observed);
  assert.deepEqual(last(limit), { kind: "Finish", result: "revise" });
});

test("issue #267 (property): revise iff a work acceptance or a self-correction occurred; else amend the accepted ids, each with its first cycle", () => {
  const scope = fc.constantFrom<S.CorrectionScope>("work", "records");
  const newIssue = fc.record({ action: fc.constantFrom<Action>("accepted", "partially_accepted", "rejected", "no_change_needed"), issueScope: scope, dispositionScope: scope });
  const cycle = fc.record({ fresh: fc.array(newIssue, { maxLength: 2 }), repeats: fc.array(fc.record({ pick: fc.nat(), accept: fc.constantFrom<Action>("accepted", "partially_accepted"), issueScope: scope, dispositionScope: scope }), { maxLength: 1 }), selfCorrection: fc.boolean() });
  fc.assert(
    fc.property(fc.array(cycle, { minLength: 1, maxLength: 4 }), fc.boolean(), (cycles, withSelf) => {
      let t = begin({}, 10);
      const first = new Map<string, number>();
      let work = false;
      for (const [k, c] of cycles.entries()) {
        const round = k + 1;
        const accepted = [...first.keys()];
        const repeated = accepted.length === 0 ? [] : c.repeats.map((r) => ({ ...r, id: accepted[r.pick % accepted.length]! })).filter((r, i, all) => all.findIndex((x) => x.id === r.id) === i);
        const fresh = c.fresh.map((f, i) => ({ ...f, id: `W1-R${round}-${i + 1}` }));
        const all = [...fresh.map((f) => ({ id: f.id, action: f.action, issueScope: f.issueScope, dispositionScope: f.dispositionScope })), ...repeated.map((r) => ({ id: r.id, action: r.accept, issueScope: r.issueScope, dispositionScope: r.dispositionScope }))];
        if (all.length === 0) break;
        const self = withSelf && c.selfCorrection;
        t = advance(t.state, scopedReview(...all.map((a) => [a.id, a.issueScope] as const)));
        t = run(t, scopedAnswer(all.map((a) => [a.id, a.action, a.dispositionScope] as const), self ? [{ id: "", new_action: "plan_error", explanation: "x", concern: "c", remedy: "m", resolution: null } as never] : []), observed);
        for (const a of all) {
          if (a.action !== "accepted" && a.action !== "partially_accepted") continue;
          if (!first.has(a.id)) first.set(a.id, round);
          if (!(a.issueScope === "records" && a.dispositionScope === "records")) work = true;
        }
        if (self) work = true;
        if (last(t).kind !== "CallReviewer") return;
      }
      const end = advance(t.state, reviewOf());
      const ended = last(end);
      if (work) assert.deepEqual(ended, { kind: "Finish", result: "revise" });
      else if (first.size === 0) assert.deepEqual(ended, { kind: "Finish", result: "converged" });
      else {
        assert.deepEqual(ended, { kind: "AmendRecords", round: end.state.round, issues: [...first].map(([id, round]) => records(id, round)) });
        // Issue #269: the next cycle reviews the amendment, and a review with no counted issue then converges.
        const reviewed = advance(end.state, amended);
        assert.equal(last(reviewed).kind, "CallReviewer");
        assert.deepEqual(last(advance(reviewed.state, reviewOf())), { kind: "Finish", result: "converged" });
      }
    }),
    { numRuns: 300 },
  );
});

// Issue #267, S9 (W1-R1-1): the answers open beside the review are read before the amendment, and a correction whose
// rejected self-correction follows its acceptance is withdrawn, not amended.
const withdraw = (id: string) => ({ id, new_action: "rejected", explanation: "x", concern: "c", remedy: "m", resolution: null }) as never;
const investigated = (pairs: readonly (readonly [string, Action, S.CorrectionScope])[], selfs: PlannerResponse["self_corrections"]): TestEvent => ({ ...(scopedAnswer(pairs, selfs) as Readonly<{ kind: "ResponseDecoded"; response: PlannerResponse }>), kind: "InvestigationDecoded" }) as never;
const completeAll = (s: ReviewState, e: TestEvent): ReviewEvent => (e.kind === ("InvestigationDecoded" as string) ? ({ ...(e as object), costUsd: 0.1, round: Result.getOrThrow(roundCheckOf(s)((e as unknown as { response: PlannerResponse }).response)) } as ReviewEvent) : complete(s, e));
const runAll = (first: Transition, ...events: TestEvent[]): Transition => events.reduce((t, e) => advanceState(t.state, completeAll(t.state, e)), first);
/** A boundary read with no answer, where the transition awaits one: questions still open beside the review are read first. */
const drained = (t: Transition): Transition => (last(t).kind === "AwaitBoundary" ? advance(t.state, { kind: "BoundaryReached", answers: [] }) : t);
const disputeKeys = (t: Transition): readonly string[] => t.commands.flatMap((c) => (c.kind === "OpenBeside" && c.beside.question.kind === "dispute" ? [c.beside.key] : []));
/** A cycle 1 accepting A records, a cycle 2 withdrawing A's correction beside a rejected Z, its investigation, and cycle 3 with no counted issue. */
const withdrawal = (): Transition =>
  runAll(begin(), scopedReview(["A", "records"]), scopedAnswer([["A", "accepted", "records"]]), observed, scopedReview(["Z", "records"]), scopedAnswer([["Z", "rejected", "records"]], [withdraw("A")]), investigated([["Z", "rejected", "records"]], [withdraw("A")]), observed, reviewOf());

test("issue #267 S9 (1): a withdrawn records correction with its question open: the boundary first, no AmendRecords", () => {
  const t = withdrawal();
  assert.equal(last(t).kind, "AwaitBoundary");
  assert.ok(!t.commands.some((c) => c.kind === "AmendRecords"));
  const [key] = disputeKeys(t);
  assert.ok(key !== undefined);
  for (const answers of [[], [{ key: key!, text: prompts.PLANNER_POSITION }]]) {
    const ended = advance(t.state, { kind: "BoundaryReached", answers });
    assert.deepEqual(last(ended), { kind: "Finish", result: "converged" });
    assert.ok(!ended.commands.some((c) => c.kind === "AmendRecords"));
    assert.ok(said(ended).includes(prompts.correctionsWithdrawnLine("Work review 1", [records("A", 1)])), said(ended));
  }
  const codex = advance(t.state, { kind: "BoundaryReached", answers: [{ key: key!, text: prompts.REVIEWER_POSITION }] });
  assert.deepEqual(last(codex), { kind: "Finish", result: "revise" });
});

test("issue #267 S9 (2): a rejected self-correction in a round that also reviews the id withdraws nothing", () => {
  const t = runAll(begin(), scopedReview(["A", "records"]), scopedAnswer([["A", "partially_accepted", "records"]]), observed, scopedReview(["A", "records"]), scopedAnswer([["A", "rejected", "records"]], [withdraw("A")]));
  const ended = runAll(t, ...(last(t).kind === "CallInvestigation" ? [investigated([["A", "rejected", "records"]], [withdraw("A")])] : []), observed, reviewOf());
  const drainedEnd = last(ended).kind === "AwaitBoundary" ? advance(ended.state, { kind: "BoundaryReached", answers: [] }) : ended;
  assert.deepEqual(last(drainedEnd), { kind: "AmendRecords", round: drainedEnd.state.round, issues: [records("A", 1)] });
});

test("issue #267 S9 (3): an authority-resolution question open at the end: AmendRecords only after the boundary; the resolution chosen revises", () => {
  const withResolution = { ...(scopedAnswer([["A", "partially_accepted", "records"]]) as Readonly<{ kind: "ResponseDecoded"; response: PlannerResponse }>) };
  const response = { ...withResolution.response, dispositions: withResolution.response.dispositions.map((d) => ({ ...d, resolution: { text: "both", changes: ["requirement 2"] } })) };
  const t = run(begin(), scopedReview(["A", "records"]), { kind: "ResponseDecoded", response }, observed, reviewOf());
  assert.equal(last(t).kind, "AwaitBoundary");
  assert.ok(!t.commands.some((c) => c.kind === "AmendRecords"));
  const [key] = disputeKeys(t);
  const none = advance(t.state, { kind: "BoundaryReached", answers: [] });
  assert.deepEqual(last(none), { kind: "AmendRecords", round: 2, issues: [records("A", 1)] });
  assert.equal(last(drained(advance(none.state, amended))).kind, "CallReviewer");
  assert.deepEqual(last(advance(t.state, { kind: "BoundaryReached", answers: [{ key: key!, text: prompts.RESOLUTION_POSITION }] })), { kind: "Finish", result: "revise" });
});

test("issue #267 S9 (4): two records ids, one withdrawn: AmendRecords carries the other, and both lines are said", () => {
  const t = runAll(begin(), scopedReview(["A", "records"], ["B", "records"]), scopedAnswer([["A", "accepted", "records"], ["B", "accepted", "records"]]), observed, scopedReview(["Z", "records"]), scopedAnswer([["Z", "rejected", "records"]], [withdraw("A")]), investigated([["Z", "rejected", "records"]], [withdraw("A")]), observed, reviewOf());
  const boundary = advance(t.state, { kind: "BoundaryReached", answers: [] });
  assert.deepEqual(last(boundary), { kind: "AmendRecords", round: 3, issues: [records("B", 1)] });
  assert.ok(said(boundary).includes(prompts.recordsAmendedLine("Work review 1", 3, [records("B", 1)])));
  assert.ok(said(boundary).includes(prompts.correctionsWithdrawnLine("Work review 1", [records("A", 1)])));
  const ended = drained(advance(boundary.state, amended));
  assert.equal(last(ended).kind, "CallReviewer");
  assert.deepEqual(last(drained(advance(ended.state, reviewOf()))), { kind: "Finish", result: "converged" });
});

test("issue #267 S9 (property): driving every transition, the loop revises, amends exactly the corrections not withdrawn, or converges, as a reference model predicts", () => {
  // Weighted toward records, so that records-only reviews, and their withdrawals, are common.
  const scope = fc.constantFrom<S.CorrectionScope>("records", "records", "records", "work");
  const fresh = fc.record({ action: fc.constantFrom<Action>("accepted", "partially_accepted", "rejected", "no_change_needed"), issueScope: scope, dispositionScope: scope });
  const repeat = fc.record({ pick: fc.nat(), action: fc.constantFrom<Action>("accepted", "partially_accepted", "rejected"), issueScope: scope, dispositionScope: scope });
  const self = fc.record({ pick: fc.option(fc.nat(), { nil: null }), action: fc.constantFrom<"accepted" | "plan_error" | "rejected">("accepted", "plan_error", "rejected"), alsoReviewed: fc.boolean() });
  const cycle = fc.record({ fresh: fc.array(fresh, { minLength: 1, maxLength: 2 }), repeats: fc.array(repeat, { maxLength: 1 }), selfs: fc.array(self, { maxLength: 1 }) });
  const answerKind = fc.constantFrom<"none" | "planner" | "reviewer">("none", "none", "planner", "reviewer");
  fc.assert(
    fc.property(fc.array(cycle, { minLength: 1, maxLength: 4 }), fc.array(answerKind, { minLength: 8, maxLength: 8 }), (cycles, answerKinds) => {
      // The reference model: each collected id's first cycle, its scope, and whether its correction stands withdrawn.
      const model = new Map<string, { round: number; work: boolean; withdrawn: boolean }>();
      let codexAnswered = false;
      let answerAt = 0;
      const predicted = (): "revise" | "converged" => (codexAnswered || [...model.values()].some((m) => m.work) ? "revise" : "converged");
      const amendIds = (): CollectedIssue[] => [...model].filter(([, m]) => !m.withdrawn).map(([id, m]) => records(id, m.round));
      // Drives the loop from a transition until it asks for the next review or finishes; returns null at a Finish it checked.
      // `final` is true for the review with no counted issue, the sequence's last: only there may the loop amend or end,
      // except right after a boundary whose answer adopted Codex's position in a dispute (W2-R1-S9-2); the round limit
      // (10) is never reached by the four generated cycles.
      const drive = (t0: Transition, response: TestEvent | null, final: boolean): Transition | null => {
        let t = t0;
        let amendedWith: readonly CollectedIssue[] | null = null;
        let codexAtBoundary = false;
        for (let steps = 0; steps < 50; steps++) {
          const c = last(t);
          switch (c.kind) {
            case "CallReviewer":
              return t;
            case "CallPlanner":
              t = runAll(t, response!);
              break;
            case "CallInvestigation":
              t = runAll(t, { ...(response as object), kind: "InvestigationDecoded" } as never);
              break;
            case "ObserveFile":
              t = advance(t.state, observed);
              break;
            case "AwaitBoundary": {
              const answers = t.state.beside.flatMap((b) => {
                if (b.question.kind !== "dispute") return [];
                const kind = answerKinds[answerAt++ % answerKinds.length]!;
                if (kind === "reviewer") codexAnswered = codexAtBoundary = true;
                return kind === "none" ? [] : [{ key: b.key, text: kind === "planner" ? prompts.PLANNER_POSITION : prompts.REVIEWER_POSITION }];
              });
              t = advance(t.state, { kind: "BoundaryReached", answers });
              break;
            }
            case "AmendRecords":
              assert.ok(final, `an amendment before the review with no counted issue: ${JSON.stringify(c)}`);
              assert.equal(predicted(), "converged");
              assert.deepEqual(c.issues, amendIds());
              amendedWith = c.issues;
              t = advance(t.state, amended);
              // Issue #269: the next cycle reviews the amendment; it raises nothing, so the loop ends at its boundary.
              assert.equal(last(t).kind === "AwaitBoundary" ? last(advance(t.state, { kind: "BoundaryReached", answers: [] })).kind : last(t).kind, "CallReviewer");
              if (last(t).kind === "AwaitBoundary") t = advance(t.state, { kind: "BoundaryReached", answers: [] });
              t = advance(t.state, reviewOf());
              break;
            case "Finish": {
              assert.ok(c.result === "revise" || c.result === "converged", JSON.stringify(c));
              assert.ok(final || (codexAtBoundary && c.result === "revise"), `the loop ended before the review with no counted issue: ${JSON.stringify(c)}`);
              assert.equal(c.result, predicted());
              if (c.result === "converged") assert.deepEqual(amendedWith ?? [], amendIds());
              return null;
            }
            default:
              assert.fail(`a command the property cannot drive: ${c.kind}`);
          }
        }
        assert.fail("the loop did not reach a review or an end");
      };
      let t: Transition | null = begin({}, 10);
      for (const [k, c] of cycles.entries()) {
        const round = k + 1;
        const known = [...model.keys()];
        const repeats = known.length === 0 ? [] : c.repeats.map((r) => ({ ...r, id: known[r.pick % known.length]! }));
        const freshIssues = c.fresh.map((f, i) => ({ ...f, id: `W1-R${round}-${i + 1}` }));
        const issues = [...freshIssues, ...repeats];
        const selfs = c.selfs.flatMap((sc) => {
          if (sc.pick === null) return sc.action === "rejected" ? [] : [{ ...sc, id: "" }];
          if (known.length === 0) return [];
          const id = known[sc.pick % known.length]!;
          return issues.some((i) => i.id === id) && !sc.alsoReviewed ? [] : !issues.some((i) => i.id === id) && sc.alsoReviewed ? [] : [{ ...sc, id }];
        });
        const reviewedIds = new Set(issues.map((i) => i.id));
        const response = scopedAnswer(issues.map((i) => [i.id, i.action, i.dispositionScope] as const), selfs.map((sc) => ({ id: sc.id, new_action: sc.action, explanation: "x", concern: "c", remedy: "m", resolution: null }) as never));
        t = advance(t!.state, scopedReview(...issues.map((i) => [i.id, i.issueScope] as const)));
        // The model, applied as appendRound and collectedAfter read the round.
        for (const i of issues) {
          if (i.action !== "accepted" && i.action !== "partially_accepted") continue;
          const was = model.get(i.id);
          const work = !(i.issueScope === "records" && i.dispositionScope === "records");
          model.set(i.id, { round: was?.round ?? round, work: (was?.work ?? false) || work, withdrawn: false });
        }
        for (const sc of selfs) {
          if (sc.id === "") {
            model.set(`W1-S${round}-${selfs.indexOf(sc) + 1}`, { round, work: true, withdrawn: false });
            continue;
          }
          if (reviewedIds.has(sc.id)) continue;
          const was = model.get(sc.id)!;
          model.set(sc.id, sc.action === "rejected" ? { ...was, withdrawn: true } : { ...was, work: true });
        }
        t = drive(t, response, false);
        if (t === null) return;
      }
      t = advance(t!.state, reviewOf());
      assert.equal(drive(t, null, true), null);
    }),
    { numRuns: 300 },
  );
});

// Issue #269 (property, the requirements' words): at a review with no counted issue the loop leaves for planning exactly
// where some pending accepted correction is work, naming every accepted correction; otherwise it amends (all records) or
// makes them in place, and starts the next cycle; or it converges where nothing is pending.
test("issue #269 (property): leave with all where a pending correction is work; else amend or correct in place and review again", () => {
  const kind = fc.constantFrom<S.CorrectionScope>(...S.CorrectionScope.literals);
  const fresh = fc.record({ action: fc.constantFrom<Action>("accepted", "partially_accepted", "rejected"), issueScope: kind, dispositionScope: kind });
  fc.assert(
    fc.property(fc.array(fc.array(fresh, { minLength: 1, maxLength: 3 }), { minLength: 1, maxLength: 3 }), fc.array(fc.boolean(), { minLength: 9, maxLength: 9 }), (cycles, madeFlags) => {
      let t = begin({}, 20);
      const model = new Map<string, { round: number; scope: S.CorrectionScope }>();
      for (const [k, issues] of cycles.entries()) {
        const round = k + 1;
        const ids = issues.map((f, i) => ({ ...f, id: `W1-R${round}-${i + 1}` }));
        t = run(t, scopedReview(...ids.map((i) => [i.id, i.issueScope] as const)), scopedAnswer(ids.map((i) => [i.id, i.action, i.dispositionScope] as const)), observed);
        for (const i of ids) {
          if (i.action === "rejected") continue;
          model.set(i.id, { round, scope: i.issueScope === i.dispositionScope ? i.issueScope : "work" });
        }
        assert.equal(last(t).kind, "CallReviewer");
      }
      t = advance(t.state, reviewOf());
      const n = t.state.round;
      const pending = [...model].map(([id, m]) => scoped(id, m.round, m.scope));
      const c = last(t);
      if (pending.length === 0) return assert.deepEqual(c, { kind: "Finish", result: "converged" });
      if (pending.some((p) => p.scope === "work")) {
        assert.deepEqual(c, { kind: "Finish", result: "revise" });
        assert.ok(said(t).includes(prompts.collectedLeaveLine("Work review 1", n, pending)));
        return;
      }
      const allRecords = pending.every((p) => p.scope === "records");
      assert.deepEqual(c, { kind: allRecords ? "AmendRecords" : "CorrectInPlace", round: n, issues: pending });
      const outcomes = pending.map((p, k) => [p.id, allRecords || madeFlags[k % madeFlags.length]!] as const);
      const next = advance(t.state, allRecords ? amended : corrected(...outcomes));
      assert.equal(last(next).kind, "CallReviewer");
      const ended = last(advance(next.state, reviewOf()));
      assert.deepEqual(ended, { kind: "Finish", result: outcomes.every(([, made]) => made) ? "converged" : "revise" });
    }),
    { numRuns: 300 },
  );
});
