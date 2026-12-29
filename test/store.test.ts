import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { test, type TestContext } from "node:test";
import { Cause, Clock, Deferred, Effect, Exit, FileSystem, Fiber, Layer, Option, PlatformError, Result, Schema } from "effect";
import * as NodeChildProcessSpawner from "@effect/platform-node/NodeChildProcessSpawner";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import type { Platform } from "../src/platform.ts";
import * as S from "../src/schema.ts";
import { branchNameOf, type ParkRecord } from "../src/park.ts";
import { GitError } from "../src/errors.ts";
import * as prompts from "../src/prompts.ts";
import { platformLayer } from "../src/platform.ts";
import type { StoreShape } from "../src/services.ts";
import { allocateRunRoot, makeStore } from "../src/store.ts";
import { compareRecords, isOwnTemporary } from "../src/snapshot.ts";
import { pathOf, type RunRoot, runRootOf } from "../src/artifacts.ts";
import { steppingClock, tempRepo, TEST_ROOT } from "./helpers.ts";
import { within } from "./suitePartsHarness.ts";
import { heldProcesses } from "./heldProcesses.ts";

// Plan step 2.3 (decision Q7; P1-R1-5, P1-R2-1, P1-R2-2, P4-R1-1): the baseline tree at init, the change
// record before each work-review turn, and the two hashes of the work subject.
const run = Effect.runPromise;
const git = (dir: string, ...args: string[]): string => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" });
const commit = (dir: string, message: string) => git(dir, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qam", message);
const write = (dir: string, name: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
  fs.writeFileSync(path.join(dir, name), text);
};
const storeOf = (repo: string, ignorePaths: readonly string[] = []): Promise<StoreShape> => run(makeStore(repo, TEST_ROOT, ignorePaths).pipe(Effect.provide(platformLayer)));
const changes = (repo: string, phase = 1): string => fs.readFileSync(path.join(repo, "plan-review", TEST_ROOT, `work-review-${phase}`, "changes.diff"), "utf8");

test("init records the baseline tree, and the change record holds new, modified and committed changes", async () => {
  const repo = tempRepo();
  // tempRepo does not ignore plan-review/, so a temporary index under it could be staged (P1-R2-1).
  write(repo, "b.txt", "b\n");
  git(repo, "add", "b.txt");
  commit(repo, "b");
  const indexBefore = fs.readFileSync(path.join(repo, ".git", "index"));
  const store = await storeOf(repo);
  await run(store.init("task"));
  await run(store.writeBaseline());
  const baseline = JSON.parse(fs.readFileSync(path.join(repo, "plan-review", TEST_ROOT, "baseline.json"), "utf8"));
  assert.equal(baseline.version, 2);
  assert.equal(git(repo, "cat-file", "-t", baseline.tree).trim(), "tree");
  assert.ok(!git(repo, "ls-tree", "-r", "--name-only", baseline.tree).includes("plan-review/"), "the baseline tree contains plan-review/");

  write(repo, "new.txt", "brand new\n");
  write(repo, "a.txt", "x\nmodified\n");
  write(repo, "b.txt", "b\ncommitted later\n");
  commit(repo, "after init");
  await run(store.changeRecord(1, null));
  const diff = changes(repo);
  assert.match(diff, /\+brand new/, "the new file is not in the diff");
  assert.match(diff, /\+modified/);
  assert.match(diff, /\+committed later/);
  assert.doesNotMatch(diff, /plan-review\//);
  assert.deepEqual(fs.readFileSync(path.join(repo, ".git", "index")).equals(indexBefore) || git(repo, "diff", "--cached", "--name-only").trim() === "", true, "the repository's own index changed");
  assert.deepEqual(fs.readdirSync(path.join(repo, ".git")).filter((n) => n.startsWith("plan-review-index")), [], "a temporary index is left");
});

test("the change record leaves out ignorePaths literally and keeps tracked files that match .gitignore", async () => {
  const repo = tempRepo();
  write(repo, "src/run.ts", "run\n");
  write(repo, "src/[rs]*.ts", "literal\n");
  write(repo, "tracked.log", "log\n");
  git(repo, "add", "-f", "src/run.ts", "src/[rs]*.ts", "tracked.log");
  commit(repo, "files");
  write(repo, ".gitignore", "*.log\n");
  const store = await storeOf(repo, ["src/[rs]*.ts", ".devcontainer/claude.json"]);
  await run(store.init("task"));
  await run(store.writeBaseline());
  write(repo, "src/run.ts", "run\nchanged\n");
  write(repo, "src/[rs]*.ts", "literal\nchanged\n");
  write(repo, "tracked.log", "log\nchanged\n");
  write(repo, ".devcontainer/claude.json", "{}\n");
  await run(store.changeRecord(1, null));
  const diff = changes(repo);
  assert.match(diff, /src\/run\.ts/, "a file matching the ignorePaths entry as a pattern was left out");
  assert.doesNotMatch(diff, /\[rs\]\*/, "the literal ignorePaths entry is in the diff");
  assert.doesNotMatch(diff, /claude\.json/);
  assert.match(diff, /tracked\.log/, "a tracked file matching .gitignore is not observed");
});

test("changeRecord rewrites the file; fileHash of the work subject follows the project, recordHash the file on disk", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  assert.equal(await run(store.fileHash({ work: 1 })), "", "fileHash before the baseline");
  await run(store.init("task"));
  await run(store.writeBaseline());
  const before = await run(store.fileHash({ work: 1 }));
  write(repo, "a.txt", "x\nfirst\n");
  await run(store.changeRecord(1, null));
  const first = await run(store.fileHash({ work: 1 }));
  assert.notEqual(first, before);
  assert.equal(await run(store.recordHash({ work: 1 })), await run(store.recordHash({ work: 1 })));
  write(repo, "a.txt", "x\nsecond\n");
  await run(store.changeRecord(1, null));
  assert.match(changes(repo), /\+second/);
  // An edit of changes.diff itself changes recordHash but not fileHash (P1-R2-2).
  const hashes = { file: await run(store.fileHash({ work: 1 })), record: await run(store.recordHash({ work: 1 })) };
  fs.appendFileSync(path.join(repo, "plan-review", TEST_ROOT, "work-review-1", "changes.diff"), "edited\n");
  assert.equal(await run(store.fileHash({ work: 1 })), hashes.file);
  assert.notEqual(await run(store.recordHash({ work: 1 })), hashes.record);
  // For the other subjects the two hashes are the same.
  fs.writeFileSync(store.plan, "plan\n");
  assert.equal(await run(store.recordHash({ plan: 1 })), await run(store.fileHash({ plan: 1 })));
});

// Issue #120: two runs may be in progress at once in one project, each with its own records directory.
const rootB = runRootOf("refinement", "2", "2026-01-01T00:00:00.000Z");
const storeAt = (repo: string, root: RunRoot): Promise<StoreShape> => run(makeStore(repo, root, []).pipe(Effect.provide(platformLayer)));
const filesUnder = (dir: string): readonly string[] => (fs.existsSync(dir) ? (fs.readdirSync(dir, { recursive: true }) as string[]).sort() : []);

test("two stores with distinct roots write their records to disjoint directories, and neither's init moves the other's files", async () => {
  const repo = tempRepo();
  const a = await storeAt(repo, TEST_ROOT);
  await run(a.init("task a"));
  await run(a.converse("from a\n"));
  const before = filesUnder(a.dir);
  const b = await storeAt(repo, rootB);
  await run(b.init("task b"));
  await run(b.converse("from b\n"));
  assert.equal(a.dir, path.join(repo, "plan-review", TEST_ROOT));
  assert.equal(b.dir, path.join(repo, "plan-review", rootB));
  assert.deepEqual(filesUnder(a.dir), before);
  assert.match(fs.readFileSync(path.join(a.dir, "conversation.md"), "utf8"), /task a[\s\S]*from a/);
  assert.doesNotMatch(fs.readFileSync(path.join(a.dir, "conversation.md"), "utf8"), /from b/);
  assert.match(fs.readFileSync(path.join(b.dir, "conversation.md"), "utf8"), /task b[\s\S]*from b/);
  assert.deepEqual(fs.readdirSync(path.join(repo, "plan-review")).filter((n) => n.startsWith("archive-")), []);
});

test("allocateRunRoot creates the run's directory, and a clashing root gets -2, then -3", async () => {
  const repo = tempRepo();
  const first = await run(allocateRunRoot(repo, TEST_ROOT).pipe(Effect.provide(platformLayer)));
  const second = await run(allocateRunRoot(repo, TEST_ROOT).pipe(Effect.provide(platformLayer)));
  const third = await run(allocateRunRoot(repo, TEST_ROOT).pipe(Effect.provide(platformLayer)));
  assert.deepEqual([first, second, third], [TEST_ROOT, `${TEST_ROOT}-2`, `${TEST_ROOT}-3`]);
  for (const root of [first, second, third]) assert.ok(fs.statSync(path.join(repo, "plan-review", root)).isDirectory());
});

test("a read-only call's records guard ignores a file written under another run's root and sees a change under its own", async () => {
  const repo = tempRepo();
  const a = await storeAt(repo, TEST_ROOT);
  await run(a.init("task"));
  const before = await run(a.recordsSnapshot());
  write(path.join(repo, "plan-review", rootB), "conversation.md", "the other run\n");
  write(path.join(repo, "plan-review"), "loose.md", "an earlier run's loose file\n");
  assert.deepEqual(compareRecords(before, await run(a.recordsSnapshot())), []);
  fs.appendFileSync(path.join(a.dir, "conversation.md"), "x");
  assert.equal(compareRecords(before, await run(a.recordsSnapshot())).length, 1);
});

test("init writes no baseline.json, and writeBaseline does", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  assert.ok(!fs.existsSync(path.join(store.dir, "baseline.json")));
  await run(store.writeBaseline());
  assert.equal(JSON.parse(fs.readFileSync(path.join(store.dir, "baseline.json"), "utf8")).version, 2);
});

test("the project snapshot leaves the repository's index unchanged, even when the index is stale", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  // A tracked file touched without a change of content makes the index's stat data stale; a plain git status refreshes it.
  const later = new Date(Date.UTC(2100, 0, 1));
  fs.utimesSync(path.join(repo, "a.txt"), later, later);
  const index = path.join(repo, ".git", "index");
  const [bytes, mtime] = [fs.readFileSync(index), fs.statSync(index).mtimeMs];
  await run(store.projectSnapshot());
  assert.ok(fs.readFileSync(index).equals(bytes), "the index's bytes changed");
  assert.equal(fs.statSync(index).mtimeMs, mtime, "the index was rewritten");
});

// Stage A (finding 1 of docs/gui-review.md): the records snapshot that a read-only call is checked with.
test("recordsSnapshot changes with every guarded record and not with usage.jsonl or invalid-replies/", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  const dir = path.join(repo, "plan-review", TEST_ROOT);
  for (const [name, text] of [["plan.md", "p"], ["requirements.md", "r"], ["work-review-1/changes.diff", "d"], ["work-review-1/round-1.json", "{}"], ["checkpoint.json", "{}"]] as const) write(dir, name, text);
  const moved = async (change: () => void): Promise<number> => {
    const before = await run(store.recordsSnapshot());
    change();
    return compareRecords(before, await run(store.recordsSnapshot())).length;
  };
  for (const name of ["plan.md", "requirements.md", "work-review-1/changes.diff", "work-review-1/round-1.json", "checkpoint.json", "baseline.json"]) {
    assert.equal(await moved(() => fs.appendFileSync(path.join(dir, name), "x")), 1, `rewritten: ${name}`);
  }
  assert.equal(await moved(() => fs.rmSync(path.join(dir, "requirements.md"))), 1, "deleted");
  assert.equal(await moved(() => write(dir, "notes/new.md", "n")), 2, "a new file and its new directory");
  assert.equal(await moved(() => fs.appendFileSync(path.join(dir, "usage.jsonl"), "{}\n")), 0, "usage.jsonl");
  assert.equal(await moved(() => write(dir, "invalid-replies/claude-1.json", "{}")), 0, "invalid-replies/");
});

// Decision support, plan step 1.5: the records of decision k.
const logEntry = (id: string, phase = 1) => ({ id, phase, round: 1, source: "self_correction" as const, problem: "p", action: "plan_error" as const, rationale: "r", superseded: false, file_change: null }) as never;
const analysis = { decision: "d", columns: [{ kind: "argued" as const, option: "A", advantages: [], disadvantages: [] }, { kind: "argued" as const, option: "B", advantages: [], disadvantages: [] }], recommendation: { option: "", reason: "" } };
const question = { phase: { kind: "planning" as const, n: 1 }, label: "Planning", question: "Which?", options: [{ label: "A", description: "a" }, { label: "B", description: "b" }] };
const json = (repo: string, name: string) => JSON.parse(fs.readFileSync(path.join(repo, "plan-review", TEST_ROOT, name), "utf8"));

