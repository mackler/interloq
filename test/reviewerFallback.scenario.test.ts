// Issue #276 (requirements Q1): Codex declines a review for a limit and a fallback reviewer is configured: the Claude
// Code reviewer makes that request and the rest of that check or review at once, nothing waited for; the next one
// starts with Codex again. Without a fallback the refusal is waited out as before. A Claude Code reviewer's session
// refused as too long after its first turn is replaced; on its first turn the run halts.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { EVENT_WAIT_MS } from "./testTimeout.ts";
import { Clock, Effect, FileSystem, Layer } from "effect";
import * as NodeChildProcessSpawner from "@effect/platform-node/NodeChildProcessSpawner";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import type { Platform } from "../src/platform.ts";
import { program } from "../src/program.ts";
import * as prompts from "../src/prompts.ts";
import type { UiEvent } from "../src/uiEvents.ts";
import { finished, issue, respond, runTask, scriptedStart, steppingClock, tempRepo, testLayer, testWiring, type ReviewStep } from "./helpers.ts";

const START = Date.UTC(2026, 11, 8, 20, 0);
const USAGE_LIMIT = "You've hit your usage limit. Visit https://chatgpt.com/codex/settings/usage to purchase more credits or try again later.";
const declined: ReviewStep = { issues: [], failure: USAGE_LIMIT };
const noQuestions = { questions_for_user: [] };
const read = (dir: string, file: string) => fs.readFileSync(path.join(dir, file), "utf8");
const named = (events: readonly UiEvent[]) => events.flatMap((e) => (e._tag === "ModelNamed" ? [e.model] : []));
const waits = (events: readonly UiEvent[]) => events.filter((e) => e._tag === "UsageLimitWaiting");
const runWiring = async (options: Parameters<typeof testWiring>[1]) => {
  const { wiring, probe } = testWiring(tempRepo(), options);
  const { clock, sleeps } = steppingClock(START);
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)).pipe(Effect.provideService(Clock.Clock, clock)));
  return { code, probe, sleeps };
};

test("(1) a plan review declined for a usage limit is finished by the fallback at once; the code review starts with Codex", async () => {
  const { code, probe, sleeps } = await runWiring({ steps: [{ output: noQuestions, plan: "v1" }], reviews: [declined, { issues: [] }], fallbackReviews: [{ issues: [] }], execs: [finished] });
  assert.equal(code, 0);
  assert.deepEqual(probe.ui.asked, []);
  assert.deepEqual(waits(probe.ui.notified), []);
  assert.deepEqual(sleeps, []);
  assert.equal(probe.reviewer.fallbackPrompts.length, 1);
  assert.match(probe.reviewer.fallbackPrompts[0]!, /plan\.json/);
  // The round's new-thread prompt, which in round 1 is the round's own first prompt, the one Codex declined.
  assert.equal(probe.reviewer.fallbackPrompts[0], probe.reviewer.prompts[0]);
  // The code review's request went to Codex: the scripted Codex reviews were both taken.
  assert.ok(probe.reviewer.prompts.some((p) => p.includes("work-review-1/changes.diff")));
  const line = prompts.fallbackReviewerLine("Planning phase 1", 1, USAGE_LIMIT, "claude-sonnet-fallback", "review");
  assert.ok(probe.ui.said.includes(line), probe.ui.said.join("\n"));
  assert.equal(read(probe.dir, "conversation.md").split(line).length - 1, 1);
  assert.deepEqual(named(probe.ui.notified).filter((m) => m.agent === "claudeReviewer"), [{ agent: "claudeReviewer", name: "claude-sonnet-fallback" }]);
  const usage = read(probe.dir, "usage.jsonl").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
  assert.ok(usage.some((l) => l.agent === "claudeReviewer"), "the fallback's turn left no usage line");
});

test("(1b) a fallback finishes the review over several cycles: round 2 goes to it too", async () => {
  const { code, probe } = await runWiring({
    steps: [{ output: noQuestions, plan: "v1" }, { output: respond([["P1-R1-1", "accepted"]]), plan: "v2" }],
    reviews: [declined, { issues: [] }],
    fallbackReviews: [{ issues: [issue("P1-R1-1")] }, { issues: [] }],
    execs: [finished],
  });
  assert.equal(code, 0);
  assert.equal(probe.reviewer.fallbackPrompts.length, 2);
});

