import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { excluded, exclusionPaths, ignoredFrom, ignoreQueryOf, stagingPathspecs } from "../src/snapshot.ts";
import { spawnSync } from "node:child_process";

const NONE: ReadonlySet<string> = new Set();

// Issue #269 (W7-R3-S33-1): the pathspecs stagingPathspecs gives, checked against git itself with no Store: git stages
// exactly the paths excluded leaves in.

const git = (dir: string, args: readonly string[], env: Record<string, string> = {}): string =>
  execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", env: { ...process.env, ...env } });

const repoWith = (committed: Record<string, string>, changed: Record<string, string>): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "interloq-s43-"));
  git(dir, ["init", "-q"]);
  const write = (name: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  };
  for (const [name, text] of Object.entries(committed)) write(name, text);
  if (Object.keys(committed).length > 0) {
    git(dir, ["add", "-A"]);
    git(dir, ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "base"]);
  }
  for (const [name, text] of Object.entries(changed)) write(name, text);
  return dir;
};

/** The paths git stages over a copy of the repository's index with stagingPathspecs, less those it already held unchanged. */
const staged = (dir: string, ignorePaths: readonly string[], ignored: ReadonlySet<string> = NONE): ReadonlySet<string> => {
  const gitDir = path.resolve(dir, git(dir, ["rev-parse", "--git-dir"]).trim());
  const index = path.join(gitDir, "index");
  const temporary = path.join(gitDir, "s43-index");
  const specs = path.join(gitDir, "s43-pathspecs");
  if (fs.existsSync(index)) fs.copyFileSync(index, temporary);
  fs.writeFileSync(specs, stagingPathspecs(ignorePaths, ignored).map((p) => p + "\0").join(""));
  const env = { GIT_INDEX_FILE: temporary };
  git(dir, ["add", "-A", `--pathspec-from-file=${specs}`, "--pathspec-file-nul"], env);
  const before = fs.existsSync(index) ? git(dir, ["ls-files", "-s", "-z"]).split("\0").filter((l) => l !== "") : [];
  const after = git(dir, ["ls-files", "-s", "-z"], env).split("\0").filter((l) => l !== "");
  const kept = new Set(before);
  return new Set(after.filter((l) => !kept.has(l)).map((l) => l.slice(l.indexOf("\t") + 1)));
};

test("S43: git stages the edits and untracked files excluded leaves in, and accepts non-canonical entries", () => {
  const ignorePaths = ["", ".", "./a.txt", "../x", "scratch/"];
  const dir = repoWith({ "a.txt": "a\n" }, { "a.txt": "a\nedited\n", "b.txt": "b\n", "scratch/s.txt": "s\n", "plan-review/runs/r/x.json": "{}\n" });
  const added = staged(dir, ignorePaths);
  assert.deepEqual([...added].sort(), ["a.txt", "b.txt"]);
  for (const p of ["a.txt", "b.txt", "scratch/s.txt", "plan-review/runs/r/x.json"]) assert.equal(added.has(p), !excluded(p, ignorePaths), p);
});

test("S43: an ignorePaths entry holding a NUL character hides no project change", () => {
  const dir = repoWith({ "a.txt": "a\n" }, { "a.txt": "a\nedited\n", "b.txt": "b\n" });
  assert.deepEqual([...staged(dir, ["unused\u0000:(exclude,literal)."])].sort(), ["a.txt", "b.txt"]);
});

test("S43: a root file named plan-review is staged, and nothing below a directory plan-review/", () => {
  const file = repoWith({ "plan-review": "p\n" }, { "plan-review": "p\nedited\n" });
  assert.deepEqual([...staged(file, [])], ["plan-review"]);
  const directory = repoWith({}, { "plan-review/r.json": "{}\n", "a.txt": "a\n" });
  assert.deepEqual([...staged(directory, [])], ["a.txt"]);
});

test("S43: a root file named exactly scratch is not staged under ignorePaths scratch/", () => {
  const ignorePaths = ["scratch/"];
  const dir = repoWith({ scratch: "s\n", "a.txt": "a\n" }, { scratch: "s\nedited\n", "a.txt": "a\nedited\n" });
  const added = staged(dir, ignorePaths);
  assert.deepEqual([...added].sort(), ["a.txt"]);
  assert.equal(added.has("scratch"), false);
  for (const p of ["a.txt", "scratch"]) assert.equal(added.has(p), !excluded(p, ignorePaths), p);
});

// Issue #271: git refuses `git add` with an exclusion naming a path it ignores; the paths git ignores, by its own
// `check-ignore --no-index`, get none, and git stages nothing below them but changes to files it tracks there.
const ignoredBy = (dir: string, ignorePaths: readonly string[]): ReadonlySet<string> => {
  const input = exclusionPaths(ignorePaths).map((p) => p + "\0").join("");
  try {
    return new Set(execFileSync("git", ["-C", dir, "check-ignore", "--no-index", "-z", "--stdin"], { encoding: "utf8", input }).split("\0").filter((p) => p !== ""));
  } catch {
    return NONE;
  }
};

test("#271: git stages with the records directory and an ignorePaths entry both ignored by .gitignore", () => {
  const ignorePaths = ["scratch/", "notes.md"];
  const dir = repoWith(
    { ".gitignore": "plan-review/\nscratch/\n", "a.txt": "a\n", "notes.md": "n\n" },
    { "a.txt": "a\nedited\n", "notes.md": "n\nedited\n", "plan-review/runs/r/x.json": "{}\n", "scratch/s.txt": "s\n" },
  );
  const ignored = ignoredBy(dir, ignorePaths);
  assert.deepEqual([...ignored].sort(), ["plan-review", "scratch"]);
  assert.deepEqual([...staged(dir, ignorePaths, ignored)].sort(), ["a.txt"]);
});

// W2-R3-1 of work review 2 of the run of 2 Dec 2026 of issue #267: check-ignore refuses every pathspec magic (exit 128),
// and read `:plan-review` as `plan-review`; ignoreQueryOf's names are read literally.
test("ignore query: check-ignore over ignoreQueryOf's names reads colon-prefixed names literally", () => {
  const dir = repoWith({ ".gitignore": "plan-review/\n:ignored\n", "a.txt": "a\n" }, { "plan-review/x.json": "{}\n" });
  const query = ignoreQueryOf(["plan-review", ":(glob)foo", ":(literal)foo", ":plan-review", ":ignored"]);
  const result = spawnSync("git", ["-C", dir, "check-ignore", "--no-index", "-z", "--stdin"], { encoding: "utf8", input: query.names.map((n) => n + "\0").join("") });
  assert.ok(result.status === 0 || result.status === 1, `exit ${result.status}: ${result.stderr}`);
  const reported = result.stdout.split("\0").filter((p) => p !== "");
  assert.deepEqual([...ignoredFrom(query, reported)].sort(), [":ignored", "plan-review"]);
});
