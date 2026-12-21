import assert from "node:assert/strict";
import { test } from "node:test";
import { countOfKind, describeEvent, foreseenPhases, type Iteration, iterationsOf, phaseName, type UiEvent } from "../src/uiEvents.ts";
import { finished, para, plain, type ReviewStep, scriptedStart, steppingClock, tempRepo, testWiring } from "./helpers.ts";
import { Clock, Effect, Result } from "effect";
import { program } from "../src/program.ts";
import { shownExplanations } from "../src/question.ts";
import * as prompts from "../src/prompts.ts";

const review = { issues: [] };
const response = { dispositions: [], self_corrections: [], reviewer_feedback: "", questions_for_user: [] };
const outcome = { status: "finished" as const, summary: "done", question: "", remainingWork: "", userInput: null, checks: [], testFirst: [] };

// One example of every variant; the `satisfies` makes a missing tag a type error when the union grows.
/** The heading the page shows above the conversation (issue #113), and the same text as a pattern. */
const heading = prompts.clarificationHeading("first");
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const headed = (rest: string) => new RegExp(escapeRegExp(heading) + rest);

const examples: { [K in UiEvent["_tag"]]: [Extract<UiEvent, { _tag: K }>, RegExp] } = {
  PhaseBegan: [{ _tag: "PhaseBegan", phase: { kind: "planning", n: 2 } }, /Planning 2 began/],
  PhaseEnded: [{ _tag: "PhaseEnded", phase: { kind: "questions" }, result: "done" }, /Gather Requirements ended: done/],
  SuiteParts: [{ _tag: "SuiteParts", phase: { kind: "suite", n: 1 }, forecast: false, parts: [{ name: "npm run build", state: { _tag: "NotStarted" } }] }, /^npm run build not started\.$/],
  SuiteCounted: [{ _tag: "SuiteCounted", phase: { kind: "suite", n: 1 }, commands: [{ _tag: "Uncounted", name: "npm run build", outcome: "passed" }] }, /^npm run build succeeded\.$/],
  RoundBegan: [{ _tag: "RoundBegan", subject: { plan: 1 }, round: 3, limit: 10 }, /planning-1, cycle 3$/],
  ReviewReceived: [{ _tag: "ReviewReceived", subject: "questions", round: 1, review, counted: 0 }, /review of question-review, round 1: 0 issues, 0 counted/],
  ResponseReceived: [{ _tag: "ResponseReceived", subject: "requirements", round: 2, response }, /response in requirements-review, round 2/],
  LoopFinished: [{ _tag: "LoopFinished", subject: { plan: 1 }, result: "converged" }, /planning-1 finished: converged/],
  CorrectionsBatched: [{ _tag: "CorrectionsBatched", subject: { work: 1 }, round: 2, reviewed: [], withoutReview: ["W1-R2-1"], outcomeFollows: true }, /^Making corrections in place after cycle 2\.$/],
  CorrectionsMade: [{ _tag: "CorrectionsMade", subject: { work: 1 }, round: 2, made: ["W1-R2-1"], notMade: ["W1-R1-3"] }, /W1-R2-1\. Not made, left for planning: W1-R1-3\.$/],
  ModelNamed: [{ _tag: "ModelNamed", model: { agent: "claude", name: "opus" } }, /^Implementer: Claude Code, opus$/],
  AnalysisProgress: [{ _tag: "AnalysisProgress", decision: 2, question: 7, check: 1 }, /^decision 2, check 1$/],
  PlanWritten: [{ _tag: "PlanWritten", phase: 1, revised: false }, /plan written in phase 1$/],
  ExecutionEnded: [{ _tag: "ExecutionEnded", phase: 1, outcome }, /execution 1 ended: finished/],
  AgentCallStarted: [{ _tag: "AgentCallStarted", agent: "codex", purpose: "review", callId: "codex-1" }, /Reviewer \(Codex\) call started: review/],
  ToolUsed: [{ _tag: "ToolUsed", agent: "claude", tool: "Read", target: "src/run.ts", callId: "claude-1" }, /Implementer \(Claude Code\) used Read src\/run\.ts/],
  AgentCallEnded: [{ _tag: "AgentCallEnded", agent: "claude", ok: false, callId: "claude-1" }, /Implementer \(Claude Code\) call ended: failed/],
  AgentReconnecting: [{ _tag: "AgentReconnecting", agent: "claude", by: "sdk", attempt: 2, of: 10, delayMs: 1500, detail: "status 503", callId: "claude-1" }, /Implementer \(Claude Code\): reconnecting 2 of 10 in 1\.5 s \(status 503\)/],
  TransportRetrying: [{ _tag: "TransportRetrying", wait: 1, agent: "codex", purpose: "review", attempt: 2, of: 3, delaySeconds: 10, fault: "stream disconnected", fromMs: 0, untilMs: 10_000 }, /Reviewer \(Codex\): connection lost, retry 2 of 3 in 10 s \(stream disconnected\)/],
  TransportRecovered: [{ _tag: "TransportRecovered", agent: "claude" }, /Implementer \(Claude Code\): connection restored/],
  // Issue #201: a try for an unreachable network, with no bound.
  NetworkRetrying: [{ _tag: "NetworkRetrying", wait: 1, agent: "claude", purpose: "planning", what: "a planning call", attempt: 2, code: "EAI_AGAIN", delaySeconds: 60, fault: "API Error (EAI_AGAIN)", fromMs: 0, untilMs: 60_000 }, new RegExp(`^${escapeRegExp(prompts.networkRetryLine("claude", "a planning call", "EAI_AGAIN", 2, 60))}$`)],
  // Issue #171: the tracker's repeats.
  TrackerRetrying: [{ _tag: "TrackerRetrying", wait: 1, tracker: "GitHub", what: "reading item 155", attempt: 2, of: 5, delaySeconds: 30, fault: "no answer", fromMs: 0, untilMs: 30_000 }, /^GitHub: request failed while reading item 155, retry 2 of 5 in 30 s \(no answer\)$/],
  TrackerRecovered: [{ _tag: "TrackerRecovered", tracker: "GitHub" }, /^GitHub: request succeeded$/],
  TrackerRateLimitWaiting: [{ _tag: "TrackerRateLimitWaiting", tracker: "GitLab", what: "reading item 130", stated: false, fromMs: 0, untilMs: 60_000, wait: 1 }, /^GitLab refused the request while reading item 130 for its rate limit; it stated no reset, so trying again in 60 seconds\.$/],
  UsageLimitWaiting: [{ _tag: "UsageLimitWaiting", wait: 1, agent: "claude", purpose: "planning", limitType: "five_hour", basis: { kind: "reset", assumedZone: null }, fromMs: 0, untilMs: 9_000_000, refusalUrl: null, refusals: 1, firstRefusalMs: null, latestRefusalMs: null }, /^Implementer \(Claude Code\): five-hour session limit reached; Interloq waits until 1970-01-01 02:30 UTC, then continues$/],
  // Issue #215: a wait the developer ended early.
  WaitEndedEarly: [{ _tag: "WaitEndedEarly", wait: 3 }, /^you ended wait 3 early$/],
  // Issue #264 (W2-R3-1): a wait's end event is the page's bookkeeping alone, with no line of its own.
  UsageLimitWaitEnded: [{ _tag: "UsageLimitWaitEnded", wait: 3 }, /^$/],
  UsageLimitLifted: [{ _tag: "UsageLimitLifted", agent: "claude", limitType: "five_hour", waitedMs: 9_000_000 }, /^Implementer \(Claude Code\): the usage limit has lifted after 2:30:00; continuing$/],
  ClarificationTurn: [{ _tag: "ClarificationTurn", heading, message: "Hello", summary: null, answered: 1, total: 3 }, headed(" \\(1 of 3 answered\\): Hello")],
  ClarificationCounted: [{ _tag: "ClarificationCounted", answered: 2, total: 3 }, /^2 of 3 answered$/],
  TermsBegan: [{ _tag: "TermsBegan" }, /^explanations of terms begun$/],
  // Issue #205: the agreed question list is known.
  QuestionsAgreed: [{ _tag: "QuestionsAgreed", count: 2 }, /^agreed question list: 2 questions$/],
  ClarificationOpened: [{ _tag: "ClarificationOpened", heading, stage: "first", total: 3 }, headed(" opened, 3 questions")],
  ClaudeSaid: [{ _tag: "ClaudeSaid", text: "done", running: [] }, /Implementer said: done/],
  QuestionPresented: [
    { _tag: "QuestionPresented", question: { number: 3, origin: { kind: "relayed" }, context: { blocks: para("c"), by: "agent" }, history: [], explanations: [], question: plain("Which?"), options: [{ label: plain("A"), description: [], figure: null, answer: { token: "1" } }, { label: plain("B"), description: [], figure: null, answer: { token: "2" } }], attached: null, decision: null } },
    /question 3: Which\? \(2 options\)/,
  ],
  QuestionExplained: [
    { _tag: "QuestionExplained", question: { number: 3, origin: { kind: "relayed" }, context: { blocks: para("c"), by: "agent" }, history: [], explanations: Result.getOrThrow(shownExplanations([{ id: "t", term: "Which", senses: ["a word"] }])), question: plain("Which?"), options: [], attached: null, decision: null } },
    /question 3 explained: 1 term/,
  ],
  DecisionAnalyzed: [{ _tag: "DecisionAnalyzed", decision: 2, question: "Which?", presented: { number: 1, origin: { kind: "relayed" }, context: { blocks: para("c"), by: "agent" }, history: [], explanations: [], question: plain("Q?"), options: [], attached: null, decision: null }, options: [], analysis: { decision: "d", columns: [], recommendation: { option: "", reason: "" } } }, /decision 2 analyzed: Which\? \(0 columns\)/],
  DocumentShown: [{ _tag: "DocumentShown", subject: { plan: 2 }, document: { _tag: "Markdown", text: "# Plan" } }, /^document of planning-2 shown: 6 characters$/],
  AnswerRejected: [{ _tag: "AnswerRejected" }, /answer rejected, asked again/],
  PhasesForeseen: [{ _tag: "PhasesForeseen", phases: [{ kind: "planning", n: 1 }, { kind: "execution", n: 1 }] }, /phases foreseen: Planning 1, Implementation 1/],
  PlanChanged: [{ _tag: "PlanChanged", phase: 2, plan: { stages: [{ number: 1, title: "t", steps: [{ id: "S1", number: 1, label: "l", text: "", status: "done" }, { id: "S2", number: 2, label: "l", text: "", status: "started" }] }] }, step: null }, /plan of phase 2 changed: 1 of 2 steps done/],
};

