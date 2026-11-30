import assert from "node:assert/strict";
import { test } from "node:test";
import { type Change, compareSnapshots, decodeStatusV2, excluded, excludedIndexPaths, renderChange, type Snapshot, type SnapshotEntry, type StatusRecord } from "../src/snapshot.ts";

// Decision Q1 (plan-review/requirements.md) and findings 1, 2 and 26 of docs/functional-design-review.md.

const H = "78981922613b2afb6025042ff6bd878ac1994e85";
const Z = "0000000000000000000000000000000000000000";
const nul = (...entries: string[]): string => entries.map((e) => e + "\0").join("");

test("decodeStatusV2 decodes changed, renamed, unmerged and untracked records; raw names with tabs, quotes and newlines", () => {
  const text = nul(
    `2 R. N... 100644 100644 100644 ${H} ${H} R100 renamed.txt`, "a.txt",
    `1 AM N... 000000 100644 100644 ${Z} ${H} staged.txt`,
    `1 .M N... 100644 100644 100644 ${H} ${H} tab\there.txt`,
    `u UU N... 100644 100644 100644 100644 ${H} ${H} ${H} conflict.txt`,
    "? dangling",
    '? q"uote.txt',
    "? line\nbreak.txt",
  );
  const records = decodeStatusV2(text);
  assert.deepEqual(records, [
    { kind: "renamed", xy: "R.", sub: "N...", mH: "100644", mI: "100644", mW: "100644", hH: H, hI: H, score: "R100", path: "renamed.txt", origPath: "a.txt" },
    { kind: "changed", xy: "AM", sub: "N...", mH: "000000", mI: "100644", mW: "100644", hH: Z, hI: H, path: "staged.txt" },
    { kind: "changed", xy: ".M", sub: "N...", mH: "100644", mI: "100644", mW: "100644", hH: H, hI: H, path: "tab\there.txt" },
    { kind: "unmerged", xy: "UU", sub: "N...", path: "conflict.txt" },
    { kind: "untracked", path: "dangling" },
    { kind: "untracked", path: 'q"uote.txt' },
    { kind: "untracked", path: "line\nbreak.txt" },
  ] satisfies StatusRecord[]);
});

test("decodeStatusV2 is total: ignored entries, headers and unknown kinds are skipped, empty input gives no record", () => {
  assert.deepEqual(decodeStatusV2(""), []);
  assert.deepEqual(decodeStatusV2(nul("! ignored.txt", "# branch.oid abc", "x something else", "? kept.txt")), [{ kind: "untracked", path: "kept.txt" }]);
});

const entry = (record: StatusRecord, content: SnapshotEntry["content"]): SnapshotEntry => ({ record, content });
const untracked = (path: string): StatusRecord => ({ kind: "untracked", path });
const changed = (path: string, xy = ".M"): StatusRecord => ({ kind: "changed", xy, sub: "N...", mH: "100644", mI: "100644", mW: "100644", hH: H, hI: H, path });
const snapshot = (...entries: [string, SnapshotEntry][]): Snapshot => ({ entries: new Map(entries) });
const kinds = (changes: readonly Change[]): string[] => changes.map((c) => `${c.kind} ${c.path}`);

test("compareSnapshots: identical snapshots have no change; added, removed, status, type and content changes are told apart", () => {
  const file = entry(untracked("f"), { type: "file", hash: "h1" });
  const same = snapshot(["f", file], ["g", entry(changed("g"), { type: "file", hash: "h2" })]);
  assert.deepEqual(compareSnapshots(same, same), []);
  assert.deepEqual(kinds(compareSnapshots(snapshot(), snapshot(["f", file]))), ["added f"]);
  assert.deepEqual(kinds(compareSnapshots(snapshot(["f", file]), snapshot())), ["removed f"]);
  assert.deepEqual(kinds(compareSnapshots(snapshot(["g", entry(changed("g", ".M"), { type: "file", hash: "h" })]), snapshot(["g", entry(changed("g", "M."), { type: "file", hash: "h" })]))), ["status_changed g"]);
  assert.deepEqual(kinds(compareSnapshots(snapshot(["f", file]), snapshot(["f", entry(untracked("f"), { type: "file", hash: "h9" })]))), ["content_changed f"]);
  assert.deepEqual(kinds(compareSnapshots(snapshot(["f", file]), snapshot(["f", entry(untracked("f"), { type: "link", target: "t" })]))), ["type_changed f"]);
  assert.deepEqual(kinds(compareSnapshots(snapshot(["l", entry(untracked("l"), { type: "link", target: "t1" })]), snapshot(["l", entry(untracked("l"), { type: "link", target: "t2" })]))), ["content_changed l"]);
});

