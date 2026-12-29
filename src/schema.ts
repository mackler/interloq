// One definition per kind of data exchanged with the agents or kept on disk: it gives the type
// (`typeof X.Type`), the JSON Schema for the agents (src/jsonSchema.ts) and runtime validation.
// Replaces src/types.ts and src/schemas.ts. API names: docs/effect-v4-api.md.

import { AGENTS, CLAUDE_AGENTS } from "./agents.ts";
import { type Brand, Effect, Result, Schema, SchemaIssue, Struct } from "effect";
import { type ItemState, type StageLabels } from "./tracker.ts";
import type { ProcessEnd } from "./transport.ts";

export const Severity = Schema.Literals(["blocking", "major", "minor"]);

/**
 * The names of each agent's position, its concern apart from its remedy, and of Claude Code's resolution of both concerns
 * (issue #38), the one source of them for the schemas, the prompts and the tests.
 */
export const CONCERN_FIELD = "concern";
export const REMEDY_FIELD = "remedy";
export const RESOLUTION_FIELD = "resolution";

/**
 * Codex's issue. `concern` is what is at stake, apart from `remedy`, the change it proposes (issue #38): plain strings, as
 * Codex's strict mode wants; validateReview of src/round.ts refuses a blank one.
 */
export const Issue = Schema.Struct({
  id: Schema.String,
  severity: Severity,
  location: Schema.String,
  problem: Schema.String,
  evidence: Schema.String,
  [CONCERN_FIELD]: Schema.String,
  [REMEDY_FIELD]: Schema.String,
});

export const Review = Schema.Struct({ issues: Schema.Array(Issue) });

export const Action = Schema.Literals([
  "accepted",
  "partially_accepted",
  "rejected",
  "no_change_needed",
  "clarification_requested",
]);

/**
 * A resolution of both agents' concerns as Claude Code writes it (issue #38): its text, and each requirement, decision of
 * the developer or decided behavior it would change, empty where it changes none. Plain strings, as Codex's strict mode
 * wants; resolutionOf of src/resolution.ts refuses a blank text or change.
 */
export const ResolutionReply = Schema.Struct({ text: Schema.String, changes: Schema.Array(Schema.String) });
export type ResolutionReply = typeof ResolutionReply.Type;

/**
 * Claude Code's disposition of an issue. Beside it (never as a sixth action, issue #38) its position, `concern` and
 * `remedy`, and a `resolution` of both concerns or null; carriesPosition of src/round.ts says where a position is required.
 */
export const Disposition = Schema.Struct({
  id: Schema.String,
  action: Action,
  rationale: Schema.String,
  duplicate_of: Schema.String,
  reverses: Schema.String,
  [CONCERN_FIELD]: Schema.String,
  [REMEDY_FIELD]: Schema.String,
  [RESOLUTION_FIELD]: Schema.NullOr(ResolutionReply),
});

/**
 * The name of Claude Code's mark on a disposition (issue #156), the one source of it for the schema, the log entries,
 * the prompts and the tests.
 */
export const TASK_DISPUTE_FIELD = "task_dispute";
/**
 * A disposition with Claude Code's mark (issue #156): true where its disagreement with the issue is about what the task
 * requires, not about how a question to the user is worded. Only the responses of the subjects whose disputes the agents
 * settle (the question list and the terms) carry it; it is ignored on `accepted`, which is no disagreement.
 */
export const MarkedDisposition = Schema.Struct({ ...Disposition.fields, [TASK_DISPUTE_FIELD]: Schema.Boolean });

/**
 * The name of each agent's statement of a disputed point's effect on the work (issue #183), the one source of it for the
 * schemas, the prompts and the tests.
 */
export const WORK_EFFECT_FIELD = "work_effect";
/**
 * An agent's statement, as it writes it, of what would differ in the work if Codex's position were adopted (issue #183):
 * `none`, or `differs` with the difference. A union rather than an empty string, so that an agent states "none"
 * explicitly. `difference` is a plain string, as Codex's strict mode wants; workEffectOf of src/workEffect.ts refuses a
 * blank one, with the round's validation repair turn.
 */
export const WorkEffectReply = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("none") }),
  Schema.Struct({ kind: Schema.Literal("differs"), difference: Schema.String }),
]);
export type WorkEffectReply = typeof WorkEffectReply.Type;
/** An issue of the plan's or the work's review, with Codex's statement of its effect on the work (issue #183). */
export const EffectIssue = Schema.Struct({ ...Issue.fields, [WORK_EFFECT_FIELD]: WorkEffectReply });
/** The review of the plan and of the work (issue #183): every issue states its effect on the work. */
export const EffectReview = Schema.Struct({ issues: Schema.Array(EffectIssue) });
/** A disposition of the plan's or the work's response, with Claude Code's statement of the effect (issue #183); ignored on `accepted`. */
export const EffectDisposition = Schema.Struct({ ...Disposition.fields, [WORK_EFFECT_FIELD]: WorkEffectReply });
/**
 * The name of each agent's statement of where an accepted correction of the code review lands (issue #267), the one
 * source of it for the schemas, the prompts and the tests.
 */
export const CORRECTION_SCOPE_FIELD = "correction_scope";
/**
 * What carrying out an accepted correction of the code review changes (issues #267 and #269): `records`, only the
 * execution's report; `trivial`, an edit in the project of a line or a few, mechanical, that needs no test written first; `work`, everything
 * else. A kind other than `work` stands only where both agents state it (agreedScope of src/correctionScope.ts). Issue
 * #293 removed `check`, a step's check not run or not reported, since the code review judges no step's checks (#281).
 */
export const CorrectionScope = Schema.Literals(["work", "records", "trivial"]);
export type CorrectionScope = typeof CorrectionScope.Type;
/** An issue of the code review (issue #267): the effect issue with Codex's statement of where its correction lands. */
export const WorkIssue = Schema.Struct({ ...EffectIssue.fields, [CORRECTION_SCOPE_FIELD]: CorrectionScope });
/** The code review (issue #267): every issue states its effect on the work and its correction's scope. */
export const WorkReview = Schema.Struct({ issues: Schema.Array(WorkIssue) });
/** A disposition of the code review's response (issue #267): the effect disposition with Claude Code's scope; ignored unless accepted. */
export const WorkDisposition = Schema.Struct({ ...EffectDisposition.fields, [CORRECTION_SCOPE_FIELD]: CorrectionScope });
/**
 * Issue #267: Claude Code's amendment of an execution's report, one entry per records-only correction the code review
 * collected, each the text to add to or correct in the report. Plain strings, as Codex's strict mode wants;
 * recordsAmendmentValidation of src/subjects.ts refuses a missing, unknown, repeated or blank amendment.
 */
export const RecordsAmendment = Schema.Struct({ amendments: Schema.Array(Schema.Struct({ id: Schema.String, text: Schema.String })) });
export type RecordsAmendment = typeof RecordsAmendment.Type;
/** Issue #267: execution-<k>/report-amendment.json, the amendment of execution k's report by code review k, each with its cycle. */
export const ReportAmendmentFile = Schema.Struct({ version: Schema.Literal(2), phase: Schema.Int, review: Schema.Int, amendments: Schema.Array(Schema.Struct({ id: Schema.String, round: Schema.Int, text: Schema.String })) });
export type ReportAmendmentFile = typeof ReportAmendmentFile.Type;
/**
 * Issue #269: what Claude Code did with one correction of a code review made in place: the report's text (`records`), a
 * trivial edit with its commit (`trivial`), or `notMade`, a correction not what its kind said or that could not be
 * carried out (issue #293 removed `check`). Plain strings and booleans, as
 * Codex's strict mode wants; inPlaceValidation of src/subjects.ts refuses a blank field.
 */
export const InPlaceOutcome = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("records"), text: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("trivial"), change: Schema.String, commit: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("notMade"), reason: Schema.String }),
]);
export type InPlaceOutcome = typeof InPlaceOutcome.Type;
/** Issue #269: the reply of the call that makes a code review's corrections in place, one outcome per correction. */
export const InPlaceCorrection = Schema.Struct({ corrections: Schema.Array(Schema.Struct({ id: Schema.String, outcome: InPlaceOutcome })) });
export type InPlaceCorrection = typeof InPlaceCorrection.Type;
/**
 * Issue #269: work-review-<k>/in-place-<n>.json, the batch of corrections code review k made in place at the end of cycle
 * n (`round`), each with the cycle of its first acceptance.
 */
