// The schemas that prototypes/proto-schema.ts sends, transcribed field by field from src/schema.ts (the prototype
// imports nothing from src/). Free of side effects, so that test/jsonSchema.test.ts can check that they generate what
// the program sends (P1-R1-2 of the task of issues #35 and #37): a stale copy would prove another shape.

import { Schema } from "effect";

// Transcribed field by field from src/schemas.ts.
const Str = Schema.String;
const Strings = Schema.Array(Schema.String);
// Issue #38: each agent's position, its concern apart from its remedy, and Claude Code's resolution of both concerns.
const Resolution = Schema.NullOr(Schema.Struct({ text: Str, changes: Strings }));
const Issue = Schema.Struct({ id: Str, severity: Schema.Literals(["blocking", "major", "minor"]), location: Str, problem: Str, evidence: Str, concern: Str, remedy: Str });
const Disposition = Schema.Struct({
  id: Str,
  action: Schema.Literals(["accepted", "partially_accepted", "rejected", "no_change_needed", "clarification_requested"]),
  rationale: Str,
  duplicate_of: Str,
  reverses: Str,
  concern: Str,
  remedy: Str,
  resolution: Resolution,
});
// Issue #156: Claude Code's mark, in the question list's and the terms' responses only.
const MarkedDisposition = Schema.Struct({ ...Disposition.fields, task_dispute: Schema.Boolean });
// Issue #183: each agent's statement of a disputed point's effect on the work, in the plan's and the work's reviews and responses.
const WorkEffect = Schema.Union([Schema.Struct({ kind: Schema.Literal("none") }), Schema.Struct({ kind: Schema.Literal("differs"), difference: Str })]);
const EffectIssue = Schema.Struct({ ...Issue.fields, work_effect: WorkEffect });
const EffectDisposition = Schema.Struct({ ...Disposition.fields, work_effect: WorkEffect });
// Issue #267: the code review's issues and dispositions state where an accepted correction lands.
const CorrectionScope = Schema.Literals(["work", "records", "trivial"]);
const WorkIssue = Schema.Struct({ ...EffectIssue.fields, correction_scope: CorrectionScope });
const WorkDisposition = Schema.Struct({ ...EffectDisposition.fields, correction_scope: CorrectionScope });
const SelfCorrection = Schema.Struct({ id: Str, new_action: Schema.Literals(["accepted", "rejected", "plan_error"]), explanation: Str, concern: Str, remedy: Str, resolution: Resolution });
// Issue #36 (30 Sep 2026): a question's text is blocks and pieces, and its explanations a list the pieces refer to.
const Piece = Schema.Struct({ text: Str, ref: Str, code: Schema.Boolean });
const Pieces = Schema.Array(Piece);
const Explanation = Schema.Struct({ id: Str, term: Str, senses: Schema.Array(Str) });
const Block = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("paragraph"), pieces: Pieces }),
  Schema.Struct({ kind: Schema.Literal("list"), items: Schema.Array(Schema.Struct({ level: Schema.Int, pieces: Pieces })) }),
  Schema.Struct({ kind: Schema.Literal("code"), text: Str }),
]);
const Blocks = Schema.Array(Block);
// Issue #98: an option's picture, null or its SVG markup and its alternative text.
const PieceOption = Schema.Struct({ label: Pieces, description: Pieces, figure: Schema.NullOr(Schema.Struct({ svg: Str, alt: Str })) });
const UserQuestion = Schema.Struct({ context: Blocks, history: Blocks, question: Pieces, explanations: Schema.Array(Explanation), options: Schema.Array(PieceOption) });
// Issue #296: the draft of an amendment of a rule.
const AmendmentDraft = Schema.Struct({
  rule: Schema.Union([Schema.Struct({ kind: Schema.Literal("existing"), name: Str, amended_wording: Str }), Schema.Struct({ kind: Schema.Literal("none"), new_rule: Str })]),
  reason: Str,
  decided_behaviors: Schema.Array(Str),
});
const plannerFields = { dispositions: Schema.Array(Disposition), self_corrections: Schema.Array(SelfCorrection), reviewer_feedback: Str, questions_for_user: Schema.Array(UserQuestion) };
const markedFields = { ...plannerFields, dispositions: Schema.Array(MarkedDisposition) };
const effectFields = { ...plannerFields, dispositions: Schema.Array(EffectDisposition) };
/** Issue #232: per accepted issue, the passages of the returned file that carry its correction. */
const correctionPassages = { correction_passages: Schema.Array(Schema.Struct({ id: Str, passages: Strings })) };
const QuestionEntry = Schema.Struct({
  id: Str,
  context: Blocks,
  history: Blocks,
  question: Pieces,
  reason: Blocks,
  proposed_answers: Schema.Array(PieceOption),
  default_answer: Str,
  // Issue #99 (6 Oct 2026): the answer of another entry that makes this question unnecessary, or null.
  skip_if: Schema.NullOr(Schema.Struct({ question: Str, answer: Str })),
});
const TermsEntry = Schema.Struct({ id: Str, explanations: Schema.Array(Explanation), context: Blocks, history: Blocks, question: Pieces, reason: Blocks, proposed_answers: Schema.Array(PieceOption) });

