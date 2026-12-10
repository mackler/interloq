// Issue #264 (W3-R4-1, W4-R1-S34-1): a refusal's announcement is published whole with its begin event, or not at all.
// The announcement (a run's first refusal: the separate refusal line where the wait line does not quote the refusal,
// then the wait line with its zone clause; a later refusal: the run's aggregate line) is held at one point while the
// exhaustion question is open beside the call (behavior 14): (w1) and (w2) after one of the first announcement's real
// writes began, (o) in the Ui's openWait before anything of the refusal is published, (p) after the first refusal's
// UsageLimitWaiting was published, (q) at the count-2 aggregate's say. Then (i) that question is answered Retry again,
// (ii) Stop task is pressed, or (iii) the wait is ended early, and only then is the hold released. Every case checks
// the lines said inside each announcement against the texts its writes added, the journal, the limit's complete
// entries of conversation.md, the page-only lines, every begin event's end event and the wait records.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { Clock, Effect, Fiber, Result } from "effect";
import { clockTimeOf, timeZoneOf, type LimitReset } from "../src/limitReset.ts";
import { exitCodeOf, program } from "../src/program.ts";
import * as prompts from "../src/prompts.ts";
import type { ConversationEntry, StoreShape, UiShape } from "../src/services.ts";
import type { UiEvent } from "../src/uiEvents.ts";
import type { WaitId } from "../src/waits.ts";
import { limitEntries } from "./limitEntries.ts";
import { codexRetryTextAt, finished, type PlanningStep, type ReviewStep, runDirOf, scriptedStart, steppingClock, tempRepo, testWiring } from "./helpers.ts";

const START = Date.UTC(2026, 10, 10, 1, 10);
const DAY_MS = 86_400_000;
const noQuestions = { questions_for_user: [] };
const conversationAt = (project: string): string => fs.readFileSync(path.join(runDirOf(project), "conversation.md"), "utf8");
type Waiting = Extract<UiEvent, { _tag: "UsageLimitWaiting" }>;
const waitingOf = (notified: readonly UiEvent[]): Waiting[] => notified.filter((e): e is Waiting => e._tag === "UsageLimitWaiting");
const codexText = (tail: string): string => `You've hit your usage limit. Visit https://chatgpt.com/codex/settings/usage to purchase more credits or ${tail}.`;
const UNREAD = "You've hit your usage limit. Try again later.";
const utc = Result.getOrThrow(timeZoneOf("UTC"));
const timeOfDay = (hour12: number, minute: number, meridiem: "am" | "pm"): LimitReset => ({ kind: "timeOfDay", at: { time: Result.getOrThrow(clockTimeOf(hour12, minute, meridiem)), zone: utc } });

type Agent = "codex" | "claude";
/** One basis's setup: the refusals before the held one (a prerequisite run), the held refusal, and a later refusal of the same limit. */
type Base = Readonly<{ name: string; agent: Agent; prerequisite: number; refusals: (count: number) => readonly (ReviewStep | PlanningStep)[]; lines: number }>;
const codexRefusal = (text: string): ReviewStep => ({ issues: [], failure: text });
const claudeLimit = (reset: LimitReset): PlanningStep => ({ limit: { reset, limitType: "five_hour" } });
const BASES: readonly Base[] = [
  { name: "noKnownEnd", agent: "codex", prerequisite: 0, refusals: (n) => Array.from({ length: n }, () => codexRefusal(UNREAD)), lines: 1 },
  { name: "reset", agent: "codex", prerequisite: 0, refusals: (n) => Array.from({ length: n }, () => codexRefusal(codexText(codexRetryTextAt(START + 2 * DAY_MS, "UTC")))), lines: 2 },
  { name: "pastReset", agent: "codex", prerequisite: 0, refusals: (n) => Array.from({ length: n }, () => codexRefusal(codexText(codexRetryTextAt(START - DAY_MS, "UTC")))), lines: 2 },
  {
    name: "noKnownEndPassed",
    agent: "codex",
    prerequisite: 1,
    refusals: (n) => [codexRefusal(codexText(codexRetryTextAt(START - DAY_MS, "UTC"))), ...Array.from({ length: n }, () => codexRefusal(codexText(codexRetryTextAt(START - 2 * DAY_MS, "UTC"))))],
    lines: 2,
  },
  { name: "noKnownEnd", agent: "claude", prerequisite: 0, refusals: (n) => Array.from({ length: n }, () => claudeLimit({ kind: "unknown" })), lines: 1 },
  { name: "reset", agent: "claude", prerequisite: 0, refusals: (n) => Array.from({ length: n }, () => claudeLimit(timeOfDay(3, 0, "am"))), lines: 2 },
  { name: "pastReset", agent: "claude", prerequisite: 0, refusals: (n) => Array.from({ length: n }, () => claudeLimit(timeOfDay(12, 30, "am"))), lines: 2 },
];
type Interruption = "i" | "ii" | "iii";
/** Where the refusal is held: during write 1 or 2 of the first announcement, in openWait, after the begin event, at the count-2 aggregate's say. */
type Hold = "w1" | "w2" | "o" | "p" | "q";