export const InPlaceCorrectionFile = Schema.Struct({ version: Schema.Literal(2), phase: Schema.Int, round: Schema.Int, corrections: Schema.Array(Schema.Struct({ id: Schema.String, round: Schema.Int, outcome: InPlaceOutcome })) });
export type InPlaceCorrectionFile = typeof InPlaceCorrectionFile.Type;
/** A text with a character other than whitespace: the difference of a stated effect (issue #183). */
export const EffectText = Schema.String.check(Schema.isPattern(/\S/u)).pipe(Schema.brand("EffectText"));
export type EffectText = typeof EffectText.Type;
/** A text with a character other than whitespace: a concern, a remedy, a resolution or one of its changes (issue #38). */
export const PositionText = Schema.String.check(Schema.isPattern(/\S/u)).pipe(Schema.brand("PositionText"));
export type PositionText = typeof PositionText.Type;
/** An agent's position as the program keeps it (issue #38): its concern apart from its remedy. */
export const Position = Schema.Struct({ concern: PositionText, remedy: PositionText });
export type Position = typeof Position.Type;
/** A resolution of both concerns as the program keeps it (issue #38): its text and what it would change. */
export const Resolution = Schema.Struct({ text: PositionText, changes: Schema.Array(PositionText) });
export type Resolution = typeof Resolution.Type;
/** The program's value of a stated effect (issue #183): `none`, or `differs` with a difference that is not blank. */
export const WorkEffect = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("none") }),
  Schema.Struct({ kind: Schema.Literal("differs"), difference: EffectText }),
]);
export type WorkEffect = typeof WorkEffect.Type;
/** Codex's and Claude Code's statements on one disputed issue in one round (issue #183). */
export const WorkEffects = Schema.Struct({ reviewer: WorkEffect, planner: WorkEffect });
export type WorkEffects = typeof WorkEffects.Type;

export const SelfCorrection = Schema.Struct({
  id: Schema.String,
  new_action: Schema.Literals(["accepted", "rejected", "plan_error"]),
  explanation: Schema.String,
  [CONCERN_FIELD]: Schema.String,
  [REMEDY_FIELD]: Schema.String,
  [RESOLUTION_FIELD]: Schema.NullOr(ResolutionReply),
});

// ---- a question's text as pieces (issue #36, rewritten 30 Sep 2026) -----------------------------------------------

/**
 * A piece of a question's text: plain words (`ref` ""), or words that refer to an explanation of the question by its id
 * (`ref`), carrying the words exactly as they stand in the sentence. `code`: the piece is a literal value shown exactly,
 * as code (a tool's input value, a setting's name), never formatted. Every field is required, as Codex's strict mode wants.
 */
export const Piece = Schema.Struct({ text: Schema.String, ref: Schema.String, code: Schema.Boolean });
/**
 * An explanation of a word or phrase of a question that a reader who has never seen the codebase may not know: its id, the
 * canonical name of the term (the label of its line in the "Terms:" block of conversation.md) and its senses (issue #112):
 * one or more definitions, as a dictionary gives more than one sense of a word, in the order given. A plain array of plain
 * strings, as Codex's strict mode wants; sensesOf in src/question.ts refuses an empty list and a blank sense.
 */
export const Explanation = Schema.Struct({ id: Schema.String, term: Schema.String, senses: Schema.Array(Schema.String) });
/** An item of a bulleted list: its nesting depth (0 at the top) and its pieces. */
export const ListItem = Schema.Struct({ level: Schema.Int, pieces: Schema.Array(Piece) });
/** A paragraph of pieces. */
export const ParagraphBlock = Schema.Struct({ kind: Schema.Literal("paragraph"), pieces: Schema.Array(Piece) });
/** A bulleted list. */
export const ListBlock = Schema.Struct({ kind: Schema.Literal("list"), items: Schema.Array(ListItem) });
/** A code block: one literal text, shown exactly, which refers to no explanation. */
export const CodeBlock = Schema.Struct({ kind: Schema.Literal("code"), text: Schema.String });
/** A block of a question's context or details (decision Q2): its kind is data, so the program reads no Markdown. */
export const Block = Schema.Union([ParagraphBlock, ListBlock, CodeBlock]);
/**
 * A picture of what an option produces, as an agent writes it (issue #98): one SVG image's markup and a sentence saying
 * what it shows. Plain strings, as Codex's strict mode wants; figureOf in src/figure.ts refuses a blank alt text, markup
 * over its size limit and markup whose root is not an svg element, and the page alone sanitizes the markup.
 */
export const FigureReply = Schema.Struct({ svg: Schema.String, alt: Schema.String });
/**
 * An option of a question as an agent writes it: its short label and its description, both as pieces, and its picture
 * (issue #98): null, or a picture of what the option produces, drawn on its card. Required at the agent boundary, as
 * Codex's strict mode wants, null being the explicit "no picture".
 */
export const PieceOption = Schema.Struct({ label: Schema.Array(Piece), description: Schema.Array(Piece), figure: Schema.NullOr(FigureReply) });
/**
 * An option as Interloq reads it back from its records or the tracker (issue #98): PieceOption whose figure may be absent,
 * read as null, so a record or a prepared comment written before figures keeps its meaning. Its Type is PieceOption's.
 */
export const StoredOption = Schema.Struct({ ...PieceOption.fields, figure: Schema.NullOr(FigureReply).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))) });
/** An option of a question with plain labels: the options of the AskUserQuestion tool, and an analysis's options. */
export const QuestionOption = Schema.Struct({ label: Schema.String, description: Schema.String });
/**
 * A question for the user (decision Q1 of the decision-support task; issues #36 and #59): the context paragraph as blocks,
 * the question as pieces, the explanations its pieces refer to, and, when it is a choice, its options (two or more
 * mutually exclusive options; an empty list otherwise). A question with two or more options carries the offer of decision
 * support.
 */
export const UserQuestion = Schema.Struct({
  context: Schema.Array(Block),
  /** What happened before that led to the question (issue #133, decision Q1); empty when there is none. */
  history: Schema.Array(Block),
  question: Schema.Array(Piece),
  explanations: Schema.Array(Explanation),
  options: Schema.Array(PieceOption),
});
/** A question for the user as an earlier run's round file holds it (issue #98): its options' figures may be absent. */
export const StoredUserQuestion = Schema.Struct({ ...UserQuestion.fields, options: Schema.Array(StoredOption) });
/**
 * The reply of a context call (S9, decisions G-R1-1 and F1): the whole question the program composed, as pieces: the
 * context it writes, and the question, the options and the details it may rephrase, their literal values kept exactly.
 */
export const QuestionContext = Schema.Struct({
  context: Schema.Array(Block),
  /** The history that led to the question (issue #133, decision Q1); empty when there is none. */
  history: Schema.Array(Block),
  question: Schema.Array(Piece),
  options: Schema.Array(PieceOption),
  details: Schema.Array(Block),
  explanations: Schema.Array(Explanation),
});

/** The fields that every response to a review has. Spread into the question-list response. */
/**
 * The name of a response's field naming, per issue Claude Code accepts in full or in part, the passages of the file it
 * returns that carry the correction (issue #232), and of the log entry's field recording them. The one source of both
 * names for the schemas, the prompts, the check (src/keptCorrections.ts) and the tests.
 */
export const CORRECTION_PASSAGES_FIELD = "correction_passages";
export const KEPT_PASSAGES_FIELD = "kept_passages";
/**
 * One issue's passages: verbatim from the file returned, whitespace aside, each within one field. Plain strings with no
 * minLength or minItems, as the agents' strict mode wants; a blank passage is refused by src/keptCorrections.ts.
 */
export const CorrectionPassages = Schema.Struct({ id: Schema.String, passages: Schema.Array(Schema.String) });
export type CorrectionPassages = typeof CorrectionPassages.Type;
const correctionPassagesField = { [CORRECTION_PASSAGES_FIELD]: Schema.Array(CorrectionPassages) };

const plannerResponseFields = {
  dispositions: Schema.Array(Disposition),
  self_corrections: Schema.Array(SelfCorrection),
  reviewer_feedback: Schema.String,
  questions_for_user: Schema.Array(UserQuestion),
};

export const PlannerResponse = Schema.Struct(plannerResponseFields);

/** The fields of a response whose dispositions state their effect on the work (issue #183): the plan and the work. */
const effectResponseFields = { ...plannerResponseFields, dispositions: Schema.Array(EffectDisposition) };
/** Claude Code's response to a review of the work (issue #183), each disposition stating its correction's scope (issue #267). */
export const WorkResponse = Schema.Struct({ ...effectResponseFields, dispositions: Schema.Array(WorkDisposition) });

/** The fields of a response whose dispositions carry Claude Code's mark (issue #156): the question list and the terms. */
const markedResponseFields = { ...plannerResponseFields, dispositions: Schema.Array(MarkedDisposition) };

export const PlanWriteResult = Schema.Struct({ questions_for_user: Schema.Array(UserQuestion) });

// ---- the requirements review's accepted findings (issue #47) -----------------------------------------------------

/**
 * Claude Code's classification of one accepted or partially accepted finding of the requirements review (issue #47):
 * `answered`, the developer already answered the point (`source` names where, with his answer), written into
 * requirements.md and not asked; `corrected`, a correction of the document no answer of his is needed for (issue #220's
 * case), written in; `unresolved`, which needs his knowledge or decision and is asked in the follow-up clarification; and
 * `reopened`, an answer of his whose ground changed (`changed` states what), asked again. Plain strings, as the facts of
 * acceptance require; a blank one is refused by findingsValidation with its repair turn.
 */
