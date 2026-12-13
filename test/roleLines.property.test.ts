// Issue #280: the lines of reviews, phases and outcomes, the clarification's and the round records' headings say the
// implementer and the reviewer; an agent is named only in a clause after its role (sessions, a process ending).
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { roleAndAgent, theRoleAndAgent, type Agent } from "../src/agents.ts";
import * as prompts from "../src/prompts.ts";
import { renderResponse, renderReview } from "../src/render.ts";
import type { PauseOrigin } from "../src/question.ts";
import type { CollectedIssue } from "../src/correctionScope.ts";
import type { IssueId } from "../src/schema.ts";
import { TEST_ROOT } from "./helpers.ts";
import { type ExpectedRole, namesAgentBare, namesRole } from "./roleNamesFixtures.ts";

const free = fc.stringMatching(/^[a-z0-9 ]{0,20}$/).filter((s) => !/codex|claude/i.test(s));
const n = fc.integer({ min: 1, max: 9 });
type Sample = Readonly<{ text: string; role: ExpectedRole; agent: Agent | null }>;
type Row = Readonly<{ name: string; arb: fc.Arbitrary<Sample> }>;
const row = <T,>(name: string, gen: fc.Arbitrary<T>, f: (x: T) => string, role: ExpectedRole, agent: Agent | null = null): Row => ({ name, arb: gen.map((x) => ({ text: f(x), role, agent })) });
const issueOf = (id: string): CollectedIssue => ({ id: id as IssueId, round: 1, scope: "records", made: null, withoutReview: false });
const origins: readonly [PauseOrigin, ExpectedRole][] = [
  [{ pause: "reraised", id: "P1-R1-1" }, "implementer"],
  [{ pause: "disputedSelfCorrection", id: "P1-R1-1" }, "implementer"],
];

const pauseSubjects: readonly [PauseOrigin, ExpectedRole][] = [
  [{ pause: "reraised", id: "P1-R1-1" }, "implementer"],
  [{ pause: "secondClarification", id: "P1-R1-1" }, "none"],
  [{ pause: "disputedSelfCorrection", id: "P1-R1-1" }, "implementer"],
  [{ pause: "reversal", id: "P1-R2-1", reverses: "P1-R1-1" }, "none"],
  [{ pause: "repeatedUnderNewId", id: "P1-R2-1", repeats: "P1-R1-1" }, "none"],
  [{ pause: "authorityResolution", id: "P1-R1-1" }, "none"],
  [{ pause: "idle", idle: 2 }, "none"],
];

