// A validated round: the review and Claude Code's response as one readonly value whose structure is
// guaranteed (findings 3, 4 and 7 of docs/functional-design-review.md; decisions Q2 and Q3). Pure. A failure was a halt
// under decision Q3; since issue #151 it gets one validation repair turn first (reviewValidation, roundValidation).

import { Result, Schema } from "effect";
import { CorrectionInvalid, InvestigationInvalid, RoundInvalid } from "./errors.ts";
import { correctionRepairPrompt, investigationRepairPrompt, partCollisionRepairPrompt, reviewRepairPrompt, roundRepairPrompt } from "./prompts.ts";
import type { Validation } from "./review.ts";
import type { Action, LogEntry, PlannerResponse, Review, UserQuestion, WorkEffect } from "./schema.ts";

import * as S from "./schema.ts";
import { isEffectDisposition, isEffectIssue, isWorkDisposition, isWorkIssue, workEffectOf } from "./workEffect.ts";
import { positionOf, resolutionOf } from "./resolution.ts";
import type { IssueId } from "./schema.ts";
export type { IssueId };

/** `workEffect` (issue #183): Codex's statement of the issue's effect on the work, null where the review carries none. */
export type ValidatedIssue = Readonly<{ id: IssueId; severity: Review["issues"][number]["severity"]; location: string; problem: string; evidence: string; workEffect: WorkEffect | null; position: S.Position | null; correctionScope: S.CorrectionScope | null }>;
export type ValidatedReview = Readonly<{ issues: readonly ValidatedIssue[] }>;

/** A reference that decision Q3 dropped: what the response named, in which field, and why it was dropped. */
export type ReferenceNote = Readonly<{ id: IssueId; field: "duplicate_of" | "reverses"; named: string; reason: "unknown" | "not_accepted" }>;
const isMarked = Schema.is(S.MarkedDisposition);
/**
 * Claude Code's mark on a disposition (issue #156), the one place the rule is stated: a disposition of the question
 * list's or the terms' response that is marked and not `accepted`, since an accepted issue is no disagreement. Only
 * those two subjects' schemas keep the field when the reply is decoded, so every other disposition has none.
 */
export const taskDisputeOf = (d: S.Disposition): boolean => isMarked(d) && d[S.TASK_DISPUTE_FIELD] && d.action !== "accepted";
/**
 * `taskDispute`: Claude Code's mark (issue #156), true only on a disposition other than `accepted`. `workEffect` (issue
 * #183): Claude Code's statement of the effect on the work, null where the response carries none and on `accepted`.
 */
export type ValidatedDisposition = Readonly<{
  id: IssueId;
  action: Action;
  rationale: string;
  duplicateOf: IssueId | null;
  reverses: IssueId | null;
  taskDispute: boolean;
  workEffect: WorkEffect | null;
  /** Issue #38: Claude Code's position, null exactly where carriesPosition is false, and its resolution or null. */
  position: S.Position | null;
  resolution: S.Resolution | null;
  /** Issue #267: Claude Code's scope of the correction, null where the response carries none and on a disposition not accepting. */
  correctionScope: S.CorrectionScope | null;
}>;
export type ValidatedSelfCorrection = Readonly<{ id: IssueId; newAction: "accepted" | "rejected" | "plan_error"; explanation: string; generated: boolean; position: S.Position | null; resolution: S.Resolution | null }>;
export type ValidatedRound = Readonly<{
  phase: number;
  round: number;
  review: ValidatedReview;
  dispositions: readonly ValidatedDisposition[];
  selfCorrections: readonly ValidatedSelfCorrection[];
  notes: readonly ReferenceNote[];
  reviewerFeedback: string;
  questionsForUser: readonly UserQuestion[];
  /** Issue #232: the response's correction_passages as it gave them; [] for a response whose schema lacks the field. */
  correctionPassages: readonly S.CorrectionPassages[];
}>;
const carriesPassages = Schema.is(Schema.Struct({ [S.CORRECTION_PASSAGES_FIELD]: Schema.Array(S.CorrectionPassages) }));
/** The response's correction_passages (issue #232), copied unchanged; their content is checked by src/keptCorrections.ts. */
const correctionPassagesOf = (response: PlannerResponse): readonly S.CorrectionPassages[] => (carriesPassages(response) ? response[S.CORRECTION_PASSAGES_FIELD] : []);