// Issue #280 (S17, W1-R1-2-1): the ModelNamed example is a test of its own, named for the model line; the table keeps
// the example so that the union stays complete.
test("describeEvent of ModelNamed is the model line", () => {
  const [event, expected] = examples.ModelNamed;
  assert.match(describeEvent(event as UiEvent), expected);
});

/** The cases whose expected text issue #280's role names changed (S4); their tests carry the "role names" marker. */
const ROLE_NAMED_TAGS: ReadonlySet<string> = new Set([
  "AgentCallStarted",
  "ToolUsed",
  "AgentCallEnded",
  "AgentReconnecting",
  "TransportRetrying",
  "TransportRecovered",
  "UsageLimitWaiting",
  "UsageLimitLifted",
  "ClaudeSaid",
]);

for (const [tag, [event, expected]] of Object.entries(examples)) {
  if (tag === "ModelNamed") continue;
  test(`describeEvent describes ${tag}${ROLE_NAMED_TAGS.has(tag) ? " (role names)" : ""}`, () => {
    assert.match(describeEvent(event), expected);
  });
}

// Issue #14: the phases are named for what they do; "Question phase" and "Execution" are gone from the labels.
test("issue #216: the phase Bring Up to Date is named so", () => {
  assert.equal(phaseName({ kind: "update" }, 1), "Bring Up to Date");
});

