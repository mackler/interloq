// Issue #264 (the report of the run of #261: 3,518 refusal lines in 13 hours): while one limit lasts, its repeated
// refusals are said and written as one line with a count and the time of the latest try, replaced in place, beside the
// first refusal's own lines. The scripted turns fail by the adapter's own mapping (turnFailure of src/codex.ts).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Clock, Effect, Fiber } from "effect";
import { CODEX_USAGE_LIMIT_TYPE, USAGE_LIMIT_MARGIN_SECONDS, USAGE_LIMIT_RETRY_SECONDS } from "../src/limitReset.ts";
import { exitCodeOf, program } from "../src/program.ts";
import * as prompts from "../src/prompts.ts";
import type { StoreShape } from "../src/services.ts";
import type { UiEvent } from "../src/uiEvents.ts";
import { limitEntries } from "./limitEntries.ts";
import { finished, runDirOf, scriptedStart, steppingClock, tempRepo, testWiring, type ReviewStep } from "./helpers.ts";

const START = Date.UTC(2026, 10, 10, 1, 10);
const RETRY_MS = USAGE_LIMIT_RETRY_SECONDS * 1000;
const MARGIN_MS = USAGE_LIMIT_MARGIN_SECONDS * 1000;
const UNREAD = "You've hit your usage limit. Try again later.";
const unread: ReviewStep = { issues: [], failure: UNREAD };
const noQuestions = { questions_for_user: [] };
type Waiting = Extract<UiEvent, { _tag: "UsageLimitWaiting" }>;
const waitingOf = (notified: readonly UiEvent[]): Waiting[] => notified.filter((e): e is Waiting => e._tag === "UsageLimitWaiting");
const occurrences = (text: string, part: string): number => text.split(part).length - 1;
const conversationAt = (project: string): string => fs.readFileSync(path.join(runDirOf(project), "conversation.md"), "utf8");
const implementation = (refusals: readonly ReviewStep[]) =>
  testWiring(tempRepo(), { steps: [{ output: noQuestions, plan: "v1" }], reviews: [...refusals, { issues: [] }, { issues: [] }], execs: [finished] });

test("(1) three refusals with an unread text: the first's lines and one aggregate line, current during the third wait", async () => {
  const { wiring, probe } = implementation([unread, unread, unread]);
  let during: string | null = null;
  let sleepCount = 0;
  const { clock } = steppingClock(START, () =>
    Effect.sync(() => {
      sleepCount++;
      if (sleepCount === 3) during = conversationAt(probe.project);
    }),
  );
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)).pipe(Effect.provideService(Clock.Clock, clock)));
  assert.equal(code, 0);
  const aggregate = prompts.limitRefusalsLine("codex", CODEX_USAGE_LIMIT_TYPE, 3, START, START + 2 * RETRY_MS, START + 3 * RETRY_MS);
  assert.ok(during !== null);
  const held: string = during;
  const [first] = waitingOf(probe.ui.notified);
  assert.ok(first !== undefined);
  const firstLine = prompts.usageLimitWaitLine("codex", CODEX_USAGE_LIMIT_TYPE, first.basis, first.untilMs, UNREAD);
  const tryingAgain = prompts.usageLimitTryingAgainLine("codex", CODEX_USAGE_LIMIT_TYPE);
  const expected = [firstLine, tryingAgain, aggregate];
  assert.deepEqual(limitEntries(held), expected, "the limit's lines during the third wait");
  assert.deepEqual(limitEntries(conversationAt(probe.project)), expected, "the limit's lines after the run");
  assert.equal(waitingOf(probe.ui.notified).length, 3, "every wait is still announced to the page");
  assert.ok(probe.ui.said.includes(aggregate), "the aggregate line was not said");
});

test("(2) three refusals with the same recorded reset: one lifted line written, three lifts notified", async () => {
  const reset = START + 3_600_000;
  const same: ReviewStep = { issues: [], failure: UNREAD, failureReset: { kind: "instant", atMs: reset } };
  const { wiring, probe } = implementation([same, same, same]);
  const { clock, sleeps } = steppingClock(START);
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)).pipe(Effect.provideService(Clock.Clock, clock)));
  assert.equal(code, 0);
  const second = reset + MARGIN_MS;
  const third = second + MARGIN_MS;
  assert.deepEqual(sleeps, [reset + MARGIN_MS - START, MARGIN_MS, MARGIN_MS]);
  const conversation = conversationAt(probe.project);
  assert.equal(occurrences(conversation, prompts.limitRefusalLine("codex", UNREAD)), 1);
  assert.equal(occurrences(conversation, "has lifted"), 1, conversation);
  assert.equal(occurrences(conversation, prompts.limitRefusalsLine("codex", CODEX_USAGE_LIMIT_TYPE, 3, START, third, third + MARGIN_MS)), 1, conversation);
  assert.equal(occurrences(conversation, "Interloq waits until"), 1, conversation);
  assert.equal(probe.ui.notified.filter((e) => e._tag === "UsageLimitLifted").length, 3);
  void second;
});

