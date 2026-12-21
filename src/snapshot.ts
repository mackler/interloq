// The project snapshot (decision Q1 of the functional design review): the working tree and the index per
// path, as git's porcelain v2 records plus the content of each listed working-tree entry. Pure: the store
// runs git and reads the files; this module decodes, compares and renders. Findings 1, 2, 26.

/** One record of `git status --porcelain=v2 -z`. Fields as git names them; paths are raw (never quoted). */
export type StatusRecord =
  | Readonly<{ kind: "changed"; xy: string; sub: string; mH: string; mI: string; mW: string; hH: string; hI: string; path: string }>
  | Readonly<{ kind: "renamed"; xy: string; sub: string; mH: string; mI: string; mW: string; hH: string; hI: string; score: string; path: string; origPath: string }>
  | Readonly<{ kind: "unmerged"; xy: string; sub: string; path: string }>
  | Readonly<{ kind: "untracked"; path: string }>;

/** What is at a path in the working tree. A link is the link itself, never its target's content. */
export type WorkingTreeEntry =
  | Readonly<{ type: "file"; hash: string }>
  | Readonly<{ type: "link"; target: string }>
  | Readonly<{ type: "directory" }>
  | Readonly<{ type: "missing" }>;

export type SnapshotEntry = Readonly<{ record: StatusRecord; content: WorkingTreeEntry }>;
export type Snapshot = Readonly<{ entries: ReadonlyMap<string, SnapshotEntry> }>;

export type Change = Readonly<{ kind: "added" | "removed" | "content_changed" | "type_changed" | "status_changed"; path: string; from?: string; to?: string }>;

// The record formats of porcelain v2 (git-status(1)). With -z every entry ends with NUL and a rename or copy
// entry is followed by the original path as its own entry. A path is the rest of the entry: it may contain
// spaces and newlines, hence the `s` flag.
const CHANGED = /^1 (\S\S) (\S+) (\S+) (\S+) (\S+) (\S+) (\S+) (.*)$/s;
const RENAMED = /^2 (\S\S) (\S+) (\S+) (\S+) (\S+) (\S+) (\S+) (\S+) (.*)$/s;
const UNMERGED = /^u (\S\S) (\S+) \S+ \S+ \S+ \S+ \S+ \S+ \S+ (.*)$/s;
const UNTRACKED = /^\? (.*)$/s;

/** The records of the NUL-delimited porcelain v2 output. Total: entries of other kinds are skipped. */
export const decodeStatusV2 = (nulText: string): readonly StatusRecord[] => {
  const entries = nulText.split("\0").filter((e) => e !== "");
  const records: StatusRecord[] = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    let m: RegExpMatchArray | null;
    if ((m = CHANGED.exec(entry)) !== null) {
      records.push({ kind: "changed", xy: m[1], sub: m[2], mH: m[3], mI: m[4], mW: m[5], hH: m[6], hI: m[7], path: m[8] });
    } else if ((m = RENAMED.exec(entry)) !== null) {
      records.push({ kind: "renamed", xy: m[1], sub: m[2], mH: m[3], mI: m[4], mW: m[5], hH: m[6], hI: m[7], score: m[8], path: m[9], origPath: entries[++i] ?? "" });
    } else if ((m = UNMERGED.exec(entry)) !== null) {
      records.push({ kind: "unmerged", xy: m[1], sub: m[2], path: m[3] });
    } else if ((m = UNTRACKED.exec(entry)) !== null) {
      records.push({ kind: "untracked", path: m[1] });
    }
  }
  return records;
};

const statusOf = (record: StatusRecord): string => (record.kind === "untracked" ? "??" : `${record.kind}:${record.xy}`);
const contentKey = (content: WorkingTreeEntry): string => (content.type === "file" ? content.hash : content.type === "link" ? content.target : "");

/** The differences between two snapshots, one per path, in path order. Empty means no change. */
export const compareSnapshots = (before: Snapshot, after: Snapshot): readonly Change[] => {
  const paths = [...new Set([...before.entries.keys(), ...after.entries.keys()])].sort();
  const changes: Change[] = [];
  for (const path of paths) {
    const b = before.entries.get(path);
    const a = after.entries.get(path);
    if (b === undefined) changes.push({ kind: "added", path });
    else if (a === undefined) changes.push({ kind: "removed", path });
    else if (statusOf(b.record) !== statusOf(a.record)) changes.push({ kind: "status_changed", path, from: statusOf(b.record), to: statusOf(a.record) });
    else if (b.content.type !== a.content.type) changes.push({ kind: "type_changed", path, from: b.content.type, to: a.content.type });
    else if (contentKey(b.content) !== contentKey(a.content)) changes.push({ kind: "content_changed", path });
  }
  return changes;
};