test("phaseName names the phases as the page shows them", () => {
  assert.equal(phaseName({ kind: "questions" }, 1), "Gather Requirements");
  assert.equal(phaseName({ kind: "planning", n: 1 }, 1), "Planning");
  assert.equal(phaseName({ kind: "planning", n: 1 }, 2), "Planning 1");
  assert.equal(phaseName({ kind: "execution", n: 2 }, 2), "Implementation 2");
  assert.equal(phaseName({ kind: "work", n: 3 }, 3), "Code review 3");
  // Issue #6: the count of a kind among the known phases.
  const phases = foreseenPhases("implementation", iterationsOf(2));
  assert.deepEqual([countOfKind(phases, "questions"), countOfKind(phases, "planning"), countOfKind(phases.slice(0, 3), "work")], [0, 2, 1]);
});

// Issue #6: the run's shape, known from the start, and each further iteration as soon as it is known.
// Issue #120: a refinement run is Gather Requirements alone, and an implementation run never has it, for any count.
test("foreseenPhases: a refinement run foresees Bring Up to Date then Gather Requirements (issue #216); an implementation run Planning, Implementation and Code review per iteration", () => {
  for (const n of [1, 2, 5]) assert.deepEqual(foreseenPhases("refinement", iterationsOf(n)), [{ kind: "update" }, { kind: "questions" }]);
  assert.deepEqual(foreseenPhases("implementation", iterationsOf(2)), [1, 2].flatMap((n) => [{ kind: "planning", n }, { kind: "execution", n }, { kind: "work", n }]));
  for (const n of [1, 3]) assert.equal(countOfKind(foreseenPhases("implementation", iterationsOf(n)), "questions"), 0);
});

