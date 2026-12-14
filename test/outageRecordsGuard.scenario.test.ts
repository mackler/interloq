// Issue #265: the outage of 10 Nov 2026 (plan-review/runs/2026-11-09T20-48-42-223Z-implementation-261), unattended.
// Codex's turns fail past their retries in two review loops, each opening a question beside the run whose context call
// fails past its own retries, so the review loop's lines and the context call's lines are written to conversation.md at
// once; the run rides the outage out and ends 0, with no halt and nothing answered.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Clock, Effect } from "effect";
import { program } from "../src/program.ts";
import * as prompts from "../src/prompts.ts";
import * as S from "../src/schema.ts";
import type { UiEvent } from "../src/uiEvents.ts";
import { finished, scriptedStart, steppingClock, tempRepo, testWiring, type ReviewStep, type PlanningStep } from "./helpers.ts";

const START = Date.UTC(2026, 10, 10, 14, 10);
const retries = S.defaultConfig.maxTransportRetries;
const OUTAGE = "failed to lookup address information: Temporary failure in name resolution (EAI_AGAIN)";
const noQuestions = { questions_for_user: [] };

test("an outage beside failing context calls is ridden out to the run's end, nothing asked and no halt", async () => {
  // Set once the wiring exists: the gates read the probe's notifications.
  let notified: () => readonly UiEvent[] = () => [];
  let contextPromptsAt: () => number = () => 0;
  let firstGateContexts: number | null = null;
  const transportQuestions = () => notified().filter((e) => e._tag === "QuestionPresented" && e.question.origin.kind === "transport").length;
  /** Resolves once `count` transport questions were presented, polling every 10 ms of real time, bounded at 10 s. */
  const presented = (count: number) => async (): Promise<void> => {
    const deadline = Date.now() + 10_000;
    while (transportQuestions() < count) {
      if (Date.now() > deadline) throw new Error(`waited 10 s for ${count} transport questions presented; saw ${transportQuestions()}`);
      await new Promise((r) => setTimeout(r, 10));
    }
    if (count === 1) firstGateContexts = contextPromptsAt();
  };
  const outage = (gate: () => Promise<void>): ReviewStep[] => [
    ...Array.from({ length: retries + 1 + 2 }, (): ReviewStep => ({ issues: [], fault: OUTAGE })),
    { issues: [], gate },
  ];
  const contexts: PlanningStep[] = Array.from({ length: (retries + 1) * 2 }, () => ({ fault: OUTAGE }));
  const { wiring, probe } = testWiring(tempRepo(), {
    steps: [{ output: noQuestions, plan: "v1" }],
    reviews: [...outage(presented(1)), ...outage(presented(2))],
    contexts,
    execs: [finished],
  });
  notified = () => probe.ui.notified;
  contextPromptsAt = () => probe.planner.contextPrompts.length;
  const { clock } = steppingClock(START);
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)).pipe(Effect.provideService(Clock.Clock, clock)));
  const conversation = fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8");
  assert.equal(code, 0, conversation.slice(-2000));
  assert.ok(!probe.ui.said.some((l) => l.startsWith("HALTED")), probe.ui.said.join("\n"));
  const haltOpening = prompts.haltRecord("").split(":")[0]!;
  assert.ok(!conversation.includes(haltOpening), conversation.slice(-2000));
  assert.deepEqual(probe.ui.asked, []);
  assert.equal(transportQuestions(), 2);
  assert.equal(probe.planner.contextPrompts.length, (retries + 1) * 2);
  assert.equal(probe.planner.contexts.length, 0);
  assert.equal(firstGateContexts, retries + 1);
  const retrying = probe.ui.notified.flatMap((e) => (e._tag === "TransportRetrying" ? [e] : []));
  for (const agent of ["codex", "claude"] as const) {
    const lines = retrying.filter((e) => e.agent === agent);
    assert.ok(lines.length > 0, `no retry of ${agent}`);
    for (const e of lines) assert.ok(conversation.includes(prompts.transportRetryLine(e.agent, e.attempt, e.of, e.delaySeconds, e.fault)), `${agent}'s retry ${e.attempt} not written`);
  }
});
