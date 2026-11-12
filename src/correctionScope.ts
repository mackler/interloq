// Where an accepted correction of the code review lands (issue #267). Pure.

import type { IssueId, ValidatedDisposition, ValidatedIssue } from "./round.ts";
import type { CorrectionScope } from "./schema.ts";

/** An accepted correction a collecting code review keeps: its id, the cycle of its first acceptance, and its scope. */
/** Issue #267: what an amendment of an execution's report can do wrong, in the order recordsAmendmentValidation reports it. */
export const AMENDMENT_PROBLEM_KINDS = ["missing", "unknown", "duplicate", "blank"] as const;
export type AmendmentProblem = Readonly<{ kind: (typeof AMENDMENT_PROBLEM_KINDS)[number]; id: string }>;

export type CollectedIssue = Readonly<{ id: IssueId; round: number; scope: CorrectionScope }>;

const ACCEPTING: ReadonlySet<string> = new Set(["accepted", "partially_accepted"]);
/**
 * The one statement of the rule: a disposition accepting the issue in full or in part, on which both agents state
 * `records`. A disagreement, or a scope either side omits, is `work`.
 */
export const recordsOnly = (issue: ValidatedIssue | undefined, disposition: ValidatedDisposition): boolean =>
  ACCEPTING.has(disposition.action) && issue?.correctionScope === "records" && disposition.correctionScope === "records";

/** Issue #267: every problem of an amendment against the ids it must amend, by kind and then by id. */
export const amendmentProblems = (ids: readonly string[], amendments: readonly Readonly<{ id: string; text: string }>[]): readonly AmendmentProblem[] => {
  const given = amendments.map((a) => a.id);
  const expected = new Set(ids);
  const byKind = (kind: AmendmentProblem["kind"], of: readonly string[]): AmendmentProblem[] => [...new Set(of)].sort().map((id) => ({ kind, id }));
  return [
    ...byKind("missing", ids.filter((id) => !given.includes(id))),
    ...byKind("unknown", given.filter((id) => !expected.has(id))),
    ...byKind("duplicate", given.filter((id, i) => expected.has(id) && given.indexOf(id) !== i)),
    ...byKind("blank", amendments.filter((a) => expected.has(a.id) && a.text.trim() === "").map((a) => a.id)),
  ];
};
