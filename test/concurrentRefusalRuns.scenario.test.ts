// Issue #264 (W4-R2-1): a code review's parts run at once (issue #252), each call with its own run of refusals of a
// limit. Where both parts are refused with the same unreadable text at the same instants, their count-2 aggregate lines
// are the same text; each run's later refusal must replace its own entry and no other. In S50's roles (W1-R1-S50-1), the
// whole part's aggregate is written first (the step part's second turn waits for it), and the whole part, written
// first, is refused a third time while the step part succeeds: its entry, at the place it was written, names 3, and
// the step part's, after it, still names 2. A store that replaced the last occurrence of the text would put 3 into the
// step part's later entry and leave the whole part's at 2.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Clock, Effect, Fiber } from "effect";
import { USAGE_LIMIT_RETRY_SECONDS } from "../src/limitReset.ts";
import { exitCodeOf, program } from "../src/program.ts";
import type { StoreShape } from "../src/services.ts";
import type { UiEvent } from "../src/uiEvents.ts";
import type { WaitId } from "../src/waits.ts";
import { fakeTrackerOf, finished, heldClock, runDirOf, scriptedItem, scriptedStart, tempRepo, testWiring } from "./helpers.ts";

const RUN_LEVEL_MS = 60_000;
const START = Date.UTC(2026, 10, 27, 0, 13);
const RETRY_MS = USAGE_LIMIT_RETRY_SECONDS * 1000;
const UNREAD = "You've hit your usage limit. Try again later.";
type Waiting = Extract<UiEvent, { _tag: "UsageLimitWaiting" }>;
const waitingOf = (events: readonly UiEvent[]): Waiting[] => events.filter((e): e is Waiting => e._tag === "UsageLimitWaiting");
const digest = (text: string): string => `file:${createHash("sha256").update(text).digest("hex")}`;

const within = async (ms: number, done: () => boolean, why: () => string): Promise<void> => {
  const deadline = Date.now() + ms;
  while (!done()) {
    if (Date.now() > deadline) throw new Error(why());
    await new Promise((r) => setTimeout(r, 10));
  }
};

const runOf = () => {
  let opened: () => void = () => undefined;
  const wholeWritten = new Promise<void>((r) => (opened = r));
  const transitions: { before: string; after: string }[] = [];
  const seen: { store: StoreShape | null; mark: number | null } = { store: null, mark: null };
  let project = "";
  const read = () => fs.readFileSync(path.join(runDirOf(project), "conversation.md"), "utf8");
  const store = (s: StoreShape): StoreShape => ({
    ...s,
    converseEntry: (entry, text) =>
      Effect.gen(function* () {
        if (seen.store === null) {
          seen.store = s;
          seen.mark = yield* s.journalMark;
        }
        const before = read();
        const key = yield* s.converseEntry(entry, text);
        transitions.push({ before, after: read() });
        // The whole part's count-2 aggregate is the first entry handed out; the step part's second turn waits for it.
        if (entry === null) opened();
        return key;
      }),
  });
  const { wiring, probe } = testWiring(tempRepo(), {
    tracker: fakeTrackerOf([scriptedItem]),
    steps: [{ output: { questions_for_user: [] }, plan: "v1" }],
    reviews: [{ issues: [] }, { issues: [], failure: UNREAD }, { issues: [], failure: UNREAD }, { issues: [], failure: UNREAD }, { issues: [] }],
    partReviews: { "stage-1": [{ issues: [], failure: UNREAD }, { issues: [], failure: UNREAD, gate: () => wholeWritten }, { issues: [] }] },
    execs: [finished],
    execScripts: [{ reports: [["S1", "started"], ["S1", "done"]] }],
    store,
  });
  project = probe.project;
  const held = heldClock(START);
  const fiber = Effect.runFork(Effect.scoped(program(scriptedStart(probe.project), wiring)).pipe(Effect.provideService(Clock.Clock, held.clock)));
  const exit = () =>
    Promise.race([
      Effect.runPromise(Fiber.await(fiber)),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`the run did not end within ${RUN_LEVEL_MS / 1000} s`)), RUN_LEVEL_MS).unref()),
    ]);
  const retrySleeps = () => held.sleeps().filter((ms) => ms === RETRY_MS).length;
  /** Waits until `n` retry sleeps were registered and `waits` begin events published. */
  const reached = (n: number) =>
    within(RUN_LEVEL_MS, () => retrySleeps() >= n && waitingOf(probe.ui.notified).length >= n, () => `${n} waits expected; ${retrySleeps()} sleeps; ${waitingOf(probe.ui.notified).length} begun; all sleeps ${JSON.stringify(held.sleeps())}; said: ${JSON.stringify(probe.ui.said.slice(-4))}`);
  /** Both parts' first and second waits ran out; the whole part's third wait has begun. */
  const toThirdWait = async () => {
    await reached(2);
    held.advance(RETRY_MS);
    await reached(4);
    held.advance(RETRY_MS);
    await reached(5);
  };
  return { probe, held, fiber, exit, toThirdWait, transitions, seen, read };
};