test("issue #186: a verdict is saved to verdict-<n>/verdict.json and loaded back, its hash the reviewed file's", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  const verdict = { missing: "The retention period.", phase: { kind: "planning" as const, n: 1 }, origin: "firstPlan" as const };
  await run(store.saveVerdict(1, verdict));
  assert.deepEqual(json(repo, "verdict-1/verdict.json"), { version: 2, verdict });
  assert.deepEqual(await run(store.loadVerdict(1)), verdict);
  assert.notEqual(await run(store.recordHash({ verdict: 1 })), "");
});

test("decisions are numbered across the run, each with its question, analysis, raw output and choice", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  assert.deepEqual(json(repo, "decision-log.json"), { version: 2, entries: [] });
  assert.equal(await run(store.openDecision(question)), 1);
  // A nested decision, opened while decision 1 runs, is decision 2.
  assert.equal(await run(store.openDecision({ ...question, question: "Inner?" })), 2);
  assert.deepEqual(json(repo, "decision-1/question.json"), { version: 2, decision: 1, ...question });
  assert.equal(json(repo, "decision-2/question.json").question, "Inner?");
  await run(store.saveAnalysisWrite(1, { raw: true }));
  assert.deepEqual(json(repo, "decision-1/cc-0.json"), { raw: true });
  await run(store.saveAnalysis(1, analysis));
  assert.deepEqual(json(repo, "decision-1/analysis.json"), { version: 2, analysis });
  assert.deepEqual(await run(store.loadAnalysis(1)), analysis);
  await run(store.saveChoice(1, { answer: "2", option: "B" }));
  assert.deepEqual(json(repo, "decision-1/chosen.json"), { version: 2, decision: 1, answer: "2", option: "B" });
  // The reviewed file's hash is the analysis's.
  assert.notEqual(await run(store.recordHash({ decision: 1 })), "");
  assert.equal(await run(store.fileHash({ decision: 1 })), await run(store.recordHash({ decision: 1 })));
  assert.equal(await run(store.fileHash({ decision: 2 })), "");
});

test("decision-log.json holds every decision; each decision reads and replaces only its own entries (D6, P1-R1-1)", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  // Decisions 1 and 2, both in phase 1, each with a generated self-correction id.
  await run(store.saveLog({ decision: 1 }, [logEntry("D1-S1-1")]));
  await run(store.saveLog({ decision: 2 }, [logEntry("D2-S1-1")]));
  await run(store.saveLog({ decision: 1 }, [logEntry("D1-S1-1"), logEntry("D1-R2-1")]));
  assert.deepEqual((await run(store.loadLog({ decision: 1 }))).map((e) => e.id), ["D1-S1-1", "D1-R2-1"]);
  assert.deepEqual((await run(store.loadLog({ decision: 2 }))).map((e) => e.id), ["D2-S1-1"]);
  assert.deepEqual((await run(store.loadLog({ decision: 3 }))).map((e) => e.id), []);
  assert.deepEqual(json(repo, "decision-log.json").entries.map((e: { id: string; phase: number }) => [e.id, e.phase]), [["D2-S1-1", 1], ["D1-S1-1", 1], ["D1-R2-1", 1]]);
  // Decision 1 is not decision 10.
  await run(store.saveLog({ decision: 10 }, [logEntry("D10-S1-1")]));
  assert.deepEqual((await run(store.loadLog({ decision: 1 }))).map((e) => e.id), ["D1-S1-1", "D1-R2-1"]);
});

test("readContext gives requirements.md and plan.md where they exist", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  assert.deepEqual(await run(store.readContext()), { requirements: null, plan: null });
  write(repo, `plan-review/${TEST_ROOT}/plan.md`, "1. [ ] step\n");
  assert.deepEqual(await run(store.readContext()), { requirements: null, plan: "1. [ ] step\n" });
});

// Issue #6 (F1, F2): the program writes plan.json, the reviewed file, and plan.md rendered from it.
test("savePlan writes plan.json and plan.md rendered from it, and replaces both; loadPlan reads plan.json back", async () => {
  const { renderPlanMarkdown } = await import("../src/plan.ts");
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  assert.ok(Option.isNone(await run(store.loadPlan())));
  const plan = (text: string, status: "pending" | "done") => ({ stages: [{ number: 1, title: "t", steps: [{ id: "S1", number: 1, label: "l", text, status }] }] });
  await run(store.savePlan(plan("first", "pending")));
  await run(store.savePlan(plan("second", "done")));
  const loaded = await run(store.loadPlan());
  assert.ok(Option.isSome(loaded));
  assert.deepEqual(loaded.value, plan("second", "done"));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(repo, "plan-review", TEST_ROOT, "plan.json"), "utf8")), { version: 2, plan: plan("second", "done") });
  // The seam of F2: plan.md is what renderPlanMarkdown makes of what loadPlan returns.
  assert.equal(fs.readFileSync(path.join(repo, "plan-review", TEST_ROOT, "plan.md"), "utf8"), renderPlanMarkdown(loaded.value));
  assert.doesNotMatch(fs.readFileSync(path.join(repo, "plan-review", TEST_ROOT, "plan.md"), "utf8"), /first/);
});

test("a plan.json that does not decode is a typed error", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  fs.writeFileSync(path.join(repo, "plan-review", TEST_ROOT, "plan.json"), JSON.stringify({ version: 2, plan: { stages: [{ number: 1 }] } }));
  const failure = await run(Effect.flip(store.loadPlan()));
  assert.equal(failure._tag, "StateFileInvalid");
});

// Issue #31 (plan step S4): the reviewed file is observed once, its hash and its text from the one read; the hash is
// the one fileHash gives, so the change record and the guard of behaviour 7 cannot disagree.
test("observeFile gives the hash fileHash gives and the text of the same read", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  assert.deepEqual(await run(store.observeFile("requirements")), { hash: "", text: "" }, "an absent file");
  await run(store.writeRequirements("# R\n\nline\n"));
  const observed = await run(store.observeFile("requirements"));
  assert.equal(observed.hash, await run(store.fileHash("requirements")));
  assert.equal(observed.text, fs.readFileSync(path.join(repo, "plan-review", TEST_ROOT, "requirements.md"), "utf8"));
  // The work review is not measured (Q7): its hash is fileHash's, and it has no text.
  const work = await run(store.observeFile({ work: 1 }));
  assert.equal(work.hash, await run(store.fileHash({ work: 1 })));
  assert.equal(work.text, "");
});

// Issue #30 (plan step S10): a corrective turn's raw reply is its own record beside the response of its round; the
// store writes it where the catalog names it.
test("saveCorrection writes the corrective reply at the catalog's path", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  const subject = { plan: 2 } as const;
  await run(store.saveCorrection(subject, 3, 1, { dispositions: [] }));
  const file = pathOf({ kind: "correction", subject, round: 3, attempt: 1 });
  assert.equal(file, "planning-2/cc-3-corrective-1.json");
  assert.deepEqual(json(repo, file), { dispositions: [] });
});

// Issue #26 (S19): the journal of the program's own writes to guarded records, with their preimages. Every write
// operation of the Store is enumerated: each change it makes under plan-review/ is in the journal, and replaying the
// journal from the snapshot before it gives the snapshot after it (the seam between the journal and recordsSnapshot).
import { compareJournaled } from "../src/snapshot.ts";

test("every write of the Store to a guarded record is in its journal, with the entry recordsSnapshot gives", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  const plan = { stages: [{ number: 1, title: "t", steps: [{ id: "S1", number: 1, label: "l", text: "x", status: "pending" as const }] }] };
  const response = { dispositions: [], self_corrections: [], reviewer_feedback: "", questions_for_user: [] };
  const writes: [string, Effect.Effect<unknown, unknown>][] = [
    ["init", store.init("task")],
    ["saveReview", store.saveReview({ plan: 1 }, 1, { issues: [] })],
    ["saveResponse", store.saveResponse({ plan: 1 }, 1, response)],
    ["saveCorrection", store.saveCorrection({ plan: 1 }, 1, 1, response)],
    ["saveRound", store.saveRound({ plan: 1 }, { round: 1, kind: "no_response", review: { issues: [] } } as never)],
    ["savePlanWrite", store.savePlanWrite(1, { questions_for_user: [] } as never)],
    ["saveExecution", store.saveExecution(1, { status: "finished", summary: "", question: "", remainingWork: "", userInput: null, checks: [], testFirst: [] })],
    ["saveQuestions", store.saveQuestions("task", [])],
    ["writeRequirements", store.writeRequirements("# R\n")],
    ["saveSuiteLog", store.saveSuiteLog(1, "all passed\n")],
    ["saveSuiteRecord", store.saveSuiteRecord(1, { version: 2, suite: 1, command: "npm test", result: "passed", reported: { _tag: "NotReported" }, parts: [] })],
    ["savePlan", store.savePlan(plan)],
    ["saveLog", store.saveLog({ plan: 1 }, [])],
    ["appendDecision", store.appendDecision({ subject: "issue A", id: null, decision: "keep it", phase: 1, round: 1 })],
    ["recordFeedback", store.recordFeedback({ plan: 1 }, 1, "thanks")],
    ["converse", store.converse("a line\n")],
    ["recordUsage", store.recordUsage({ agent: "codex", thread: "t", inputTokens: 1, outputTokens: 1 })],
    ["checkpoint", store.checkpoint({ subject: "run", phase: 0, round: 0, stage: "started" })],
    ["changeRecord", store.changeRecord(1, null)],
    ["saveInvalidReply", store.saveInvalidReply("claude", "x")],
    ["openDecision", store.openDecision({ phase: { kind: "planning", n: 1 }, label: "Planning", question: "q?", options: [] } as never)],
    ["saveAnalysisWrite", store.saveAnalysisWrite(1, {} as never)],
    ["saveAnalysis", store.saveAnalysis(1, { decision: "d", columns: [], recommendation: { option: "", reason: "" } })],
    ["saveChoice", store.saveChoice(1, { answer: "a", option: null })],
    ["init again", store.init("task")],
  ];
  for (const [name, write] of writes) {
    const before = await run(store.recordsSnapshot());
    const mark = await run(store.journalMark);
    await run(write as Effect.Effect<unknown>);
    const after = await run(store.recordsSnapshot());
    const own = await run(store.ownWritesSince(mark));
    assert.deepEqual(compareJournaled(before, own, after), [], `${name}: a change the journal does not account for`);
    for (const change of compareRecords(before, after)) assert.ok(own.some((w) => w.path === change.path), `${name}: ${change.path} is not in the journal`);
    const last = new Map(own.map((w) => [w.path, w.after]));
    for (const [p, entry] of last) assert.equal(entry, after.get(p) ?? null, `${name}: the journal's last entry of ${p} is not recordsSnapshot's`);
  }
});

// Issue #176: the commit check. baseline.json records the paths uncommitted at the start, and uncommittedSinceStart
// names the paths uncommitted since, less plan-review/, ignorePaths and files git ignores and does not track.
const gitAs = (dir: string, ...args: string[]): string => git(dir, "-c", "user.email=t@t", "-c", "user.name=t", ...args);
const startedStore = async (repo: string, ignorePaths: readonly string[] = []): Promise<StoreShape> => {
  const store = await storeOf(repo, ignorePaths);
  await run(store.init("task"));
  await run(store.writeBaseline());
  return store;
};

test("writeBaseline records the paths uncommitted at the start, none of plan-review/ or of ignorePaths", async () => {
  const repo = tempRepo();
  write(repo, "a.txt", "dirty\n");
  write(repo, "loose.txt", "untracked\n");
  write(repo, "ign/x.txt", "ignored by config\n");
  const store = await startedStore(repo, ["ign"]);
  const baseline = JSON.parse(fs.readFileSync(path.join(store.dir, "baseline.json"), "utf8"));
  assert.deepEqual(baseline.uncommitted, ["a.txt", "loose.txt"]);
});

test("uncommittedSinceStart names new, modified and deleted files, and nothing once they are committed", async () => {
  const repo = tempRepo();
  write(repo, "keep.txt", "k\n");
  gitAs(repo, "add", "keep.txt");
  gitAs(repo, "commit", "-qm", "keep");
  const store = await startedStore(repo);
  assert.deepEqual(await run(store.uncommittedSinceStart()), { _tag: "Committed" });
  write(repo, "new.txt", "n\n");
  write(repo, "a.txt", "modified\n");
  fs.rmSync(path.join(repo, "keep.txt"));
  assert.deepEqual(await run(store.uncommittedSinceStart()), { _tag: "Uncommitted", paths: ["a.txt", "keep.txt", "new.txt"] });
  gitAs(repo, "add", "-A", "--", "a.txt", "keep.txt", "new.txt");
  gitAs(repo, "commit", "-qm", "all");
  assert.deepEqual(await run(store.uncommittedSinceStart()), { _tag: "Committed" });
});

