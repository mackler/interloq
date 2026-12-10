// Issue #264 (the developer's instruction of 10 Nov 2026): a Codex usage-limit refusal that states when to try again is
// waited out until that time plus the margin, said and written with its end, its basis `reset`, and the run continues;
// "Try again now" during the wait makes the next attempt at once. The scripted turns fail by the adapter's own mapping
// (turnFailure of src/codex.ts), in UTC, the zone of the developer's containers.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Clock, Effect, Fiber } from "effect";
import { CODEX_USAGE_LIMIT_TYPE, USAGE_LIMIT_MARGIN_SECONDS, USAGE_LIMIT_RETRY_SECONDS } from "../src/limitReset.ts";
import { exitCodeOf, program } from "../src/program.ts";
import * as prompts from "../src/prompts.ts";
import type { UiEvent } from "../src/uiEvents.ts";
import { limitEntries } from "./limitEntries.ts";
import { finished, heldClock, runDirOf, scriptedStart, steppingClock, tempRepo, testWiring, type ReviewStep } from "./helpers.ts";

const START = Date.parse("2026-11-10T01:10:00Z");
const STATED = Date.parse("2026-11-11T10:03:00Z");
const UNTIL = STATED + USAGE_LIMIT_MARGIN_SECONDS * 1000;
const REFUSAL_261 = "You've hit your usage limit. Visit https://chatgpt.com/codex/settings/usage to purchase more credits or try again at Nov 11th, 2026 10:03 AM.";
const refused: ReviewStep = { issues: [], failure: REFUSAL_261 };
const noQuestions = { questions_for_user: [] };
const read = (dir: string, file: string) => fs.readFileSync(path.join(dir, file), "utf8");
const usageLines = (dir: string) => read(dir, "usage.jsonl").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
type Waiting = Extract<UiEvent, { _tag: "UsageLimitWaiting" }>;
const waitingOf = (notified: readonly UiEvent[]): Waiting[] => notified.filter((e): e is Waiting => e._tag === "UsageLimitWaiting");
const implementation = () => testWiring(tempRepo(), { steps: [{ output: noQuestions, plan: "v1" }], reviews: [refused, { issues: [] }, { issues: [] }], execs: [finished] });

test("(1) a plan review refused with a stated time waits once until it, says and writes its end and the lift, and ends 0", async () => {
  const { wiring, probe } = implementation();
  let during: Record<string, unknown> | null = null;
  const { clock, sleeps } = steppingClock(START, () =>
    Effect.sync(() => {
      during ??= JSON.parse(read(runDirOf(probe.project), "checkpoint.json")) as Record<string, unknown>;
    }),
  );
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)).pipe(Effect.provideService(Clock.Clock, clock)));
  assert.equal(code, 0);
  assert.deepEqual(probe.ui.asked, []);
  assert.deepEqual(sleeps, [UNTIL - START]);
  const waits = waitingOf(probe.ui.notified);
  assert.deepEqual(waits.map((w) => [w.agent, w.limitType, w.basis.kind, w.untilMs, w.refusalUrl]), [["codex", CODEX_USAGE_LIMIT_TYPE, "reset", UNTIL, "https://chatgpt.com/codex/settings/usage"]]);
  assert.ok(probe.ui.notified.some((e) => e._tag === "UsageLimitLifted" && e.agent === "codex"));
  const conversation = read(probe.dir, "conversation.md");
  const [wait] = waits;
  assert.ok(wait !== undefined);
  const line = prompts.usageLimitWaitLine("codex", CODEX_USAGE_LIMIT_TYPE, wait.basis, UNTIL, REFUSAL_261);
  assert.ok(line.includes("2026-11-11 10:04 UTC"), line);
  // Issue #264 (S3): the line names the zone Interloq assumed for the stated time.
  assert.ok(line.includes("Interloq read it in UTC"), line);
  const lifted = prompts.usageLimitLiftedLine("codex", CODEX_USAGE_LIMIT_TYPE, UNTIL - START);
  for (const said of [line, lifted]) {
    assert.ok(probe.ui.said.includes(said), said);
    assert.ok(conversation.includes(said), said);
  }
  const lines = usageLines(probe.dir);
  assert.deepEqual(lines.filter((l) => l.kind === "usage_limit_wait_began").map((l) => [l.agent, l.basis]), [["codex", "reset"]]);
  assert.deepEqual(lines.filter((l) => l.kind === "usage_limit_wait").map((l) => [l.agent, l.basis, l.outcome]), [["codex", "reset", "lifted"]]);
  const waiting = (during as Record<string, unknown> | null)?.waiting as Record<string, unknown> | undefined;
  assert.equal(waiting?.basis, "reset");
  assert.equal(waiting?.until, new Date(UNTIL).toISOString());
});

