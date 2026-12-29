// The amendment of a rule that failed to prevent a run's recurring corrections (pure; issue #296): the corrections it
// is drafted from, the names of the rules a draft may name, the validation of a draft, and the issue Interloq files in
// its own repository, with its size bounded and, for a run of another project, nothing of that project's records quoted.
import { Result } from "effect";
import { RECORDS_DIR, type RunRoot } from "./artifacts.ts";
import { AmendmentInvalid } from "./errors.ts";
import { type CommentKey, runCommentKey } from "./itemComments.ts";
import * as prompts from "./prompts.ts";
import {
  AMENDMENT_DRAFT_CHARACTER_LIMIT,
  AMENDMENT_HEADINGS,
  AMENDMENT_NO_BEHAVIORS,
  AMENDMENT_NO_RULE,
  AMENDMENT_NONE_TEXT,
  AMENDMENT_UNAGREED,
  amendmentAnswerWithheld,
  amendmentExistingRuleText,
  amendmentIssueTitle,
  amendmentMoreCorrections,
  amendmentMoreObjections,
  amendmentPositionWithheld,
  amendmentRecordsLine,
  amendmentRepairPrompt,
  amendmentIdWithheld,
  correctionIdentityShown,
  QUESTION_RULES,
  type RuleDraftProblem,
} from "./prompts.ts";
import type { Validation } from "./review.ts";
import type * as S from "./schema.ts";
import type { RecordSource } from "./services.ts";
import { parseJson } from "./state.ts";

/** One correction that met #295's measure, with the code review and the cycle that accepted it. */
export type RecurringCorrection = Readonly<{ id: string; review: number; cycle: number; problem: string; rationale: string }>;
/** The corrections an amendment is drafted from, never none. */
export type RecurringCorrections = Readonly<{ corrections: readonly [RecurringCorrection, ...RecurringCorrection[]] }>;

/** The repository the issue is filed in (requirements Q1), and by which a project is Interloq's own. */
export const RULE_ISSUES_REPOSITORY = { owner: "mackler", repo: "interloq" } as const;
export const isOwnRepository = (tracker: S.TrackerConfig | null): boolean => tracker !== null && tracker.kind === "github" && tracker.owner === RULE_ISSUES_REPOSITORY.owner && tracker.repo === RULE_ISSUES_REPOSITORY.repo;

/**
 * The rules a draft may name: every exported name of the running program's src/prompts.ts, the installed copy's own
 * in every project, and QUESTION_RULES.<id> for each entry of QUESTION_RULES.
 */
export const RULE_NAMES: ReadonlySet<string> = new Set([...Object.keys(prompts), ...QUESTION_RULES.map((r) => `QUESTION_RULES.${r.id}`)]);

export const DRAFT_CHARACTER_LIMIT = AMENDMENT_DRAFT_CHARACTER_LIMIT;
export const IDENTITIES_CHARACTER_LIMIT = 8_000;
const ID_CHARACTER_LIMIT = 200;
export const POSITION_CHARACTER_LIMIT = 2_000;
/** The body's limit, GitHub's for an issue's body (COMMENT_LENGTH_LIMIT of src/preparedComments.ts). */
export const BODY_CHARACTER_LIMIT = 65_536;
export const QUOTE_WORDS = 8;

const words = (text: string): readonly string[] => text.toLowerCase().split(/\s+/u).filter((w) => w !== "");
/** Every text field a log entry holds (code review 2, W2-R2-1): each is a source the issue may not quote. */
export const logEntryTexts = (entry: S.LogEntry): readonly string[] => {
  const base = [entry.problem, entry.rationale];
  const position = (p: S.Position | null) => (p === null ? [] : [p.concern, p.remedy]);
  const resolution = (r: S.Resolution | null) => (r === null ? [] : [r.text, ...r.changes]);
  const difference = (e: S.WorkEffect) => (e.kind === "differs" ? [e.difference] : []);
  switch (entry.source) {
    case "review":
      return [
        ...base,
        entry.evidence,
        entry.location,
        ...position(entry.reviewer_position),
        ...position(entry.planner_position),
        ...(entry.work_effects === null ? [] : [...difference(entry.work_effects.reviewer), ...difference(entry.work_effects.planner)]),
        ...resolution(entry.resolution),
        ...entry.kept_passages,
      ];
    case "self_correction":
      return [...base, ...position(entry.planner_position), ...resolution(entry.resolution), ...entry.kept_passages];
    case "user":
      return base;
  }
};