test("uncommittedSinceStart leaves out a file dirty at the start, ignored untracked files, ignorePaths and plan-review/", async () => {
  const repo = tempRepo();
  write(repo, ".gitignore", "*.log\n");
  write(repo, "tracked.log", "t\n");
  gitAs(repo, "add", ".gitignore");
  gitAs(repo, "add", "-f", "tracked.log");
  write(repo, "ign/tracked.txt", "t\n");
  gitAs(repo, "add", "ign/tracked.txt");
  gitAs(repo, "commit", "-qm", "setup");
  write(repo, "a.txt", "dirty at the start\n");
  const store = await startedStore(repo, ["ign"]);
  write(repo, "a.txt", "changed again\n");
  write(repo, "untracked.log", "ignored\n");
  write(repo, "ign/new.txt", "n\n");
  write(repo, "ign/tracked.txt", "changed\n");
  write(repo, "plan-review/other.md", "records\n");
  assert.deepEqual(await run(store.uncommittedSinceStart()), { _tag: "Committed" });
  write(repo, "tracked.log", "a tracked file matching .gitignore, modified\n");
  assert.deepEqual(await run(store.uncommittedSinceStart()), { _tag: "Uncommitted", paths: ["tracked.log"] });
});

test("a rename across the ignorePaths boundary is judged by each of its paths on its own", async () => {
  const into = tempRepo();
  fs.mkdirSync(path.join(into, "ign"));
  const intoStore = await startedStore(into, ["ign"]);
  gitAs(into, "mv", "a.txt", "ign/a.txt");
  assert.deepEqual(await run(intoStore.uncommittedSinceStart()), { _tag: "Uncommitted", paths: ["a.txt"] });

  const out = tempRepo();
  write(out, "ign/b.txt", "b\n");
  gitAs(out, "add", "ign/b.txt");
  gitAs(out, "commit", "-qm", "b");
  const outStore = await startedStore(out, ["ign"]);
  gitAs(out, "mv", "ign/b.txt", "b.txt");
  assert.deepEqual(await run(outStore.uncommittedSinceStart()), { _tag: "Uncommitted", paths: ["b.txt"] });
});

// Issue #147 (S5): baseline.json records the commit the run began at, to which a halted run's working branch returns.
const headOf = (repo: string): string => git(repo, "rev-parse", "HEAD").trim();
const baselineOf = (repo: string) => JSON.parse(fs.readFileSync(path.join(repo, "plan-review", TEST_ROOT, "baseline.json"), "utf8"));

test("writeBaseline records HEAD as the start commit, and baseline() reads it back", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  assert.equal(await run(store.baseline()), null);
  await run(store.writeBaseline());
  assert.equal(baselineOf(repo).start_commit, headOf(repo));
  assert.equal((await run(store.baseline()))?.start_commit, headOf(repo));
});

test("an unborn repository gives a null start commit and the baseline is still written", async () => {
  const repo = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "pr-unborn-"));
  git(repo, "init", "-q");
  write(repo, "a.txt", "x\n");
  const store = await storeOf(repo);
  await run(store.init("task"));
  await run(store.writeBaseline());
  assert.equal(baselineOf(repo).start_commit, null);
});

test("an adopted baseline keeps the earlier tree and uncommitted paths, with this run's HEAD as its start commit", async () => {
  const repo = tempRepo();
  const tree = git(repo, "write-tree").trim();
  write(repo, "a.txt", "later\n");
  commit(repo, "later");
  const store = await storeOf(repo);
  await run(store.init("task"));
  await run(store.adoptBaseline({ version: 2, tree, uncommitted: ["x.txt"], start_commit: "0123456789abcdef0123456789abcdef01234567", time: "t" }));
  assert.deepEqual(baselineOf(repo), { version: 2, tree, uncommitted: ["x.txt"], start_commit: headOf(repo), time: "t" });
});

test("a baseline.json written without the start commit decodes with null", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  fs.writeFileSync(path.join(store.dir, "baseline.json"), JSON.stringify({ version: 2, tree: git(repo, "write-tree").trim(), uncommitted: [], time: "t" }));
  assert.equal((await run(store.baseline()))?.start_commit, null);
});

// Issue #147 (S6): the store's git writes for a halted run's work. Each repository carries an identity in its own config,
// since the store passes none.
const identified = (): string => {
  const repo = tempRepo();
  git(repo, "config", "user.email", "t@t");
  git(repo, "config", "user.name", "t");
  return repo;
};
const branch = (name: string) => Result.getOrThrow(branchNameOf(name));
const begun = async (repo: string): Promise<StoreShape> => {
  const store = await storeOf(repo);
  await run(store.init("task"));
  await run(store.writeBaseline());
  return store;
};
const committedFiles = (repo: string, rev: string): string[] => git(repo, "diff-tree", "--no-commit-id", "--name-only", "-r", rev).split("\n").filter((l) => l !== "").sort();

test("commitLeftovers commits only the run's paths, a deletion and a rename included; a second call commits nothing", async () => {
  const repo = identified();
  write(repo, "gone.txt", "g\n");
  write(repo, "old.txt", "o\n");
  git(repo, "add", ".");
  commit(repo, "files");
  write(repo, "dirty.txt", "dirty at the start\n");
  const store = await begun(repo);
  write(repo, "new.txt", "n\n");
  write(repo, "a.txt", "changed\n");
  fs.rmSync(path.join(repo, "gone.txt"));
  git(repo, "mv", "old.txt", "renamed.txt");
  const made = await run(store.commitLeftovers("leftovers"));
  assert.equal(made._tag, "Committed");
  assert.deepEqual(committedFiles(repo, "HEAD"), ["a.txt", "gone.txt", "new.txt", "old.txt", "renamed.txt"]);
  assert.match(git(repo, "status", "--porcelain"), /\?\? dirty\.txt/);
  assert.deepEqual(await run(store.commitLeftovers("again")), { _tag: "NothingLeft" });
});

test("commitLeftovers commits past a pre-commit hook that refuses", async () => {
  const repo = identified();
  const store = await begun(repo);
  write(repo, ".git/hooks/pre-commit", "#!/bin/sh\nexit 1\n");
  fs.chmodSync(path.join(repo, ".git/hooks/pre-commit"), 0o755);
  write(repo, "a.txt", "changed\n");
  const made = await run(store.commitLeftovers("leftovers"));
  assert.equal(made._tag === "Committed" && made.commit, git(repo, "rev-parse", "HEAD").trim());
});

test("parkedPaths lists the files of the trailer's commit and none of the run's earlier commit without it", async () => {
  const repo = identified();
  const store = await begun(repo);
  const start = git(repo, "rev-parse", "HEAD").trim();
  write(repo, "earlier.txt", "e\n");
  git(repo, "add", "earlier.txt");
  commit(repo, "the run's own commit");
  write(repo, "left.txt", "l\n");
  await run(store.commitLeftovers("leftovers\n\nInterloq-Parked: r"));
  const b = branch("interloq/halted/1/r");
  await run(store.createBranch(b));
  assert.deepEqual(await run(store.parkedPaths(start, b, "Interloq-Parked: r")), ["left.txt"]);
});

test("branchTip, createBranch, head and resetTo", async () => {
  const repo = identified();
  const store = await begun(repo);
  const start = git(repo, "rev-parse", "HEAD").trim();
  const b = branch("interloq/halted/1/r");
  assert.equal(await run(store.branchTip(b)), null);
  write(repo, "a.txt", "work\n");
  commit(repo, "work");
  const tip = git(repo, "rev-parse", "HEAD").trim();
  assert.equal(await run(store.head()), tip);
  await run(store.createBranch(b));
  assert.equal(await run(store.branchTip(b)), tip);
  write(repo, "mine.txt", "the developer's own\n");
  await run(store.resetTo(start));
  assert.equal(git(repo, "rev-parse", "HEAD").trim(), start);
  assert.equal(fs.readFileSync(path.join(repo, "mine.txt"), "utf8"), "the developer's own\n");
  assert.equal(git(repo, "rev-parse", b).trim(), tip);
});

test("a reset that would overwrite an uncommitted change fails with GitError and leaves the branch in place", async () => {
  const repo = identified();
  const store = await begun(repo);
  const start = git(repo, "rev-parse", "HEAD").trim();
  write(repo, "a.txt", "work\n");
  commit(repo, "work");
  const tip = git(repo, "rev-parse", "HEAD").trim();
  write(repo, "a.txt", "uncommitted on top\n");
  const exit = await Effect.runPromiseExit(store.resetTo(start));
  assert.ok(Exit.isFailure(exit));
  assert.equal(Exit.isFailure(exit) && Cause.squash(exit.cause) instanceof GitError, true);
  assert.equal(git(repo, "rev-parse", "HEAD").trim(), tip);
  assert.equal(fs.readFileSync(path.join(repo, "a.txt"), "utf8"), "uncommitted on top\n");
});

test("parked.json round-trips", async () => {
  const store = await begun(identified());
  assert.equal(await run(store.loadParked()), null);
  const record: ParkRecord = { _tag: "Parked", version: 2, branch: "b", commit: "c", start_commit: "s", committed: ["a.txt"], recorded: true, time: "t", ending: "abandoned" };
  await run(store.saveParked(record));
  assert.deepEqual(await run(store.loadParked()), record);
  assert.ok(fs.existsSync(path.join(store.dir, "parked.json")));
});

test("commitLeftovers leaves a change staged before the run began staged and uncommitted", async () => {
  const repo = identified();
  write(repo, "staged.txt", "staged by the developer\n");
  git(repo, "add", "staged.txt");
  const store = await begun(repo);
  write(repo, "a.txt", "the run's change\n");
  await run(store.commitLeftovers("leftovers"));
  assert.deepEqual(committedFiles(repo, "HEAD"), ["a.txt"]);
  assert.match(git(repo, "status", "--porcelain"), /^A  staged\.txt/m);
});

// ---- Issue #185 (F1): merging a parked run's branch ----

const mergeRepo = () => {
  const repo = tempRepo();
  const g = (...args: string[]) => execFileSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", ...args], { encoding: "utf8" }).trim();
  g("config", "user.email", "t@t");
  g("config", "user.name", "t");
  const start = g("rev-parse", "HEAD");
  g("checkout", "-q", "-b", "parked");
  fs.writeFileSync(path.join(repo, "a.txt"), "the parked run's change\n");
  g("commit", "-qam", "parked work");
  g("checkout", "-q", "-");
  return { repo, g, start };
};
const mergeStore = (repo: string) => Effect.runPromise(makeStore(repo, TEST_ROOT, []).pipe(Effect.provide(platformLayer)));

test("mergeParked: a branch based on HEAD fast-forwards", async () => {
  const { repo, g } = mergeRepo();
  const outcome = await Effect.runPromise((await mergeStore(repo)).mergeParked("parked"));
  assert.deepEqual(outcome, { _tag: "Merged", commit: g("rev-parse", "parked") });
});

test("mergeParked: a conflict is Conflicted, the merge aborted, HEAD and the tree unchanged", async () => {
  const { repo, g } = mergeRepo();
  fs.writeFileSync(path.join(repo, "a.txt"), "another item's change\n");
  g("commit", "-qam", "another item");
  const head = g("rev-parse", "HEAD");
  const outcome = await Effect.runPromise((await mergeStore(repo)).mergeParked("parked"));
  assert.equal(outcome._tag, "Conflicted");
  assert.equal(g("rev-parse", "HEAD"), head);
  assert.equal(fs.readFileSync(path.join(repo, "a.txt"), "utf8"), "another item's change\n");
  assert.ok(!fs.existsSync(path.join(repo, ".git", "MERGE_HEAD")));
  assert.equal(g("status", "--porcelain"), "");
});

test("mergeParked: a missing branch and a dirty tree the merge would overwrite fail with GitError, the changes intact", async () => {
  const missing = mergeRepo();
  const e1 = await Effect.runPromiseExit((await mergeStore(missing.repo)).mergeParked("nope"));
  assert.ok(Exit.isFailure(e1) && JSON.stringify(e1.cause).includes("GitError"));
  const dirty = mergeRepo();
  fs.writeFileSync(path.join(dirty.repo, "a.txt"), "the developer's own change\n");
  const e2 = await Effect.runPromiseExit((await mergeStore(dirty.repo)).mergeParked("parked"));
  assert.ok(Exit.isFailure(e2) && JSON.stringify(e2.cause).includes("GitError"));
  assert.equal(fs.readFileSync(path.join(dirty.repo, "a.txt"), "utf8"), "the developer's own change\n");
});

test("mergeParked: a merge commit refused by its signing fails with GitError, no MERGE_HEAD left and HEAD unchanged", async () => {
  const { repo, g } = mergeRepo();
  fs.writeFileSync(path.join(repo, "b.txt"), "another item's file\n");
  g("add", "b.txt");
  g("commit", "-qm", "another item");
  const head = g("rev-parse", "HEAD");
  g("config", "commit.gpgSign", "true");
  g("config", "gpg.program", "false");
  const exit = await Effect.runPromiseExit((await mergeStore(repo)).mergeParked("parked"));
  assert.ok(Exit.isFailure(exit) && JSON.stringify(exit.cause).includes("GitError"));
  assert.ok(!fs.existsSync(path.join(repo, ".git", "MERGE_HEAD")));
  assert.equal(g("rev-parse", "HEAD"), head);
});