// Issue #162: an iteration with a suite run is followed by its Full test suite, numbered by the run's suite runs.
test("foreseenPhases: each iteration's suite run follows its Code review, numbered by the suite runs", () => {
  const names = (iterations: readonly Iteration[]): string[] => {
    const phases = foreseenPhases("implementation", iterations);
    return phases.map((p) => phaseName(p, countOfKind(phases, p.kind)));
  };
  assert.deepEqual(names([{ suites: [1] }]), ["Planning", "Implementation", "Code review", "Full test suite"]);
  assert.deepEqual(names([{ suites: [1] }, { suites: [2] }]), ["Planning 1", "Implementation 1", "Code review 1", "Full test suite 1", "Planning 2", "Implementation 2", "Code review 2", "Full test suite 2"]);
  assert.deepEqual(names([{ suites: [] }, { suites: [1] }]), ["Planning 1", "Implementation 1", "Code review 1", "Planning 2", "Implementation 2", "Code review 2", "Full test suite"]);
  // Issue #181: a suite run repeated after a stop outside the work follows the first in the same iteration.
  assert.deepEqual(names([{ suites: [] }, { suites: [1, 2] }]), ["Planning 1", "Implementation 1", "Code review 1", "Planning 2", "Implementation 2", "Code review 2", "Full test suite 1", "Full test suite 2"]);
});

// Issue #170: each basis of a usage limit's wait is described by the prompts' line for it.
test("describeEvent of a usage limit's wait is usageLimitWaitLine for each basis", () => {
  for (const basis of [{ kind: "reset", assumedZone: null }, { kind: "pastReset", namedMs: 1_800_000, assumedZone: null }, { kind: "noKnownEnd", attempt: 3, passed: null }, { kind: "noKnownEnd", attempt: 3, passed: { namedMs: 1_800_000, assumedZone: null } }] as const) {
    const event: UiEvent = { _tag: "UsageLimitWaiting", wait: 1, agent: "claude", purpose: "planning", limitType: null, basis, fromMs: 0, untilMs: 300_000, refusalUrl: null, refusals: 1, firstRefusalMs: null, latestRefusalMs: null };
    assert.equal(describeEvent(event), prompts.usageLimitWaitLine("claude", null, basis, 300_000, null));
    assert.ok(!describeEvent(event).includes("no stated end"));
  }
  assert.match(prompts.usageLimitWaitLine("claude", null, { kind: "pastReset", namedMs: 1_800_000, assumedZone: null }, 300_000, null), /stated reset, 1970-01-01 00:30 UTC, has already passed; Interloq tries again at 1970-01-01 00:05 UTC$/);
  assert.match(prompts.usageLimitWaitLine("claude", null, { kind: "noKnownEnd", attempt: 3, passed: null }, 300_000, null), /did not match a form Interloq reads, so Interloq does not know when the limit ends\. Interloq makes try 3 at 1970-01-01 00:05 UTC/);
  assert.match(prompts.usageLimitWaitLine("claude", null, { kind: "noKnownEnd", attempt: 3, passed: null }, 300_000, null), /every 5 minutes/);
  // W2-R1-2: a stated time already past is described as passed.
  assert.match(describeEvent({ _tag: "UsageLimitWaiting", wait: 1, agent: "claude", purpose: "planning", limitType: null, basis: { kind: "noKnownEnd", attempt: 3, passed: { namedMs: 1_800_000, assumedZone: null } }, fromMs: 0, untilMs: 300_000, refusalUrl: null, refusals: 1, firstRefusalMs: null, latestRefusalMs: null }), /the time it named to try again, 1970-01-01 00:30 UTC, has passed/);
});

