// Issue #264 (the developer's instruction of 10 Nov 2026): a Codex usage-limit refusal that states when to try again is
// waited out until that time plus the margin, said and written with its end, its basis `reset`, and the run continues;
// "Try again now" during the wait makes the next attempt at once. The scripted turns fail by the adapter's own mapping
// (turnFailure of src/codex.ts), in UTC, the zone of the developer's containers.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Clock, Effect, Fiber } from "effect";
import { CODEX_USAGE_LIMIT_TYPE, USAGE_LIMIT_MARGIN_SECONDS } from "../src/limitReset.ts";
import { exitCodeOf, program } from "../src/program.ts";
import * as prompts from "../src/prompts.ts";
import type { UiEvent } from "../src/uiEvents.ts";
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
