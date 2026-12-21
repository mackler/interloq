import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import { Clock, Deferred, Effect, Exit, Fiber } from "effect";
import type { RunError } from "../src/errors.ts";
import * as prompts from "../src/prompts.ts";
import type { RunEvent } from "../src/protocol.ts";
import { makeWebUi, type WebUi } from "../src/webUi.ts";
import type { OutputEvent } from "../src/liveOutput.ts";
import { heldClock } from "./helpers.ts";
import { within } from "./suitePartsHarness.ts";
import { waitUntil } from "./eventWait.ts";

// Plan step 3.2: the web Ui turns the Ui calls into events and waits for the first answer to a prompt.
const run = Effect.runPromise;
const withUi = async (): Promise<{ ui: WebUi; events: RunEvent[] }> => {
  const events: RunEvent[] = [];
  const ui = await run(makeWebUi((e) => Effect.sync(() => void events.push(e))));
  return { ui, events };
};
/** Waits, bounded by EVENT_WAIT_MS, until `read` gives a value, and returns it; rejects naming `what` otherwise. */
const awaited = async <A>(read: () => A | undefined | Promise<A | undefined>, what: string): Promise<A> => {
  let found: { readonly value: A } | undefined;
  await waitUntil(async () => {
    const value = await read();
    if (value !== undefined) found = { value };
    return found !== undefined;
  }, what);
  if (found === undefined) throw new Error(`no ${what}`);
  return found.value;
};
type AskedEvent = Extract<RunEvent, { readonly _tag: "Asked" }>;
/** The prompt of the last Asked event the predicate accepts, once at least `count` of them were published. */
const lastAsked = (events: readonly RunEvent[], accept: (e: AskedEvent) => boolean, count: number): number | undefined => {
  const found = events.filter((e): e is AskedEvent => e._tag === "Asked" && accept(e));
  return found.length >= count ? found[found.length - 1]?.prompt : undefined;
};
/** Waits until the Ui has a pending prompt. */
const pendingPrompt = (ui: WebUi): Promise<number> =>
  awaited(async () => (await run(ui.pending))?.prompt, "pending prompt");

test("say, notify, and a prompt with its answer become events in order", async () => {
  const { ui, events } = await withUi();
  await run(ui.say("hello"));
  await run(ui.notify({ _tag: "PhaseBegan", phase: { kind: "planning", n: 1 } }));
  const fiber = Effect.runFork(ui.ask(prompts.decisionPrompt));
  const prompt = await pendingPrompt(ui);
  assert.equal(await run(ui.answer(prompt, "keep it")), "taken");
  assert.equal(await run(Fiber.join(fiber)), "keep it");
  assert.deepEqual(
    events.map((e) => e._tag),
    ["Said", "Notified", "Asked", "Answered"],
  );
  const asked = events[2];
  assert.ok(asked._tag === "Asked");
  assert.equal(asked.kind, "decision");
  assert.deepEqual(events[3], { _tag: "Answered", prompt, text: "keep it" });
  assert.equal(await run(ui.pending), null);
});

test("the first answer wins; a later one is ignored", async () => {
  const { ui, events } = await withUi();
  const fiber = Effect.runFork(ui.ask(prompts.optionOrTextPrompt));
  const prompt = await pendingPrompt(ui);
  assert.equal(await run(ui.answer(prompt, "first")), "taken");
  assert.equal(await run(ui.answer(prompt, "second")), "notWaiting");
  assert.equal(await run(Fiber.join(fiber)), "first");
  assert.equal(events.filter((e) => e._tag === "Answered").length, 1);
});

test("q at an ask prompt and /quit at a message prompt stop the run, as src/input.ts reads them", async () => {
  const { ui } = await withUi();
  const stopped = async (effect: Effect.Effect<string, RunError>, answer: string) => {
    const fiber = Effect.runFork(effect);
    await run(ui.answer(await pendingPrompt(ui), answer));
    const exit = await run(Effect.exit(Fiber.join(fiber)));
    assert.ok(Exit.isFailure(exit) && String(exit.cause).includes("UserStopped"), `${answer} did not stop`);
  };
  await stopped(ui.ask(prompts.optionOrTextPrompt), "q");
  await stopped(ui.askMessage(prompts.clarificationMessagePrompt), "/quit");
  const fiber = Effect.runFork(ui.askMessage(prompts.clarificationMessagePrompt));
  await run(ui.answer(await pendingPrompt(ui), "q"));
  assert.equal(await run(Fiber.join(fiber)), "q", "q is a message like any other");
});

test("two concurrent asks are asked one after the other and answered in order", async () => {
  const { ui, events } = await withUi();
  const first = Effect.runFork(ui.ask("first > "));
  const second = Effect.runFork(ui.ask("second > "));
  const p1 = await pendingPrompt(ui);
  await sleep(10);
  assert.equal(events.filter((e) => e._tag === "Asked").length, 1, "the second prompt was shown before the first was answered");
  await run(ui.answer(p1, "one"));
  assert.equal(await run(Fiber.join(first)), "one");
  const p2 = await pendingPrompt(ui);
  assert.notEqual(p2, p1);
  await run(ui.answer(p2, "two"));
  assert.equal(await run(Fiber.join(second)), "two");
});

test("interrupting a waiting ask clears the pending prompt, and a late answer is refused", async () => {
  const { ui } = await withUi();
  const fiber = Effect.runFork(ui.ask(prompts.optionOrTextPrompt));
  const prompt = await pendingPrompt(ui);
  await run(Fiber.interrupt(fiber));
  assert.equal(await run(ui.pending), null);
  assert.equal(await run(ui.answer(prompt, "late")), "notWaiting");
});

