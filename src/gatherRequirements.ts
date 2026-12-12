// Gather Requirements: the question list, its review, the terms, the clarification (src/conversation.ts), and the review of its result.

import { ROLE_DISPLAY } from "./agents.ts";
import { saveOptionFigures } from "./offer.ts";
import { Effect } from "effect";
import type { RunError } from "./errors.ts";
import { firstClarification, type TermsOffer } from "./conversation.ts";
import * as prompts from "./prompts.ts";
import { type LoopEnd, planningCall, reviewLoop, showDocument } from "./review.ts";
import { renderQuestions, renderTerms } from "./render.ts";
import * as S from "./schema.ts";
import { Planner, type Services, Store, Ui } from "./services.ts";
import { questionListValidation, questionReadingSubject, questionSubject, requirementsSubject, saveTerms, termsSubject, termsValidation, writeQuestions } from "./subjects.ts";
import type { QuestionsFile, TermsMode } from "./schema.ts";

/**
 * The explanations of the agreed questions' terms (S17, decision Q8): a fresh session writes them after the question
 * review has converged, against the final wording, and, where `reviewed`, answers Codex's review of them in the same
 * session. Issue #142: without the review (the choice unchecked) the program's own validation and its repair turn stay.
 */
const explainTerms = (task: string, agreed: QuestionsFile["questions"], reviewed: boolean): Effect.Effect<void, RunError, Services> =>
  Effect.gen(function* () {
    const store = yield* Store;
    const ui = yield* Ui;
    const planner = yield* (yield* Planner).fresh;
    yield* Effect.gen(function* () {
      yield* ui.notify({ _tag: "TermsBegan" });
      yield* ui.say(prompts.termsLine);
      const written = yield* planningCall(prompts.termsPrompt(store.root, task), S.TermsWrite, "planning", "records", termsValidation<S.TermsWrite>(agreed));
      yield* saveTerms(written.output.entries);
      yield* saveOptionFigures(written.output.entries.flatMap((e) => e.proposed_answers), "the terms");
      yield* store.converse(`## Explanations of terms proposed by ${ROLE_DISPLAY.implementer.phrase}\n\n${yield* Effect.fromResult(renderTerms(written.output.entries, "link"))}\n`);
      // Issue #86: reviewed terms are shown by their loop before its first review; unchecked ones when written.
      yield* reviewed ? reviewLoop(termsSubject(agreed)) : showDocument(termsSubject(agreed));
    }).pipe(Effect.provideService(Planner, planner));
  });

/** Issue #142: the terms before the first question, as the run's choice has them. */
const termsBeforeClarification = (task: string, agreed: QuestionsFile["questions"], terms: TermsMode): Effect.Effect<void, RunError, Services> => {
  switch (terms) {
    case "checked":
      return explainTerms(task, agreed, true);
    case "unchecked":
      return explainTerms(task, agreed, false);
    case "onRequest":
      return Effect.void;
  }
};

/**
 * Issue #131: the part of the question phase that needs no one (steps 1 to 3): the question list, its review, the agreed
 * list recorded, and, where it is not empty, its terms as the choice has them. Returns the agreed list. An unattended
 * preparation runs it alone; a refinement run runs it unless a current preparation supplies its result.
 */
export const prepareQuestionList = (task: string, terms: TermsMode): Effect.Effect<QuestionsFile["questions"], RunError, Services> =>
  Effect.gen(function* () {
    const store = yield* Store;
    const ui = yield* Ui;
    yield* ui.say(prompts.questionListLine);
    const generated = yield* planningCall(prompts.questionListPrompt(task), S.QuestionList, "planning", "records", questionListValidation());
    yield* writeQuestions(task, generated.output);
    yield* saveOptionFigures(generated.output.questions.flatMap((q) => q.proposed_answers), "the question list");
    yield* store.converse(`## Question list proposed by ${ROLE_DISPLAY.implementer.phrase}\n\n${renderQuestions(generated.output, "link")}\n`);

    const reviewed = yield* reviewLoop(questionSubject(task));
    // Issue #166 (requirements Q2): once the review ended with no counted issue, Codex reads each question's last
    // sentence on its own, once, before the list is recorded as agreed and its terms are written.
    if (reviewed.result === "converged" && (yield* store.loadQuestions()).questions.length > 0) {
      yield* ui.say(prompts.questionReadingLine);
      yield* store.converse(`${prompts.questionReadingLine}\n\n`);
      yield* reviewLoop(questionReadingSubject(task));
    }

    const agreed = (yield* store.loadQuestions()).questions;
    yield* saveOptionFigures(agreed.flatMap((q) => q.proposed_answers), "the agreed question list");
    yield* store.converse(`## Agreed question list\n\n${renderQuestions({ questions: agreed }, "link")}\n`);
    // Issue #205: the agreed list is known, before any terms, so the rail shows "You Decide" only where it is not empty.
    yield* ui.notify({ _tag: "QuestionsAgreed", count: agreed.length });
    // S17 (issue #36, Q8): the explanations of the terms, written against the converged list, reviewed in their own loop.
    if (agreed.length > 0) yield* termsBeforeClarification(task, agreed, terms);
    return agreed;
  });

/**
 * Issue #131: the part of the question phase that is nothing but the developer (step 4): the clarification of the agreed
 * list and the review of its result, or, for an empty list, requirements.md with no question.
 */
/** Issue #243: returns the requirements review's end, or null where none ran (an empty list), which a later review of them continues. */
export const askAgreed = (task: string, agreed: QuestionsFile["questions"], termsOffer: TermsOffer): Effect.Effect<LoopEnd | null, RunError, Services> =>
  Effect.gen(function* () {
    const store = yield* Store;
    const ui = yield* Ui;
    // Issue #83 (the developer's instruction of 4 Oct 2026): an empty agreed list is no reason to pause; planning starts.
    if (agreed.length === 0) {
      yield* store.writeRequirements(`# Requirements\n\n## Task\n\n${task}\n\nNo question was needed.\n`);
      // Issue #86: requirements.md is shown when written; no review loop shows it, since none follows.
      yield* showDocument(requirementsSubject());
      yield* store.converse("Planning starts without a conversation: no question was needed.\n\n");
      yield* ui.notify({ _tag: "PhaseEnded", phase: { kind: "questions" }, result: "no conversation" });
      return null;
    }
    yield* ui.say(`\nThe agreed list contains ${agreed.length} question(s).`);
    yield* firstClarification(agreed.map((q) => q.id), termsOffer);

    const reviewed = yield* reviewLoop(requirementsSubject());
    yield* ui.notify({ _tag: "PhaseEnded", phase: { kind: "questions" }, result: reviewed.result });
    return reviewed;
  });

/** Runs before planning phase 1 and ends with requirements.md written. */
export const questionPhase = (task: string, terms: TermsMode): Effect.Effect<LoopEnd | null, RunError, Services> =>
  Effect.gen(function* () {
    const store = yield* Store;
    const ui = yield* Ui;

    yield* ui.notify({ _tag: "PhaseBegan", phase: { kind: "questions" } });
    yield* store.converse(`${prompts.termsChoiceLine(terms)}\n\n`);
    yield* ui.say(prompts.termsChoiceLine(terms));
    const agreed = yield* prepareQuestionList(task, terms);
    return yield* askAgreed(task, agreed, terms === "onRequest" ? { kind: "onRequest", task } : { kind: "never" });
  });