test("(2) Try again now during the wait makes the next attempt at once; the wait is recorded ended and the run ends 0", { timeout: 120_000 }, async () => {
  const { wiring, probe } = implementation();
  const held = heldClock(START);
  const fiber = Effect.runFork(Effect.scoped(program(scriptedStart(probe.project), wiring)).pipe(Effect.provideService(Clock.Clock, held.clock)));
  const deadline = Date.now() + 60_000;
  while (waitingOf(probe.ui.notified).length === 0) {
    assert.ok(Date.now() < deadline, "no wait was announced");
    await new Promise((r) => setTimeout(r, 5));
  }
  const [wait] = waitingOf(probe.ui.notified);
  assert.ok(wait !== undefined);
  assert.equal(wait.basis.kind, "reset");
  assert.equal(await Effect.runPromise(probe.ui.endWait(wait.wait)), "ended");
  const exit = await Effect.runPromise(Fiber.await(fiber));
  assert.equal(exitCodeOf(exit), 0);
  assert.deepEqual(held.sleeps(), [UNTIL - START]);
  assert.deepEqual(usageLines(probe.dir).filter((l) => l.kind === "usage_limit_wait").map((l) => [l.basis, l.outcome]), [["reset", "ended"]]);
});

// Issue #264 (W2-R1-2): a refusal naming a dated time already past is tried once a minute later, then every 5 minutes,
// and its lines say the time it named has passed, never that its message could not be read.
test("(3) passed: a stated dated time already past is worded as passed on every wait, and the run ends 0", async () => {
  const at = (time: string) => `You've hit your usage limit. Visit https://chatgpt.com/codex/settings/usage to purchase more credits or try again at Nov 11th, 2026 ${time}.`;
  const A = at("10:03 AM");
  const B = at("11:00 AM");
  const { wiring, probe } = testWiring(tempRepo(), {
    steps: [{ output: noQuestions, plan: "v1" }],
    reviews: [{ issues: [], failure: A }, { issues: [], failure: A }, { issues: [], failure: B }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  const { clock } = steppingClock(Date.parse("2026-11-12T00:00:00Z"));
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)).pipe(Effect.provideService(Clock.Clock, clock)));
  assert.equal(code, 0);
  const waits = waitingOf(probe.ui.notified);
  const namedA = Date.parse("2026-11-11T10:03:00Z");
  const namedB = Date.parse("2026-11-11T11:00:00Z");
  const zone = "UTC";
  assert.deepEqual(
    waits.map((w) => w.basis),
    [
      { kind: "pastReset", namedMs: namedA, assumedZone: zone },
      { kind: "noKnownEnd", attempt: 1, passed: { namedMs: namedA, assumedZone: zone } },
      { kind: "noKnownEnd", attempt: 2, passed: { namedMs: namedB, assumedZone: zone } },
    ],
  );
  const [w1, w2, w3] = waits;
  assert.ok(w1 !== undefined && w2 !== undefined && w3 !== undefined);
  const tryingAgain = prompts.usageLimitTryingAgainLine("codex", CODEX_USAGE_LIMIT_TYPE);
  const entries = limitEntries(read(probe.dir, "conversation.md"));
  assert.deepEqual(entries, [
    prompts.limitRefusalLine("codex", A),
    prompts.usageLimitWaitLine("codex", CODEX_USAGE_LIMIT_TYPE, w1.basis, w1.untilMs, A),
    tryingAgain,
    prompts.limitRefusalsLine("codex", CODEX_USAGE_LIMIT_TYPE, 2, w1.fromMs, w2.fromMs, w2.untilMs),
    prompts.limitRefusalLine("codex", B),
    prompts.usageLimitWaitLine("codex", CODEX_USAGE_LIMIT_TYPE, w3.basis, w3.untilMs, B),
    tryingAgain,
  ]);
  for (const entry of entries) assert.ok(!entry.includes("did not match"), entry);
});

// W4-R5-S1-1 (P1-R1-2): a stated time in year 99 keeps its year through the refusal, the wait planning and the records.
test("issue #264: a stated time in year 99", async () => {
  const text = "You've hit your usage limit. Visit https://chatgpt.com/codex/settings/usage to purchase more credits or try again at Jan 1st, 0099 1:00 AM.";
  const { wiring, probe } = testWiring(tempRepo(), {
    steps: [{ output: noQuestions, plan: "v1" }],
    reviews: [{ issues: [], failure: text }, { issues: [], failure: text }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  const start = Date.parse("2026-11-12T00:00:00Z");
  const { clock } = steppingClock(start);
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)).pipe(Effect.provideService(Clock.Clock, clock))), 0);
  const named = new Date(0);
  named.setUTCFullYear(99, 0, 1);
  named.setUTCHours(1, 0, 0, 0);
  const namedMs = named.getTime();
  const [w1, w2] = waitingOf(probe.ui.notified);
  assert.ok(w1 !== undefined && w2 !== undefined);
  assert.deepEqual(w1.basis, { kind: "pastReset", namedMs, assumedZone: "UTC" });
  assert.equal(w1.untilMs, w1.fromMs + USAGE_LIMIT_MARGIN_SECONDS * 1000);
  assert.deepEqual(w2.basis, { kind: "noKnownEnd", attempt: 1, passed: { namedMs, assumedZone: "UTC" } });
  assert.equal(w2.untilMs, w2.fromMs + USAGE_LIMIT_RETRY_SECONDS * 1000);
  assert.deepEqual(usageLines(probe.dir).filter((l) => l.kind === "usage_limit_wait").map((l) => l.basis), ["pastReset", "noKnownEnd"]);
  const entries = limitEntries(read(probe.dir, "conversation.md"));
  assert.ok(entries.includes(prompts.usageLimitWaitLine("codex", CODEX_USAGE_LIMIT_TYPE, w1.basis, w1.untilMs, text)), entries.join("\n---\n"));
});