// Finding 11 of docs/gui-review.md (src/webUi.ts:61): an answer interrupted while Answered is being delivered is not lost.
test("an answer interrupted while Answered is in the sink still resolves the asking fiber", async () => {
  const entered = await run(Deferred.make<void>());
  const release = await run(Deferred.make<void>());
  const ui = await run(makeWebUi((e) => (e._tag === "Answered" ? Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))) : Effect.void)));
  const asking = Effect.runFork(ui.ask(prompts.decisionPrompt));
  const prompt = await pendingPrompt(ui);
  const answering = Effect.runFork(ui.answer(prompt, "the decision"));
  await run(Deferred.await(entered));
  const interruption = Effect.runFork(Fiber.interrupt(answering));
  await run(Deferred.succeed(release, undefined));
  await run(Fiber.await(interruption));
  const asked = await within("the asking fiber's end", run(Fiber.await(asking)));
  assert.ok(Exit.isSuccess(asked), "the asking fiber was stranded");
  assert.ok(Exit.isSuccess(asked) && asked.value === "the decision");
  assert.equal(await run(ui.pending), null);
  assert.equal(await run(ui.answer(prompt, "again")), "notWaiting");
});

test("of two concurrent answers to one prompt exactly one is taken", async () => {
  const { ui, events } = await withUi();
  const asking = Effect.runFork(ui.ask(prompts.decisionPrompt));
  const prompt = await pendingPrompt(ui);
  const taken = await run(Effect.all([ui.answer(prompt, "one"), ui.answer(prompt, "two")], { concurrency: 2 }));
  assert.deepEqual(taken.filter((t) => t === "taken").length, 1);
  assert.equal(events.filter((e) => e._tag === "Answered").length, 1);
  await run(Fiber.join(asking));
});

// ---- Issue #185: the countdown on the server's clock, the hold and the expiry ----

type Held = ReturnType<typeof heldClock>;
/** A Ui whose every Effect runs with the held clock as its Clock, a scoped handle it returns included (issue #258). */
const onClock = <A>(value: A, clock: Clock.Clock): A => {
  const wrap = (v: unknown): unknown =>
    Effect.isEffect(v)
      ? (v as Effect.Effect<unknown, unknown, unknown>).pipe(Effect.map(wrap), Effect.provideService(Clock.Clock, clock))
      : typeof v === "function"
        ? (...args: unknown[]) => wrap((v as (...a: unknown[]) => unknown)(...args))
        : typeof v === "object" && v !== null && Object.values(v).some((m) => typeof m === "function" || Effect.isEffect(m))
          ? Object.fromEntries(Object.entries(v).map(([k, m]) => [k, wrap(m)]))
          : v;
  return wrap(value) as A;
};
/**
 * A Ui with its countdown read from `limitMs`, on a held clock (issue #258): the countdown's start, its timer and the
 * answer's deadline check all read the one clock, which only the test advances, so no countdown fires by the load.
 */
const withTiming = async (limitMs: Effect.Effect<number | null>): Promise<{ ui: WebUi; events: RunEvent[]; held: Held }> => {
  const events: RunEvent[] = [];
  const held = heldClock(0);
  const ui = await run(makeWebUi((e) => Effect.sync(() => void events.push(e)), { limitMs }));
  return { ui: onClock(ui, held.clock), events, held };
};
/** Advances the held clock by `ms` once a sleep of `ms` is registered: the countdown's timer, when it is the one pending. */
const throughLimit = async (held: Held, ms: number): Promise<void> => {
  await held.sleepRegistered(ms);
  held.advance(ms);
};
/** Lets the event loop turn once, so an Effect resumed by the held clock runs; nothing time-based is left to happen. */
const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
const question = (n: number, text: string): RunEvent extends never ? never : Parameters<WebUi["notify"]>[0] => ({
  _tag: "QuestionPresented",
  question: {
    number: n,
    origin: { kind: "planner", heading: "Planning phase 1" },
    context: [],
    history: [],
    question: [{ text, ref: "", code: false }],
    explanations: [],
    options: [],
    attached: null,
  },
} as unknown as Parameters<WebUi["notify"]>[0]);
const askedOf = (events: RunEvent[]) => events.filter((e): e is Extract<RunEvent, { _tag: "Asked" }> => e._tag === "Asked");

test("a Ui on the held clock times its countdown there: the limit is a pending sleep of the held clock", async () => {
  const { ui, held } = await withTiming(Effect.succeed(70));
  const fiber = Effect.runFork(ui.ask(prompts.decisionPrompt));
  await pendingPrompt(ui);
  await waitUntil(() => held.pending().includes(70), "the countdown's sleep on the held clock");
  await run(Fiber.interrupt(fiber));
});

test("a counting prompt carries the wait the server times, and expires with NoAnswer naming the question", async () => {
  const limit = 60;
  const { ui, events, held } = await withTiming(Effect.succeed(limit));
  await run(ui.notify(question(4, "Which format?")));
  const exit = Effect.runPromiseExit(ui.ask(prompts.decisionPrompt));
  const prompt = await pendingPrompt(ui);
  const countdown = askedOf(events)[0].countdown;
  assert.ok(countdown !== null);
  // The seam: the length the page counts down is the one the server times, from one value.
  assert.equal(countdown.untilMs - countdown.fromMs, limit);
  await held.sleepRegistered(limit);
  assert.ok(!events.some((e) => e._tag === "AnswerExpired"), "the prompt expired before its limit passed");
  held.advance(limit);
  const result = await exit;
  assert.ok(Exit.isFailure(result));
  const error = result.cause.reasons.find((r) => r._tag === "Fail");
  assert.deepEqual(error?._tag === "Fail" && { ...error.error }, { _tag: "NoAnswer", where: prompts.decisionPrompt, seconds: 0, question: { number: 4, text: "Which format?" } });
  assert.deepEqual(events.at(-1), { _tag: "AnswerExpired", prompt, seconds: 0 });
  assert.equal(await run(ui.answer(prompt, "late")), "expired");
  assert.equal(await run(ui.pending), null);
});