const rows: readonly Row[] = [
  row("cycleReviewLine", fc.tuple(free, n), ([h, k]) => prompts.cycleReviewLine(h, k), "reviewer"),
  row("cycleReviewLine check", fc.tuple(free, n), ([h, k]) => prompts.cycleReviewLine(h, k, "check"), "reviewer"),
  row("cycleResponseLine", fc.tuple(free, n), ([h, k]) => prompts.cycleResponseLine(h, k), "implementer"),
  row("cycleCountsLines", free, (h) => prompts.cycleCountsLines(h, [1, 2], [1, null]).join("\n"), "implementer"),
  row("questionListLine", fc.constant(0), () => prompts.questionListLine, "implementer"),
  row("implementationBeganLine", free, (l) => prompts.implementationBeganLine(l, "auto"), "implementer"),
  row("sessionsLine refinement", free, (id) => prompts.sessionsLine(TEST_ROOT, "refinement", id), "implementer", "claude"),
  row("sessionsLine implementation", fc.constant(0), () => prompts.sessionsLine(TEST_ROOT, "implementation", null), "implementer", "claude"),
  row("planningBeganLine first", free, (l) => prompts.planningBeganLine(l, true), "implementer"),
  row("planningBeganLine revision", free, (l) => prompts.planningBeganLine(l, false), "implementer"),
  row("workReviewBeganLine", free, (l) => prompts.workReviewBeganLine(l), "reviewer"),
  row("taskFinishedLine", n, (k) => prompts.taskFinishedLine(k), "implementer"),
  row("IMPLEMENTATION_STOPPED_LINE", fc.constant(0), () => prompts.IMPLEMENTATION_STOPPED_LINE, "implementer"),
  row("termsLine", fc.constant(0), () => prompts.termsLine, "implementer"),
  row("termsChoiceLine checked", fc.constant(0), () => prompts.termsChoiceLine("checked"), "both"),
  row("termsChoiceLine unchecked", fc.constant(0), () => prompts.termsChoiceLine("unchecked"), "both"),
  row("termsChoiceLine onRequest", fc.constant(0), () => prompts.termsChoiceLine("onRequest"), "none"),
  row("termsRequestedLine", n, (k) => prompts.termsRequestedLine(k), "implementer"),
  row("NOTHING_TO_SETTLE", fc.constant(0), () => prompts.NOTHING_TO_SETTLE, "both"),
  row("questionReadingLine", fc.constant(0), () => prompts.questionReadingLine, "reviewer"),
  row("unnecessaryLine", fc.tuple(free, free), ([i, r]) => prompts.unnecessaryLine(i, r), "implementer"),
  row("unexplainedChangeLine", fc.tuple(free, free, n), ([f, h, r]) => prompts.unexplainedChangeLine({ fileLabel: f, heading: h, round: r, added: 1, removed: 2 }), "both"),
  ...origins.map(([o, role]) => row(`pauseSubject ${o.pause}`, fc.constant(0), () => prompts.pauseSubject(o), role)),
  ...origins.map(([o]) => row(`unmarkedDisputeLine ${o.pause}`, free, (h) => prompts.unmarkedDisputeLine(o, h), "both")),
  ...origins.map(([o]) => row(`noWorkEffectDisputeLine ${o.pause}`, fc.tuple(free, free, free), ([h, a, b]) => prompts.noWorkEffectDisputeLine(o, h, a, b), "both")),
  ...origins.map(([o]) => row(`disputeBesideLine ${o.pause}`, free, (h) => prompts.disputeBesideLine(o, h), "both")),
  row("recordSubject planner", free, (q) => prompts.recordSubject({ kind: "planner", heading: "Planning" }, q), "implementer"),
  row("recordSubject relayed", free, (q) => prompts.recordSubject({ kind: "relayed" }, q), "implementer"),
  row("investigationLine", free, (h) => prompts.investigationLine(h, ["P1-R1-1"], "review"), "both"),
  row("resolutionAgreedLine", fc.tuple(free, free), ([h, t]) => prompts.resolutionAgreedLine(h, "P1-R1-1", t), "both"),
  row("recordsAmendedLine", free, (h) => prompts.recordsAmendedLine(h, 1, [issueOf("W1-R1-1")]), "implementer"),
  row("correctingInPlaceLine", free, (h) => prompts.correctingInPlaceLine(h, 1, [issueOf("W1-R1-1")]), "implementer"),
  row("roundInvalidParts", fc.constant(0), () => prompts.roundInvalidParts({ duplicateIssues: ["A"], missing: ["B"], duplicateDispositions: ["C"], unknownDispositions: ["D"], emptyIds: [], collidingIds: [], blankEffects: [], blankPositions: [] }).join(" "), "both"),
  row("suiteFailedLine", free, (l) => prompts.suiteFailedLine(l, "npm test", { kind: "exit", code: 1 }, "suite-1.log", []), "implementer"),
  row("uncommittedLine", free, (l) => prompts.uncommittedLine(l, ["a.txt"], []), "implementer"),
  row("execStopRevisionLine", free, (l) => prompts.execStopRevisionLine(l, "blocked"), "implementer"),
  row("backgroundKilledText", free, (c) => prompts.backgroundKilledText([c]), "implementer"),
  row("backgroundWaitLine", free, (c) => prompts.backgroundWaitLine([c]), "implementer"),
  row("backgroundStillRunningLine", free, (c) => prompts.backgroundStillRunningLine([c]), "implementer"),
  row("continuingLine", fc.tuple(free, free), ([l, r]) => prompts.continuingLine(l, r), "implementer"),
  row("unchangedLine", free, (f) => prompts.unchangedLine(f, 1, ["A"], false), "implementer"),
  row("SUMMARY_WRITTEN_HEADING", fc.constant(0), () => prompts.SUMMARY_WRITTEN_HEADING, "implementer"),
  row("verdictGivenLine", free, (l) => prompts.verdictGivenLine(l), "both"),
  row("verdictStandsLine", n, (k) => prompts.verdictStandsLine(k), "reviewer"),
  row("verdictWithdrawnLine", n, (k) => prompts.verdictWithdrawnLine(k), "both"),
  row("verdictInvalidText", fc.constantFrom("blankMissing" as const, "questionsAsked" as const), (p) => prompts.verdictInvalidText(p), "implementer"),
  row("disputeSettledWithoutYouLine", fc.tuple(free, free, free), ([h, a, b]) => prompts.disputeSettledWithoutYouLine(h, a, b), "both"),
  row("PREPARED_QUESTION_NOTE", fc.constant(0), () => prompts.PREPARED_QUESTION_NOTE, "reviewer"),
  row("PREPARED_TERMS_CHOICE_LINE", fc.constant(0), () => prompts.PREPARED_TERMS_CHOICE_LINE, "reviewer"),
  row("correctionDroppedText", free, (p) => prompts.correctionDroppedText([{ kind: "passageNotInReply", id: "A", passage: p }]), "implementer"),
  row("updateBeganLine", free, (i) => prompts.updateBeganLine(i), "reviewer"),
  row("updateAmendedLine", n, (k) => prompts.updateAmendedLine(k, k), "both"),
  row("updateObsoleteLine", free, (r) => prompts.updateObsoleteLine(r), "both"),
  row("processEndedQuestion", n, (k) => prompts.processEndedQuestion({ kind: "exit", code: 1 }, k), "implementer", "claude"),
  row("earlierPlanTakenLine", fc.constant(0), () => prompts.earlierPlanTakenLine(TEST_ROOT), "both"),
  row("changeByPathLine", fc.tuple(n, free), ([k, p]) => prompts.changeByPathLine(k, 1, p, "x"), "implementer"),
  row("reviewConvergedMarkdown", fc.tuple(free, n), ([h, k]) => prompts.reviewConvergedMarkdown(h, k, "plan.json"), "reviewer"),
  // S15 (W1-R1-3-8): the send-back halts, a refused issue update and every pause's subject.
  row("notRefinedStoppedText noTracker", free, (m) => prompts.notRefinedStoppedText(null, "noTracker", m), "both"),
  row("notRefinedStoppedText refinementAskedNothing", fc.tuple(n, free), ([k, m]) => prompts.notRefinedStoppedText(String(k), "refinementAskedNothing", m), "reviewer"),
  row("passageMissingText", fc.constantFrom(...prompts.ISSUE_TEXT_PROBLEM_KINDS), (kind) => prompts.passageMissingText([{ kind, subject: "the title" }]), "implementer"),
  ...pauseSubjects.map(([p, role]) => row(`pauseSubject ${p.pause}`, fc.constant(0), () => prompts.pauseSubject(p), role)),
];