test("(2) a code review of two parts: the declined part and every part of the next cycle go to the fallback, the other part's Codex answer stands", async () => {
  const twoSteps = { stages: [{ number: 1, title: "the work", steps: [{ id: "S1", number: 1, label: "First", text: "Write test/first.test.ts." }] }] };
  const { layer, probe } = testLayer(tempRepo(), {
    steps: [{ output: { ...noQuestions, plan: twoSteps } }, { output: respond([["W1-R1-1", "accepted"]]) }, { output: { ...noQuestions, plan: twoSteps } }],
    reviews: [{ issues: [] }, { issues: [issue("W1-R1-1")] }, { issues: [] }, { issues: [] }],
    partReviews: { "stage-1": [declined] },
    fallbackReviews: [{ issues: [] }, { issues: [] }, { issues: [] }],
    execs: [finished, finished],
    execScripts: [{ reports: [["S1", "started"], ["S1", "done"]] }, { reports: [] }],
  });
  await runTask(layer);
  const review1 = (p: string) => p.includes("work-review-1/");
  // Cycle 1: the whole-work part on Codex, the step part on the fallback; cycle 2: both parts on the fallback.
  assert.equal(probe.reviewer.fallbackPrompts.filter(review1).length, 3);
  assert.equal(probe.reviewer.prompts.filter(review1).length, 1, "Codex: cycle 1's whole-work request alone");
  // The next review, planning phase 2's, starts with Codex again.
  assert.ok(probe.reviewer.prompts.some((p) => !review1(p)), "the next review did not go to Codex");
});

test("(3) with no fallback configured, the refusal is waited out as before", async () => {
  const { code, probe, sleeps } = await runWiring({ steps: [{ output: noQuestions, plan: "v1" }], reviews: [declined, { issues: [] }, { issues: [] }], execs: [finished] });
  assert.equal(code, 0);
  assert.equal(waits(probe.ui.notified).length, 1);
  assert.equal(sleeps.length, 1);
});