export const RequirementFinding = Schema.Union([
  Schema.Struct({ id: Schema.String, kind: Schema.Literal("answered"), source: Schema.String }),
  Schema.Struct({ id: Schema.String, kind: Schema.Literal("corrected") }),
  Schema.Struct({ id: Schema.String, kind: Schema.Literal("unresolved") }),
  Schema.Struct({ id: Schema.String, kind: Schema.Literal("reopened"), changed: Schema.String }),
]);
export type RequirementFinding = typeof RequirementFinding.Type;
/**
 * Claude Code's response to a review of the requirements (issue #47): a response's fields, the classification of each
 * accepted finding, and the complete amended requirements.md, or null where no finding is answered or corrected.
 */
export const RequirementsResponse = Schema.Struct({ ...plannerResponseFields, findings: Schema.Array(RequirementFinding), requirements: Schema.NullOr(Schema.String) });
export type RequirementsResponse = typeof RequirementsResponse.Type;
/** The application of the user's decisions to the requirements: the complete amended requirements.md, or null where none requires it. */
export const RequirementsWrite = Schema.Struct({ requirements: Schema.NullOr(Schema.String) });
export type RequirementsWrite = typeof RequirementsWrite.Type;

// ---- Bring Up to Date (issue #216) ------------------------------------------------------------------

/** The developer's title and text as Claude Code returns them, its section left out; plain strings, as Codex's strict mode wants. */
export const IssueTextReply = Schema.Struct({ title: Schema.String, text: Schema.String });
/** Whether the issue still asks for work (current), or the whole of it is already built or replaced (obsolete, requirements Q1), with the reason. */
export const UpdateOutcomeReply = Schema.Union([Schema.Struct({ kind: Schema.Literal("current") }), Schema.Struct({ kind: Schema.Literal("obsolete"), reason: Schema.String })]);
export type UpdateOutcomeReply = typeof UpdateOutcomeReply.Type;
/**
 * Claude Code's response to a check of the issue: its dispositions carry the mark of issue #156 (Q4), and it returns the
 * whole title and text, the outcome, and each passage of the developer's it kept verbatim (`developer_passages`).
 */
export const UpdateResponse = Schema.Struct({ ...markedResponseFields, issue: IssueTextReply, outcome: UpdateOutcomeReply, developer_passages: Schema.Array(Schema.String) });
export type UpdateResponse = typeof UpdateResponse.Type;
/** A passage of the developer's that one of his answers in this phase changed: as it stood, and as his answer has it ("" where it removes it). */
export const DecidedChange = Schema.Struct({ before: Schema.String, after: Schema.String });
export type DecidedChange = typeof DecidedChange.Type;
/** The application of the developer's answers to the issue, with each passage of his his answers changed. */
export const UpdateWrite = Schema.Struct({ issue: IssueTextReply, outcome: UpdateOutcomeReply, developer_passages: Schema.Array(Schema.String), decided: Schema.Array(DecidedChange), questions_for_user: Schema.Array(UserQuestion) });
export type UpdateWrite = typeof UpdateWrite.Type;
/**
 * issue.json, the reviewed file of Bring Up to Date: the title and text as they stand, the outcome, the passages Claude
 * Code declared, and `protected`, every passage of the developer's that the title or text must keep verbatim at this
 * point of the loop: the quotations of the issue as read, advanced only by the program (src/issueUpdate.ts).
 */
export const IssueFile = Schema.Struct({ version: Schema.Literal(2), title: Schema.String, text: Schema.String, outcome: UpdateOutcomeReply, developer_passages: Schema.Array(Schema.String), protected: Schema.Array(Schema.String) });
export type IssueFile = typeof IssueFile.Type;
/** issue-before.json: the title and text as read when the run began. */
export const IssueBeforeFile = Schema.Struct({ version: Schema.Literal(2), title: Schema.String, text: Schema.String });
export type IssueBeforeFile = typeof IssueBeforeFile.Type;

// ---- the plan as data (issue #6, decisions Q1 and F1) ------------------------------------------------

/**
 * A step of the plan as Claude Code returns it: an id it keeps across revisions (G-R1-1), its number within its stage
 * (display only), a short label and its full text in Markdown. The status is the program's, never the agent's.
 */
export const PlanStep = Schema.Struct({ id: Schema.String, number: Schema.Int, label: Schema.String, text: Schema.String });
/** A stage of the plan: its number (display only), its title and its steps. */
export const PlanStage = Schema.Struct({ number: Schema.Int, title: Schema.String, steps: Schema.Array(PlanStep) });
/** The whole plan, as every call that creates or changes it returns it (F1). */
export const Plan = Schema.Struct({ stages: Schema.Array(PlanStage) });
/** The plan write, its revision and the application of the user's decisions to it. */
export const PlanWrite = Schema.Struct({ plan: Plan, questions_for_user: Schema.Array(UserQuestion) });
/** A response to a review of the plan, with the complete amended plan. */
export const PlanResponse = Schema.Struct({ ...effectResponseFields, ...correctionPassagesField, plan: Plan });

// ---- the verdict that an item is not refined (issue #186) -------------------------------------------------------------

/**
 * Claude Code's verdict that the item's requirements leave open what the work should achieve (requirements Q1): what
 * they leave out, in Markdown. A plain string, as the facts of acceptance require; a blank one is refused by
 * verdictValidation with its repair turn.
 */
export const NotRefinedVerdict = Schema.Struct({ kind: Schema.Literal("notRefined"), missing: Schema.String });
export type NotRefinedVerdict = typeof NotRefinedVerdict.Type;
/** A plan, as the first planning call returns it. */
export const FirstPlan = Schema.Struct({ kind: Schema.Literal("plan"), plan: Plan });
/** The two kinds of the first planning call's reply, in their order: the one statement both its prompts and tests read. */
export const FIRST_PLAN_KINDS = ["plan", "notRefined"] as const;
/**
 * The reply of a run's first planning call (issue #186): a plan, or the verdict that the item is not refined, under
 * `reply`, since an agent's reply is an object. It has no questions_for_user: the plan writer's question about what
 * the work should achieve is replaced by the verdict, and one about how to build it is the writer's to settle.
 */
export const FirstPlanReply = Schema.Struct({ reply: Schema.Union([FirstPlan, NotRefinedVerdict]) });
export type FirstPlanReply = typeof FirstPlanReply.Type;
/** The plan Claude Code writes after its verdict was withdrawn (requirements Q2), which cannot be a second verdict. */
export const PlanOnly = Schema.Struct({ plan: Plan });
export type PlanOnly = typeof PlanOnly.Type;
/** Claude Code's response to a review of its verdict: the verdict as it now stands, beside a response's fields. */
export const VerdictResponse = Schema.Struct({ ...plannerResponseFields, missing: Schema.String });
export type VerdictResponse = typeof VerdictResponse.Type;

// Issue #296: an amendment of the rule of src/prompts.ts that should have prevented a run's recurring corrections, or a
// new rule where none exists, with its reason and the decided behaviors it touches. Plain strings, no minItems: the
// program's validation (src/amendment.ts) refuses blank values, with the repair turn of behavior 10.
export const AmendedRule = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("existing"), name: Schema.String, amended_wording: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("none"), new_rule: Schema.String }),
]);
export type AmendedRule = typeof AmendedRule.Type;
export const AmendmentDraft = Schema.Struct({ rule: AmendedRule, reason: Schema.String, decided_behaviors: Schema.Array(Schema.String) });
export type AmendmentDraft = typeof AmendmentDraft.Type;
const amendmentDraftField = { draft: AmendmentDraft };
/** The drafting call's reply. */
export const AmendmentReply = Schema.Struct(amendmentDraftField);
export type AmendmentReply = typeof AmendmentReply.Type;
/** The response to a review of the draft, the whole draft returned every time. */
export const AmendmentResponse = Schema.Struct({ ...plannerResponseFields, ...amendmentDraftField });
export type AmendmentResponse = typeof AmendmentResponse.Type;
/** The application of the developer's decisions to the draft. */
export const AmendmentApplied = Schema.Struct(amendmentDraftField);
export type AmendmentApplied = typeof AmendmentApplied.Type;

/** What the program records of a step (G-R1-2): reported started or done by report_step, unfinished when a call ended with it started. */
export const StepStatus = Schema.Literals(["pending", "started", "done", "unfinished"]);
export const RecordedStep = Schema.Struct({ ...PlanStep.fields, status: StepStatus });
export const RecordedStage = Schema.Struct({ ...PlanStage.fields, steps: Schema.Array(RecordedStep) });
export const RecordedPlan = Schema.Struct({ stages: Schema.Array(RecordedStage) });
/** plan-review/plan.json: the plan with the status of each step, the reviewed file of the plan subject (F1). */
export const PlanFile = Schema.Struct({ version: Schema.Literal(2), plan: RecordedPlan });

// ---- decision support: the representation of docs/decision-making.md ------------------------------