test("an answer before the end is taken; nothing expires afterward", async () => {
  const { ui, events, held } = await withTiming(Effect.succeed(80));
  const fiber = Effect.runFork(ui.ask(prompts.decisionPrompt));
  const prompt = await pendingPrompt(ui);
  await held.sleepRegistered(80);
  assert.equal(await run(ui.answer(prompt, "yes")), "taken");
  assert.equal(await run(Fiber.join(fiber)), "yes");
  assert.ok(!held.pending().includes(80), "the countdown's timer outlived the answer");
  held.advance(80);
  assert.ok(!events.some((e) => e._tag === "AnswerExpired"));
});

test("a late timer: an answer after the deadline is refused as expired and fails the ask; a hold then is refused", async () => {
  const release = await run(Deferred.make<void>());
  let reads = 0;
  // The first read times the prompt; the timer's own read at the deadline is held back.
  const limitMs = Effect.suspend(() => (++reads === 1 ? Effect.succeed(30) : Deferred.await(release).pipe(Effect.as(30))));
  const { ui, events, held } = await withTiming(limitMs);
  const exit = Effect.runPromiseExit(ui.ask(prompts.decisionPrompt));
  const prompt = await pendingPrompt(ui);
  await throughLimit(held, 30);
  assert.equal(await run(ui.hold(prompt)), false);
  // The answer's own read of the limit is the third; it is released so the answer can see that the chain still holds.
  await run(Deferred.succeed(release, undefined));
  assert.equal(await run(ui.answer(prompt, "too late")), "expired");
  const result = await exit;
  assert.ok(Exit.isFailure(result));
  assert.ok(!events.some((e) => e._tag === "Answered"));
  assert.equal(events.filter((e) => e._tag === "AnswerExpired").length, 1);
});

test("a hold before the end stops the countdown for good; the answer is still taken", async () => {
  let reads = 0;
  const { ui, events, held } = await withTiming(Effect.sync(() => (++reads, 50)));
  const fiber = Effect.runFork(ui.ask(prompts.decisionPrompt));
  const prompt = await pendingPrompt(ui);
  assert.equal(await run(ui.hold(prompt)), true);
  assert.equal(await run(ui.hold(prompt)), false);
  assert.deepEqual(events.at(-1), { _tag: "CountdownStopped", prompt, reason: "held" });
  // The hold leaves the timer pending; at its deadline it reads the limit again and finds the prompt held.
  await throughLimit(held, 50);
  await waitUntil(() => reads >= 2, "read of the limit at the held countdown's deadline");
  await turn();
  assert.ok(!events.some((e) => e._tag === "AnswerExpired"));
  assert.equal(await run(ui.answer(prompt, "done")), "taken");
  assert.equal(await run(Fiber.join(fiber)), "done");
});

test("no limit at the ask: no countdown; the limit gone at the deadline: CountdownStopped(chainOff), then it waits", async () => {
  const none = await withTiming(Effect.succeed(null));
  const f1 = Effect.runFork(none.ui.ask(prompts.decisionPrompt));
  const p1 = await pendingPrompt(none.ui);
  assert.equal(askedOf(none.events)[0].countdown, null);
  assert.deepEqual(none.held.pending(), []);
  assert.equal(await run(none.ui.answer(p1, "a")), "taken");
  await run(Fiber.join(f1));
  let reads = 0;
  const off = await withTiming(Effect.sync(() => (++reads === 1 ? 30 : null)));
  const f2 = Effect.runFork(off.ui.ask(prompts.decisionPrompt));
  const p2 = await pendingPrompt(off.ui);
  await throughLimit(off.held, 30);
  await waitUntil(() => off.events.some((e) => e._tag === "CountdownStopped"), "CountdownStopped(chainOff)");
  assert.deepEqual(off.events.at(-1), { _tag: "CountdownStopped", prompt: p2, reason: "chainOff" });
  assert.equal(await run(off.ui.answer(p2, "b")), "taken");
  assert.equal(await run(Fiber.join(f2)), "b");
});