/** The aggregate entries of conversation.md, in file order. */
const aggregates = (conversation: string): readonly string[] => conversation.split("\n\n").filter((e) => /the request was refused \d+ times/u.test(e));

const checkRecords = async (r: ReturnType<typeof runOf>): Promise<void> => {
  const { probe, transitions, seen } = r;
  for (const w of waitingOf(probe.ui.notified)) {
    const at = probe.ui.notified.indexOf(w);
    assert.ok(probe.ui.notified.slice(at).some((e) => e._tag === "UsageLimitWaitEnded" && e.wait === w.wait), `no end event for wait ${w.wait}`);
  }
  const usage = fs.readFileSync(path.join(runDirOf(probe.project), "usage.jsonl"), "utf8").split("\n").filter((l) => l !== "").map((l) => JSON.parse(l) as { kind?: string });
  assert.equal(usage.filter((l) => l.kind === "usage_limit_wait_began").length, waitingOf(probe.ui.notified).length, "began lines");
  assert.equal(usage.filter((l) => l.kind === "usage_limit_wait").length, waitingOf(probe.ui.notified).length, "end lines");
  assert.ok(seen.store !== null && seen.mark !== null);
  const own = (await Effect.runPromise(seen.store.ownWritesSince(seen.mark))).filter((w) => w.path === "conversation.md");
  for (const t of transitions) assert.ok(own.some((w) => w.before === digest(t.before) && w.after === digest(t.after)), "a replacement is not in the journal");
};
const checkEntries = (conversation: string): void => {
  const found = aggregates(conversation);
  assert.equal(found.length, 2, conversation);
  assert.match(found[0]!, /refused 3 times/u, `the whole part's entry, written first: ${found[0]}`);
  assert.match(found[1]!, /refused 2 times/u, `the step part's entry, written second: ${found[1]}`);
};

test("(a) the run written first refused a third time while the other succeeds: each entry in its own place", { timeout: 3 * RUN_LEVEL_MS }, async () => {
  const r = runOf();
  try {
    await r.toThirdWait();
    r.held.advance(RETRY_MS);
    const exit = await r.exit();
    assert.equal(exitCodeOf(exit), 0, r.read().slice(-2000));
    checkEntries(r.read());
    await checkRecords(r);
  } finally {
    await Effect.runPromise(Fiber.interrupt(r.fiber));
  }
});

test("(b) Stop task during the third wait: 130, each entry in its own place", { timeout: 3 * RUN_LEVEL_MS }, async () => {
  const r = runOf();
  try {
    await r.toThirdWait();
    await Effect.runPromise(Fiber.interrupt(r.fiber));
    assert.equal(exitCodeOf(await r.exit()), 130);
    checkEntries(r.read());
    await checkRecords(r);
  } finally {
    await Effect.runPromise(Fiber.interrupt(r.fiber));
  }
});

test("(c) the third wait ended early with its id: 0, each entry in its own place", { timeout: 3 * RUN_LEVEL_MS }, async () => {
  const r = runOf();
  try {
    await r.toThirdWait();
    const third = waitingOf(r.probe.ui.notified)[4]!;
    await Effect.runPromise(r.probe.ui.endWait(third.wait as WaitId));
    assert.equal(exitCodeOf(await r.exit()), 0, r.read().slice(-2000));
    checkEntries(r.read());
    await checkRecords(r);
  } finally {
    await Effect.runPromise(Fiber.interrupt(r.fiber));
  }
});
