// Issue #268: a Codex turn refused because its thread's context window is full starts a new thread and repeats the turn
// there; where a new thread's first request is refused the same way, the escalation of contextFullStep: one more new
// thread, a stage part's shorter request, the fallback reviewer, and then a halt. Nothing is asked.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect } from "effect";
import { recordPath, type RunRoot } from "../src/artifacts.ts";
import type { ContextFullStep } from "../src/contextFull.ts";
import { program } from "../src/program.ts";
import { contextFullHaltText, contextFullLine, newThreadSentence, resumeRefusedToFallbackLine, reviewPartLine, sessionTooLongText, STAGE_STEPS_BY_REFERENCE_SENTENCE, threadResumeFailedLine, type ReviewPart } from "../src/prompts.ts";
import { subjectHeading } from "../src/render.ts";
import type { StoreShape } from "../src/services.ts";
import { fakeTrackerOf, finished, issue, respond, scriptedItem, scriptedStart, tempRepo, testWiring, type ReviewStep } from "./helpers.ts";
import { CONTEXT_FULL_261 } from "./contextFull261.ts";

const CONTEXT_FULL = CONTEXT_FULL_261;
const full: ReviewStep = { issues: [], failure: CONTEXT_FULL };
const noQuestions = { questions_for_user: [] };
const conversation = (dir: string): string => fs.readFileSync(path.join(dir, "conversation.md"), "utf8");
const runProgram = (wiring: Parameters<typeof program>[1], project: string) => Effect.runPromise(Effect.scoped(program(scriptedStart(project, "implementation"), wiring)));
const capturing = () => {
  const captured: { root: RunRoot | null } = { root: null };
  const store = (s: StoreShape): StoreShape => {
    captured.root = s.root;
    return s;
  };
  return { captured, store };
};
const STEP_TEXT = "Write test/first.test.ts and make it pass.";
const oneStep = { stages: [{ number: 1, title: "the work", steps: [{ id: "S1", number: 1, label: "First", text: STEP_TEXT }] }] };
const STAGE: ReviewPart = { _tag: "Stage", number: 1, title: "the work", steps: [{ id: "S1", label: "First", text: STEP_TEXT, record: null }] };
const WORK = subjectHeading({ work: 1 });
const PLAN = subjectHeading({ plan: 1 });
/** The context lines said, in order, by their step. */
const stepsSaid = (said: readonly string[]): string[] =>
  said.flatMap((l) => {
    if (!l.includes("is full (")) return [];
    const step: Exclude<ContextFullStep, "halt">[] = ["newThread", "anotherThread", "shorterRequest", "fallback"];
    const clause = { newThread: "starts a new thread", anotherThread: "tries once more", shorterRequest: "shorter request", fallback: "goes to the fallback reviewer" } as const;
    return step.filter((s) => l.includes(clause[s]));
  });
const failedWith = (code: number, dir: string, said: readonly string[]) => `the run ended ${code}\n--- conversation.md (tail) ---\n${fs.existsSync(path.join(dir, "conversation.md")) ? conversation(dir).slice(-3000) : ""}\n--- said ---\n${said.slice(-6).join("\n")}`;
/** A code review of one stage, its plan review raising nothing. */
const codeReview = (options: Readonly<{ stage: ReviewStep[]; whole?: ReviewStep[]; fallbackReviews?: ReviewStep[]; secondCycle?: boolean }>) => ({
  tracker: fakeTrackerOf([scriptedItem]),
  steps: options.secondCycle === true ? [{ output: { ...noQuestions, plan: oneStep } }, { output: respond([["W1-R1-1-1", "accepted"]]) }, { output: { ...noQuestions, plan: oneStep } }] : [{ output: { ...noQuestions, plan: oneStep } }],
  reviews: [{ issues: [] }, ...(options.whole ?? [{ issues: [] }]), { issues: [] }, { issues: [] }, { issues: [] }],
  partReviews: { "stage-1": options.stage },
  ...(options.fallbackReviews === undefined ? {} : { fallbackReviews: options.fallbackReviews }),
  execs: options.secondCycle === true ? [finished, finished] : [finished],
  execScripts: [{ reports: [["S1", "started"], ["S1", "done"]] }, {}] as const,
  config: { transportRetryDelaySeconds: 0.01 },
});

