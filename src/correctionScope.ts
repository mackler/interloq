// Where an accepted correction of the code review lands (issue #267). Pure.

import type { IssueId, ValidatedDisposition, ValidatedIssue } from "./round.ts";
import type { CorrectionScope } from "./schema.ts";

/** An accepted correction a collecting code review keeps: its id, the cycle of its first acceptance, and its scope. */
export type CollectedIssue = Readonly<{ id: IssueId; round: number; scope: CorrectionScope }>;

const ACCEPTING: ReadonlySet<string> = new Set(["accepted", "partially_accepted"]);
/**
 * The one statement of the rule: a disposition accepting the issue in full or in part, on which both agents state
 * `records`. A disagreement, or a scope either side omits, is `work`.
 */
export const recordsOnly = (issue: ValidatedIssue | undefined, disposition: ValidatedDisposition): boolean =>
  ACCEPTING.has(disposition.action) && issue?.correctionScope === "records" && disposition.correctionScope === "records";
