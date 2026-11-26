import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { controlled, tick } from "./stagesFake.ts";
import { Option, Result } from "effect";
import type { CommandReport } from "../src/testCounts.ts";
import { countsFileOf, NO_REPORT, runStages, spawnStage, type Stage, type StageResult, type Stages, stageReport, summary, testStages, verdict } from "../scripts/test-all.ts";
import { commandReportText } from "../src/prompts.ts";
import { decodeCountsFile, encodeCountsFile } from "../src/testCounts.ts";

// Issue #75: npm test runs the stages that share nothing at once. Since the developer's decision of 19 Oct 2026 (the
// run of issue #179) it runs no end-to-end stage after them: those are `npm run test:e2e`, a step of their own in CI.

const names = testStages.parallel.map((s) => s.name);

test("property: verdict fails if and only if some stage failed, and names exactly the failed ones", () => {
  fc.assert(
    fc.property(fc.array(fc.integer({ min: 0, max: 255 }), { minLength: 1, maxLength: 6 }), (codes) => {
      const results = codes.map((code, i) => ({ stage: { name: `s${i}`, script: `s${i}`, report: NO_REPORT }, code, output: "", report: stageReport({ name: `s${i}`, script: `s${i}`, report: NO_REPORT }, code, null) }));
      const v = verdict(results);
      assert.equal(v.passed, codes.every((c) => c === 0));
      assert.deepEqual(v.failed, results.filter((r) => r.code !== 0).map((r) => r.stage.name));
    }),
  );
});

test("the five stages all start before any of them ends, nothing starts after them, and all passing gives code 0", async () => {
  const c = controlled();
  const outcome = runStages(testStages, c.start);
  await tick();
  assert.deepEqual([...c.started].sort(), [...names].sort());
  for (const n of names) await c.end(n, 0);
  assert.deepEqual([...c.started].sort(), [...names].sort(), "a stage started after the five");
  const done = await outcome;
  assert.equal(done.code, 0);
  assert.deepEqual(done.results.map((r) => r.stage.name).sort(), [...names].sort());
});

for (const failing of names) {
  test(`a failure of ${failing} lets the others run to their end, starts nothing after them, and gives code 1`, async () => {
    const c = controlled();
    const ended: string[] = [];
    const outcome = runStages(testStages, c.start, (r) => ended.push(r.stage.name));
    await tick();
    await c.end(failing, 1);
    for (const n of names.filter((n) => n !== failing)) await c.end(n, 0);
    const done = await outcome;
    assert.equal(done.code, 1);
    assert.deepEqual([...c.started].sort(), [...names].sort(), "a stage started after the five");
    assert.deepEqual([...ended].sort(), [...names].sort(), "a stage was not reported when it ended");
  });
}

test("npm test runs five stages at once and no end-to-end stage", () => {
  assert.equal(testStages.kind, "parallel");
  assert.deepEqual(testStages.parallel.map((s) => s.script), ["check", "test:unit", "test:cli", "test:web", "build"]);
  assert.ok(!testStages.parallel.some((s) => s.script === "test:e2e"), "npm test runs the end-to-end tests");
});

const two: Stages = { kind: "parallel", parallel: [{ name: "a", script: "a", report: NO_REPORT }, { name: "b", script: "b", report: NO_REPORT }] };

for (const [codeA, expected] of [[0, 0], [1, 1]] as const) {
  test(`a run without a final stage starts both stages at once, nothing after them, and gives code ${expected}`, async () => {
    const c = controlled();
    const outcome = runStages(two, c.start);
    await tick();
    assert.deepEqual([...c.started].sort(), ["a", "b"]);
    await c.end("a", codeA);
    await c.end("b", 0);
    const done = await outcome;
    assert.deepEqual([...c.started].sort(), ["a", "b"], "a stage started after the parallel ones");
    assert.equal(done.code, expected);
  });
}

