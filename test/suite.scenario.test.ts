// Issue #162 (requirements G-R1-1, F1): after the review of the work finds nothing left to correct an implementation run runs the project's whole
// suite; a failure is corrected like an accepted work issue (a revision, its review, an execution, a work review) and
// the suite runs again, without limit; a project with no suite command finishes after the work review, as before.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import { waitUntil } from "./eventWait.ts";
import { Effect, Exit, Fiber } from "effect";
import { exitCodeOf, program } from "../src/program.ts";
import { attachedHeading, commandReportsText, suiteStoppedQuestion, fallenCountsText, FULL_SUITE_PHASE, SUITE_OUTPUT_NAME, suiteFailedLine, suitePassedLine, suiteRepeatLine, suiteStoppedText, TRANSPORT_ANSWERS } from "../src/prompts.ts";
import { type CommandReport, encodeCountsFile, SuiteRecordSchema } from "../src/testCounts.ts";
import { Schema } from "effect";
import { recordPath, type RunRoot } from "../src/artifacts.ts";
import { blocksText, piecesText } from "../src/pieces.ts";
import type { SuiteResult } from "../src/suite.ts";
import type { OutputEvent } from "../src/liveOutput.ts";
import type { StoreShape } from "../src/services.ts";
import { fakeTrackerOf, finished, presentedQuestions, resolvable, scriptedItem, scriptedStart, tempRepo, testWiring } from "./helpers.ts";
import { makeWebUi } from "../src/webUi.ts";
import { type Held, heldProcesses } from "./heldProcesses.ts";
import type { RunEvent } from "../src/protocol.ts";

const noQuestions = { questions_for_user: [] };
/** Forks the run and registers it with `held`, so a failed wait interrupts it (issue #258, S66). */
const forkedRun = (held: Held, wiring: Parameters<typeof program>[1], project: string) => {
  const fiber = Effect.runFork(Effect.scoped(program(scriptedStart(project), wiring)));
  held.fiber(fiber);
  return fiber;
};
const SUITE = "script/test --all";
const failing: SuiteResult = { _tag: "Failed", reason: { kind: "exit", code: 1 }, output: `${Array.from({ length: 250 }, (_, i) => `line ${i + 1}`).join("\n")}\nnot ok 7 the parser rejects a blank id\n`, ms: 5000 };
const one = { steps: [{ output: noQuestions, plan: "v1" }], reviews: [{ issues: [] }, { issues: [] }], execs: [finished] };
const suitesBegan = (notified: readonly { _tag: string }[]): number[] =>
  notified.flatMap((e) => (e._tag === "PhaseBegan" && (e as unknown as { phase: { kind: string; n: number } }).phase.kind === "suite" ? [(e as unknown as { phase: { n: number } }).phase.n] : []));