test("(4) a Claude Code reviewer's session refused as too long after its first turn is replaced, the turn repeated (role names)", async () => {
  const { code, probe } = await runWiring({
    reviewer: { model: "claude-sonnet-5-5[1m]" },
    steps: [{ output: noQuestions, plan: "v1" }, { output: respond([["P1-R1-1", "accepted"]]), plan: "v2" }],
    reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [], sessionTooLong: true }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  assert.equal(code, 0);
  assert.ok(probe.ui.said.some((l) => l.includes("of the reviewer (Claude Code) is too long") && l.includes("too long")), probe.ui.said.join("\n"));
});

test("(4b) a Claude Code reviewer's first turn refused as too long halts the run (role names)", async () => {
  const { code, probe } = await runWiring({ reviewer: { model: "claude-sonnet-5-5[1m]" }, steps: [{ output: noQuestions, plan: "v1" }], reviews: [{ issues: [], sessionTooLong: true }], execs: [finished] });
  assert.equal(code, 1);
  assert.ok(read(probe.dir, "conversation.md").includes(`**Halted (exit code 1):** ${prompts.sessionTooLongText("claudeReviewer", "Prompt is too long")}`), read(probe.dir, "conversation.md"));
});

test("(5) a transport fault on the fallback session, after the switch within one attempt, is retried as the Claude Code reviewer's", async () => {
  const { code, probe } = await runWiring({ steps: [{ output: noQuestions, plan: "v1" }], reviews: [declined, { issues: [] }], fallbackReviews: [{ issues: [], fault: "socket hang up" }, { issues: [] }], execs: [finished] });
  assert.equal(code, 0);
  const retrying = probe.ui.notified.filter((e) => e._tag === "TransportRetrying");
  assert.deepEqual(retrying.map((e) => (e._tag === "TransportRetrying" ? e.agent : null)), ["claudeReviewer"]);
});

test("(5b) an invalid reply of the fallback is repaired on the fallback session", async () => {
  const { code, probe } = await runWiring({ steps: [{ output: noQuestions, plan: "v1" }], reviews: [declined, { issues: [] }], fallbackReviews: [{ issues: [], raw: "not json" }, { issues: [] }], execs: [finished] });
  assert.equal(code, 0);
  assert.equal(probe.reviewer.fallbackPrompts.length, 2);
  assert.ok(fs.readdirSync(path.join(probe.dir, "invalid-replies")).some((f) => f.includes("claudeReviewer")), "the invalid reply was not saved under the Claude Code reviewer");
});

test("(7) a fallback turn that changes a guarded record halts with RecordsChanged", async () => {
  const { code, probe } = await runWiring({ steps: [{ output: noQuestions, plan: "v1" }], reviews: [declined], fallbackReviews: [{ issues: [], editRecord: "plan.md" }], execs: [finished] });
  assert.equal(code, 1);
  assert.match(read(probe.dir, "conversation.md"), /a record under plan-review\/ changed during a review turn/);
});

test("(6) a repair turn of a Codex reply stays on Codex in a cycle where another part fell back", async () => {
  const oneStep = { stages: [{ number: 1, title: "the work", steps: [{ id: "S1", number: 1, label: "First", text: "Write test/first.test.ts." }] }] };
  const { layer, probe } = testLayer(tempRepo(), {
    steps: [{ output: { ...noQuestions, plan: oneStep } }],
    reviews: [{ issues: [] }, { issues: [], raw: "not json" }, { issues: [] }],
    partReviews: { "stage-1": [declined] },
    fallbackReviews: [{ issues: [] }],
    execs: [finished],
    execScripts: [{ reports: [["S1", "started"], ["S1", "done"]] }],
  });
  await runTask(layer);
  // Codex: the plan review, the whole-work request and its repair turn (a repair prompt names no changes.diff).
  assert.equal(probe.reviewer.prompts.length, 3, probe.reviewer.prompts.map((p) => p.slice(0, 80)).join("\n"));
  assert.deepEqual(probe.reviewer.fallbackPrompts.map((p) => p.includes("work-review-1/")), [true], "the declined step part alone");
});

test("(7b) a configured Claude Code reviewer whose turn changes a guarded record halts the run", async () => {
  const { code, probe } = await runWiring({ reviewer: { model: "claude-sonnet-5-5[1m]" }, steps: [{ output: noQuestions, plan: "v1" }], reviews: [{ issues: [], editRecord: "plan.md" }], execs: [finished] });
  assert.equal(code, 1);
  assert.match(read(probe.dir, "conversation.md"), /a record under plan-review\/ changed/);
});

test("(8) a Codex reply invalid, its repair turn declined and the fallback's reply invalid: each saved under its own agent", async () => {
  const { code, probe } = await runWiring({ steps: [{ output: noQuestions, plan: "v1" }], reviews: [{ issues: [], raw: "not json" }, declined], fallbackReviews: [{ issues: [], raw: "still not json" }], execs: [finished] });
  assert.equal(code, 1);
  const saved = fs.readdirSync(path.join(probe.dir, "invalid-replies")).sort();
  assert.equal(saved.filter((f) => f.includes("claudeReviewer")).length, 1, saved.join(", "));
  assert.equal(saved.filter((f) => f.includes("codex")).length, 1, saved.join(", "));
});

// Issue #278: the records guard of a fallback turn never takes a write of Interloq's own for an edit.
const oneStep = { stages: [{ number: 1, title: "the work", steps: [{ id: "S1", number: 1, label: "First", text: "Write test/first.test.ts." }] }] };
// The safety release of test (9) only ends a test whose fallback guard never compares while the write is held; it fires
// after EVENT_WAIT_MS of test/testTimeout.ts, the shared bound of a wait for the program's progress (issue #258).

/**
 * A platform whose first write of a path `matches` accepts is held, once the file has landed and before the Store can
 * journal it, until `released` resolves: the moment the halts of 10 Dec 2026 observed.
 */
const heldWrite = (matches: (p: string) => boolean, entered: () => void, released: Promise<void>): Layer.Layer<Platform> => {
  let held = false;
  const layer = Layer.effect(
    FileSystem.FileSystem,
    Effect.gen(function* () {
      const live = yield* FileSystem.FileSystem;
      const writeFile: typeof live.writeFile = (p, data, options) =>
        Effect.suspend(() => {
          if (held || !matches(p)) return live.writeFile(p, data, options);
          held = true;
          const wait = Effect.callback<void>((resume) => {
            entered();
            void released.then(() => resume(Effect.void));
          });
          return live.writeFile(p, data, options).pipe(Effect.andThen(wait));
        });
      return FileSystem.make({ ...live, writeFile });
    }),
  ).pipe(Layer.provide(NodeFileSystem.layer));
  return Layer.provideMerge(NodeChildProcessSpawner.layer, Layer.mergeAll(layer, NodePath.layer));
};

test("(9) a code review's whole part writes its raw reply's temporary file, held before it is journaled, while the fallback's guarded turn of the stage part compares: the run does not halt", async () => {
  let fallbackStartedAt = 0;
  let enteredAt = 0;
  let comparedAt = 0;
  let releasedAt = 0;
  let order = 0;
  let safetyFired = false;
  let startFallback = () => {};
  const fallbackStarted = new Promise<void>((resolve) => (startFallback = resolve));
  let enter = () => {};
  const entered = new Promise<void>((resolve) => (enter = resolve));
  let resolveRelease = () => {};
  const released = new Promise<void>((resolve) => (resolveRelease = resolve));
  let safetyTimer: ReturnType<typeof setTimeout> | undefined;
  const release = (bySafety: boolean) => {
    if (releasedAt > 0) return;
    clearTimeout(safetyTimer);
    releasedAt = ++order;
    safetyFired = bySafety;
    resolveRelease();
  };
  try {
    const { code, probe } = await runWiring({
      steps: [{ output: { ...noQuestions, plan: oneStep } }],
      reviews: [{ issues: [] }, { issues: [], gate: () => fallbackStarted }],
      partReviews: { "stage-1": [declined] },
      fallbackReviews: [{ issues: [], onStart: () => { fallbackStartedAt = ++order; startFallback(); }, gate: () => entered }],
      execs: [finished],
      execScripts: [{ reports: [["S1", "started"], ["S1", "done"]] }],
      // The safety release, EVENT_WAIT_MS after the hold and cleared once the write is released, only keeps a run that never
      // compares from hanging; the test fails where it fired. 5 s fired first under npm test's load while the guard compared.
      platform: heldWrite((p) => /review-\d+-whole\.json\.tmp-/u.test(p), () => { enteredAt = ++order; enter(); safetyTimer = setTimeout(() => release(true), EVENT_WAIT_MS); }, released),
      // The held write is released only 500 ms after the fallback's guard began comparing: a guard that waits for the write
      // completes only after that, and one that does not compares while the temporary file is held and unjournaled.
      store: (store) => ({
        ...store,
        recordsChangedSince: (baseline) =>
          Effect.sync(() => {
            if (comparedAt === 0) comparedAt = ++order;
            setTimeout(() => release(false), 500);
          }).pipe(Effect.andThen(store.recordsChangedSince(baseline))),
      }),
    });
    assert.ok(fallbackStartedAt > 0 && enteredAt > fallbackStartedAt, `the fallback's turn began (${fallbackStartedAt}) before the whole part's temporary file was held (${enteredAt})`);
    assert.ok(comparedAt > enteredAt && releasedAt > comparedAt, `the comparison (${comparedAt}) began while the write was held (${enteredAt}) and before its release (${releasedAt})`);
    assert.equal(safetyFired, false, "the held write was released by the safety timer: the fallback's guard never compared while it was held");
    assert.doesNotMatch(read(probe.dir, "conversation.md"), /a record under plan-review\/ changed/);
    assert.equal(code, 0);
  } finally {
    clearTimeout(safetyTimer);
  }
});

test("(7c) a fallback turn of a code review's stage part that writes a new file under the run's records halts with RecordsChanged naming it", async () => {
  const { code, probe } = await runWiring({
    steps: [{ output: { ...noQuestions, plan: oneStep } }],
    reviews: [{ issues: [] }, { issues: [] }],
    partReviews: { "stage-1": [declined] },
    fallbackReviews: [{ issues: [], editRecord: "work-review-1/stray.json" }],
    execs: [finished],
    execScripts: [{ reports: [["S1", "started"], ["S1", "done"]] }],
  });
  assert.equal(code, 1);
  assert.match(read(probe.dir, "conversation.md"), /work-review-1\/stray\.json/);
});

test("(7d) a fallback turn that leaves a file named like Interloq's own temporary file under the records halts, and the halt says it is Interloq's own", async () => {
  const { code, probe } = await runWiring({ steps: [{ output: noQuestions, plan: "v1" }], reviews: [declined], fallbackReviews: [{ issues: [], editRecord: "plan.md.tmp-99999-1" }], execs: [finished] });
  assert.equal(code, 1);
  const conversation = read(probe.dir, "conversation.md");
  assert.match(conversation, /a record under plan-review\/ changed/);
  assert.ok(conversation.includes("plan.md.tmp-99999-1"));
  assert.ok(conversation.includes("a defect of Interloq"));
});