test("compareSnapshots: a regular file whose bytes spell a link is not a link, and the result is in path order whatever the map order", () => {
  const asFile = snapshot(["l", entry(untracked("l"), { type: "file", hash: "link:target.txt" })]);
  const asLink = snapshot(["l", entry(untracked("l"), { type: "link", target: "target.txt" })]);
  assert.deepEqual(kinds(compareSnapshots(asLink, asFile)), ["type_changed l"]);
  assert.deepEqual(kinds(compareSnapshots(asFile, asLink)), ["type_changed l"]);
  const a = entry(untracked("a"), { type: "file", hash: "1" });
  const b = entry(untracked("b"), { type: "file", hash: "1" });
  assert.deepEqual(kinds(compareSnapshots(snapshot(), snapshot(["b", b], ["a", a]))), ["added a", "added b"]);
  assert.deepEqual(compareSnapshots(snapshot(["b", b], ["a", a]), snapshot(["a", a], ["b", b])), []);
});

test("renderChange names the kind and the path, and from/to where they exist", () => {
  assert.match(renderChange({ kind: "added", path: "new.txt" }), /new\.txt/);
  assert.match(renderChange({ kind: "type_changed", path: "l", from: "link", to: "file" }), /l.*link.*file/);
  assert.notEqual(renderChange({ kind: "removed", path: "x" }), renderChange({ kind: "added", path: "x" }));
});

test("excluded: plan-review/ always; ignorePaths as a path or a directory prefix, respecting the boundary", () => {
  assert.equal(excluded("plan-review/plan.md", []), true);
  assert.equal(excluded("plan-review", []), false);
  assert.equal(excluded("a", ["a"]), true);
  assert.equal(excluded("a/b", ["a"]), true);
  assert.equal(excluded("ab/c", ["a"]), false);
  assert.equal(excluded("a/b", ["a/"]), true);
  assert.equal(excluded("b", ["a"]), false);
});

// Plan step 2.3 (P4-R1-1): the paths removed from a work-review tree are exactly those `excluded` selects,
// taken literally: an ignorePaths entry with pattern characters is never a Git pattern.
test("excludedIndexPaths selects plan-review/ and the ignorePaths entries literally", () => {
  const paths = ["a.txt", "plan-review/plan.md", "src/run.ts", "src/review.ts", "src/[rs]*.ts", "docs/x?.md", "docs/xa.md", ".devcontainer/claude.json", "vendor/lib/a.js"];
  assert.deepEqual(excludedIndexPaths(paths, ["src/[rs]*.ts", "docs/x?.md", ".devcontainer/claude.json", "vendor/"]), [
    "plan-review/plan.md",
    "src/[rs]*.ts",
    "docs/x?.md",
    ".devcontainer/claude.json",
    "vendor/lib/a.js",
  ]);
});

// Issue #26 (S19): the records guard of a read-only call replays the program's own writes since its baseline.
import { compareJournaled } from "../src/snapshot.ts";

test("compareJournaled: the program's own writes are accepted when each preimage is the state before it", () => {
  const baseline = new Map([["conversation.md", "file:a"], ["plan.md", "file:p"]]);
  const writes = [
    { path: "conversation.md", before: "file:a", after: "file:b" },
    { path: "conversation.md", before: "file:b", after: "file:c" },
    { path: "decision-1", before: null, after: "directory" },
  ];
  const current = new Map([["conversation.md", "file:c"], ["plan.md", "file:p"], ["decision-1", "directory"]]);
  assert.deepEqual(compareJournaled(baseline, writes, current), []);
});

test("compareJournaled: an external edit before a program write is a preimage mismatch", () => {
  const baseline = new Map([["conversation.md", "file:a"]]);
  const writes = [{ path: "conversation.md", before: "file:x", after: "file:y" }];
  assert.deepEqual(compareJournaled(baseline, writes, new Map([["conversation.md", "file:y"]])), [{ kind: "content_changed", path: "conversation.md" }]);
});

test("compareJournaled: an edit after the last program write, or of a path the program did not write, is reported", () => {
  const baseline = new Map([["conversation.md", "file:a"], ["plan.md", "file:p"]]);
  const writes = [{ path: "conversation.md", before: "file:a", after: "file:b" }];
  assert.deepEqual(compareJournaled(baseline, writes, new Map([["conversation.md", "file:z"], ["plan.md", "file:p"]])), [{ kind: "content_changed", path: "conversation.md" }]);
  assert.deepEqual(compareJournaled(baseline, writes, new Map([["conversation.md", "file:b"]])), [{ kind: "removed", path: "plan.md" }]);
  assert.deepEqual(compareJournaled(baseline, [], new Map([...baseline, ["notes.md", "file:n"]])), [{ kind: "added", path: "notes.md" }]);
});

// Issue #269 (W7-R3-S33-1): the pathspecs a work-review tree stages with leave out what `excluded` selects.
import fc from "fast-check";
import { exclusionPaths, stagingPathspecs } from "../src/snapshot.ts";

const RECORDS = ":(exclude,literal)plan-review/";
const NON_CANONICAL = ["", ".", "./a", "/a", "a//b", "../a", "a/./b"];
const NONE: ReadonlySet<string> = new Set();