/**
 * An argument against one element of an entry (a counterargument), whose replies are its defenses, whose replies are
 * further counterarguments, without limit ("Counterarguments"). `equivalent_to` is the id of an entry that the argument
 * is equivalent to or reverses ("Reversals", "Equivalence symbols"), or "". The program assigns the symbols.
 */
export type Argument = { readonly id: string; readonly text: string; readonly equivalent_to: string; readonly replies: readonly Argument[] };
export const Argument: Schema.Codec<Argument> = Schema.Struct({
  id: Schema.String,
  text: Schema.String,
  equivalent_to: Schema.String,
  replies: Schema.Array(Schema.suspend((): Schema.Codec<Argument> => Argument)),
});
/** One element of an entry: its sentences, and the counterarguments that dispute it, placed right after it. */
export const Element = Schema.Struct({ text: Schema.String, counterarguments: Schema.Array(Argument) });
/** An advantage or a disadvantage: its title and the seven elements; the extent has four parts ("Elements of an advantage or disadvantage"). */
export const Entry = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  comparative_condition: Element,
  starting_cause: Element,
  intermediate_steps: Element,
  threshold: Element,
  effect_on_persons: Element,
  reason_the_effect_matters: Element,
  extent: Schema.Struct({ per_person: Element, persons_affected: Element, likelihood: Element, timing: Element }),
});
/** The column of an option argued from: its advantages, then its disadvantages. */
export const ArguedColumn = Schema.Struct({ kind: Schema.Literal("argued"), option: Schema.String, advantages: Schema.Array(Entry), disadvantages: Schema.Array(Entry) });
/**
 * The column of an option whose meaning is unclear (issue #35, decision Q8): no arguments, only what is unclear and which
 * readings are possible ("Inputs" of docs/decision-making.md).
 */
export const UnclearColumn = Schema.Struct({ kind: Schema.Literal("unclear"), option: Schema.String, unclear: Schema.String });
/** One column per option, argued or unclear. */
export const Column = Schema.Union([ArguedColumn, UnclearColumn]);
/** The representation. The root is an object (a bare $ref root is rejected by the Agent SDK); an empty `recommendation.option` is none. */
export const DecisionAnalysis = Schema.Struct({
  decision: Schema.String,
  columns: Schema.Array(Column),
  recommendation: Schema.Struct({ option: Schema.String, reason: Schema.String }),
});

/**
 * The premise of a question-list entry (issue #99): the id of another entry of the list, and the words of the label of one
 * of that entry's proposed answers. When the user chooses that answer, the entry's question is not asked. One entry names
 * one condition: a question depending on two others is a case that has not arisen.
 */
export const SkipCondition = Schema.Struct({ question: Schema.String, answer: Schema.String });

/** One entry of the question list that Claude Code and Codex agree on before the clarification. */
export const QuestionEntry = Schema.Struct({
  id: Schema.String,
  /**
   * The context paragraph that precedes the question (S3), as blocks; every text is plain pieces here, and the pieces that
   * refer to explanations come from the terms subject after convergence (decision Q1).
   */
  context: Schema.Array(Block),
  /** What happened before that led to the question, apart from the context (issue #133, decision Q1); empty when none. */
  history: Schema.Array(Block),
  question: Schema.Array(Piece),
  reason: Schema.Array(Block),
  proposed_answers: Schema.Array(PieceOption),
  /** The label of the default answer, compared with the words of each proposed answer's label. */
  default_answer: Schema.String,
  /** Null when the question is always asked; otherwise the answer of another question that makes it unnecessary (issue #99). */
  skip_if: Schema.NullOr(SkipCondition),
});

export const QuestionList = Schema.Struct({ questions: Schema.Array(QuestionEntry) });

/** A response to a review of the question list: the dispositions and the complete amended list. */
export const QuestionListResponse = Schema.Struct({
  ...markedResponseFields,
  ...correctionPassagesField,
  questions: Schema.Array(QuestionEntry),
});

/**
 * The explanations of the terms of an agreed question (S17, issue #36, decision Q1): the question's entry divided into
 * pieces that refer to its explanations, its wording unchanged. The reply of the call that writes them, of a response to
 * their review and of the application of the user's decisions; plan-review/terms.json holds them.
 */
export const TermsEntry = Schema.Struct({
  id: Schema.String,
  explanations: Schema.Array(Explanation),
  context: Schema.Array(Block),
  history: Schema.Array(Block),
  question: Schema.Array(Piece),
  reason: Schema.Array(Block),
  proposed_answers: Schema.Array(PieceOption),
});
/** A terms entry as a prepared comment holds it (issue #98): its answers' figures may be absent. */
export const StoredTermsEntry = Schema.Struct({ ...TermsEntry.fields, proposed_answers: Schema.Array(StoredOption) });
export const TermsWrite = Schema.Struct({ entries: Schema.Array(TermsEntry) });
/** A response to a review of the explanations: the dispositions and the complete amended explanations. */
export const TermsResponse = Schema.Struct({ ...markedResponseFields, ...correctionPassagesField, entries: Schema.Array(TermsEntry) });

/** A response to a review of a decision analysis: the dispositions and the complete amended analysis. */
export const DecisionResponse = Schema.Struct({ ...plannerResponseFields, ...correctionPassagesField, analysis: DecisionAnalysis });
/**
 * Every response a review loop's subject can return, the one list the event ResponseReceived carries (src/protocol.ts
 * decodes it, src/uiEvents.ts types it). Its order is the decoder's: a response with more fields comes before the
 * planner's, which every other one extends.
 */
export const LoopResponse = Schema.Union([QuestionListResponse, TermsResponse, DecisionResponse, PlanResponse, WorkResponse, UpdateResponse, VerdictResponse, AmendmentResponse, RequirementsResponse, PlannerResponse]);
export type LoopResponse = typeof LoopResponse.Type;
/** The output of applying the user's decisions to an analysis. */
export const DecisionApplied = Schema.Struct({ analysis: DecisionAnalysis });

/**
 * Claude Code's output for one turn of the clarification. `asked_ids`: every question asked so far, the agreed ids and the
 * ids Claude assigns to follow-ups (issue #21); `answered_ids`: those of them the user has answered.
 */
export const ClarificationTurn = Schema.Struct({
  message_to_user: Schema.String,
  /**
   * Issue #35 (Q5, Q6): the question the message asks the user to answer now, its id and its text alone; S3: with its
   * context paragraph, its explanations and its options, as pieces (issue #36). Every field empty when the message asks none.
   */
  current_question: Schema.Struct({ id: Schema.String, context: Schema.Array(Block), history: Schema.Array(Block), text: Schema.Array(Piece), explanations: Schema.Array(Explanation), options: Schema.Array(PieceOption) }),
  asked_ids: Schema.Array(Schema.String),
  answered_ids: Schema.Array(Schema.String),
  complete: Schema.Boolean,
  summary: Schema.String,
});

/**
 * Issue #184: Claude Code's reply in the first clarification. Interloq presents the agreed questions
 * itself and sends each answer as it is given, so a reply chooses no agreed question: it acknowledges the answers, may
 * ask follow-up questions (each with an id F<n> Claude Code assigns, unique across the clarification), may name questions
 * already presented or answered that it judges unnecessary, and proposes the summary once Interloq reports the list done.
 */
export const ClarificationReply = Schema.Struct({
  message_to_user: Schema.String,
  follow_ups: Schema.Array(Schema.Struct({ id: Schema.String, context: Schema.Array(Block), history: Schema.Array(Block), text: Schema.Array(Piece), explanations: Schema.Array(Explanation), options: Schema.Array(PieceOption) })),
  unnecessary: Schema.Array(Schema.Struct({ id: Schema.String, reason: Schema.String })),
  complete: Schema.Boolean,
  summary: Schema.String,
});

/**
 * Issue #162 (requirements Q4): one check command Claude Code ran in an execution call, with the step it checked and how
 * long it took in seconds, as Claude Code reports it; Interloq does not measure it. Plain fields, so that acceptance by
 * an agent never depends on a keyword such as minLength.
 */
/**
 * Issue #39: the passed, failed and skipped tests of a step check as its runner's structured report gave them; plain
 * integers, with no range keyword, so acceptance never depends on one. A negative member is normalized to no counts
 * (`checkRunOf` of src/schemaNormalize.ts).
 */
export const CheckCounts = Schema.Struct({ passed: Schema.Int, failed: Schema.Int, skipped: Schema.Int });
/** Issue #39: `selection`, whether the command ran only some of the tests; `counts`, its counts, or null where it gave none. */
export const StepCheckRun = Schema.Struct({ step: Schema.String, command: Schema.String, seconds: Schema.Finite, selection: Schema.Boolean, counts: Schema.NullOr(CheckCounts) });
export type StepCheckRun = typeof StepCheckRun.Type;
/** Issue #39: a step check as an earlier run's events hold it, read as no selection and no counts where they lack them. */
const StoredStepCheckRun = Schema.Struct({
  ...StepCheckRun.fields,
  selection: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  counts: Schema.NullOr(CheckCounts).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
});