test("property: every parallel stage starts before any ends, each stage that ran is reported once, the final stage runs if and only if all passed, and the code is 1 if and only if a stage that ran failed", async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.integer({ min: 0, max: 3 }), { minLength: 1, maxLength: 6 }),
      fc.option(fc.integer({ min: 0, max: 3 }), { nil: undefined }),
      async (codes, finalCode) => {
        const stage = (name: string): Stage => ({ name, script: name, report: NO_REPORT });
        const parallel = codes.map((_, i) => stage(`p${i}`));
        const nonEmpty: readonly [Stage, ...Stage[]] = [parallel[0] ?? stage("p0"), ...parallel.slice(1)];
        const stages: Stages =
          finalCode === undefined ? { kind: "parallel", parallel: nonEmpty } : { kind: "thenFinal", parallel: nonEmpty, final: stage("final") };
        const c = controlled();
        const reported: string[] = [];
        const outcome = runStages(stages, c.start, (r) => reported.push(r.stage.name));
        await tick();
        assert.deepEqual([...c.started].sort(), parallel.map((s) => s.name).sort());
        for (const [i, code] of codes.entries()) await c.end(`p${i}`, code);
        const allPassed = codes.every((x) => x === 0);
        const finalRuns = finalCode !== undefined && allPassed;
        assert.equal(c.started.includes("final"), finalRuns);
        if (finalRuns) await c.end("final", finalCode);
        const done = await outcome;
        const ran = finalRuns ? [...codes, finalCode] : codes;
        assert.deepEqual([...reported].sort(), [...parallel.map((s) => s.name), ...(finalRuns ? ["final"] : [])].sort());
        assert.equal(done.code, ran.some((x) => x !== 0) ? 1 : 0);
      },
    ),
    { numRuns: 100 },
  );
});

test("spawnStage collects a real child process's exit code and output", async () => {
  const start = spawnStage(process.execPath, (s) => ["-e", s.script]);
  const [ok, bad] = await Promise.all([
    start({ name: "ok", script: "console.log('out'); console.error('err')", report: NO_REPORT }),
    start({ name: "bad", script: "console.log('failing'); process.exit(3)", report: NO_REPORT }),
  ]);
  assert.equal(ok.code, 0);
  assert.match(ok.output, /out/);
  assert.match(ok.output, /err/);
  assert.equal(bad.code, 3);
  assert.match(bad.output, /failing/);
});

// Issue #39 (S5): each stage's counts, read from its runner's structured report, named in the summary and written to the
// counts file Interloq names.
const stageOf = (script: string): Stage => testStages.parallel.find((s) => s.script === script) ?? assert.fail(script);
const VITEST = JSON.stringify({ numPassedTests: 300, numFailedTests: 0, numPendingTests: 2, numTodoTests: 1, testResults: [] });

test("npm test's stages read the report of their runner, and check and build count nothing", () => {
  assert.deepEqual(testStages.parallel.map((s) => [s.script, s.report.kind]), [["check", "none"], ["test:unit", "nodeTest"], ["test:cli", "tap"], ["test:web", "vitest"], ["build", "none"]]);
});

test("stageReport: a build is uncounted, a counting stage with its report counted, and one without its report uncounted", () => {
  assert.deepEqual(stageReport(stageOf("build"), 0, null), { _tag: "Uncounted", name: "npm run build", outcome: "passed" });
  assert.deepEqual(stageReport(stageOf("check"), 2, "{}"), { _tag: "Uncounted", name: "npm run check", outcome: "failed" });
  assert.deepEqual(stageReport(stageOf("test:unit"), 1, JSON.stringify({ passed: 5, failed: 1, cancelled: 0, skipped: 0, todo: 2 })), {
    _tag: "Counted", name: "npm run test:unit", outcome: "failed", scope: "whole", counts: { passed: 5, failed: 1, skipped: 2 },
  });
  assert.deepEqual(stageReport(stageOf("test:web"), 0, null), { _tag: "Uncounted", name: "npm run test:web", outcome: "passed" });
  assert.deepEqual(stageReport(stageOf("test:cli"), 0, "not tap"), { _tag: "Uncounted", name: "npm run test:cli", outcome: "passed" });
});

test("the seam: a Vitest report's counts appear unchanged in the summary and in the counts file", async () => {
  const c = controlled();
  const outcome = runStages(testStages, c.start);
  await tick();
  for (const s of testStages.parallel) await c.end(s.name, 0, s.script === "test:web" ? VITEST : null);
  const done = await outcome;
  const web = { _tag: "Counted" as const, name: "npm run test:web", outcome: "passed" as const, scope: "whole" as const, counts: { passed: 300, failed: 0, skipped: 3 } };
  const text = summary("npm test", done);
  assert.ok(text.startsWith("npm test: every stage passed. "), text);
  for (const r of done.results) assert.ok(text.includes(commandReportText(r.report)), commandReportText(r.report));
  assert.ok(text.includes(commandReportText(web)));
  const file = Option.getOrThrow(countsFileOf(done.results));
  assert.deepEqual(Result.getOrThrow(decodeCountsFile(encodeCountsFile(file))).commands, done.results.map((r) => r.report));
  assert.deepEqual(file.commands.find((r) => r.name === "npm run test:web"), web);
});