test("(3) Stop task during the third wait ends the run with 130, the aggregate line naming 3", async () => {
  const { wiring, probe } = implementation([unread, unread, unread]);
  let reached: () => void = () => undefined;
  const waiting = new Promise<void>((r) => (reached = r));
  let sleepCount = 0;
  const { clock } = steppingClock(START, () => Effect.suspend(() => (++sleepCount === 3 ? (reached(), Effect.never) : Effect.void)));
  const fiber = Effect.runFork(Effect.scoped(program(scriptedStart(probe.project), wiring)).pipe(Effect.provideService(Clock.Clock, clock)));
  const ended = Effect.runPromise(Fiber.await(fiber)).then(() => assert.fail("the run ended before the third wait began"));
  await Promise.race([waiting, ended]);
  const exit = await Effect.runPromise(Fiber.interrupt(fiber).pipe(Effect.andThen(Fiber.await(fiber))));
  assert.equal(exitCodeOf(exit), 130);
  assert.equal(occurrences(conversationAt(probe.project), prompts.limitRefusalsLine("codex", CODEX_USAGE_LIMIT_TYPE, 3, START, START + 2 * RETRY_MS, START + 3 * RETRY_MS)), 1);
});

test("(4) a refusal, a transport fault, then a refusal: two runs of one refusal each, and no aggregate line", async () => {
  const { wiring, probe } = implementation([unread, { issues: [], fault: "stream disconnected" }, unread]);
  const { clock } = steppingClock(START);
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)).pipe(Effect.provideService(Clock.Clock, clock)));
  assert.equal(code, 0);
  const conversation = conversationAt(probe.project);
  assert.equal(occurrences(conversation, "the request was refused"), 0, conversation);
  assert.equal(occurrences(conversation, "Interloq makes try 1"), 2, conversation);
});

// W2-R1-1 (S17): the run's line survives an answer to the open exhaustion question, or Stop task, that lands after its
// replacement was renamed into place and before the remembered line was updated. Two transport faults use up the one
// retry, so the exhaustion question is open beside the call (behavior 14) when the limit's refusals begin. The second
// refusal's aggregate write is held right after the real converseEntry.
const faulted: ReviewStep = { issues: [], fault: "stream disconnected" };
// W4-R1-S37-1, W1-R1-S17-2: the complete set of the limit's entries, less exactly the transport exhaustion's own
// entries, each identified by equality with the text src/prompts.ts builds for it here: the question and its two
// options, and, where the case answers the question, the record of that answer. Each exhaustion entry must be present
// as built, so an entry of another form is never silently dropped.
const limitEntriesLessExhaustion = (conversation: string, answered: "retry" | null = null): readonly string[] => {
  const descriptions = prompts.transportOptionDescriptions();
  const what = prompts.transportReviewWhat("Planning phase 1", "review");
  const exhaustion = [
    `**${prompts.transportExhaustedQuestion("codex", what)}**`,
    ...(answered === null ? [] : [prompts.transportDecisionLine(answered, "codex", what).trim()]),
    `- ${prompts.TRANSPORT_ANSWERS.retry}. **${prompts.TRANSPORT_RETRY_AGAIN}**  \n  ${descriptions.retry}\n- ${prompts.TRANSPORT_ANSWERS.stop}. **${prompts.TRANSPORT_STOP}**  \n  ${descriptions.stop}`,
  ];
  const entries = limitEntries(conversation);
  for (const e of exhaustion) assert.ok(entries.includes(e), `the exhaustion's entry is not as src/prompts.ts builds it: ${e}`);
  return entries.filter((e) => !exhaustion.includes(e));
};
const heldAggregate = () => {
  let reached: () => void = () => undefined;
  const atHold = new Promise<void>((r) => (reached = r));
  let release: () => void = () => undefined;
  const gate = new Promise<void>((r) => (release = r));
  let calls = 0;
  const seen: { store: StoreShape | null; mark: number | null; before: string | null } = { store: null, mark: null, before: null };
  // W1-R1-S17-1: one ordered log of the hold: reached, opened by the test, completed inside the wrapper, run ended.
  const log: string[] = [];
  const store = (s: StoreShape): StoreShape => ({
    ...s,
    converseEntry: (entry, text) =>
      Effect.gen(function* () {
        if (++calls !== 1) return yield* s.converseEntry(entry, text);
        seen.store = s;
        seen.mark = yield* s.journalMark;
        seen.before = conversationAt(projectOf());
        const key = yield* s.converseEntry(entry, text);
        log.push("held");
        reached();
        yield* Effect.promise(() => gate);
        log.push("completed");
        return key;
      }),
  });
  let project = "";
  const projectOf = () => project;
  const { wiring, probe } = testWiring(tempRepo(), {
    steps: [{ output: noQuestions, plan: "v1" }],
    reviews: [faulted, faulted, unread, unread, unread, { issues: [] }, { issues: [] }],
    execs: [finished],
    config: { maxTransportRetries: 1 },
    answers: [{ beside: "r", when: () => atHold }],
    store,
  });
  project = probe.project;
  const open = () => {
    log.push("gateOpened");
    release();
  };
  return { wiring, probe, atHold, release: open, seen, log };
};
const expectedLines = (notified: readonly UiEvent[], count: number): readonly string[] => {
  const waits = waitingOf(notified);
  const first = waits[0]!;
  const last = waits[count - 1]!;
  return [
    prompts.usageLimitWaitLine("codex", CODEX_USAGE_LIMIT_TYPE, first.basis, first.untilMs, UNREAD),
    prompts.usageLimitTryingAgainLine("codex", CODEX_USAGE_LIMIT_TYPE),
    prompts.limitRefusalsLine("codex", CODEX_USAGE_LIMIT_TYPE, count, first.fromMs, last.fromMs, last.untilMs),
  ];
};

