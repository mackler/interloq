// Issue #271: in a project whose .gitignore lists plan-review/ and an ignorePaths entry, an implementation run halted
// when it built its baseline, since git refuses an add whose exclusion names a path it ignores. The run writes its
// baseline and goes on to planning.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect } from "effect";
import { program } from "../src/program.ts";
import { finished, scriptedStart, tempRepo, testWiring } from "./helpers.ts";

const git = (repo: string, ...args: string[]): void => void execFileSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", ...args]);
const noQuestions = { questions_for_user: [] };

test("#271: an implementation run in a project that ignores plan-review/ and scratch/ writes its baseline and ends 0", async () => {
  const repo = tempRepo();
  fs.writeFileSync(path.join(repo, ".gitignore"), "plan-review/\nscratch/\n");
  fs.mkdirSync(path.join(repo, "scratch"));
  fs.writeFileSync(path.join(repo, "scratch", "tracked.txt"), "t\n");
  git(repo, "add", "-f", ".gitignore", "scratch/tracked.txt");
  git(repo, "commit", "-qm", "ignored directories");
  fs.writeFileSync(path.join(repo, "scratch", "untracked.txt"), "u\n");
  const { wiring, probe } = testWiring(repo, {
    steps: [{ output: noQuestions, plan: "v1" }],
    reviews: [{ issues: [] }, { issues: [] }],
    execs: [finished],
    config: { ignorePaths: ["scratch/"] },
  });
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)));
  assert.equal(code, 0, probe.ui.said.join("\n"));
  assert.ok(fs.existsSync(path.join(probe.dir, "baseline.json")), "no baseline.json");
  assert.ok(probe.planner.prompts.length > 0, "the run never reached planning");
});

test("W1-R4-1: an implementation run whose ignorePaths entry lies beneath a symbolic link writes its baseline, reviews its work and ends 0", async () => {
  const repo = tempRepo();
  fs.mkdirSync(path.join(repo, "real"));
  fs.writeFileSync(path.join(repo, "real", "kept.txt"), "k\n");
  fs.symlinkSync("real", path.join(repo, "lnk"));
  git(repo, "add", "real/kept.txt", "lnk");
  git(repo, "commit", "-qm", "a directory and a link to it");
  const { wiring, probe } = testWiring(repo, {
    steps: [{ output: noQuestions, plan: "v1" }],
    reviews: [{ issues: [] }, { issues: [] }],
    execs: [finished],
    config: { ignorePaths: ["lnk/unused"] },
  });
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)));
  assert.equal(code, 0, probe.ui.said.join("\n"));
  assert.ok(fs.existsSync(path.join(probe.dir, "baseline.json")), "no baseline.json");
  assert.ok(fs.existsSync(path.join(probe.dir, "work-review-1", "changes.diff")), "the work was not reviewed");
});

// W2-R3-1 of work review 2 of the run of 2 Dec 2026 of issue #267: check-ignore refuses every pathspec magic, so a
// colon-prefixed ignorePaths entry halted the run at its baseline.
test("W2-R3-1: an implementation run whose ignorePaths name colon-prefixed entries writes its baseline, reviews its work and ends 0", async () => {
  const repo = tempRepo();
  const { wiring, probe } = testWiring(repo, {
    steps: [{ output: noQuestions, plan: "v1" }],
    reviews: [{ issues: [] }, { issues: [] }],
    execs: [finished],
    config: { ignorePaths: [":(glob)foo", ":plan-review"] },
  });
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)));
  assert.equal(code, 0, probe.ui.said.join("\n"));
  assert.ok(fs.existsSync(path.join(probe.dir, "baseline.json")), "no baseline.json");
  assert.ok(fs.existsSync(path.join(probe.dir, "work-review-1", "changes.diff")), "the work was not reviewed");
});

// W4-R1-1 (work review 4 of the run of 20 Dec 2026 of issue #267): git add refuses a pathspec inside a submodule, so an
// ignorePaths entry beneath a tracked gitlink halted the run at its baseline.
test("W4-R1-1: an implementation run whose ignorePaths entry lies beneath a tracked submodule writes its baseline, reviews its work and ends 0", async () => {
  const repo = tempRepo();
  const inner = path.join(repo, "vendor");
  fs.mkdirSync(path.join(inner, "generated"), { recursive: true });
  fs.writeFileSync(path.join(inner, "generated", "g.txt"), "g\n");
  git(inner, "init", "-q");
  git(inner, "add", ".");
  git(inner, "commit", "-qm", "inner");
  git(repo, "add", "vendor");
  git(repo, "commit", "-qm", "an embedded repository");
  const { wiring, probe } = testWiring(repo, {
    steps: [{ output: noQuestions, plan: "v1" }],
    reviews: [{ issues: [] }, { issues: [] }],
    execs: [finished],
    config: { ignorePaths: ["vendor/generated"] },
  });
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)));
  assert.equal(code, 0, probe.ui.said.join("\n"));
  assert.ok(fs.existsSync(path.join(probe.dir, "baseline.json")), "no baseline.json");
  assert.ok(fs.existsSync(path.join(probe.dir, "work-review-1", "changes.diff")), "the work was not reviewed");
});
