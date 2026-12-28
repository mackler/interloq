import assert from "node:assert/strict";
import { test } from "node:test";
import { Result } from "effect";
import fc from "fast-check";
import { advance as advanceState, exemptOf as exemptOfState, initialState, pendingListOf, reopenedByDecision, type ReviewCommand, type ReviewEvent, type ReviewSetup, type ReviewState, roundCheckOf, type Transition } from "../src/reviewState.ts";
import { type IssueId, validateReview } from "../src/round.ts";
import * as S from "../src/schema.ts";
import type { Action, LogEntry, PlannerResponse, Review } from "../src/schema.ts";
import * as prompts from "../src/prompts.ts";
import { type CollectedIssue, pendingOf, uncountedRecords } from "../src/correctionScope.ts";
import { issue, questionOf, respond } from "./helpers.ts";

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
  assert.deepEqual(t.state.collected, [{ id: "A", round: 1, scope: "work", made: null, withoutReview: false }]);
});

test("S3 (2): a later review with no counted issue leaves with revise and the collected line, and no agreement block", () => {
  const t = run(begin(), reviewOf("A"), answer([["A", "accepted"]]), observed, reviewOf());
  assert.deepEqual(last(t), { kind: "Finish", result: "revise" });
  const text = said(t);
  assert.ok(text.includes(prompts.collectedLeaveLine("Work review 1", 2, [{ id: "A" as IssueId, round: 1, scope: "work", made: null, withoutReview: false }])));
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
// execution's report; any correction stated work, a disagreement or a self-correction re-plans. Since issue #269 an
// amendment, like every batch made in place, resumes review, and the loop converges only at a later review with no
// counted issue.
const scopedReview = (...issues: readonly (readonly [string, S.CorrectionScope])[]): TestEvent => ({ kind: "ReviewDecoded", review: { issues: issues.map(([id, scope]) => ({ ...issue(id), [S.CORRECTION_SCOPE_FIELD]: scope })) } });
const scopedAnswer = (pairs: readonly (readonly [string, Action, S.CorrectionScope])[], selfCorrections: PlannerResponse["self_corrections"] = []): TestEvent => ({
  kind: "ResponseDecoded",
  response: respond([], { self_corrections: selfCorrections, dispositions: pairs.map(([id, action, scope]) => ({ id, action, rationale: "r", duplicate_of: "", reverses: "", [S.CORRECTION_SCOPE_FIELD]: scope }) as never) }),
});
const amended: TestEvent = { kind: "RecordsAmended" };
// Issue #300: a batch of records corrections alone is made without review, so each correction it carries is so marked.
const records = (id: string, round: number) => ({ id: id as IssueId, round, scope: "records" as const, made: null, withoutReview: true });
/** Issue #269, S12: a batch event, then the observation that follows it where the loop asks for one. */
const batched = (t: Transition, e: TestEvent): Transition => {
  const next = advance(t.state, e);
  return last(next).kind === "ObserveFile" ? advance(next.state, observed) : next;
};

test("issue #267 (1), issue #300: a correction both agents state records amends the report, made without review, and the loop converges", () => {
  const before = run(begin(), scopedReview(["A", "records"]), scopedAnswer([["A", "partially_accepted", "records"]]), observed, reviewOf());
  assert.deepEqual(last(before), { kind: "AmendRecords", round: 2, issues: [records("A", 1)] });
  assert.ok(said(before).includes(prompts.recordsAmendedLine("Work review 1", 2, [records("A", 1)])));
  assert.ok(!said(before).includes(prompts.collectedLeaveLine("Work review 1", 2, [records("A", 1)])));
  const ended = batched(before, amended);
  assert.ok(!ended.commands.some((c) => c.kind === "CallReviewer"));
  assert.deepEqual(ended.state.collected, [{ ...records("A", 1), made: 2 }]);
  assert.deepEqual(last(ended), { kind: "Finish", result: "converged" });
  assert.ok(said(ended).includes(prompts.madeInPlaceConvergedLine("Work review 1", 2, [{ ...records("A", 1), made: 2 }])));
  assert.ok(!said(ended).includes(prompts.reviewConvergedMarkdown("Work review 1", 2, "changes.diff", prompts.passNoun({ work: 1 }))));
});

// Issue #269: records and trivial edits are made in place too, and reviewed in the next cycle; a work correction leaves with all.
const scoped = (id: string, round: number, scope: S.CorrectionScope, made: number | null = null) => ({ id: id as IssueId, round, scope, made, withoutReview: false });
/** S33: a response event carrying one question of Claude Code's own for the developer. */
const withQuestion = (e: TestEvent): TestEvent => {
  const r = e as Extract<TestEvent, { kind: "ResponseDecoded" }>;
  return { ...r, response: { ...r.response, questions_for_user: [questionOf({ context: "c", question: "Which?", terms: [], options: [] })] } };
};
const corrected = (...outcomes: readonly (readonly [string, boolean])[]): TestEvent => ({ kind: "CorrectedInPlace", outcomes: outcomes.map(([id, made]) => ({ id, made })) });

test("issue #269 (1): trivial and records corrections, then a review with no counted issue, are made in place with the line", () => {
  const t = run(begin(), scopedReview(["A", "trivial"], ["B", "trivial"], ["C", "records"]), scopedAnswer([["A", "accepted", "trivial"], ["B", "accepted", "trivial"], ["C", "accepted", "records"]]), observed, reviewOf());
  const issues = [scoped("A", 1, "trivial"), scoped("B", 1, "trivial"), scoped("C", 1, "records")];
  assert.deepEqual(last(t), { kind: "CorrectInPlace", round: 2, issues });
  assert.ok(said(t).includes(prompts.correctingInPlaceLine("Work review 1", 2, issues)));
  const next = batched(t, corrected(["A", true], ["B", true], ["C", true]));
  assert.equal(last(next).kind, "CallReviewer");
  assert.ok(next.commands.some((c) => c.kind === "Checkpoint"));
  const made = issues.map((i) => ({ ...i, made: 2 }));
  const ended = advance(next.state, reviewOf());
  assert.deepEqual(last(ended), { kind: "Finish", result: "converged" });
  assert.ok(said(ended).includes(prompts.madeInPlaceConvergedLine("Work review 1", 3, made)));
});

test("issue #269 (2): a correction reported not made becomes work, and the next end leaves for planning naming both", () => {
  const t = run(begin(), scopedReview(["A", "trivial"], ["B", "trivial"]), scopedAnswer([["A", "accepted", "trivial"], ["B", "accepted", "trivial"]]), observed, reviewOf());
  const next = batched(t, corrected(["A", true], ["B", false]));
  assert.equal(last(next).kind, "CallReviewer");
  const ended = advance(next.state, reviewOf());
  assert.deepEqual(last(ended), { kind: "Finish", result: "revise" });
  assert.ok(said(ended).includes(prompts.collectedLeaveLine("Work review 1", 3, [scoped("B", 1, "work")], [scoped("A", 1, "trivial", 2)], 3)));
});

test("issue #269 (3): a correction made in cycle 2 and a work correction accepted in cycle 3 leave together, the line naming both", () => {
  const t = run(begin(), scopedReview(["A", "trivial"]), scopedAnswer([["A", "accepted", "trivial"]]), observed, reviewOf());
  const next = batched(t, corrected(["A", true]));
  const ended = run(next, scopedReview(["B", "work"]), scopedAnswer([["B", "accepted", "work"]]), observed, reviewOf());
  assert.deepEqual(last(ended), { kind: "Finish", result: "revise" });
  const line = prompts.collectedLeaveLine("Work review 1", 4, [scoped("B", 3, "work")], [scoped("A", 1, "trivial", 2)], 4);
  assert.ok(said(ended).includes(line), said(ended));
  assert.ok(line.includes("A") && line.includes("B"));
});

test("issue #269 (4): differing kinds of one id are work; a correction re-accepted after it was made is pending again", () => {
  const differing = run(begin(), scopedReview(["A", "records"]), scopedAnswer([["A", "accepted", "records"]]), observed, scopedReview(["A", "trivial"]), scopedAnswer([["A", "accepted", "trivial"]]), observed);
  assert.deepEqual(differing.state.collected, [scoped("A", 1, "work")]);
  const t = run(begin(), scopedReview(["A", "trivial"]), scopedAnswer([["A", "accepted", "trivial"]]), observed, reviewOf());
  const again = run(batched(t, corrected(["A", true])), scopedReview(["A", "trivial"]), scopedAnswer([["A", "accepted", "trivial"]]), observed, reviewOf());
  assert.deepEqual(last(again), { kind: "CorrectInPlace", round: 4, issues: [scoped("A", 3, "trivial")] });
});

test("issue #269 (5): CorrectedInPlace outside a batch changes nothing", () => {
  const t = run(begin(), reviewOf("A"));
  const after = advance(t.state, corrected(["A", true]));
  assert.deepEqual(after.commands, []);
});

test("issue #267 (2): a work correction, a disagreement or a self-correction still leaves with revise and the new leave line", () => {
  const work = run(begin(), scopedReview(["A", "records"], ["B", "work"]), scopedAnswer([["A", "accepted", "records"], ["B", "accepted", "work"]]), observed, reviewOf());
  assert.deepEqual(last(work), { kind: "Finish", result: "revise" });
  assert.ok(said(work).includes(prompts.collectedLeaveLine("Work review 1", 2, [records("A", 1), { id: "B" as IssueId, round: 1, scope: "work", made: null, withoutReview: false }])));
  const disagreement = run(begin(), scopedReview(["A", "records"]), scopedAnswer([["A", "accepted", "work"]]), observed, reviewOf());
  assert.deepEqual(last(disagreement), { kind: "Finish", result: "revise" });
  const self = run(begin(), scopedReview(["A", "records"]), scopedAnswer([["A", "accepted", "records"]], [{ id: "", new_action: "plan_error", explanation: "x", concern: "c", remedy: "m", resolution: null } as never]), observed, reviewOf());
  assert.deepEqual(last(self), { kind: "Finish", result: "revise" });
});

test("issue #267 (3): an id accepted records and then work is work; nothing collected converges; the limit still leaves", () => {
  const promoted = run(begin(), scopedReview(["A", "records"]), scopedAnswer([["A", "accepted", "records"]]), observed, scopedReview(["A", "work"]), scopedAnswer([["A", "accepted", "work"]]), observed, reviewOf());
  assert.deepEqual(last(promoted), { kind: "Finish", result: "revise" });
  assert.deepEqual(promoted.state.collected, [{ id: "A", round: 1, scope: "work", made: null, withoutReview: false }]);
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
        // Issue #300: the amendment is made without review and the loop converges.
        const reviewed = batched(end, amended);
        assert.deepEqual(last(reviewed), { kind: "Finish", result: "converged" });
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
  // Issue #300: the amendment is made without review; the unanswered question's boundary is read, and the loop converges.
  const ended = drained(batched(none, amended));
  assert.ok(!ended.commands.some((c) => c.kind === "CallReviewer"));
  assert.deepEqual(last(ended), { kind: "Finish", result: "converged" });
  assert.deepEqual(last(advance(t.state, { kind: "BoundaryReached", answers: [{ key: key!, text: prompts.RESOLUTION_POSITION }] })), { kind: "Finish", result: "revise" });
});

test("issue #267 S9 (4): two records ids, one withdrawn: AmendRecords carries the other, and both lines are said", () => {
  const t = runAll(begin(), scopedReview(["A", "records"], ["B", "records"]), scopedAnswer([["A", "accepted", "records"], ["B", "accepted", "records"]]), observed, scopedReview(["Z", "records"]), scopedAnswer([["Z", "rejected", "records"]], [withdraw("A")]), investigated([["Z", "rejected", "records"]], [withdraw("A")]), observed, reviewOf());
  const boundary = advance(t.state, { kind: "BoundaryReached", answers: [] });
  assert.deepEqual(last(boundary), { kind: "AmendRecords", round: 3, issues: [records("B", 1)] });
  assert.ok(said(boundary).includes(prompts.recordsAmendedLine("Work review 1", 3, [records("B", 1)])));
  assert.ok(said(boundary).includes(prompts.correctionsWithdrawnLine("Work review 1", [records("A", 1)])));
  // Issue #300: made without review, the loop converges.
  assert.deepEqual(last(drained(batched(boundary, amended))), { kind: "Finish", result: "converged" });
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
              t = batched(t, amended);
              // Issue #300: the amendment is made without review; the loop ends, at its boundary where a question is open.
              assert.ok(!t.commands.some((x) => x.kind === "CallReviewer"), "a records-only batch is reviewed");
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

// Issue #269 (property, the requirements' words; S15, W1-R1-S3-2): over arbitrary sequences of cycles, reviews with
// findings and reviews with none interspersed, ids repeating across cycles and after their correction was made, and
// batches whose corrections are made or not, the loop leaves for planning exactly where some pending accepted correction
// is work, naming every pending and every made correction; otherwise it amends (all records) or makes them in place and
// reviews again, or converges where nothing is pending; every cycle's review names the made corrections not pending again.
// W4-R2-3-1 (work review 4 of the run of 20 Dec 2026): the model also follows issue #273: once a batch corrected the
// report, a records issue is uncounted, so a cycle raising only such issues is a closing round, which ends the review
// where each is accepted records on both sides (its batch made without review, and converging once made), and goes on
// to a further cycle otherwise; corrections made without review are not exempt.
test("issue #269 (property): leave with all where a pending correction is work; else amend or correct in place and review again", () => {
  const kind = fc.constantFrom<S.CorrectionScope>(...S.CorrectionScope.literals);
  // W1-R1-S15-2: every action of the schema, the non-accepting ones included.
  const finding = fc.record({ id: fc.constantFrom("A", "B", "C"), action: fc.constantFrom<Action>(...S.Action.literals), issueScope: kind, dispositionScope: kind });
  // The actions agreedScope of src/correctionScope.ts treats as accepting; every other action collects nothing.
  const accepts = (a: Action): boolean => a === "accepted" || a === "partially_accepted";
  // S33 (W4-R2-1): a cycle whose response accepts its findings and asks the developer a question, answered non-empty.
  const accepting = fc.record({ id: fc.constantFrom("A", "B", "C"), action: fc.constantFrom<Action>("accepted", "partially_accepted"), issueScope: kind, dispositionScope: kind });
  const asking = fc.uniqueArray(accepting, { selector: (f) => f.id, minLength: 1, maxLength: 3 }).map((ask) => ({ ask }));
  // W4-R2-3-1: a cycle raising again the id of the latest batch alone, accepted, rejected, or with the scope disputed.
  const again = fc.record({ action: fc.constantFrom<Action>("accepted", "partially_accepted", "rejected"), issueScope: kind, dispositionScope: kind }).map((again) => ({ again }));
  const cycle = fc.oneof(fc.constant(null), fc.uniqueArray(finding, { selector: (f) => f.id, minLength: 1, maxLength: 3 }), asking, again);
  fc.assert(
    fc.property(fc.array(cycle, { minLength: 1, maxLength: 7 }), fc.array(fc.boolean(), { minLength: 9, maxLength: 9 }), (cycles, madeFlags) => {
      // The reference model: every entry, pending (made null) or made, in the order first collected.
      let entries: CollectedIssue[] = [];
      // Each id's kinds over its whole acceptance history in the review, a correction reported not made counted as work.
      const history = new Map<string, S.CorrectionScope[]>();
      // Issue #273 (Q2): whether a batch made a records correction, so the report was corrected.
      let reportCorrected = false;
      let lastBatched = "A";
      const uniform = (kinds: readonly S.CorrectionScope[]): S.CorrectionScope => (kinds.every((k) => k === kinds[0]) ? kinds[0]! : "work");
      const pending = () => entries.filter((e) => e.made === null);
      const made = () => entries.filter((e) => e.made !== null);
      /** The made corrections not pending again, each with its latest made entry. */
      const latestMade = () => {
        const open = new Set(pending().map((e) => e.id as string));
        const latest = new Map<string, CollectedIssue>();
        for (const e of made()) if (!open.has(e.id) && e.made! >= (latest.get(e.id)?.made ?? 0)) latest.set(e.id, e);
        return [...latest.values()];
      };
      const exemptAll = () => latestMade().map((e) => ({ id: e.id as string, round: e.made! }));
      // Issue #273: a correction made without review is not named exempt.
      const exemptModel = () => latestMade().filter((e) => !e.withoutReview).map((e) => ({ id: e.id as string, round: e.made! }));
      let flag = 0;
      let response: TestEvent | null = null;
      /** Drives the loop to its next review, batch or end; questions open beside it are read with no answer. */
      const drive = (t0: Transition): Transition => {
        let t = t0;
        for (let steps = 0; steps < 60; steps++) {
          const c = last(t);
          switch (c.kind) {
            case "CallReviewer":
            case "Finish":
            case "AmendRecords":
            case "CorrectInPlace":
            case "AskDecision":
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
            case "AwaitBoundary":
              t = advance(t.state, { kind: "BoundaryReached", answers: [] });
              break;
            default:
              assert.fail(`a command the property cannot drive: ${c.kind}`);
          }
        }
        assert.fail("the loop did not reach a review, a batch or an end");
      };
      /**
       * The end of the loop at cycle n, after a review with no counted issue or a closing round that ends it: agreement,
       * the leave, or the batch and what follows it. Null where the loop ended, else the transition at the next review.
       */
      const atEnd = (t0: Transition, n: number): Transition | null => {
        let t = t0;
        const end = last(t);
        if (pending().length === 0) {
          assert.deepEqual(end, { kind: "Finish", result: "converged" });
          if (made().length > 0) assert.ok(said(t).includes(prompts.madeInPlaceConvergedLine("Work review 1", n, made())), said(t));
          return null;
        }
        if (pending().some((e) => e.scope === "work")) {
          assert.deepEqual(end, { kind: "Finish", result: "revise" });
          assert.ok(said(t).includes(prompts.collectedLeaveLine("Work review 1", n, pending(), made(), n)), said(t));
          return null;
        }
        const allRecords = pending().every((e) => e.scope === "records");
        // Issue #300: a batch of records corrections alone is made without review.
        if (allRecords) entries = entries.map((e) => (e.made === null ? { ...e, withoutReview: true } : e));
        assert.deepEqual(end, { kind: allRecords ? "AmendRecords" : "CorrectInPlace", round: n, issues: pending() });
        // S23 (W2-R1-S15-1): the batch's line names exactly the pending corrections at this review.
        const batchLine = allRecords ? prompts.recordsAmendedLine("Work review 1", n, pending()) : prompts.correctingInPlaceLine("Work review 1", n, pending());
        assert.ok(said(t).includes(batchLine), said(t));
        const batch = pending();
        const outcomes = batch.map((e) => [e.id, allRecords || madeFlags[flag++ % madeFlags.length]!] as const);
        const madeIds = new Set(outcomes.filter(([, m]) => m).map(([id]) => id as string));
        entries = entries.map((e) => (e.made !== null ? e : madeIds.has(e.id) ? { ...e, made: n } : { ...e, scope: "work", withoutReview: false }));
        for (const [id, m] of outcomes) if (!m) history.get(id)!.push("work");
        reportCorrected ||= batch.some((e) => e.scope === "records" && madeIds.has(e.id));
        lastBatched = batch.at(-1)!.id;
        t = drive(batched(t, allRecords ? amended : corrected(...outcomes)));
        // Issue #273: a batch made wholly without review ends the review converged.
        if (madeIds.size === batch.length && batch.every((e) => e.withoutReview)) {
          assert.deepEqual(last(t), { kind: "Finish", result: "converged" });
          assert.ok(said(t).includes(prompts.madeInPlaceConvergedLine("Work review 1", n, made())), said(t));
          return null;
        }
        return t;
      };
      const exemptOf = (t: Transition) => (last(t) as Extract<ReviewCommand, { kind: "CallReviewer" }>).exempt;
      let t: Transition | null = begin({}, 20);
      for (const c of cycles) {
        if (c === null) {
          t = drive(advance(t.state, reviewOf()));
          t = atEnd(t, t.state.round);
          if (t === null) return;
        } else {
          const findings = Array.isArray(c) ? c : "ask" in c ? c.ask : [{ id: lastBatched, ...c.again }];
          const answered = scopedAnswer(findings.map((f) => [f.id, f.action, f.dispositionScope] as const));
          response = "ask" in c ? withQuestion(answered) : answered;
          const round = t.state.round;
          // Issue #273, called rather than restated: the issues uncounted at this review (the scripted work_effect differs).
          const uncounted = new Set(findings.filter((f) => uncountedRecords({ correctionScope: f.issueScope, workEffect: null } as never, reportCorrected)).map((f) => f.id));
          t = drive(run(t, scopedReview(...findings.map((f) => [f.id, f.issueScope] as const))));
          for (const f of findings) {
            if (!accepts(f.action)) continue;
            const kinds = [...(history.get(f.id) ?? []), f.issueScope === f.dispositionScope ? f.issueScope : "work"];
            history.set(f.id, kinds);
            const at = entries.findIndex((e) => e.id === f.id && e.made === null);
            const scope = uniform(kinds);
            const withoutReview = scope === "records" && uncounted.has(f.id);
            if (at < 0) entries = [...entries, { id: f.id as IssueId, round, scope, made: null, withoutReview }];
            else entries = entries.map((e, k) => (k === at ? { ...e, scope, withoutReview: withoutReview && e.withoutReview } : e));
          }
          if ("ask" in c) {
            // The developer answers the response's own question: the loop leaves on the decision, the round collected.
            assert.equal(last(t).kind, "AskDecision", JSON.stringify(last(t)));
            t = drive(advance(t.state, { kind: "DecisionGiven", text: "do it" }));
            assert.deepEqual(last(t), { kind: "Finish", result: "revise" });
            assert.deepEqual(exemptOfState(t.state.collected), exemptAll());
            assert.deepEqual(pendingListOf(t.state.collected), pending().map((e) => ({ id: e.id, round: e.round })));
            return;
          }
          // Issue #273: a closing round (no counted issue, some uncounted) ends the review at its response where each of
          // its issues was accepted and collected without review; any other answer goes on to a further cycle.
          const closes = uncounted.size === findings.length && findings.every((f) => accepts(f.action) && entries.some((e) => e.id === f.id && e.made === null && e.withoutReview));
          if (closes) {
            t = atEnd(t, round);
            if (t === null) return;
          }
        }
        assert.equal(last(t).kind, "CallReviewer", JSON.stringify(last(t)));
        assert.deepEqual(exemptOf(t), exemptModel());
      }
    }),
    { numRuns: 300 },
  );
});

// W4-R2-3-1 (work review 4 of the run of 20 Dec 2026): the sequence the property's earlier model failed on: records,
// amended, then records again, uncounted since the report was corrected, so amended without review and converged.
// Issue #300: a batch of records alone ends the review, so A is made in a batch beside a trivial edit B.
const mixedFirst = (): Transition =>
  batched(run(begin({}, 20), scopedReview(["A", "records"], ["B", "trivial"]), scopedAnswer([["A", "accepted", "records"], ["B", "accepted", "trivial"]]), observed, reviewOf()), corrected(["A", true], ["B", true]));
test("W4-R2-3-1: records, made beside a trivial edit, then records again: amended without review, then converged", () => {
  const again = run(mixedFirst(), scopedReview(["A", "records"]), scopedAnswer([["A", "accepted", "records"]]), observed);
  assert.deepEqual(last(again), { kind: "AmendRecords", round: 3, issues: [{ ...records("A", 3), withoutReview: true }] });
  assert.deepEqual(last(batched(again, amended)), { kind: "Finish", result: "converged" });
});

// Issue #269, S11 (W1-R1-S3-1): an id keeps a kind other than work only where every acceptance of it in the review,
// those before a batch made it included, stated the same kind.

// Issue #273 (Q2): once the report was corrected, the records issue raised again is uncounted, so cycle 3 is a closing
// round whose amendment is made without review; before issue #273 cycle 4 amended it and cycle 5 reviewed it.
test("S11 (1): records, made beside a trivial edit, then records again: amended again, without review", () => {
  const again = run(mixedFirst(), scopedReview(["A", "records"]), scopedAnswer([["A", "accepted", "records"]]), observed);
  assert.deepEqual(last(again), { kind: "AmendRecords", round: 3, issues: [{ ...records("A", 3), withoutReview: true }] });
});

test("S11 (2): records, made beside a trivial edit, then trivial: the next review with no counted issue leaves with revise naming the id", () => {
  const again = run(mixedFirst(), scopedReview(["A", "trivial"]), scopedAnswer([["A", "accepted", "trivial"]]), observed, reviewOf());
  assert.deepEqual(last(again), { kind: "Finish", result: "revise" });
  assert.ok(said(again).includes(prompts.collectedLeaveLine("Work review 1", 4, [scoped("A", 3, "work")], [scoped("A", 1, "records", 2), scoped("B", 1, "trivial", 2)], 4)), said(again));
});

test("S11 (3): trivial, made, then trivial again is made again; then records instead leaves with revise", () => {
  const t = run(begin(), scopedReview(["A", "trivial"]), scopedAnswer([["A", "accepted", "trivial"]]), observed, reviewOf());
  const same = run(batched(t, corrected(["A", true])), scopedReview(["A", "trivial"]), scopedAnswer([["A", "accepted", "trivial"]]), observed, reviewOf());
  assert.deepEqual(last(same), { kind: "CorrectInPlace", round: 4, issues: [scoped("A", 3, "trivial")] });
  const other = run(batched(t, corrected(["A", true])), scopedReview(["A", "records"]), scopedAnswer([["A", "accepted", "records"]]), observed, reviewOf());
  assert.deepEqual(last(other), { kind: "Finish", result: "revise" });
});

test("S11 (property): over one id's acceptances interleaved with batches, the loop leaves exactly where its kinds disagreed or one was work", () => {
  fc.assert(
    fc.property(fc.array(fc.constantFrom<S.CorrectionScope>(...S.CorrectionScope.literals), { minLength: 1, maxLength: 4 }), (kinds) => {
      let t = begin({}, 20);
      const seen: S.CorrectionScope[] = [];
      // Issue #273 (Q2): once the report was corrected, a records issue does not count, so its cycle is a closing round
      // whose amendment is made without review and ends the review.
      const reportCorrected = false;
      for (const kind of kinds) {
        const uncounted = kind === "records" && reportCorrected;
        t = run(t, scopedReview(["A", kind]), scopedAnswer([["A", "accepted", kind]]), observed, ...(uncounted ? [] : [reviewOf()]));
        seen.push(kind);
        const c = last(t);
        const agreed = seen.every((k) => k === seen[0]) && seen[0] !== "work";
        if (!agreed) return assert.deepEqual(c, { kind: "Finish", result: "revise" });
        const n = t.state.round;
        if (uncounted) {
          assert.equal(c.kind, "AmendRecords");
          return assert.deepEqual(last(batched(t, amended)), { kind: "Finish", result: "converged" });
        }
        if (kind === "records") {
          // Issue #300: a batch of records alone is made without review and ends the review.
          assert.equal(c.kind, "AmendRecords");
          return assert.deepEqual(last(batched(t, amended)), { kind: "Finish", result: "converged" });
        } else {
          assert.deepEqual(c, { kind: "CorrectInPlace", round: n, issues: [scoped("A", n - 1, kind)] });
          t = batched(t, corrected(["A", true]));
        }
        assert.equal(last(t).kind, "CallReviewer");
      }
    }),
    { numRuns: 300 },
  );
});

// Issue #269, S12 (W1-R2-S3-1): after a batch the reviewed file is observed again, so the next cycle's response is measured
// from the change record the batch left, and a trivial edit is not taken for an unexplained change.
test("S12: a batch is followed by an observation, and the next response's unchanged diff records no unexplained change", () => {
  const t = run(begin(), scopedReview(["A", "trivial"]), scopedAnswer([["A", "accepted", "trivial"]]), observed, reviewOf());
  const after = advance(t.state, corrected(["A", true]));
  assert.deepEqual(last(after), { kind: "ObserveFile", stage: "batch" });
  const edited: TestEvent = { kind: "FileObserved", hash: "h1", text: "diff with the trivial edit\n" };
  const cycle3 = advance(after.state, edited);
  assert.equal(last(cycle3).kind, "CallReviewer");
  const cycle4 = run(cycle3, reviewOf("Z"), answer([["Z", "rejected"]]), edited);
  assert.ok(!said(cycle4).includes(prompts.UNEXPLAINED_CHANGE_HEADING), said(cycle4));
  const call = last(cycle4);
  assert.equal(call.kind, "CallReviewer");
  assert.equal((call as Extract<ReviewCommand, { kind: "CallReviewer" }>).unexplained, null);
});

// Issue #269, S13 (W1-R1-1): each cycle's review names the corrections made in place whose id is not pending again.
test("S13: CallReviewer.exempt names a correction made in place until it is accepted again, and again after its next batch", () => {
  const exempt = (t: Transition) => (last(t) as Extract<ReviewCommand, { kind: "CallReviewer" }>).exempt;
  const t = run(begin({}, 10), scopedReview(["A", "trivial"]), scopedAnswer([["A", "accepted", "trivial"]]), observed, reviewOf());
  const cycle3 = batched(t, corrected(["A", true]));
  assert.deepEqual(exempt(cycle3), [{ id: "A", round: 2 }]);
  const cycle4 = run(cycle3, scopedReview(["A", "trivial"]), scopedAnswer([["A", "accepted", "trivial"]]), observed);
  assert.deepEqual(exempt(cycle4), []);
  const cycle5 = batched(advance(cycle4.state, reviewOf()), corrected(["A", true]));
  assert.deepEqual(exempt(cycle5), [{ id: "A", round: 4 }]);
});

// Issue #269, S19 (W1-R1-S3-1, code review 2): an id's kind history survives the withdrawal of its pending correction,
// and a correction reported not made stays work however it is accepted again.
/** Drives the loop past a boundary to its next review, batch or end, answering no question. */
const settle = (t0: Transition): Transition => {
  let t = t0;
  for (let steps = 0; steps < 20; steps++) {
    const c = last(t);
    if (c?.kind === "AwaitBoundary") t = advance(t.state, { kind: "BoundaryReached", answers: [] });
    else return t;
  }
  return t;
};
/** `run` with every boundary and observation between the events settled. */
const runSettled = (first: Transition, ...events: TestEvent[]): Transition => settle(events.reduce((t, e) => settle(advanceState(t.state, completeAll(t.state, e))), first));
/** Cycle 1 accepts A with `aKind` and B with `bKind`; cycle 2 withdraws A beside a rejected Z; cycle 3 has no counted issue. */
const withdrawnA = (bKind: "records" | "trivial", aKind: "records" | "trivial" = "trivial"): Transition =>
  runSettled(begin({}, 20), scopedReview(["A", aKind], ["B", bKind]), scopedAnswer([["A", "accepted", aKind], ["B", "accepted", bKind]]), observed, scopedReview(["Z", "records"]), scopedAnswer([["Z", "rejected", "records"]], [withdraw("A")]), investigated([["Z", "rejected", "records"]], [withdraw("A")]), observed, reviewOf());

for (const bKind of ["records", "trivial"] as const) {
  test(`S19 (${bKind === "records" ? 1 : 2}): A records, withdrawn, B made through ${bKind === "records" ? "AmendRecords, which ends the review" : "CorrectInPlace, A accepted again trivial: revise naming A"}`, () => {
    const t = withdrawnA(bKind, "records");
    const batch = last(t);
    // Issue #300: a batch of records alone is made without review.
    const b = { ...scoped("B", 1, bKind), withoutReview: bKind === "records" };
    assert.deepEqual(batch, { kind: bKind === "records" ? "AmendRecords" : "CorrectInPlace", round: 3, issues: [b] });
    assert.ok(said(t).includes(prompts.correctionsWithdrawnLine("Work review 1", [scoped("A", 1, "records")])), said(t));
    const line = bKind === "records" ? prompts.recordsAmendedLine("Work review 1", 3, [b]) : prompts.correctingInPlaceLine("Work review 1", 3, [b]);
    assert.ok(said(t).includes(line));
    // Issue #300: a batch of records alone is made without review, and the review ends converged with A withdrawn.
    if (bKind === "records") return assert.deepEqual(last(settle(batched(t, amended))), { kind: "Finish", result: "converged" });
    const cycle4 = settle(batched(t, corrected(["B", true])));
    assert.equal(last(cycle4).kind, "CallReviewer");
    const ended = runSettled(cycle4, scopedReview(["A", "trivial"]), scopedAnswer([["A", "accepted", "trivial"]]), observed, reviewOf());
    assert.ok(!ended.commands.some((c) => c.kind === "CorrectInPlace"), JSON.stringify(last(ended)));
    assert.deepEqual(last(ended), { kind: "Finish", result: "revise" });
    assert.ok(said(ended).includes(prompts.collectedLeaveLine("Work review 1", 5, [scoped("A", 4, "work")], [scoped("B", 1, bKind, 3)], 5)), said(ended));
  });
}

test("S19 (3): A withdrawn and accepted again with the same kind trivial is made in place", () => {
  const cycle4 = settle(batched(withdrawnA("trivial"), corrected(["B", true])));
  const ended = runSettled(cycle4, scopedReview(["A", "trivial"]), scopedAnswer([["A", "accepted", "trivial"]]), observed, reviewOf());
  assert.deepEqual(last(ended), { kind: "CorrectInPlace", round: 5, issues: [scoped("A", 4, "trivial")] });
});

test("S19 (4): A trivial reported not made, then accepted again trivial: revise naming A, never made in place", () => {
  const t = run(begin({}, 20), scopedReview(["A", "trivial"]), scopedAnswer([["A", "accepted", "trivial"]]), observed, reviewOf());
  const cycle3 = batched(t, corrected(["A", false]));
  const ended = runSettled(cycle3, scopedReview(["A", "trivial"]), scopedAnswer([["A", "accepted", "trivial"]]), observed, reviewOf());
  assert.ok(!ended.commands.some((c) => c.kind === "CorrectInPlace"));
  assert.deepEqual(last(ended), { kind: "Finish", result: "revise" });
  assert.ok(said(ended).includes(prompts.collectedLeaveLine("Work review 1", 4, [scoped("A", 1, "work")], [])), said(ended));
});

test("S19 (5): A trivial reported not made, then withdrawn: revise naming A", () => {
  const t = run(begin({}, 20), scopedReview(["A", "trivial"]), scopedAnswer([["A", "accepted", "trivial"]]), observed, reviewOf());
  const cycle3 = batched(t, corrected(["A", false]));
  const ended = runSettled(cycle3, scopedReview(["Z", "records"]), scopedAnswer([["Z", "rejected", "records"]], [withdraw("A")]), investigated([["Z", "rejected", "records"]], [withdraw("A")]), observed, reviewOf());
  assert.deepEqual(last(ended), { kind: "Finish", result: "revise" });
  assert.ok(said(ended).includes("A"), said(ended));
});

test("S19 (property): over one id's acceptances, withdrawals and batches beside a second id, the loop leaves exactly where A's kinds disagree or one is work", () => {
  // W3-R1-S19-3: A's acceptances are drawn from every kind, work included; a work kind makes the next end leave.
  const anyKind = fc.constantFrom<S.CorrectionScope>(...S.CorrectionScope.literals);
  // Weighted so that a withdrawal, a batch beside B and a later acceptance of A are common.
  const step = fc.oneof(
    { arbitrary: anyKind.map((k) => ({ kind: "acceptA" as const, scope: k })), weight: 3 },
    { arbitrary: fc.constant({ kind: "withdrawA" as const }), weight: 2 },
    { arbitrary: fc.constant({ kind: "acceptB" as const }), weight: 2 },
    { arbitrary: fc.boolean().map((m) => ({ kind: "empty" as const, aMade: m })), weight: 2 },
  );
  fc.assert(
    fc.property(fc.constantFrom<"records" | "trivial">("records", "trivial"), fc.array(step, { minLength: 1, maxLength: 10 }), (bKind, steps) => {
      const history: S.CorrectionScope[] = [];
      // A withdrawn stays pending until the loop's end drops it, where nothing pending is work.
      let aPending = false;
      let aWithdrawn = false;
      let bPending = false;
      let t = begin({}, 40);
      // Issue #273 (Q2): once a batch corrected the report, an accepted records issue is uncounted and made without
      // review, which test/recordsWithoutReview.state.test.ts models; this property skips such a step.
      let reportCorrected = false;
      const uniform = (): S.CorrectionScope => (history.every((k) => k === history[0]) ? history[0]! : "work");
      for (const st of steps) {
        if ((st.kind === "acceptA" && st.scope === "records" || st.kind === "acceptB" && bKind === "records" || st.kind === "withdrawA") && reportCorrected) continue;
        if (st.kind === "acceptA") {
          t = runSettled(t, scopedReview(["A", st.scope]), scopedAnswer([["A", "accepted", st.scope]]), observed);
          history.push(st.scope);
          aPending = true;
          aWithdrawn = false;
        } else if (st.kind === "acceptB") {
          t = runSettled(t, scopedReview(["B", bKind]), scopedAnswer([["B", "accepted", bKind]]), observed);
          bPending = true;
        } else if (st.kind === "withdrawA") {
          if (!aPending) continue;
          t = runSettled(t, scopedReview(["Z", "records"]), scopedAnswer([["Z", "rejected", "records"]], [withdraw("A")]), investigated([["Z", "rejected", "records"]], [withdraw("A")]), observed);
          aWithdrawn = true;
        } else {
          t = settle(advance(t.state, reviewOf()));
          const end = last(t);
          if (aPending && uniform() === "work") {
            assert.deepEqual(end, { kind: "Finish", result: "revise" });
            return;
          }
          if (aWithdrawn) aPending = false;
          aWithdrawn = false;
          if (!aPending && !bPending) {
            assert.deepEqual(end, { kind: "Finish", result: "converged" });
            return;
          }
          assert.ok(end.kind === "AmendRecords" || end.kind === "CorrectInPlace", JSON.stringify(end));
          const ids = (end as Extract<ReviewCommand, { kind: "CorrectInPlace" }>).issues.map((i) => i.id as string);
          assert.deepEqual([...ids].sort(), [...(aPending ? ["A"] : []), ...(bPending ? ["B"] : [])].sort());
          // Issue #300: a batch of records alone is made without review and ends the review converged.
          if (end.kind === "AmendRecords") return assert.deepEqual(last(settle(batched(t, amended))), { kind: "Finish", result: "converged" });
          const aMade = st.aMade;
          const outcomes = ids.map((id) => [id, id === "A" ? aMade : true] as const);
          t = settle(batched(t, corrected(...outcomes)));
          if ((end as Extract<ReviewCommand, { kind: "CorrectInPlace" }>).issues.some((i) => i.scope === "records" && (i.id !== "A" || aMade))) reportCorrected = true;
          if (aPending && !aMade) history.push("work");
          aPending = aPending && !aMade;
          bPending = false;
        }
        assert.equal(last(t).kind, "CallReviewer", JSON.stringify(last(t)));
      }
    }),
    { numRuns: 300, examples: [["records", [{ kind: "acceptA", scope: "records" }, { kind: "acceptB" }, { kind: "withdrawA" }, { kind: "empty", aMade: true }, { kind: "acceptA", scope: "trivial" }, { kind: "empty", aMade: true }]]] },
  );
});

// Issue #269, S21 (W2-R1-S12-1): the identical-content check ignores the observations taken after a batch.
const seenAt = (hash: string): TestEvent => ({ kind: "FileObserved", hash, text: "" });
const identicalLines = (t: Transition): readonly string[] =>
  t.commands.flatMap((c) => (c.kind === "Converse" && c.markdown.includes(prompts.IDENTICAL_CONTENT_HEADING) ? [c.markdown] : []));
const startAt = (hash: string): Transition => advance(initialState(setup, { maxRounds: 30, maxIdleRounds: 30, countMinor: true }), { kind: "Begin", hash, text: "", log: [] });
/** A cycle that rejects an unrelated finding `id`, its response observed at `hash`. */
const rejecting = (t: Transition, id: string, hash: string): Transition => run(t, reviewOf(id), answer([[id, "rejected"]]), seenAt(hash));
type BatchEvent = "CorrectedInPlace" | "RecordsAmended";
/**
 * A cycle accepting `id` (trivial for CorrectedInPlace, records for RecordsAmended; observed at `hash`), then an empty
 * cycle whose batch is made by that event and observed at `batchHash` (W3-R1-S21-1: both batch events).
 */
const madeInPlace = (t: Transition, id: string, hash: string, batchHash: string, event: BatchEvent = "CorrectedInPlace"): Transition => {
  const scope = event === "RecordsAmended" ? "records" : "trivial";
  const accepted = run(t, scopedReview([id, scope]), scopedAnswer([[id, "accepted", scope]]), seenAt(hash), reviewOf());
  assert.equal(last(accepted).kind, event === "RecordsAmended" ? "AmendRecords" : "CorrectInPlace");
  const observing = advance(accepted.state, event === "RecordsAmended" ? amended : corrected([id, true]));
  assert.deepEqual(last(observing), { kind: "ObserveFile", stage: "batch" });
  return advance(observing.state, seenAt(batchHash));
};
const identicalLine = (round: number, seen: string): string => prompts.identicalContentLine("changes.diff", round, seen).trim();

// Issue #300: a batch of records alone ends the review, so only a batch made by CorrectedInPlace is followed by a cycle.
for (const event of ["CorrectedInPlace"] as const) {
  test(`S21 (1), ${event}: response h0, response h1, batch h0, response h0: the line is kept, naming the response observation of h0`, () => {
    const t1 = rejecting(startAt("hs"), "Z1", "h0");
    const t3 = madeInPlace(t1, "A", "h1", "h0", event);
    const t4 = rejecting(t3, "Z2", "h0");
    assert.equal(identicalLines(t4).length, 1, said(t4));
    assert.ok(identicalLines(t4)[0]!.includes(identicalLine(4, prompts.observedAfter(1, false))), identicalLines(t4)[0]);
  });

  test(`S21 (2), ${event}: response h1, batch h2, response h1: no line`, () => {
    const t2 = madeInPlace(startAt("hs"), "A", "h1", "h2", event);
    const t3 = rejecting(t2, "Z", "h1");
    assert.deepEqual(identicalLines(t3), []);
  });

  test(`S21 (3), ${event}: no line names the batch's observation`, () => {
    const t1 = rejecting(startAt("hs"), "Z1", "h0");
    const t3 = madeInPlace(t1, "A", "h1", "h5", event);
    const t5 = rejecting(rejecting(t3, "Z2", "h6"), "Z3", "h5");
    assert.deepEqual(identicalLines(t5), []);
  });
}

test("S21 (property): the identical-content lines equal a model that keeps every observation but the batch ones", () => {
  const pool = fc.constantFrom("h0", "h1", "h2");
  const cycle = fc.oneof(
    pool.map((hash) => ({ kind: "reject" as const, hash })),
    fc.record({ kind: fc.constant("batch" as const), scope: fc.constantFrom<"trivial" | "records">("trivial", "records"), hash: pool, batchHash: pool }),
  );
  fc.assert(
    fc.property(pool, fc.array(cycle, { minLength: 1, maxLength: 6 }), (start, cycles) => {
      // The model: the non-batch observations, the start first, each with the text describeObservation gives it.
      const kept: { hash: string; seen: string }[] = [{ hash: start, seen: prompts.observedAfter(0, false) }];
      const expected: string[] = [];
      const lines: string[] = [];
      let t = startAt(start);
      let fresh = 0;
      const respond = (hash: string): void => {
        const round = t.state.round;
        const prior = kept.find((o) => o.hash === hash);
        if (hash !== kept[kept.length - 1]!.hash && prior !== undefined) expected.push(identicalLine(round, prior.seen));
        kept.push({ hash, seen: prompts.observedAfter(round, false) });
      };
      for (const c of cycles) {
        if (c.kind === "reject") {
          const id = `Z${++fresh}`;
          t = run(t, reviewOf(id), answer([[id, "rejected"]]));
          respond(c.hash);
          t = advance(t.state, seenAt(c.hash));
          lines.push(...identicalLines(t));
        } else {
          // Issue #300: a batch of records alone ends the review; this property follows the cycles after a batch.
          if (c.scope === "records") continue;
          const id = `A${++fresh}`;
          t = run(t, scopedReview([id, c.scope]), scopedAnswer([[id, "accepted", c.scope]]));
          respond(c.hash);
          t = advance(t.state, seenAt(c.hash));
          lines.push(...identicalLines(t));
          t = advance(t.state, reviewOf());
          assert.ok(last(t).kind === "AmendRecords" || last(t).kind === "CorrectInPlace", JSON.stringify(last(t)));
          t = advance(t.state, corrected([id, true]));
          t = advance(t.state, seenAt(c.batchHash));
          lines.push(...identicalLines(t));
        }
        assert.equal(last(t).kind, "CallReviewer", JSON.stringify(last(t)));
      }
      assert.equal(lines.length, expected.length, JSON.stringify({ lines, expected }));
      lines.forEach((l, k) => assert.ok(l.includes(expected[k]!), JSON.stringify({ line: l, expected: expected[k] })));
    }),
    { numRuns: 300, examples: [["h0", [{ kind: "reject", hash: "h2" }, { kind: "batch", scope: "trivial", hash: "h0", batchHash: "h0" }]]] },
  );
});

// Issue #269, S26 (W3-R1-S19-4): the corrections pending at a review's end, each id once with its least pending cycle.
test("S26: pendingListOf names each pending id once with its earliest pending cycle, and no id only made", () => {
  const collected: CollectedIssue[] = [
    { id: "A" as IssueId, round: 1, scope: "trivial", made: 2, withoutReview: false },
    { id: "A" as IssueId, round: 3, scope: "trivial", made: null, withoutReview: false },
    { id: "B" as IssueId, round: 2, scope: "work", made: null, withoutReview: false },
    { id: "C" as IssueId, round: 1, scope: "records", made: 1, withoutReview: false },
  ];
  assert.deepEqual(pendingListOf(collected), [{ id: "A", round: 3 }, { id: "B", round: 2 }]);
});

test("S26: pendingListOf against a reference projection", () => {
  const entry = fc.record({
    id: fc.constantFrom("A", "B", "C", "D"),
    round: fc.integer({ min: 1, max: 6 }),
    scope: fc.constantFrom(...S.CorrectionScope.literals),
    made: fc.option(fc.integer({ min: 1, max: 6 }), { nil: null }),
  });
  fc.assert(
    fc.property(fc.array(entry, { maxLength: 12 }), (raw) => {
      const collected = raw.map((e) => ({ ...e, id: e.id as IssueId })) as CollectedIssue[];
      const order: string[] = [];
      const least = new Map<string, number>();
      for (const c of collected) {
        if (c.made !== null) continue;
        if (!least.has(c.id)) order.push(c.id);
        least.set(c.id, Math.min(least.get(c.id) ?? Infinity, c.round));
      }
      assert.deepEqual(pendingListOf(collected), order.map((id) => ({ id, round: least.get(id)! })));
    }),
    { numRuns: 300 },
  );
});

// Issue #269, S27 (W3-R1-1): a user decision for Codex's position on a correction made in place ends its exemption.
const dupReview = (id: string, scope: S.CorrectionScope, dup: string): TestEvent => ({ kind: "ReviewDecoded", review: { issues: [{ ...issue(id), [S.CORRECTION_SCOPE_FIELD]: scope, duplicate_of: dup } as never] } });
const dupAnswer = (id: string, scope: S.CorrectionScope, dup: string): TestEvent => ({ kind: "ResponseDecoded", response: respond([], { dispositions: [{ id, action: "rejected", rationale: "r", duplicate_of: dup, reverses: "", [S.CORRECTION_SCOPE_FIELD]: scope }] as never }) });
/** Drives a transition through the steps a test does not script: an investigation turn repeating the response, an observation. */
const settleTurn = (t: Transition, response: TestEvent): Transition => {
  let next = t;
  if (last(next).kind === "CallInvestigation") next = runAll(next, { ...(response as object), kind: "InvestigationDecoded" } as never);
  if (last(next).kind === "ObserveFile") next = advance(next.state, observed);
  return next;
};
/** A made at cycle 2's end by the given batch event, then rejected when Codex raises it again (or N repeating it) until a dispute opens. */
const madeThenDisputed = (scope: "trivial" | "records", raised: "same" | "duplicate"): Transition => {
  const batch: TestEvent = scope === "records" ? amended : { kind: "CorrectedInPlace", outcomes: [{ id: "A", made: true }] };
  let t = run(begin({}, 9), scopedReview(["A", scope]), scopedAnswer([["A", "accepted", scope]]), observed, reviewOf());
  t = batched(t, batch);
  assert.deepEqual(exemptOf(t.state), [{ id: "A", round: 2 }]);
  // On the duplicate path A is first rejected under its own id, then N, repeating it, is raised until its dispute opens.
  for (let k = 0; k < 4 && t.state.beside.every((b) => b.question.kind !== "dispute"); k++) {
    const id = raised === "same" || k === 0 ? "A" : "N";
    const reject = id === "A" ? scopedAnswer([[id, "rejected", scope]]) : dupAnswer(id, scope, "A");
    t = advance(t.state, id === "A" ? scopedReview(["A", scope]) : dupReview(id, scope, "A"));
    t = settleTurn(advance(t.state, reject), reject);
  }
  if (raised === "duplicate") assert.ok(t.state.beside.some((b) => b.question.kind === "dispute" && b.question.dispute.asks.facts.pause === "repeatedUnderNewId"), "a repetition under a new id is open");
  assert.ok(t.state.beside.some((b) => b.question.kind === "dispute"), "a dispute is open beside the review");
  return t;
};
const exemptOf = (s: ReviewState) => exemptOfState(s.collected);
const disputeKey = (s: ReviewState): string => s.beside.find((b) => b.question.kind === "dispute")!.key;

// Issue #300: a batch of records alone ends the review, so a correction made by AmendRecords is never raised again.
for (const scope of ["trivial"] as const) {
  test(`S27: ordinary boundary, ${scope === "trivial" ? "CorrectInPlace" : "AmendRecords"}: the answer for Codex's position reopens A as pending work`, () => {
    const t = madeThenDisputed(scope, "same");
    assert.equal(last(t).kind, "AwaitBoundary");
    const ended = advance(t.state, { kind: "BoundaryReached", answers: [{ key: disputeKey(t.state), text: prompts.REVIEWER_POSITION }] });
    assert.deepEqual(last(ended), { kind: "Finish", result: "revise" });
    assert.ok(ended.state.log.some((e) => e.source === "user" && e.id === "A"));
    assert.deepEqual(exemptOf(ended.state), []);
    assert.deepEqual(pendingOf(ended.state.collected).map((c) => [c.id, c.scope]), [["A", "work"]]);
    assert.deepEqual(ended.state.kinds.at(-1), { id: "A", scope: "work" });
  });
  test(`S27: finishing boundary, ${scope === "trivial" ? "CorrectInPlace" : "AmendRecords"}: the answer read at the review with no counted issue reopens A`, () => {
    const t = madeThenDisputed(scope, "same");
    const open = drained(t);
    const finishing = advance(open.state, reviewOf());
    assert.equal(finishing.state.step.name, "finishingAtBoundary");
    const ended = advance(finishing.state, { kind: "BoundaryReached", answers: [{ key: disputeKey(finishing.state), text: prompts.REVIEWER_POSITION }] });
    assert.deepEqual(last(ended), { kind: "Finish", result: "revise" });
    assert.ok(ended.state.log.some((e) => e.source === "user" && e.id === "A"));
    assert.deepEqual(exemptOf(ended.state), []);
    assert.deepEqual(pendingOf(ended.state.collected).map((c) => [c.id, c.scope]), [["A", "work"]]);
    assert.deepEqual(ended.state.kinds.at(-1), { id: "A", scope: "work" });
  });
}

test("S27: duplicate path: N repeating A, the answer for Codex's position reopens A and changes nothing else", () => {
  const t = madeThenDisputed("trivial", "duplicate");
  const before = t.state.collected;
  const ended = advance(t.state, { kind: "BoundaryReached", answers: [{ key: disputeKey(t.state), text: prompts.REVIEWER_POSITION }] });
  assert.deepEqual(exemptOf(ended.state), []);
  assert.deepEqual(pendingOf(ended.state.collected).map((c) => [c.id, c.scope]), [["A", "work"]]);
  assert.deepEqual(ended.state.collected.slice(0, before.length), before);
});

test("S27: the answer for Claude Code's position keeps the exemption and leaves collected and kinds unchanged", () => {
  const t = madeThenDisputed("trivial", "same");
  const ended = advance(t.state, { kind: "BoundaryReached", answers: [{ key: disputeKey(t.state), text: prompts.PLANNER_POSITION }] });
  assert.deepEqual(exemptOf(ended.state), [{ id: "A", round: 2 }]);
  assert.deepEqual(ended.state.collected, t.state.collected);
  assert.deepEqual(ended.state.kinds, t.state.kinds);
});

test("S27: reopenedByDecision against its invariants", () => {
  const pool = ["A", "B", "C", "D"];
  const history = fc.uniqueArray(fc.constantFrom(...pool), { maxLength: 4 }).chain((ids) =>
    fc.tuple(...ids.map((id) => fc.record({ made: fc.array(fc.integer({ min: 1, max: 6 }), { maxLength: 2 }), pending: fc.boolean(), scope: fc.constantFrom(...S.CorrectionScope.literals) }).map((h) => ({ id, ...h })))),
  );
  fc.assert(
    fc.property(history, fc.subarray(pool), fc.array(fc.record({ id: fc.constantFrom(...pool), scope: fc.constantFrom(...S.CorrectionScope.literals) }), { maxLength: 4 }), fc.integer({ min: 1, max: 9 }), (hs, targets, kinds, round) => {
      const collected: CollectedIssue[] = hs.flatMap((h) => [
        ...h.made.map((m) => ({ id: h.id as IssueId, round: 1, scope: h.scope, made: m, withoutReview: false })),
        ...(h.pending ? [{ id: h.id as IssueId, round: 1, scope: h.scope, made: null, withoutReview: false }] : []),
      ]);
      const out = reopenedByDecision(collected, kinds, targets, round);
      const exemptBefore = exemptOfState(collected);
      const exemptAfter = exemptOfState(out.collected);
      for (const id of targets) assert.ok(!exemptAfter.some((e) => e.id === id));
      for (const e of exemptBefore) if (!targets.includes(e.id)) assert.ok(exemptAfter.some((x) => x.id === e.id && x.round === e.round));
      const reopened = targets.filter((id) => exemptBefore.some((e) => e.id === id));
      assert.deepEqual(out.collected.slice(0, collected.length), collected);
      assert.deepEqual(out.collected.slice(collected.length), reopened.map((id) => ({ id, round, scope: "work", made: null, withoutReview: false })));
      assert.deepEqual(out.kinds, [...kinds, ...reopened.map((id) => ({ id, scope: "work" }))]);
      for (const id of pool) assert.ok(out.collected.filter((c) => c.id === id && c.made === null).length <= 1);
    }),
    { numRuns: 300 },
  );
});

// Issue #269, S33 (W4-R2-1): a collecting code review that leaves on a decision collects that round's accepted
// corrections first, so a correction made in place and accepted again is pending and planned, not named as made.
const countOf = (t: Transition, kind: ReviewCommand["kind"]): number => t.commands.filter((c) => c.kind === kind).length;
// Issue #300: as for S27, a batch of records alone ends the review.
for (const scope of ["trivial"] as const) {
  const batch: TestEvent = corrected(["A", true]);
  test(`S33: CorrectInPlace (${scope}): A made, accepted again by a response that asks a question answered non-empty, is pending`, () => {
    let t = run(begin(), scopedReview(["A", scope]), scopedAnswer([["A", "accepted", scope]]), observed, reviewOf());
    t = batched(t, batch);
    assert.deepEqual(exemptOfState(t.state.collected), [{ id: "A", round: 2 }]);
    const asked = run(t, scopedReview(["A", scope]), withQuestion(scopedAnswer([["A", "accepted", scope]])));
    assert.equal(last(asked).kind, "AskDecision");
    const ended = advance(asked.state, { kind: "DecisionGiven", text: "do it" });
    assert.deepEqual(last(ended), { kind: "Finish", result: "revise" });
    assert.deepEqual(exemptOfState(ended.state.collected), []);
    assert.deepEqual(pendingListOf(ended.state.collected), [{ id: "A", round: 3 }]);
    assert.deepEqual(ended.state.kinds.at(-1), { id: "A", scope });
    assert.equal(countOf(ended, "SaveLog"), 1, "the round's log saved once");
    assert.equal(countOf(ended, "RecordDecision"), 1, "the decision recorded once");
  });
}

// S33 (W5-R1-S33-1): the self-correction follows a made batch, so B is new in cycle 3 after A was made in cycle 2.
for (const scope of ["trivial"] as const) {
  const batch: TestEvent = corrected(["A", true]);
  test(`S33: CorrectInPlace (${scope}): an effective accepted self-correction of a later response that asks a question answered non-empty is pending`, () => {
    let t = run(begin(), scopedReview(["A", scope]), scopedAnswer([["A", "accepted", scope]]), observed, reviewOf());
    t = batched(t, batch);
    assert.deepEqual(exemptOfState(t.state.collected), [{ id: "A", round: 2 }]);
    const self = [{ id: "B", new_action: "accepted" as const, explanation: "B is valid", concern: "c", remedy: "r", resolution: null }];
    const asked = run(t, scopedReview(["A", scope]), withQuestion(scopedAnswer([["A", "accepted", scope]], self)));
    assert.equal(last(asked).kind, "AskDecision");
    const ended = advance(asked.state, { kind: "DecisionGiven", text: "do it" });
    assert.deepEqual(last(ended), { kind: "Finish", result: "revise" });
    assert.ok(pendingListOf(ended.state.collected).some((p) => p.id === "B" && p.round === 3), JSON.stringify(ended.state.collected));
  });
}

// Issue #269, S34: a revising end defers a dispute answer read at its finishing boundary to the run's registry
// (issue #243), where the next planning phase takes it after the loop; the loop records and acknowledges nothing of it.
test("S34: at a finishing boundary whose held result is revise, a dispute answer is left in the registry", () => {
  let t = drained(madeThenDisputed("trivial", "same"));
  const key = disputeKey(t.state);
  t = drained(run(t, scopedReview(["W", "work"]), scopedAnswer([["W", "accepted", "work"]]), observed));
  const finishing = advance(t.state, reviewOf());
  assert.equal(finishing.state.step.name, "finishingAtBoundary");
  const ended = advance(finishing.state, { kind: "BoundaryReached", answers: [{ key, text: prompts.REVIEWER_POSITION }] });
  assert.deepEqual(last(ended), { kind: "Finish", result: "revise" });
  assert.ok(!ended.commands.some((c) => c.kind === "AcknowledgeDisputes"), JSON.stringify(ended.commands.map((c) => c.kind)));
  assert.ok(!ended.commands.some((c) => c.kind === "RecordDecision"));
  assert.deepEqual(exemptOf(ended.state), [{ id: "A", round: 2 }]);
});