test("(a) the suite passes: the run ends 0 after one suite run of the configured command in the project, its output in suite-1.log", async () => {
  const tracker = fakeTrackerOf([scriptedItem]);
  const { wiring, probe } = testWiring(tempRepo(), { ...one, tracker, config: { suiteCommand: SUITE } });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
  assert.deepEqual(probe.suite.runs, [{ command: SUITE, cwd: probe.project, ceilingMs: 2_400_000, countsFile: `${probe.dir}/suite-1-counts.json` }]);
  assert.equal(fs.readFileSync(path.join(probe.dir, "suite-1.log"), "utf8"), "all passed\n");
  assert.equal((await Effect.runPromise(tracker.items)).find((i) => i.id === scriptedItem.id)?.state, "implemented");
  assert.deepEqual(suitesBegan(probe.ui.notified), [1]);
  assert.ok(probe.ui.said.some((line) => line.includes(suitePassedLine(FULL_SUITE_PHASE, SUITE, []))), probe.ui.said.join("\n"));
  assert.ok(fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8").includes(suitePassedLine(FULL_SUITE_PHASE, SUITE, [])));
});

test("(b) the suite fails, then passes: a revision with the failure's tail, its review, an execution, a work review and a second suite run", async () => {
  const { wiring, probe } = testWiring(tempRepo(), {
    steps: [{ output: noQuestions, plan: "v1" }, { output: noQuestions, plan: "v2" }],
    reviews: [{ issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }],
    execs: [finished, finished],
    suite: [failing],
    config: { suiteCommand: SUITE },
  });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
  assert.equal(probe.suite.runs.length, 2);
  const revision = probe.planner.prompts.find((p) => p.includes("Interloq then ran the whole suite"));
  assert.ok(revision !== undefined, "no planning prompt names the failed suite");
  assert.ok(revision.includes("not ok 7 the parser rejects a blank id"));
  assert.ok(revision.includes("line 52\n") && !revision.includes("line 51\n"), "the prompt does not carry the last 200 lines alone");
  assert.match(revision, /plan-review\/runs\/[^/\s]+\/suite-1\.log/u);
  assert.match(revision, /exited with code 1/u);
  assert.equal(probe.planner.execPrompts.length, 2);
  assert.equal(probe.reviewer.prompts.length, 4, "two plan reviews and two work reviews");
  assert.ok(fs.readFileSync(path.join(probe.dir, "suite-1.log"), "utf8").startsWith("line 1\n"));
  assert.equal(fs.readFileSync(path.join(probe.dir, "suite-2.log"), "utf8"), "all passed\n");
  assert.deepEqual(suitesBegan(probe.ui.notified), [1, 2]);
  assert.ok(probe.ui.said.some((line) => line.includes("failed: script/test --all; it exited with code 1")), probe.ui.said.join("\n"));
  // The rail foresees the suite after the iteration that will run it: after the failure, after the second work review.
  const foreseen = probe.ui.notified.filter((e) => e._tag === "PhasesForeseen").at(-1) as unknown as { phases: { kind: string; n?: number }[] };
  assert.deepEqual(foreseen.phases.map((p) => `${p.kind}${p.n ?? ""}`), ["planning1", "execution1", "work1", "suite1", "planning2", "execution2", "work2", "suite2"]);
});

test("(c) no suite command: no suite run, and the run finishes after the work review as before", async () => {
  const { wiring, probe } = testWiring(tempRepo(), one);
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
  assert.deepEqual(probe.suite.runs, []);
  assert.deepEqual(suitesBegan(probe.ui.notified), []);
  assert.ok(!fs.existsSync(path.join(probe.dir, "suite-1.log")));
});

test("(d) Stop task during the suite ends the run with 130", async (t) => {
  const held = heldProcesses(t);
  const { wiring, probe } = testWiring(tempRepo(), { ...one, suite: ["hang"], config: { suiteCommand: SUITE } });
  const fiber = forkedRun(held, wiring, probe.project);
  await waitUntil(() => probe.suite.runs.length > 0, "start of the suite run");
  assert.equal(probe.suite.runs.length, 1, "the suite did not start");
  await Effect.runPromise(Fiber.interrupt(fiber));
  const exit = await Effect.runPromise(Fiber.await(fiber));
  assert.equal(exitCodeOf(exit), 130);
  assert.ok(Exit.isSuccess(exit) || Exit.isFailure(exit));
  assert.match(fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8"), /\*\*Interrupted by the user\.\*\*\n$/u);
});

test("(e) the suite's limit is the configured suiteTimeoutMinutes, in milliseconds (issue #181, Q3, Q4)", async () => {
  const { wiring, probe } = testWiring(tempRepo(), { ...one, config: { suiteCommand: SUITE, suiteTimeoutMinutes: 5 } });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
  assert.deepEqual(probe.suite.runs, [{ command: SUITE, cwd: probe.project, ceilingMs: 300_000, countsFile: `${probe.dir}/suite-1-counts.json` }]);
});

// Issue #181 (requirements Q1, Q2): a suite stopped by its limit or unable to start is not the work's fault: it is run
// again once in the whole run without a question, then each further such stop asks Run the suite again or Stop.
const timedOut: SuiteResult = { _tag: "Failed", reason: { kind: "timedOut", ms: 2_400_000 }, output: "ok 1\n", ms: 2_400_000 };
const notStarted: SuiteResult = { _tag: "Failed", reason: { kind: "notStarted", message: "spawn /bin/sh ENOENT" }, output: "", ms: 1 };
const lastForeseen = (notified: readonly { _tag: string }[]): string[] =>
  (notified.filter((e) => e._tag === "PhasesForeseen").at(-1) as unknown as { phases: { kind: string; n?: number }[] }).phases.map((p) => `${p.kind}${p.n ?? ""}`);
const planningsBegan = (notified: readonly { _tag: string }[]): number =>
  notified.filter((e) => e._tag === "PhaseBegan" && (e as unknown as { phase: { kind: string } }).phase.kind === "planning").length;
/** The run's root as the store names it: the last two components of its records directory (runs/<root>). */
const rootOf = (dir: string): RunRoot => path.relative(path.join(dir, "..", ".."), dir) as RunRoot;
const suiteQuestions = (probe: { ui: Parameters<typeof presentedQuestions>[0] }) => presentedQuestions(probe.ui).filter((q) => q.origin.kind === "suiteStopped");

for (const [name, stop] of [["(f) a suite stopped by its limit", timedOut], ["(i) a suite that could not start", notStarted]] as const) {
  test(`${name}, then passed: run again once with no question and no revision, and the run finishes`, async () => {
    const tracker = fakeTrackerOf([scriptedItem]);
    const { wiring, probe } = testWiring(tempRepo(), { ...one, tracker, suite: [stop], config: { suiteCommand: SUITE } });
    assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
    assert.equal(probe.suite.runs.length, 2);
    assert.ok(fs.existsSync(path.join(probe.dir, "suite-1.log")));
    assert.equal(fs.readFileSync(path.join(probe.dir, "suite-2.log"), "utf8"), "all passed\n");
    assert.deepEqual(suitesBegan(probe.ui.notified), [1, 2]);
    assert.deepEqual(probe.ui.asked, []);
    assert.equal(planningsBegan(probe.ui.notified), 1, "the plan was revised");
    assert.ok(probe.ui.said.some((line) => line.includes(suiteRepeatLine(FULL_SUITE_PHASE + " 1", SUITE))), probe.ui.said.join("\n"));
    assert.ok(fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8").includes(suiteRepeatLine(FULL_SUITE_PHASE + " 1", SUITE)));
    assert.equal((await Effect.runPromise(tracker.items)).find((i) => i.id === scriptedItem.id)?.state, "implemented");
    assert.deepEqual(lastForeseen(probe.ui.notified), ["planning1", "execution1", "work1", "suite1", "suite2"]);
  });
}

test("(g) a suite stopped twice asks Run the suite again or Stop; Run the suite again, then passed, finishes", async () => {
  const { wiring, probe } = testWiring(tempRepo(), { ...one, answers: [{ beside: TRANSPORT_ANSWERS.retry }], suite: [timedOut, timedOut], config: { suiteCommand: SUITE } });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
  assert.equal(suiteQuestions(probe).length, 1);
  assert.equal(probe.suite.runs.length, 3);
  assert.equal(planningsBegan(probe.ui.notified), 1, "the plan was revised");
  // W1-R1-2: the material is the suite's own kind, and the question names the heading the page shows it under.
  const [question] = suiteQuestions(probe);
  assert.ok(question.attached !== null);
  assert.equal(question.attached.kind, "suiteStop");
  assert.ok(piecesText(question.question).includes(attachedHeading(question.attached.kind)), piecesText(question.question));
  // W1-R1-1: both stops are named with their logs, and the history names suite run 1's automatic repeat.
  const attached = blocksText(question.attached.blocks).join("\n");
  for (const n of [1, 2]) assert.ok(attached.includes(recordPath(rootOf(probe.dir), { kind: "suiteLog", n })), attached);
  const history = blocksText(question.history).join("\n");
  assert.match(history, /[Ss]uite run 1\b/u);
  assert.match(history, /automatic repeat/u);
});

test("(h) a suite stopped twice, answered Stop: the run halts with 1 and SuiteStopped", async () => {
  const { wiring, probe } = testWiring(tempRepo(), { ...one, answers: [{ beside: TRANSPORT_ANSWERS.stop }], suite: [timedOut, timedOut], config: { suiteCommand: SUITE } });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 1);
  assert.equal(suiteQuestions(probe).length, 1);
  // Issue #243: the suite ran again beside the question, and the Stop interrupted that third run.
  assert.ok(probe.suite.runs.length >= 2);
  const halt = suiteStoppedText(SUITE, 2, 2, "it ran longer than 40 minutes and was stopped");
  assert.ok(probe.ui.said.some((line) => line.includes(halt)), probe.ui.said.join("\n"));
});

test("(j) a suite ended by a signal is a fault of the work: the plan is revised from it", async () => {
  const signalled: SuiteResult = { _tag: "Failed", reason: { kind: "signal", signal: "SIGKILL" }, output: "killed\n", ms: 10 };
  const { wiring, probe } = testWiring(tempRepo(), {
    steps: [{ output: noQuestions, plan: "v1" }, { output: noQuestions, plan: "v2" }],
    reviews: [{ issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }],
    execs: [finished, finished],
    suite: [signalled],
    config: { suiteCommand: SUITE },
  });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
  assert.deepEqual(probe.ui.asked, []);
  const revision = probe.planner.prompts.find((p) => p.includes("Interloq then ran the whole suite"));
  assert.ok(revision !== undefined && revision.includes("SIGKILL"));
});

test("(k) the automatic repeat is once per run: a later stop in another iteration asks at once", async () => {
  const { wiring, probe } = testWiring(tempRepo(), {
    answers: [{ beside: TRANSPORT_ANSWERS.retry }],
    steps: [{ output: noQuestions, plan: "v1" }, { output: noQuestions, plan: "v2" }],
    reviews: [{ issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }],
    execs: [finished, finished],
    suite: [timedOut, failing, timedOut],
    config: { suiteCommand: SUITE },
  });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
  assert.equal(probe.suite.runs.length, 4, "a repeat, a failure, a stop asked about, a pass");
  assert.equal(suiteQuestions(probe).length, 1);
  // W1-R1-1: the question's history names suite run 1, whose stop used the repeat in iteration 1, and its material that run's log.
  const [question] = suiteQuestions(probe);
  assert.ok(question.attached !== null);
  assert.ok(blocksText(question.attached.blocks).join("\n").includes(recordPath(rootOf(probe.dir), { kind: "suiteLog", n: 1 })));
  const history = blocksText(question.history).join("\n");
  assert.match(history, /[Ss]uite run 1\b/u);
  assert.match(history, /automatic repeat/u);
  assert.equal(planningsBegan(probe.ui.notified), 2);
});

// Issue #49: the suite's output reaches the live panel as it arrives, sanitized, and never the run's records.
const ESC = "\u001b";
const suiteOutputs = (outputs: readonly OutputEvent[]): OutputEvent[] => outputs.filter((e) => e._tag !== "Touched" && e.key.startsWith("suite:"));

test("(m) the suite's chunks reach the panel sanitized between its Started and its Finished, and none reaches conversation.md", async () => {
  const { wiring, probe } = testWiring(tempRepo(), { ...one, config: { suiteCommand: SUITE } });
  probe.suite.printed.push(["ok 1 the first\n", `ok 2 ${ESC}[3`, "2mgreen", `${ESC}[0m${ESC}[2K\nunique-marker-49\n`]);
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
  const events = suiteOutputs(probe.ui.outputs);
  assert.deepEqual(events[0], { _tag: "Started", key: "suite:1", name: SUITE_OUTPUT_NAME });
  assert.deepEqual(events.at(-1), { _tag: "Finished", key: "suite:1", name: SUITE_OUTPUT_NAME, status: { _tag: "Exited", code: 0 } });
  const printed = events.flatMap((e) => (e._tag === "Printed" ? [e.text] : []));
  assert.equal(printed.join(""), `ok 1 the first\nok 2 ${ESC}[32mgreen${ESC}[0m\nunique-marker-49\n`);
  assert.ok(!fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8").includes("unique-marker-49"));
});

test("(n) a failing suite's Finished carries its exit code", async () => {
  const { wiring, probe } = testWiring(tempRepo(), {
    steps: [{ output: noQuestions, plan: "v1" }, { output: noQuestions, plan: "v2" }],
    reviews: [{ issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }],
    execs: [finished, finished],
    suite: [failing],
    config: { suiteCommand: SUITE },
  });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
  const ends = suiteOutputs(probe.ui.outputs).filter((e) => e._tag === "Finished");
  assert.deepEqual(ends.map((e) => (e._tag === "Finished" ? [e.key, e.status] : null)), [["suite:1", { _tag: "Exited", code: 1 }], ["suite:2", { _tag: "Exited", code: 0 }]]);
});

test("(o) Stop task during the suite leaves a Finished with Stopped as its last output event", async (t) => {
  const held = heldProcesses(t);
  const { wiring, probe } = testWiring(tempRepo(), { ...one, suite: ["hang"], config: { suiteCommand: SUITE } });
  const fiber = forkedRun(held, wiring, probe.project);
  await waitUntil(() => probe.suite.runs.length > 0, "start of the suite run");
  await Effect.runPromise(Fiber.interrupt(fiber));
  assert.equal(exitCodeOf(await Effect.runPromise(Fiber.await(fiber))), 130);
  const events = suiteOutputs(probe.ui.outputs);
  assert.deepEqual(events.at(-1), { _tag: "Finished", key: "suite:1", name: SUITE_OUTPUT_NAME, status: { _tag: "Stopped" } });
});

// Issue #199: the end-to-end command, a second final command run after the suite command passes, each run its own
// suite run with its own log and limit; a failure of either revises the plan, and then both run again in order.
const E2E = "script/e2e --all";
const runsOf = (probe: { suite: { runs: readonly { command: string }[] } }): string[] => probe.suite.runs.map((r) => r.command);

test("(e2e-a) both final commands pass: the suite command, then the end-to-end command, each with its own log and limit", async () => {
  const tracker = fakeTrackerOf([scriptedItem]);
  const { wiring, probe } = testWiring(tempRepo(), { ...one, tracker, config: { suiteCommand: SUITE, endToEndCommand: E2E } });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
  assert.deepEqual(probe.suite.runs, [
    { command: SUITE, cwd: probe.project, ceilingMs: 2_400_000, countsFile: `${probe.dir}/suite-1-counts.json` },
    { command: E2E, cwd: probe.project, ceilingMs: 2_400_000, countsFile: `${probe.dir}/suite-2-counts.json` },
  ]);
  assert.ok(fs.existsSync(path.join(probe.dir, "suite-1.log")) && fs.existsSync(path.join(probe.dir, "suite-2.log")));
  assert.equal((await Effect.runPromise(tracker.items)).find((i) => i.id === scriptedItem.id)?.state, "implemented");
  assert.deepEqual(suitesBegan(probe.ui.notified), [1, 2]);
  assert.deepEqual(lastForeseen(probe.ui.notified), ["planning1", "execution1", "work1", "suite1", "suite2"]);
  const first = probe.ui.notified.find((e) => e._tag === "PhasesForeseen");
  assert.ok(first !== undefined);
  assert.deepEqual(lastForeseen([first]), ["planning1", "execution1", "work1", "suite1", "suite2"], "both runs are foreseen from the start");
});

test("(e2e-b) the suite command fails: the end-to-end command does not run until the suite passes after the revision", async () => {
  const { wiring, probe } = testWiring(tempRepo(), {
    steps: [{ output: noQuestions, plan: "v1" }, { output: noQuestions, plan: "v2" }],
    reviews: [{ issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }],
    execs: [finished, finished],
    suite: [failing],
    config: { suiteCommand: SUITE, endToEndCommand: E2E },
  });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
  assert.deepEqual(runsOf(probe), [SUITE, SUITE, E2E]);
});

test("(e2e-c) the end-to-end command fails, then passes: a revision from its failure, and both run again in order", async () => {
  const tracker = fakeTrackerOf([scriptedItem]);
  const { wiring, probe } = testWiring(tempRepo(), {
    steps: [{ output: noQuestions, plan: "v1" }, { output: noQuestions, plan: "v2" }],
    reviews: [{ issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }],
    execs: [finished, finished],
    suite: [{ _tag: "Passed", output: "all passed\n", ms: 1 }, failing],
    tracker,
    config: { suiteCommand: SUITE, endToEndCommand: E2E },
  });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
  assert.deepEqual(runsOf(probe), [SUITE, E2E, SUITE, E2E]);
  const revision = probe.planner.prompts.find((p) => p.includes("Interloq then ran the whole suite"));
  assert.ok(revision !== undefined, "no planning prompt names the failed run");
  assert.ok(revision.includes(`\`${E2E}\``) && revision.includes("not ok 7 the parser rejects a blank id"));
  assert.match(revision, /plan-review\/runs\/[^/\s]+\/suite-2\.log/u);
  assert.equal(probe.reviewer.prompts.length, 4);
  assert.deepEqual(lastForeseen(probe.ui.notified), ["planning1", "execution1", "work1", "suite1", "suite2", "planning2", "execution2", "work2", "suite3", "suite4"]);
  assert.equal((await Effect.runPromise(tracker.items)).find((i) => i.id === scriptedItem.id)?.state, "implemented");
});

test("(e2e-d) the end-to-end command stopped by its limit once is run again with no question and no revision", async () => {
  const { wiring, probe } = testWiring(tempRepo(), { ...one, suite: [{ _tag: "Passed", output: "all passed\n", ms: 1 }, timedOut], config: { suiteCommand: SUITE, endToEndCommand: E2E } });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
  assert.deepEqual(runsOf(probe), [SUITE, E2E, E2E]);
  assert.deepEqual(probe.ui.asked, []);
  assert.equal(planningsBegan(probe.ui.notified), 1);
});

test("(e2e-e) only the end-to-end command configured: it alone runs", async () => {
  const { wiring, probe } = testWiring(tempRepo(), { ...one, config: { endToEndCommand: E2E } });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
  assert.deepEqual(runsOf(probe), [E2E]);
});

// Issue #39 (S8): the suite's line names each command its counts file reports, with its counts; Interloq records them in
// suite-<n>.json and notifies the page; with no counts file the line is what it was, and a fall in a passed count since
// the previous run of the same command is stated.
const check: CommandReport = { _tag: "Uncounted", name: "npm run check", outcome: "passed" };
const unit = (passed: number, failed = 0): CommandReport => ({ _tag: "Counted", name: "npm run test:unit", outcome: failed === 0 ? "passed" : "failed", scope: "whole", counts: { passed, failed, skipped: 1 } });
const countsText = (commands: readonly [CommandReport, ...CommandReport[]]): string => encodeCountsFile({ version: 2, commands });
const suiteRecord = (dir: string, n: number) => Schema.decodeUnknownSync(SuiteRecordSchema)(JSON.parse(fs.readFileSync(path.join(dir, `suite-${n}.json`), "utf8")));
const counted = (notified: readonly { _tag: string }[]) => notified.filter((e) => e._tag === "SuiteCounted");

test("(p) a suite whose command wrote its counts: the line names each command with its counts, recorded and notified", async () => {
  const reports = [check, unit(10)] as const;
  const { wiring, probe } = testWiring(tempRepo(), { ...one, config: { suiteCommand: SUITE }, suiteReports: [countsText(reports)] });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
  const line = suitePassedLine(FULL_SUITE_PHASE, SUITE, reports);
  assert.ok(line.includes(commandReportsText(reports)), line);
  assert.ok(probe.ui.said.some((l) => l.includes(line)), probe.ui.said.join("\n"));
  assert.ok(fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8").includes(line));
  assert.deepEqual(suiteRecord(probe.dir, 1), { version: 2, suite: 1, command: SUITE, result: "passed", reported: { _tag: "Reported", commands: reports }, parts: [] });
  assert.deepEqual(counted(probe.ui.notified), [{ _tag: "SuiteCounted", phase: { kind: "suite", n: 1 }, commands: reports }]);
});

test("(q) a suite that wrote no counts file: the line as before, recorded as not reported, nothing notified", async () => {
  const { wiring, probe } = testWiring(tempRepo(), { ...one, config: { suiteCommand: SUITE } });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
  assert.equal(suitePassedLine(FULL_SUITE_PHASE, SUITE, []), `${FULL_SUITE_PHASE} passed: ${SUITE}.`);
  assert.ok(probe.ui.said.some((l) => l.includes(`${FULL_SUITE_PHASE} passed: ${SUITE}.`)));
  assert.deepEqual(suiteRecord(probe.dir, 1).reported, { _tag: "NotReported" });
  assert.deepEqual(counted(probe.ui.notified), []);
});

test("(r) an unreadable counts file: the line as before, its reason in the record alone", async () => {
  const { wiring, probe } = testWiring(tempRepo(), { ...one, config: { suiteCommand: SUITE }, suiteReports: ["{ not json"] });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
  const said = probe.ui.said.find((l) => l.includes(`${FULL_SUITE_PHASE} passed`));
  assert.equal(said?.trim(), suitePassedLine(FULL_SUITE_PHASE, SUITE, []));
  assert.equal(suiteRecord(probe.dir, 1).reported._tag, "Unreadable");
  assert.deepEqual(counted(probe.ui.notified), []);
});

test("(s) a suite that fails and then passes with fewer passed tests: the second line states the fall", async () => {
  const { wiring, probe } = testWiring(tempRepo(), {
    steps: [{ output: noQuestions, plan: "v1" }, { output: noQuestions, plan: "v2" }],
    reviews: [{ issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }],
    execs: [finished, finished],
    suite: [failing],
    suiteReports: [countsText([unit(812, 1)]), countsText([unit(790)])],
    config: { suiteCommand: SUITE },
  });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
  const conversation = fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8");
  const failedLine = suiteFailedLine(FULL_SUITE_PHASE, SUITE, { kind: "exit", code: 1 }, recordPath(rootOf(probe.dir), { kind: "suiteLog", n: 1 }), [unit(812, 1)]);
  assert.ok(conversation.includes(failedLine), conversation);
  const fall = fallenCountsText([{ name: "npm run test:unit", before: 812, after: 790 }], `${FULL_SUITE_PHASE} 1`);
  assert.ok(conversation.includes(`${suitePassedLine(`${FULL_SUITE_PHASE} 2`, SUITE, [unit(790)])} ${fall}`), conversation);
});

// ---- Issue #243: the question after a stop that used the repeat no longer waits ----

test("#243: a second stop outside the work runs the suite again with nothing answered, and the run finishes when it passes", async () => {
  const { wiring, probe } = testWiring(tempRepo(), { ...one, suite: [timedOut, timedOut], config: { suiteCommand: SUITE } });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
  assert.equal(suiteQuestions(probe).length, 1);
  assert.equal(probe.suite.runs.length, 3);
  assert.deepEqual(probe.ui.asked, []);
});

test("#243: Run the suite again answered, then another stop outside the work: a fresh question is presented", async () => {
  const { wiring, probe } = testWiring(tempRepo(), { ...one, answers: [{ beside: TRANSPORT_ANSWERS.retry }], suite: [timedOut, timedOut, timedOut], config: { suiteCommand: SUITE } });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
  const numbers = suiteQuestions(probe).map((q) => q.number);
  assert.equal(numbers.length, 2, String(numbers));
  assert.notEqual(numbers[0], numbers[1]);
});

// W1-R1-2 of issue #243: a Stop given as the suite run beside its question ends is honored whichever side wins the race,
// and its decision line is written once.
const stopLine = "**User decision:** stop the run";
const heldStopLine = (held: Promise<void>) => (store: StoreShape): StoreShape => ({
  ...store,
  converse: (md) => (md.includes(stopLine) ? Effect.promise(() => held).pipe(Effect.andThen(store.converse(md))) : store.converse(md)),
});
const countOf = (text: string, part: string): number => text.split(part).length - 1;

test("#243 W1-R1-2: Stop answered while the suite run is gated and the suite then passes at once: the run halts with SuiteStopped, the line once", async () => {
  let started!: () => void;
  const begun = new Promise<void>((r) => (started = r));
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let releaseLine!: () => void;
  const lineHeld = new Promise<void>((r) => (releaseLine = r));
  const gated = { gate: () => (started(), gate), result: { _tag: "Passed", output: "all passed\n", ms: 1 } as SuiteResult };
  const { wiring, probe } = testWiring(tempRepo(), {
    ...one,
    answers: [{ beside: TRANSPORT_ANSWERS.stop, when: () => begun.then(() => { release(); setTimeout(releaseLine, 30); }) }],
    suite: [timedOut, timedOut, gated],
    config: { suiteCommand: SUITE },
    store: heldStopLine(lineHeld),
  });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 1);
  const conversation = fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8");
  assert.ok(conversation.includes(suiteStoppedText(SUITE, 2, 2, "it ran longer than 40 minutes and was stopped")), conversation);
  assert.equal(countOf(conversation, stopLine), 1, conversation);
});

test("#243 W1-R1-2: Stop answered while the suite run is gated and never released: the run halts with SuiteStopped, the line once", async () => {
  let started!: () => void;
  const begun = new Promise<void>((r) => (started = r));
  let releaseLine!: () => void;
  const lineHeld = new Promise<void>((r) => (releaseLine = r));
  const gated = { gate: () => (started(), new Promise<void>(() => {})), result: { _tag: "Passed", output: "", ms: 1 } as SuiteResult };
  const { wiring, probe } = testWiring(tempRepo(), {
    ...one,
    answers: [{ beside: TRANSPORT_ANSWERS.stop, when: () => begun.then(() => void setTimeout(releaseLine, 30)) }],
    suite: [timedOut, timedOut, gated],
    config: { suiteCommand: SUITE },
    store: heldStopLine(lineHeld),
  });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 1);
  const conversation = fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8");
  assert.ok(conversation.includes(suiteStoppedText(SUITE, 2, 2, "it ran longer than 40 minutes and was stopped")), conversation);
  assert.equal(countOf(conversation, stopLine), 1, conversation);
});

// ---- W6-R1-1: the suite's question's Scope closed by the cleanup even while the question is being presented ----

test("W6-R1-1: Stop task while the suite-stopped question's record is written: the run ends 130, and once released no question is asked", async () => {
  const events: RunEvent[] = [];
  const web = await Effect.runPromise(makeWebUi((e) => Effect.sync(() => void events.push(e))));
  const reached = resolvable();
  const release = resolvable();
  let released = false;
  const afterRelease: string[] = [];
  const questionText = suiteStoppedQuestion("", SUITE);
  const { wiring, probe } = testWiring(tempRepo(), {
    ...one,
    ui: web,
    suite: [timedOut, timedOut, "hang"],
    config: { suiteCommand: SUITE },
    store: (store) => ({
      ...store,
      converse: (md) =>
        Effect.suspend(() => {
          if (released) afterRelease.push(md);
          return md.includes(questionText) ? Effect.promise(() => (reached.resolve(), release.promise)).pipe(Effect.andThen(store.converse(md))) : store.converse(md);
        }),
    }),
  });
  const fiber = Effect.runFork(Effect.scoped(program(scriptedStart(probe.project), wiring)));
  await reached.promise;
  await Effect.runPromise(Fiber.interrupt(fiber));
  const exit = await Effect.runPromise(Fiber.await(fiber));
  assert.equal(exitCodeOf(exit), 130);
  released = true;
  release.resolve();
  await sleep(50);
  assert.equal(events.filter((e) => e._tag === "Asked" && e.beside !== null).length, 0, "an Asked with beside was published");
  assert.equal(await Effect.runPromise(web.pending), null);
  assert.deepEqual(afterRelease, []);
});
