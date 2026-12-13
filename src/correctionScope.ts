// Where an accepted correction of the code review lands (issue #267). Pure.

import type { IssueId, ValidatedDisposition, ValidatedIssue, ValidatedReview, ValidatedRound } from "./round.ts";
import type { CorrectionScope, InPlaceOutcome, LogEntry } from "./schema.ts";

/** Issue #267: what an amendment of an execution's report can do wrong, in the order recordsAmendmentValidation reports it. */
export const AMENDMENT_PROBLEM_KINDS = ["missing", "unknown", "duplicate", "blank"] as const;
export type AmendmentProblem = Readonly<{ kind: (typeof AMENDMENT_PROBLEM_KINDS)[number]; id: string }>;

/**
 * An accepted correction a collecting code review keeps: its id, the cycle of its first acceptance, its scope, and
 * `made`, the cycle at whose end Claude Code made it in place (issue #269), null while it is pending, and
 * `withoutReview` (issue #273), true where it is made in place and no further cycle reviews it.
 */
export type CollectedIssue = Readonly<{ id: IssueId; round: number; scope: CorrectionScope; made: number | null; withoutReview: boolean }>;

/**
 * Issue #273, the one statement of the rule's review-time half: a code-review issue Codex states `records` does not count
 * toward the review's agreement where Codex states that nothing in the work would differ (requirements Q1), or where the
 * execution's report was already corrected in this code review (Q2).
 */
export const uncountedRecords = (issue: ValidatedIssue, reportCorrected: boolean): boolean =>
  issue.correctionScope === "records" && (reportCorrected || issue.workEffect?.kind === "none");

/** Issue #273: the ids of a review's issues uncountedRecords holds for. */
export const uncountedIds = (review: ValidatedReview, reportCorrected: boolean): ReadonlySet<IssueId> =>
  new Set(review.issues.filter((i) => uncountedRecords(i, reportCorrected)).map((i) => i.id));
/** Issue #269, S13: a correction made in place and not pending again, with the cycle at whose end it was made. */
export type MadeInPlace = Readonly<{ id: string; round: number }>;
/** Issue #269, S26: a correction pending at a code review's end, with the cycle of its first pending acceptance. */
export type PendingCorrection = Readonly<{ id: string; round: number }>;

/** Issue #269: the collected corrections not yet made in place. */
export const pendingOf = (collected: readonly CollectedIssue[]): readonly CollectedIssue[] => collected.filter((c) => c.made === null);
/** Issue #269: the collected corrections already made in place. */
export const madeOf = (collected: readonly CollectedIssue[]): readonly CollectedIssue[] => collected.filter((c) => c.made !== null);

/** Issue #269: what a reply of the in-place call can do wrong, in the order inPlaceValidation reports it. */
export const IN_PLACE_PROBLEM_KINDS = ["missing", "unknown", "duplicate", "wrongKind", "blank"] as const;
export type InPlaceProblem = Readonly<{ kind: (typeof IN_PLACE_PROBLEM_KINDS)[number]; id: string }>;

const ACCEPTING: ReadonlySet<string> = new Set(["accepted", "partially_accepted"]);
/**
 * The one statement of the rule (issues #267 and #269): where the disposition accepts the issue in full or in part and
 * both agents state the same kind, it is that kind; a disagreement, a kind either side omits, or a disposition that does
 * not accept is `work`.
 */
export const agreedScope = (issue: ValidatedIssue | undefined, disposition: ValidatedDisposition): CorrectionScope =>
  ACCEPTING.has(disposition.action) && issue?.correctionScope != null && issue.correctionScope === disposition.correctionScope ? issue.correctionScope : "work";

/** Issue #269: every problem of an in-place reply against the corrections it must make, by kind and then by id. */
export const inPlaceProblems = (issues: readonly CollectedIssue[], corrections: readonly Readonly<{ id: string; outcome: InPlaceOutcome }>[]): readonly InPlaceProblem[] => {
  const kindOf = new Map<string, CorrectionScope>(issues.map((i) => [i.id, i.scope]));
  const known = corrections.filter((c) => kindOf.has(c.id));
  return [
    ...problemsOf(issues.map((i) => i.id), corrections.map((c) => c.id)),
    ...byKind<InPlaceProblem>("wrongKind", known.filter((c) => c.outcome.kind !== "notMade" && c.outcome.kind !== kindOf.get(c.id)).map((c) => c.id)),
    ...byKind<InPlaceProblem>("blank", known.filter((c) => outcomeTexts(c.outcome).some((t) => t.trim() === "")).map((c) => c.id)),
  ];
};