/**
 * Issue #228: what Claude Code reports of a code step it completed under the test-first rule: for each test that
 * specifies its change, its name or command and the failure seen when it first ran, and what the refactor changed.
 * Interloq does not observe them. Plain strings with no length keyword, so acceptance never depends on one.
 */
export const TestFailureObserved = Schema.Struct({ test: Schema.String, observed: Schema.String });
export type TestFailureObserved = typeof TestFailureObserved.Type;
export const StepTestFirst = Schema.Struct({ step: Schema.String, tests: Schema.Array(TestFailureObserved), refactor: Schema.String });
export type StepTestFirst = typeof StepTestFirst.Type;

export const ExecReport = Schema.Struct({
  status: Schema.Literals(["finished", "continuing", "needs_input", "blocked", "not_refined"]),
  summary: Schema.String,
  question: Schema.String,
  remaining_work: Schema.String,
  /** Issue #162: every check command the call ran, with its step and its duration. */
  checks: Schema.Array(StepCheckRun),
  /** Issue #228: each code step the call completed, with its tests' first failures and its refactor; none where it completed none. */
  test_first: Schema.Array(StepTestFirst),
  /** Issue #186: with status not_refined, what the requirements leave out (NOT_REFINED_STATUS_SENTENCE); "" otherwise. */
  missing: Schema.String,
});

/**
 * A phase's outcome. `question` is the question with needs_input, the failure's description with blocked and aborted,
 * and, since issue #186, what the requirements leave out with not_refined, the verdict Codex then reviews.
 */
export const ExecOutcome = Schema.Struct({
  status: Schema.Literals(["finished", "needs_input", "blocked", "aborted", "not_refined"]),
  summary: Schema.String,
  question: Schema.String,
  remainingWork: Schema.String,
  // Set when the user's input was already read during the phase (a question from Claude Code).
  userInput: Schema.NullOr(Schema.String),
  /** Issue #162: the check commands the phase's calls reported, in order; none where no report was given. */
  checks: Schema.Array(StoredStepCheckRun),
  /** Issue #228: the test-first records the phase's calls reported, in order; read as none from a record written before it. */
  testFirst: Schema.Array(StepTestFirst).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
});

// Constraints for the program's own records (finding 5 of docs/functional-design-review.md). The seven agent
// schemas are unchanged, so the JSON Schema the agents receive is unchanged.
const safeInteger = Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER);
/** An integer ≥ 1 within the safe range: round limits. */
export const PositiveInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), safeInteger);
/** An integer ≥ 0 within the safe range: phases, rounds, turn and token counts. */
export const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), safeInteger);
/** A finite number ≥ 0: costs. */
export const NonNegativeFinite = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0));

/** An issue id: a non-empty identifier, never prose (recommendation B). */
export const IssueId = Schema.NonEmptyString.pipe(Schema.brand("IssueId"));
export type IssueId = typeof IssueId.Type;

/** The disputed pauses that have their one investigation before the developer is asked (issue #38). */
export const InvestigatedPause = Schema.Literals(["reraised", "secondClarification", "reversal", "repeatedUnderNewId", "disputedSelfCorrection"]);
export type InvestigatedPause = typeof InvestigatedPause.Type;
/**
 * One investigated dispute (issue #38): its kind and, for a reversal or a repetition under a new id, the other id it names
 * (the reversed id, the repeated id); null otherwise.
 */
export const Investigation = Schema.Struct({ pause: InvestigatedPause, other: Schema.NullOr(IssueId) });
export type Investigation = typeof Investigation.Type;

/** The fields every entry of an issue log has. `superseded` is required (Q5): true when a later entry has the same id. */
const logEntryBase = { id: IssueId, phase: NonNegativeInt, round: NonNegativeInt, problem: Schema.String, rationale: Schema.String, superseded: Schema.Boolean };
/**
 * What the program measured of the reviewed file during the planner's response of a round (issue #31): whether it
 * changed at all, and the lines added and removed. One response makes one set of edits, so every entry of the round
 * carries the same value; null where nothing is measured (the work review, Q7).
 */
export const FileChange = Schema.Struct({ changed: Schema.Boolean, added: NonNegativeInt, removed: NonNegativeInt });
export type FileChange = typeof FileChange.Type;
/** The name of that field in the log entries, as the reviewer's prompt names it (src/prompts.ts logRules). */
export const FILE_CHANGE_FIELD = "file_change";
/** An issue Codex raised, with Claude Code's disposition; a reference names an earlier issue or is null. */
export const ReviewEntry = Schema.Struct({
  ...logEntryBase,
  source: Schema.Literal("review"),
  severity: Severity,
  location: Schema.String,
  evidence: Schema.String,
  action: Action,
  duplicate_of: Schema.NullOr(IssueId),
  reverses: Schema.NullOr(IssueId),
  [FILE_CHANGE_FIELD]: Schema.NullOr(FileChange),
  /** Claude Code's mark (issue #156): true only where it marked a disposition other than `accepted`; false elsewhere. */
  [TASK_DISPUTE_FIELD]: Schema.Boolean,
  /**
   * Codex's and Claude Code's statements of the issue's effect on the work in that round (issue #183): null where the
   * subject carries none (every subject but the plan and the work) and on an `accepted` disposition.
   */
  work_effects: Schema.NullOr(WorkEffects),
  /**
   * The passages of the reviewed file that carry this id's accepted correction (issue #232), recorded by the program
   * from Claude Code's correction_passages and carried forward onto a later self-correction of the same id; empty where
   * none, and in a log written before the field.
   */
  [KEPT_PASSAGES_FIELD]: Schema.Array(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  /** Codex's position on the issue (issue #38); null in a log written before the field. */
  reviewer_position: Schema.NullOr(Position).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  /** Claude Code's position, null exactly where carriesPosition is false (issue #38). */
  planner_position: Schema.NullOr(Position).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  /** Claude Code's resolution of both concerns, null where it gave none (issue #38). */
  [RESOLUTION_FIELD]: Schema.NullOr(Resolution).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  /** The disputes of this id that had their one investigation (issue #38), as the round's latest reply left them. */
  investigations: Schema.Array(Investigation).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
});
/** A correction Claude Code made to its own earlier work. */
export const SelfCorrectionEntry = Schema.Struct({
  ...logEntryBase,
  source: Schema.Literal("self_correction"),
  action: Schema.Literals(["accepted", "plan_error", "correction_disputed"]),
  [FILE_CHANGE_FIELD]: Schema.NullOr(FileChange),
  /**
   * The passages of the reviewed file that carry this id's accepted correction (issue #232), recorded by the program
   * from Claude Code's correction_passages and carried forward onto a later self-correction of the same id; empty where
   * none, and in a log written before the field.
   */
  [KEPT_PASSAGES_FIELD]: Schema.Array(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  /** Claude Code's position, null exactly where carriesPosition is false (issue #38). */
  planner_position: Schema.NullOr(Position).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  /** Claude Code's resolution of both concerns, null where it gave none (issue #38). */
  [RESOLUTION_FIELD]: Schema.NullOr(Resolution).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  /** The disputes of this id that had their one investigation (issue #38). */
  investigations: Schema.Array(Investigation).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
});
/** A decision of the user on one issue. */
export const UserEntry = Schema.Struct({ ...logEntryBase, source: Schema.Literal("user"), action: Schema.Literal("decided_by_user") });
/** One entry of an issue log, tagged by `source` (finding 6; Q5). */
export const LogEntry = Schema.Union([ReviewEntry, SelfCorrectionEntry, UserEntry]);

/** A text with a character other than whitespace (a tracker's coordinate or label). */
const NonBlankText = Schema.String.check(Schema.isPattern(/\S/u));
/**
 * Each of the given states mapped to a value of its own (a GitHub label, a GitLab label): two states
 * sharing one would make a listing return the same items for both. The issue is on the later state's path, naming the value.
 */
const perState = <S extends ItemState>(states: readonly S[], value: typeof NonBlankText, noun: string) =>
  Schema.Struct(Object.fromEntries(states.map((state) => [state, value])) as Record<S, typeof NonBlankText>).check(
    Schema.makeFilter((values: Readonly<Record<string, string>>) => {
      const shared = states.filter((state, i) => states.findIndex((other) => values[other] === values[state]) < i);
      return shared.length === 0 ? undefined : shared.map((state) => ({ path: [state], issue: `the ${noun} ${JSON.stringify(values[state])} of ${state} is another state's too: each state needs a ${noun} of its own` }));
    }),
  );
/** The states a GitHub label always marks: every state but obsolete, whose label is optional (issue #216). */
export const GITHUB_LABELED_STATES = ["unrefined", "refined", "implementing", "implemented", "deployed"] as const satisfies readonly ItemState[];
/** Each of those five states mapped to a GitHub label name (issue #120, part 1). */
export const GithubLabels = perState(GITHUB_LABELED_STATES, NonBlankText, "label");
export type GithubLabels = typeof GithubLabels.Type;
/**
 * Issue #131 (requirements Q3, F2): the label that marks an item for unattended preparation of its questions, or null,
 * where no item is prepared. It differs from every state's label, since an item would otherwise be marked by being in
 * a state; the issue is on the key's path.
 */
const prepareLabelOf = <V extends Schema.Top & { readonly Type: string }>(value: V) => Schema.NullOr(value).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null)));
/**
 * Issue #216 (Q1): the label of the state obsolete, or null, where an issue found already built or replaced stays
 * unrefined. It differs from every state's label and from the preparation's mark; each issue is on its key's path.
 */
