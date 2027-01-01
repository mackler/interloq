/**
 * The check of a revision against the corrections accepted earlier in its review loop (issue #232; pure: no I/O, no
 * Effect services). Claude Code names, per issue it accepts in full or in part, the passages of the file it returns that
 * carry the correction (correction_passages); the program records them on the issue's log entry (kept_passages), and
 * every later response of the loop must still contain each recorded passage, unless one of its validated dispositions
 * reverses that issue (behavior 7's reversal) or an entry of the response restates it with its passages as they now read.
 */
import { Result } from "effect";
import { blocksText, piecesText } from "./pieces.ts";
import { elementsOf, entriesOf, flatten } from "./analysisView.ts";
import { KEPT_CORRECTION_PROBLEM_KINDS, type KeptCorrectionProblem, keptCorrectionsRepairPrompt, type PassageReplacement, passageReplacedNote } from "./prompts.ts";
import type { ValidatedDisposition, ValidatedRound } from "./round.ts";
import type { CorrectionPassages, DecisionAnalysis, LogEntry, Piece, Plan, QuestionEntry, TermsEntry } from "./schema.ts";
import type { ReplyCheck } from "./review.ts";

import { nearPassageInFields, normalizedSpace } from "./nearPassage.ts";

export { normalizedSpace } from "./nearPassage.ts";
export type { PassageReplacement } from "./prompts.ts";

/** Whether a passage stands, whitespace aside, within one of the texts (a passage never spans two fields). */
export const occursInTexts = (passage: string, texts: readonly string[]): boolean => {
  const wanted = normalizedSpace(passage);
  return texts.some((t) => normalizedSpace(t).includes(wanted));
};

/** One accepted correction of the loop and the passages that carry it. */
export type KeptCorrection = Readonly<{ id: string; passages: readonly string[] }>;

const current = (log: readonly LogEntry[], phase: number): readonly LogEntry[] => log.filter((e) => !e.superseded && e.phase === phase);
const passagesOf = (e: LogEntry): readonly string[] => (e.source === "user" ? [] : e.kept_passages);

/**
 * The corrections a response of the loop of `phase` must keep: the current entries of source review or self_correction
 * that carry passages. A self-correction's entry is read since appendRound supersedes an accepted review entry with it and
 * carries its passages forward; the phase, since the plan's issue-log.json holds every planning phase's entries.
 * KEPT_CORRECTIONS_SCOPE_SENTENCE of src/prompts.ts states this scope to Claude Code: a change of one needs the other.
 */
export const keptBaselineOf = (log: readonly LogEntry[], phase: number): readonly KeptCorrection[] =>
  current(log, phase).flatMap((e) => (passagesOf(e).length > 0 ? [{ id: e.id, passages: passagesOf(e) }] : []));

/** The ids the validated dispositions reverse (validateRound normalized `reverses`). */
const reversedIdsOf = (dispositions: readonly Pick<ValidatedDisposition, "reverses">[]): ReadonlySet<string> =>
  new Set(dispositions.flatMap((d) => (d.reverses === null ? [] : [d.reverses as string])));

/** Issue #309: each id's first entry of a reply's correction_passages, its later entries ignored. */
const firstEntries = (entries: readonly CorrectionPassages[]): ReadonlyMap<string, readonly string[]> => {
  const first = new Map<string, readonly string[]>();
  for (const e of entries) if (!first.has(e.id)) first.set(e.id, e.passages);
  return first;
};

/**
 * Issue #309: the corrections of the loop's phase that the log as the round began protects, that no disposition of the
 * round's final reply reverses, and whose id's first entry in that reply's correction_passages has no passage: the
 * corrections the next review is asked to verify. In baseline order, each with its recorded passages.
 */
export const unverifiedCorrections = (startLog: readonly LogEntry[], phase: number, round: Pick<ValidatedRound, "dispositions" | "correctionPassages">): readonly KeptCorrection[] => {
  const reversed = reversedIdsOf(round.dispositions);
  const first = firstEntries(round.correctionPassages);
  return keptBaselineOf(startLog, phase).filter((c) => !reversed.has(c.id) && first.get(c.id)?.length === 0);
};

/**
 * Issue #309: the corrections of the list whose id's latest current entry of the phase in the log is not the developer's
 * decision, which ends a correction's protection; an id with no current entry of the phase is kept. In the list's order.
 */
export const undecided = (corrections: readonly KeptCorrection[], log: readonly LogEntry[], phase: number): readonly KeptCorrection[] => {
  const latest = new Map<string, LogEntry>();
  for (const e of current(log, phase)) latest.set(e.id, e);
  return corrections.filter((c) => latest.get(c.id)?.source !== "user");
};