test("each review, phase and outcome line says the implementer and the reviewer, no agent bare", () => {
  for (const r of rows)
    fc.assert(
      fc.property(r.arb, ({ text, role, agent }) => {
        assert.ok(namesRole(text, role), `${r.name}: no ${role} in ${text}`);
        assert.ok(!namesAgentBare(text), `${r.name}: an agent stands bare in ${text}`);
        if (agent !== null) assert.ok(text.includes(roleAndAgent(agent)) || text.includes(theRoleAndAgent(agent)), `${r.name}: ${text}`);
      }),
      { numRuns: 20 },
    );
});

test("the round records are headed by the reviewer and the implementer", () => {
  const review = { issues: [{ id: "A", severity: "major" as const, location: "l", problem: "p", evidence: "e", concern: "c", remedy: "r" }] };
  const response = { dispositions: [{ id: "A", action: "accepted" as const, rationale: "r", duplicate_of: "", reverses: "", concern: "c", remedy: "r", resolution: null }], self_corrections: [], reviewer_feedback: "", questions_for_user: [] };
  assert.ok(renderReview(review).startsWith("### Reviewer\n"), renderReview(review));
  assert.ok(renderResponse(response).startsWith("### Implementer\n"), renderResponse(response));
});

// Code review 2 (W2-R5-3-1): a settled dispute's line goes on in lower case after its semicolon, the role a phrase
// inside the sentence and no longer the proper noun the capital was written for.
test("lower case after a semicolon in the settled-dispute lines", () => {
  fc.assert(
    fc.property(fc.constantFrom(...pauseSubjects.map(([o]) => o)), free, free, free, (origin, heading, reviewer, planner) => {
      for (const line of [prompts.unmarkedDisputeLine(origin, heading), prompts.noWorkEffectDisputeLine(origin, heading, reviewer, planner)]) {
        const subject = prompts.pauseSubject(origin);
        const after = line.slice(line.indexOf(subject) + subject.length);
        assert.doesNotMatch(after, /; [A-Z]/, line);
      }
    }),
  );
});