export const renderChange = (change: Change): string =>
  `${change.kind.replace("_", " ")}: ${change.path}${change.from !== undefined || change.to !== undefined ? ` (${change.from ?? "?"} -> ${change.to ?? "?"})` : ""}`;

/** An ignorePaths entry as the path it names, its trailing slash dropped: the one reading `excluded` and `stagingPathspecs` share. */
const prefixOf = (p: string): string => (p.endsWith("/") ? p.slice(0, -1) : p);

/** Paths the change detection does not observe: the program's own records and the configured ignorePaths. */
export const excluded = (path: string, ignorePaths: readonly string[]): boolean =>
  path.startsWith("plan-review/") ||
  ignorePaths.some((p) => {
    const prefix = prefixOf(p);
    return path === prefix || path.startsWith(`${prefix}/`);
  });

/** An ignorePaths entry is canonical where it can name a path git lists: no NUL, and every segment non-empty and neither . nor .. */
const canonicalPrefix = (prefix: string): boolean => prefix !== "" && !prefix.includes("\0") && prefix.split("/").every((s) => s !== "" && s !== "." && s !== "..");

/** The records directory, and the canonical ignorePaths entries as the paths they name (issue #271). */
const RECORDS_DIR = "plan-review";
const configuredExclusions = (ignorePaths: readonly string[]): readonly string[] => ignorePaths.map(prefixOf).filter(canonicalPrefix);

/**
 * Issue #269 (W7-R3-S33-1): the pathspecs a work-review tree stages with, so that git never reads a path `excluded`
 * selects: `.`, the records directory's contents (`plan-review/`, its trailing slash keeping a root file of that name),
 * and each canonical ignorePaths entry, its trailing slash dropped, so the path and everything below it. `literal` keeps
 * a glob character from being read as a pattern. An entry that is not canonical matches no path git lists, so it gets no
 * exclusion, which git would otherwise normalize (`.`, `./a`), refuse (`../a`) or, with a NUL, split into pathspecs.
 * A path in `noExclusion` gets none, for either of two reasons: git ignores it, and git refuses an add whose exclusion
 * names a path it ignores (issue #271); or it lies beyond a symbolic link, which git lists no path beyond and refuses in
 * an exclusion (W1-R4-1 of the run of 2 Dec 2026 of issue #267), or beneath a tracked submodule (a gitlink), since git
 * refuses any pathspec inside one (W4-R1-1 of work review 4 of the run of 20 Dec 2026 of issue #267).
 */
export const stagingPathspecs = (ignorePaths: readonly string[], noExclusion: ReadonlySet<string>): readonly string[] => [
  ".",
  ...(noExclusion.has(RECORDS_DIR) ? [] : [`:(exclude,literal)${RECORDS_DIR}/`]),
  ...configuredExclusions(ignorePaths).filter((p) => !noExclusion.has(p)).map((p) => `:(exclude,literal)${p}`),
];

/** A path's proper ancestors, shortest first: `a` and `a/b` for `a/b/c`, none for a path of one segment. */
export const ancestorsOf = (path: string): readonly string[] => {
  const segments = path.split("/");
  return segments.slice(0, -1).map((_, i) => segments.slice(0, i + 1).join("/"));
};

/**
 * W1-R4-1 (the run of 2 Dec 2026 of issue #267): the paths none of whose proper ancestors is in `links`, in their given
 * order. Git lists no path beyond a symbolic link and refuses one in `check-ignore` and in an exclusion pathspec, so an
 * exclusion beyond a link excludes nothing and is left out.
 */
export const reachableExclusions = (paths: readonly string[], links: ReadonlySet<string>): readonly string[] =>
  paths.filter((p) => !ancestorsOf(p).some((a) => links.has(a)));

/**
 * W4-R1-1 (work review 4 of the run of 20 Dec 2026 of issue #267): the paths of the gitlinks (mode 160000, a submodule,
 * populated or not) among the NUL-separated records of `git ls-files -s -z`, each `<mode> <object> <stage>\t<path>`.
 */
export const gitlinksOf = (stageListing: string): ReadonlySet<string> =>
  new Set(
    stageListing
      .split("\0")
      .filter((record) => record.startsWith("160000 "))
      .map((record) => record.slice(record.indexOf("\t") + 1)),
  );

/**
 * Issue #271: the paths stagingPathspecs may exclude, the records directory first, which the Store asks git whether it
 * ignores (`check-ignore --no-index`). Git refuses an add whose exclusion names a path it ignores, so such a path gets
 * none: `git add -A` stages no untracked file below it anyway, and the files git tracks there are removed afterward.
 * W2-R3-1: a canonical entry may begin with a colon, so the Store queries these through `ignoreQueryOf`.
 */