const markDistinct = (config: Readonly<{ labels: Readonly<Record<string, string>>; prepareLabel: string | null; obsoleteLabel: string | null }>) => {
  const states = Object.values(config.labels);
  const issues = [
    ...(config.prepareLabel !== null && states.includes(config.prepareLabel)
      ? [{ path: ["prepareLabel"], issue: `the label ${JSON.stringify(config.prepareLabel)} marks a state too: the label that marks an item for preparation must be a label of its own` }]
      : []),
    ...(config.obsoleteLabel !== null && (states.includes(config.obsoleteLabel) || config.obsoleteLabel === config.prepareLabel)
      ? [{ path: ["obsoleteLabel"], issue: `the label ${JSON.stringify(config.obsoleteLabel)} is another state's or the preparation's mark: the label of the state obsolete must be a label of its own` }]
      : []),
  ];
  return issues.length === 0 ? undefined : issues;
};
/** The project's GitHub tracker: the repository, the stage labels and the preparation's mark. No credential: it comes from the environment. */
export const GithubTrackerConfig = Schema.Struct({ kind: Schema.Literal("github"), owner: NonBlankText, repo: NonBlankText, labels: GithubLabels, prepareLabel: prepareLabelOf(NonBlankText), obsoleteLabel: prepareLabelOf(NonBlankText) }).check(Schema.makeFilter(markDistinct));
export type GithubTrackerConfig = typeof GithubTrackerConfig.Type;
/** The states a GitLab label marks: every state but deployed, which is a closed issue (the developer's decision of 9 Oct 2026). */
export const GITLAB_LABELED_STATES = ["unrefined", "refined", "implementing", "implemented"] as const satisfies readonly ItemState[];
export type GitlabLabeledState = (typeof GITLAB_LABELED_STATES)[number];
/**
 * A GitLab label name: no comma anywhere and a character that is neither whitespace nor a comma. GitLab's `labels`,
 * `add_labels` and `remove_labels` take comma-separated names, so a name with a comma would be read as two labels; the
 * type makes such a configuration unrepresentable instead of checking it later.
 */
const GitlabLabel = Schema.String.check(Schema.isPattern(/^[^,]*[^,\s][^,]*$/u));
/** Each of the four labeled states mapped to a GitLab label name of its own; deployed has none. */
export const GitlabLabels = perState(GITLAB_LABELED_STATES, GitlabLabel, "label");
export type GitlabLabels = typeof GitlabLabels.Type;
/** GitLab's full path of a project, `namespace/name` with optional subgroups: no empty segment and no whitespace. */
const GitlabProjectPath = Schema.String.check(Schema.isPattern(/^[^/\s]+(\/[^/\s]+)+$/u));
/** The project's GitLab tracker on gitlab.com: the project's path and the state labels. No credential: it comes from the environment. */
export const GitlabTrackerConfig = Schema.Struct({ kind: Schema.Literal("gitlab"), project: GitlabProjectPath, labels: GitlabLabels, prepareLabel: prepareLabelOf(GitlabLabel), obsoleteLabel: prepareLabelOf(GitlabLabel) }).check(Schema.makeFilter(markDistinct));
export type GitlabTrackerConfig = typeof GitlabTrackerConfig.Type;
/** The project's issue tracker, a union tagged by `kind`: GitHub Issues or a GitLab project's issues. */
export const TrackerConfig = Schema.Union([GithubTrackerConfig, GitlabTrackerConfig]);
export type TrackerConfig = typeof TrackerConfig.Type;
/** The configured label of each state (issue #216): the state labels, and obsolete's where it is set. */
export const stageLabelsOfConfig = (config: TrackerConfig): StageLabels => ({ ...config.labels, ...(config.obsoleteLabel === null ? {} : { obsolete: config.obsoleteLabel }) });

/**
 * Issue #142: the three ways a refinement run may explain the agreed questions' terms. Issue #163 (the developer's
 * instruction of 14 Oct 2026): ordered least work to most work before the first question (none, one Claude Code call,
 * that call and Codex's review loop), which is the order of the Refinement tab's buttons.
 */
export const TERMS_MODES = ["onRequest", "unchecked", "checked"] as const;
/**
 * Issue #181 (requirements Q3, Q4): the largest final-suite limit in whole minutes. The runner passes the limit in
 * milliseconds to Node's setTimeout, which replaces a delay above 2^31-1 ms with 1 ms, so a larger setting would stop
 * the suite at once.
 */
export const SUITE_TIMEOUT_MAX_MINUTES = 35_791;
export const TermsMode = Schema.Literals(TERMS_MODES);
export type TermsMode = typeof TermsMode.Type;

/**
 * Issue #276: the reasoning effort of a Claude Code reviewer, the Agent SDK's `Options.effort` levels, and the
 * reviewer a project chooses: Codex, as before, or Claude Code with a model and an effort level. A model is a string
 * with a character other than whitespace, as the Agent SDK passes it (`claude-sonnet-5-5[1m]` included).
 */
export const REVIEWER_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export const ReviewerEffort = Schema.Literals(REVIEWER_EFFORTS);
export type ReviewerEffort = typeof ReviewerEffort.Type;
export const ClaudeReviewerSetting = Schema.Struct({ agent: Schema.Literal("claude"), model: Schema.String.check(Schema.isPattern(/\S/u)), effort: ReviewerEffort });
export type ClaudeReviewerSetting = typeof ClaudeReviewerSetting.Type;
export const ReviewerSetting = Schema.Union([Schema.Struct({ agent: Schema.Literal("codex") }), ClaudeReviewerSetting]);
export type ReviewerSetting = typeof ReviewerSetting.Type;

export const Config = Schema.Struct({
  /** Paths relative to the project that the change detection ignores. A directory covers everything below it. */
  ignorePaths: Schema.Array(Schema.String),
  maxRounds: PositiveInt,
  maxIdleRounds: PositiveInt,
  /** Issue #26, Q1: the retries of a call that failed from a transport fault, before the user is asked. */
  maxTransportRetries: PositiveInt,
  /** The wait before the first retry in seconds; it doubles on each further retry. */
  transportRetryDelaySeconds: Schema.Finite.check(Schema.isGreaterThan(0)),
  /**
   * Issue #171 (requirements Q1): the repeats of a tracker request that failed for want of an answer or with a server
   * error, before the developer is asked. `maxTransportRetries` and `transportRetryDelaySeconds` govern the agents alone.
   */
  maxTrackerRetries: PositiveInt,
  /** Issue #171: the wait before a tracker request's first repeat in seconds; it doubles on each further repeat. */
  trackerRetryDelaySeconds: Schema.Finite.check(Schema.isGreaterThan(0)),
  /**
   * Issue #122: the amount in US dollars above which one Claude Code request's cost (the growth of its session's running
   * total) is warned about on the page and in conversation.md.
   */
  costWarningUsd: Schema.Finite.check(Schema.isGreaterThan(0)),
  /**
   * Issue #165 (requirements Q1): the input tokens of one review turn (the `input_tokens` Codex reports for the turn, the
   * figure usage.jsonl records with its thread id) above which the next round of that review loop starts a new thread.
   * Issue #276: renamed from `codexTurnInputLimit`, which a config file may still name (`decodeConfigText`), and bounding
   * a Claude Code reviewer's session too, its input counted with its cached input.
   */
  reviewTurnInputLimit: PositiveInt,
  /** Issue #276: the reviewer, Codex (the default) or Claude Code with a model and an effort level. */
  reviewer: ReviewerSetting,
  /** Issue #276 (requirements Q1): the reviewer that finishes a check or review Codex declines for a limit, or null; only beside Codex. */
  fallbackReviewer: Schema.NullOr(ClaudeReviewerSetting),
  /**
   * Issue #181 (requirements Q3, Q4): the time limit of the whole suite Interloq runs at the end of an implementation run,
   * in minutes, apart from COMMAND_CEILING_MS, which bounds one shell command a step runs.
   */
  suiteTimeoutMinutes: PositiveInt.check(Schema.isLessThanOrEqualTo(SUITE_TIMEOUT_MAX_MINUTES)),
  /** Issue #185 (requirements Q4): the time a question of an implementation run in a chain waits for an answer, in seconds. */
  answerTimeoutSeconds: PositiveInt,
  countMinor: Schema.Boolean,
  execPermissionMode: Schema.Literals(["auto", "acceptEdits", "bypassPermissions", "default"]),
  claudeModel: Schema.NullOr(Schema.String),
  codexModel: Schema.NullOr(Schema.String),
  /** The project's issue tracker (issue #120, part 1), or null for none. */
  tracker: Schema.NullOr(TrackerConfig),
  /**
   * Issue #142: the explanations of the agreed questions' terms in a refinement run. `checked`: written by Claude Code
   * and reviewed by Codex in the terms loop before the first question, the behavior before this change; `unchecked`:
   * written in one Claude Code call before the first question, with no review; `onRequest`: none before the clarification,
   * one question's written when the user asks for them while it is on the screen.
   */
  terms: TermsMode,
  /**
   * Issue #162: the project's commands that check each kind of change, a list of `{ change, command }`. Held undecoded:
   * stepChecksOf decodes it only when an implementation run starts, so a malformed value never refuses a refinement run.
   */
  checkCommands: Schema.Unknown,
  /** Issue #162: the command Interloq runs as the whole suite after the review of the work finds nothing left to correct, or null. Decoded like checkCommands. */
  suiteCommand: Schema.Unknown,
  /** Issue #199: the end-to-end command Interloq runs after the suite command passes, or null. Decoded like suiteCommand. */
  endToEndCommand: Schema.Unknown,
});