// Decision support (28 Sep 2026): the representation of docs/decision-making.md, recursive through Schema.suspend.
type Argument = { readonly id: string; readonly text: string; readonly equivalent_to: string; readonly replies: readonly Argument[] };
const Argument: Schema.Codec<Argument> = Schema.Struct({ id: Str, text: Str, equivalent_to: Str, replies: Schema.Array(Schema.suspend((): Schema.Codec<Argument> => Argument)) });
const Element = Schema.Struct({ text: Str, counterarguments: Schema.Array(Argument) });
const Entry = Schema.Struct({
  id: Str,
  title: Str,
  comparative_condition: Element,
  starting_cause: Element,
  intermediate_steps: Element,
  threshold: Element,
  effect_on_persons: Element,
  reason_the_effect_matters: Element,
  extent: Schema.Struct({ per_person: Element, persons_affected: Element, likelihood: Element, timing: Element }),
});
const DecisionAnalysis = Schema.Struct({
  decision: Str,
  // Issue #35 (Q8): a column is argued, or unclear with a statement of what is unclear.
  columns: Schema.Array(
    Schema.Union([
      Schema.Struct({ kind: Schema.Literal("argued"), option: Str, advantages: Schema.Array(Entry), disadvantages: Schema.Array(Entry) }),
      Schema.Struct({ kind: Schema.Literal("unclear"), option: Str, unclear: Str }),
    ]),
  ),
  recommendation: Schema.Struct({ option: Str, reason: Str }),
});
// Issue #6 (28 Sep 2026): the plan as data. Every call that creates or changes the plan returns it whole.
const PlanStep = Schema.Struct({ id: Str, number: Schema.Int, label: Str, text: Str });
const Plan = Schema.Struct({ stages: Schema.Array(Schema.Struct({ number: Schema.Int, title: Str, steps: Schema.Array(PlanStep) })) });
const IssueText = Schema.Struct({ title: Str, text: Str });
const UpdateOutcome = Schema.Union([Schema.Struct({ kind: Schema.Literal("current") }), Schema.Struct({ kind: Schema.Literal("obsolete"), reason: Str })]);
/** The recursive schemas: their strict variant cannot exist (a cycle of $ref cannot be inlined), so only raw is sent. */
export const RECURSIVE = new Set(["decisionAnalysis", "decisionResponse", "decisionApplied"]);

