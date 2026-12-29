// Markdown rendering of the records (pure): the round in conversation.md, the decision lines, the question lists,
// and the headings of the subjects (finding 27: the Store writes; it does not compose text).

import { ROLE_DISPLAY } from "./agents.ts";
import type { SubjectId } from "./artifacts.ts";
import { figureFileOf } from "./figure.ts";
import { attachedHeading, CONTEXT_BY_PROGRAM, decisionAbandonedLine, originLine, QUESTION_HISTORY_HEADING, questionTitle, TERMS_HEADING } from "./prompts.ts";
import { type Block, blocksMarkdown, type ShownBlock, type Piece, type PieceOption, LINE_BREAK, piecesMarkdown, piecesText, plainMarkdown } from "./pieces.ts";
import { type Attached, numberedSenses, type PauseFacts, pauseOriginOf, type PresentedOption, taskDisputeOf, type PresentedQuestion, type QuestionOrigin, type ShownEntry, type ShownExplanation, shownExplanations } from "./question.ts";
import { Result } from "effect";
import type { QuestionInvalid } from "./errors.ts";
import * as words from "./prompts.ts";
import type { Disposition, FigureReply, Issue, Position, Resolution, TermsEntry } from "./schema.ts";
import { type PlannerResponse, type Review, WORK_EFFECT_FIELD } from "./schema.ts";
import { isEffectDisposition, isEffectIssue } from "./workEffect.ts";
import type { DecisionEvent } from "./reviewState.ts";
import type { TurnText } from "./schemaNormalize.ts";
import type { ClarificationStage } from "./uiEvents.ts";

/** A question list as the agents exchange it or as the program records it (a recorded default may be null). */
export type RenderableQuestions = Readonly<{
  questions: readonly Readonly<{ id: string; question: readonly Piece[]; history: readonly Block[]; reason: readonly Block[]; proposed_answers: readonly PieceOption[]; default_answer: string | null; skip_if: Readonly<{ question: string; answer: string }> | null }>[];
}>;

/** "Question review", "Requirements review", "Planning phase k": the heading of a subject's rounds. */
export const subjectHeading = (subject: SubjectId): string =>
  subject === "update"
    ? "Bring Up to Date"
    : subject === "amendment"
    ? "Amendment of a rule"
    : subject === "questions"
    ? "Question review"
    : subject === "questionReading"
    ? "Question reading"
    : subject === "terms"
      ? "Terms review"
      : subject === "requirements"
      ? "Requirements review"
      : "plan" in subject
        ? `Planning phase ${subject.plan}`
        : "work" in subject
          ? `Work review ${subject.work}`
          : "verdict" in subject
            ? `Verdict ${subject.verdict}`
            : `Decision ${subject.decision}`;

export function renderRound(heading: string, round: number, review: Review, response: PlannerResponse): string {
  return `## ${heading}, round ${round}\n\n${renderReview(review)}${renderResponse(response)}`;
}

/** The lines of one decision: for user-decisions.md and for conversation.md. */
export const renderDecision = (event: DecisionEvent): Readonly<{ record: string; conversation: string }> => ({
  record: `Subject: ${event.subject}\nDecision: ${event.decision}\n\n`,
  conversation: `**User decision** on ${event.subject}: ${event.decision}\n\n`,
});

export const renderFeedback = (heading: string, round: number, text: string): string => `## ${heading}, round ${round}\n${text}\n\n`;

/**
 * A question's history under its heading as a block quote, each line indented by `indent` (issue #133); null when the
 * history is empty. The one rendering of the history, shared by the question record, the question list and the terms.
 */
const historyLines = (history: readonly ShownBlock[], indent: string): string | null => {
  const text = blocksMarkdown(history);
  return text.trim() === "" ? null : [`**${QUESTION_HISTORY_HEADING}**`, "", ...text.split("\n").map((l) => `> ${l}`)].map((l) => `${indent}${l}`).join("\n");
};
/**
 * The history inside an item of a list, as a block of its own; nothing when it is empty. Two empty lines bound it:
 * one before the heading, since a heading line right after the question's line or a nested term item would continue
 * that paragraph, so the heading would join the question or the last term (W3-R1-1); and, where more of the item
 * follows (`"continues"`), one after the quote, since a line right after it would continue the quoted paragraph
 * (W2-R1-2). Where the item ends there (`"ends"`), the next item's list marker ends the quote.
 */
const historyInItem = (history: readonly ShownBlock[], item: "continues" | "ends"): string => {
  const lines = historyLines(history, "  ");
  return lines === null ? "" : `\n\n${lines}${item === "continues" ? "\n" : ""}`;
};