// Work review 1 of issue #185 (W1-R1-3): the hold carried after /decide or /terms applies only to the prompt that presents
// the same question again; a question asked in between, inside decision support or the terms request, counts down.
for (const request of ["/decide", "/terms"]) {
  test(`an answer ${request} makes only the same question presented again start held`, async () => {
    const { ui, events } = await withTiming(Effect.succeed(5_000));
    for (const [n, answer] of [[3, request], [4, "x"], [3, "y"], [5, "z"]] as const) {
      await run(ui.notify(question(n, `Question ${n}?`)));
      const fiber = Effect.runFork(ui.ask(prompts.decisionPrompt));
      await run(ui.answer(await pendingPrompt(ui), answer));
      await run(Fiber.join(fiber));
    }
    assert.deepEqual(askedOf(events).map((a) => a.countdown !== null), [true, true, false, true]);
  });
}
// Work review 3 of issue #185 (W3-R1-1): the carried holds are kept per question, so a decision asked inside a decision
// keeps both: the inner question and the outer one each return held.
test("nested /decide answers: each question presented again starts held", async () => {
  const { ui, events } = await withTiming(Effect.succeed(5_000));
  for (const [n, answer] of [[3, "/decide"], [4, "/decide"], [4, "x"], [3, "y"], [5, "z"]] as const) {
    await run(ui.notify(question(n, `Question ${n}?`)));
    const fiber = Effect.runFork(ui.ask(prompts.decisionPrompt));
    await run(ui.answer(await pendingPrompt(ui), answer));
    await run(Fiber.join(fiber));
  }
  assert.deepEqual(askedOf(events).map((a) => a.countdown !== null), [true, true, false, false, true]);
});
// Issue #217: a "/decide" or "/terms" answered at the question's frame is rejected by askOffering, so it keeps the hold
// the "/terms" before it carried, and the question presented again with its explanations starts held.
for (const rejected of ["/decide", "/terms"]) {
  test(`a ${rejected} answered at the frame keeps the carried hold`, async () => {
    const { ui, events } = await withTiming(Effect.succeed(5_000));
    await run(ui.notify(question(1, "Question 1?")));
    const first = Effect.runFork(ui.ask(prompts.decisionPrompt));
    await run(ui.answer(await pendingPrompt(ui), "/terms"));
    await run(Fiber.join(first));
    const work = await run(Deferred.make<string>());
    const framed = Effect.runFork(Effect.scoped(Effect.gen(function* () {
      const h = yield* ui.enterQuestion(1);
      const during = yield* h.askDuring(prompts.decisionPrompt, "line", Deferred.await(work));
      const after = yield* h.askDuring(prompts.decisionPrompt, "line", Deferred.await(work));
      return [during, after];
    })));
    const prompt = await framePrompt(events, 1);
    assert.equal(await run(ui.answer(prompt, rejected)), "taken");
    await framePrompt(events, 1, 2);
    await run(Deferred.succeed(work, "terms"));
    await run(Fiber.join(framed));
    await run(ui.notify(question(1, "Question 1?")));
    const again = Effect.runFork(ui.ask(prompts.decisionPrompt));
    await pendingPrompt(ui);
    const asked = askedOf(events);
    assert.equal(asked[asked.length - 1].countdown, null, "the question presented again starts held");
    await run(Fiber.interrupt(again));
  });
}
// Work review 2 of issue #217 (W2-R1-1): the Ui cannot know whether the asking accepts an answer, so any answer at the
// frame keeps the carry; an ordinary answer the asking rejects reopens the frame, and the question returns held.
test("an ordinary answer rejected at the frame keeps the carried hold", async () => {
  const { ui, events } = await withTiming(Effect.succeed(5_000));
  await run(ui.notify(question(1, "Question 1?")));
  const first = Effect.runFork(ui.ask(prompts.decisionPrompt));
  await run(ui.answer(await pendingPrompt(ui), "/terms"));
  await run(Fiber.join(first));
  const work = await run(Deferred.make<string>());
  const framed = Effect.runFork(Effect.scoped(Effect.gen(function* () {
    const h = yield* ui.enterQuestion(1);
    yield* h.askDuring(prompts.decisionPrompt, "line", Deferred.await(work));
    return yield* h.askDuring(prompts.decisionPrompt, "line", Deferred.await(work));
  })));
  assert.equal(await run(ui.answer(await framePrompt(events, 1), "x")), "taken");
  await framePrompt(events, 1, 2);
  await run(Deferred.succeed(work, "terms"));
  await run(Fiber.join(framed));
  await run(ui.notify(question(1, "Question 1?")));
  const again = Effect.runFork(ui.ask(prompts.decisionPrompt));
  await pendingPrompt(ui);
  const asked = askedOf(events);
  assert.equal(asked[asked.length - 1].countdown, null, "the question presented again starts held");
  await run(Fiber.interrupt(again));
});
// W2-R1-1: an accepted answer at the frame clears the carry when the frame is removed answered.
test("an answer accepted at the frame clears the carried hold", async () => {
  const { ui, events } = await withTiming(Effect.succeed(5_000));
  await run(ui.notify(question(1, "Question 1?")));
  const first = Effect.runFork(ui.ask(prompts.decisionPrompt));
  await run(ui.answer(await pendingPrompt(ui), "/terms"));
  await run(Fiber.join(first));
  const work = await run(Deferred.make<string>());
  const framed = Effect.runFork(Effect.scoped(Effect.flatMap(ui.enterQuestion(1), (h) => h.askDuring(prompts.decisionPrompt, "line", Deferred.await(work)))));
  assert.equal(await run(ui.answer(await framePrompt(events, 1), "1")), "taken");
  await run(Fiber.join(framed));
  await run(ui.notify(question(1, "Question 1?")));
  const again = Effect.runFork(ui.ask(prompts.decisionPrompt));
  await pendingPrompt(ui);
  const asked = askedOf(events);
  assert.notEqual(asked[asked.length - 1].countdown, null, "the carry is gone");
  await run(Fiber.interrupt(again));
});
test("an answer /decide with no question presented carries nothing", async () => {
  const { ui, events } = await withTiming(Effect.succeed(5_000));
  for (const answer of ["/decide", "x"]) {
    const fiber = Effect.runFork(ui.ask(prompts.decisionPrompt));
    await run(ui.answer(await pendingPrompt(ui), answer));
    await run(Fiber.join(fiber));
  }
  assert.deepEqual(askedOf(events).map((a) => a.countdown !== null), [true, true]);
});

test("an interruption during the countdown withdraws the prompt and publishes no expiry", async () => {
  const { ui, events, held } = await withTiming(Effect.succeed(60));
  const fiber = Effect.runFork(ui.ask(prompts.decisionPrompt));
  await pendingPrompt(ui);
  await held.sleepRegistered(60);
  await run(Fiber.interrupt(fiber));
  assert.ok(!held.pending().includes(60), "the countdown's timer outlived the interruption");
  held.advance(60);
  assert.equal(await run(ui.pending), null);
  assert.ok(!events.some((e) => e._tag === "AnswerExpired"));
});