/** The old and the new side of each hunk of a unified diff, prefixes removed, so a copy that crosses lines is a run. */
export const diffCodeTexts = (diff: string): readonly string[] => {
  // One pass over the lines (code review 3, W3-R1-1): a hunk is open from its @@ line until the next @@ or diff --git
  // line, and its body lines are pushed to its own array, so the cost is linear in the diff.
  const hunks: string[][] = [];
  let open: string[] | null = null;
  for (const line of diff.split("\n")) {
    if (line.startsWith("@@")) {
      open = [];
      hunks.push(open);
    } else if (line.startsWith("diff --git ")) open = null;
    else if (open !== null && /^[ +-]/u.test(line)) open.push(line);
  }
  return hunks.flatMap((lines) => {
    const side = (keep: string) => lines.filter((l) => l.startsWith(" ") || l.startsWith(keep)).map((l) => l.slice(1)).join("\n");
    return [side("-"), side("+")];
  });
};

/** Every string value of a parsed JSON value, in document order, keys excluded; a loop over a work list. */
const stringValues = (root: unknown): readonly string[] => {
  const strings: string[] = [];
  // The values still to visit, the next one last, so the document's order is kept.
  const pending: unknown[] = [root];
  while (pending.length > 0) {
    const value = pending.pop();
    if (typeof value === "string") strings.push(value);
    else if (Array.isArray(value)) for (let i = value.length - 1; i >= 0; i--) pending.push(value[i]);
    else if (value !== null && typeof value === "object") {
      const values = Object.values(value);
      for (let i = values.length - 1; i >= 0; i--) pending.push(values[i]);
    }
  }
  return strings;
};

/**
 * Code review 3 (W3-R3-1): every string value of a JSON text, in document order, object keys excluded since they are
 * Interloq's field names; never plain recursion, since the nesting depth is unbounded input. Code review 4 (W4-R3-9-1):
 * a text that is not one JSON value (a counts file in the line format, a malformed reply) gives the whole text, so a
 * run across a line break is still a source's, and then each non-blank line's string values where it parses, or its
 * own text where it does not, each text given once.
 */
export const jsonStrings = (text: string): readonly string[] => {
  const parsed = parseJson("", text);
  if (Result.isSuccess(parsed)) return stringValues(parsed.success);
  const lines = text.split("\n").filter((line) => line.trim() !== "").flatMap((line) => {
    const one = parseJson("", line);
    return Result.isSuccess(one) ? stringValues(one.success) : [line];
  });
  return [...new Set([text, ...lines])];
};

/** Code review 3 (W3-R3-1): the texts of the records a quotation check reads, a record whose read failed giving none. */
export const recordSourceTexts = (records: readonly RecordSource[]): readonly string[] =>
  records.flatMap((r) => (r.text === null ? [] : r.format === "diff" ? [r.text, ...diffCodeTexts(r.text)] : r.format === "json" ? jsonStrings(r.text) : [r.text]));

/** Whether a text quotes the sources, its index built once for every text it is asked about (code review 2, W2-R3-1-2). */
export type Quoter = (text: string) => boolean;
/** Murmur3's finalizer, so every bit of the key depends on every id. */
const mix32 = (h: number): number => {
  let x = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return (x ^ (x >>> 16)) >>> 0;
};
/** Two 26-bit hashes of a run's QUOTE_WORDS word ids, combined into one exact safe integer (code review 4, W4-R1-1-2). */
const runKey = (ids: Int32Array, start: number): number => {
  let h1 = 0x811c9dc5;
  let h2 = 0x9747b28c;
  for (let k = start; k < start + QUOTE_WORDS; k++) {
    h1 = Math.imul(h1 ^ ids[k]!, 0x01000193);
    h2 = Math.imul(h2 ^ ids[k]!, 0x5bd1e995) + 0x6b43a9b5;
  }
  return (mix32(h1) & 0x3ffffff) * 0x4000000 + (mix32(h2) & 0x3ffffff);
};
/** Whether the QUOTE_WORDS ids from aStart in a equal those from bStart in b, id by id. */
const sameRun = (a: Int32Array, aStart: number, b: Int32Array, bStart: number): boolean => {
  for (let k = 0; k < QUOTE_WORDS; k++) if (a[aStart + k] !== b[bStart + k]) return false;
  return true;
};
/**
 * Code review 4 (W4-R1-1-2): the quoter with the run key given, the seam a collision test uses. Each distinct word gets
 * an integer id and the sources become one array of ids; each run is keyed by its ids' hash in an open-addressed table
 * of typed arrays (its key and its start), so no run's string and no per-run object is built. A text's run is looked up
 * by its key and compared id by id, so a collision never answers wrongly. Each distinct run is stored once, an identical
 * run's insertion skipped after an exact comparison (code review 5, W5-R1-1).
 */
