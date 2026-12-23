// Issue #267: the one statement of when an accepted correction of the code review changes only the run's records.
import assert from "node:assert/strict";
import { test } from "node:test";
import { agreedScope, inPlaceProblems, reopenedAfterLoop } from "../src/correctionScope.ts";
import { dispositionWith, issueWith } from "./correctionScopeFixtures.ts";

test("an accepted or partly accepted correction both agents state records is records-only", () => {
  assert.equal(agreedScope(issueWith("records"), dispositionWith("accepted", "records")) === "records", true);
  assert.equal(agreedScope(issueWith("records"), dispositionWith("partially_accepted", "records")) === "records", true);
});

test("a disagreement, an omitted scope, a missing issue or a rejection is not records-only", () => {
  assert.equal(agreedScope(issueWith("records"), dispositionWith("accepted", "work")) === "records", false);
  assert.equal(agreedScope(issueWith("work"), dispositionWith("accepted", "records")) === "records", false);
  assert.equal(agreedScope(issueWith(null), dispositionWith("accepted", "records")) === "records", false);
  assert.equal(agreedScope(issueWith("records"), dispositionWith("accepted", null)) === "records", false);
  assert.equal(agreedScope(undefined, dispositionWith("accepted", "records")) === "records", false);
  assert.equal(agreedScope(issueWith("records"), dispositionWith("rejected", "records")) === "records", false);
});

// Issue #267, S9 (W1-R1-1): which collected records-only corrections are amended, over logs appendRound wrote.
import { amendableAfter } from "../src/correctionScope.ts";
import type { CollectedIssue } from "../src/correctionScope.ts";
import type { IssueId } from "../src/round.ts";
import { logOf } from "./correctionScopeFixtures.ts";

const A: CollectedIssue = { id: "A" as IssueId, round: 1, scope: "records", made: null, withoutReview: false };
const B: CollectedIssue = { id: "B" as IssueId, round: 1, scope: "records", made: null, withoutReview: false };

test("amendableAfter keeps an id accepted and then raised again and rejected", () => {
  assert.deepEqual(amendableAfter([A], logOf([{ issues: [["A", "partially_accepted"]] }, { issues: [["A", "rejected"]] }]), 1), { amend: [A], withdrawn: [] });
});

test("amendableAfter withdraws an id whose rejected self-correction follows its acceptance", () => {
  assert.deepEqual(amendableAfter([A, B], logOf([{ issues: [["A", "accepted"], ["B", "accepted"]] }, { issues: [["C", "rejected"]], selfs: [["A", "rejected"]] }]), 1), { amend: [B], withdrawn: [A] });
});

test("amendableAfter keeps an id accepted again after a withdrawal, and a user decision keeps a withdrawal", () => {
  const again = logOf([{ issues: [["A", "accepted"]] }, { issues: [["C", "rejected"]], selfs: [["A", "rejected"]] }, { issues: [["A", "accepted"]] }]);
  assert.deepEqual(amendableAfter([A], again, 1), { amend: [A], withdrawn: [] });
  const kept = logOf([{ issues: [["A", "accepted"]] }, { issues: [["C", "rejected"]], selfs: [["A", "rejected"]], user: "A" }]);
  assert.deepEqual(amendableAfter([A], kept, 1), { amend: [], withdrawn: [A] });
});

test("amendableAfter ignores a rejected self-correction in a round that also reviews the id", () => {
  const log = logOf([{ issues: [["A", "partially_accepted"]] }, { issues: [["A", "rejected"]], selfs: [["A", "rejected"]] }]);
  assert.deepEqual(amendableAfter([A], log, 1), { amend: [A], withdrawn: [] });
});

// Issue #269: the code review's correction_scope kinds (three since issue #293 removed check).
import { Exit, Result, Schema } from "effect";
import * as Sch from "../src/schema.ts";
import { issue } from "./helpers.ts";