test("(a) a code review's stage part refused on its continued thread gets a new thread with the new-thread prompt, and the run ends 0", async () => {
  const { captured, store } = capturing();
  const { wiring, probe } = testWiring(tempRepo(), { ...codeReview({ stage: [{ issues: [{ ...issue("W1-R1-1-1"), location: "S1" }] }, full, { issues: [] }], secondCycle: true }), store });
  const code = await runProgram(wiring, probe.project);
  assert.equal(code, 0, failedWith(code, probe.dir, probe.ui.said));
  assert.deepEqual(probe.ui.asked, []);
  const repeated = probe.reviewer.partPrompts[2]!;
  assert.ok(repeated.startsWith(reviewPartLine(STAGE)), repeated.slice(0, 300));
  assert.ok(repeated.includes(newThreadSentence(captured.root!, "work-review-log.json", 2)), repeated.slice(0, 400));
  const said = probe.ui.said.find((l) => l.includes("is full ("));
  assert.ok(said !== undefined && said.startsWith(`${WORK} (stage 1): `) && said.includes("thread scripted-thread-"), said);
  const thread = /thread (scripted-thread-\d+)/.exec(said!)![1]!;
  assert.equal(said, contextFullLine(WORK, 2, thread, CONTEXT_FULL, "newThread", STAGE));
  assert.ok(conversation(probe.dir).includes(said!));
});

