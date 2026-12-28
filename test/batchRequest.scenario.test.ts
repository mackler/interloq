// Issue #300: over the scripted wiring, the cycle after a batch made in place with a trivial edit sends one request, the
// batch request, and no whole-work or stage request; a batch of records corrections alone sends none, and the review
// ends converged. Each scenario runs through `program`.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect } from "effect";
import { program } from "../src/program.ts";
import * as prompts from "../src/prompts.ts";
import { subjectHeading } from "../src/render.ts";
import * as S from "../src/schema.ts";
import type { SuiteResult } from "../src/suite.ts";
import { fakeTrackerOf, finished, issue, respond, scriptedItem, scriptedStart, type PlanningStep, type TestOptions, tempRepo, testWiring } from "./helpers.ts";

const noQuestions = { questions_for_user: [] };
const passed: SuiteResult = { _tag: "Passed", output: "all passed\n", ms: 1 };
const config = { suiteCommand: "script/test --all", endToEndCommand: "script/e2e --all" };
const read = (dir: string, name: string): string => fs.readFileSync(path.join(dir, name), "utf8");
const scoped = (id: string, scope: S.CorrectionScope) => ({ ...issue(id), severity: "major" as const, location: "S1", [S.CORRECTION_SCOPE_FIELD]: scope });
const disposition = (id: string, scope: S.CorrectionScope) => ({ id, action: "accepted", rationale: `it is right (${id})`, duplicate_of: "", reverses: "", [S.CORRECTION_SCOPE_FIELD]: scope }) as never;
const response = (...dispositions: readonly never[]): PlanningStep => ({ output: respond([], { dispositions }) });
const empty = () => ({ issues: [] });
const runProgram = (options: TestOptions) => {
  const { wiring, probe } = testWiring(tempRepo(), { tracker: fakeTrackerOf([scriptedItem]), config, suite: [passed, passed], execs: [finished], execScripts: [{ reports: [["S1", "started"], ["S1", "done"]] }], ...options });
  return { probe, code: Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project, "implementation"), wiring))) };
};
const git = (dir: string, ...args: string[]): string => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" });

test("(1) a batch with one trivial edit: cycle 3 sends the batch request alone, converges, and the run ends 0", async () => {
  const ref = { project: "" };
  const A = "W1-R1-1-1";
  const { probe, code } = runProgram({
    steps: [
      { output: noQuestions, plan: "v1" },
      response(disposition(A, "trivial")),
      {
        output: { corrections: [{ id: A, outcome: { kind: "trivial", change: "a typo", commit: "abc1234" } }] },
        onCall: () => {
          fs.appendFileSync(path.join(ref.project, "a.txt"), "trivial edit\n");
          git(ref.project, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qam", "trivial edit");
        },
      },
    ],
    // The plan review, and the whole-work requests of cycles 1 and 2.
    reviews: [empty(), empty(), empty()],
    partReviews: { "stage-1": [{ issues: [scoped(A, "trivial")] }, empty()], batch: [empty()] },
  });
  ref.project = probe.project;
  assert.equal(await code, 0, read(probe.dir, "conversation.md").slice(-3000));
  assert.equal(probe.reviewer.prompts.length, 3, "no whole-work request in cycle 3");
  assert.equal(probe.reviewer.partPrompts.length, 3, "two stage requests and one batch request");
  const batchPrompt = probe.reviewer.partPrompts[2]!;
  assert.ok(batchPrompt.startsWith("Interloq review part: batch."), batchPrompt.slice(0, 200));
  assert.ok(!probe.reviewer.partPrompts.slice(2).some((p) => p.startsWith("Interloq review part: stage-")), "no stage request in cycle 3");
  const recorded = read(probe.dir, "work-review-1/in-place-2.diff");
  assert.match(recorded, /\+trivial edit/);
  assert.equal(recorded, git(probe.project, "diff", "--no-color", "--no-ext-diff", "HEAD~1", "HEAD"));
  assert.ok(batchPrompt.includes(recorded), "the batch request embeds the batch's change");
  assert.ok(batchPrompt.includes("work-review-1/in-place-2.diff"));
  const conversation = read(probe.dir, "conversation.md");
  assert.ok(conversation.includes("cycle 3 is to review them alone, in one request."), conversation.slice(-3000));
  assert.ok(conversation.includes(prompts.batchNextLine(subjectHeading({ work: 1 }), { round: 2, made: [A], notMade: [] }, [A])), conversation.slice(-3000));
  assert.ok(!fs.existsSync(path.join(probe.dir, "planning-2")));
});

test("(2) a batch of records corrections alone: no Codex request after the amendment, and the run ends 0", async () => {
  const A = "W1-R1-1-1";
  const { probe, code } = runProgram({
    steps: [{ output: noQuestions, plan: "v1" }, response(disposition(A, "records")), { output: { amendments: [{ id: A, text: "the report omitted it" }] } }],
    reviews: [empty(), empty(), empty()],
    partReviews: { "stage-1": [{ issues: [scoped(A, "records")] }, empty()] },
  });
  assert.equal(await code, 0, read(probe.dir, "conversation.md").slice(-3000));
  assert.equal(probe.reviewer.prompts.length, 3);
  assert.equal(probe.reviewer.partPrompts.length, 2, "no request after the amendment");
  const conversation = read(probe.dir, "conversation.md");
  assert.ok(conversation.includes("no correction needs review, so no further cycle is to follow."), conversation.slice(-3000));
  assert.ok(conversation.includes(prompts.batchNextLine(subjectHeading({ work: 1 }), { round: 2, made: [A], notMade: [] }, [])), conversation.slice(-3000));
  assert.ok(!fs.existsSync(path.join(probe.dir, "planning-2")));
});
