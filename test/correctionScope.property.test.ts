// Issues #267 and #269: agreedScope against a reference predicate, over arbitrary actions and scopes, null included.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { agreedScope, inPlaceProblems, reopenedAfterLoop, uncountedIds, uncountedRecords } from "../src/correctionScope.ts";
import * as S from "../src/schema.ts";
import type { IssueId, ValidatedIssue } from "../src/round.ts";
import { dispositionWith, issueWith } from "./correctionScopeFixtures.ts";

const action = fc.constantFrom("accepted", "partially_accepted", "rejected", "no_change_needed", "clarification_requested" as const);
const scope = fc.constantFrom<S.CorrectionScope | null>(...S.CorrectionScope.literals, null);

test("agreedScope is not work exactly where the action accepts and both agents state the same kind other than work", () => {
  fc.assert(
    fc.property(action, scope, scope, fc.boolean(), (a, issueScope, dispositionScope, present) => {
      const agreed = present && (a === "accepted" || a === "partially_accepted") && issueScope !== null && issueScope === dispositionScope;
      assert.equal(agreedScope(present ? issueWith(issueScope) : undefined, dispositionWith(a, dispositionScope)), agreed ? issueScope : "work");
    }),
    { numRuns: 300 },
  );
});

// Issue #269: inPlaceProblems is empty exactly where the reply names each id once, with its kind or notMade and no blank field.
test("inPlaceProblems is empty exactly where each id is named once with its agreed kind or notMade and no blank field", () => {
  const nonWork = S.CorrectionScope.literals.filter((k): k is Exclude<S.CorrectionScope, "work"> => k !== "work");
  const kind = fc.constantFrom(...nonWork);
  const outcomeKind = fc.constantFrom<Exclude<S.CorrectionScope, "work"> | "notMade">(...nonWork, "notMade");
  const text = fc.constantFrom("x", " ", "");
  fc.assert(
    fc.property(fc.uniqueArray(fc.constantFrom("A", "B", "C"), { minLength: 1 }).chain((ids) => fc.tuple(fc.constant(ids), fc.array(kind, { minLength: ids.length, maxLength: ids.length }), fc.array(fc.record({ id: fc.constantFrom("A", "B", "C", "D"), kind: outcomeKind, text }), { maxLength: 5 }))), ([ids, kinds, replies]) => {
      const issues: CollectedIssue[] = ids.map((id, k) => ({ id: id as IssueId, round: 1, scope: kinds[k]!, made: null, withoutReview: false }));
      const outcome = (r: { kind: string; text: string }): S.InPlaceOutcome =>
        r.kind === "records" ? { kind: "records", text: r.text } : r.kind === "check" ? { kind: "check", command: r.text, passed: true, result: r.text } : r.kind === "trivial" ? { kind: "trivial", change: r.text, commit: r.text } : { kind: "notMade", reason: r.text };
      const corrections = replies.map((r) => ({ id: r.id, outcome: outcome(r) }));
      const sound = ids.every((id) => corrections.filter((c) => c.id === id).length === 1)
        && corrections.every((c) => (ids as readonly string[]).includes(c.id))
        && corrections.every((c) => c.outcome.kind === "notMade" || c.outcome.kind === issues.find((i) => i.id === c.id)!.scope)
        && replies.every((r) => r.text.trim() !== "");
      assert.equal(inPlaceProblems(issues, corrections).length === 0, sound);
    }),
    { numRuns: 300 },
  );
});

// Issue #267, S9: amendableAfter against a reference model over arbitrary rounds of one id, overlaps included.
import { amendableAfter, type CollectedIssue } from "../src/correctionScope.ts";
import { logOf, type RoundSpec } from "./correctionScopeFixtures.ts";