// Issue #261 (S2): npm test announces its stages before it starts any, then writes each start and end as it happens.
import { allStages, countsWriter, stageName } from "../scripts/test-all.ts";
import { encodeSuiteLine, partsOf, readSuiteLines, SUITE_LINE_VERSION, type SuiteLine, SuiteLineSchema, type SuitePart, suiteReportedOf } from "../src/testCounts.ts";
import { Schema } from "effect";

/** An in-memory file and a clock of distinct instants, each instant it gave recorded in call order. */
const memoryWriter = () => {
  const file = { text: "" };
  const instants: string[] = [];
  const base = Date.UTC(2026, 10, 26, 9, 0, 0);
  const now = () => {
    const at = new Date(base + instants.length * 1000).toISOString();
    instants.push(at);
    return at;
  };
  const writer = countsWriter("counts.json", now, (_p, t) => { file.text += t; }, (_p, t) => { file.text = t; });
  return { file, instants, writer };
};
const wholeLines = (text: string): readonly SuiteLine[] => {
  const read = readSuiteLines(text, true);
  assert.ok(Result.isSuccess(read) && Option.isSome(read.success), `expected the lines of ${JSON.stringify(text)}`);
  return read.success.value;
};

test("runStages tells each stage's start before its end, and never the start of a final stage that does not run", async () => {
  const stage = (name: string): Stage => ({ name, script: name, report: NO_REPORT });
  for (const passes of [true, false]) {
    const c = controlled();
    const events: string[] = [];
    const outcome = runStages({ kind: "thenFinal", parallel: [stage("a"), stage("b")], final: stage("final") }, c.start, (r) => events.push(`end ${r.stage.name}`), (s) => events.push(`start ${s.name}`));
    await tick();
    await c.end("a", 0);
    await c.end("b", passes ? 0 : 1);
    if (passes) await c.end("final", 0);
    await outcome;
    assert.deepEqual(events, passes ? ["start a", "start b", "end a", "end b", "start final", "end final"] : ["start a", "start b", "end a", "end b"]);
  }
});

test("the writer's announcement is one compact line before any start, and every line carries the clock's instant for its call", async () => {
  const { file, instants, writer } = memoryWriter();
  writer.announce(testStages);
  const [at] = instants;
  assert.equal(file.text, encodeSuiteLine({ kind: "parts", version: SUITE_LINE_VERSION, names: allStages(testStages).map(stageName) as [string, ...string[]], at: at ?? "" }));
  const c = controlled();
  const outcome = runStages(testStages, c.start, writer.ended, writer.started);
  await tick();
  for (const s of testStages.parallel) await c.end(s.name, 0, s.script === "test:web" ? VITEST : null);
  const done = await outcome;
  const decoded = file.text.trimEnd().split("\n").map((l) => Schema.decodeUnknownSync(SuiteLineSchema)(JSON.parse(l)));
  assert.deepEqual(decoded.map((l) => l.at), instants);
  assert.equal(decoded.length, 1 + 2 * testStages.parallel.length);
  assert.ok(partsOf(wholeLines(file.text)).every((p) => p.state._tag === "Ended" && p.state.startedAt !== null));
  // The seam: what the writer wrote reports exactly the commands of the counts file of issue #39.
  assert.deepEqual(suiteReportedOf(Option.some(file.text)), { _tag: "Reported", commands: Option.getOrThrow(countsFileOf(done.results)).commands });
});

test("property: a run with a final stage reads back with that stage started if and only if every parallel stage passed", async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(fc.integer({ min: 0, max: 2 }), { minLength: 1, maxLength: 4 }), async (codes) => {
      const stage = (script: string): Stage => ({ name: script, script, report: NO_REPORT });
      const parallel = codes.map((_, i) => stage(`p${i}`));
      const stages: Stages = { kind: "thenFinal", parallel: [parallel[0] ?? stage("p0"), ...parallel.slice(1)], final: stage("final") };
      const { file, writer } = memoryWriter();
      writer.announce(stages);
      const c = controlled();
      const outcome = runStages(stages, c.start, writer.ended, writer.started);
      await tick();
      for (const [i, code] of codes.entries()) await c.end(`p${i}`, code);
      if (c.started.includes("final")) await c.end("final", 0);
      await outcome;
      const final = partsOf(wholeLines(file.text)).find((p) => p.name === "npm run final");
      assert.equal(final?.state._tag !== "NotStarted", codes.every((x) => x === 0));
    }),
    { numRuns: 100 },
  );
});

