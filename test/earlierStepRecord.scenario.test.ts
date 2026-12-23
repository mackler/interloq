// Issue #292: a run that takes an earlier run's plan (issue #180) gives each step that run did the test-first record that
// run reported, named by its records directory and phase, and the code review raises nothing for it. Only a step with no
// record in either run is shown as having none.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect } from "effect";
import { program } from "../src/program.ts";
import * as prompts from "../src/prompts.ts";
import type * as S from "../src/schema.ts";
import { earlierRun, revision, step } from "./earlierRunFixture.ts";
import { EARLIER_ROOT, finished, scriptedStart, tempRepo, testWiring } from "./helpers.ts";

const PLAN: S.RecordedPlan = { stages: [{ number: 1, title: "Plan", steps: [step("S1", 1, "done"), step("S2", 2, "done"), step("S3", 3, "pending")] }] };
const entry = (id: string, observed: string): S.StepTestFirst => ({ step: id, tests: [{ test: `test/${id}.test.ts`, observed }], refactor: `refactor of ${id}` });

const run = async (prepare: (repo: string) => void) => {
  const repo = tempRepo();
  prepare(repo);
  const { wiring, probe } = testWiring(repo, {
    steps: [{ output: revision(PLAN) }],
    reviews: [{ issues: [] }, { issues: [] }],
    execs: [{ ...finished, testFirst: [entry("S3", "THIS-RUN-FAILURE")] }],
    execScripts: [{ reports: [["S3", "started"], ["S3", "done"]] }],
  });
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)));
  const part = probe.reviewer.partPrompts.find((p) => p.startsWith("Interloq review part: stage-1."));
  return { code, part, probe };
};

test("a step the earlier run did carries that run's record, named by its directory and phase, and the code review raises nothing", async () => {
  const { code, part, probe } = await run((repo) => earlierRun(repo, EARLIER_ROOT, { plan: PLAN, executions: [{ phase: 1, testFirst: [entry("S1", "EARLIER-FAILURE")] }] }));
  assert.equal(code, 0);
  assert.ok(part !== undefined, probe.reviewer.partPrompts.map((p) => p.slice(0, 80)).join("\n"));
  assert.ok(part.includes(`The tests execution phase 1 of the earlier run recorded in ${prompts.runDir(EARLIER_ROOT)} reported as first failing for step S1`) && part.includes("EARLIER-FAILURE"), part.slice(-1500));
  assert.ok(part.includes("The tests execution phase 1 reported as first failing for step S3") && part.includes("THIS-RUN-FAILURE"));
  assert.ok(part.includes("No execution phase reported a test-first record for step S2."));
  assert.ok(!part.includes("No execution phase reported a test-first record for step S1.") && !part.includes("No execution phase reported a test-first record for step S3."));
  const log = path.join(probe.dir, "work-review-log.json");
  assert.deepEqual(fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, "utf8")).entries : [], []);
});

test("an earlier run whose report cannot be read: the run ends 0 and the step is shown as having no record", async () => {
  const { code, part } = await run((repo) => {
    earlierRun(repo, EARLIER_ROOT, { plan: PLAN });
    fs.writeFileSync(path.join(repo, "plan-review", EARLIER_ROOT, "execution-1"), "not a directory");
  });
  assert.equal(code, 0);
  assert.ok(part !== undefined && part.includes("No execution phase reported a test-first record for step S1."));
});