test("mergeParked: a pre-commit hook that refuses commits does not stop a non-fast-forward merge", async () => {
  const { repo, g } = mergeRepo();
  fs.writeFileSync(path.join(repo, "b.txt"), "another item's file\n");
  g("add", "b.txt");
  g("commit", "-qm", "another item");
  fs.writeFileSync(path.join(repo, ".git", "hooks", "pre-commit"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  fs.writeFileSync(path.join(repo, ".git", "hooks", "pre-merge-commit"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const outcome = await Effect.runPromise((await mergeStore(repo)).mergeParked("parked"));
  assert.equal(outcome._tag, "Merged");
  assert.equal(fs.readFileSync(path.join(repo, "a.txt"), "utf8"), "the parked run's change\n");
});

// Work review 2 of issue #185 (W2-R1-2): a repository that is not clean is refused before the merge, and a merge the
// developer left unfinished is never aborted.
/** A merge of the developer's own, conflicting, left unfinished on the working branch: MERGE_HEAD names `theirs`. */
const developersMerge = (resolve: boolean) => {
  const m = mergeRepo();
  m.g("checkout", "-q", "-b", "theirs");
  fs.writeFileSync(path.join(m.repo, "b.txt"), "theirs\n");
  m.g("add", "b.txt");
  m.g("commit", "-qm", "theirs");
  m.g("checkout", "-q", "-");
  fs.writeFileSync(path.join(m.repo, "b.txt"), "ours\n");
  m.g("add", "b.txt");
  m.g("commit", "-qm", "ours");
  try { m.g("merge", "-q", "theirs"); } catch { /* the conflict is the point */ }
  if (resolve) {
    fs.writeFileSync(path.join(m.repo, "b.txt"), "resolved by hand\n");
    m.g("add", "b.txt");
  }
  return { ...m, mergeHead: m.g("rev-parse", "MERGE_HEAD") };
};
const refusedWith = async (repo: string, refusal: Parameters<typeof prompts.parkedMergeRefusedText>[1]) => {
  const exit = await Effect.runPromiseExit((await mergeStore(repo)).mergeParked("parked"));
  assert.ok(Exit.isFailure(exit), "the merge was not refused");
  const error = Cause.findErrorOption(exit.cause);
  assert.ok(Option.isSome(error) && error.value._tag === "GitError", Cause.pretty(exit.cause));
  assert.equal(error.value.message, prompts.parkedMergeRefusedText("parked", refusal));
};

test("mergeParked: a merge the developer resolved by hand and left unfinished is refused, his resolution and MERGE_HEAD kept", async () => {
  const m = developersMerge(true);
  const staged = m.g("ls-files", "-s", "b.txt");
  await refusedWith(m.repo, { _tag: "State", state: { _tag: "InProgress", operation: "merge" } });
  assert.equal(m.g("rev-parse", "MERGE_HEAD"), m.mergeHead);
  assert.equal(fs.readFileSync(path.join(m.repo, "b.txt"), "utf8"), "resolved by hand\n");
  assert.equal(m.g("ls-files", "-s", "b.txt"), staged);
});

test("mergeParked: a merge left with its conflict unresolved is refused, not Conflicted, MERGE_HEAD kept", async () => {
  const m = developersMerge(false);
  await refusedWith(m.repo, { _tag: "State", state: { _tag: "InProgress", operation: "merge" } });
  assert.equal(m.g("rev-parse", "MERGE_HEAD"), m.mergeHead);
  assert.notEqual(m.g("ls-files", "-u"), "");
});

test("mergeParked: a rebase in progress and a detached HEAD are refused, the repository untouched", async () => {
  const r = mergeRepo();
  const rebaseDir = path.join(r.repo, ".git", "rebase-merge");
  fs.mkdirSync(rebaseDir);
  await refusedWith(r.repo, { _tag: "State", state: { _tag: "InProgress", operation: "rebase" } });
  assert.ok(fs.existsSync(rebaseDir));
  const d = mergeRepo();
  d.g("checkout", "-q", "--detach");
  const head = d.g("rev-parse", "HEAD");
  await refusedWith(d.repo, { _tag: "State", state: { _tag: "Detached" } });
  assert.equal(d.g("rev-parse", "HEAD"), head);
});

test("mergeParked: unmerged entries with no MERGE_HEAD are refused", async () => {
  const m = developersMerge(false);
  // Keep the conflicted index and drop MERGE_HEAD, as a conflicted stash pop leaves it.
  fs.rmSync(path.join(m.repo, ".git", "MERGE_HEAD"));
  fs.rmSync(path.join(m.repo, ".git", "MERGE_MSG"), { force: true });
  fs.rmSync(path.join(m.repo, ".git", "MERGE_MODE"), { force: true });
  await refusedWith(m.repo, { _tag: "Unmerged" });
  assert.notEqual(m.g("ls-files", "-u"), "");
});

// Issue #98 (G-R1-1): each picture is written to figures/<sha256 of its markup>.svg, byte for byte, before a record
// links it; writing the same picture again leaves one file, and the write is journaled like every record's.
test("saveFigures writes each picture's markup to its content-named file, once, and journals the write", async () => {
  const { figureOf, figureFileOf } = await import("../src/figure.ts");
  const figure = Result.getOrThrow(figureOf({ svg: '<svg viewBox="0 0 2 1">\n  <text>é</text>\n</svg>', alt: "A word." }));
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  const mark = await run(store.journalMark);
  await run(store.saveFigures([figure, figure]));
  const file = path.join(store.dir, figureFileOf(figure));
  assert.equal(fs.readFileSync(file, "utf8"), figure.svg);
  assert.deepEqual(fs.readdirSync(path.join(store.dir, "figures")), [path.basename(file)]);
  assert.ok((await run(store.ownWritesSince(mark))).some((w) => w.path.endsWith(figureFileOf(figure))), "the write is journaled");
  await run(store.saveFigures([figure]));
  assert.deepEqual(fs.readdirSync(path.join(store.dir, "figures")), [path.basename(file)]);
});

// Issue #39 (S7): the counts file a final command writes, read back, and Interloq's record of a suite run's counts.
import type { SuiteRecord } from "../src/testCounts.ts";

test("readSuiteCounts reads the file the command wrote, and none where it wrote none; a suite record reads back unchanged", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  assert.ok(Option.isNone(await run(store.readSuiteCounts(1))));
  fs.writeFileSync(path.join(store.dir, pathOf({ kind: "suiteCountsFile", n: 1 })), "{ written by the command }");
  assert.deepEqual(await run(store.readSuiteCounts(1)), Option.some("{ written by the command }"));
  assert.ok(Option.isNone(await run(store.loadSuiteRecord(2))));
  const record: SuiteRecord = {
    version: 2,
    suite: 2,
    command: "npm test",
    result: "passed",
    reported: { _tag: "Reported", commands: [{ _tag: "Counted", name: "npm run test:unit", outcome: "passed", scope: "whole", counts: { passed: 9, failed: 0, skipped: 1 } }] },
    parts: [],
  };
  await run(store.saveSuiteRecord(2, record));
  assert.equal(pathOf({ kind: "suiteRecord", n: 2 }), "suite-2.json");
  assert.deepEqual(await run(store.loadSuiteRecord(2)), Option.some(record));
  for (const reported of [{ _tag: "NotReported" as const }, { _tag: "Unreadable" as const, reason: "no JSON" }]) {
    await run(store.saveSuiteRecord(3, { ...record, suite: 3, result: "failed", reported }));
    assert.deepEqual(await run(store.loadSuiteRecord(3)), Option.some({ ...record, suite: 3, result: "failed", reported }));
  }
});

// Found while running W7-R1-1's scenarios: a decision's loop beside the plan review writes the checkpoint at the same
// time; two writes of one record must each use a temporary name of their own, so neither removes the other's.
test("concurrent writes of one record each succeed, the record ending as one of them", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  for (let i = 0; i < 20; i++) {
    const exit = await Effect.runPromiseExit(Effect.all(
      [1, 2, 3, 4].map((round) => store.checkpoint({ subject: "planning-1", phase: 1, round, stage: "reviewed" })),
      { concurrency: "unbounded" },
    ));
    assert.equal(exit._tag, "Success", String(exit));
  }
  const leftovers = fs.readdirSync(path.join(repo, "plan-review", TEST_ROOT)).filter((f) => f.includes(".tmp-"));
  assert.deepEqual(leftovers, []);
});

// Issue #252, S5: the tree a code review read, the change since the latest earlier one, a part's raw reply, and trees
// built at once.
const recordFile = (repo: string, name: string): string => path.join(repo, "plan-review", TEST_ROOT, name);
test("issue #252: changeRecord writes the tree it diffed to, and with no earlier review no since-previous.diff", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  await run(store.writeBaseline());
  write(repo, "a.txt", "x\nfirst\n");
  await run(store.changeRecord(1, null));
  const recorded = JSON.parse(fs.readFileSync(recordFile(repo, "work-review-1/tree.json"), "utf8"));
  assert.equal(recorded.version, 2);
  const baseline = JSON.parse(fs.readFileSync(recordFile(repo, "baseline.json"), "utf8"));
  assert.equal(git(repo, "diff", "--no-color", "--no-ext-diff", baseline.tree, recorded.tree), changes(repo));
  assert.ok(!fs.existsSync(recordFile(repo, "work-review-1/since-previous.diff")));
});

test("issue #252: reviewedTreeBefore finds code review 1's tree, and the change since it holds the later edit alone", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  await run(store.writeBaseline());
  write(repo, "a.txt", "x\nfirst\n");
  await run(store.changeRecord(1, null));
  write(repo, "b.txt", "second\n");
  const since = await run(store.reviewedTreeBefore(2));
  const tree1 = JSON.parse(fs.readFileSync(recordFile(repo, "work-review-1/tree.json"), "utf8")).tree;
  assert.deepEqual(since, { review: 1, tree: tree1 });
  await run(store.changeRecord(2, since));
  const sinceDiff = fs.readFileSync(recordFile(repo, "work-review-2/since-previous.diff"), "utf8");
  assert.match(sinceDiff, /\+second/);
  assert.doesNotMatch(sinceDiff, /\+first/);
  assert.match(changes(repo, 2), /\+first/);
  assert.match(changes(repo, 2), /\+second/);
});

test("issue #252: a recorded tree git lacks is skipped for an older review; with none the result is null", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  await run(store.writeBaseline());
  await run(store.changeRecord(1, null));
  const tree1 = JSON.parse(fs.readFileSync(recordFile(repo, "work-review-1/tree.json"), "utf8")).tree;
  fs.mkdirSync(recordFile(repo, "work-review-2"), { recursive: true });
  fs.writeFileSync(recordFile(repo, "work-review-2/tree.json"), JSON.stringify({ version: 2, tree: "0".repeat(40) }));
  assert.deepEqual(await run(store.reviewedTreeBefore(3)), { review: 1, tree: tree1 });
  fs.writeFileSync(recordFile(repo, "work-review-1/tree.json"), "not json");
  assert.equal(await run(store.reviewedTreeBefore(3)), null);
  assert.equal(await run(store.reviewedTreeBefore(1)), null);
});

test("issue #252: a part's raw reply is written beside the cycle's review", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  await run(store.saveRawReply({ work: 1 }, 1, { reviewPart: "stage-2" }, { issues: [] }));
  assert.ok(fs.existsSync(recordFile(repo, "work-review-1/review-1-stage-2.json")));
});

test("issue #252: two trees built at the same instant share no temporary file", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  await run(store.writeBaseline());
  write(repo, "a.txt", "x\nchanged\n");
  const { clock } = steppingClock(1_000);
  const [a, b] = await run(Effect.all([store.fileHash({ work: 1 }), store.fileHash({ work: 1 })], { concurrency: "unbounded" }).pipe(Effect.provideService(Clock.Clock, clock)));
  assert.equal(a, b);
  assert.notEqual(a, "");
  assert.deepEqual(fs.readdirSync(path.join(repo, ".git")).filter((n) => n.startsWith("plan-review-index") || n.startsWith("plan-review-pathspecs")), []);
});

// Issue #267: the amendment of an execution's report, a record of its own beside result.json, which it leaves unchanged.
/** Issue #267, S11 (W1-R1-S3-3): the live platform with a file system that records every write and rename with its paths. */
const recordingPlatform = (calls: { op: "write" | "rename"; from: string; to: string }[]): Layer.Layer<Platform> => {
  const recording = Layer.effect(
    FileSystem.FileSystem,
    Effect.gen(function* () {
      const live = yield* FileSystem.FileSystem;
      return FileSystem.make({
        ...live,
        writeFile: (p, data, options) => Effect.suspend(() => (calls.push({ op: "write", from: p, to: p }), live.writeFile(p, data, options))),
        rename: (from, to) => Effect.suspend(() => (calls.push({ op: "rename", from, to }), live.rename(from, to))),
      });
    }),
  ).pipe(Layer.provide(NodeFileSystem.layer));
  return Layer.provideMerge(NodeChildProcessSpawner.layer, Layer.mergeAll(recording, NodePath.layer));
};