/** Issue #162: a command of one line with a character other than whitespace and no NUL character (which spawn refuses; W2-R1-2), built by commandLineOf alone. */
export type CommandLine = Brand.Branded<string, "CommandLine">;
/** Issue #162: a kind of change, a text with a character other than whitespace. */
export type ChangeKind = Brand.Branded<string, "ChangeKind">;
/** Why a text is not a command line: it is blank, has a line break or has a NUL character. */
export type InvalidCommandLine = Readonly<{ _tag: "InvalidCommandLine"; text: string }>;
const isCommandLine = (text: string): boolean => /\S/u.test(text) && !/[\r\n\u0000]/u.test(text);
export const commandLineOf = (text: string): Result.Result<CommandLine, InvalidCommandLine> =>
  isCommandLine(text) ? Result.succeed(text as CommandLine) : Result.fail({ _tag: "InvalidCommandLine", text });
const CommandLineSchema = Schema.String.check(Schema.makeFilter((text: string) => isCommandLine(text) || "a command of one line that is not blank and has no NUL character")).pipe(Schema.brand("CommandLine"));
const ChangeKindSchema = Schema.String.check(Schema.makeFilter((text: string) => /\S/u.test(text) || "a description that is not blank")).pipe(Schema.brand("ChangeKind"));
/** One entry of checkCommands: a kind of change and the command that checks it. */
export const CheckCommand = Schema.Struct({ change: ChangeKindSchema, command: CommandLineSchema });
export type CheckCommand = typeof CheckCommand.Type;
/** The settings decoded: the project's check commands, its suite command (issue #162) and its end-to-end command (issue #199). */
export type StepChecks = Readonly<{ commands: ReadonlyArray<CheckCommand>; suite: CommandLine | null; endToEnd: CommandLine | null }>;
/** No commands, no suite and no end-to-end command: a project without any of the settings. */
export const NO_STEP_CHECKS: StepChecks = { commands: [], suite: null, endToEnd: null };
/** Issue #199: one command Interloq runs at the end of an implementation run, with the key that names it. */
export type FinalCommand = Readonly<{ key: "suiteCommand" | "endToEndCommand"; command: CommandLine }>;
/** Issue #199: the final commands configured, in the order they run: the suite command, then the end-to-end command. */
export const finalCommandsOf = (checks: StepChecks): ReadonlyArray<FinalCommand> => [
  ...(checks.suite === null ? [] : [{ key: "suiteCommand" as const, command: checks.suite }]),
  ...(checks.endToEnd === null ? [] : [{ key: "endToEndCommand" as const, command: checks.endToEnd }]),
];
/** Why the settings do not decode: the key, the path inside its value ("" at its root) and the message. */
export type StepChecksInvalid = Readonly<{ key: "checkCommands" | FinalCommand["key"]; path: string; message: string }>;
const decodeCheckCommands = Schema.decodeUnknownResult(Schema.Array(CheckCommand), { onExcessProperty: "error" });
const decodeSuiteCommand = Schema.decodeUnknownResult(Schema.NullOr(CommandLineSchema), { onExcessProperty: "error" });
/** Issue #162: decodes the two settings, which the configuration holds undecoded; called only when an implementation run starts. */
export const stepChecksOf = (raw: Readonly<{ checkCommands: unknown; suiteCommand: unknown; endToEndCommand: unknown }>): Result.Result<StepChecks, StepChecksInvalid> => {
  const commands = decodeCheckCommands(raw.checkCommands);
  if (Result.isFailure(commands)) return Result.fail({ key: "checkCommands", ...firstIssue(commands.failure) });
  const suite = decodeSuiteCommand(raw.suiteCommand);
  if (Result.isFailure(suite)) return Result.fail({ key: "suiteCommand", ...firstIssue(suite.failure) });
  const endToEnd = decodeSuiteCommand(raw.endToEndCommand);
  if (Result.isFailure(endToEnd)) return Result.fail({ key: "endToEndCommand", ...firstIssue(endToEnd.failure) });
  return Result.succeed({ commands: commands.success, suite: suite.success, endToEnd: endToEnd.success });
};

/**
 * A config file: any subset of the keys of Config. Unknown keys are rejected where it is decoded. Issue #276: it may
 * name `codexTurnInputLimit`, the old name of `reviewTurnInputLimit`, which `decodeConfigText` reads as the new one.
 */
export const PartialConfigFile = Config.mapFields(Struct.map(Schema.optionalKey)).mapFields((fields) => ({ ...fields, codexTurnInputLimit: Schema.optionalKey(PositiveInt) }));
export const PartialConfig = Config.mapFields(Struct.map(Schema.optionalKey));

/** plan-review/questions.json: the task and the agreed list. Unlike the agent schema, an entry's id must not be empty. */
/** One agreed question as questions.json records it (issue #131: the entry a preparation's comment carries too). */
export const StoredQuestion = Schema.Struct({ ...QuestionEntry.fields, id: Schema.NonEmptyString, proposed_answers: Schema.Array(StoredOption), default_answer: Schema.NullOr(Schema.String) });
export type StoredQuestion = typeof StoredQuestion.Type;
export const QuestionsFile = Schema.Struct({
  version: Schema.Literal(2),
  task: Schema.String,
  /** A default that named none of the proposed answers is null (step 4.6). */
  questions: Schema.Array(StoredQuestion),
});

/** One line of plan-review/usage.jsonl, version 2: the fields the program reads, per agent (finding 9; Q5). */
export const ClaudeUsage = Schema.Struct({
  version: Schema.Literal(2),
  agent: Schema.Literals(CLAUDE_AGENTS),
  time: Schema.String,
  session: Schema.NullOr(Schema.String),
  num_turns: Schema.NullOr(NonNegativeInt),
  total_cost_usd: Schema.NullOr(NonNegativeFinite),
});
export const CodexUsage = Schema.Struct({
  version: Schema.Literal(2),
  agent: Schema.Literal("codex"),
  time: Schema.String,
  thread: Schema.NullOr(Schema.String),
  input_tokens: NonNegativeInt,
  output_tokens: NonNegativeInt,
});
/** What a usage limit's wait rested on (issue #170): the kinds of LimitWaitBasis of src/limitReset.ts. */
export const LIMIT_WAIT_BASES = ["reset", "pastReset", "noKnownEnd"] as const;
/**
 * How a usage limit's wait ended: `lifted`, a stated reset's wait ran to its end; `elapsed` (issue #170), a wait whose
 * end was not stated ran to its end, which says nothing about the limit; `interrupted`.
 */
/** Issue #215: `ended`, a wait the developer ended early. */
export const LIMIT_WAIT_OUTCOMES = ["lifted", "elapsed", "interrupted", "ended"] as const;
/** One wait for a Claude Code usage limit (issue #68): the scheduled end apart from the actual one, and how it ended. */
export const LimitWaitUsage = Schema.Struct({
  version: Schema.Literal(2),
  kind: Schema.Literal("usage_limit_wait"),
  agent: Schema.Literals(AGENTS),
  time: Schema.String,
  limit_type: Schema.NullOr(Schema.String),
  basis: Schema.Literals(LIMIT_WAIT_BASES),
  from: Schema.String,
  until: Schema.String,
  ended: Schema.String,
  outcome: Schema.Literals(LIMIT_WAIT_OUTCOMES),
});
/**
 * The start of a wait for a Claude Code usage limit (issue #179): written when the wait begins, so that a run whose
 * process is killed during the wait still shows that it was waiting and until when; the end line (LimitWaitUsage) is
 * written by the sleep's finalizer, which a killed process never runs.
 */