/**
 * Issue #309: the recorded corrections at least one of whose passages the document an application of the user's decisions
 * returned no longer holds, neither verbatim nor within its allowance (nearPassage none), each with all its passages, in
 * baseline order. The texts are normalized once; a correction stops being searched at its first missing passage.
 */
export const missingAfterApplication = (baseline: readonly KeptCorrection[], texts: readonly string[]): readonly KeptCorrection[] => {
  const fields = texts.map(normalizedSpace);
  return baseline.filter((c) => c.passages.some((p) => nearPassageInFields(p, fields).kind === "none"));
};

/**
 * Issue #309: the losses pending since an application that a later corrective or investigation reply neither restores nor
 * withdraws. Restored: its first entry in the reply's correction_passages has passages, or it has no entry and the id is
 * in the reply's judged baseline (`judged`); withdrawn: a disposition of the id that accepts it neither in full nor in part,
 * or, since code review 1 of issue #309 (W1-R1-2-2), any disposition of the reply that validly reverses it, since a
 * reversal ends a correction's protection. O(D + C + N) time for D dispositions, C entries and N pending corrections.
 */
export const stillLost = (pending: readonly KeptCorrection[], judged: ReadonlySet<string>, round: Pick<ValidatedRound, "dispositions" | "correctionPassages">): readonly KeptCorrection[] => {
  const withdrawn = new Set([...round.dispositions.flatMap((d) => (d.action === "accepted" || d.action === "partially_accepted" ? [] : [d.id as string])), ...reversedIdsOf(round.dispositions)]);
  const first = firstEntries(round.correctionPassages);
  const restored = (id: string): boolean => {
    const entry = first.get(id);
    return entry === undefined ? judged.has(id) : entry.length > 0;
  };
  return pending.filter((c) => !restored(c.id) && !withdrawn.has(c.id));
};

/** The ids an entry of correction_passages may restate: corrections that carry passages, and issues accepted earlier. */
export const restatable = (log: readonly LogEntry[], phase: number): ReadonlySet<string> =>
  new Set(current(log, phase).flatMap((e) => (passagesOf(e).length > 0 || (e.source === "review" && (e.action === "accepted" || e.action === "partially_accepted")) ? [e.id] : [])));

/**
 * The passages each entry keeps after a round (issue #232), the rule appendRound applies: this round's entry of the id
 * (its correction_passages) wins; otherwise the earlier passages stand, except that an accepted issue of this round
 * without an entry keeps none, and a validated reversal of this round clears them. `earlier` is the log as the round began.
 */
export const keptPassagesAfter = (earlier: readonly LogEntry[], round: ValidatedRound) => {
  const entry = (id: string): readonly string[] | undefined => round.correctionPassages.find((e) => e.id === id)?.passages;
  const before = (id: string): readonly string[] => {
    const found = earlier.filter((e) => !e.superseded && e.id === id).at(-1);
    return found === undefined ? [] : passagesOf(found);
  };
  const reversed = reversedIdsOf(round.dispositions);
  const cleared = (id: string, passages: readonly string[]): readonly string[] => (reversed.has(id) ? [] : passages);
  return {
    /** A review entry of this round. */
    review: (id: string, accepted: boolean): readonly string[] => cleared(id, entry(id) ?? (accepted ? [] : before(id))),
    /** A self-correction entry of this round. */
    selfCorrection: (id: string): readonly string[] => cleared(id, entry(id) ?? before(id)),
    /** An earlier entry no entry of this round replaces: restated or reversed in place, else unchanged. */
    earlierEntry: (e: LogEntry): LogEntry => {
      if (e.source === "user" || e.superseded) return e;
      const passages = cleared(e.id, entry(e.id) ?? e.kept_passages);
      return passages === e.kept_passages ? e : { ...e, kept_passages: passages };
    },
  };
};

export type KeptCorrectionsInput = Readonly<{
  baseline: readonly KeptCorrection[];
  restatable: ReadonlySet<string>;
  /** The validated dispositions of src/round.ts, whose `reverses` validateRound normalized. */
  dispositions: readonly Pick<ValidatedDisposition, "id" | "action" | "reverses">[];
  entries: readonly CorrectionPassages[];
  texts: readonly string[];
}>;

/**
 * The check's outcome (issue #297): the problems, the entries with each passage taken from the file in place of a named
 * one the file holds near its quoted form, and those replacements. Since issue #308 `entries` also holds, after the
 * reply's own entries, a restatement of each recorded correction one of whose passages the file holds only near its
 * recorded form: every recorded passage of it, in order, a near one replaced by the file's text.
 */