for (const scope of ["records", "trivial"] as const) {
  test(`a code review's issue and disposition stating ${scope} decode`, () => {
    const decodedIssue = Schema.decodeUnknownExit(Sch.WorkIssue)({ ...issue("A"), [Sch.CORRECTION_SCOPE_FIELD]: scope });
    assert.ok(Exit.isSuccess(decodedIssue), String(decodedIssue));
    const disposition = { id: "A", action: "accepted", rationale: "r", duplicate_of: "", reverses: "", concern: "c", remedy: "m", resolution: null, task_dispute: false, work_effect: { kind: "none" }, [Sch.CORRECTION_SCOPE_FIELD]: scope };
    const decoded = Schema.decodeUnknownExit(Sch.WorkDisposition)(disposition);
    assert.ok(Exit.isSuccess(decoded), String(decoded));
  });
}

// Issue #269: agreedScope for every kind, and the problems of an in-place reply.
test("both agents stating trivial on an accepted issue agree on trivial; differing kinds or a rejection are work", () => {
  assert.equal(agreedScope(issueWith("trivial"), dispositionWith("partially_accepted", "trivial")), "trivial");
  assert.equal(agreedScope(issueWith("trivial"), dispositionWith("accepted", "records")), "work");
  assert.equal(agreedScope(issueWith("records"), dispositionWith("rejected", "records")), "work");
});

test("inPlaceProblems reports each kind, by kind and then by id", () => {
  const issues: CollectedIssue[] = [
    { id: "A" as IssueId, round: 1, scope: "records", made: null, withoutReview: false },
    { id: "B" as IssueId, round: 1, scope: "trivial", made: null, withoutReview: false },
    { id: "C" as IssueId, round: 1, scope: "records", made: null, withoutReview: false },
    { id: "D" as IssueId, round: 1, scope: "records", made: null, withoutReview: false },
  ];
  const got = inPlaceProblems(issues, [
    { id: "A", outcome: { kind: "trivial", change: "x", commit: "abc" } },
    { id: "B", outcome: { kind: "trivial", change: " ", commit: "abc" } },
    { id: "C", outcome: { kind: "notMade", reason: "r" } },
    { id: "C", outcome: { kind: "records", text: "t" } },
    { id: "E", outcome: { kind: "records", text: "t" } },
  ]);
  assert.deepEqual(got, [{ kind: "missing", id: "D" }, { kind: "unknown", id: "E" }, { kind: "duplicate", id: "C" }, { kind: "wrongKind", id: "A" }, { kind: "blank", id: "B" }]);
  assert.deepEqual(inPlaceProblems(issues.slice(1, 2), [{ id: "B", outcome: { kind: "trivial", change: "a typo", commit: " " } }]), [{ kind: "blank", id: "B" }]);
  assert.deepEqual(inPlaceProblems(issues.slice(1, 2), [{ id: "B", outcome: { kind: "trivial", change: "a typo", commit: "abc1234" } }]), []);
});

// Issue #269, S34: an answer for Codex's position taken after the loop ends a made correction's exemption.
test("S34: reopenedAfterLoop moves a targeted made id to pending with the answer's round", () => {
  const made = [{ id: "A", round: 2 }, { id: "B", round: 2 }];
  assert.deepEqual(reopenedAfterLoop(made, [], [{ targets: ["A"], applies: true, round: 4 }]), { made: [{ id: "B", round: 2 }], pending: [{ id: "A", round: 4 }] });
  assert.deepEqual(reopenedAfterLoop(made, [], [{ targets: ["N", "A"], applies: true, round: 5 }]), { made: [{ id: "B", round: 2 }], pending: [{ id: "A", round: 5 }] }, "the repeated id");
});