export const quoterOfHashed = (sources: readonly string[], hash: (ids: Int32Array, start: number) => number): Quoter => {
  const ids = new Map<string, number>();
  const seen = new Set<string>();
  const indexed = sources.filter((source) => {
    // A source identical to one already indexed adds no run.
    if (seen.has(source)) return false;
    seen.add(source);
    return true;
  });
  const sourceWords = indexed.map(words);
  const flat = new Int32Array(sourceWords.reduce((n, ws) => n + ws.length, 0));
  const runStarts: number[] = [];
  let length = 0;
  for (const ws of sourceWords) {
    const start = length;
    for (const w of ws) {
      const known = ids.get(w);
      const id = known ?? ids.size;
      if (known === undefined) ids.set(w, id);
      flat[length++] = id;
    }
    for (let i = start; i + QUOTE_WORDS <= length; i++) runStarts.push(i);
  }
  if (runStarts.length === 0) return () => false;
  // A power of two at least twice the runs, so probing ends; a slot's start is held plus one, 0 marking it empty.
  let size = 1;
  while (size < runStarts.length * 2) size *= 2;
  // The key's low bits (ToInt32 keeps them) pick its slot.
  const mask = size - 1;
  const keys = new Float64Array(size);
  const starts = new Int32Array(size);
  for (const start of runStarts) {
    const key = hash(flat, start);
    let slot = key & mask;
    let stored = false;
    for (; starts[slot] !== 0; slot = (slot + 1) & mask) {
      if (keys[slot] === key && sameRun(flat, starts[slot]! - 1, flat, start)) {
        stored = true;
        break;
      }
    }
    if (stored) continue;
    keys[slot] = key;
    starts[slot] = start + 1;
  }
  return (text) => {
    const ws = words(text);
    const textIds = new Int32Array(ws.length);
    // The number of consecutive known words ending at the current one: a word with no id ends every run through it.
    let known = 0;
    for (let i = 0; i < ws.length; i++) {
      const id = ids.get(ws[i]!);
      if (id === undefined) {
        known = 0;
        continue;
      }
      textIds[i] = id;
      known++;
      if (known < QUOTE_WORDS) continue;
      const start = i - QUOTE_WORDS + 1;
      const key = hash(textIds, start);
      for (let slot = key & mask; starts[slot] !== 0; slot = (slot + 1) & mask) {
        if (keys[slot] === key && sameRun(flat, starts[slot]! - 1, textIds, start)) return true;
      }
    }
    return false;
  };
};
export const quoterOf = (sources: readonly string[]): Quoter => quoterOfHashed(sources, runKey);
/** Whether a text holds a run of QUOTE_WORDS consecutive words of any source, whitespace and case aside. */
export const quotesRecords = (text: string, sources: readonly string[]): boolean => quoterOf(sources)(text);

/** The draft's section of the issue body: the one rendering both the validation measures and the body publishes. */
export const renderedDraft = (draft: S.AmendmentDraft): string =>
  [
    AMENDMENT_HEADINGS.rule,
    draft.rule.kind === "existing" ? amendmentExistingRuleText(draft.rule.name) : AMENDMENT_NONE_TEXT,
    draft.rule.kind === "existing" ? AMENDMENT_HEADINGS.amended : AMENDMENT_HEADINGS.added,
    draft.rule.kind === "existing" ? draft.rule.amended_wording : draft.rule.new_rule,
    AMENDMENT_HEADINGS.reason,
    draft.reason,
    AMENDMENT_HEADINGS.behaviors,
    draft.decided_behaviors.length === 0 ? AMENDMENT_NO_BEHAVIORS : draft.decided_behaviors.map((b) => `- ${b}`).join("\n"),
  ].join("\n\n");

/** The draft's text fields, each named as a problem names it. */
const draftFields = (draft: S.AmendmentDraft): readonly (readonly [Extract<RuleDraftProblem, { kind: "blank" }>["field"], string])[] => [
  ...(draft.rule.kind === "existing" ? ([["name", draft.rule.name], ["amended_wording", draft.rule.amended_wording]] as const) : ([["new_rule", draft.rule.new_rule]] as const)),
  ["reason", draft.reason],
  ...draft.decided_behaviors.map((b) => ["decided_behavior", b] as const),
];