test("appendReportAmendment, issue #267: writes execution-<k>/report-amendment.json through a temporary name and leaves result.json byte for byte", async () => {
  const repo = tempRepo();
  const calls: { op: "write" | "rename"; from: string; to: string }[] = [];
  const store = await run(makeStore(repo, TEST_ROOT, []).pipe(Effect.provide(recordingPlatform(calls))));
  await run(store.init("task"));
  await run(store.saveExecution(1, { status: "finished", summary: "s", question: "", remainingWork: "", userInput: null, checks: [], testFirst: [] }));
  const result = path.join(repo, "plan-review", TEST_ROOT, "execution-1/result.json");
  const before = fs.readFileSync(result);
  const file = { version: 2 as const, phase: 1, review: 1, amendments: [{ id: "W1-R1-S1-1", round: 1, text: "The name after selection was not recorded." }] };
  const mark = await run(store.journalMark);
  await run(store.appendReportAmendment(1, file.amendments));
  const written = path.join(repo, "plan-review", TEST_ROOT, "execution-1/report-amendment.json");
  assert.ok(fs.existsSync(written), "execution-1/report-amendment.json exists");
  assert.deepEqual(Schema.decodeUnknownSync(S.ReportAmendmentFile)(json(repo, "execution-1/report-amendment.json")), file);
  assert.deepEqual(fs.readFileSync(result), before);
  assert.ok((await run(store.ownWritesSince(mark))).some((w) => w.path === "execution-1/report-amendment.json"), "journaled, so a read-only call's records guard passes it");
  assert.deepEqual(fs.readdirSync(path.dirname(written)).sort(), ["report-amendment.json", "result.json"]);
  // Published through a temporary name: the content is written elsewhere, then renamed onto the record, never written to it directly.
  const onto = calls.filter((c) => c.to === written);
  assert.ok(!onto.some((c) => c.op === "write"), "no write targets report-amendment.json directly");
  const renamed = onto.filter((c) => c.op === "rename");
  assert.equal(renamed.length, 1, "one rename onto report-amendment.json");
  assert.notEqual(renamed[0]!.from, written);
  assert.ok(calls.some((c) => c.op === "write" && c.to === renamed[0]!.from), "the content is written to the temporary name first");
});

// Issue #269: every batch of a code review has its record by the cycle it was made at, and the report's amendments are appended.
test("in-place records read back by their cycle; successive amendments append to one file; both journaled", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  const record = (round: number): S.InPlaceCorrectionFile => ({ version: 2, phase: 1, round, corrections: [{ id: `W1-R1-${round}`, round: 1, outcome: { kind: "trivial", change: "a typo", commit: "abc1234" } }] });
  const mark = await run(store.journalMark);
  await run(store.saveInPlaceCorrection(1, record(2)));
  await run(store.saveInPlaceCorrection(1, record(4)));
  assert.deepEqual(await run(store.loadInPlaceCorrection(1, 2)), Option.some(record(2)));
  assert.deepEqual(await run(store.loadInPlaceCorrection(1, 4)), Option.some(record(4)));
  assert.deepEqual(await run(store.loadInPlaceCorrection(1, 3)), Option.none());
  assert.deepEqual(await run(store.loadReportAmendment(1)), Option.none());
  const first = [{ id: "A", round: 1, text: "first" }];
  const second = [{ id: "B", round: 3, text: "second" }];
  await run(store.appendReportAmendment(1, first));
  await run(store.appendReportAmendment(1, second));
  assert.deepEqual(await run(store.loadReportAmendment(1)), Option.some({ version: 2 as const, phase: 1, review: 1, amendments: [...first, ...second] }));
  const own = (await run(store.ownWritesSince(mark))).map((w) => w.path);
  for (const file of ["work-review-1/in-place-2.json", "work-review-1/in-place-4.json", "execution-1/report-amendment.json"]) assert.ok(own.includes(file), `${file} journaled: ${own.join(", ")}`);
});

// Issue #267, S10 (W1-R1-S3-2): the amendment call reads the report as execution-<k>/result.json holds it.
test("loadExecution returns what saveExecution wrote", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  const outcome: S.ExecOutcome = { status: "finished", summary: "the summary as saved", question: "", remainingWork: "", userInput: null, checks: [{ step: "S1", command: "npm run check", seconds: 3, selection: false, counts: null }], testFirst: [] };
  await run(store.saveExecution(1, outcome));
  assert.deepEqual(await run(store.loadExecution(1)), outcome);
});

test("loadExecution fails with a StoreError on a missing file and an undecodable one", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  const missing = await Effect.runPromise(Effect.flip(store.loadExecution(1)));
  assert.ok(isStoreError(missing), String(missing));
  fs.mkdirSync(path.join(repo, "plan-review", TEST_ROOT, "execution-1"), { recursive: true });
  fs.writeFileSync(path.join(repo, "plan-review", TEST_ROOT, "execution-1/result.json"), '{"status": 7}');
  const undecodable = await Effect.runPromise(Effect.flip(store.loadExecution(1)));
  assert.ok(isStoreError(undecodable), String(undecodable));
});
function isStoreError(e: unknown): boolean {
  return typeof e === "object" && e !== null && "_tag" in e && ["FileSystemError", "StateFileInvalid", "GitError"].includes(String((e as { _tag: unknown })._tag));
}

// Issue #261 (S4): the counts file's closing lines appended, and its rewrite, which leaves the file as it was where the
// rename fails, so a scenario's failing wrapper stands for a real failure.
const failingRename: Layer.Layer<Platform> = Layer.provideMerge(
  NodeChildProcessSpawner.layer,
  Layer.mergeAll(
    Layer.effect(
      FileSystem.FileSystem,
      Effect.gen(function* () {
        const live = yield* FileSystem.FileSystem;
        return FileSystem.make({ ...live, rename: (from, to) => (to.endsWith("-counts.json") ? Effect.fail(new PlatformError.PlatformError(new PlatformError.SystemError({ _tag: "PermissionDenied", module: "FileSystem", method: "rename", pathOrDescriptor: to }))) : live.rename(from, to)) });
      }),
    ).pipe(Layer.provide(NodeFileSystem.layer)),
    NodePath.layer,
  ),
);

test("appendSuiteCounts appends exactly its text, and writeSuiteCounts whose rename fails leaves the file's bytes unchanged", async () => {
  const repo = tempRepo();
  const store = await run(makeStore(repo, TEST_ROOT, []).pipe(Effect.provide(failingRename)));
  await run(store.init("task"));
  const file = path.join(store.dir, pathOf({ kind: "suiteCountsFile", n: 1 }));
  fs.writeFileSync(file, "first\n");
  await run(store.appendSuiteCounts(1, "second\n"));
  assert.equal(fs.readFileSync(file, "utf8"), "first\nsecond\n");
  const exit = await Effect.runPromiseExit(store.writeSuiteCounts(1, "replaced\n"));
  assert.ok(exit._tag === "Failure");
  assert.equal(fs.readFileSync(file, "utf8"), "first\nsecond\n");
});

// Issue #269 (W7-R3-S33-1): the work review's tree leaves plan-review/ and ignorePaths out when it stages, so a
// record git lists and cannot read (as one renamed while a code review's parts build their trees) never aborts it.
const asRoot = process.getuid?.() === 0;

test("S43: an unreadable file under plan-review/ or an ignorePaths entry aborts neither the baseline nor the change record", { skip: asRoot ? "root reads a file of mode 000" : false }, async () => {
  const repo = tempRepo();
  const store = await storeOf(repo, ["scratch/"]);
  await run(store.init("task"));
  const held = [path.join(repo, "plan-review", TEST_ROOT, "work-review-1", "review-1-whole.json.tmp-1"), path.join(repo, "scratch", "held.tmp")];
  for (const file of held) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "{}");
    fs.chmodSync(file, 0o000);
  }
  try {
    await run(store.writeBaseline());
    write(repo, "a.txt", "x\nedited for S43\n");
    await run(store.changeRecord(1, null));
    const diff = changes(repo);
    assert.match(diff, /\+edited for S43/);
    assert.doesNotMatch(diff, /plan-review\//);
    assert.doesNotMatch(diff, /scratch\//);
  } finally {
    for (const file of held) fs.chmodSync(file, 0o644);
  }
});

test("S43: a tracked excluded file staged and edited again is removed from the tree, the real index and the file untouched", async () => {
  const repo = tempRepo();
  write(repo, "scratch/t.txt", "A\n");
  git(repo, "add", "scratch/t.txt");
  commit(repo, "t");
  write(repo, "scratch/t.txt", "B\n");
  git(repo, "add", "scratch/t.txt");
  write(repo, "scratch/t.txt", "C\n");
  const store = await storeOf(repo, ["scratch/"]);
  await run(store.init("task"));
  await run(store.writeBaseline());
  write(repo, "a.txt", "x\nedited for S43\n");
  await run(store.changeRecord(1, null));
  const diff = changes(repo);
  assert.match(diff, /\+edited for S43/);
  assert.doesNotMatch(diff, /scratch\//);
  assert.equal(git(repo, "show", ":scratch/t.txt"), "B\n");
  assert.equal(fs.readFileSync(path.join(repo, "scratch", "t.txt"), "utf8"), "C\n");
});

test("S43: non-canonical ignorePaths entries hide no change of the project", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo, ["", "."]);
  await run(store.init("task"));
  await run(store.writeBaseline());
  write(repo, "a.txt", "x\nedited for S43\n");
  write(repo, "b.txt", "brand new for S43\n");
  await run(store.changeRecord(1, null));
  const diff = changes(repo);
  assert.match(diff, /\+edited for S43/);
  assert.match(diff, /\+brand new for S43/);
});