export const protoSchemas: Record<string, Schema.Top> = {
  review: Schema.Struct({ issues: Schema.Array(Issue) }),
  effectReview: Schema.Struct({ issues: Schema.Array(EffectIssue) }),
  workReview: Schema.Struct({ issues: Schema.Array(WorkIssue) }),
  workResponse: Schema.Struct({ ...effectFields, dispositions: Schema.Array(WorkDisposition) }),
  // Issue #267: the amendment of an execution's report by a records-only correction of the code review.
  recordsAmendment: Schema.Struct({ amendments: Schema.Array(Schema.Struct({ id: Str, text: Str })) }),
  // Issue #269: the corrections of a code review made in place, one outcome per correction.
  inPlaceCorrection: Schema.Struct({
    corrections: Schema.Array(Schema.Struct({
      id: Str,
      outcome: Schema.Union([
        Schema.Struct({ kind: Schema.Literal("records"), text: Str }),
        Schema.Struct({ kind: Schema.Literal("trivial"), change: Str, commit: Str }),
        Schema.Struct({ kind: Schema.Literal("notMade"), reason: Str }),
      ]),
    })),
  }),
  plannerResponse: Schema.Struct(plannerFields),
  planWrite: Schema.Struct({ questions_for_user: Schema.Array(UserQuestion) }),
  execReport: Schema.Struct({ status: Schema.Literals(["finished", "continuing", "needs_input", "blocked", "not_refined"]), summary: Str, question: Str, remaining_work: Str, checks: Schema.Array(Schema.Struct({ step: Str, command: Str, seconds: Schema.Finite, selection: Schema.Boolean, counts: Schema.NullOr(Schema.Struct({ passed: Schema.Int, failed: Schema.Int, skipped: Schema.Int })) })), test_first: Schema.Array(Schema.Struct({ step: Str, tests: Schema.Array(Schema.Struct({ test: Str, observed: Str })), refactor: Str })), missing: Str }),
  questionList: Schema.Struct({ questions: Schema.Array(QuestionEntry) }),
  questionListResponse: Schema.Struct({ ...markedFields, ...correctionPassages, questions: Schema.Array(QuestionEntry) }),
  clarificationTurn: Schema.Struct({ message_to_user: Str, current_question: Schema.Struct({ id: Str, context: Blocks, history: Blocks, text: Pieces, explanations: Schema.Array(Explanation), options: Schema.Array(PieceOption) }), asked_ids: Strings, answered_ids: Strings, complete: Schema.Boolean, summary: Str }),
  clarificationReply: Schema.Struct({
    message_to_user: Str,
    follow_ups: Schema.Array(Schema.Struct({ id: Str, context: Blocks, history: Blocks, text: Pieces, explanations: Schema.Array(Explanation), options: Schema.Array(PieceOption) })),
    unnecessary: Schema.Array(Schema.Struct({ id: Str, reason: Str })),
    complete: Schema.Boolean,
    summary: Str,
  }),
  decisionAnalysis: DecisionAnalysis,
  decisionResponse: Schema.Struct({ ...plannerFields, ...correctionPassages, analysis: DecisionAnalysis }),
  decisionApplied: Schema.Struct({ analysis: DecisionAnalysis }),
  planReply: Schema.Struct({ plan: Plan, questions_for_user: Schema.Array(UserQuestion) }),
  planResponse: Schema.Struct({ ...effectFields, ...correctionPassages, plan: Plan }),
  // Issue #186: the first plan's reply (a plan, or the verdict that the item is not refined), the plan after a
  // withdrawn verdict, and the response to a review of the verdict.
  firstPlanReply: Schema.Struct({ reply: Schema.Union([Schema.Struct({ kind: Schema.Literal("plan"), plan: Plan }), Schema.Struct({ kind: Schema.Literal("notRefined"), missing: Str })]) }),
  planOnly: Schema.Struct({ plan: Plan }),
  verdictResponse: Schema.Struct({ ...plannerFields, missing: Str }),
  // Issue #296: the draft of an amendment of a rule, its response to a review and the application of decisions.
  amendmentReply: Schema.Struct({ draft: AmendmentDraft }),
  amendmentResponse: Schema.Struct({ ...plannerFields, draft: AmendmentDraft }),
  amendmentApplied: Schema.Struct({ draft: AmendmentDraft }),
  // S9: the reply of the call that writes the context paragraph of a question the program composes, with the whole
  // question as pieces (issue #36, decisions G-R1-1 and F1).
  questionContext: Schema.Struct({ context: Blocks, history: Blocks, question: Pieces, options: Schema.Array(PieceOption), details: Blocks, explanations: Schema.Array(Explanation) }),
  // S17: the explanations of the agreed questions' terms, each question divided into pieces (issue #36, decision Q1).
  termsWrite: Schema.Struct({ entries: Schema.Array(TermsEntry) }),
  termsResponse: Schema.Struct({ ...markedFields, ...correctionPassages, entries: Schema.Array(TermsEntry) }),
  // Issue #216: Claude Code's response to a check of the issue in Bring Up to Date, and the application of the developer's answers.
  updateResponse: Schema.Struct({ ...markedFields, issue: IssueText, outcome: UpdateOutcome, developer_passages: Strings }),
  // Issue #47: Claude Code's response to a review of the requirements, with the classification of each accepted finding
  // and the amended requirements.md, and the application of the developer's decisions to it.
  requirementsResponse: Schema.Struct({
    ...plannerFields,
    findings: Schema.Array(
      Schema.Union([
        Schema.Struct({ id: Str, kind: Schema.Literal("answered"), source: Str }),
        Schema.Struct({ id: Str, kind: Schema.Literal("corrected") }),
        Schema.Struct({ id: Str, kind: Schema.Literal("unresolved") }),
        Schema.Struct({ id: Str, kind: Schema.Literal("reopened"), changed: Str }),
      ]),
    ),
    requirements: Schema.NullOr(Str),
  }),
  requirementsWrite: Schema.Struct({ requirements: Schema.NullOr(Str) }),
  updateWrite: Schema.Struct({ issue: IssueText, outcome: UpdateOutcome, developer_passages: Strings, decided: Schema.Array(Schema.Struct({ before: Str, after: Str })), questions_for_user: Schema.Array(UserQuestion) }),
};

export type Json = Record<string, any>;

export function protoRaw(s: Schema.Top): Json {
  const doc = Schema.toJsonSchemaDocument(s, { onExcessProperty: "error" });
  const defs = doc.definitions as Json;
  return Object.keys(defs).length > 0 ? { ...(doc.schema as Json), $defs: defs } : (doc.schema as Json);
}

