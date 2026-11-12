// Issue #267: a code review whose every accepted correction both agents state changes only the execution's report
// amends the report and goes on as after a review with no counted issue: the final commands, the commit check and the
// run's end, with one planning phase and one execution phase. Any correction stated `work` re-plans as before.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect } from "effect";
import type { CollectedIssue } from "../src/correctionScope.ts";
import { program } from "../src/program.ts";
import * as prompts from "../src/prompts.ts";
import type { IssueId } from "../src/round.ts";
import * as S from "../src/schema.ts";
import type { SuiteResult } from "../src/suite.ts";
import { fakeTrackerOf, finished, issue, respond, scriptedItem, scriptedStart, type TestOptions, tempRepo, testWiring } from "./helpers.ts";

const noQuestions = { questions_for_user: [] };
const passed: SuiteResult = { _tag: "Passed", output: "all passed\n", ms: 1 };
const config = { suiteCommand: "script/test --all", endToEndCommand: "script/e2e --all" };
const read = (dir: string, name: string): string => fs.readFileSync(path.join(dir, name), "utf8");
const exists = (dir: string, name: string): boolean => fs.existsSync(path.join(dir, name));
const report: S.ExecOutcome = { ...finished, summary: "the navigation rail is labeled", testFirst: [{ step: "S1", tests: [{ test: "rail.test.ts", observed: "expected the name Notes" }], refactor: "nothing needed it" }] };
const ID = "W1-R1-S1-1";
const AMENDED = "The name after selection was not recorded: the probe and its output were deleted in S3.";
const scoped = (id: string, scope: S.CorrectionScope) => ({ ...issue(id), severity: "minor" as const, location: "S1", [S.CORRECTION_SCOPE_FIELD]: scope });
const disposition = (id: string, scope: S.CorrectionScope, action: S.Disposition["action"] = "partially_accepted") =>
  ({ id, action, rationale: `the report omits it (${id})`, duplicate_of: "", reverses: "", [S.CORRECTION_SCOPE_FIELD]: scope }) as never;
const response = (...dispositions: readonly never[]) => ({ output: respond([], { dispositions }) });
const amendment = (...ids: readonly string[]) => ({ output: { amendments: ids.map((id) => ({ id, text: AMENDED })) } });
const collected = (id: string, round: number, scope: S.CorrectionScope = "records"): CollectedIssue => ({ id: id as IssueId, round, scope });
const runProgram = (options: TestOptions) => {
  const { wiring, probe } = testWiring(tempRepo(), { tracker: fakeTrackerOf([scriptedItem]), config, suite: [passed, passed, passed, passed], execs: [report, finished], execScripts: [{ reports: [["S1", "started"], ["S1", "done"]] }, {}], ...options });
  return { probe, code: Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project, "implementation"), wiring))) };
};
const phasesBegun = (notified: readonly { _tag: string }[]) => notified.flatMap((e) => (e._tag === "PhaseBegan" ? [(e as unknown as { phase: { kind: string } }).phase.kind] : []));

test("case 1, the run of item #139: a report-only correction is amended, the final commands run, and the run ends 0 with one planning and one execution phase", async () => {
  const { probe, code } = runProgram({
    steps: [{ output: noQuestions, plan: "v1" }, response(disposition(ID, "records")), amendment(ID)],
    reviews: [{ issues: [] }, { issues: [] }, { issues: [] }],
    partReviews: { "step-S1": [{ issues: [scoped(ID, "records")] }, { issues: [] }] },
  });
  assert.equal(await code, 0);
  assert.ok(!exists(probe.dir, "planning-2"), "no planning phase 2");
  assert.ok(!exists(probe.dir, "execution-2"), "no execution phase 2");
  assert.deepEqual(phasesBegun(probe.ui.notified).filter((k) => k === "planning" || k === "execution"), ["planning", "execution"]);
  const amendmentFile = JSON.parse(read(probe.dir, "execution-1/report-amendment.json"));
  assert.deepEqual(amendmentFile, { version: 2, phase: 1, review: 1, amendments: [{ id: ID, round: 1, text: AMENDED }] });
  assert.ok(!read(probe.dir, "execution-1/result.json").includes(AMENDED), "result.json stays as the execution wrote it");
  const prompt = [...probe.planner.history.entries()].flatMap(([session, sent]) => sent.filter((p) => p.includes("by an amendment of that report")).map((p) => [session, p, sent] as const));
  assert.equal(prompt.length, 1, "one amendment call");
  const [session, text, sent] = prompt[0]!;
  assert.notEqual(session, "test-session");
  assert.ok(sent.some((p) => p.includes("contains a review of the work done in the project")), "in the work review's own session");
  assert.ok(text.includes(report.summary) && text.includes("rail.test.ts") && text.includes("expected the name Notes"));
  assert.equal(probe.planner.capabilities.at(-1), "readOnly");
  const conversation = read(probe.dir, "conversation.md");
  assert.ok(conversation.includes(prompts.recordsAmendedLine("Work review 1", 2, [collected(ID, 1)])), conversation.slice(-2000));
  assert.ok(conversation.includes(prompts.reportAmendmentMarkdown([{ id: ID, round: 1, text: AMENDED }])));
  assert.ok(!conversation.includes("returns to planning"));
  assert.deepEqual(probe.suite.runs.map((r) => r.command), [config.suiteCommand, config.endToEndCommand]);
  assert.ok(exists(probe.dir, "suite-1.log") && exists(probe.dir, "suite-2.log"));
  assert.equal((await Effect.runPromise(probe.tracker!.items)).find((i) => i.id === scriptedItem.id)?.state, "implemented");
});