// Issue #271: where .gitignore lists plan-review/ and an ignorePaths entry, building the tree must not fail, and the
// tree still leaves both out, the files git tracks under them included.
test("#271: the baseline and the change record are built where .gitignore lists plan-review/ and an ignorePaths entry", async () => {
  const repo = tempRepo();
  write(repo, ".gitignore", "plan-review/\nscratch/\n");
  write(repo, "scratch/tracked.txt", "t\n");
  write(repo, "plan-review/tracked.json", "{}\n");
  git(repo, "add", "-f", ".gitignore", "scratch/tracked.txt", "plan-review/tracked.json");
  commit(repo, "ignored directories with tracked files");
  write(repo, "scratch/untracked.txt", "u\n");
  const store = await storeOf(repo, ["scratch/"]);
  await run(store.init("task"));
  await run(store.writeBaseline());
  const baseline = JSON.parse(fs.readFileSync(path.join(repo, "plan-review", TEST_ROOT, "baseline.json"), "utf8"));
  const files = git(repo, "ls-tree", "-r", "--name-only", baseline.tree).split("\n").filter((l) => l !== "");
  assert.deepEqual(files.filter((f) => f.startsWith("plan-review/") || f.startsWith("scratch/")), [], "the baseline tree holds plan-review/ or scratch/");
  assert.ok(files.includes("a.txt"));
  write(repo, "a.txt", "x\nedited\n");
  write(repo, "scratch/tracked.txt", "t\nedited\n");
  write(repo, "plan-review/tracked.json", "{ \"edited\": true }\n");
  await run(store.changeRecord(1, null));
  const diff = changes(repo);
  assert.match(diff, /\+edited/);
  assert.doesNotMatch(diff, /scratch\//);
  assert.doesNotMatch(diff, /plan-review\//);
});

// W1-R4-1 of the run of 2 Dec 2026 of issue #267: git refuses a path beyond a symbolic link in check-ignore and in an
// exclusion pathspec, so an ignorePaths entry beneath one must not abort building the tree.
const succeeds = async <A, E>(label: string, effect: Effect.Effect<A, E>): Promise<void> => {
  const exit = await Effect.runPromise(Effect.exit(effect));
  assert.ok(Exit.isSuccess(exit), `${label} failed: ${Exit.isFailure(exit) ? Cause.pretty(exit.cause) : ""}`);
};

test("symlink exclusion: writeBaseline and changeRecord succeed with an ignorePaths entry beneath a symbolic link", async () => {
  const repo = tempRepo();
  write(repo, "real/kept.txt", "k\n");
  fs.symlinkSync("real", path.join(repo, "lnk"));
  git(repo, "add", "real/kept.txt", "lnk");
  commit(repo, "a directory and a link to it");
  const store = await storeOf(repo, ["lnk/unused"]);
  await run(store.init("task"));
  await succeeds("writeBaseline", store.writeBaseline());
  write(repo, "a.txt", "x\nedited beneath a link\n");
  await succeeds("changeRecord", store.changeRecord(1, null));
  assert.match(changes(repo), /\+edited beneath a link/);
});

test("symlink exclusion: a directory replaced by a symbolic link between the baseline and the change record", async () => {
  const repo = tempRepo();
  write(repo, "d/sub/f", "f\n");
  write(repo, "other/g", "g\n");
  git(repo, "add", "d/sub/f", "other/g");
  commit(repo, "two directories");
  const store = await storeOf(repo, ["d/sub"]);
  await run(store.init("task"));
  await succeeds("writeBaseline", store.writeBaseline());
  fs.rmSync(path.join(repo, "d"), { recursive: true });
  fs.symlinkSync("other", path.join(repo, "d"));
  await succeeds("changeRecord", store.changeRecord(1, null));
  assert.match(changes(repo), /\bd\b/);
});

// W2-R3-1 of work review 2 of the run of 2 Dec 2026 of issue #267: check-ignore refuses every pathspec magic, so an
// ignorePaths entry beginning with a colon must not abort the baseline, the change record or the refresh after a batch.
test("colon exclusion: writeBaseline, changeRecord and a second changeRecord succeed with colon-prefixed ignorePaths entries", async () => {
  const repo = tempRepo();
  write(repo, ":(glob)foo", "g\n");
  git(repo, "add", "--", ":(literal):(glob)foo");
  commit(repo, "a file named like pathspec magic");
  const store = await storeOf(repo, [":(glob)foo", ":(literal)foo", ":plan-review"]);
  await run(store.init("task"));
  await succeeds("writeBaseline", store.writeBaseline());
  write(repo, "a.txt", "x\nfirst change\n");
  write(repo, ":(glob)foo", "g\nchanged\n");
  await succeeds("changeRecord", store.changeRecord(1, null));
  const first = changes(repo);
  assert.match(first, /\+first change/);
  assert.doesNotMatch(first, /\(glob\)foo/);
  write(repo, "a.txt", "x\nfirst change\nfurther change\n");
  await succeeds("second changeRecord", store.changeRecord(1, null));
  assert.match(changes(repo), /\+further change/);
});

// W4-R1-1 (work review 4 of the run of 20 Dec 2026 of issue #267): git add refuses a pathspec inside a submodule, so an
// ignorePaths entry beneath a tracked gitlink must not abort building the tree. The real index stays untouched.
const indexBytes = (repo: string): Buffer => fs.readFileSync(path.join(repo, ".git", "index"));
const succeedsKeepingIndex = async <A, E>(repo: string, label: string, effect: Effect.Effect<A, E>): Promise<void> => {
  const before = indexBytes(repo);
  await succeeds(label, effect);
  assert.ok(indexBytes(repo).equals(before), `${label} changed .git/index`);
};
const populatedSubmodule = (repo: string): void => {
  const inner = path.join(repo, "vendor");
  fs.mkdirSync(path.join(inner, "generated"), { recursive: true });
  fs.writeFileSync(path.join(inner, "generated", "g.txt"), "g\n");
  execFileSync("git", ["-C", inner, "init", "-q"]);
  execFileSync("git", ["-C", inner, "-c", "user.email=t@t", "-c", "user.name=t", "add", "."]);
  execFileSync("git", ["-C", inner, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "inner"]);
  git(repo, "add", "vendor");
  commit(repo, "an embedded repository");
};

test("submodule exclusion: writeBaseline and changeRecord succeed with an ignorePaths entry beneath a populated submodule", async () => {
  const repo = tempRepo();
  populatedSubmodule(repo);
  const store = await storeOf(repo, ["vendor/generated"]);
  await run(store.init("task"));
  await succeedsKeepingIndex(repo, "writeBaseline", store.writeBaseline());
  write(repo, "a.txt", "x\nedited beside a submodule\n");
  await succeedsKeepingIndex(repo, "changeRecord", store.changeRecord(1, null));
  assert.match(changes(repo), /\+edited beside a submodule/);
});

test("submodule exclusion: writeBaseline and changeRecord succeed with an ignorePaths entry beneath an unpopulated submodule", async () => {
  const repo = tempRepo();
  const head = git(repo, "rev-parse", "HEAD").trim();
  git(repo, "update-index", "--add", "--cacheinfo", `160000,${head},vendor`);
  git(repo, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "a gitlink alone");
  const store = await storeOf(repo, ["vendor/generated"]);
  await run(store.init("task"));
  await succeedsKeepingIndex(repo, "writeBaseline", store.writeBaseline());
  write(repo, "a.txt", "x\nedited beside a gitlink\n");
  await succeedsKeepingIndex(repo, "changeRecord", store.changeRecord(1, null));
  assert.match(changes(repo), /\+edited beside a gitlink/);
});

test("submodule exclusion: a submodule committed between the baseline and the change record", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo, ["vendor/generated"]);
  await run(store.init("task"));
  await succeedsKeepingIndex(repo, "writeBaseline", store.writeBaseline());
  populatedSubmodule(repo);
  await succeedsKeepingIndex(repo, "changeRecord", store.changeRecord(1, null));
  await succeedsKeepingIndex(repo, "second changeRecord", store.changeRecord(1, null));
  assert.match(changes(repo), /Subproject commit|vendor/);
});

// Issue #264: one line of conversation.md replaced in place, for the run of refusals of one limit.
const entryOfText = (text: string): string => `file:${createHash("sha256").update(text).digest("hex")}`;
const conversationOf = (repo: string): string => fs.readFileSync(path.join(repo, "plan-review", TEST_ROOT, "conversation.md"), "utf8");

test("converseEntry, issue #264: appends a new entry, replaces an entry by its key, appends where the key's text is gone, and is journaled", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  await run(store.converse("A\n\n"));
  const mark = await run(store.journalMark);
  const l = await run(store.converseEntry(null, "L1\n\n"));
  await run(store.converse("B\n\n"));
  assert.equal(await run(store.converseEntry(l, "L2\n\n")), l);
  const text = conversationOf(repo);
  assert.ok(text.endsWith("A\n\nL2\n\nB\n\n"), text);
  assert.ok(!text.includes("L1"), text);
  assert.ok((await run(store.ownWritesSince(mark))).some((w) => w.path === "conversation.md"), "journaled, so a read-only call's records guard passes it");
  assert.deepEqual(fs.readdirSync(path.join(repo, "plan-review", TEST_ROOT)).filter((n) => n.includes(".tmp-")), []);
});

// W4-R2-1: two entries of identical text, each replaced by its own key, each in its own place, every later entry shifted
// by a replacement's change in length; each replacement journaled with its preimage and result.
test("converseEntry, issue #264: two entries of identical text are each replaced in their own place, and later entries follow a longer text", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  const a = await run(store.converseEntry(null, "same\n\n"));
  const b = await run(store.converseEntry(null, "same\n\n"));
  const mark = await run(store.journalMark);
  let before = conversationOf(repo);
  await run(store.converseEntry(a, "A2\n\n"));
  let after = conversationOf(repo);
  assert.ok(after.endsWith("A2\n\nsame\n\n"), after);
  const transitions: { before: string; after: string }[] = [{ before, after }];
  await run(store.converse("C\n\n"));
  before = conversationOf(repo);
  await run(store.converseEntry(a, "A3, a longer text than before\n\n"));
  after = conversationOf(repo);
  transitions.push({ before, after });
  before = after;
  await run(store.converseEntry(b, "B2\n\n"));
  after = conversationOf(repo);
  transitions.push({ before, after });
  assert.ok(after.endsWith("A3, a longer text than before\n\nB2\n\nC\n\n"), after);
  const own = (await run(store.ownWritesSince(mark))).filter((w) => w.path === "conversation.md");
  for (const t of transitions) assert.ok(own.some((w) => w.before === entryOfText(t.before) && w.after === entryOfText(t.after)), `not journaled: ${t.after}`);
});

test("converseEntry, issue #264: an entry whose text is no longer at its place is appended as its new place, overwriting nothing", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  const a = await run(store.converseEntry(null, "L1\n\n"));
  const file = path.join(repo, "plan-review", TEST_ROOT, "conversation.md");
  fs.writeFileSync(file, conversationOf(repo).replace("L1\n\n", "X1\n\n"));
  await run(store.converseEntry(a, "L2\n\n"));
  assert.ok(conversationOf(repo).endsWith("X1\n\nL2\n\n"), conversationOf(repo));
  await run(store.converseEntry(a, "L3\n\n"));
  assert.ok(conversationOf(repo).endsWith("X1\n\nL3\n\n"), conversationOf(repo));
});

// W1-R1-S4-6: one isolated converseEntry is one journal entry for conversation.md, whose preimage is the text before
// it and whose result is the text after it, as the records guard reads them (the file's SHA-256).

test("converseEntry, issue #264: one replacement is one journal entry of conversation.md, from the text before to the text after", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  await run(store.converse("A\n\n"));
  const l = await run(store.converseEntry(null, "L1\n\n"));
  await run(store.converse("B\n\n"));
  const before = conversationOf(repo);
  const mark = await run(store.journalMark);
  await run(store.converseEntry(l, "L2\n\n"));
  const after = conversationOf(repo);
  assert.equal(after, before.replace("L1\n\n", "L2\n\n"));
  const own = (await run(store.ownWritesSince(mark))).filter((w) => w.path === "conversation.md");
  assert.deepEqual(own, [{ path: "conversation.md", before: entryOfText(before), after: entryOfText(after) }]);
});

test("converseEntry, issue #264: an append through it with no entry is one journal entry of conversation.md", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  await run(store.converse("A\n\n"));
  const before = conversationOf(repo);
  const mark = await run(store.journalMark);
  await run(store.converseEntry(null, "L1\n\n"));
  const after = conversationOf(repo);
  assert.equal(after, `${before}L1\n\n`);
  const own = (await run(store.ownWritesSince(mark))).filter((w) => w.path === "conversation.md");
  assert.deepEqual(own, [{ path: "conversation.md", before: entryOfText(before), after: entryOfText(after) }]);
});

// W1-R1-S4-3 (S67): two replacements of one entry and an append are all queued on the store's permit while the
// first replacement's rename is held; each write is journaled, and the entry ends in its last version, once.
test("converseEntry, issue #264: a replacement and an append queued while a replacement's rename is held are kept, the entry once in its last version", async () => {
  const repo = tempRepo();
  const reached = await run(Deferred.make<void>());
  const release = await run(Deferred.make<void>());
  // The hold is armed only after the store's own setup and entry A's creation, and holds the first armed rename alone.
  let armed = false;
  const holding = Layer.effect(
    FileSystem.FileSystem,
    Effect.gen(function* () {
      const live = yield* FileSystem.FileSystem;
      return FileSystem.make({
        ...live,
        rename: (from, to) => {
          if (armed && to.endsWith("conversation.md")) {
            armed = false;
            return Deferred.succeed(reached, undefined).pipe(Effect.andThen(Deferred.await(release)), Effect.andThen(live.rename(from, to)));
          }
          return live.rename(from, to);
        },
      });
    }),
  ).pipe(Layer.provide(NodeFileSystem.layer));
  const platform: Layer.Layer<Platform> = Layer.provideMerge(NodeChildProcessSpawner.layer, Layer.mergeAll(holding, NodePath.layer));
  const store = await run(makeStore(repo, TEST_ROOT, []).pipe(Effect.provide(platform)));
  await run(store.init("task"));
  await run(store.converse("A\n\n"));
  const entryA = await run(store.converseEntry(null, "V1\n\n"));
  const initial = conversationOf(repo);
  const mark = await run(store.journalMark);
  armed = true;
  await run(
    Effect.gen(function* () {
      const second = yield* Effect.forkChild(store.converseEntry(entryA, "V2\n\n"));
      yield* Effect.promise(() => within("the replacement's rename of conversation.md into place", Effect.runPromise(Deferred.await(reached))));
      const append = yield* Effect.forkChild(store.converse("E\n\n"));
      const third = yield* Effect.forkChild(store.converseEntry(entryA, "V3\n\n"));
      for (let i = 0; i < 50; i++) yield* Effect.yieldNow;
      assert.equal(conversationOf(repo), initial, "a queued write reached conversation.md while the rename was held");
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(second);
      yield* Fiber.join(append);
      yield* Fiber.join(third);
    }),
  );
  const text = conversationOf(repo);
  assert.ok(text.endsWith("A\n\nV3\n\nE\n\n"), text);
  assert.equal(text.split("V3\n\n").length - 1, 1, text);
  assert.equal(text.split("E\n\n").length - 1, 1, text);
  assert.ok(!text.includes("V1") && !text.includes("V2"), text);
  const own = (await run(store.ownWritesSince(mark))).filter((w) => w.path === "conversation.md");
  assert.equal(own.length, 3, JSON.stringify(own));
  assert.equal(own[0]!.before, entryOfText(initial));
  assert.equal(own[0]!.after, entryOfText(initial.replace("V1\n\n", "V2\n\n")));
  assert.equal(own[1]!.before, own[0]!.after);
  assert.equal(own[2]!.before, own[1]!.after);
  assert.equal(own[2]!.after, entryOfText(text));
});