/** One entry of the case's log: an event, a line said, a write of conversation.md with its file before and after, or a wait's begin record. */
type LogEntry =
  | Readonly<{ kind: "notify"; event: UiEvent }>
  | Readonly<{ kind: "say"; text: string }>
  | Readonly<{ kind: "write"; added: string; before: string; after: string }>
  | Readonly<{ kind: "began" }>;

/** How many refusals of the limit follow the prerequisite: the held one, any before it in its run, and any after the interruption. */
const refusalCount = (hold: Hold, interruption: Interruption): number => (hold === "q" ? 2 : 1) + (interruption === "i" && hold !== "q" ? 1 : 0);

const setup = (base: Base, hold: Hold, interruption: Interruption) => {
  const refusals = base.refusals(refusalCount(hold, interruption));
  let reached: () => void = () => undefined;
  const atHold = new Promise<void>((r) => (reached = r));
  let release: () => void = () => undefined;
  const gate = new Promise<void>((r) => (release = r));
  const held = Effect.sync(() => reached()).pipe(Effect.andThen(Effect.promise(() => gate)));
  const log: LogEntry[] = [];
  let notified: readonly UiEvent[] = [];
  let writes = 0;
  let opened = 0;
  let aggregateSays = 0;
  const project = tempRepo();
  const read = () => {
    const file = path.join(runDirOf(project), "conversation.md");
    return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  };
  const seen: { store: StoreShape | null; mark: number | null } = { store: null, mark: null };
  const waitsSoFar = () => waitingOf(notified).length;
  const logged = (s: StoreShape, run: Effect.Effect<void, never, never> | Effect.Effect<void, unknown, never>, added: string) =>
    Effect.gen(function* () {
      if (seen.store === null) {
        seen.store = s;
        seen.mark = yield* s.journalMark;
      }
      const before = read();
      yield* run as Effect.Effect<void>;
      log.push({ kind: "write", added: added.trim(), before, after: read() });
    });
  const store = (s: StoreShape): StoreShape => {
    return {
      ...s,
      converse: (text) =>
        Effect.gen(function* () {
          yield* logged(s, s.converse(text), text);
          // Holds (w1) and (w2): the first announcement's write 1 or 2 has been made.
          if ((hold === "w1" || hold === "w2") && waitsSoFar() === base.prerequisite + 1) {
            writes++;
            if (writes === (hold === "w1" ? 1 : 2)) yield* held;
          }
        }),
      converseEntry: (entry, text) =>
        Effect.gen(function* () {
          let key: ConversationEntry | null = null;
          yield* logged(s, s.converseEntry(entry, text).pipe(Effect.tap((k) => Effect.sync(() => (key = k))), Effect.asVoid), text);
          return key!;
        }),
      recordLimitWaitBegan: (wait) => s.recordLimitWaitBegan(wait).pipe(Effect.tap(() => Effect.sync(() => log.push({ kind: "began" })))),
    };
  };
  // The scripted Ui is a class, so its own methods are kept by a Proxy rather than a spread.
  const wrapUi = (ui: UiShape): UiShape => {
    const notify: UiShape["notify"] = (event) =>
      ui.notify(event).pipe(
        Effect.tap(() => Effect.sync(() => log.push({ kind: "notify", event }))),
        // Hold (p): the held refusal's begin event has been published.
        Effect.tap(() => (hold === "p" && event._tag === "UsageLimitWaiting" && waitsSoFar() === base.prerequisite + 1 ? held : Effect.void)),
      );
    const say: UiShape["say"] = (text) =>
      Effect.gen(function* () {
        // Hold (q): the count-2 aggregate's say, the first say after the run's second begin event.
        if (hold === "q" && waitsSoFar() === base.prerequisite + 2 && aggregateSays++ === 0) yield* held;
        yield* ui.say(text);
        log.push({ kind: "say", text });
      });
    // Hold (o): the held refusal's openWait, the first wait opened after the prerequisite's once the question is open.
    const openWait: UiShape["openWait"] = Effect.gen(function* () {
      const presented = notified.some((e) => e._tag === "QuestionPresented");
      if (hold === "o" && presented && opened++ === base.prerequisite) yield* held;
      return yield* ui.openWait;
    });
    const own: Record<string, unknown> = { notify, say, openWait };
    return new Proxy(ui, {
      get(target, prop) {
        if (typeof prop === "string" && prop in own) return own[prop];
        const value = Reflect.get(target, prop);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  };
  const faulted = base.agent === "codex" ? ({ issues: [], fault: "stream disconnected" } satisfies ReviewStep) : ({ fault: "stream disconnected" } satisfies PlanningStep);
  const wiringOf = testWiring(project, {
    steps: base.agent === "claude" ? [faulted as PlanningStep, faulted as PlanningStep, ...(refusals as PlanningStep[]), { output: noQuestions, plan: "v1" }] : [{ output: noQuestions, plan: "v1" }],
    reviews: base.agent === "codex" ? [faulted as ReviewStep, faulted as ReviewStep, ...(refusals as ReviewStep[]), { issues: [] }, { issues: [] }] : [{ issues: [] }, { issues: [] }],
    execs: [finished],
    config: { maxTransportRetries: 1 },
    answers: interruption === "i" ? [{ beside: "r", when: () => atHold }] : [],
    store,
    wrapUi,
  });
  notified = wiringOf.probe.ui.notified;
  return { ...wiringOf, atHold, release, seen, log, project };
};

/** The announcement of a wait, as waitOutLimit writes it, from its notified event and the refusal's message. */
const announcement = (agent: Agent, w: Waiting, message: string): readonly string[] => [
  ...(prompts.waitLineQuotesRefusal(w.basis) ? [] : [prompts.limitRefusalLine(agent, message)]),
  prompts.usageLimitWaitLine(agent, w.limitType, w.basis, w.untilMs, message),
];
/** The line a wait that ran out ends with. */
const ranOutLine = (agent: Agent, w: Waiting): string =>
  w.basis.kind === "reset" ? prompts.usageLimitLiftedLine(agent, w.limitType, w.untilMs - w.fromMs) : prompts.usageLimitTryingAgainLine(agent, w.limitType);
const messageOf = (base: Base, index: number): string => {
  const step = base.refusals(index + 1)[index]!;
  return "failure" in step && typeof step.failure === "string" ? step.failure : "You've hit your session limit";
};
const entriesOf = (lines: readonly string[]): readonly string[] => limitEntries(lines.join("\n\n"));
/** The limit's entries, less the exhaustion question's record and its decision, which concern the transport faults. */
const limitLines = (conversation: string): readonly string[] =>
  limitEntries(conversation).filter((e) => !/could not be reached|^- r\. |^\*\*User decision:\*\*/u.test(e));
const digest = (text: string): string => `file:${createHash("sha256").update(text).digest("hex")}`;

/** The expected limit's entries of conversation.md after a case. */
const expectedEntries = (base: Base, hold: Hold, interruption: Interruption, waits: readonly Waiting[]): readonly string[] => {
  const agent = base.agent;
  const lines: string[] = [];
  for (let i = 0; i < base.prerequisite; i++) lines.push(...announcement(agent, waits[i]!, messageOf(base, i)), ranOutLine(agent, waits[i]!));
  const p = base.prerequisite;
  if (hold === "o") {
    // Nothing of the held refusal is published; with (i) the next refusal is a run's first and announces itself whole.
    if (interruption === "i") lines.push(...announcement(agent, waits[p]!, messageOf(base, p + 1)), ranOutLine(agent, waits[p]!));
    return entriesOf(lines);
  }
  const target = waits[p]!;
  lines.push(...announcement(agent, target, messageOf(base, p)));
  if (hold === "q") {
    const second = waits[p + 1]!;
    lines.push(ranOutLine(agent, target), prompts.limitRefusalsLine(agent, target.limitType, 2, target.fromMs, second.fromMs, second.untilMs));
    if (interruption === "iii") lines.push(prompts.waitEndedLine({ kind: "usageLimit", agent, limitType: target.limitType }));
    return entriesOf(lines);
  }
  if (interruption === "i") {
    const second = waits[p + 1]!;
    // A later refusal's lifted or trying-again line is said only; the run's one aggregate line is written.
    lines.push(prompts.limitRefusalsLine(agent, target.limitType, 2, target.fromMs, second.fromMs, second.untilMs));
  }
  if (interruption === "iii") lines.push(prompts.waitEndedLine({ kind: "usageLimit", agent, limitType: target.limitType }));
  return entriesOf(lines);
};

const CASES: readonly (readonly [Hold, Interruption])[] = [
  ...(["w1", "w2", "p", "q"] as const).flatMap((h) => (["i", "ii", "iii"] as const).map((i) => [h, i] as const)),
  ["o", "i"],
  ["o", "ii"],
];

for (const base of BASES) {
  for (const [hold, interruption] of CASES) {
    if (hold === "w2" && base.lines < 2) continue;
    test(`${base.agent} ${base.name} hold (${hold}) interruption (${interruption})`, async () => {
      const { wiring, probe, atHold, release, seen, log, project } = setup(base, hold, interruption);
      const { clock } = steppingClock(START);
      const fiber = Effect.runFork(Effect.scoped(program(scriptedStart(probe.project), wiring)).pipe(Effect.provideService(Clock.Clock, clock)));
      const ended = Effect.runPromise(Fiber.await(fiber)).then((x) => assert.fail(`the run ended before the hold: ${String(exitCodeOf(x))} ${probe.ui.said.slice(-3).join(" | ")} ${conversationAt(probe.project).slice(-700)}`));
      await Promise.race([atHold, ended]);
      let stopping: Promise<unknown> | null = null;
      if (interruption === "ii") stopping = Effect.runPromise(Fiber.interrupt(fiber));
      if (interruption === "iii") {
        const w = waitingOf(probe.ui.notified).at(-1)!;
        await Effect.runPromise(probe.ui.endWait(w.wait as WaitId));
      }
      await new Promise((r) => setTimeout(r, 200));
      release();
      if (stopping !== null) await stopping;
      const exit = await Effect.runPromise(Fiber.await(fiber));
      assert.equal(exitCodeOf(exit), interruption === "ii" ? 130 : 0);
      const waits = waitingOf(probe.ui.notified);
      const conversation = conversationAt(probe.project);
      // The final file: the limit's complete entries.
      assert.deepEqual(limitLines(conversation), expectedEntries(base, hold, interruption, waits), conversation);
      // Per announcement: the lines said between a begin event and its begin record (or its end event) are exactly the
      // texts that announcement's writes added, each write in the journal with its preimage and result.
      assert.ok(seen.store !== null && seen.mark !== null);
      const own = (await Effect.runPromise(seen.store.ownWritesSince(seen.mark))).filter((w) => w.path === "conversation.md");
      const announcements: { says: string[]; writes: Extract<LogEntry, { kind: "write" }>[] }[] = [];
      let current: (typeof announcements)[number] | null = null;
      let firstOfRun = new Map<number, boolean>();
      let lastWait: number | null = null;
      const pageOnly: { text: string; next: LogEntry | undefined }[] = [];
      for (let k = 0; k < log.length; k++) {
        const e = log[k]!;
        if (e.kind === "notify" && e.event._tag === "UsageLimitWaiting") {
          current = { says: [], writes: [] };
          announcements.push(current);
          lastWait = e.event.wait;
          continue;
        }
        if (current !== null && (e.kind === "began" || (e.kind === "notify" && e.event._tag === "UsageLimitWaitEnded"))) {
          if (lastWait !== null) firstOfRun.set(lastWait, current.writes.some((w) => w.after === w.before + `${w.added}\n\n`));
          current = null;
          continue;
        }
        if (current !== null && e.kind === "say") current.says.push(e.text);
        else if (current !== null && e.kind === "write") current.writes.push(e);
        else if (e.kind === "say" && lastWait !== null && firstOfRun.get(lastWait) === false && waits.some((w) => w.wait === lastWait && e.text === ranOutLine(base.agent, w)))
          pageOnly.push({ text: e.text, next: log[k + 1] });
      }
      for (const a of announcements) {
        assert.deepEqual(a.says, a.writes.map((w) => w.added), "an announcement's lines said and written differ");
        for (const w of a.writes) assert.ok(own.some((o) => o.before === digest(w.before) && o.after === digest(w.after)), `a write not in the journal: ${w.added}`);
      }
      // The lines said on the page only, after a later refusal's wait: no write of conversation.md follows them.
      for (const line of pageOnly) assert.notEqual(line.next?.kind, "write", `written: ${line.text}`);
      // The page events: every begin event is followed by its end event.
      for (const w of waits) {
        const at = probe.ui.notified.indexOf(w);
        assert.ok(probe.ui.notified.slice(at).some((e) => e._tag === "UsageLimitWaitEnded" && e.wait === w.wait), `no end event for wait ${w.wait}`);
      }
      // The wait records: one began and one end line per published wait.
      const usageFile = path.join(runDirOf(project), "usage.jsonl");
      const usage = (fs.existsSync(usageFile) ? fs.readFileSync(usageFile, "utf8") : "").split("\n").filter((l) => l !== "").map((l) => JSON.parse(l) as { kind?: string });
      assert.equal(usage.filter((l) => l.kind === "usage_limit_wait_began").length, waits.length, "began lines");
      assert.equal(usage.filter((l) => l.kind === "usage_limit_wait").length, waits.length, "end lines");
    });
  }
}