/**
 * Issue #98: how a surface shows an option's picture. conversation.md links the picture's file in the run's records
 * directory (decision Q2), which a Markdown viewer draws as an image that runs no script; the dashboard's document and a
 * tracker comment show its alt text, since neither can reach the run's files.
 */
export type FigureRendering = "link" | "alt";
/** An alt text on one line: every line break of it a space. */
const oneLineAlt = (alt: string): string => alt.replace(/\r\n|\r|\n/gu, " ");
/** An alt text on one line, with nothing that closes or escapes the image link's brackets. */
const linkAlt = (alt: string): string => oneLineAlt(alt.replace(/[\\[\]]/gu, (c) => `\\${c}`));
/** The picture as a Markdown image link to its file, figures/<sha256 of its markup>.svg (decision G-R1-1). */
export const figureMarkdown = (figure: FigureReply): string => `![${linkAlt(figure.alt)}](${figureFileOf(figure)})`;
/** The picture as the surface shows it: its link, or "Picture: <alt>" as plain text. */
export const figureLine = (figure: FigureReply, rendering: FigureRendering): string =>
  rendering === "link" ? figureMarkdown(figure) : plainMarkdown([words.pictureText(oneLineAlt(figure.alt))], { lineStart: false, lineEnd: true, after: "" });
export function renderQuestions(list: RenderableQuestions, figures: FigureRendering): string {
  if (list.questions.length === 0) return "The list is empty.\n";
  return (
    list.questions
      .map((q) => {
        const answers = q.proposed_answers.map((a) => `  - ${piecesMarkdown(a.label)}: ${piecesMarkdown(a.description)}${piecesText(a.label) === q.default_answer ? " (default)" : ""}${a.figure === null ? "" : `\n    ${figureLine(a.figure, figures)}`}`).join("\n");
        const condition = q.skip_if === null ? "" : `\n  ${words.skipIfLine(q.skip_if)}`;
        return `- **[${q.id}]** ${piecesMarkdown(q.question)}${historyInItem(q.history, "continues")}\n  Reason: ${blocksMarkdown(q.reason).replace(/\n/g, "\n  ")}\n${answers}${condition}`;
      })
      .join("\n") + "\n"
  );
}

/**
 * The explanations of the agreed questions' terms in conversation.md (S17): each entry's id, then its terms as items
 * nested under it (termItem; issue #112, W1-R1-2 of work review 1). It is written after termsValidation has passed, so a
 * failure of the senses is the program's own error, typed.
 */
export const renderTerms = (entries: readonly TermsEntry[], figures: FigureRendering): Result.Result<string, QuestionInvalid> =>
  Result.map(
    Result.all(entries.map((e) => shownExplanations(e.explanations, e.id))),
    (shown) =>
      shown
        .map((terms, i) => `${terms.length === 0 ? `- **[${entries[i].id}]** no term` : [`- **[${entries[i].id}]**`, ...terms.map((t) => termItem(t, "  "))].join("\n")}${answerFigures(entries[i], figures)}${historyInItem(entries[i].history, "ends")}`)
        .join("\n") + "\n",
  );

/** Issue #98: one item under a terms entry per proposed answer with a picture, after its terms; nothing where none has one. */
const answerFigures = (entry: TermsEntry, figures: FigureRendering): string =>
  entry.proposed_answers.flatMap((a) => (a.figure === null ? [] : [`\n  - ${piecesMarkdown(a.label)}: ${figureLine(a.figure, figures)}`])).join("");

/** The lines said for a clarification turn, in order; the page shows the turn once and absorbs these lines (plan 4.2). */
export const clarificationSays = (turn: TurnText): readonly string[] =>
  turn.kind === "summary_proposed" ? [`\n${turn.message}\n`, `${words.SUMMARY_PROPOSED_HEADING}\n\n${turn.summary}\n`] : [`\n${turn.message}\n`];


/** The reviewer's half of a round (the page shows it as the reviewer's message). */
export const renderReview = (review: Review): string =>
  `### ${words.REVIEWER_NAME}\n\n${review.issues.map((i) => `- **[${i.id}]** (${i.severity}, ${i.location}) ${i.problem}\n  Evidence: ${i.evidence}${positionText(i)}${isEffectIssue(i) ? `\n  ${words.reviewerEffectLine(i[WORK_EFFECT_FIELD])}` : ""}`).join("\n")}\n\n`;