// W2-R1-1 (S17): an interruption of converseEntry reaching it after its rename has begun takes effect only after it
// ended: the replacement completes and its write is in the journal, so the records guard never sees it unexplained.
test("converseEntry, issue #264: an interruption while its rename is held completes the replacement and journals it", async () => {
  const repo = tempRepo();
  const reached = await run(Deferred.make<void>());
  const release = await run(Deferred.make<void>());
  let armed = false;
  const holding = Layer.effect(
    FileSystem.FileSystem,
    Effect.gen(function* () {
      const live = yield* FileSystem.FileSystem;
      return FileSystem.make({
        ...live,
        rename: (from, to) =>
          armed && to.endsWith("conversation.md") ? Deferred.succeed(reached, undefined).pipe(Effect.andThen(Deferred.await(release)), Effect.andThen(live.rename(from, to))) : live.rename(from, to),
      });
    }),
  ).pipe(Layer.provide(NodeFileSystem.layer));
  const platform: Layer.Layer<Platform> = Layer.provideMerge(NodeChildProcessSpawner.layer, Layer.mergeAll(holding, NodePath.layer));
  const store = await run(makeStore(repo, TEST_ROOT, []).pipe(Effect.provide(platform)));
  await run(store.init("task"));
  await run(store.converse("A\n\n"));
  const l = await run(store.converseEntry(null, "L1\n\n"));
  await run(store.converse("B\n\n"));
  const mark = await run(store.journalMark);
  armed = true;
  await run(
    Effect.gen(function* () {
      const replacing = yield* Effect.forkChild(store.converseEntry(l, "L2\n\n"));
      yield* Effect.promise(() => within("the replacement's rename of conversation.md into place", Effect.runPromise(Deferred.await(reached))));
      const interrupting = yield* Effect.forkChild(Fiber.interrupt(replacing));
      yield* Effect.sleep("50 millis");
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(interrupting);
      yield* Fiber.await(replacing);
    }),
  );
  const text = conversationOf(repo);
  assert.ok(text.endsWith("A\n\nL2\n\nB\n\n"), `the replacement did not complete: ${text}`);
  assert.ok((await run(store.ownWritesSince(mark))).some((w) => w.path === "conversation.md"), "the replacement's write is not in the journal");
});

// Issue #278: a records snapshot never sees a write of the Store's own half done.
type Hold = { readonly entered: Promise<void>; readonly enter: () => void; readonly released: Promise<void>; readonly release: () => void; held: boolean; armed: boolean };
const holdOf = (): Hold => {
  let enter = () => {};
  let release = () => {};
  const entered = new Promise<void>((resolve) => (enter = resolve));
  const released = new Promise<void>((resolve) => (release = resolve));
  return { entered, enter, released, release, held: false, armed: false };
};
/** A platform whose first `method` call on a matching path is held, before the live call or after it, until released. */
const heldPlatform = (method: "rename" | "makeDirectory" | "writeFile", matches: (p: string) => boolean, when: "before" | "after", hold: Hold): Layer.Layer<Platform> => {
  const wait = Effect.callback<void>((resume) => {
    hold.enter();
    void hold.released.then(() => resume(Effect.void));
  });
  const held = <A>(p: string, live: Effect.Effect<A, PlatformError.PlatformError>): Effect.Effect<A, PlatformError.PlatformError> =>
    Effect.suspend(() => {
      if (!hold.armed || hold.held || !matches(p)) return live;
      hold.held = true;
      return when === "before" ? wait.pipe(Effect.andThen(live)) : live.pipe(Effect.tap(() => wait));
    });
  const layer = Layer.effect(
    FileSystem.FileSystem,
    Effect.gen(function* () {
      const live = yield* FileSystem.FileSystem;
      return FileSystem.make({
        ...live,
        rename: (from, to) => (method === "rename" ? held(from, live.rename(from, to)) : live.rename(from, to)),
        makeDirectory: (p, options) => (method === "makeDirectory" ? held(p, live.makeDirectory(p, options)) : live.makeDirectory(p, options)),
        writeFile: (p, data, options) => (method === "writeFile" ? held(p, live.writeFile(p, data, options)) : live.writeFile(p, data, options)),
      });
    }),
  ).pipe(Layer.provide(NodeFileSystem.layer));
  return Layer.provideMerge(NodeChildProcessSpawner.layer, Layer.mergeAll(layer, NodePath.layer));
};
const heldStoreOf = (repo: string, platform: Layer.Layer<Platform>): Promise<StoreShape> => run(makeStore(repo, TEST_ROOT, []).pipe(Effect.provide(platform)));
const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

test("issue #278: a records snapshot taken while a journaled write is held between its temporary file and its rename waits for the write, and replays it", async () => {
  const repo = tempRepo();
  const hold = holdOf();
  const store = await heldStoreOf(repo, heldPlatform("rename", isOwnTemporary, "before", hold));
  await run(store.init("task"));
  const baseline = await run(store.recordsBaseline());
  hold.armed = true;
  const writing = Effect.runFork(store.saveRawReply({ work: 1 }, 1, { reviewPart: "stage-1" }, { issues: [] }));
  await hold.entered;
  const changed = Effect.runFork(store.recordsChangedSince(baseline));
  const snapshot = Effect.runFork(store.recordsSnapshot());
  await realSleep(50);
  const snapshotWaited = snapshot.pollUnsafe() === undefined;
  const changedWaited = changed.pollUnsafe() === undefined;
  hold.release();
  assert.ok(snapshotWaited, "the snapshot did not wait for the held write");
  assert.ok(changedWaited, "the comparison did not wait for the held write");
  await run(Fiber.join(writing));
  const seen = await run(Fiber.join(snapshot));
  assert.ok(seen.has("work-review-1/review-1-stage-1.json"));
  assert.deepEqual([...seen.keys()].filter(isOwnTemporary), []);
  assert.deepEqual(await run(Fiber.join(changed)), []);
});

test("issue #278: a file written under the records by another process during a held write is still reported", async () => {
  const repo = tempRepo();
  const hold = holdOf();
  const store = await heldStoreOf(repo, heldPlatform("rename", isOwnTemporary, "before", hold));
  await run(store.init("task"));
  const baseline = await run(store.recordsBaseline());
  hold.armed = true;
  const writing = Effect.runFork(store.saveRawReply({ work: 1 }, 1, { reviewPart: "stage-1" }, { issues: [] }));
  await hold.entered;
  fs.writeFileSync(path.join(store.dir, "stray.json"), "{}\n");
  hold.release();
  await run(Fiber.join(writing));
  assert.deepEqual(await run(store.recordsChangedSince(baseline)), [{ kind: "added", path: "stray.json" }]);
});

test("issue #278: two writes of one destination at once leave a journal that replays", async () => {
  const repo = tempRepo();
  const hold = holdOf();
  const store = await heldStoreOf(repo, heldPlatform("rename", (p) => isOwnTemporary(p) && p.includes("review-1.json"), "before", hold));
  await run(store.init("task"));
  const baseline = await run(store.recordsBaseline());
  hold.armed = true;
  const first = Effect.runFork(store.saveRawReply({ plan: 1 }, 1, "review", { issues: [], n: 1 }));
  await hold.entered;
  const second = Effect.runFork(store.saveRawReply({ plan: 1 }, 1, "review", { issues: [], n: 2 }));
  await realSleep(50);
  hold.release();
  await run(Fiber.join(first));
  await run(Fiber.join(second));
  assert.deepEqual(await run(store.recordsChangedSince(baseline)), []);
});

test("issue #278: two creations of one new directory at once leave a journal that replays", async () => {
  const repo = tempRepo();
  const hold = holdOf();
  const store = await heldStoreOf(repo, heldPlatform("makeDirectory", (p) => p.endsWith(`${path.sep}decision-1`), "before", hold));
  await run(store.init("task"));
  const baseline = await run(store.recordsBaseline());
  hold.armed = true;
  const first = Effect.runFork(store.saveRawReply({ decision: 1 }, 1, "review", { issues: [] }));
  await hold.entered;
  const second = Effect.runFork(store.saveRawReply({ decision: 1 }, 1, "response", { dispositions: [] }));
  await realSleep(50);
  hold.release();
  await run(Fiber.join(first));
  await run(Fiber.join(second));
  assert.deepEqual(await run(store.recordsChangedSince(baseline)), []);
});

test("issue #278: an interrupted write whose rename has landed is journaled before the records gate opens", async () => {
  const repo = tempRepo();
  const hold = holdOf();
  const store = await heldStoreOf(repo, heldPlatform("rename", isOwnTemporary, "after", hold));
  await run(store.init("task"));
  const baseline = await run(store.recordsBaseline());
  hold.armed = true;
  const writing = Effect.runFork(store.saveRawReply({ work: 1 }, 1, { reviewPart: "stage-1" }, { issues: ["new"] }));
  await hold.entered;
  const interrupting = Effect.runFork(Fiber.interrupt(writing));
  await realSleep(50);
  hold.release();
  await run(Fiber.join(interrupting));
  assert.deepEqual(await run(store.recordsChangedSince(baseline)), []);
  assert.match(fs.readFileSync(path.join(store.dir, "work-review-1", "review-1-stage-1.json"), "utf8"), /new/);
});

// Work review 1 of issue #278 (W1-R3-2-1): usage.jsonl is no guarded record, so its append never waits behind a held write.
/** What the usage-append fixture observed of its held write and its two operations (issue #258, S56). */
type AppendSeen = { released: boolean; writing: Exit.Exit<unknown, unknown> | null; appending: Exit.Exit<unknown, unknown> | null };
const GUARDED_WRITE = (store: StoreShape): Effect.Effect<unknown, unknown> => store.saveRawReply({ work: 1 }, 1, { reviewPart: "stage-1" }, { issues: [] });
/**
 * Holds a journaled write of a guarded record (by default a raw reply's), appends to usage.jsonl while it is held, and
 * awaits the append through `wait`.
 */
const appendWhileHeld = async (
  t: TestContext,
  wait: (append: Promise<unknown>) => Promise<unknown>,
  seen: AppendSeen,
  guarded: (store: StoreShape) => Effect.Effect<unknown, unknown> = GUARDED_WRITE,
): Promise<void> => {
  const repo = tempRepo();
  const hold = holdOf();
  const store = await heldStoreOf(repo, heldPlatform("writeFile", isOwnTemporary, "after", hold));
  await run(store.init("task"));
  hold.armed = true;
  const writing = Effect.runFork(guarded(store));
  let appending: Fiber.Fiber<unknown, unknown> | null = null;
  // The release and settlement, once: a wait that fails or a test ended by its timeout still releases the held write and
  // lets both operations end, the Exits recorded rather than thrown so no failure of theirs replaces the wait's error.
  let settling: Promise<void> | null = null;
  const settle = (): Promise<void> => {
    settling ??= (async () => {
      hold.release();
      seen.released = true;
      seen.writing = await run(Fiber.await(writing));
      if (appending !== null) seen.appending = await run(Fiber.await(appending));
    })();
    return settling;
  };
  heldProcesses(t).finalizer(settle);
  try {
    await within("the guarded write's hold", hold.entered);
    appending = Effect.runFork(store.recordUsage({ agent: "claudeReviewer", session: "s", turns: 1, totalCostUsd: 0.01 }));
    await wait(run(Fiber.join(appending)));
  } finally {
    await settle();
  }
  // After a successful wait both operations must have succeeded: a failed guarded write still fails the test.
  for (const [what, exit] of [["the guarded write", seen.writing], ["the append", seen.appending]] as const) {
    if (exit !== null && Exit.isFailure(exit)) throw new Error(`${what} failed: ${Cause.pretty(exit.cause)}`);
  }
};
const freshSeen = (): AppendSeen => ({ released: false, writing: null, appending: null });

test("issue #278: an append to usage.jsonl completes while a journaled write of a guarded record is held", async (t) => {
  // Issue #258 (W3-R1-2-2): the append completes before the held write is released, bounded by EVENT_WAIT_MS.
  await appendWhileHeld(t, (append) => within("the append to usage.jsonl while a guarded write is held", append), freshSeen());
});

test("issue #258: a failed wait in the usage-append fixture still releases the held write and settles both operations", async (t) => {
  const seen = freshSeen();
  await assert.rejects(appendWhileHeld(t, () => Promise.reject(new Error("forced")), seen), /forced/u);
  assert.equal(seen.released, true, "the held write was released");
  assert.ok(seen.writing !== null && seen.appending !== null, "both operations ended");
});

test("issue #258: a guarded write that fails after its release still fails the usage-append fixture", async (t) => {
  const seen = freshSeen();
  const failing = (store: StoreShape): Effect.Effect<unknown, unknown> => GUARDED_WRITE(store).pipe(Effect.andThen(Effect.fail(new Error("guarded write failed"))));
  await assert.rejects(appendWhileHeld(t, (append) => within("the append to usage.jsonl while a guarded write is held", append), seen, failing), /guarded write failed/u);
  assert.equal(seen.released, true, "the held write was released");
  assert.ok(seen.writing !== null && seen.appending !== null, "both operations ended");
});