test("S43: stagingPathspecs gives the records directory's exclusion and one per canonical ignorePaths entry, in order", () => {
  assert.deepEqual(stagingPathspecs([], NONE), [".", RECORDS]);
  assert.deepEqual(stagingPathspecs(["scratch/", ".devcontainer/claude.json", "a*b"], NONE), [
    ".",
    RECORDS,
    ":(exclude,literal)scratch",
    ":(exclude,literal).devcontainer/claude.json",
    ":(exclude,literal)a*b",
  ]);
  assert.deepEqual(stagingPathspecs(NON_CANONICAL, NONE), [".", RECORDS]);
  assert.deepEqual(stagingPathspecs(["unused\u0000:(exclude,literal)."], NONE), [".", RECORDS]);
});

const segment = fc.stringMatching(/^[A-Za-z0-9_*?[\]-][A-Za-z0-9_.*?[\]-]{0,5}$/).filter((s) => s !== "." && s !== "..");
const canonical = fc.array(segment, { minLength: 1, maxLength: 3 }).map((xs) => xs.join("/"));
const configured = fc.tuple(canonical, fc.boolean()).map(([p, slash]) => (slash ? `${p}/` : p));
const suffix = fc.array(segment, { minLength: 1, maxLength: 3 }).map((xs) => xs.join("/"));
const nonCanonical = fc.oneof(
  fc.constantFrom(...NON_CANONICAL),
  canonical.map((p) => `/${p}`),
  canonical.map((p) => `./${p}`),
  canonical.map((p) => `${p}//x`),
  canonical.map((p) => `${p}/./x`),
  canonical.map((p) => `../${p}`),
  canonical.map((p) => `${p}\u0000x`),
);

test("S43: every exclusion stagingPathspecs gives covers what excluded selects, the records directory's descendants alone", () => {
  fc.assert(
    fc.property(fc.array(configured, { maxLength: 4 }), suffix, (ignorePaths, x) => {
      const specs = stagingPathspecs(ignorePaths, NONE);
      assert.equal(specs[0], ".");
      assert.equal(specs.length, 2 + ignorePaths.length);
      specs.slice(1).forEach((spec, i) => {
        assert.ok(spec.startsWith(":(exclude,literal)"), spec);
        const p = spec.slice(":(exclude,literal)".length);
        if (i === 0) assert.equal(p, "plan-review/");
        else assert.equal(excluded(p, ignorePaths), true, p);
        const prefix = p.endsWith("/") ? p.slice(0, -1) : p;
        assert.equal(excluded(`${prefix}/${x}`, ignorePaths), true, `${prefix}/${x}`);
      });
      if (!ignorePaths.some((p) => p.replace(/\/$/, "") === "plan-review")) assert.equal(excluded("plan-review", ignorePaths), false);
    }),
    { numRuns: 300 },
  );
});

test("S43: stagingPathspecs gives an exclusion for exactly the canonical entries, in order", () => {
  fc.assert(
    fc.property(fc.array(fc.oneof(configured.map((p) => ({ p, ok: true })), nonCanonical.map((p) => ({ p, ok: false }))), { maxLength: 6 }), (entries) => {
      const expected = entries.filter((e) => e.ok).map((e) => `:(exclude,literal)${e.p.replace(/\/$/, "")}`);
      assert.deepEqual(stagingPathspecs(entries.map((e) => e.p), NONE), [".", RECORDS, ...expected]);
    }),
    { numRuns: 300 },
  );
});

// Issue #271: git refuses an add whose exclusion names a path it ignores, so a path git ignores gets no exclusion.
test("#271: exclusionPaths names the records directory and each canonical ignorePaths entry, its trailing slash dropped", () => {
  assert.deepEqual(exclusionPaths([]), ["plan-review"]);
  assert.deepEqual(exclusionPaths(["scratch/", ".devcontainer/claude.json", ...NON_CANONICAL]), ["plan-review", "scratch", ".devcontainer/claude.json"]);
});

test("#271: stagingPathspecs gives no exclusion for a path git ignores", () => {
  assert.deepEqual(stagingPathspecs(["scratch/", ".devcontainer/claude.json"], new Set(["plan-review", "scratch"])), [".", ":(exclude,literal).devcontainer/claude.json"]);
});

test("#271: stagingPathspecs excludes exactly the exclusion paths git does not ignore, in order", () => {
  fc.assert(
    fc.property(fc.array(fc.oneof(configured, nonCanonical), { maxLength: 6 }), fc.array(fc.boolean(), { maxLength: 8 }), (ignorePaths, picks) => {
      const paths = exclusionPaths(ignorePaths);
      const ignored = new Set(paths.filter((_, i) => picks[i] === true));
      const expected = paths.flatMap((p, i) => (ignored.has(p) ? [] : [i === 0 ? RECORDS : `:(exclude,literal)${p}`]));
      assert.deepEqual(stagingPathspecs(ignorePaths, ignored), [".", ...expected]);
    }),
    { numRuns: 300 },
  );
});
