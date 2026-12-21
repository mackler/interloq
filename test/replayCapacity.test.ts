import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import { waitUntil } from "./eventWait.ts";
import * as v8 from "node:v8";
import * as vm from "node:vm";
import { Effect, Layer } from "effect";
import { HttpServer } from "effect/http";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { platformLayer } from "../src/platform.ts";
import type { ServerMessage } from "../src/protocol.ts";
import { makeRunManager } from "../src/runManager.ts";
import { Planner, type PlannerShape, Reviewer, type StepReporter, Ui } from "../src/services.ts";
import type { UiEvent } from "../src/uiEvents.ts";
import { makeWebServer } from "../src/webServer.ts";
import { fakeTrackerOf, finished, issue, MANAGER_ITEMS, type TestOptions, tempDir, tempRepo, testWiring, trackerAccessOf } from "./helpers.ts";
import { OFF_SETTINGS } from "../src/chain.ts";

// Finding 13 of docs/gui-review.md, decision Q4: a long scripted run of about 10,000 events typical of a run (tool
// activity, program lines, reviews with issues), published through the manager, then replayed to one client over
// the real server. The criterion of Q4: a replay over 1 s, or more than 50 MB retained, calls for chunked storage.
const EVENTS = 10_000;
const REPLAY_LIMIT_MS = 1000;
const RETAINED_LIMIT_BYTES = 50 * 1024 * 1024;
// Issue #18's suite run 2: a machine loaded for the whole of one round of five replays failed the bound although the
// replay was unchanged. Where a round has no replay under the bound, the test pauses and measures another round, up to
// REPLAY_EXTRA_ROUNDS more; the bound is asserted on the best replay of all rounds. The pause is a real wait between
// measurements of a real server, not a deadline the test asserts. On a machine where the first round passes it costs
// nothing. Issue #258 (W2-R1-4-1): kept under the processor-time measure, since its single samples measured 311 to 953
// ms, a spread of 642 ms, more than half the limit.
const REPLAY_PAUSE_MS = 15_000;
const REPLAY_EXTRA_ROUNDS = 4;

v8.setFlagsFromString("--expose-gc");
const gc = vm.runInNewContext("gc") as () => void;
const heap = (): number => {
  gc();
  return process.memoryUsage().heapUsed;
};
const review = { issues: [issue("P1-R1-1", "The plan does not say which file holds the parser, so the step cannot be implemented without guessing."), issue("P1-R1-2", "Step 3 and step 5 contradict each other on the error format."), issue("P1-R1-3", "The test of step 4 names no failing input.")] };
// Issue #86: the documents under review a run publishes: a plan of sixty steps (about 30 kB of Markdown) every 1,000th
// event, and the whole diff of 4,000 lines of 60 characters (about 240 kB) at four of them.
const PLAN_TEXT = Array.from({ length: 60 }, (_, i) => `${i + 1}. [ ] Step S${i + 1}: ${"a step of the plan, its text in Markdown. ".repeat(11)}`).join("\n");
const DIFF_TEXT = Array.from({ length: 4000 }, (_, i) => `+${String(i).padStart(6, "0")} ${"x".repeat(52)}`).join("\n");
const eventOf = (i: number): UiEvent =>
  i % 2500 === 1
    ? { _tag: "DocumentShown", subject: { work: 1 }, document: { _tag: "Diff", text: `${DIFF_TEXT}\n${i}` } }
    : i % 1000 === 1
    ? { _tag: "DocumentShown", subject: { plan: 1 }, document: { _tag: "Markdown", text: `${PLAN_TEXT}\n${i}` } }
    : i % 10 === 0
    ? { _tag: "ReviewReceived", subject: { plan: 1 }, round: 1 + Math.floor(i / 10), review, counted: 3 }
    : { _tag: "ToolUsed", agent: i % 3 === 0 ? "codex" : "claude", tool: i % 2 === 0 ? "Read" : "command", target: `src/module-${i % 97}/file-${i}.ts`, callId: "claude-1" };