// Issue #265: Interloq's own lines in conversation.md, written by two fibers at once, never trip the records guard.
test("issue #265: two fibers appending to conversation.md at once while a guard's mark is held report nothing", async () => {
  const repo = tempRepo();
  const hold = holdOf();
  const store = await heldStoreOf(repo, heldPlatform("writeFile", (p) => p.endsWith(`${path.sep}conversation.md`), "before", hold));
  await run(store.init("task"));
  const baseline = await run(store.recordsBaseline());
  hold.armed = true;
  const first = Effect.runFork(store.converse("the review loop's line\n\n"));
  await hold.entered;
  const second = Effect.runFork(store.converse("the context call's line\n\n"));
  const third = Effect.runFork(store.converseEntry(null, "an aggregate line\n\n"));
  await realSleep(50);
  hold.release();
  await run(Fiber.join(first));
  await run(Fiber.join(second));
  await run(Fiber.join(third));
  assert.deepEqual(await run(store.recordsChangedSince(baseline)), []);
  const text = conversationOf(repo);
  for (const line of ["the review loop's line", "the context call's line", "an aggregate line"]) assert.ok(text.includes(line), text);
});

// Issue #300: the change a batch made in place, from the tree the previous cycle reviewed to the tree after the batch.
const recordedTree = (repo: string, phase = 1): string => JSON.parse(fs.readFileSync(recordFile(repo, `work-review-${phase}/tree.json`), "utf8")).tree;
test("issue #300: batchChangeRecord holds the diff from tree.json's tree to the tree after the batch, and nothing before tree.json", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  await run(store.writeBaseline());
  write(repo, "before.txt", "reviewed already\n");
  git(repo, "add", "before.txt");
  commit(repo, "before");
  await run(store.changeRecord(1, null));
  const from = recordedTree(repo);
  write(repo, "a.txt", "x\ntrivial edit\n");
  commit(repo, "the batch");
  await run(store.batchChangeRecord(1, 2));
  const text = await run(store.readBatchChange(1, 2));
  // The other side: the tree after the batch, built by git itself over the same state.
  const index = path.join(repo, ".git", "seam-index");
  const env = { ...process.env, GIT_INDEX_FILE: index };
  execFileSync("git", ["-C", repo, "add", "-A", "--", ".", ":(exclude)plan-review"], { env });
  const to = execFileSync("git", ["-C", repo, "write-tree"], { env, encoding: "utf8" }).trim();
  fs.rmSync(index, { force: true });
  assert.equal(text, git(repo, "diff", "--no-color", "--no-ext-diff", from, to));
  assert.match(text, /a\.txt/);
  assert.match(text, /\+trivial edit/);
  assert.doesNotMatch(text, /before\.txt/);
  assert.equal(fs.readFileSync(recordFile(repo, "work-review-1/in-place-2.diff"), "utf8"), text);
});

test("issue #300: with nothing changed since tree.json the batch's change is empty", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  await run(store.writeBaseline());
  write(repo, "a.txt", "x\nfirst\n");
  await run(store.changeRecord(1, null));
  await run(store.batchChangeRecord(1, 2));
  assert.equal(await run(store.readBatchChange(1, 2)), "");
});

test("issue #300: with no baseline the batch's change is empty, and a round never written reads empty", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  await run(store.batchChangeRecord(1, 2));
  assert.equal(await run(store.readBatchChange(1, 2)), "");
  assert.equal(await run(store.readBatchChange(1, 5)), "");
});

test("issue #300: batchChangeRecord is journaled, so the records guard around it reports nothing", async () => {
  const repo = tempRepo();
  const store = await storeOf(repo);
  await run(store.init("task"));
  await run(store.writeBaseline());
  await run(store.changeRecord(1, null));
  write(repo, "a.txt", "x\nedit\n");
  const before = await run(store.recordsSnapshot());
  const mark = await run(store.journalMark);
  await run(store.batchChangeRecord(1, 2));
  const after = await run(store.recordsSnapshot());
  assert.ok(compareRecords(before, after).length > 0, "the diff file is a guarded record");
  assert.deepEqual(compareJournaled(before, await run(store.ownWritesSince(mark)), after), []);
});

test("readRequirementsText reads the run's requirements.md, and null where it is absent", async () => {
  const store = await storeOf(tempRepo());
  await run(store.init("task"));
  assert.equal(await run(store.readRequirementsText()), null);
  fs.writeFileSync(path.join(store.dir, "requirements.md"), "the requirements\n");
  assert.equal(await run(store.readRequirementsText()), "the requirements\n");
});

test("readRecordSources lists each code review's and execution's records and reviewer-feedback.md with its path and format, and [] where there is none", async () => {
  const store = await storeOf(tempRepo());
  assert.deepEqual(await run(store.readRecordSources()), []);
  await run(store.init("task"));
  // init writes reviewer-feedback.md, user-decisions.md and every issue log empty; they are the records a fresh run holds.
  const emptyLog = `${JSON.stringify({ version: 2, entries: [] }, null, 2)}\n`;
  const freshLogs = ["issue-log.json", "update-log.json", "questions-log.json", "question-reading-log.json", "terms-log.json", "requirements-log.json", "decision-log.json", "verdict-log.json"].map((p) => ({ path: p, format: "json" as const, text: emptyLog }));
  assert.deepEqual(await run(store.readRecordSources()), [{ path: "reviewer-feedback.md", format: "text", text: "" }, ...freshLogs, { path: "user-decisions.md", format: "text", text: "" }]);
  const review = path.join(store.dir, "work-review-2");
  fs.mkdirSync(review, { recursive: true });
  for (const [name, text] of [
    ["changes.diff", "C"], ["since-previous.diff", "S"], ["in-place-1.diff", "I"], ["in-place-1.json", "IJ"], ["review-1.json", "R"], ["review-1-stage-1.json", "RP"],
    ["cc-1.json", "CC"], ["cc-1-corrective-1.json", "CO"], ["cc-1-investigation-1.json", "IN"], ["round-1.json", "RO"], ["tree.json", "T"], ["review-01.json", "not its artifact's name"],
  ]) fs.writeFileSync(path.join(review, name!), text!);
  fs.mkdirSync(path.join(store.dir, "execution-2"), { recursive: true });
  fs.writeFileSync(path.join(store.dir, "execution-2", "result.json"), "E");
  fs.writeFileSync(path.join(store.dir, "execution-2", "report-amendment.json"), "A");
  fs.writeFileSync(path.join(store.dir, "reviewer-feedback.md"), "F");
  assert.deepEqual(await run(store.readRecordSources()), [
    { path: "work-review-2/changes.diff", format: "diff", text: "C" },
    { path: "work-review-2/since-previous.diff", format: "diff", text: "S" },
    { path: "work-review-2/in-place-1.diff", format: "diff", text: "I" },
    { path: "work-review-2/cc-1-corrective-1.json", format: "json", text: "CO" },
    { path: "work-review-2/cc-1-investigation-1.json", format: "json", text: "IN" },
    { path: "work-review-2/cc-1.json", format: "json", text: "CC" },
    { path: "work-review-2/in-place-1.json", format: "json", text: "IJ" },
    { path: "work-review-2/review-1-stage-1.json", format: "json", text: "RP" },
    { path: "work-review-2/review-1.json", format: "json", text: "R" },
    { path: "work-review-2/round-1.json", format: "json", text: "RO" },
    { path: "execution-2/result.json", format: "json", text: "E" },
    { path: "execution-2/report-amendment.json", format: "json", text: "A" },
    { path: "reviewer-feedback.md", format: "text", text: "F" },
    ...freshLogs,
    { path: "user-decisions.md", format: "text", text: "" },
  ]);
});

test("readRecordSources lists the plan-phase and refinement records after the code reviews' ones, and none of the excluded files", async () => {
  const store = await storeOf(tempRepo());
  await run(store.init("task"));
  const put = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(store.dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(store.dir, rel), text);
  };
  fs.writeFileSync(path.join(store.dir, "reviewer-feedback.md"), "F");
  fs.writeFileSync(path.join(store.dir, "user-decisions.md"), "UD");
  for (const [rel, text] of [
    ["issue-log.json", "L-plan"], ["update-log.json", "L-update"], ["questions-log.json", "L-q"], ["question-reading-log.json", "L-qr"], ["terms-log.json", "L-t"],
    ["requirements-log.json", "L-r"], ["decision-log.json", "L-d"], ["verdict-log.json", "L-v"], ["work-review-log.json", "L-work"], ["amendment-log.json", "L-amend"],
    ["planning-2/cc-0.json", "P2"], ["planning-1/review-1.json", "P1R"], ["planning-1/cc-0.json", "P1C"], ["planning-1/notes.txt", "not json"],
    ["question-review/round-1.json", "QR"], ["question-reading/review-1.json", "QRD"], ["terms-review/cc-1.json", "TR"], ["requirements-review/review-1.json", "RR"],
    ["update-check/cc-1.json", "UC"], ["verdict-1/verdict.json", "V1"], ["decision-10/analysis.json", "D10"], ["decision-2/question.json", "D2"],
    ["questions.json", "Q"], ["terms.json", "T"], ["issue-before.json", "IB"], ["issue.json", "I"], ["cited-issues.md", "CI"],
    ["suite-2.log", "S2L"], ["suite-1.log", "S1L"], ["suite-1.json", "S1J"], ["suite-1-counts.json", "S1C"], ["suite-2.json", "S2J"],
    ["invalid-replies/codex-2.json", "IR2"], ["invalid-replies/claude-1.json", "IR1"],
    ["conversation.md", "excluded"], ["amendment/draft.json", "excluded"], ["usage.jsonl", "excluded"], ["checkpoint.json", "excluded"], ["baseline.json", "excluded"],
    ["parked.json", "excluded"], ["plan.md", "excluded"], ["figures/a.svg", "excluded"], ["work-review-1/tree.json", "excluded"],
  ] as const) put(rel, text);
  const json = (p: string, text: string) => ({ path: p, format: "json" as const, text });
  assert.deepEqual(await run(store.readRecordSources()), [
    { path: "reviewer-feedback.md", format: "text", text: "F" },
    json("issue-log.json", "L-plan"), json("update-log.json", "L-update"), json("questions-log.json", "L-q"), json("question-reading-log.json", "L-qr"), json("terms-log.json", "L-t"),
    json("requirements-log.json", "L-r"), json("decision-log.json", "L-d"), json("verdict-log.json", "L-v"),
    json("planning-1/cc-0.json", "P1C"), json("planning-1/review-1.json", "P1R"), json("planning-2/cc-0.json", "P2"),
    json("question-review/round-1.json", "QR"), json("question-reading/review-1.json", "QRD"), json("terms-review/cc-1.json", "TR"), json("requirements-review/review-1.json", "RR"),
    json("update-check/cc-1.json", "UC"), json("verdict-1/verdict.json", "V1"), json("decision-2/question.json", "D2"), json("decision-10/analysis.json", "D10"),
    json("questions.json", "Q"), json("terms.json", "T"), json("issue-before.json", "IB"), json("issue.json", "I"), { path: "cited-issues.md", format: "text", text: "CI" },
    { path: "suite-1.log", format: "text", text: "S1L" }, { path: "suite-2.log", format: "text", text: "S2L" },
    json("suite-1.json", "S1J"), json("suite-1-counts.json", "S1C"), json("suite-2.json", "S2J"),
    json("invalid-replies/claude-1.json", "IR1"), json("invalid-replies/codex-2.json", "IR2"),
    { path: "user-decisions.md", format: "text", text: "UD" },
  ]);
});

test("appendDecisionRecord appends the record to user-decisions.md alone, and appendDecision still writes both", async () => {
  const store = await storeOf(tempRepo());
  await run(store.init("task"));
  const read = (name: string) => (fs.existsSync(path.join(store.dir, name)) ? fs.readFileSync(path.join(store.dir, name), "utf8") : "");
  const before = read("conversation.md");
  await run(store.appendDecisionRecord({ subject: "the subject", id: null, decision: "only the record", phase: 1, round: 1 }));
  assert.ok(read("user-decisions.md").includes("Decision: only the record"));
  assert.equal(read("conversation.md"), before);
  await run(store.appendDecision({ subject: "the subject", id: null, decision: "both halves", phase: 1, round: 1 }));
  assert.ok(read("user-decisions.md").includes("Decision: both halves"));
  assert.ok(read("conversation.md").includes("both halves"));
});

test("readConversation reads conversation.md, and \"\" where it is absent", async () => {
  const store = await storeOf(tempRepo());
  assert.equal(await run(store.readConversation()), "");
  await run(store.init("task"));
  await run(store.converse("a line\n\n"));
  assert.equal(await run(store.readConversation()), fs.readFileSync(path.join(store.dir, "conversation.md"), "utf8"));
  assert.ok((await run(store.readConversation())).includes("a line"));
});