// ---- issue #153: the question open beside its decision ------------------------------------------------------------

/** The Asked events published for a prompt. */
const askedFor = (events: readonly RunEvent[], prompt: number) => events.filter((e) => e._tag === "Asked" && e.prompt === prompt);
/** Waits until the events hold a frame's Asked (one with `deciding`) for the question, and returns its prompt. */
const framePrompt = (events: readonly RunEvent[], question: number, count = 1): Promise<number> =>
  awaited(() => lastAsked(events, (e) => e.deciding === question, count), `frame opened for question ${question}`);
/** Waits until the pending prompt is a different one from `not`. */
const pendingOther = (ui: WebUi, not: number): Promise<number> =>
  awaited(async () => {
    const p = await run(ui.pending);
    return p !== null && p.prompt !== not ? p.prompt : undefined;
  }, "other pending prompt");

test("a frame's Asked carries the question it decides and no countdown; an answer to it is returned as Answered", async () => {
  const { ui, events } = await withUi();
  const work = await run(Deferred.make<string>());
  const fiber = Effect.runFork(Effect.scoped(Effect.flatMap(ui.enterQuestion(4), (h) => h.askDuring(prompts.decisionPrompt, "line", Deferred.await(work)))));
  const prompt = await framePrompt(events, 4);
  const asked = askedFor(events, prompt)[0];
  assert.ok(asked._tag === "Asked" && asked.countdown === null && asked.deciding === 4);
  assert.equal((await run(ui.pending))?.prompt, prompt);
  assert.equal(await run(ui.answer(prompt, "2")), "taken");
  assert.deepEqual(await run(Fiber.join(fiber)), { _tag: "Answered", text: "2" });
  assert.equal(await run(ui.pending), null);
});

// Issue #217: the page keeps a question answered at its frame until the server says the answer was accepted, which the
// frame's close says: a frame answered when its asking ends publishes PromptClosed; one reopened, or withdrawn, does not.
test("a frame answered when its Scope closes publishes PromptClosed after Answered", async () => {
  const { ui, events } = await withUi();
  const work = await run(Deferred.make<string>());
  const fiber = Effect.runFork(Effect.scoped(Effect.flatMap(ui.enterQuestion(1), (h) => h.askDuring(prompts.decisionPrompt, "line", Deferred.await(work)))));
  const prompt = await framePrompt(events, 1);
  assert.equal(await run(ui.answer(prompt, "2")), "taken");
  await run(Fiber.join(fiber));
  const tags = events.map((e) => e._tag);
  assert.deepEqual(events[events.length - 1], { _tag: "PromptClosed", prompt });
  assert.equal(tags.lastIndexOf("Answered"), tags.length - 2);
});
test("a frame answered and reopened, then withdrawn, publishes no PromptClosed", async () => {
  const { ui, events } = await withUi();
  const work = await run(Deferred.make<string>());
  const fiber = Effect.runFork(Effect.scoped(Effect.gen(function* () {
    const h = yield* ui.enterQuestion(1);
    yield* h.askDuring(prompts.decisionPrompt, "line", Deferred.await(work));
    return yield* h.askDuring(prompts.decisionPrompt, "line", Deferred.await(work));
  })));
  const prompt = await framePrompt(events, 1);
  assert.equal(await run(ui.answer(prompt, "/decide")), "taken");
  await framePrompt(events, 1, 2);
  assert.ok(!events.some((e) => e._tag === "PromptClosed"));
  await run(Deferred.succeed(work, "done"));
  await run(Fiber.join(fiber));
  assert.ok(events.some((e) => e._tag === "PromptWithdrawn"));
  assert.ok(!events.some((e) => e._tag === "PromptClosed"));
});

test("work finishing first gives Done, withdraws the prompt, and a later answer to it is refused", async () => {
  const { ui, events } = await withUi();
  const work = await run(Deferred.make<string>());
  const fiber = Effect.runFork(Effect.scoped(Effect.flatMap(ui.enterQuestion(1), (h) => h.askDuring(prompts.decisionPrompt, "line", Deferred.await(work)))));
  const prompt = await framePrompt(events, 1);
  await run(Deferred.succeed(work, "analysis"));
  assert.deepEqual(await run(Fiber.join(fiber)), { _tag: "Done", value: "analysis" });
  assert.deepEqual(events[events.length - 1], { _tag: "PromptWithdrawn", prompt });
  assert.equal(await run(ui.answer(prompt, "1")), "notWaiting");
});

test("an answer before the work's close wins even when the work finishes afterwards", async () => {
  const { ui, events } = await withUi();
  const work = await run(Deferred.make<string>());
  const gate = await run(Deferred.make<void>());
  const fiber = Effect.runFork(
    Effect.scoped(Effect.flatMap(ui.enterQuestion(1), (h) => h.askDuring(prompts.decisionPrompt, "line", Deferred.await(gate).pipe(Effect.andThen(Deferred.await(work)))))),
  );
  const prompt = await framePrompt(events, 1);
  assert.equal(await run(ui.answer(prompt, "1")), "taken");
  await run(Deferred.succeed(gate, undefined));
  await run(Deferred.succeed(work, "late"));
  assert.deepEqual(await run(Fiber.join(fiber)), { _tag: "Answered", text: "1" });
  assert.equal(events.filter((e) => e._tag === "PromptWithdrawn").length, 0);
});