test("amendableAfter partitions the collected ids, withdrawing exactly where an effective rejected self-correction follows the latest acceptance", () => {
  const round = fc.record({
    review: fc.constantFrom<"none" | "accepted" | "partially_accepted" | "rejected">("none", "accepted", "partially_accepted", "rejected"),
    self: fc.constantFrom<"none" | "rejected">("none", "rejected"),
  });
  fc.assert(
    fc.property(fc.array(round, { minLength: 1, maxLength: 6 }), (rounds) => {
      // The first round always accepts the id, so it is collected; another id keeps every round counted.
      const specs: RoundSpec[] = [{ issues: [["A", "accepted"]] }, ...rounds.map((r): RoundSpec => ({ issues: [["Z", "rejected"], ...(r.review === "none" ? [] : [["A", r.review] as const])], selfs: r.self === "none" ? [] : [["A", "rejected"]] }))];
      let state: "accepted" | "withdrawn" = "accepted";
      for (const r of rounds) {
        if (r.review === "accepted" || r.review === "partially_accepted") state = "accepted";
        else if (r.review === "none" && r.self === "rejected") state = "withdrawn";
      }
      const a: CollectedIssue = { id: "A" as IssueId, round: 1, scope: "records", made: null, withoutReview: false };
      const got = amendableAfter([a], logOf(specs), 1);
      assert.deepEqual(got, state === "accepted" ? { amend: [a], withdrawn: [] } : { amend: [], withdrawn: [a] });
    }),
    { numRuns: 300 },
  );
});

// Issue #269, S34: reopenedAfterLoop against a reference model.
test("S34: reopenedAfterLoop removes every made id an applying answer targets and appends each once, at its first targeting's round", () => {
  const pool = ["A", "B", "C", "D", "E"];
  const split = fc.shuffledSubarray(pool).chain((ids) => fc.integer({ min: 0, max: ids.length }).map((cut) => [ids.slice(0, cut), ids.slice(cut)] as const));
  const entry = (ids: readonly string[]) => fc.tuple(...ids.map((id) => fc.integer({ min: 1, max: 9 }).map((round) => ({ id, round }))));
  const answer = fc.record({ targets: fc.array(fc.constantFrom(...pool, "N"), { maxLength: 2 }), applies: fc.boolean(), round: fc.integer({ min: 1, max: 9 }) });
  fc.assert(
    fc.property(split.chain(([m, p]) => fc.tuple(m.length === 0 ? fc.constant([]) : entry(m), p.length === 0 ? fc.constant([]) : entry(p))), fc.array(answer, { maxLength: 4 }), ([made, pending], answers) => {
      const madeIds = new Set(made.map((m) => m.id));
      const first = new Map<string, number>();
      for (const a of answers) if (a.applies) for (const t of a.targets) if (madeIds.has(t) && !first.has(t)) first.set(t, a.round);
      const result = reopenedAfterLoop(made, pending, answers);
      assert.deepEqual(result.made, made.filter((m) => !first.has(m.id)));
      assert.deepEqual(result.pending, [...pending, ...[...first].map(([id, round]) => ({ id, round }))]);
      const both = result.made.filter((m) => result.pending.some((p) => p.id === m.id));
      assert.deepEqual(both, []);
    }),
    { numRuns: 300 },
  );
});

// Issue #273: uncountedRecords and uncountedIds against a reference predicate.
test("uncountedRecords holds exactly for a records issue with no effect or after the report's correction; uncountedIds is its set", () => {
  const effect = fc.constantFrom<ValidatedIssue["workEffect"]>({ kind: "none" }, { kind: "differs", difference: "d" } as never, null);
  const one = fc.record({ id: fc.constantFrom("A", "B", "C", "D"), scope, effect });
  fc.assert(
    fc.property(fc.uniqueArray(one, { selector: (i) => i.id, maxLength: 4 }), fc.boolean(), (raw, corrected) => {
      const issues = raw.map((r): ValidatedIssue => ({ ...issueWith(r.scope), id: r.id as IssueId, workEffect: r.effect }));
      const model = (i: ValidatedIssue): boolean => i.correctionScope === "records" && (corrected || i.workEffect?.kind === "none");
      for (const i of issues) assert.equal(uncountedRecords(i, corrected), model(i));
      assert.deepEqual([...uncountedIds({ issues }, corrected)].sort(), issues.filter(model).map((i) => i.id).sort());
    }),
    { numRuns: 300 },
  );
});