test("S34: reopenedAfterLoop changes nothing for a non-applying answer, a target not made, or an id already pending", () => {
  const made = [{ id: "A", round: 2 }];
  const pending = [{ id: "W", round: 3 }];
  assert.deepEqual(reopenedAfterLoop(made, pending, [{ targets: ["A"], applies: false, round: 4 }]), { made, pending });
  assert.deepEqual(reopenedAfterLoop(made, pending, [{ targets: ["C"], applies: true, round: 4 }]), { made, pending });
  assert.deepEqual(reopenedAfterLoop(made, pending, [{ targets: ["W"], applies: true, round: 4 }]), { made, pending });
  assert.deepEqual(reopenedAfterLoop(made, pending, [{ targets: ["A"], applies: true, round: 4 }, { targets: ["A"], applies: true, round: 5 }]), { made: [], pending: [...pending, { id: "A", round: 4 }] }, "added once");
});

// Issue #273: a records issue does not count toward the review's agreement where Codex states no effect on the work, or
// once the report was corrected in this code review.
import { uncountedIds, uncountedRecords } from "../src/correctionScope.ts";
import type { ValidatedIssue } from "../src/round.ts";

const NONE = { kind: "none" } as const;
const DIFFERS = { kind: "differs", difference: "d" } as unknown as NonNullable<ValidatedIssue["workEffect"]>;
const stated = (scope: Sch.CorrectionScope | null, effect: ValidatedIssue["workEffect"], id = "A"): ValidatedIssue => ({ ...issueWith(scope), id: id as IssueId, workEffect: effect });

test("a records issue Codex states changes nothing in the work is uncounted", () => {
  assert.equal(uncountedRecords(stated("records", NONE), false), true);
});
test("a records issue with an effect on the work counts until the report was corrected, and not after", () => {
  assert.equal(uncountedRecords(stated("records", DIFFERS), false), false);
  assert.equal(uncountedRecords(stated("records", DIFFERS), true), true);
  assert.equal(uncountedRecords(stated("records", null), true), true);
});
test("trivial, work and an unstated scope always count", () => {
  for (const scope of ["trivial", "work", null] as const) {
    assert.equal(uncountedRecords(stated(scope, NONE), false), false);
    assert.equal(uncountedRecords(stated(scope, NONE), true), false);
  }
});
test("uncountedIds names the review's uncounted issues", () => {
  const review = { issues: [stated("records", NONE, "A"), stated("records", DIFFERS, "B"), stated("trivial", NONE, "C"), stated(null, NONE, "D")] };
  assert.deepEqual([...uncountedIds(review, false)], ["A"]);
  assert.deepEqual([...uncountedIds(review, true)].sort(), ["A", "B"]);
});

// Issue #293: the kind check is no longer a correction scope or an in-place outcome.
test("a correction scope or an in-place outcome of kind check does not decode", () => {
  const decode = (schema: Schema.Top, value: unknown) => Schema.decodeUnknownResult(schema as unknown as Schema.Decoder<unknown>)(value);
  assert.ok(Result.isFailure(decode(Sch.CorrectionScope, "check")));
  assert.ok(Result.isFailure(decode(Sch.InPlaceOutcome, { kind: "check", command: "c", passed: true, result: "r" })));
  assert.ok(Result.isSuccess(decode(Sch.CorrectionScope, "trivial")));
  const workIssue = (scope: string) => ({ ...issue("A"), [Sch.WORK_EFFECT_FIELD]: { kind: "none" }, [Sch.CORRECTION_SCOPE_FIELD]: scope });
  assert.ok(Result.isFailure(decode(Sch.WorkIssue, workIssue("check"))));
  assert.ok(Result.isSuccess(decode(Sch.WorkIssue, workIssue("trivial"))));
  const workDisposition = (scope: string) => ({ id: "A", action: "accepted", rationale: "r", duplicate_of: "", reverses: "", concern: "c", remedy: "m", resolution: null, task_dispute: false, [Sch.WORK_EFFECT_FIELD]: { kind: "none" }, [Sch.CORRECTION_SCOPE_FIELD]: scope });
  assert.ok(Result.isFailure(decode(Sch.WorkDisposition, workDisposition("check"))));
  assert.ok(Result.isSuccess(decode(Sch.WorkDisposition, workDisposition("trivial"))));
});