test("a foreground question asked inside the work takes the frame's place; its answer brings the frame back under its own number", async () => {
  const { ui, events } = await withUi();
  const inner = await run(Deferred.make<string>());
  const work = Effect.gen(function* () {
    const answer = yield* ui.ask(prompts.limitPrompt);
    yield* Deferred.succeed(inner, answer);
    return yield* Effect.never;
  });
  const fiber = Effect.runFork(Effect.scoped(Effect.flatMap(ui.enterQuestion(1), (h) => h.askDuring(prompts.decisionPrompt, "line", work))));
  const frame = await framePrompt(events, 1);
  const fore = await pendingOther(ui, frame);
  assert.equal(await run(ui.answer(frame, "1")), "notWaiting");
  assert.equal(await run(ui.answer(fore, "3")), "taken");
  assert.equal(await run(Deferred.await(inner)), "3");
  assert.equal(askedFor(events, frame).length, 2, "the frame's Asked is published again");
  assert.deepEqual(askedFor(events, frame)[1], askedFor(events, frame)[0]);
  assert.equal((await run(ui.pending))?.prompt, frame);
  assert.equal(await run(ui.answer(frame, "2")), "taken");
  assert.deepEqual(await run(Fiber.join(fiber)), { _tag: "Answered", text: "2" });
});

test("a nested question's whole asking blocks the outer frame until its scope closes", async () => {
  const { ui, events } = await withUi();
  const innerWork = await run(Deferred.make<string>());
  const innerDone = await run(Deferred.make<void>());
  const release = await run(Deferred.make<void>());
  // The decision's loop asks a question with its own offer: entered first, asked in the foreground, answered /decide, then a
  // text the asker rejects and asks again, then /decide, then held open beside its own decision.
  const nested = Effect.scoped(
    Effect.gen(function* () {
      const h = yield* ui.enterQuestion(2);
      const first = yield* ui.ask(prompts.limitPrompt);
      assert.equal(first, "bad");
      const second = yield* ui.ask(prompts.limitPrompt);
      assert.equal(second, "/decide");
      const during = yield* h.askDuring(prompts.limitPrompt, "line", Deferred.await(innerWork));
      const again = yield* h.askDuring(prompts.limitPrompt, "line", Deferred.await(innerWork));
      yield* Deferred.succeed(innerDone, undefined);
      yield* Deferred.await(release);
      return [during, again] as const;
    }),
  );
  const outer = Effect.runFork(Effect.scoped(Effect.flatMap(ui.enterQuestion(1), (h) => h.askDuring(prompts.decisionPrompt, "line", Effect.andThen(nested, Effect.never)))));
  const outerPrompt = await framePrompt(events, 1);
  const outerAsked = () => askedFor(events, outerPrompt).length;
  const fore = await pendingOther(ui, outerPrompt);
  assert.equal(await run(ui.answer(fore, "bad")), "taken");
  assert.equal(await run(ui.answer(outerPrompt, "1")), "notWaiting");
  const fore2 = await pendingOther(ui, fore);
  assert.equal(await run(ui.answer(fore2, "/decide")), "taken");
  const innerPrompt = await framePrompt(events, 2);
  assert.equal(outerAsked(), 1, "no outer Asked between the nested answers");
  assert.equal(await run(ui.answer(outerPrompt, "1")), "notWaiting");
  assert.equal(await run(ui.answer(innerPrompt, "4")), "taken");
  const innerAgain = await framePrompt(events, 2, 2);
  assert.equal(innerAgain, innerPrompt + 1, "the second askDuring opens a new prompt in the same frame");
  assert.equal(outerAsked(), 1, "the outer frame stays blocked between the two askings of one handle");
  await run(Deferred.succeed(innerWork, "analysis"));
  await run(Deferred.await(innerDone));
  assert.equal(await run(ui.answer(outerPrompt, "1")), "notWaiting", "blocked until the nested scope closes");
  assert.equal(outerAsked(), 1);
  await run(Deferred.succeed(release, undefined));
  await framePrompt(events, 1, 2);
  assert.equal(await run(ui.answer(outerPrompt, "1")), "taken");
  assert.deepEqual(await run(Fiber.join(outer)), { _tag: "Answered", text: "1" });
});

test("q at a line frame and /quit at a message frame stop the run", async () => {
  const { ui, events } = await withUi();
  const stopped = async (kind: "line" | "message", question: number, answer: string) => {
    const fiber = Effect.runFork(Effect.scoped(Effect.flatMap(ui.enterQuestion(question), (h) => h.askDuring(prompts.decisionPrompt, kind, Effect.never))));
    await run(ui.answer(await framePrompt(events, question), answer));
    const exit = await run(Effect.exit(Fiber.join(fiber)));
    assert.ok(Exit.isFailure(exit) && String(exit.cause).includes("UserStopped"), `${answer} did not stop`);
  };
  await stopped("line", 1, "q");
  await stopped("message", 2, "/quit");
});

test("closing a frame's scope removes it: the prompt is no longer pending", async () => {
  const { ui, events } = await withUi();
  const fiber = Effect.runFork(Effect.scoped(Effect.flatMap(ui.enterQuestion(1), (h) => h.askDuring(prompts.decisionPrompt, "line", Effect.never))));
  const prompt = await framePrompt(events, 1);
  await run(Fiber.interrupt(fiber));
  assert.equal(await run(ui.pending), null);
  assert.equal(await run(ui.answer(prompt, "1")), "notWaiting");
});

test("issue #49: output goes to the live channel alone, never to the run's events", async () => {
  const events: RunEvent[] = [];
  const live: OutputEvent[] = [];
  const ui = await run(makeWebUi((e) => Effect.sync(() => void events.push(e)), undefined, (e) => Effect.sync(() => void live.push(e))));
  const event: OutputEvent = { _tag: "Touched", name: "Read a.txt" };
  await run(ui.output(event));
  assert.deepEqual(live, [event]);
  assert.deepEqual(events, []);
});