/** The problems of a draft; `sources` the project's records where the run is in a project other than Interloq. */
export const draftProblems = (draft: S.AmendmentDraft, quotes: Quoter | null): readonly RuleDraftProblem[] => {
  const fields = draftFields(draft);
  const unknown: readonly RuleDraftProblem[] = draft.rule.kind === "existing" && draft.rule.name.trim() !== "" && !RULE_NAMES.has(draft.rule.name) ? [{ kind: "unknownRule", name: draft.rule.name }] : [];
  const blank: readonly RuleDraftProblem[] = [...new Set(fields.filter(([, text]) => text.trim() === "").map(([field]) => field))].map((field) => ({ kind: "blank", field }));
  const length = renderedDraft(draft).length;
  const tooLong: readonly RuleDraftProblem[] = length > DRAFT_CHARACTER_LIMIT ? [{ kind: "tooLong", length }] : [];
  const quoting: readonly RuleDraftProblem[] = quotes === null ? [] : [...new Set(fields.filter(([, text]) => quotes(text)).map(([field]) => field))].map((field) => ({ kind: "quotesProject", field }));
  return [...unknown, ...blank, ...tooLong, ...quoting];
};

/**
 * Code review 6 (W6-R1-7-1): the validation of a reply carrying a draft over a quoter already built, null for a run of
 * Interloq's own repository; it returns the reply unchanged, and its repair prompt states the quotation rule only where
 * it checks quotation.
 */
export const amendmentValidationWith =
  <T extends Readonly<{ draft: S.AmendmentDraft }>>(quotes: Quoter | null): Validation<T> =>
  (output) => {
    const problems = draftProblems(output.draft, quotes);
    return problems.length === 0 ? Result.succeed({ value: output, notes: [] }) : Result.fail({ error: new AmendmentInvalid({ problems }), repair: amendmentRepairPrompt(problems, quotes !== null), budget: "shared" });
  };

/** The validation of a reply carrying a draft, beyond its schema, over the sources given (null in Interloq's own). */
export const amendmentValidation = <T extends Readonly<{ draft: S.AmendmentDraft }>>(sources: readonly string[] | null): Validation<T> =>
  amendmentValidationWith<T>(sources === null ? null : quoterOf(sources));

/** An objection of the reviewer still standing when the review ended, with both positions and any answer. */
export type StandingObjection = Readonly<{ id: string; concern: string; remedy: string; plannerConcern: string; plannerRemedy: string; answer: string | null }>;

/** The key of the issue's marker: the run's records directory's name. */
export const amendmentKeyOf = (root: RunRoot): CommentKey => runCommentKey(root);
const MARKER = /^<!-- interloq:rule-amendment key=(\S+) -->$/u;
export const amendmentMarkerLine = (key: CommentKey): string => `<!-- interloq:rule-amendment key=${key} -->`;
/** The key of an issue's body, read from its last non-blank line, or null for a body that is not an amendment's. */
export const amendmentKeyIn = (body: string): CommentKey | null => {
  const last = body.split(/\r?\n/u).filter((line) => line.trim() !== "").at(-1);
  const match = last === undefined ? null : MARKER.exec(last.trim());
  return match === null ? null : (match[1] as CommentKey);
};

export type AmendmentIssue = Readonly<{ title: string; body: string; key: CommentKey }>;
export type AmendmentIssueInput = Readonly<{
  root: RunRoot;
  draft: S.AmendmentDraft;
  recurring: RecurringCorrections;
  /** Whether the run is in Interloq's own repository, whose records may be quoted. */
  own: boolean;
  sources: readonly string[];
  agreed: boolean;
  standing: readonly StandingObjection[];
}>;

const cut = (text: string, limit: number): string => (text.length > limit ? `${text.slice(0, limit - 1)}…` : text);
const sumLines = (lines: readonly string[]): number => lines.reduce((n, l) => n + l.length + 1, 0);
/** The longest prefix of lines whose total fits the budget. */
const prefixWithin = (lines: readonly string[], budget: number): number => {
  const fit = lines.reduce<Readonly<{ n: number; used: number; done: boolean }>>((acc, line) => (acc.done || acc.used + line.length + 1 > budget ? { ...acc, done: true } : { n: acc.n + 1, used: acc.used + line.length + 1, done: false }), { n: 0, used: 0, done: false });
  return fit.n;
};