/** Issue #38: a position and a resolution in conversation.md, where the reply gives them. */
const positionText = (p: Readonly<{ concern: string; remedy: string }>): string => (p.concern.trim() === "" && p.remedy.trim() === "" ? "" : `\n  ${words.positionLine(p.concern, p.remedy)}`);
const resolutionText = (r: Readonly<{ text: string; changes: readonly string[] }> | null): string =>
  r === null ? "" : `\n  ${words.RESOLUTION_PROPOSED} ${r.text}${r.changes.length === 0 ? "" : ` It would change: ${r.changes.join("; ")}.`}`;
/** The implementer's half of a round. */
export const renderResponse = (response: PlannerResponse): string => {
  const answers = response.dispositions.map((d) => {
    const dup = d.duplicate_of !== "" ? ` (duplicate of ${d.duplicate_of})` : "";
    const rev = d.reverses !== "" ? ` (reverses ${d.reverses})` : "";
    // Issue #183: Claude Code's statement of the effect on the work, on a disposition not accepted in full.
    const effect = isEffectDisposition(d) && d.action !== "accepted" ? `\n  ${words.plannerEffectLine(d[WORK_EFFECT_FIELD])}` : "";
    return `- **[${d.id}]** ${d.action}${dup}${rev}: ${d.rationale}${positionText(d)}${resolutionText(d.resolution)}${effect}`;
  });
  const self = response.self_corrections.map((s) => `- **Self-correction** (${s.new_action}, issue "${s.id}"): ${s.explanation}${positionText(s)}${resolutionText(s.resolution)}`);
  const feedback = response.reviewer_feedback !== "" ? [`- **Feedback to ${ROLE_DISPLAY.reviewer.phrase}:** ${response.reviewer_feedback}`] : [];
  return `### ${words.IMPLEMENTER_NAME}\n\n${[...answers, ...self, ...feedback].join("\n")}\n\n`;
};

/** The heading of a round of clarification in conversation.md, a record, apart from the user-facing names (issues #21 and #24). */
export const recordHeading = (stage: ClarificationStage): string => {
  switch (stage) {
    case "first":
      return "First clarification";
    case "followUp":
      return "Follow-up clarification";
  }
};

/** A decision's opening in conversation.md: its heading, the question and the options (decision support). */
export const renderDecisionOpened = (k: number, question: string, options: readonly Readonly<{ label: string; description: string }>[]): string =>
  `## Decision ${k}\n\n${question}\n\n${options.map((o, i) => `${i + 1}. ${o.label}${o.description === "" ? "" : ` — ${o.description}`}`).join("\n")}\n\n`;
/** A reference of a decision analysis that named no entry and was dropped (D9). */
export const renderReferenceDropped = (argument: string, named: string): string =>
  `**Reference dropped:** argument ${argument} names ${named}, which is no entry of the analysis; treated as no reference.\n\n`;
/** An option label of an analysis that matched only after normalization, rewritten to the exact label (issue #37, decision Q4). */
export const renderLabelCorrected = (given: string, exact: string): string =>
  `**Option label corrected:** the analysis named ${JSON.stringify(given)}, which the program read as the option ${JSON.stringify(exact)}.\n\n`;
/** A plan whose stage or step numbers were not 1…n in order, renumbered by position (issue #6: the numbers are display only). */
export const renderPlanRenumbered = (): string => "**Plan renumbered:** the stage or step numbers of the plan were not 1, 2, 3 … in order; the program numbered them by position.\n\n";
/** Issue #153: decision k abandoned by an answer given while its analysis was prepared, in conversation.md. */
export const renderDecisionAbandoned = (k: number): string => `**${decisionAbandonedLine(k)}**\n\n`;
/** The user's answer after decision k (decision Q4), in conversation.md. */
export const renderChoice = (k: number, answer: string, option: string | null): string =>
  `**User choice** after decision ${k}: ${answer === "" ? "(none)" : answer}${option === null ? "" : ` (${option})`}\n\n`;
// ---- a question in conversation.md (S6, S8) --------------------------------------------------------------------------

/**
 * A sense as Markdown after a list marker whose content starts `column` spaces past the item's indent: the whole sense
 * escaped by plainMarkdown at once, so that its lookahead across lines decides a link label that spans two (P2-R1-1),
 * then every line after the first indented to that column, so that the sense stays inside its item (W1-R1-1). A blank
 * line stays empty and is a paragraph break within the item.
 */