test("issue #215: a wait opened through openWait is ended through endWait, and ends early", async () => {
  const { ui } = await withUi();
  const [first, end, again] = await run(
    Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* ui.openWait;
        const fiber = yield* Effect.forkChild(handle.sleepUntil(Date.UTC(2100, 0, 1)));
        yield* Effect.yieldNow;
        const first = yield* ui.endWait(handle.id);
        return [first, yield* Fiber.join(fiber), yield* ui.endWait(handle.id)] as const;
      }),
    ),
  );
  assert.equal(first, "ended");
  assert.equal(end, "endedEarly");
  assert.equal(again, "alreadyEnded");
});

// ---- Issue #243: a question open beside the running run ----

/** Waits until the events hold an Asked with `beside` for the question, and returns its prompt. */
const besidePrompt = (events: readonly RunEvent[], question: number, count = 1): Promise<number> =>
  awaited(() => lastAsked(events, (e) => e.beside === question, count), `beside prompt opened for question ${question}`);
const recorder = () => {
  const taken: string[] = [];
  return { taken, onTaken: (t: string) => Effect.sync(() => { taken.push(t); return "kept" as const; }) };
};

test("a beside question is published with beside, no deciding and no countdown even where the run counts down; pending returns it", async () => {
  const { ui, events } = await withTiming(Effect.succeed(60_000));
  const r = recorder();
  const fiber = Effect.runFork(Effect.scoped(Effect.flatMap(ui.enterQuestion(3), (h) => h.askBeside(prompts.limitPrompt, "line", r.onTaken))));
  const prompt = await besidePrompt(events, 3);
  const asked = askedFor(events, prompt)[0];
  assert.ok(asked._tag === "Asked" && asked.beside === 3 && asked.deciding === null && asked.countdown === null);
  assert.equal((await run(ui.pending))?.prompt, prompt);
  await run(Fiber.interrupt(fiber));
});

test("an answer to a beside question calls onTaken before answer returns, askBeside returns it, and the scope's close publishes PromptClosed", async () => {
  const { ui, events } = await withUi();
  const r = recorder();
  const fiber = Effect.runFork(Effect.scoped(Effect.flatMap(ui.enterQuestion(1), (h) => h.askBeside(prompts.limitPrompt, "line", r.onTaken))));
  const prompt = await besidePrompt(events, 1);
  assert.equal(await run(ui.answer(prompt, "p")), "taken");
  assert.deepEqual(r.taken, ["p"], "onTaken ran inside the take");
  assert.equal(await run(Fiber.join(fiber)), "p");
  assert.deepEqual(events[events.length - 1], { _tag: "PromptClosed", prompt });
});

test("q at a beside question fails askBeside with UserStopped", async () => {
  const { ui, events } = await withUi();
  const r = recorder();
  const fiber = Effect.runFork(Effect.scoped(Effect.flatMap(ui.enterQuestion(1), (h) => h.askBeside(prompts.limitPrompt, "line", r.onTaken))));
  const prompt = await besidePrompt(events, 1);
  await run(ui.answer(prompt, "q"));
  const exit = await run(Fiber.await(fiber));
  assert.ok(Exit.isFailure(exit) && JSON.stringify(exit.cause).includes("UserStopped"));
});

test("interrupting a beside question publishes PromptCancelled and leaves nothing pending", async () => {
  const { ui, events } = await withUi();
  const r = recorder();
  const fiber = Effect.runFork(Effect.scoped(Effect.flatMap(ui.enterQuestion(1), (h) => h.askBeside(prompts.limitPrompt, "line", r.onTaken))));
  const prompt = await besidePrompt(events, 1);
  await run(Fiber.interrupt(fiber));
  assert.deepEqual(events[events.length - 1], { _tag: "PromptCancelled", prompt });
  assert.equal(await run(ui.pending), null);
  assert.deepEqual(r.taken, []);
});

test("a foreground ask stands over a beside question, which is published again under its own number after the answer", async () => {
  const { ui, events } = await withUi();
  const r = recorder();
  const beside = Effect.runFork(Effect.scoped(Effect.flatMap(ui.enterQuestion(1), (h) => h.askBeside(prompts.limitPrompt, "line", r.onTaken))));
  const prompt = await besidePrompt(events, 1);
  const fore = Effect.runFork(ui.ask(prompts.decisionPrompt));
  const forePrompt = await pendingOther(ui, prompt);
  assert.equal(await run(ui.answer(prompt, "p")), "notWaiting");
  assert.equal(await run(ui.answer(forePrompt, "1")), "taken");
  assert.equal(await run(Fiber.join(fore)), "1");
  assert.equal(askedFor(events, prompt).length, 2, "the beside Asked is published again");
  assert.equal((await run(ui.pending))?.prompt, prompt);
  await run(Fiber.interrupt(beside));
});

test("of two beside frames only the top one is shown; when it closes answered the lower one is published again", async () => {
  const { ui, events } = await withUi();
  const r = recorder();
  const lower = Effect.runFork(Effect.scoped(Effect.flatMap(ui.enterQuestion(1), (h) => h.askBeside(prompts.limitPrompt, "line", r.onTaken))));
  const lowerPrompt = await besidePrompt(events, 1);
  const upper = Effect.runFork(Effect.scoped(Effect.flatMap(ui.enterQuestion(2), (h) => h.askBeside(prompts.unchangedPrompt, "line", r.onTaken))));
  const upperPrompt = await besidePrompt(events, 2);
  assert.equal((await run(ui.pending))?.prompt, upperPrompt);
  assert.equal(await run(ui.answer(lowerPrompt, "p")), "notWaiting");
  assert.equal(await run(ui.answer(upperPrompt, "proceed")), "taken");
  await run(Fiber.join(upper));
  assert.equal(askedFor(events, lowerPrompt).length, 2);
  assert.equal((await run(ui.pending))?.prompt, lowerPrompt);
  await run(Fiber.interrupt(lower));
});