export type KeptCorrectionsOutcome = Readonly<{
  problems: readonly KeptCorrectionProblem[];
  entries: readonly CorrectionPassages[];
  replacements: readonly PassageReplacement[];
  /**
   * Issue #309: the correction passages the reply is accepted with where its problems remain after the check's repair
   * turn. Each id the reply names, once (its first entry), where it is accepted in this reply or restatable: its kept texts
   * where every passage stands, else none. Then each recorded correction the reply does not name or reverse: none where
   * any of its passages is missing, else its restatement where one passage stands only near. appendRound's rule
   * (keptPassagesAfter) makes an entry of this round win, so an entry with no passage clears the correction's
   * kept_passages: from then on the next review verifies it.
   */
  fallback: readonly CorrectionPassages[];
  /** The replacements of the passages `fallback` keeps. */
  fallbackReplacements: readonly PassageReplacement[];
}>;

/** A passage as the check judges it against the texts: its problem where nothing is near it, the text kept, and the replacement where the file's text is kept in its place. */
type Judged = Readonly<{ problem: KeptCorrectionProblem | null; kept: string; replacement: PassageReplacement | null }>;

export const keptCorrectionsOutcome = (input: KeptCorrectionsInput): KeptCorrectionsOutcome => {
  const accepted = new Set(input.dispositions.filter((d) => d.action === "accepted" || d.action === "partially_accepted").map((d) => d.id as string));
  const reversed = reversedIdsOf(input.dispositions);
  const named = new Set(input.entries.map((e) => e.id));
  const counts = new Map<string, number>();
  for (const e of input.entries) counts.set(e.id, (counts.get(e.id) ?? 0) + 1);
  const problem = (kind: KeptCorrectionProblem["kind"], id: string, passage = ""): KeptCorrectionProblem => ({ kind, id, passage });
  /** A passage found as it is, taken from the file near it (`replaced` building the replacement), or not in the file (`missing`). */
  const fields = input.texts.map(normalizedSpace);
  const nearJudged = (passage: string, missing: KeptCorrectionProblem, replaced: (kept: string, edits: number) => PassageReplacement): Judged => {
    const near = nearPassageInFields(passage, fields);
    if (near.kind === "exact") return { problem: null, kept: passage, replacement: null };
    if (near.kind === "near") return { problem: null, kept: near.text, replacement: replaced(near.text, near.edits) };
    return { problem: missing, kept: passage, replacement: null };
  };
  /** A named passage: blank, or judged against the texts. */
  const judgedNamed = (id: string, passage: string): Judged =>
    passage.trim() === ""
      ? { problem: problem("passageBlank", id), kept: passage, replacement: null }
      : nearJudged(passage, problem("passageNotInReply", id, passage), (kept, edits) => ({ kind: "named", id, named: passage, kept, edits }));
  /** A passage recorded earlier in the loop (issue #308). */
  const judgedRecorded = (id: string, passage: string): Judged =>
    nearJudged(passage, problem("correctionMissing", id, passage), (kept, edits) => ({ kind: "recorded", id, recorded: passage, kept, edits }));
  /** One judged entry, built once: its entry with each passage as kept, its problems and replacements, whether it is whole. */
  const recordOf = (id: string, judged: readonly Judged[]) => {
    const problems = judged.flatMap((j) => (j.problem === null ? [] : [j.problem]));
    return { id, entry: { id, passages: judged.map((j) => j.kept) }, problems, replacements: judged.flatMap((j) => (j.replacement === null ? [] : [j.replacement])), whole: problems.length === 0 };
  };
  type JudgedRecord = ReturnType<typeof recordOf>;
  const judgedEntries = input.entries.map((e) => recordOf(e.id, e.passages.map((p) => judgedNamed(e.id, p))));
  const judgedBaseline = input.baseline.filter((c) => !reversed.has(c.id) && !named.has(c.id)).map((c) => recordOf(c.id, c.passages.map((p) => judgedRecorded(c.id, p))));
  const restated = judgedBaseline.filter((c) => c.replacements.length > 0);
  const cleared = (id: string): CorrectionPassages => ({ id, passages: [] });
  const problems: readonly KeptCorrectionProblem[] = [
    ...[...accepted].filter((i) => !named.has(i)).map((i) => problem("entryMissing", i)),
    ...[...named].filter((i) => (counts.get(i) ?? 0) > 1).map((i) => problem("entryDuplicate", i)),
    ...[...named].filter((i) => !accepted.has(i) && !input.restatable.has(i)).map((i) => problem("entryNotAccepted", i)),
    ...judgedEntries.flatMap((e) => e.problems),
    ...judgedBaseline.flatMap((c) => c.problems),
  ];
  const firstOf = new Map<string, JudgedRecord>();
  for (const e of judgedEntries) if (!firstOf.has(e.id) && (accepted.has(e.id) || input.restatable.has(e.id))) firstOf.set(e.id, e);
  // The fallback's records: an entry or a restatement kept whole shares its entry and replacements with `entries`.
  const kept = [...[...firstOf.values()].filter((e) => e.whole), ...restated.filter((c) => c.whole)];
  const fallback: readonly CorrectionPassages[] = [
    ...[...firstOf.values()].map((e) => (e.whole ? e.entry : cleared(e.id))),
    ...judgedBaseline.flatMap((c) => (!c.whole ? [cleared(c.id)] : c.replacements.length > 0 ? [c.entry] : [])),
  ];
  const rank = (k: KeptCorrectionProblem["kind"]) => KEPT_CORRECTION_PROBLEM_KINDS.indexOf(k);
  return {
    problems: [...problems].sort((a, b) => rank(a.kind) - rank(b.kind) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    entries: [...judgedEntries.map((e) => e.entry), ...restated.map((c) => c.entry)],
    replacements: [...judgedEntries.flatMap((e) => e.replacements), ...restated.flatMap((c) => c.replacements)],
    fallback,
    fallbackReplacements: kept.flatMap((e) => e.replacements),
  };
};

/** The problems of a response against its loop's accepted corrections, by kind (KEPT_CORRECTION_PROBLEM_KINDS) then id. */
export const keptCorrectionProblems = (input: KeptCorrectionsInput): readonly KeptCorrectionProblem[] => keptCorrectionsOutcome(input).problems;

const optionTexts = (o: Readonly<{ label: readonly Piece[]; description: readonly Piece[] }>): readonly string[] => [piecesText(o.label), piecesText(o.description)];

/** The plan's texts: each stage's title, each step's label and text. */
export const planTexts = (plan: Plan): readonly string[] => plan.stages.flatMap((stage) => [stage.title, ...stage.steps.flatMap((step) => [step.label, step.text])]);
/** The question list's texts: per entry its question, context, history, reason, proposed answers and default. */
export const questionListTexts = (questions: readonly QuestionEntry[]): readonly string[] =>
  questions.flatMap((q) => [piecesText(q.question), ...blocksText(q.context), ...blocksText(q.history), ...blocksText(q.reason), ...q.proposed_answers.flatMap(optionTexts), q.default_answer]);
/** The terms' texts: the same fields of each entry, and each explanation's term and senses. */
export const termsTexts = (entries: readonly TermsEntry[]): readonly string[] =>
  entries.flatMap((t) => [piecesText(t.question), ...blocksText(t.context), ...blocksText(t.history), ...blocksText(t.reason), ...t.proposed_answers.flatMap(optionTexts), ...t.explanations.flatMap((x) => [x.term, ...x.senses])]);
/** A decision analysis's texts: the decision, each column's option, what is unclear, each entry's title and every element and argument at every depth, and the recommendation. */
export const analysisTexts = (analysis: DecisionAnalysis): readonly string[] => [
  analysis.decision,
  ...analysis.columns.flatMap((c) => (c.kind === "unclear" ? [c.option, c.unclear] : [c.option])),
  ...entriesOf(analysis).flatMap((e) => [e.title, ...elementsOf(e).flatMap((el) => [el.text, ...flatten(el.counterarguments).map((a) => a.text)])]),
  analysis.recommendation.option,
  analysis.recommendation.reason,
];

export type KeptCorrectionsSetup<R> = Readonly<{
  baseline: readonly KeptCorrection[];
  restatable: ReadonlySet<string>;
  dispositionsOf: (reply: R) => readonly Pick<ValidatedDisposition, "id" | "action" | "reverses">[];
}>;

/**
 * The check as a ReplyCheck: where any problem is found, a failure with its problems, its repair prompt, and the reply
 * as it is accepted once the check's repair turn is spent (issue #309): its correction passages replaced by the fallback.
 */
export const keptCorrectionsValidation =
  <R>(
    setup: KeptCorrectionsSetup<R>,
    textsOf: (reply: R) => readonly string[],
    entriesOf: (reply: R) => readonly CorrectionPassages[],
    withEntries: (reply: R, entries: readonly CorrectionPassages[]) => R,
  ): ReplyCheck<R> =>
  (reply) => {
    const texts = textsOf(reply);
    const { problems, entries, replacements, fallback, fallbackReplacements } = keptCorrectionsOutcome({ baseline: setup.baseline, restatable: setup.restatable, dispositions: setup.dispositionsOf(reply), entries: entriesOf(reply), texts });
    if (problems.length > 0)
      return Result.fail({ budget: "keptCorrections" as const, problems, repair: keptCorrectionsRepairPrompt(problems, texts), accept: { value: withEntries(reply, fallback), notes: fallbackReplacements.map(passageReplacedNote) } });
    return Result.succeed(replacements.length === 0 ? { value: reply, notes: [] } : { value: withEntries(reply, entries), notes: replacements.map(passageReplacedNote) });
  };