// The seam of the model lines: the event describes itself with modelLine, which is the text the run said before ModelNamed.
test("describeEvent of ModelNamed is modelLine of its model, the text the run said before (model line names the role)", () => {
  const cases: [prompts.NamedModel, string][] = [
    [{ agent: "claude", name: "claude-test-1" }, "Implementer: Claude Code, claude-test-1"],
    [{ agent: "codex", name: "gpt-test" }, "Reviewer: Codex, gpt-test"],
    [{ agent: "codex", name: null }, "Reviewer: Codex, the default of the Codex login"],
    [{ agent: "claudeReviewer", name: "claude-sonnet-5-5[1m]" }, "Reviewer: Claude Code, claude-sonnet-5-5[1m]"],
  ];
  for (const [model, said] of cases) {
    assert.equal(prompts.modelLine(model), said);
    assert.equal(describeEvent({ _tag: "ModelNamed", model }), said);
  }
});

// Issue #201: the network wait's texts name the agent, what was called, the code, the try and the wait, and no bound.
test("networkRetryLine and networkRetryActivity name what is waited for, with no bound of tries", () => {
  const line = prompts.networkRetryLine("codex", "a review", "ENETUNREACH", 3, 40);
  for (const part of ["Codex", "a review", "ENETUNREACH", "try 3", prompts.durationText(40_000)]) assert.ok(line.includes(part), `${part} in ${line}`);
  assert.doesNotMatch(line, /\bof \d/);
  const activity = prompts.networkRetryActivity("ENETUNREACH", 3);
  for (const part of ["ENETUNREACH", "try 3"]) assert.ok(activity.includes(part), `${part} in ${activity}`);
  assert.doesNotMatch(activity, /\bof \d/);
});

// Issue #40: a message written while Claude Code's commands ran is described with the note the page shows.
test("a ClaudeSaid with running processes is described with its note; one without carries none (role names)", () => {
  assert.equal(describeEvent({ _tag: "ClaudeSaid", text: "done", running: [] }), "Implementer said: done");
  const note = prompts.runningNote(["npm test"]) ?? "";
  assert.ok(describeEvent({ _tag: "ClaudeSaid", text: "tests passed", running: ["npm test"] }).includes(note));
});

// Issue #261 (S3): a SuiteParts event is described by the parts' text.
test("describeEvent of SuiteParts is suitePartsText of its parts", () => {
  const parts = [
    { name: "npm run check", state: { _tag: "Ended" as const, startedAt: null, endedAt: "2026-11-26T10:00:00.000Z", report: { _tag: "Uncounted" as const, name: "npm run check", outcome: "passed" as const } } },
    { name: "npm run build", state: { _tag: "Running" as const, startedAt: "2026-11-26T10:00:00.000Z" } },
  ];
  for (const forecast of [true, false]) assert.equal(describeEvent({ _tag: "SuiteParts", phase: { kind: "suite", n: 2 }, forecast, parts }), prompts.suitePartsText(parts, forecast));
});

// Issue #264 (W3-R1-1): the seam: a run refused three times describes its third wait by the aggregate line waitOutLimit
// said for that refusal, both built from one set of values.
test("describeEvent of a third refusal's UsageLimitWaiting is the aggregate line said for it", async () => {
  const unread: ReviewStep = { issues: [], failure: "You've hit your usage limit. Try again later." };
  const { wiring, probe } = testWiring(tempRepo(), { steps: [{ output: { questions_for_user: [] }, plan: "v1" }], reviews: [unread, unread, unread, { issues: [] }, { issues: [] }], execs: [finished] });
  const { clock } = steppingClock(Date.UTC(2026, 10, 10, 1, 10));
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)).pipe(Effect.provideService(Clock.Clock, clock))), 0);
  const third = probe.ui.notified.filter((e) => e._tag === "UsageLimitWaiting")[2];
  assert.ok(third !== undefined && third._tag === "UsageLimitWaiting" && third.refusals === 3);
  const said = probe.ui.said.filter((l) => /refused 3 times/u.test(l));
  assert.deepEqual(said, [describeEvent(third)]);
});