test("a beside question answered /decide, then askDuring on its frame: deciding, and closing the scope cancels that prompt", async () => {
  const { ui, events } = await withUi();
  const r = recorder();
  const reached = await run(Deferred.make<void>());
  const fiber = Effect.runFork(Effect.scoped(Effect.gen(function* () {
    const h = yield* ui.enterQuestion(5);
    yield* h.askBeside(prompts.withOffer(prompts.limitPrompt), "line", r.onTaken);
    return yield* h.askDuring(prompts.limitPrompt, "line", Deferred.succeed(reached, undefined).pipe(Effect.andThen(Effect.never)));
  })));
  const prompt = await besidePrompt(events, 5);
  await run(ui.answer(prompt, "/decide"));
  const during = await framePrompt(events, 5);
  const asked = askedFor(events, during)[0];
  assert.ok(asked._tag === "Asked" && asked.deciding === 5 && asked.beside === null);
  await run(Deferred.await(reached));
  await run(Fiber.interrupt(fiber));
  assert.deepEqual(events[events.length - 1], { _tag: "PromptCancelled", prompt: during });
  assert.equal(await run(ui.pending), null);
});

// W2-R2-2 of issue #243, raised again in work review 3: a beside question whose analysis finished (its deciding prompt
// withdrawn) and whose scope then closes before it is asked again is cancelled by its own beside prompt.
test("W2-R2-2: a beside frame closed after its analysis finished cancels the beside prompt after the PromptWithdrawn", async () => {
  const { ui, events } = await withUi();
  const r = recorder();
  const fiber = Effect.runFork(Effect.scoped(Effect.gen(function* () {
    const h = yield* ui.enterQuestion(6);
    yield* h.askBeside(prompts.withOffer(prompts.limitPrompt), "line", r.onTaken);
    return yield* h.askDuring(prompts.limitPrompt, "line", Effect.succeed("analysis"));
  })));
  const prompt = await besidePrompt(events, 6);
  await run(ui.answer(prompt, "/decide"));
  await run(Fiber.join(fiber));
  const withdrawn = events.findIndex((e) => e._tag === "PromptWithdrawn");
  const cancelled = events.findIndex((e) => e._tag === "PromptCancelled" && e.prompt === prompt);
  assert.ok(withdrawn >= 0, "the deciding prompt is withdrawn");
  assert.ok(cancelled > withdrawn, "the beside prompt is cancelled after the withdrawal");
  assert.equal(await run(ui.pending), null);
});

test("askDuring with onTaken calls it inside the take, before the asker resumes; without one nothing is cancelled", async () => {
  const { ui, events } = await withUi();
  const r = recorder();
  const work = await run(Deferred.make<string>());
  const fiber = Effect.runFork(Effect.scoped(Effect.flatMap(ui.enterQuestion(1), (h) => h.askDuring(prompts.decisionPrompt, "line", Deferred.await(work), r.onTaken))));
  const prompt = await framePrompt(events, 1);
  assert.equal(await run(ui.answer(prompt, "2")), "taken");
  assert.deepEqual(r.taken, ["2"]);
  await run(Fiber.join(fiber));
  const plain = Effect.runFork(Effect.scoped(Effect.flatMap(ui.enterQuestion(2), (h) => h.askDuring(prompts.decisionPrompt, "line", Effect.never))));
  await framePrompt(events, 2);
  await run(Fiber.interrupt(plain));
  assert.ok(!events.some((e) => e._tag === "PromptCancelled"), "a frame never used beside the run is not cancelled");
});

// W1-R1-1 of issue #243: the Ui asks onTaken before it publishes the answer, and an answer onTaken refuses is not taken.
test("W1-R1-1: an onTaken that refuses leaves the beside frame shown, publishes no Answered, and askBeside does not return", async () => {
  const { ui, events } = await withUi();
  const fiber = Effect.runFork(Effect.scoped(Effect.flatMap(ui.enterQuestion(1), (h) => h.askBeside(prompts.limitPrompt, "line", () => Effect.succeed("refused" as const)))));
  const prompt = await besidePrompt(events, 1);
  assert.equal(await run(ui.answer(prompt, "p")), "notWaiting");
  assert.ok(!events.some((e) => e._tag === "Answered"), "no Answered is published for a refused answer");
  assert.equal((await run(ui.pending))?.prompt, prompt, "the question is still shown");
  await sleep(10);
  assert.equal(fiber.pollUnsafe(), undefined, "askBeside has not returned");
  await run(Fiber.interrupt(fiber));
  assert.deepEqual(events[events.length - 1], { _tag: "PromptCancelled", prompt });
});

test("W1-R1-1: an onTaken that keeps is called before the Answered is published", async () => {
  const order: string[] = [];
  const events: RunEvent[] = [];
  const ui = await run(makeWebUi((e) => Effect.sync(() => { events.push(e); if (e._tag === "Answered") order.push("Answered"); })));
  const fiber = Effect.runFork(Effect.scoped(Effect.flatMap(ui.enterQuestion(1), (h) => h.askBeside(prompts.limitPrompt, "line", () => Effect.sync(() => { order.push("onTaken"); return "kept" as const; })))));
  const prompt = await besidePrompt(events, 1);
  assert.equal(await run(ui.answer(prompt, "p")), "taken");
  assert.deepEqual(order, ["onTaken", "Answered"]);
  assert.equal(await run(Fiber.join(fiber)), "p");
});