const replans = (probe: ReturnType<typeof runProgram>["probe"]) => {
  assert.ok(exists(probe.dir, "planning-2"), "planning phase 2");
  assert.ok(!exists(probe.dir, "execution-1/report-amendment.json"), "no amendment");
  assert.ok(![...probe.planner.history.values()].flat().some((p) => p.includes("by an amendment of that report")), "no amendment call");
};

test("case 2, a mixed review: a second correction stated work re-plans with both, the leave line naming each with its cycle", async () => {
  const { probe, code } = runProgram({
    steps: [{ output: noQuestions, plan: "v1" }, response(disposition(ID, "records"), disposition("W1-R1-S1-2", "work")), { output: noQuestions }],
    reviews: [{ issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }],
    partReviews: { "step-S1": [{ issues: [scoped(ID, "records"), scoped("W1-R1-S1-2", "work")] }, { issues: [] }, { issues: [] }] },
  });
  assert.equal(await code, 0);
  replans(probe);
  assert.ok(read(probe.dir, "conversation.md").includes(prompts.collectedLeaveLine("Work review 1", 2, [collected(ID, 1), collected("W1-R1-S1-2", 1, "work")])));
});

test("case 3, a scope disagreement: Codex states records and Claude Code work, and the run re-plans", async () => {
  const { probe, code } = runProgram({
    steps: [{ output: noQuestions, plan: "v1" }, response(disposition(ID, "work")), { output: noQuestions }],
    reviews: [{ issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }],
    partReviews: { "step-S1": [{ issues: [scoped(ID, "records")] }, { issues: [] }, { issues: [] }] },
  });
  assert.equal(await code, 0);
  replans(probe);
});

test("case 4, a promoted id: accepted records in cycle 1 and work in cycle 2, then nothing in cycle 3, re-plans", async () => {
  const { probe, code } = runProgram({
    steps: [{ output: noQuestions, plan: "v1" }, response(disposition(ID, "records")), response(disposition(ID, "work", "accepted")), { output: noQuestions }],
    reviews: [{ issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }],
    partReviews: { "step-S1": [{ issues: [scoped(ID, "records")] }, { issues: [scoped(ID, "work")] }, { issues: [] }, { issues: [] }] },
  });
  assert.equal(await code, 0);
  replans(probe);
});

test("case 5, the amendment's validation: a reply missing the id is repaired; a second failure halts with RecordsAmendmentInvalid", async () => {
  const repaired = runProgram({
    steps: [{ output: noQuestions, plan: "v1" }, response(disposition(ID, "records")), { output: { amendments: [] } }, amendment(ID)],
    reviews: [{ issues: [] }, { issues: [] }, { issues: [] }],
    partReviews: { "step-S1": [{ issues: [scoped(ID, "records")] }, { issues: [] }] },
  });
  assert.equal(await repaired.code, 0);
  assert.ok(exists(repaired.probe.dir, "execution-1/report-amendment.json"));
  const halted = runProgram({
    steps: [{ output: noQuestions, plan: "v1" }, response(disposition(ID, "records")), { output: { amendments: [] } }, { output: { amendments: [] } }],
    reviews: [{ issues: [] }, { issues: [] }, { issues: [] }],
    partReviews: { "step-S1": [{ issues: [scoped(ID, "records")] }, { issues: [] }] },
  });
  assert.equal(await halted.code, 1);
  const conversation = read(halted.probe.dir, "conversation.md");
  assert.ok(conversation.includes(prompts.recordsAmendmentInvalidText([{ kind: "missing", id: ID }])), conversation.slice(-1500));
  assert.ok(!exists(halted.probe.dir, "planning-2"));
});