const ACCEPTED = new Set(["accepted", "partially_accepted"]);
const unique = <T>(items: readonly T[]): T[] => [...new Set(items)];
const duplicates = (ids: readonly string[]): string[] => unique(ids.filter((id, i) => ids.indexOf(id) !== i));
const roundInvalid = (fields: Partial<ConstructorParameters<typeof RoundInvalid>[0]>): RoundInvalid =>
  new RoundInvalid({ duplicateIssues: [], missing: [], duplicateDispositions: [], unknownDispositions: [], emptyIds: [], collidingIds: [], blankEffects: [], blankPositions: [], ...fields });

/**
 * A reply's statement of its effect on the work (issue #183): absent (null), the program's value, or blank. Only the plan's
 * and the work's schemas keep the field when the reply is decoded.
 */
type Stated = Readonly<{ kind: "absent" }> | Readonly<{ kind: "stated"; effect: WorkEffect }> | Readonly<{ kind: "blank" }>;
const statedOf = (reply: S.Issue | S.Disposition): Stated => {
  const raw = isEffectIssue(reply) || isEffectDisposition(reply) ? reply[S.WORK_EFFECT_FIELD] : null;
  if (raw === null) return { kind: "absent" };
  const effect = workEffectOf(raw);
  return Result.isSuccess(effect) ? { kind: "stated", effect: effect.success } : { kind: "blank" };
};
const effectOf = (stated: Stated): WorkEffect | null => (stated.kind === "stated" ? stated.effect : null);
/** Issue #267: a reply's scope of its correction, null where its schema lacks the field (every subject but the code review). */
const scopeOf = (reply: S.Issue | S.Disposition): S.CorrectionScope | null => (isWorkIssue(reply) || isWorkDisposition(reply) ? reply[S.CORRECTION_SCOPE_FIELD] : null);

/**
 * Issue #38: where a reply carries a position (concern and remedy), the one statement of the rule: wherever it gives a
 * resolution, whatever its action; on a disposition not accepted in full; on a self-correction that disputes a correction.
 */
export const carriesPosition = (reply: S.Disposition | S.SelfCorrection): boolean =>
  reply[S.RESOLUTION_FIELD] !== null || ("action" in reply ? reply.action !== "accepted" : reply.new_action === "rejected");
/** A disposition's or self-correction's position and resolution (issue #38), or "blank" where one required is blank. */
const positionedOf = (reply: S.Disposition | S.SelfCorrection): Result.Result<Readonly<{ position: S.Position | null; resolution: S.Resolution | null }>, "blank"> => {
  const resolution = resolutionOf(reply[S.RESOLUTION_FIELD]);
  if (Result.isFailure(resolution)) return Result.fail("blank");
  if (!carriesPosition(reply)) return Result.succeed({ position: null, resolution: resolution.success });
  const position = positionOf(reply);
  return Result.isFailure(position) ? Result.fail("blank") : Result.succeed({ position: position.success, resolution: resolution.success });
};
const positionedOr = (p: ReturnType<typeof positionedOf>) => (Result.isSuccess(p) ? p.success : { position: null, resolution: null });

/** A review with unique, non-empty issue ids, and no blank statement of an effect (issue #183). Checked before anything is counted or asked. */
export const validateReview = (review: Review): Result.Result<ValidatedReview, RoundInvalid> => {
  const ids = review.issues.map((i) => i.id);
  const duplicateIssues = duplicates(ids);
  const empty = ids.filter((id) => id === "").length;
  const stated = review.issues.map(statedOf);
  const blankEffects = review.issues.filter((_, k) => stated[k].kind === "blank").map((i) => i.id);
  const positions = review.issues.map(positionOf);
  const blankPositions = review.issues.filter((_, k) => Result.isFailure(positions[k])).map((i) => i.id);
  if (duplicateIssues.length > 0 || empty > 0 || blankEffects.length > 0 || blankPositions.length > 0) return Result.fail(roundInvalid({ duplicateIssues, emptyIds: empty > 0 ? ["an issue of the review"] : [], blankEffects, blankPositions }));
  return Result.succeed({
    issues: review.issues.map((i, k) => {
      const position = positions[k];
      return { id: i.id as IssueId, severity: i.severity, location: i.location, problem: i.problem, evidence: i.evidence, workEffect: effectOf(stated[k]), position: Result.isSuccess(position) ? position.success : null, correctionScope: scopeOf(i) };
    }),
  });
};

/**
 * The response against its validated review and the log: exactly one disposition per issue and none other,
 * non-empty ids, references normalised (Q3: a reference that names no current log entry, or a `reverses` whose
 * current entry is not an accepted correction, becomes null with a note), self-corrections with their generated
 * ids (`<prefix><phase>-S<round>-<k>`, the prefix of the subject: P, W, Q or G; a generated id that already exists in the log is invalid).
 */
