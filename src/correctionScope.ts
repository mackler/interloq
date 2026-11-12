// Where an accepted correction of the code review lands (issue #267). Pure.

import type { IssueId, ValidatedDisposition, ValidatedIssue } from "./round.ts";
import type { CorrectionScope, LogEntry } from "./schema.ts";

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

/** Issue #267: the collected records-only corrections an amendment records, and those withdrawn before it. */
export type Amendable = Readonly<{ amend: readonly CollectedIssue[]; withdrawn: readonly CollectedIssue[] }>;

/**
 * Issue #267: a self-correction entry that shares its id, phase and round with a review entry; appendRound writes it
 * already superseded, since that round's disposition takes precedence, so it has no effect.
 */
export const overriddenSelfCorrection = (entry: LogEntry, log: readonly LogEntry[]): boolean =>
  entry.source === "self_correction" && log.some((e) => e.source === "review" && e.id === entry.id && e.phase === entry.phase && e.round === entry.round);

/**
 * Issue #267: which collected records-only corrections are amended. An id is withdrawn where, among its entries of the
 * phase in the log's order, superseded ones included, a rejected self-correction (`correction_disputed`) that is not
 * overridden comes after its latest accepting review entry; a later rejection of a re-raised remainder, and a user
 * entry, withdraw nothing. Each id keeps its cycle of first acceptance.
 */
export const amendableAfter = (collected: readonly CollectedIssue[], log: readonly LogEntry[], phase: number): Amendable => {
  const withdrawnId = (id: string): boolean => {
    const entries = log.filter((e) => e.id === id && e.phase === phase && !overriddenSelfCorrection(e, log));
    const lastWhere = (p: (e: LogEntry) => boolean): number => entries.reduce((at, e, k) => (p(e) ? k : at), -1);
    return lastWhere((e) => e.source === "self_correction" && e.action === "correction_disputed") > lastWhere((e) => e.source === "review" && ACCEPTING.has(e.action));
  };
  return { amend: collected.filter((c) => !withdrawnId(c.id)), withdrawn: collected.filter((c) => withdrawnId(c.id)) };
};