test("measurement: a run of 10,000 events, its retained size, and the time to replay it to one client", async (t) => {
  const repo = tempRepo();
  const options: TestOptions = { steps: [{ output: { questions_for_user: [] }, plan: "v1" }], reviews: [{ issues: [] }, { issues: [] }], execs: [finished] };
  const tracker = fakeTrackerOf(MANAGER_ITEMS);
  const wiringOf = (ui: Parameters<Parameters<typeof makeRunManager>[0]>[0]) => {
    const { wiring, probe } = testWiring(repo, { ...options, tracker });
    // The planner's first call publishes the events, as an agent's activity would, before its scripted output.
    const planner = Layer.effect(
      Planner,
      Effect.gen(function* () {
        const runUi = yield* Ui;
        let first = true;
        // Issue #122: a planning phase runs on a fresh session, so the wrapper is its own fresh session too.
        const wrapped: PlannerShape = {
          ...probe.planner,
          fresh: Effect.sync(() => wrapped),
          sessionId: probe.planner.sessionId,
          opening: probe.planner.opening,
          renew: probe.planner.renew,
          executing: (prompt: string, reporter: StepReporter) => probe.planner.executing(prompt, reporter),
          planning: (prompt: string, schema: Parameters<typeof probe.planner.planning>[1]) =>
            Effect.suspend(() => {
              if (!first) return probe.planner.planning(prompt, schema);
              first = false;
              return Effect.forEach(Array.from({ length: EVENTS }, (_, i) => i), (i) => (i % 5 === 4 ? runUi.say(`Planning phase 1, round ${i}: Claude Code response ...`) : runUi.notify(eventOf(i))), { discard: true }).pipe(
                Effect.andThen(probe.planner.planning(prompt, schema)),
              );
            }),
        };
        return wrapped;
      }),
    );
    return { ...wiring, ui: Effect.succeed(ui), agents: Layer.mergeAll(planner, Layer.succeed(Reviewer, probe.reviewer)) };
  };
  const dist = tempDir("pr-dist-");
  const before = heap();
  const manager = await Effect.runPromise(makeRunManager(wiringOf, repo, [], "measure", trackerAccessOf(tracker), OFF_SETTINGS).pipe(Effect.provide(platformLayer)));
  await Effect.runPromise(manager.start({ mode: "implementation", item: MANAGER_ITEMS[0].id }));
  const running = async () => (await Effect.runPromise(manager.current)).implementation !== null;
  await waitUntil(async () => !(await running()), "end of the measured run");
  assert.equal(await running(), false, "the run did not end");
  const { runs } = await Effect.runPromise(manager.replay);
  const count = runs.reduce((n, r) => n + r.events.length, 0);
  const retained = heap() - before;
  const size = JSON.stringify({ type: "replay", runs }).length;

  // Rounds of five replays to one client each, each measured as the processor time (user plus system, process.cpuUsage)
  // this process spent from opening the socket to receiving the replay: the server's work and the test's client's, both
  // in this process (decision Q1 of issue #258), never the computer's clock. A regression slows every sample of every
  // round, a burst of load only some, so the best sample is asserted, and a further round is measured, after a pause,
  // only where a round had no sample under the bound.
  const rounds: number[][] = [];
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const web = yield* makeWebServer(manager, dist);
        yield* HttpServer.serveEffect(web.handler);
        yield* Effect.addFinalizer(() => web.closeAll);
        const address = (yield* HttpServer.HttpServer).address;
        const port = address._tag === "UnixPathAddress" ? 0 : address.port;
        const replayCpuMs = () =>
          Effect.promise(
            () =>
              new Promise<number>((resolve, reject) => {
                const began = process.cpuUsage();
                const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
                ws.onmessage = (e) => {
                  const m = JSON.parse(String(e.data)) as ServerMessage;
                  if (m.type !== "replay") return;
                  ws.close();
                  const { user, system } = process.cpuUsage(began);
                  resolve((user + system) / 1000);
                };
                ws.onerror = () => reject(new Error("the WebSocket failed"));
              }),
          );
        for (let round = 0; round <= REPLAY_EXTRA_ROUNDS; round++) {
          if (round > 0) yield* Effect.promise(() => sleep(REPLAY_PAUSE_MS));
          const samples: number[] = [];
          for (let sample = 0; sample < 5; sample++) samples.push(yield* replayCpuMs());
          rounds.push(samples);
          if (Math.min(...samples) < REPLAY_LIMIT_MS) break;
        }
      }),
    ).pipe(Effect.provide(NodeHttpServer.layerTest)),
  );
  const replayMs = Math.min(...rounds.flat());
  const roundsShown = rounds.map((r) => r.map(Math.round));

  const figures = { events: count, replayBytes: size, replayCpuMs: Math.round(replayMs), replayCpuRounds: roundsShown, retainedBytes: retained };
  t.diagnostic(`replay capacity: ${JSON.stringify(figures)}`);
  console.log(`replay capacity: ${JSON.stringify(figures)}`);
  assert.ok(count >= EVENTS, `only ${count} events`);
  // Measured 26 Sep 2026 (E5): about 10,030 events, a 1.55 MB replay delivered in about 50 ms, about 4 MB retained,
  // about 230 ms to publish them all, copying included: well within the criterion, so chunked storage was not built
  // (E6). The criterion stays as the regression bound, on the best of five replays (27 Sep 2026: tolerant of load).
  // Issue #18: suite run 1, 185 ms best at a publish of 2 s; suite run 2, 2,003 ms best at a publish of 11 s, the same
  // 3.7 MB payload, so the machine and not the code was slower. Issue #258 (decision Q1): processor time in place of the
  // computer's clock. Measured 21 Dec 2026 at load 9 to 10 over five runs of this file: the best of five 311, 439, 400,
  // 391 and 398 ms, under half the 1 s limit, so the limit stays; the single samples, 311 to 953 ms, spread 642 ms, more
  // than half the limit, so by S6's criterion issue #18's further rounds after a pause are kept (W2-R1-4-1).
  assert.ok(replayMs < REPLAY_LIMIT_MS, `the best replay of ${rounds.length} round(s) took ${replayMs} ms of processor time (rounds: ${roundsShown.map((r) => `[${r.join(", ")}]`).join(", ")})`);
  assert.ok(retained < RETAINED_LIMIT_BYTES, `${retained} bytes retained`);
});