export const LimitWaitBeganUsage = Schema.Struct({
  version: Schema.Literal(2),
  kind: Schema.Literal("usage_limit_wait_began"),
  agent: Schema.Literals(AGENTS),
  time: Schema.String,
  limit_type: Schema.NullOr(Schema.String),
  basis: Schema.Literals(LIMIT_WAIT_BASES),
  from: Schema.String,
  until: Schema.String,
});
/**
 * One rate-limit notice of a Claude Code request (issue #170, requirement Q3): the SDK's rate_limit_info kept whole as
 * the SDK gave it (SDKRateLimitInfo: status, resetsAt, rateLimitType, utilization, the overage fields and the rest).
 */
export const RateLimitNoticeUsage = Schema.Struct({
  version: Schema.Literal(2),
  kind: Schema.Literal("rate_limit_event"),
  agent: Schema.Literals(CLAUDE_AGENTS),
  time: Schema.String,
  session: Schema.NullOr(Schema.String),
  rate_limit_info: Schema.Record(Schema.String, Schema.Unknown),
});
/** The purposes of a Claude Code request, as src/services.ts names them (PlanningPurpose and EXECUTION_PURPOSE). */
export const CLAUDE_PURPOSES = ["planning", "clarification", "context", "review", "execution"] as const;
/**
 * One failed Claude Code request (issue #192, requirements Q1): the facts the adapter kept of the failure
 * (ClaudeFailure of src/transport.ts), each an explicit nullable field, with the session, the purpose and the call's
 * id, so that the next lapsed login shows what the Agent SDK returns for it. `failure_known` is false where the
 * adapter kept no facts at all, every fact then null. Every value of a credential-named variable is redacted.
 */
export const ClaudeCallFailedUsage = Schema.Struct({
  version: Schema.Literal(2),
  kind: Schema.Literal("claude_call_failed"),
  agent: Schema.Literals(CLAUDE_AGENTS),
  time: Schema.String,
  session: Schema.NullOr(Schema.String),
  purpose: Schema.Literals(CLAUDE_PURPOSES),
  call_id: Schema.String,
  message: Schema.String,
  failure_known: Schema.Boolean,
  stream_code: Schema.NullOr(Schema.String),
  api_status: Schema.NullOr(Schema.Int),
  terminal_reason: Schema.NullOr(Schema.String),
  assistant_error: Schema.NullOr(Schema.String),
  subtype: Schema.NullOr(Schema.String),
  result_text: Schema.NullOr(Schema.String),
  retry_seen: Schema.NullOr(Schema.Struct({ status: Schema.NullOr(Schema.Int), error: Schema.String })),
  rejection: Schema.NullOr(
    Schema.Union([
      Schema.Struct({ kind: Schema.Literal("withReset"), limit_type: Schema.NullOr(Schema.String), resets_at: Schema.String }),
      Schema.Struct({ kind: Schema.Literal("withoutReset"), limit_type: Schema.NullOr(Schema.String) }),
    ]),
  ),
  process_end: Schema.NullOr(Schema.Union([Schema.Struct({ kind: Schema.Literal("signal"), signal: Schema.String }), Schema.Struct({ kind: Schema.Literal("exit"), code: Schema.Int })])),
});
export const UsageRecord = Schema.Union([LimitWaitUsage, LimitWaitBeganUsage, RateLimitNoticeUsage, ClaudeCallFailedUsage, ClaudeUsage, CodexUsage]);

// The types, under the names the program used before the schemas existed.
export type Severity = typeof Severity.Type;
export type Issue = typeof Issue.Type;
export type Review = typeof Review.Type;
export type Action = typeof Action.Type;
export type Disposition = typeof Disposition.Type;
export type MarkedDisposition = typeof MarkedDisposition.Type;
export type EffectIssue = typeof EffectIssue.Type;
export type EffectReview = typeof EffectReview.Type;
export type EffectDisposition = typeof EffectDisposition.Type;
export type WorkIssue = typeof WorkIssue.Type;
export type WorkReview = typeof WorkReview.Type;
export type WorkDisposition = typeof WorkDisposition.Type;
export type SelfCorrection = typeof SelfCorrection.Type;
export type UserQuestion = typeof UserQuestion.Type;
export type Piece = typeof Piece.Type;
export type Explanation = typeof Explanation.Type;
export type Block = typeof Block.Type;
export type ListItem = typeof ListItem.Type;
export type PieceOption = typeof PieceOption.Type;
export type FigureReply = typeof FigureReply.Type;
export type QuestionOption = typeof QuestionOption.Type;
export type QuestionContext = typeof QuestionContext.Type;
export type TermsEntry = typeof TermsEntry.Type;
export type TermsWrite = typeof TermsWrite.Type;
export type TermsResponse = typeof TermsResponse.Type;
export type PlannerResponse = typeof PlannerResponse.Type;
export type WorkResponse = typeof WorkResponse.Type;
export type PlanWriteResult = typeof PlanWriteResult.Type;
export type PlanStep = typeof PlanStep.Type;
export type Plan = typeof Plan.Type;
export type PlanWrite = typeof PlanWrite.Type;
export type PlanResponse = typeof PlanResponse.Type;
export type StepStatus = typeof StepStatus.Type;
export type RecordedStep = typeof RecordedStep.Type;
export type RecordedPlan = typeof RecordedPlan.Type;
export type PlanFile = typeof PlanFile.Type;
export type QuestionEntry = typeof QuestionEntry.Type;
export type SkipCondition = typeof SkipCondition.Type;
export type QuestionList = typeof QuestionList.Type;
export type QuestionListResponse = typeof QuestionListResponse.Type;
export type ClarificationTurn = typeof ClarificationTurn.Type;
export type ClarificationReply = typeof ClarificationReply.Type;
export type Element = typeof Element.Type;
export type Entry = typeof Entry.Type;
export type Column = typeof Column.Type;
export type ArguedColumn = typeof ArguedColumn.Type;
export type UnclearColumn = typeof UnclearColumn.Type;
export type DecisionAnalysis = typeof DecisionAnalysis.Type;
export type DecisionResponse = typeof DecisionResponse.Type;
export type DecisionApplied = typeof DecisionApplied.Type;
export type ExecReport = typeof ExecReport.Type;
export type ExecOutcome = typeof ExecOutcome.Type;
/**
 * One execution call that ended with work left and nothing for the user to decide (issue #154, decision Q2): the run
 * continues the phase's session without asking. Never a phase's outcome, so it is never recorded or decoded.
 */
export type ExecContinuation = Readonly<{ status: "continuing"; summary: string; remainingWork: string; checks: ReadonlyArray<StepCheckRun>; testFirst: ReadonlyArray<StepTestFirst> }>;
/**
 * An execution call whose Claude Code process ended by a signal or a nonzero exit code on its last attempt, its retries
 * used up (issue #157): `attempts` the attempts made, `fault` the SDK's text. Like a continuation never a phase's
 * outcome, so it is never recorded or decoded: src/run.ts turns it into an aborted outcome that states the steps.
 */
export type ExecProcessEnded = Readonly<{ status: "processEnded"; end: ProcessEnd; attempts: number; fault: string }>;
/** The outcome of one execution call: a phase's outcome, a continuation (issue #154), or a process ending (issue #157). */
export type ExecCallOutcome = ExecOutcome | ExecContinuation | ExecProcessEnded;
export type LogEntry = typeof LogEntry.Type;
export type ReviewEntry = typeof ReviewEntry.Type;
export type Config = typeof Config.Type;
export type QuestionsFile = typeof QuestionsFile.Type;
export type UsageRecord = typeof UsageRecord.Type;
export type ClaudeCallFailedUsage = typeof ClaudeCallFailedUsage.Type;

/** The first problem of a failed decode: the field path (`a.b[0]`, or "" at the root) and the message. */
export const firstIssue = (error: Schema.SchemaError): { path: string; message: string } => {
  const { issues } = formatIssue(error.issue);
  const first = issues[0];
  // A segment is a key, or an object that carries the key (Standard Schema's PathSegment).
  const keys = Array.from(first?.path ?? [], (segment) => (typeof segment === "object" && segment !== null ? segment.key : segment));
  const path = keys.map((key, i) => (typeof key === "number" ? `[${key}]` : i === 0 ? String(key) : `.${String(key)}`)).join("");
  return { path, message: first?.message ?? error.message };
};
const formatIssue = SchemaIssue.makeFormatterStandardSchemaV1({ leafHook: SchemaIssue.defaultLeafHook });

export const defaultConfig: Config = {
  ignorePaths: [],
  maxRounds: 5,
  maxIdleRounds: 2,
  maxTransportRetries: 3,
  transportRetryDelaySeconds: 5,
  maxTrackerRetries: 5,
  trackerRetryDelaySeconds: 15,
  costWarningUsd: 5,
  reviewTurnInputLimit: 500_000,
  reviewer: { agent: "codex" },
  fallbackReviewer: null,
  suiteTimeoutMinutes: 40,
  answerTimeoutSeconds: 120,
  countMinor: true,
  execPermissionMode: "auto",
  claudeModel: null,
  codexModel: null,
  tracker: null,
  terms: "onRequest",
  checkCommands: [],
  suiteCommand: null,
  endToEndCommand: null,
};