test("(b) the plan review refused on its continued thread gets a new thread, its line naming no part", async () => {
  const { captured, store } = capturing();
  const { wiring, probe } = testWiring(tempRepo(), {
    tracker: fakeTrackerOf([scriptedItem]),
    store,
    steps: [{ output: noQuestions, plan: "v1" }, { output: respond([["P1-R1-1", "accepted"]]), plan: "v2" }],
    reviews: [{ issues: [issue("P1-R1-1")] }, full, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  assert.equal(await runProgram(wiring, probe.project), 0);
  assert.deepEqual(probe.ui.asked, []);
  assert.ok(probe.reviewer.prompts[2]!.startsWith(newThreadSentence(captured.root!, "issue-log.json", 2)));
  const line = contextFullLine(PLAN, 2, "scripted-thread-1", CONTEXT_FULL, "newThread");
  assert.ok(probe.ui.said.includes(line), probe.ui.said.join("\n"));
  assert.ok(conversation(probe.dir).includes(line));
});

test("(c) a stage part refused on three first requests: another thread, the shorter request, the fallback; the run ends 0", async () => {
  const { captured, store } = capturing();
  const { wiring, probe } = testWiring(tempRepo(), { ...codeReview({ stage: [full, full, full], fallbackReviews: [{ issues: [] }] }), store });
  const code = await runProgram(wiring, probe.project);
  assert.equal(code, 0, failedWith(code, probe.dir, probe.ui.said));
  assert.deepEqual(probe.ui.asked, []);
  assert.deepEqual(stepsSaid(probe.ui.said), ["anotherThread", "shorterRequest", "fallback"]);
  for (const l of probe.ui.said.filter((x) => x.includes("is full ("))) assert.ok(l.includes("a new thread of"), l);
  const [first, second, third] = probe.reviewer.partPrompts;
  assert.equal(second, first);
  assert.ok(third!.includes(recordPath(captured.root!, { kind: "planFile" })) && !third!.includes(STEP_TEXT), third!.slice(0, 600));
  assert.equal(probe.reviewer.fallbackPrompts.length, 1);
  assert.ok(probe.reviewer.fallbackPrompts[0]!.includes(STEP_TEXT), "the fallback is given the full request");
});

test("(d) the whole part refused on first requests skips the shorter request: another thread, then the fallback", async () => {
  const { wiring, probe } = testWiring(tempRepo(), codeReview({ stage: [{ issues: [] }], whole: [full, full], fallbackReviews: [{ issues: [] }] }));
  const code = await runProgram(wiring, probe.project);
  assert.equal(code, 0, failedWith(code, probe.dir, probe.ui.said));
  assert.deepEqual(stepsSaid(probe.ui.said), ["anotherThread", "fallback"]);
  assert.deepEqual(probe.ui.asked, []);
});

test("(e) the plan review refused on two first requests with no fallback halts with 1, naming the cause", async () => {
  const { wiring, probe } = testWiring(tempRepo(), { tracker: fakeTrackerOf([scriptedItem]), steps: [{ output: noQuestions, plan: "v1" }], reviews: [full, full], execs: [finished] });
  assert.equal(await runProgram(wiring, probe.project), 1);
  assert.deepEqual(stepsSaid(probe.ui.said), ["anotherThread"]);
  const text = conversation(probe.dir);
  assert.ok(text.includes("ran out of room in the model's context window"));
  assert.ok(text.includes(contextFullHaltText(CONTEXT_FULL, 2)), text.slice(-1500));
  assert.deepEqual(probe.ui.asked, []);
});

test("(f) a stage part with no fallback: another thread, the shorter request, then a halt", async () => {
  const { wiring, probe } = testWiring(tempRepo(), codeReview({ stage: [full, full, full] }));
  assert.equal(await runProgram(wiring, probe.project), 1);
  assert.deepEqual(stepsSaid(probe.ui.said), ["anotherThread", "shorterRequest"]);
  assert.ok(conversation(probe.dir).includes(contextFullHaltText(CONTEXT_FULL, 3)));
});

test("(g) the fallback refused as too long on its first turn halts naming its own cause", async () => {
  const { wiring, probe } = testWiring(tempRepo(), {
    tracker: fakeTrackerOf([scriptedItem]),
    steps: [{ output: noQuestions, plan: "v1" }],
    reviews: [full, full],
    fallbackReviews: [{ issues: [], sessionTooLong: true }],
    execs: [finished],
  });
  assert.equal(await runProgram(wiring, probe.project), 1);
  assert.deepEqual(stepsSaid(probe.ui.said), ["anotherThread", "fallback"]);
  assert.equal(probe.reviewer.fallbackPrompts.length, 1);
  assert.equal(probe.reviewer.fallbackPrompts[0], probe.reviewer.prompts[0], "the fallback is given round 1's full request");
  const text = conversation(probe.dir);
  assert.ok(text.includes(sessionTooLongText("claudeReviewer", "Prompt is too long")), text.slice(-1500));
  assert.ok(!text.includes(contextFullHaltText(CONTEXT_FULL, 2)));
});

test("(h) a refused credential beside the text halts on a continued thread with no context line", async () => {
  const { wiring, probe } = testWiring(tempRepo(), {
    tracker: fakeTrackerOf([scriptedItem]),
    steps: [{ output: noQuestions, plan: "v1" }, { output: respond([["P1-R1-1", "accepted"]]), plan: "v2" }],
    reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [], failure: `${CONTEXT_FULL} HTTP 401 Unauthorized` }],
    execs: [finished],
  });
  assert.equal(await runProgram(wiring, probe.project), 1);
  assert.deepEqual(stepsSaid(probe.ui.said), []);
});

test("(i) the shorter request is kept across a transport fault and the replacement after it", async () => {
  const { captured, store } = capturing();
  const { wiring, probe } = testWiring(tempRepo(), { ...codeReview({ stage: [full, full, { issues: [], fault: "connection reset" }, full, { issues: [] }] }), store });
  const code = await runProgram(wiring, probe.project);
  assert.equal(code, 0, failedWith(code, probe.dir, probe.ui.said));
  assert.deepEqual(stepsSaid(probe.ui.said), ["anotherThread", "shorterRequest", "newThread"]);
  const last = probe.reviewer.partPrompts.at(-1)!;
  assert.ok(last.includes(recordPath(captured.root!, { kind: "planFile" })) && !last.includes(STEP_TEXT), last.slice(0, 600));
  assert.deepEqual(probe.ui.asked, []);
});

// W1-R1-1, W1-R1-3-1: once another part moved the loop to the fallback reviewer, no request of a part goes to Codex, and
// the fallback is given the full request, the line naming the fallback.
const USAGE_LIMIT = "You've hit your usage limit. Visit https://chatgpt.com/codex/settings/usage to purchase more credits or try again later.";
const declined: ReviewStep = { issues: [], failure: USAGE_LIMIT };
const RESUME_REFUSED = "Codex Exec exited with code 1: Reading prompt from stdin...\nError: thread/resume: thread/resume failed: list_turns is not supported yet (code -32601)";
/** A gate that opens once the first fallback turn begins, the whole part having fallen back. */
const fellBackGate = () => {
  let open: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { gate: () => opened, onStart: () => open() };
};
/** A step's gate that opens `release` when its request reaches the scripted reviewer and then waits for `held`. */
const releaseThenHold = (release: { onStart: () => void }, held: { gate: () => Promise<void> }) => () => (release.onStart(), held.gate());

test("(j) a stage part refused after the whole part fell back goes to the fallback with its full request", async () => {
  const held = fellBackGate();
  // The whole part is declined only once the stage part's second request reaches Codex, after its first refusal was
  // handled, so the switch comes mid-escalation; that second request is held until the whole part's fallback turn starts.
  const stageSent = fellBackGate();
  const { wiring, probe } = testWiring(
    tempRepo(),
    codeReview({ stage: [full, { ...full, gate: releaseThenHold(stageSent, held) }], whole: [{ ...declined, gate: stageSent.gate }], fallbackReviews: [{ issues: [], onStart: held.onStart }, { issues: [] }] }),
  );
  const code = await runProgram(wiring, probe.project);
  assert.equal(code, 0, failedWith(code, probe.dir, probe.ui.said));
  assert.deepEqual(probe.ui.asked, []);
  assert.deepEqual(stepsSaid(probe.ui.said), ["anotherThread", "fallback"]);
  assert.equal(probe.reviewer.partPrompts.length, 2, "no further Codex request of the stage part");
  const stagePrompts = probe.reviewer.fallbackPrompts.filter((p) => p.startsWith(reviewPartLine(STAGE)));
  assert.equal(stagePrompts.length, 1);
  assert.ok(stagePrompts[0]!.includes(STEP_TEXT) && !stagePrompts[0]!.includes(STAGE_STEPS_BY_REFERENCE_SENTENCE), stagePrompts[0]!.slice(0, 600));
  assert.equal(probe.ui.said.filter((l) => l.includes(`declined (${USAGE_LIMIT})`)).length, 1, "the switch said once");
});

test("(k) a stage part's refused resume after the whole part fell back goes to the fallback, its line naming the fallback", async () => {
  const held = fellBackGate();
  // The whole part is declined only once the stage part's request is with Codex, so the switch comes during that request.
  const stageSent = fellBackGate();
  const { wiring, probe } = testWiring(tempRepo(), codeReview({
    stage: [{ issues: [{ ...issue("W1-R1-1-1"), location: "S1" }] }, { issues: [], failure: RESUME_REFUSED, gate: releaseThenHold(stageSent, held) }],
    whole: [{ issues: [] }, { ...declined, gate: stageSent.gate }],
    fallbackReviews: [{ issues: [], onStart: held.onStart }, { issues: [] }],
    secondCycle: true,
  }));
  const code = await runProgram(wiring, probe.project);
  assert.equal(code, 0, failedWith(code, probe.dir, probe.ui.said));
  assert.deepEqual(probe.ui.asked, []);
  const line = probe.ui.said.find((l) => l.includes("could not resume thread"));
  assert.ok(line !== undefined, probe.ui.said.join("\n"));
  const thread = /thread (scripted-thread-\d+)/.exec(line!)![1]!;
  assert.equal(line, resumeRefusedToFallbackLine(WORK, 2, thread, RESUME_REFUSED, STAGE));
  assert.ok(!probe.ui.said.includes(threadResumeFailedLine(WORK, 2, thread, RESUME_REFUSED, STAGE)));
  assert.ok(conversation(probe.dir).includes(line!));
  const stagePrompts = probe.reviewer.fallbackPrompts.filter((p) => p.startsWith(reviewPartLine(STAGE)));
  assert.equal(stagePrompts.length, 1);
  assert.ok(stagePrompts[0]!.includes(STEP_TEXT), stagePrompts[0]!.slice(0, 600));
});

test("(l) a stage part's transport retry after the whole part fell back goes to the fallback with the full request", async () => {
  const held = fellBackGate();
  // The whole part is declined only once the stage part's request is with Codex, so the switch comes during that request.
  const stageSent = fellBackGate();
  const { wiring, probe } = testWiring(tempRepo(), codeReview({
    stage: [{ issues: [], fault: "connection reset", gate: releaseThenHold(stageSent, held) }, { issues: [] }],
    whole: [{ ...declined, gate: stageSent.gate }],
    fallbackReviews: [{ issues: [], onStart: held.onStart }, { issues: [] }],
  }));
  const code = await runProgram(wiring, probe.project);
  assert.equal(code, 0, failedWith(code, probe.dir, probe.ui.said));
  assert.equal(probe.reviewer.partPrompts.length, 1, "the retry is not sent to Codex");
  const stagePrompts = probe.reviewer.fallbackPrompts.filter((p) => p.startsWith(reviewPartLine(STAGE)));
  assert.equal(stagePrompts.length, 1);
  assert.ok(stagePrompts[0]!.includes(STEP_TEXT), stagePrompts[0]!.slice(0, 600));
});

test("(m) a stage part's request delayed by its baselines until the whole part fell back goes to the fallback, not to Codex", async () => {
  const held = fellBackGate();
  // From the code review's change record on, the second project snapshot taken is the stage part's first baseline read
  // (the parts start in order, the whole part first); it is held until the whole part's fallback turn has begun.
  let counting = false;
  let snapshots = 0;
  const store = (s: StoreShape): StoreShape => ({
    ...s,
    changeRecord: (phase, since) => s.changeRecord(phase, since).pipe(Effect.tap(() => Effect.sync(() => { counting = true; }))),
    projectSnapshot: () =>
      Effect.suspend(() => {
        if (counting) snapshots += 1;
        const hold = counting && snapshots === 2;
        return hold ? Effect.promise(() => held.gate()).pipe(Effect.andThen(s.projectSnapshot())) : s.projectSnapshot();
      }),
  });
  const { wiring, probe } = testWiring(tempRepo(), {
    ...codeReview({ stage: [{ issues: [] }], whole: [declined], fallbackReviews: [{ issues: [], onStart: held.onStart }, { issues: [] }] }),
    store,
  });
  const code = await runProgram(wiring, probe.project);
  assert.equal(code, 0, failedWith(code, probe.dir, probe.ui.said));
  assert.deepEqual(probe.ui.asked, []);
  assert.equal(probe.reviewer.partPrompts.length, 0, "no Codex request of the stage part");
  const stagePrompts = probe.reviewer.fallbackPrompts.filter((p) => p.startsWith(reviewPartLine(STAGE)));
  assert.equal(stagePrompts.length, 1);
  assert.ok(stagePrompts[0]!.includes(STEP_TEXT) && !stagePrompts[0]!.includes(STAGE_STEPS_BY_REFERENCE_SENTENCE), stagePrompts[0]!.slice(0, 600));
  assert.equal(probe.ui.said.filter((l) => l.includes(`declined (${USAGE_LIMIT})`)).length, 1, "the switch said once");
});

test("(n) the switch to the fallback is said once, naming the declined request's reason, while another part moves meanwhile", async () => {
  // The whole part is declined; its fallback session's start is held until the stage part, whose turn waits for that
  // start and then faults, has made its own move to the fallback on its retry.
  let fell: () => void = () => undefined;
  const fellBack = new Promise<void>((resolve) => {
    fell = resolve;
  });
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { wiring, probe } = testWiring(tempRepo(), codeReview({
    stage: [{ issues: [], fault: "connection reset", gate: () => fellBack }, { issues: [] }],
    whole: [declined],
    fallbackReviews: [{ issues: [] }, { issues: [] }],
  }));
  probe.reviewer.fallbackStartGate = (start) => {
    if (start === 1) {
      fell();
      return released;
    }
    // The declining part resumes only after the moving part has finished its move.
    setTimeout(release, 300);
    return Promise.resolve();
  };
  const code = await runProgram(wiring, probe.project);
  assert.equal(code, 0, failedWith(code, probe.dir, probe.ui.said));
  assert.deepEqual(probe.ui.asked, []);
  const isSwitch = (l: string) => l.includes("makes the rest of this");
  const said = probe.ui.said.filter(isSwitch);
  assert.equal(said.length, 1, said.join("\n"));
  assert.ok(said[0]!.includes(`declined (${USAGE_LIMIT})`), said[0]);
  const written = conversation(probe.dir).split("\n").filter(isSwitch);
  assert.equal(written.length, 1, written.join("\n"));
  assert.ok(written[0]!.includes(`declined (${USAGE_LIMIT})`), written[0]);
});
