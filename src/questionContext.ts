// The context call (S9, decision Q1): a fresh Claude Code session, which may read the project and change nothing, writes the context paragraph and the terms of a
// question the program composed itself, under the rules of every question; a reply that breaks them gets the repair
// turns of behaviour 10, and a call that cannot be made or repaired leaves the program's own paragraph (S10, G-R1-1).

import { Effect, Result } from "effect";
import { QuestionInvalid, type RunError } from "./errors.ts";
import { type ContextRequest, contextFallbackNote, contextPrompt, isDisputedPause, namesAgent, type QuestionProblem, questionRepairPrompt } from "./prompts.ts";
import { describe } from "./errors.ts";
import { piecesText, type ValueToken, valueTokensOf } from "./pieces.ts";
import { changedFigures, type ContextWritten, questionProblems, type SuppliedRef, suppliedOf } from "./question.ts";
import { planningCall, type Validation } from "./review.ts";
import * as S from "./schema.ts";
import { type Decider, Planner, type RunConfig, type RunKind, Store, type Ui } from "./services.ts";

/** The code pieces with a ref that the program supplied in its request (the names of a tool's settings it explains, S55), each with its part (P5-R1-1). */
const suppliedRefs = (request: ContextRequest): readonly SuppliedRef[] => suppliedOf({ context: [], history: [], question: request.question, explanations: [], options: request.options, details: request.details });

/** The values of the request and of the reply agree position by position, in kind, text and ref exactly (W1-R1-1, W4-R1-1, S32). */
const sameValues = (asked: readonly ValueToken[], replied: readonly ValueToken[]): boolean =>
  asked.length === replied.length && asked.every((a, i) => a.kind === replied[i].kind && a.text === replied[i].text && a.ref === replied[i].ref);
/**
 * The supplied references the reply does not keep (S32): in each part, each supplied text and ref must stand there as
 * often as the request has it there, so that one occurrence cannot stand in for another. One problem per text and ref.
 */
const droppedRefs = (supplied: readonly SuppliedRef[], shown: readonly SuppliedRef[]): readonly QuestionProblem[] => {
  const key = (s: SuppliedRef) => JSON.stringify([s.part, s.piece.text, s.piece.ref]);
  const count = (list: readonly SuppliedRef[], k: string) => list.filter((s) => key(s) === k).length;
  return supplied
    .filter((s, i) => supplied.findIndex((t) => key(t) === key(s)) === i)
    .filter((s) => count(shown, key(s)) < count(supplied, key(s)))
    .map((s) => ({ kind: "suppliedRefDropped" as const, subject: s.piece.text }));
};

/**
 * The reply of a context call (S9; decisions G-R1-1 and F1): the whole question under the rules of every question and the
 * data clauses of its format, the program's supplied references the one exception to "no ref on a code piece"; the
 * options neither added, removed nor reordered; every literal value of the details kept exactly, in order; and every
 * supplied reference kept (KEEP_SUPPLIED_REFS).
 */
export const contextValidation =
  (request: ContextRequest): Validation<S.QuestionContext> =>
  (reply) => {
    const supplied = suppliedRefs(request);
    const shown = suppliedOf({ context: reply.context, history: reply.history, question: reply.question, explanations: reply.explanations, options: reply.options, details: reply.details });
    const problems: readonly QuestionProblem[] = [
      ...questionProblems({ context: reply.context, history: reply.history, question: reply.question, explanations: reply.explanations, options: reply.options, details: reply.details }, supplied),
      ...(reply.options.length === request.options.length ? [] : [{ kind: "optionsChanged" as const, subject: "" }]),
      // W1-R1-1: every value, code or phrase, kept in its kind and its order, none added; W4-R1-1: each code value's ref kept on its occurrence.
      ...(sameValues(valueTokensOf(request.details), valueTokensOf(reply.details)) ? [] : [{ kind: "literalChanged" as const, subject: "" }]),
      ...droppedRefs(supplied, shown),
      // Issue #98: every option's picture kept exactly, in its position (KEEP_FIGURES).
      ...changedFigures(request.options, reply.options),
      // Issue #159: a disputed pause's labels name the outcome, never an agent.
      ...(isDisputedPause(request.origin) ? reply.options.map((o) => piecesText(o.label)).filter(namesAgent).map((subject) => ({ kind: "agentInLabel" as const, subject })) : []),
    ];
    if (problems.length === 0) return Result.succeed({ value: reply, notes: [] });
    const questions = [{ where: "the question", problems }];
    return Result.fail({ error: new QuestionInvalid({ questions }), repair: questionRepairPrompt(questions), budget: "shared" });
  };

/**
 * The program's own context (S10), the request's fallback (issue #156, W1-R1-1: the draft's own, so a marked pause keeps
 * its), marked as the program's; its question, options, details and explanations stand, and the request's history, the
 * draft's own (issue #181, P2-R1-1).
 */
export const programWritten = (request: ContextRequest): ContextWritten => ({ context: { blocks: request.fallback, by: "program" }, history: request.history, explanations: request.explanations });

/**
 * Writes a question's context in a fresh session, which may read the project and change nothing (S33): the agent's
 * paragraph and terms, or, when the call fails for any reason but the user's stop, a change the guards find, or a session
 * too long for Claude Code to accept (issue #122), the program's paragraph with a note in conversation.md, so that the question always reaches the user.
 */
export const writeContext = (task: string, request: ContextRequest): Effect.Effect<ContextWritten, RunError, Store | Planner | Decider | Ui | RunConfig | RunKind> =>
  Effect.gen(function* () {
    const planner = yield* (yield* Planner).fresh;
    // S33: it may read the project and change nothing; the project and the guarded records are compared after the call.
    const written = yield* planningCall(contextPrompt(task, request), S.QuestionContext, "context", "readProject", contextValidation(request)).pipe(Effect.provideService(Planner, planner));
    const reply = written.output;
    return { context: { blocks: reply.context, by: "agent" as const }, history: reply.history, explanations: reply.explanations, question: reply.question, options: reply.options, details: reply.details };
  }).pipe(
    Effect.catch((error: RunError): Effect.Effect<ContextWritten, RunError, Store> =>
      error._tag === "UserStopped" || error._tag === "Interrupted" || error._tag === "ProjectChanged" || error._tag === "RecordsChanged" || error._tag === "ClaudeSessionTooLong"
        ? Effect.fail(error)
        : Effect.gen(function* () {
            yield* (yield* Store).converse(contextFallbackNote(describe(error)));
            return programWritten(request);
          }),
    ),
  );