export const validateRound = (review: ValidatedReview, response: PlannerResponse, log: readonly LogEntry[], phase: number, round: number, idPrefix: string, idNumber: number = phase): Result.Result<ValidatedRound, RoundInvalid> => {
  const issueIds = new Set<string>(review.issues.map((i) => i.id));
  const dispositionIds = response.dispositions.map((d) => d.id);
  // A statement on `accepted` is ignored, like the mark (issue #183): an accepted issue is no disagreement.
  const stated = response.dispositions.map((d): Stated => (d.action === "accepted" ? { kind: "absent" } : statedOf(d)));
  const positioned = response.dispositions.map(positionedOf);
  const selfPositioned = response.self_corrections.map(positionedOf);
  const problems = {
    missing: review.issues.map((i) => i.id).filter((id) => !dispositionIds.includes(id)),
    duplicateDispositions: duplicates(dispositionIds),
    unknownDispositions: unique(dispositionIds.filter((id) => id !== "" && !issueIds.has(id))),
    emptyIds: dispositionIds.some((id) => id === "") ? ["a disposition of the response"] : [],
    blankEffects: unique(response.dispositions.filter((_, k) => stated[k].kind === "blank").map((d) => d.id)),
    blankPositions: unique([
      ...response.dispositions.filter((_, k) => Result.isFailure(positioned[k])).map((d) => d.id),
      ...response.self_corrections.flatMap((sc, k) => (Result.isFailure(selfPositioned[k]) ? [sc.id === "" ? "a self-correction with an empty id" : sc.id] : [])),
    ]),
  };
  if (Object.values(problems).some((list) => list.length > 0)) return Result.fail(roundInvalid(problems));

  const current = new Map<string, LogEntry>();
  for (const entry of log) if (entry.superseded !== true) current.set(entry.id, entry);
  const notes: ReferenceNote[] = [];
  const reference = (id: IssueId, field: ReferenceNote["field"], named: string): IssueId | null => {
    if (named === "") return null;
    const entry = current.get(named);
    if (entry === undefined || named === id) {
      notes.push({ id, field, named, reason: "unknown" });
      return null;
    }
    if (field === "reverses" && !ACCEPTED.has(entry.action)) {
      notes.push({ id, field, named, reason: "not_accepted" });
      return null;
    }
    return named as IssueId;
  };
  const dispositions: ValidatedDisposition[] = response.dispositions.map((d, k) => {
    const id = d.id as IssueId;
    return {
      id,
      action: d.action,
      rationale: d.rationale,
      duplicateOf: reference(id, "duplicate_of", d.duplicate_of),
      reverses: reference(id, "reverses", d.reverses),
      taskDispute: taskDisputeOf(d),
      workEffect: effectOf(stated[k]),
      ...positionedOr(positioned[k]),
      // The scope means nothing on a disposition that does not accept the issue, as workEffect means nothing on `accepted`.
      correctionScope: ACCEPTED.has(d.action) ? scopeOf(d) : null,
    };
  });

  const known = new Set(log.map((e) => e.id));
  const selfCorrections: ValidatedSelfCorrection[] = response.self_corrections.map((sc, k) => ({
    id: (sc.id === "" ? `${idPrefix}${idNumber}-S${round}-${k + 1}` : sc.id) as IssueId,
    newAction: sc.new_action,
    explanation: sc.explanation,
    generated: sc.id === "",
    ...positionedOr(selfPositioned[k]),
  }));
  const collidingIds = selfCorrections.filter((sc) => sc.generated && known.has(sc.id)).map((sc) => sc.id);
  if (collidingIds.length > 0) return Result.fail(roundInvalid({ collidingIds }));

  return Result.succeed({ phase, round, review, dispositions, selfCorrections, notes, reviewerFeedback: response.reviewer_feedback, questionsForUser: response.questions_for_user, correctionPassages: correctionPassagesOf(response) });
};

/**
 * The validation of a corrective reply (issue #30), with the prompt of its repair turn: it may change only the action
 * and the rationale of the dispositions that were accepted in full or in part (correctivePrompt names them); every
 * other disposition, every reference and the rest of the response must be as in the previous response.
 */