test("(5a) an answer to the open exhaustion question during the aggregate's replacement: one aggregate line, naming 3", async () => {
  const { wiring, probe, atHold, release } = heldAggregate();
  const { clock } = steppingClock(START);
  const running = Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)).pipe(Effect.provideService(Clock.Clock, clock)));
  await atHold;
  // The answer is taken by the scripted Ui once the hold is reached; the replacement is then released.
  await new Promise((r) => setTimeout(r, 200));
  release();
  assert.equal(await running, 0);
  const lines = limitEntriesLessExhaustion(conversationAt(probe.project), "retry");
  assert.equal(lines.filter((l) => l.includes("refused 2 times")).length, 0, `an aggregate naming 2 was left: ${lines.join("\n---\n")}`);
  assert.deepEqual(lines, expectedLines(probe.ui.notified, 3));
});

test("(5b) Stop task during the aggregate's replacement: 130, one aggregate line naming 2, and the replacement journaled", async () => {
  const { wiring, probe, atHold, release, seen, log } = heldAggregate();
  const { clock } = steppingClock(START);
  let ended = false;
  const fiber = Effect.runFork(
    Effect.scoped(program(scriptedStart(probe.project), wiring)).pipe(
      Effect.provideService(Clock.Clock, clock),
      Effect.ensuring(
        Effect.sync(() => {
          ended = true;
          log.push("ended");
        }),
      ),
    ),
  );
  await atHold;
  // Stop task is requested, then 200 ms of real time pass, so the interruption has been delivered to the run.
  const stopping = Effect.runPromise(Fiber.interrupt(fiber).pipe(Effect.andThen(Fiber.await(fiber))));
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(ended, false, "the run ended while its aggregate's write was held");
  release();
  assert.equal(exitCodeOf(await stopping), 130);
  assert.deepEqual(log, ["held", "gateOpened", "completed", "ended"], "Stop task did not wait for the protected write");
  assert.deepEqual(limitEntriesLessExhaustion(conversationAt(probe.project)), expectedLines(probe.ui.notified, 2));
  assert.ok(seen.store !== null && seen.mark !== null && seen.before !== null);
  const own = await Effect.runPromise(seen.store.ownWritesSince(seen.mark));
  const before = `file:${createHash("sha256").update(seen.before).digest("hex")}`;
  assert.ok(own.some((w) => w.path === "conversation.md" && w.before === before), "the replacement is not in the journal");
});

// W3-R1-S17-1: S17's case (c): the same setup as (5a) and (5b), the exhaustion question open beside the call, with no
// hold on any write and no answer: the run completes, and the limit's lines are the first refusal's wait line, its
// trying-again line and one aggregate line naming 3.
test("(5c) the exhaustion question open, three refusals, no hold and no answer: one aggregate line naming 3, and the run ends 0", async () => {
  const { wiring, probe } = testWiring(tempRepo(), {
    steps: [{ output: noQuestions, plan: "v1" }],
    reviews: [faulted, faulted, unread, unread, unread, { issues: [] }, { issues: [] }],
    execs: [finished],
    config: { maxTransportRetries: 1 },
  });
  const { clock } = steppingClock(START);
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)).pipe(Effect.provideService(Clock.Clock, clock)));
  assert.equal(code, 0);
  assert.deepEqual(limitEntriesLessExhaustion(conversationAt(probe.project)), expectedLines(probe.ui.notified, 3));
});