/** The required strings of an in-place outcome. */
const outcomeTexts = (outcome: InPlaceOutcome): readonly string[] => {
  switch (outcome.kind) {
    case "records": return [outcome.text];
    case "check": return [outcome.command, outcome.result];
    case "trivial": return [outcome.change, outcome.commit];
    case "notMade": return [outcome.reason];
  }
};

/** The problems of one kind over the given ids, each id once, sorted. */
const byKind = <P extends Readonly<{ kind: string; id: string }>>(kind: P["kind"], of: readonly string[]): P[] => [...new Set(of)].sort().map((id) => ({ kind, id }) as P);

/** The missing, unknown and duplicate ids of a reply that must name each expected id once, shared by both validations. */
const problemsOf = (ids: readonly string[], given: readonly string[]): readonly Readonly<{ kind: "missing" | "unknown" | "duplicate"; id: string }>[] => {
  const expected = new Set(ids);
  return [
    ...byKind<{ kind: "missing"; id: string }>("missing", ids.filter((id) => !given.includes(id))),
    ...byKind<{ kind: "unknown"; id: string }>("unknown", given.filter((id) => !expected.has(id))),
    ...byKind<{ kind: "duplicate"; id: string }>("duplicate", given.filter((id, i) => expected.has(id) && given.indexOf(id) !== i)),
  ];
};

/** Issue #267: every problem of an amendment against the ids it must amend, by kind and then by id. */
export const amendmentProblems = (ids: readonly string[], amendments: readonly Readonly<{ id: string; text: string }>[]): readonly AmendmentProblem[] => {
  const expected = new Set(ids);
  return [...problemsOf(ids, amendments.map((a) => a.id)), ...byKind<AmendmentProblem>("blank", amendments.filter((a) => expected.has(a.id) && a.text.trim() === "").map((a) => a.id))];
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
 * Issues #267 and #269: which pending collected corrections, of any kind but work, are made. An id is withdrawn where, among its entries of the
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

/** Issue #269, S34: an answer to a dispute taken after its loop, as the revision cause's reconciliation reads it. */
export type AnswerAfterLoop = Readonly<{ targets: readonly string[]; applies: boolean; round: number }>;
/**
 * Issue #269, S34: the corrections made in place and pending at a code review's end, after the answers taken after its
 * loop. An answer for Codex's position (one that applies) taken after the loop ends the exemption of each correction made
 * in place it targets, as reopenedByDecision does within the loop: the id leaves `made` and is appended to `pending`
 * once, with the round of the first answer that targets it; an answer for Claude Code's position changes nothing.
 */
export const reopenedAfterLoop = (made: readonly MadeInPlace[], pending: readonly PendingCorrection[], answers: readonly AnswerAfterLoop[]): Readonly<{ made: readonly MadeInPlace[]; pending: readonly PendingCorrection[] }> => {
  const reopened = answers
    .filter((a) => a.applies)
    .flatMap((a) => a.targets.map((id) => ({ id, round: a.round })))
    .filter((r, k, all) => isMadeNotPending(made, pending, r.id) && all.findIndex((x) => x.id === r.id) === k);
  const ids = new Set(reopened.map((r) => r.id));
  return { made: made.filter((m) => !ids.has(m.id)), pending: [...pending, ...reopened] };
};

/** Issue #269, S34: whether an id is a correction made in place and not pending again, the exemption an applying answer ends. */
export const isMadeNotPending = (made: readonly Readonly<{ id: string }>[], pending: readonly Readonly<{ id: string }>[], id: string): boolean =>
  made.some((m) => m.id === id) && !pending.some((p) => p.id === id);

/** Issue #288: an issue the implementer accepted as a repetition (`duplicate_of`) of a correction already collected and still pending. */
export type Repetition = Readonly<{ id: IssueId; of: IssueId }>;
/**
 * Issue #288: the accepting dispositions (accepted or partially_accepted) of `round` whose validated `duplicateOf` names
 * a correction of `collected` that is pending (`made === null`) and was first accepted in an earlier cycle, in
 * disposition order. A correction made in place and not accepted again since has no pending entry, so its repetition
 * is not one of these and still counts.
 */
export const pendingRepetitions = (round: ValidatedRound, collected: readonly CollectedIssue[]): readonly Repetition[] =>
  round.dispositions.flatMap((d) =>
    ACCEPTING.has(d.action) && d.duplicateOf !== null && collected.some((c) => c.id === d.duplicateOf && c.made === null && c.round < round.round) ? [{ id: d.id, of: d.duplicateOf }] : [],
  );