export const exclusionPaths = (ignorePaths: readonly string[]): readonly string[] => [RECORDS_DIR, ...configuredExclusions(ignorePaths)];

/**
 * W2-R3-1 (work review 2 of the run of 2 Dec 2026 of issue #267): the names `check-ignore` is given for exclusion paths,
 * and the map from each name git may print back to its path. `check-ignore` reads its input as pathspecs and refuses
 * every magic, `literal` included, so a colon-prefixed ignorePaths entry (`:(glob)foo`, `:plan-review`) failed the
 * query or named another path. A name beginning `./` carries no magic; git, run on 2 Dec 2026, read `./:(glob)foo` as
 * the file `:(glob)foo` and printed each name as given, `./<path>`. The normalized form `<path>` is mapped too.
 */
export type IgnoreQuery = Readonly<{ names: readonly string[]; pathOf: ReadonlyMap<string, string> }>;

export const ignoreQueryOf = (paths: readonly string[]): IgnoreQuery => {
  const names = paths.map((p) => `./${p}`);
  return { names, pathOf: new Map(paths.flatMap((p, i): [string, string][] => [[names[i]!, p], [p, p]])) };
};

/** The exclusion paths whose name git reported ignored; a name the query does not know is not counted. */
export const ignoredFrom = (query: IgnoreQuery, reported: readonly string[]): ReadonlySet<string> =>
  new Set(reported.flatMap((name) => {
    const p = query.pathOf.get(name);
    return p === undefined ? [] : [p];
  }));

/** The paths of an index listing that a work-review tree leaves out: those `excluded` selects, taken literally (plan 2.3). */
export const excludedIndexPaths = (paths: readonly string[], ignorePaths: readonly string[]): readonly string[] => paths.filter((p) => excluded(p, ignorePaths));

/** The records under plan-review/ that a read-only call is checked with: each guarded path and what is there ("file:<hash>", "directory", "link:<target>"). */
export type RecordsSnapshot = ReadonlyMap<string, string>;
/** The differences between two records snapshots, in path order. */
export const compareRecords = (before: RecordsSnapshot, after: RecordsSnapshot): readonly Change[] =>
  [...new Set([...before.keys(), ...after.keys()])].sort().flatMap((path): Change[] => {
    const b = before.get(path);
    const a = after.get(path);
    if (b === a) return [];
    if (b === undefined) return [{ kind: "added", path }];
    if (a === undefined) return [{ kind: "removed", path }];
    return [{ kind: "content_changed", path }];
  });

/**
 * One write of the program to a guarded record (issue #26): the path's entry immediately before the write and the one it
 * left, in the form of a RecordsSnapshot ("file:<hash>", "directory", "link:<target>"), null for an absent path.
 */
export type OwnWrite = Readonly<{ path: string; before: string | null; after: string | null }>;

/**
 * The differences between a records baseline and the current records that the program's own writes since the baseline
 * do not account for. Per path, the writes are replayed in order from the baseline's entry: each write's preimage must be
 * the state before it, and the current entry must be the last write's result, or the baseline's for a path not written.
 */
export const compareJournaled = (baseline: RecordsSnapshot, writes: readonly OwnWrite[], current: RecordsSnapshot): readonly Change[] =>
  [...new Set([...baseline.keys(), ...current.keys(), ...writes.map((w) => w.path)])].sort().flatMap((path): Change[] => {
    const replayed = writes
      .filter((w) => w.path === path)
      .reduce<Readonly<{ state: string | null; broken: boolean }>>((acc, w) => (acc.broken || w.before !== acc.state ? { state: acc.state, broken: true } : { state: w.after, broken: false }), { state: baseline.get(path) ?? null, broken: false });
    const now = current.get(path) ?? null;
    if (replayed.broken) return [{ kind: "content_changed", path }];
    if (now === replayed.state) return [];
    if (replayed.state === null) return [{ kind: "added", path }];
    if (now === null) return [{ kind: "removed", path }];
    return [{ kind: "content_changed", path }];
  });

/**
 * Issue #278: the temporary name of a record Interloq writes and renames into place: `<file>.tmp-<pid>-<n>`, the
 * process id and a per-store counter. The Store builds the name here and the halt recognizes it here, so both agree.
 */
export const temporaryNameOf = (file: string, pid: number, n: number): string => `${file}.tmp-${pid}-${n}`;
/** The ending of a name `temporaryNameOf` builds. */
export const OWN_TEMPORARY_PATTERN = /\.tmp-\d+-\d+$/u;
/** Whether a path is named like a temporary file of Interloq's own record writes. */
export const isOwnTemporary = (path: string): boolean => OWN_TEMPORARY_PATTERN.test(path);