const senseMarkdown = (text: string, indent: string, column: number): string =>
  plainMarkdown([text], { lineStart: true, lineEnd: true, after: "" })
    .split(LINE_BREAK)
    // The lines are at even indices, the line endings at odd ones (W1-R1-1 of work review 2): every ending becomes "\n".
    .filter((_, i) => i % 2 === 0)
    .map((line, i) => (i === 0 || line === "" ? line : `${indent}${" ".repeat(column)}${line}`))
    .join("\n");
/**
 * A term and its senses as one Markdown list item at `indent` (issue #112; W1-R1-1 and W1-R1-2 of work review 1), the one
 * rendering of a term in conversation.md and in the decision analysis's prompt: its label once, one sense on the label's
 * line, several numbered under it in the order given, as a dictionary gives them (numberedSenses).
 */
export const termItem = (explanation: ShownExplanation, indent: string): string => {
  const [first, ...rest] = numberedSenses(explanation.senses);
  if (rest.length === 0) return `${indent}- ${explanation.term}: ${senseMarkdown(first.text, indent, 2)}`;
  return [
    `${indent}- ${explanation.term}:`,
    ...[first, ...rest].map((s) => {
      const marker = `${s.number}. `;
      return `${indent}  ${marker}${senseMarkdown(s.text, indent, 2 + marker.length)}`;
    }),
  ].join("\n");
};
/** The id by which a record names the question (S6): an agreed question's, a follow-up's, an issue's; null for the others. */
export const recordIdOf = (origin: QuestionOrigin): string | null =>
  origin.kind === "clarification" || origin.kind === "followUp" ? origin.id : origin.kind === "pause" && "id" in origin ? origin.id : null;
/** A question's attached material in conversation.md (issue #137): its heading in bold, then its blocks; "" where it has none. */
export const attachedMarkdown = (attached: Attached | null): string => (attached === null ? "" : `**${attachedHeading(attached.kind)}**\n\n${blocksMarkdown(attached.blocks)}`);
/** A question in conversation.md (S6): under its displayed number, with the record's id beside it, so that the two can be matched. */
export const renderQuestionRecord = (q: PresentedQuestion): string => {
  const id = recordIdOf(q.origin);
  const terms = q.explanations.length === 0 ? "" : `**${TERMS_HEADING}**\n\n${q.explanations.map((e) => termItem(e, "")).join("\n")}\n\n`;
  // S11 (issue #59): each option's label in bold on its own line, its description below it.
  const option = (o: PresentedOption): string => {
    const description = piecesMarkdown(o.description);
    // Issue #98: its picture linked under it; the record is written only to conversation.md.
    const figure = o.figure === null ? "" : `  \n  ${figureMarkdown(o.figure)}`;
    return `- ${"token" in o.answer ? `${o.answer.token}. ` : ""}**${piecesMarkdown(o.label)}**${description.trim() === "" ? "" : `  \n  ${description.replace(/\n/g, "\n  ")}`}${figure}`;
  };
  const options = q.options.length === 0 ? "" : `${q.options.map(option).join("\n")}\n\n`;
  const contextText = blocksMarkdown(q.context.blocks);
  const context = contextText.trim() === "" ? "" : `${contextText.split("\n").map((l) => `> ${l}`).join("\n")}${q.context.by === "program" ? ` (${CONTEXT_BY_PROGRAM})` : ""}\n\n`;
  // Issue #133: the history, apart from the context, under a heading of its own; nothing when it is empty.
  const historyBlock = historyLines(q.history, "");
  const history = historyBlock === null ? "" : `${historyBlock}\n\n`;
  const attachedText = attachedMarkdown(q.attached);
  const attached = attachedText === "" ? "" : `${attachedText}\n\n`;
  return `### ${questionTitle(q.number)}${id === null ? "" : ` (${id})`}\n\n_${originLine(q.origin, q.decision)}_\n\n${context}${history}${attached}${terms}**${piecesMarkdown(q.question)}**\n\n${options}`;
};
// ---- a pause's facts as prose (S11, issue #19) -------------------------------------------------------------------------