type RawNodeCounts = Readonly<{ passed: number; failed: number; cancelled: number; skipped: number; todo: number }>;
/** The report a stage's raw counts give, written here from the raw values and never by stageReport. */
const expectedReport = (stage: Stage, code: number, raw: RawNodeCounts | null): CommandReport => {
  const name = `npm run ${stage.script}`;
  const outcome = code === 0 ? "passed" : "failed";
  return stage.report.kind === "none" || raw === null
    ? { _tag: "Uncounted", name, outcome }
    : { _tag: "Counted", name, outcome, scope: "whole", counts: { passed: raw.passed, failed: raw.failed + raw.cancelled, skipped: raw.skipped + raw.todo } };
};

test("property: any interleaving of starts and ends, cut anywhere, reads as the reference model's lines and parts", () => {
  const n50 = fc.nat({ max: 50 });
  const arbRaw = fc.record({ passed: n50, failed: n50, cancelled: n50, skipped: n50, todo: n50 }, { noNullPrototype: true });
  const arbRun = fc.integer({ min: 1, max: 6 }).chain((n) => {
    const ops = Array.from({ length: n }, (_, i) => [i, i]).flat();
    return fc.tuple(
      fc.constant(n),
      fc.shuffledSubarray(ops, { minLength: ops.length, maxLength: ops.length }),
      fc.array(fc.tuple(fc.integer({ min: 0, max: 2 }), fc.boolean(), fc.option(arbRaw, { nil: null })), { minLength: n, maxLength: n }),
      fc.nat(),
    );
  });
  fc.assert(fc.property(arbRun, ([n, order, outcomes, cut]) => {
    const stages = Array.from({ length: n }, (_, i): Stage => ({ name: `s${i}`, script: `s${i}`, report: outcomes[i]![1] ? { kind: "nodeTest" } : NO_REPORT }));
    const runs: Stages = { kind: "parallel", parallel: [stages[0]!, ...stages.slice(1)] };
    const seen = new Set<number>();
    const ops = order.map((i) => {
      const kind = seen.has(i) ? ("end" as const) : ("start" as const);
      seen.add(i);
      return { i, kind };
    }).slice(0, cut % (order.length + 1));
    const { file, instants, writer } = memoryWriter();
    writer.announce(runs);
    // The writer alone is given the reports stageReport builds from each stage's raw report text.
    const results = stages.map((s, i): StageResult => {
      const [code, , raw] = outcomes[i]!;
      return { stage: s, code, output: "", report: stageReport(s, code, raw === null ? null : JSON.stringify(raw)) };
    });
    const expectedReports = stages.map((s, i) => expectedReport(s, outcomes[i]![0], outcomes[i]![2]));
    for (const op of ops) (op.kind === "start" ? writer.started(stages[op.i]!) : writer.ended(results[op.i]!));
    // The reference model, built from the operations and the raw values alone.
    const names = stages.map((s) => `npm run ${s.script}`) as [string, ...string[]];
    const expected: SuiteLine[] = [{ kind: "parts", version: SUITE_LINE_VERSION, names, at: instants[0]! }];
    ops.forEach((op, k) => expected.push(op.kind === "start" ? { kind: "started", name: names[op.i]!, at: instants[k + 1]! } : { kind: "ended", report: expectedReports[op.i]!, at: instants[k + 1]! }));
    assert.deepEqual(wholeLines(file.text), expected);
    const parts = names.map((name, i): SuitePart => {
      const k0 = ops.findIndex((o) => o.i === i && o.kind === "start");
      const k1 = ops.findIndex((o) => o.i === i && o.kind === "end");
      if (k1 >= 0) return { name, state: { _tag: "Ended", startedAt: instants[k0 + 1]!, endedAt: instants[k1 + 1]!, report: expectedReports[i]! } };
      if (k0 >= 0) return { name, state: { _tag: "Running", startedAt: instants[k0 + 1]! } };
      return { name, state: { _tag: "NotStarted" } };
    });
    assert.deepEqual(partsOf(wholeLines(file.text)), parts);
  }), { numRuns: 200, seed: 20261126 });
});