export const correctiveValidation =
  <T extends PlannerResponse>(previous: PlannerResponse, acceptedIds: readonly string[]): Validation<T> =>
  (reply) => {
    const allowed = new Set(acceptedIds);
    const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
    const before = new Map(previous.dispositions.map((d) => [d.id, d] as const));
    const sameIds = reply.dispositions.length === previous.dispositions.length && reply.dispositions.every((d) => before.has(d.id));
    const changedIds = unique(
      reply.dispositions
        .filter((d) => {
          const was = before.get(d.id);
          if (was === undefined) return false;
          return allowed.has(d.id) ? d.duplicate_of !== was.duplicate_of || d.reverses !== was.reverses : !same(d, was);
        })
        .map((d) => d.id),
    );
    const other = [
      ...(sameIds ? [] : ["dispositions"]),
      ...(same(reply.self_corrections, previous.self_corrections) ? [] : ["self_corrections"]),
      ...(reply.reviewer_feedback === previous.reviewer_feedback ? [] : ["reviewer_feedback"]),
      ...(same(reply.questions_for_user, previous.questions_for_user) ? [] : ["questions_for_user"]),
    ];
    if (changedIds.length === 0 && other.length === 0) return Result.succeed({ value: reply, notes: [] });
    const error = new CorrectionInvalid({ changedIds, other });
    return Result.fail({ error, repair: correctionRepairPrompt(error, acceptedIds), budget: "shared" });
  };

/**
 * The validation of an investigation reply (issue #38), with the prompt of its repair turn: it may change any field of a
 * disposition or self-correction whose id is in `ids`, remove such a self-correction, and change the document; every
 * other disposition and self-correction, the reviewer_feedback and the questions_for_user must be as before.
 */
export const investigationValidation =
  <T extends PlannerResponse>(previous: PlannerResponse, ids: readonly string[]): Validation<T> =>
  (reply) =>
    {
    const allowed = new Set(ids);
    const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
    const keyed = <T extends { id: string }>(items: readonly T[]) => new Map(items.filter((x) => !allowed.has(x.id)).map((x) => [x.id, x] as const));
    const changed = <T extends { id: string }>(was: readonly T[], now: readonly T[]): string[] => {
      const before = keyed(was);
      const after = keyed(now);
      return unique([...before.keys(), ...after.keys()].filter((id) => !same(before.get(id), after.get(id))));
    };
    const changedIds = unique([...changed(previous.dispositions, reply.dispositions), ...changed(previous.self_corrections, reply.self_corrections)]);
    const sameIds = reply.dispositions.length === previous.dispositions.length && reply.dispositions.every((d) => previous.dispositions.some((p) => p.id === d.id));
    const other = [
      ...(sameIds ? [] : ["dispositions"]),
      ...(reply.reviewer_feedback === previous.reviewer_feedback ? [] : ["reviewer_feedback"]),
      ...(same(reply.questions_for_user, previous.questions_for_user) ? [] : ["questions_for_user"]),
    ];
    if (changedIds.length === 0 && other.length === 0) return Result.succeed({ value: reply, notes: [] });
    const error = new InvestigationInvalid({ changedIds, other });
    return Result.fail({ error, repair: investigationRepairPrompt(error, ids), budget: "shared" });
  };

/** A review's validation with its repair turn (issue #151): unique, non-empty issue ids, or Codex's repair prompt. */
export const reviewValidation: Validation<Review> = (review) => repairable(review, validateReview(review), reviewRepairPrompt);

/**
 * Issue #252: a part's review in a cycle of several parts must not raise a new id an earlier part of the cycle raised
 * (`usedIds`: the new ids of the earlier parts; an id already in the log is merged, never refused). `form` is the part's
 * id form, which its repair prompt names.
 */
export const partCollisionValidation =
  (usedIds: ReadonlySet<string>, form: string): Validation<Review> =>
  (review) => {
    const colliding = unique(review.issues.map((i) => i.id).filter((id) => usedIds.has(id)));
    return colliding.length === 0
      ? Result.succeed({ value: review, notes: [] })
      : Result.fail({ error: roundInvalid({ duplicateIssues: colliding }), repair: partCollisionRepairPrompt(colliding, form), budget: "shared" });
  };

/** A check's result as a Validation's: the reply unchanged, or the failure with the prompt of its repair turn. */
const repairable = <T>(reply: T, checked: Result.Result<unknown, RoundInvalid>, repair: (error: RoundInvalid) => string): ReturnType<Validation<T>> =>
  Result.isFailure(checked) ? Result.fail({ error: checked.failure, repair: repair(checked.failure), budget: "shared" }) : Result.succeed({ value: reply, notes: [] });

/**
 * A response's validation with its repair turn (issue #151): `check` is the round's validation against its review and the
 * log as the round began (roundCheckOf of src/reviewState.ts); a failure gets Claude Code's repair prompt, which names the
 * review's issue ids. The reply is returned unchanged.
 */
export const roundValidation =
  <R extends PlannerResponse>(check: (response: PlannerResponse) => Result.Result<ValidatedRound, RoundInvalid>, reviewIds: readonly string[]): Validation<R> =>
  (reply) =>
    repairable(reply, check(reply), (error) => roundRepairPrompt(error, reviewIds));