/** One entry of an issue's history in words, without the record's field names or its empty fields. */
const entryProse = (e: ShownEntry): string => {
  switch (e.source) {
    case "review": {
      const line = [words.reviewEntryLine(e.round, e.problem, words.dispositionWords(e.action), e.rationale), ...positionLines(e.reviewer_position, e.planner_position)].join(" ");
      return e.task_dispute ? `${line} ${words.TASK_DISPUTE_ENTRY_MARK}` : line;
    }
    case "self_correction":
      return [words.selfCorrectionLine(e.round, words.selfCorrectionWords(e.action), e.rationale), ...positionLines(null, e.planner_position)].join(" ");
    case "user":
      return words.userDecisionLine(e.round, e.rationale);
  }
};
/** W1-R1-3 of issue #38: Codex's and Claude Code's positions, each named as its agent's, where given. */
const positionLines = (reviewer: Position | null, planner: Position | null): readonly string[] => [
  ...(reviewer === null ? [] : [words.reviewerPositionLine(reviewer.concern, reviewer.remedy)]),
  ...(planner === null ? [] : [words.plannerPositionLine(planner.concern, planner.remedy)]),
];
const positionsProse = (reviewer: Position | null, planner: Position | null): readonly Block[] => positionLines(reviewer, planner).map(paragraph);
const paragraph = (text: string): Block => ({ kind: "paragraph", pieces: [{ text, ref: "", code: false }] });
const list = (lines: readonly string[]): Block => ({ kind: "list", items: lines.map((text) => ({ level: 0, pieces: [{ text, ref: "", code: false }] })) });
const historyProse = (history: readonly ShownEntry[]): readonly Block[] => (history.length === 0 ? [] : [paragraph(words.HISTORY_HEADING), list(history.map(entryProse))]);
/** Issue #38: an agent's concern apart from its remedy, where it gave one. */
const positionProse = (p: Readonly<{ concern: string; remedy: string }>): readonly Block[] => (p.concern.trim() === "" && p.remedy.trim() === "" ? [] : [paragraph(words.positionLine(p.concern, p.remedy))]);
const issueProse = (issue: Issue | null): readonly Block[] =>
  issue === null ? [] : [paragraph(`${words.CODEX_SAYS} ${issue.problem.trim()}`), ...(issue.evidence.trim() === "" ? [] : [paragraph(issue.evidence.trim())]), ...positionProse(issue)];
const answerProse = (d: Disposition | null): readonly Block[] =>
  d === null ? [] : [paragraph(words.claudeAnswers(words.dispositionWords(d.action), d.rationale)), ...positionProse(d), ...(d.resolution === null ? [] : [paragraph(`${words.RESOLUTION_PROPOSED} ${d.resolution.changes.length === 0 ? d.resolution.text : `${d.resolution.text} It would change: ${d.resolution.changes.join("; ")}.`}`)])];
/** Issue #38: a resolution of both concerns, its text and what it would change. */
const resolutionProse = (r: Resolution | null): readonly Block[] => (r === null ? [] : [paragraph(`${words.RESOLUTION_PROPOSED} ${words.resolutionDescription(r)}`)]);
/**
 * A pause of behaviour 7 as the user reads it (S11, issue #19): what happened, what Codex says and what Claude Code
 * answers, and the point's history, as blocks of the details (S9 of the task of issue #36); the null and empty fields of
 * the records are left out.
 */
export const pauseProse = (facts: PauseFacts): readonly Block[] => {
  const lead = words.pauseLead(pauseOriginOf(facts));
  const parts = ((): readonly Block[] => {
    switch (facts.pause) {
      case "reraised":
        return [...issueProse(facts.issue), ...positionsProse(null, facts.planner), ...historyProse(facts.history)];
      case "secondClarification":
        return [...answerProse(facts.disposition), ...historyProse(facts.history)];
      case "disputedSelfCorrection":
        return [paragraph(facts.explanation.trim()), ...positionsProse(facts.reviewer, facts.planner), ...resolutionProse(facts.resolution), ...historyProse(facts.history)];
      case "reversal":
        return [...issueProse(facts.issue), ...answerProse(facts.disposition), ...historyProse(facts.history)];
      case "repeatedUnderNewId":
        return [...issueProse(facts.issue), ...answerProse(facts.disposition), ...historyProse(facts.history)];
      case "authorityResolution":
        return [...resolutionProse(facts.resolution), ...historyProse(facts.history)];
      case "idle":
        return facts.issues.length === 0 ? [] : [paragraph(words.IDLE_ISSUES_HEADING), list(facts.issues.map(entryProse))];
    }
  })();
  const marked = taskDisputeOf(facts) ? [paragraph(words.TASK_DISPUTE_FACT)] : [];
  // Issue #183: what each agent states would differ in the work, where the facts carry it.
  const effects = "effects" in facts && facts.effects !== null ? [paragraph(words.workEffectsFact(facts.effects))] : [];
  return [paragraph(lead), ...marked, ...effects, ...parts.filter((p) => p.kind !== "paragraph" || piecesText(p.pieces).trim() !== "")];
};
