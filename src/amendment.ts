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
  correctionIdentityLine,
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
const runsOf = (ws: readonly string[]): readonly string[] => Array.from({ length: Math.max(0, ws.length - QUOTE_WORDS + 1) }, (_, i) => ws.slice(i, i + QUOTE_WORDS).join(" "));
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

/**
 * Code review 3 (W3-R3-1): every string value of a JSON text, in document order, object keys excluded since they are
 * Interloq's field names; a text that does not parse is itself the one source. A loop over a work list, never plain
 * recursion, since the nesting depth is unbounded input.
 */
export const jsonStrings = (text: string): readonly string[] => {
  const parsed = parseJson("", text);
  if (Result.isFailure(parsed)) return [text];
  const strings: string[] = [];
  // The values still to visit, the next one last, so the document's order is kept.
  const pending: unknown[] = [parsed.success];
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

/** Code review 3 (W3-R3-1): the texts of the records a quotation check reads, a record whose read failed giving none. */
export const recordSourceTexts = (records: readonly RecordSource[]): readonly string[] =>
  records.flatMap((r) => (r.text === null ? [] : r.format === "diff" ? [r.text, ...diffCodeTexts(r.text)] : r.format === "json" ? jsonStrings(r.text) : [r.text]));

/** Whether a text quotes the sources, its run set built once for every text it is asked about (code review 2, W2-R3-1-2). */
export type Quoter = (text: string) => boolean;
export const quoterOf = (sources: readonly string[]): Quoter => {
  // Each source's runs added in turn, never all of them through one array (code review 3, W3-R1-1).
  const runs = new Set<string>();
  for (const source of sources) for (const run of runsOf(words(source))) runs.add(run);
  return (text) => runs.size > 0 && runsOf(words(text)).some((run) => runs.has(run));
};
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

/** The validation of a reply carrying a draft, beyond its schema; it returns the reply unchanged. */
export const amendmentValidation =
  <T extends Readonly<{ draft: S.AmendmentDraft }>>(sources: readonly string[] | null): Validation<T> => {
    const quotes = sources === null ? null : quoterOf(sources);
    return (output) => {
      const problems = draftProblems(output.draft, quotes);
      return problems.length === 0 ? Result.succeed({ value: output, notes: [] }) : Result.fail({ error: new AmendmentInvalid({ problems }), repair: amendmentRepairPrompt(problems, quotes !== null), budget: "shared" });
    };
  };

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

const objectionLine = (o: StandingObjection, quotes: Quoter): string => {
  const id = `\`${cut(o.id, ID_CHARACTER_LIMIT)}\``;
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
  const identities = input.recurring.corrections.map((c) => correctionIdentityLine({ ...c, id: cut(c.id, ID_CHARACTER_LIMIT) }).replace(/\r?\n/gu, " "));
  const idLines = withinOrOmitted(identities, IDENTITIES_CHARACTER_LIMIT, amendmentMoreCorrections);
  const marker = ["", amendmentMarkerLine(key)];
  const objections = input.agreed ? [] : input.standing.map((o) => objectionLine(o, quotes));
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