/**
 * The lines whole where they fit the budget; otherwise the longest prefix that fits beside the line naming the rest,
 * the reserve the omission line's longest form, for all of them.
 */
const withinOrOmitted = (lines: readonly string[], budget: number, omitted: (n: number) => string): readonly string[] => {
  if (sumLines(lines) <= budget) return lines;
  const shown = prefixWithin(lines, budget - (omitted(lines.length).length + 1));
  return [...lines.slice(0, shown), omitted(lines.length - shown)];
};

/**
 * Code review 4 (W4-R1-1-1): an id as the issue shows it: cut and in backticks, or withheld where the whole id, before
 * it is cut, quotes the project's records.
 */
const shownId = (id: string, kind: "correction" | "objection", position: number, quotes: Quoter): string => (quotes(id) ? amendmentIdWithheld(kind, position) : `\`${cut(id, ID_CHARACTER_LIMIT)}\``);

const objectionLine = (o: StandingObjection, position: number, quotes: Quoter): string => {
  const id = shownId(o.id, "objection", position, quotes);
  const positions = [o.concern, o.remedy, o.plannerConcern, o.plannerRemedy].some(quotes)
    ? `- ${id}: ${amendmentPositionWithheld}`
    : `- ${id}: the reviewer's concern: ${cut(o.concern, POSITION_CHARACTER_LIMIT)}; its remedy: ${cut(o.remedy, POSITION_CHARACTER_LIMIT)}. The implementer's concern: ${cut(o.plannerConcern, POSITION_CHARACTER_LIMIT)}; its remedy: ${cut(o.plannerRemedy, POSITION_CHARACTER_LIMIT)}.`;
  const answer = o.answer === null ? "" : quotes(o.answer) ? ` ${amendmentAnswerWithheld}` : ` The developer's answer: ${cut(o.answer, POSITION_CHARACTER_LIMIT)}`;
  return `${positions}${answer}`.replace(/\r?\n/gu, " ");
};

/** The issue Interloq files: its records directory and rule from the same root as its marker, within GitHub's limit. */
export const amendmentIssueOf = (input: AmendmentIssueInput): AmendmentIssue => {
  const key = amendmentKeyOf(input.root);
  const quoter = quoterOf(input.sources);
  const quotes: Quoter = (t) => !input.own && quoter(t);
  const ruleName = input.draft.rule.kind === "existing" ? input.draft.rule.name : AMENDMENT_NO_RULE;
  const head = [amendmentRecordsLine(`${RECORDS_DIR}/${input.root}`), "", renderedDraft(input.draft), "", AMENDMENT_HEADINGS.corrections, ""];
  const identities = input.recurring.corrections.map((c, i) => correctionIdentityShown(shownId(c.id, "correction", i + 1, quotes), c).replace(/\r?\n/gu, " "));
  const idLines = withinOrOmitted(identities, IDENTITIES_CHARACTER_LIMIT, amendmentMoreCorrections);
  const marker = ["", amendmentMarkerLine(key)];
  const objections = input.agreed ? [] : input.standing.map((o, i) => objectionLine(o, i + 1, quotes));
  const unagreedHead = input.agreed ? [] : ["", AMENDMENT_HEADINGS.unagreed, "", AMENDMENT_UNAGREED];
  const quoted = input.own ? input.recurring.corrections.map((c) => `- \`${cut(c.id, ID_CHARACTER_LIMIT)}\`: ${c.problem}\n  Accepted: ${c.rationale}`) : [];
  const quotedHead = quoted.length === 0 ? [] : ["", AMENDMENT_HEADINGS.quoted, ""];
  const fixed = sumLines([...head, ...idLines, ...unagreedHead, ...marker]);
  const objectionLines = withinOrOmitted(objections, BODY_CHARACTER_LIMIT - fixed, amendmentMoreObjections);
  const afterObjections = fixed + sumLines(objectionLines) + sumLines(quotedHead);
  const shownQuoted = prefixWithin(quoted, BODY_CHARACTER_LIMIT - afterObjections);
  const quotedLines = shownQuoted === 0 ? [] : [...quotedHead, ...quoted.slice(0, shownQuoted)];
  const body = [...head, ...idLines, ...quotedLines, ...unagreedHead, ...objectionLines, ...marker].join("\n");
  return { title: amendmentIssueTitle(ruleName), body, key };
};
