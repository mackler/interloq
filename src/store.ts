// The Store service on the platform services: the files in <project>/plan-review/ and the
// comparison of the project state (decoded and compared by src/snapshot.ts).
// API names: docs/effect-v4-api.md.

import { Cause, Clock, Effect, Exit, FileSystem, Layer, Option, Path, type PlatformError, Ref, Result, type Schema, Semaphore, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { createHash } from "node:crypto";
import { type Artifact, guardedRecord, implementationRootsOf, LOG_SUBJECTS, subjectDir, subjectOf, pathOf, RECORDS_DIR, recordsDirOf, reviewedFile, RUNS_DIR, type RunRoot, recordPath, type SubjectId, suffixedRoot } from "./artifacts.ts";
import { describe, FileSystemError, GitError } from "./errors.ts";
import { ExecOutcome, InPlaceCorrectionFile, ReportAmendmentFile, WorkReview, IssueBeforeFile, IssueFile, type LogEntry, PlanFile, type RecordedPlan, type UsageRecord } from "./schema.ts";
import type { PhaseTestFirst } from "./stepRecord.ts";
import { renderPlanMarkdown } from "./plan.ts";
import type { Platform } from "./platform.ts";
import { AnalysisFile, Baseline, ReviewedTreeFile, RoundFile, type RoundRecord, TermsFile, VerdictFile, AmendmentDraftFile, type CheckpointPoint, questionsFile, type WaitingNote, readLog, readQuestions, readUsage, serializeReply, VERSION } from "./records.ts";
import { renderDecision, renderFeedback, subjectHeading } from "./render.ts";
import { type ConversationEntry, type ProjectPath, type RawReplyKind, type RecordPath, type RecordSource, Store, type StoreError, type StoreShape, type WaitRecordKey } from "./services.ts";
import type { DecisionEvent } from "./reviewState.ts";
import type { CodeReviewRecord } from "./lateFindings.ts";
import { type CommitCheck, commitCheckOf, uncommittedPaths } from "./commitCheck.ts";
import { decodeStatusV2, excluded, type StatusRecord, ancestorsOf, excludedIndexPaths, exclusionPaths, gitlinksOf, ignoredFrom, ignoreQueryOf, reachableExclusions, stagingPathspecs, temporaryNameOf, compareJournaled, type OwnWrite, type RecordsSnapshot, type Snapshot, type WorkingTreeEntry } from "./snapshot.ts";
import { decodeText } from "./state.ts";
import { carriedPlan, type EarlierPlan, type EarlierRunRecords, latestQualifying, legacyEndingOf } from "./earlierPlan.ts";
import type { ItemId } from "./tracker.ts";
import type { CallFailure, LimitWait, LimitWaitBegan, RateLimitNotice, UsageLine } from "./usage.ts";
import { callFailedFields, callFailureOf } from "./callFailureRecord.ts";
import { type GitState, type MergeRefusal, PARK_NO_VERIFY, ParkRecordSchema } from "./park.ts";
import { parkedMergeRefusedText } from "./prompts.ts";
import { SuiteRecordSchema } from "./testCounts.ts";

/** A git command's exit code and what it printed (issue #271). */
type GitExit = Readonly<{ code: number; out: string; err: string }>;

/**
 * The store of one run of one project (issue #120): its records are under <project>/plan-review/<root>/, a root that
 * allocateRunRoot created. `ignorePaths` are the paths the change detection ignores (config).
 */
export const makeStore = (projectDir: string, root: RunRoot, ignorePaths: readonly string[]): Effect.Effect<StoreShape, never, Platform> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    const project = path.resolve(projectDir) as ProjectPath;
    const dir = recordsDirOf(project, root) as RecordPath;
    const at = (artifact: Artifact): string => path.join(dir, pathOf(artifact));
    const plan = at({ kind: "plan" }) as RecordPath;
    const questions = at({ kind: "questions" }) as RecordPath;
    const requirements = at({ kind: "requirements" }) as RecordPath;
    const decisionsFile = at({ kind: "decisions" });
    const feedbackFile = at({ kind: "feedback" });
    const conversationFile = at({ kind: "conversation" });
    const usageFile = at({ kind: "usage" });

    /** Every file-system call goes through here, so no PlatformError escapes. */
    const io = <A>(operation: string, file: string, effect: Effect.Effect<A, PlatformError.PlatformError>): Effect.Effect<A, FileSystemError> =>
      Effect.mapError(effect, (e) => new FileSystemError({ operation, path: file, message: e.message }));
    const exists = (file: string) => io("read", file, fs.exists(file));
    const readText = (file: string) => io("read", file, fs.readFileString(file));

    /**
     * The journal of the program's own writes to guarded records, each with its preimage (issue #26): the records guard of
     * a read-only call replays it, so that the program's writes during a retry's wait are accepted and an external change
     * before or after one of them is not. Every write helper below goes through `journaled`.
     */
    const journal = yield* Ref.make<readonly OwnWrite[]>([]);
    /** The path of a file relative to plan-review/ with "/" separators, when it is a guarded record; null otherwise. */
    const guardedPath = (file: string): string | null => {
      const relative = path.relative(dir, file).split(path.sep).join("/");
      return relative === "" || relative.startsWith("..") || path.isAbsolute(relative) || !guardedRecord(relative) ? null : relative;
    };
    /** A guarded path's entry as recordsSnapshot gives it; null when it is absent. */
    const entryOf = (relative: string): Effect.Effect<string | null, FileSystemError> =>
      inspect(path.relative(project, path.join(dir, relative))).pipe(
        Effect.map((entry) => (entry.type === "missing" ? null : entry.type === "file" ? `file:${entry.hash}` : entry.type === "link" ? `link:${entry.target}` : entry.type)),
      );
    /**
     * Issue #278: one gate between the Store's own writes and its records snapshots. A write unit (a journaled write, and
     * every temporary-then-rename sequence as a whole) takes one permit and runs uninterruptibly once it holds it; a records
     * read takes them all. So a snapshot sees each write of the Store's either not begun or finished and journaled, never
     * a temporary file or a rename whose journal entry is not yet recorded. A smaller request may overtake a pending larger
     * one (Semaphore's `take`), so a unit nested inside another never waits behind a pending read.
     */
    const recordsGate = yield* Semaphore.make(RECORD_WRITE_PERMITS);
    const ownWrite = <A, E, R>(write: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> => recordsGate.withPermits(1)(Effect.uninterruptible(write));
    const recordsRead = <A, E, R>(read: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> => recordsGate.withPermits(RECORD_WRITE_PERMITS)(read);
    /**
     * Issue #278: the journal's transactions one at a time, so each entry's preimage is the state the previous entry left;
     * `journaled` is a leaf (it never calls itself), so it never nests.
     */
    const journalLock = yield* Semaphore.make(1);
    /** Runs a write of `files`, and journals each guarded one it changed, with its entry before and after. */
    const journaled = <A, E>(files: readonly string[], write: Effect.Effect<A, E>): Effect.Effect<A, E | FileSystemError> => {
      const guarded = files.flatMap((file) => {
        const relative = guardedPath(file);
        return relative === null ? [] : [relative];
      });
      // Work review 1 of issue #278 (W1-R3-2-1): a write of no guarded file (usage.jsonl, invalid-replies/) is never in a
      // records snapshot or the journal, so it takes neither lock and never waits behind a held record write.
      if (guarded.length === 0) return write;
      return ownWrite(journalLock.withPermits(1)(Effect.gen(function* () {
        const before: (string | null)[] = [];
        for (const relative of guarded) before.push(yield* entryOf(relative));
        const result = yield* write;
        for (const [i, relative] of guarded.entries()) {
          const after = yield* entryOf(relative);
          if (after !== before[i]) yield* Ref.update(journal, (writes) => [...writes, { path: relative, before: before[i] ?? null, after }]);
        }
        return result;
      })));
    };
    /** The directory and its ancestors below the run's records directory, outermost first: what a recursive creation may create. */
    const ancestors = (d: string): readonly string[] => (guardedPath(d) === null ? [] : [...ancestors(path.dirname(d)), d]);
    const writeText = (file: string, text: string) => journaled([file], io("write", file, fs.writeFileString(file, text)));
    const append = (file: string, text: string) => journaled([file], io("append to", file, fs.writeFileString(file, text, { flag: "a" })));
    const mkdir = (d: string) => journaled(ancestors(d), io("create directory", d, fs.makeDirectory(d, { recursive: true })));
    /** Renames a temporary file into place. */
    const renameInto = (temporary: string, file: string) => journaled([temporary, file], io("rename", file, fs.rename(temporary, file)));
    const list = (d: string) => io("list", d, fs.readDirectory(d));
    /** The current time of the Clock service (finding 22), as an ISO string. */
    const now = Clock.currentTimeMillis.pipe(Effect.map((ms) => new Date(ms).toISOString()));
    /** True when the platform error says the path already exists. */
    const alreadyExists = (e: PlatformError.PlatformError): boolean => e.reason._tag === "AlreadyExists";
    /** JSON text of a value, inside the effect: a value that cannot be serialized is a FileSystemError ("serialize"). */
    const serialize = (file: string, value: unknown, indent?: number): Effect.Effect<string, FileSystemError> =>
      Effect.try({
        try: () => JSON.stringify(value, null, indent),
        catch: (e: unknown) => new FileSystemError({ operation: "serialize", path: file, message: e instanceof Error ? e.message : String(e) }),
      });
    /**
     * Writes one JSON record, creating its directory: the text goes to `<file>.tmp-<pid>-<n>` and is renamed into
     * place, so a reader sees the previous record or the new one, never a partial one (finding 16; Q6).
     */
    /**
     * A temporary name of its own for each write: a decision's loop beside a review writes the same record at the same
     * time, and a name shared by two writes lets one rename remove the other's file.
     */
    const writes = yield* Ref.make(0);
    /** Issue #252: the trees this store has built, so that two built at the same instant name different temporary files. */
    const trees = yield* Ref.make(0);
    const temporaryOf = (file: string): Effect.Effect<string> =>
      Ref.getAndUpdate(writes, (n) => n + 1).pipe(Effect.map((n) => temporaryNameOf(file, process.pid, n)));
    const writeRecordText = (file: string, text: string) =>
      ownWrite(Effect.gen(function* () {
        yield* mkdir(path.dirname(file));
        const temporary = yield* temporaryOf(file);
        yield* writeText(temporary, text + "\n");
        yield* renameInto(temporary, file);
      }));
    const writeJson = (file: string, value: unknown) => serialize(file, value, 2).pipe(Effect.flatMap((text) => writeRecordText(file, text)));
    /** An instant of the Clock as an ISO string. */
    const iso = (ms: number) => new Date(ms).toISOString();
    /**
     * The last committed transition with its time, and the usage-limit wait in progress (issue #179), held so that the
     * note can be added and removed with the transition and its time unchanged. Null before the first checkpoint.
     */
    const transition = yield* Ref.make<Readonly<{ point: CheckpointPoint; time: string }> | null>(null);
    /**
     * Issue #264 (W2-R3-1): the usage-limit waits in progress by their keys, since a code review's parts may wait at
     * once; the note written is the one that ends latest (ties: the latest key).
     */
    const activeWaits = yield* Ref.make<ReadonlyMap<WaitRecordKey, WaitingNote>>(new Map());
    const nextWaitKey = yield* Ref.make(1);
    /** The note of the active wait that ends latest, null where none is active. */
    const latestEnding = (waits: ReadonlyMap<WaitRecordKey, WaitingNote>): WaitingNote | null =>
      [...waits.entries()].reduce<readonly [WaitRecordKey, WaitingNote] | null>(
        (best, entry) => (best === null || Date.parse(entry[1].until) > Date.parse(best[1].until) || (entry[1].until === best[1].until && entry[0] > best[0]) ? entry : best),
        null,
      )?.[1] ?? null;
    /**
     * Issue #264 (W2-R3-1): every writer of checkpoint.json under one permit, each update of what it holds and its write
     * inside it, so overlapping updates never finish out of order.
     */
    const checkpointLock = yield* Semaphore.make(1);
    /** Writes checkpoint.json from the held transition and notes; journaled, so a read-only call's guard replays it. */
    const writeCheckpoint = Effect.gen(function* () {
      const held = (yield* Ref.get(transition)) ?? { point: { subject: "run", phase: 0, round: 0, stage: "started" as const }, time: yield* now };
      yield* writeJson(at({ kind: "checkpoint" }), { version: VERSION, ...held.point, time: held.time, waiting: latestEnding(yield* Ref.get(activeWaits)) });
    });
    /** plan-review/checkpoint.json: the last committed transition, replaced atomically, with any waiting note kept. */
    const checkpoint = (point: CheckpointPoint) =>
      checkpointLock.withPermits(1)(
        now.pipe(
          Effect.flatMap((time) => Ref.set(transition, { point, time })),
          Effect.andThen(writeCheckpoint),
        ),
      );
    /** Adds a wait's note under a new key and rewrites the checkpoint with its transition unchanged (issue #179). */
    const waitBegan = (note: WaitingNote): Effect.Effect<WaitRecordKey, StoreError> =>
      checkpointLock.withPermits(1)(
        Effect.gen(function* () {
          const key = (yield* Ref.getAndUpdate(nextWaitKey, (n) => n + 1)) as WaitRecordKey;
          yield* Ref.update(activeWaits, (waits) => new Map([...waits, [key, note]]));
          yield* writeCheckpoint;
          return key;
        }),
      );
    /** Removes a wait's note and rewrites the checkpoint from the notes still active. */
    const waitEnded = (key: WaitRecordKey): Effect.Effect<void, StoreError> =>
      checkpointLock.withPermits(1)(
        Ref.update(activeWaits, (waits) => new Map([...waits].filter(([k]) => k !== key))).pipe(Effect.andThen(writeCheckpoint)),
      );
    /** The file of a reply of a round: the raw save before validation and the accepted value after it are one file (issue #151). */
    const replyArtifact = (subject: SubjectId, round: number, kind: RawReplyKind): Artifact =>
      kind === "review"
        ? { kind: "review", subject, round }
        : kind === "response"
          ? { kind: "response", subject, round }
          : "corrective" in kind
            ? { kind: "correction", subject, round, attempt: kind.corrective }
            : "investigation" in kind
              ? { kind: "investigation", subject, round, attempt: kind.investigation }
              : { kind: "reviewPart", subject, round, part: kind.reviewPart };
    /** One record of the catalog, as JSON. */
    const saveRecord = (artifact: Artifact, value: unknown) => writeJson(at(artifact), value);
    /** Issue #269: a record decoded by its schema, none where the file does not exist; an undecodable one is a StoreError. */
    const loadRecord = <A>(file: string, schema: Schema.Codec<A, unknown>) =>
      Effect.gen(function* () {
        if (!(yield* exists(file))) return Option.none<A>();
        return Option.some(yield* Effect.fromResult(decodeText(file, schema, yield* readText(file))));
      });
    /** The entries of a log file; none when it does not exist. */
    const readLogFile = (subject: SubjectId): Effect.Effect<readonly LogEntry[], StoreError> => {
      const file = at({ kind: "log", subject });
      return exists(file).pipe(Effect.flatMap((present) => (present ? readText(file).pipe(Effect.flatMap((text) => Effect.fromResult(readLog(file, text)))) : Effect.succeed([]))));
    };
    /**
     * Decision k's entries in decision-log.json are those whose id carries its number (D6 of the decision-support plan);
     * verdict n's in verdict-log.json likewise (issue #186), its ids `V<n>-`.
     */
    const ownPrefixOf = (subject: SubjectId): string | null =>
      typeof subject === "object" && "decision" in subject ? `D${subject.decision}-` : typeof subject === "object" && "verdict" in subject ? `V${subject.verdict}-` : null;
    /** A decision's or a verdict's save keeps the others' entries as they are on disk, so that nested decisions lose none. */
    const saveLog = (subject: SubjectId, log: readonly LogEntry[]) =>
      Effect.gen(function* () {
        const prefix = ownPrefixOf(subject);
        const others = prefix === null ? [] : (yield* readLogFile(subject)).filter((e) => !e.id.startsWith(prefix));
        yield* saveRecord({ kind: "log", subject }, { version: VERSION, entries: [...others, ...log] });
      });
    /**
     * Issue #264: conversation.md's writes under one permit, so that no append falls between a replacement's read and
     * its rename, and two replacements never overwrite each other.
     */
    const conversationLock = yield* Semaphore.make(1);
    const converse = (markdown: string) => conversationLock.withPermits(1)(append(conversationFile, markdown));
    /** The record half of a decision, user-decisions.md's entry (code review 1 of issue #296, W1-R1-1). */
    const appendDecisionRecord = (event: DecisionEvent) => append(decisionsFile, renderDecision(event).record);
    /**
     * Issue #264 (W4-R2-1): each entry of conversation.md handed out, by its key: where it starts and its text there. Only
     * this store writes the run's conversation.md (the records guard); `converse` appends after every entry and moves
     * none, and a replacement shifts the start of every entry after it by its change in length.
     */
    type Entry = Readonly<{ start: number; text: string }>;
    const entries = yield* Ref.make<ReadonlyMap<ConversationEntry, Entry>>(new Map());
    // W2-R1-1 (issue #264): the read, the temporary write, the rename and their journaling are one uninterruptible
    // region, so an interruption takes effect before it starts or after it ends, never leaving a rename unjournaled.
    const converseEntry = (entry: ConversationEntry | null, next: string) =>
      conversationLock.withPermits(1)(ownWrite(Effect.gen(function* () {
        const text = (yield* exists(conversationFile)) ? yield* io("read", conversationFile, fs.readFileString(conversationFile)) : "";
        const held = yield* Ref.get(entries);
        const known = entry === null ? undefined : held.get(entry);
        // An entry whose text is no longer at its place is appended as its new place, overwriting nothing.
        const inPlace = known !== undefined && text.slice(known.start, known.start + known.text.length) === known.text;
        const start = inPlace ? known.start : text.length;
        const replaced = inPlace ? text.slice(0, start) + next + text.slice(start + known.text.length) : text + next;
        const temporary = yield* temporaryOf(conversationFile);
        yield* writeText(temporary, replaced);
        yield* renameInto(temporary, conversationFile);
        const shift = inPlace ? next.length - known.text.length : 0;
        const key = entry ?? ((held.size + 1) as ConversationEntry);
        const moved = [...held].map(([k, e]): [ConversationEntry, Entry] => [k, e.start > start ? { ...e, start: e.start + shift } : e]);
        yield* Ref.set(entries, new Map([...moved, [key, { start, text: next }]]));
        return key;
      })));
    /** The hash of the bytes of a subject's reviewed artifact; "" when it does not exist. */
    const recordHash = (subject: SubjectId): Effect.Effect<string, FileSystemError> =>
      Effect.gen(function* () {
        const file = at(reviewedFile(subject));
        if (!(yield* exists(file))) return "";
        return createHash("sha256").update(yield* io("read", file, fs.readFile(file))).digest("hex");
      });

    /** The target of the symbolic link at a working-tree path, or none where the path is not one or cannot be read. */
    const linkAt = (relative: string): Effect.Effect<Option.Option<string>> =>
      fs.readLink(path.join(project, relative)).pipe(Effect.map(Option.some), Effect.catch(() => Effect.succeed(Option.none<string>())));

    /**
     * What is at a working-tree path: a link is the link itself (readLink, which also works for a dangling
     * link), a regular file its content hash, a directory or a missing path as such. stat follows links,
     * so readLink is asked first.
     */
    const inspect = (relative: string): Effect.Effect<WorkingTreeEntry, FileSystemError> =>
      Effect.gen(function* () {
        const file = path.join(project, relative);
        const link = yield* linkAt(relative);
        if (Option.isSome(link)) return { type: "link" as const, target: link.value };
        const stat = yield* Effect.exit(fs.stat(file));
        if (Exit.isFailure(stat)) {
          const error = Cause.findErrorOption(stat.cause);
          if (Option.isSome(error) && error.value.reason._tag === "NotFound") return { type: "missing" as const };
          return yield* Effect.fail(new FileSystemError({ operation: "stat", path: file, message: Option.isSome(error) ? error.value.message : String(Cause.squash(stat.cause)) }));
        }
        if (stat.value.type === "Directory") return { type: "directory" as const };
        const bytes = yield* io("read", file, fs.readFile(file));
        return { type: "file" as const, hash: createHash("sha256").update(bytes).digest("hex") };
      });

    /**
     * One git command in the project, with extra environment variables and, where given, a text on its standard input: its
     * exit code with what it printed. A spawn failure is a GitError.
     */
    const gitExit = (args: string[], env: Readonly<Record<string, string>> = {}, input: string | null = null): Effect.Effect<GitExit, GitError> =>
      Effect.scoped(
        Effect.gen(function* () {
          const stdin = input === null ? {} : { stdin: Stream.make(new TextEncoder().encode(input)) };
          const options = Object.keys(env).length === 0 ? stdin : { env: { ...env }, extendEnv: true, ...stdin };
          const handle = yield* spawner.spawn(ChildProcess.make("git", ["-C", project, ...args], options));
          const [out, err] = yield* Effect.all([Stream.mkString(Stream.decodeText(handle.stdout)), Stream.mkString(Stream.decodeText(handle.stderr))], { concurrency: "unbounded" });
          const code = yield* handle.exitCode;
          return { code, out, err };
        }),
      ).pipe(Effect.catchTag("PlatformError", (e) => Effect.fail(new GitError({ args, message: e.message }))));
    const failedWith = (args: string[], { code, err }: GitExit): GitError => new GitError({ args, message: err.trim() !== "" ? err.trim() : `exit code ${code}` });
    /** One git command in the project, with extra environment variables. A non-zero exit or a spawn failure is a GitError. */
    const git = (args: string[], env: Readonly<Record<string, string>> = {}): Effect.Effect<string, GitError> =>
      gitExit(args, env).pipe(Effect.flatMap((exit) => (exit.code === 0 ? Effect.succeed(exit.out) : Effect.fail(failedWith(args, exit)))));
    /**
     * Issue #271: which of the paths git ignores, by `check-ignore --no-index`, so a tracked file below an ignored directory
     * does not hide it. Its exit code 1 means none. W2-R3-1: each path is named as `ignoreQueryOf` writes it, which git
     * reads literally, and the names git prints are mapped back by `ignoredFrom`.
     */
    const ignoredOf = (paths: readonly string[]): Effect.Effect<ReadonlySet<string>, GitError> => {
      const args = ["check-ignore", "--no-index", "-z", "--stdin"];
      const query = ignoreQueryOf(paths);
      return gitExit(args, {}, query.names.map((n) => n + "\0").join("")).pipe(
        Effect.flatMap((exit) =>
          exit.code === 0 ? Effect.succeed(ignoredFrom(query, exit.out.split("\0").filter((p) => p !== ""))) : exit.code === 1 ? Effect.succeed(new Set<string>()) : Effect.fail(failedWith(args, exit)),
        ),
      );
    };

    /**
     * W1-R4-1: the distinct proper ancestors of the paths that are symbolic links. A failed read (not a link, missing,
     * not a directory) counts as not a link, so it never fails.
     */
    const linkedAncestors = (paths: readonly string[]): Effect.Effect<ReadonlySet<string>> =>
      Effect.forEach([...new Set(paths.flatMap(ancestorsOf))], (a) => Effect.map(linkAt(a), (link) => (Option.isSome(link) ? [a] : []))).pipe(
        Effect.map((found) => new Set(found.flat())),
      );

    /** A path that git names relative to the project (`rev-parse --git-path`), made absolute. */
    const gitPath = (name: string) => git(["rev-parse", "--git-path", name]).pipe(Effect.map((out) => path.resolve(project, out.trim())));
    /**
     * The tree of the working tree as the work review sees it (decision Q7): a temporary index in the git
     * directory (outside the working tree, so it can never be staged itself; P1-R2-1), started as a copy of
     * the repository's index so that tracked files matching .gitignore stay in it (P1-R1-5), then
     * `git add -A` with the exclusion pathspecs of `stagingPathspecs`, then the removal of exactly the paths `excluded`
     * selects, as literal pathspecs (P4-R1-1), then `git write-tree`. The temporary files are removed on every exit.
     *
     * Issue #269 (W7-R3-S33-1): the excluded paths are left out when staging, so a record written or renamed under
     * plan-review/ while the tree is built (a code review's parts build theirs at once) cannot abort `git add`; an
     * ignorePaths entry that is not a canonical path (a NUL character included) gets no exclusion, since it matches no
     * path. The excluded paths the copied index tracks are removed afterward, with `--force`, since their entries are the
     * copied index's and may differ from both HEAD and the working file; only the temporary index changes.
     *
     * Issue #271: git refuses an add whose exclusion names a path it ignores, so the excluded paths git ignores, by
     * `check-ignore --no-index` (`ignoredOf`), get no exclusion; `git add -A` stages no untracked file below them, and the
     * files it tracks there are among those removed afterward.
     *
     * The hazard of two runs (issue #120): the temporary index is in the git directory, which every run in the project
     * shares, and `git add -A` there reads the whole working tree. Two runs building a tree at once could collide. With one
     * run per mode only the implementation run builds one (a refinement run writes no baseline and has no work review),
     * so it cannot arise now; it would as soon as a second implementation run in one project is allowed.
     */
    const workingTree = (): Effect.Effect<string, StoreError> =>
      Effect.gen(function* () {
        // Issue #252: the parts of a code review build trees at once, so the stamp carries a counter of this store's own.
        const stamp = `${(yield* Clock.currentTimeMillis)}-${process.pid}-${yield* Ref.getAndUpdate(trees, (n) => n + 1)}`;
        const index = yield* gitPath("index");
        const temporary = yield* gitPath(`plan-review-index-${stamp}`);
        const pathspecs = yield* gitPath(`plan-review-pathspecs-${stamp}`);
        const staging = yield* gitPath(`plan-review-staging-${stamp}`);
        const cleanup = Effect.all([fs.remove(temporary, { force: true }), fs.remove(pathspecs, { force: true }), fs.remove(staging, { force: true })]).pipe(Effect.ignore);
        const build = Effect.gen(function* () {
          if (yield* exists(index)) yield* io("copy", index, fs.copyFile(index, temporary));
          const env = { GIT_INDEX_FILE: temporary };
          // An exclusion path is unreachable, and gets neither check-ignore nor an exclusion, where a proper ancestor is a
          // symbolic link (W1-R4-1 of the run of 2 Dec 2026 of issue #267), which git lists no path beyond, or a tracked
          // gitlink (W4-R1-1 of work review 4 of the run of 20 Dec 2026), since git add refuses a pathspec inside a
          // submodule. Both are read every time a tree is built, the gitlinks from the copied index, so a directory
          // replaced by a link or a submodule committed during the run is caught.
          const candidates = exclusionPaths(ignorePaths);
          const gitlinks = gitlinksOf(yield* git(["ls-files", "-s", "-z"], env));
          const reachable = reachableExclusions(candidates, new Set([...(yield* linkedAncestors(candidates)), ...gitlinks]));
          const ignored = yield* ignoredOf(reachable);
          const noExclusion = new Set([...ignored, ...candidates.filter((p) => !reachable.includes(p))]);
          yield* writeText(staging, stagingPathspecs(ignorePaths, noExclusion).map((p) => p + "\0").join(""));
          yield* git(["add", "-A", `--pathspec-from-file=${staging}`, "--pathspec-file-nul"], env);
          const listed = (yield* git(["ls-files", "-z"], env)).split("\0").filter((p) => p !== "");
          const removed = excludedIndexPaths(listed, ignorePaths);
          if (removed.length > 0) {
            yield* writeText(pathspecs, removed.map((p) => p + "\0").join(""));
            yield* git(["rm", "--cached", "--force", "-q", `--pathspec-from-file=${pathspecs}`, "--pathspec-file-nul"], { ...env, GIT_LITERAL_PATHSPECS: "1" });
          }
          return (yield* git(["write-tree"], env)).trim();
        });
        return yield* build.pipe(Effect.ensuring(cleanup));
      });
    /**
     * git's porcelain v2 records of the project, unfiltered: the project snapshot drops excluded records by their path, and
     * the commit check judges each path of a record on its own (issue #176). --no-optional-locks (issue #120): a plain status
     * may refresh .git/index under index.lock, and while it holds the lock a commit by Claude Code in the other run fails; a
     * listing never writes to the git directory.
     */
    const statusRecords = (): Effect.Effect<readonly StatusRecord[], StoreError> =>
      git(["--no-optional-locks", "status", "--porcelain=v2", "-z", "--untracked-files=all"]).pipe(Effect.map(decodeStatusV2));
    /** The paths not committed now, less plan-review/ and ignorePaths (issue #176). */
    const uncommittedNow = (): Effect.Effect<readonly string[], StoreError> =>
      statusRecords().pipe(Effect.map((records) => uncommittedPaths(records, (p) => excluded(p, ignorePaths))));
    /** The commit HEAD names, or null on an unborn branch (issue #147), which must not halt a run. */
    const headCommit = (): Effect.Effect<string | null> =>
      git(["rev-parse", "--verify", "--quiet", "HEAD"]).pipe(
        Effect.map((out) => out.trim()),
        Effect.orElseSucceed(() => null),
      );
    /** Issue #185 (G-R1-1): whether the repository is ready, on a detached HEAD, or part way through an operation. */
    const gitStateOf = (): Effect.Effect<GitState, StoreError> =>
      Effect.gen(function* () {
        const onBranch = yield* git(["symbolic-ref", "-q", "HEAD"]).pipe(
          Effect.as(true),
          Effect.catchTag("GitError", () => Effect.succeed(false)),
        );
        if (!onBranch) return { _tag: "Detached" } as const;
        const operations = [
          ["rebase-merge", "rebase"],
          ["rebase-apply", "rebase"],
          ["MERGE_HEAD", "merge"],
          ["CHERRY_PICK_HEAD", "cherry-pick"],
          ["REVERT_HEAD", "revert"],
        ] as const;
        for (const [name, operation] of operations) if (yield* exists(yield* gitPath(name))) return { _tag: "InProgress", operation } as const;
        return { _tag: "Ready" } as const;
      });
    const baselineFile = at({ kind: "baseline" });
    const parkedFile = at({ kind: "parked" });
    const readBaseline = () => readText(baselineFile).pipe(Effect.flatMap((text) => Effect.fromResult(decodeText(baselineFile, Baseline, text))));
    /** The diff between two trees, as every change record writes it. */
    const diffTrees = (from: string, to: string): Effect.Effect<string, StoreError> => git(["diff", "--no-color", "--no-ext-diff", from, to]);
    /** The diff from the baseline tree to the current one, with that tree; null before the baseline was written. */
    const diffWithTree = (): Effect.Effect<Readonly<{ text: string; tree: string }> | null, StoreError> =>
      Effect.gen(function* () {
        if (!(yield* exists(baselineFile))) return null;
        const baseline = yield* readBaseline();
        const tree = yield* workingTree();
        return { text: yield* diffTrees(baseline.tree, tree), tree };
      });
    /** The text of the diff from the baseline tree to the current one; null before init wrote the baseline. */
    const diffText = (): Effect.Effect<string | null, StoreError> => diffWithTree().pipe(Effect.map((d) => (d === null ? null : d.text)));
    /** A diff file written through a temporary name and renamed into place. */
    const writeDiff = (file: string, text: string) =>
      ownWrite(Effect.gen(function* () {
        yield* mkdir(path.dirname(file));
        const temporary = yield* temporaryOf(file);
        yield* writeText(temporary, text);
        yield* renameInto(temporary, file);
      }));

    /** A file of an earlier run decoded, or null where it is missing or does not decode; another read failure is a StoreError. */
    const decodedOrNull = <Out extends Schema.ConstraintDecoder<unknown>>(file: string, schema: Out): Effect.Effect<Out["Type"] | null, StoreError> =>
      Effect.gen(function* () {
        if (!(yield* exists(file))) return null;
        const decoded = decodeText(file, schema, yield* readText(file));
        return Result.isSuccess(decoded) ? decoded.success : null;
      });
    /** What an earlier run's records say of its plan reviews, its plan and its baseline (issue #180). */
    /** Issue #292: an earlier run's records directory, which earlierRecords and earlierTestFirst read. */
    const earlierDir = (earlier: RunRoot): string => path.join(project, RECORDS_DIR, earlier);
    const earlierRecords = (earlier: RunRoot): Effect.Effect<EarlierRunRecords, StoreError> =>
      Effect.gen(function* () {
        const runDir = earlierDir(earlier);
        const conversation = path.join(runDir, pathOf({ kind: "conversation" }));
        const rounds: { phase: number; record: RoundRecord }[] = [];
        for (const name of yield* list(runDir)) {
          const subject = subjectOf(name);
          if (subject === null || typeof subject !== "object" || !("plan" in subject)) continue;
          const subjectPath = path.join(runDir, name);
          if ((yield* io("read", subjectPath, fs.stat(subjectPath))).type !== "Directory") continue;
          for (const file of yield* list(subjectPath)) {
            if (!/^round-\d+\.json$/.test(file)) continue;
            const decoded = yield* decodedOrNull(path.join(subjectPath, file), RoundFile);
            if (decoded === null) continue;
            const { version: _, ...record } = decoded;
            rounds.push({ phase: subject.plan, record });
          }
        }
        const planFile = yield* decodedOrNull(path.join(runDir, pathOf({ kind: "planFile" })), PlanFile);
        return {
          root: earlier,
          conversation: (yield* exists(conversation)) ? yield* readText(conversation) : "",
          rounds,
          plan: planFile === null ? null : planFile.plan,
          baseline: yield* decodedOrNull(path.join(runDir, pathOf({ kind: "baseline" })), Baseline),
        };
      });
    /** Whether git still has the tree (F1: git may prune an unreferenced tree); any failure of the command counts as gone. */
    const treeExists = (tree: string): Effect.Effect<boolean> =>
      git(["cat-file", "-e", `${tree}^{tree}`]).pipe(
        Effect.as(true),
        Effect.catchTag("GitError", () => Effect.succeed(false)),
      );

    /**
     * Every guarded path of the run's own records directory with what is there; the relative paths use "/"
     * (guardedRecord). Another run's records are not listed, so that its writes never halt this run (issue #120).
     */
    const snapshotNow: Effect.Effect<RecordsSnapshot, StoreError> = Effect.gen(function* () {
      if (!(yield* exists(dir))) return new Map();
      const listed = (yield* io("list", dir, fs.readDirectory(dir, { recursive: true }))).map((p) => p.split(path.sep).join("/")).filter(guardedRecord);
      const entries = new Map<string, string>();
      for (const relative of listed.sort()) {
        const entry = yield* inspect(path.relative(project, path.join(dir, relative)));
        entries.set(relative, entry.type === "file" ? `file:${entry.hash}` : entry.type === "link" ? `link:${entry.target}` : entry.type);
      }
      return entries;
    });
    return {
      project,
      root,
      dir,
      plan,
      questions,
      requirements,

      /**
       * Starts the run in its own records directory (issue #120): nothing of another run is moved or read, so archiving
       * has no work left; the archives and loose files of runs before that change stay where they are.
       */
      init: (task) =>
        Effect.gen(function* () {
          yield* mkdir(dir);
          for (const subject of LOG_SUBJECTS) yield* saveLog(subject, []);
          yield* writeText(decisionsFile, "");
          yield* writeText(feedbackFile, "");
          yield* writeText(conversationFile, `# Conversation record\n\nTask: ${task}\n\n`);
          yield* checkpoint({ subject: "run", phase: 0, round: 0, stage: "started" });
        }),
      writeBaseline: () =>
        Effect.gen(function* () {
          const start_commit = yield* headCommit();
          const uncommitted = yield* uncommittedNow();
          yield* writeJson(baselineFile, { version: VERSION, tree: yield* workingTree(), uncommitted, start_commit, time: yield* now });
        }),
      earlierPlan: (item: ItemId): Effect.Effect<EarlierPlan, StoreError> =>
        Effect.gen(function* () {
          const runsDir = path.join(project, RECORDS_DIR, RUNS_DIR);
          if (!(yield* exists(runsDir))) return { _tag: "NoEarlierPlan" } as const;
          // Read newest first and stop at the first that qualifies: the requirement names the most recent one (Q1).
          for (const earlier of implementationRootsOf(yield* list(runsDir), item, root)) {
            const parked = yield* decodedOrNull(path.join(earlierDir(earlier), pathOf({ kind: "parked" })), ParkRecordSchema);
            if (parked !== null && parked._tag !== "Nothing") {
              // Issue #185 (F1): the parked run's ending, read from its conversation.md where its parked.json predates
              // the field, and, for a halt or an abandonment whose parking completed, its own agreed plan.
              const records = yield* earlierRecords(earlier);
              const ending = parked.ending ?? legacyEndingOf(records.conversation === "" ? null : records.conversation);
              const agreed = parked._tag === "Parked" && (ending === "halted" || ending === "abandoned") ? latestQualifying([records]) : null;
              return { _tag: "EarlierRunParked", root: earlier, branch: parked.branch, parking: parked._tag === "Parked" ? "complete" : "incomplete", ending, plan: agreed === null ? null : carriedPlan(agreed.plan) } as const;
            }
            const found = latestQualifying([yield* earlierRecords(earlier)]);
            if (found === null) continue;
            const kept = found.baseline !== null && (yield* treeExists(found.baseline.tree)) ? found.baseline : null;
            return kept === null ? ({ _tag: "EarlierPlanSetAside", root: earlier } as const) : ({ _tag: "EarlierPlanTaken", root: earlier, plan: carriedPlan(found.plan), baseline: kept } as const);
          }
          return { _tag: "NoEarlierPlan" } as const;
        }),
      adoptBaseline: (baseline: Baseline) =>
        Effect.gen(function* () {
          yield* writeJson(baselineFile, { ...baseline, start_commit: yield* headCommit() });
        }),
      commitLeftovers: (message) =>
        Effect.gen(function* () {
          const check = commitCheckOf((yield* readBaseline()).uncommitted, yield* uncommittedNow());
          if (check._tag === "Committed") return { _tag: "NothingLeft" } as const;
          // The paths as literal NUL-separated pathspecs from a file in the git directory, as workingTree removes its
          // exclusions, so only the run's own paths are staged and committed, whatever else is staged.
          const pathspecs = yield* gitPath(`plan-review-park-${yield* Clock.currentTimeMillis}-${process.pid}`);
          const literal = { GIT_LITERAL_PATHSPECS: "1" };
          const from = [`--pathspec-from-file=${pathspecs}`, "--pathspec-file-nul"];
          const nul = (paths: readonly string[]) => paths.map((p) => p + "\0").join("");
          const commit = Effect.gen(function* () {
            // `git commit` with pathspecs (its --only mode) commits each path as the working tree has it, deletions and a
            // rename's source included, but knows no untracked file: those are added first, and only those, since
            // `git add` refuses a path that is in neither the index nor the working tree.
            const untracked = new Set((yield* git(["ls-files", "-z", "--others"])).split("\0"));
            const added = check.paths.filter((p) => untracked.has(p));
            if (added.length > 0) {
              yield* writeText(pathspecs, nul(added));
              yield* git(["add", ...from], literal);
            }
            yield* writeText(pathspecs, nul(check.paths));
            yield* git(["commit", "-q", PARK_NO_VERIFY, "-m", message, ...from], literal);
            return { _tag: "Committed", commit: (yield* git(["rev-parse", "--verify", "HEAD"])).trim() } as const;
          });
          return yield* commit.pipe(Effect.ensuring(fs.remove(pathspecs, { force: true }).pipe(Effect.ignore)));
        }),
      parkedPaths: (start, branch, trailer) =>
        Effect.gen(function* () {
          const commits = (yield* git(["log", "--format=%H", `--grep=${trailer}`, "--fixed-strings", `${start}..refs/heads/${branch}`])).split("\n").filter((c) => c !== "");
          const paths = new Set<string>();
          for (const c of commits) for (const p of (yield* git(["diff-tree", "--no-commit-id", "--name-only", "-r", "-z", c])).split("\0")) if (p !== "") paths.add(p);
          return [...paths].sort();
        }),
      head: () => headCommit(),
      branchTip: (branch) =>
        git(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]).pipe(
          Effect.map((out) => out.trim()),
          Effect.catchTag("GitError", () => Effect.succeed(null)),
        ),
      mergeParked: (branch) =>
        Effect.gen(function* () {
          const args = ["merge", "--no-edit", "--no-verify", "-q", branch];
          const unmergedEntries = git(["ls-files", "-u"]).pipe(Effect.map((out) => out.trim() !== ""));
          const mergeHeadExists = git(["rev-parse", "-q", "--verify", "MERGE_HEAD"]).pipe(
            Effect.as(true),
            Effect.catchTag("GitError", () => Effect.succeed(false)),
          );
          // Work review 2 of issue #185 (W2-R1-2): a repository not ready, or an index already holding unresolved
          // conflicts, is refused before any git write, so the developer's own unfinished operation is never touched.
          const state = yield* gitStateOf();
          const refusal: MergeRefusal | null = state._tag !== "Ready" ? { _tag: "State", state } : (yield* unmergedEntries) ? { _tag: "Unmerged" } : null;
          if (refusal !== null) return yield* Effect.fail(new GitError({ args, message: parkedMergeRefusedText(branch, refusal) }));
          const merged = yield* Effect.result(git(args));
          if (merged._tag === "Success") return { _tag: "Merged", commit: (yield* git(["rev-parse", "--verify", "HEAD"])).trim() } as const;
          const failure = merged.failure;
          // Neither MERGE_HEAD nor an unmerged entry existed before the command, so both are this merge's own: a content
          // conflict is Conflicted after this merge is aborted.
          const unmerged = yield* unmergedEntries;
          if (yield* mergeHeadExists) yield* git(["merge", "--abort"]);
          if (unmerged) return { _tag: "Conflicted", message: describe(failure) } as const;
          return yield* Effect.fail(failure);
        }),
      gitState: () => gitStateOf(),
      createBranch: (branch) => git(["branch", branch, "HEAD"]).pipe(Effect.asVoid),
      resetTo: (start) => git(["reset", "-q", "--keep", start]).pipe(Effect.asVoid),
      saveParked: (record) => writeJson(parkedFile, record),
      loadParked: () =>
        Effect.gen(function* () {
          if (!(yield* exists(parkedFile))) return null;
          return yield* Effect.fromResult(decodeText(parkedFile, ParkRecordSchema, yield* readText(parkedFile)));
        }),
      baseline: () => Effect.gen(function* () {
        return (yield* exists(baselineFile)) ? yield* readBaseline() : null;
      }),
      uncommittedSinceStart: (): Effect.Effect<CommitCheck, StoreError> =>
        Effect.gen(function* () {
          const baseline = yield* readBaseline();
          return commitCheckOf(baseline.uncommitted, yield* uncommittedNow());
        }),
      saveReview: (subject, round, review) => saveRecord(replyArtifact(subject, round, "review"), review),
      saveResponse: (subject, round, response) => saveRecord(replyArtifact(subject, round, "response"), response),
      saveCorrection: (subject, round, attempt, reply) => saveRecord(replyArtifact(subject, round, { corrective: attempt }), reply),
      saveInvestigation: (subject, round, attempt, reply) => saveRecord(replyArtifact(subject, round, { investigation: attempt }), reply),
      saveRawReply: (subject, round, kind, raw) => {
        const file = at(replyArtifact(subject, round, kind));
        // serializeReply's text, as invalid-replies/ keeps it: a reply that arrived as text (Codex's) as it is, and a value
        // JSON cannot represent as a note of that failure, so the raw save never ends the run before a repair turn (W1-R1-1).
        return writeRecordText(file, serializeReply(raw));
      },
      saveRound: (subject, record) => saveRecord({ kind: "round", subject, round: record.round }, { version: VERSION, ...record }),
      savePlanWrite: (phase, result) => saveRecord({ kind: "planWrite", phase }, result),
      saveExecution: (phase, outcome) => saveRecord({ kind: "execution", phase }, outcome),
      earlierTestFirst: (root) =>
        Effect.gen(function* () {
          const dir = earlierDir(root);
          if (!(yield* exists(dir))) return [];
          const phases = (yield* list(dir)).flatMap((name) => {
            const k = /^execution-(\d+)$/.exec(name)?.[1];
            return k === undefined ? [] : [Number(k)];
          });
          const reports: PhaseTestFirst[] = [];
          for (const phase of [...phases].sort((a, b) => b - a)) {
            const outcome = yield* decodedOrNull(path.join(dir, pathOf({ kind: "execution", phase })), ExecOutcome);
            if (outcome !== null) reports.push({ phase, testFirst: outcome.testFirst });
          }
          return reports;
        }),
      loadExecution: (phase) => {
        const file = at({ kind: "execution", phase });
        return readText(file).pipe(Effect.flatMap((text) => Effect.fromResult(decodeText(file, ExecOutcome, text))));
      },
      appendReportAmendment: (phase, amendments) =>
        Effect.gen(function* () {
          const before = yield* loadRecord(at({ kind: "reportAmendment", phase }), ReportAmendmentFile);
          const kept = Option.isSome(before) ? before.value.amendments : [];
          yield* saveRecord({ kind: "reportAmendment", phase }, { version: VERSION, phase, review: phase, amendments: [...kept, ...amendments] });
        }),
      loadReportAmendment: (phase) => loadRecord(at({ kind: "reportAmendment", phase }), ReportAmendmentFile),
      saveInPlaceCorrection: (phase, file) => saveRecord({ kind: "inPlaceCorrection", phase, round: file.round }, file),
      loadInPlaceCorrection: (phase, round) => loadRecord(at({ kind: "inPlaceCorrection", phase, round }), InPlaceCorrectionFile),
      saveQuestions: (task, list) => saveRecord({ kind: "questions" }, questionsFile(task, list)),
      // The readers accept the version-1 files of earlier runs as well (Q5's follow-up).
      loadQuestions: () => readText(questions).pipe(Effect.flatMap((text) => Effect.fromResult(readQuestions(questions, text)))),
      writeRequirements: (text) => writeText(requirements, text),
      saveSuiteLog: (n, text) => writeText(path.join(dir, pathOf({ kind: "suiteLog", n })), text),
      readSuiteCounts: (n) =>
        Effect.gen(function* () {
          const file = at({ kind: "suiteCountsFile", n });
          return (yield* exists(file)) ? Option.some(yield* readText(file)) : Option.none();
        }),
      appendSuiteCounts: (n, text) => append(at({ kind: "suiteCountsFile", n }), text),
      writeSuiteCounts: (n, text) =>
        ownWrite(Effect.gen(function* () {
          const file = at({ kind: "suiteCountsFile", n });
          const temporary = yield* temporaryOf(file);
          yield* writeText(temporary, text);
          yield* renameInto(temporary, file);
        })),
      saveSuiteRecord: (n, record) => saveRecord({ kind: "suiteRecord", n }, record),
      loadSuiteRecord: (n) =>
        Effect.gen(function* () {
          const file = at({ kind: "suiteRecord", n });
          if (!(yield* exists(file))) return Option.none();
          return Option.some(yield* Effect.fromResult(decodeText(file, SuiteRecordSchema, yield* readText(file))));
        }),
      // Issue #98: the markup byte for byte, through a temporary name, so a reader sees no partial picture; the name is
      // the content's hash, so writing a picture again changes nothing a record links to.
      saveFigures: (figures) =>
        Effect.forEach(figures, (figure) =>
          ownWrite(Effect.gen(function* () {
            const file = at({ kind: "figure", figure });
            yield* mkdir(path.dirname(file));
            const temporary = yield* temporaryOf(file);
            yield* writeText(temporary, figure.svg);
            yield* renameInto(temporary, file);
          })),
        { discard: true }),
      loadLog: (subject) => {
        const prefix = ownPrefixOf(subject);
        if (prefix !== null) return readLogFile(subject).pipe(Effect.map((entries) => entries.filter((e) => e.id.startsWith(prefix))));
        const file = at({ kind: "log", subject });
        return readText(file).pipe(Effect.flatMap((text) => Effect.fromResult(readLog(file, text))));
      },
      saveLog,
      /** One decision event gives both the record line and the transcript line (finding 15). */
      appendDecision: (event) => Effect.andThen(appendDecisionRecord(event), converse(renderDecision(event).conversation)),
      appendDecisionRecord,
      readConversation: () => exists(conversationFile).pipe(Effect.flatMap((present) => (present ? readText(conversationFile) : Effect.succeed("")))),
      recordFeedback: (subject, round, text) => append(feedbackFile, renderFeedback(subjectHeading(subject), round, text)),
      converse,
      converseEntry,
      /**
       * Appends one line to usage.jsonl: the usage an agent reported for one call, as a version-2 record
       * (Q5). The time is read when the effect runs, and it is the store's.
       */
      recordUsage: (line) =>
        Effect.gen(function* () {
          const time = yield* now;
          const record: UsageRecord =
            line.agent !== "codex"
              ? { version: VERSION, agent: line.agent, time, session: line.session, num_turns: line.turns, total_cost_usd: line.totalCostUsd }
              : { version: VERSION, agent: "codex", time, thread: line.thread, input_tokens: line.inputTokens, output_tokens: line.outputTokens };
          yield* append(usageFile, (yield* serialize(usageFile, record)) + "\n");
        }),
      /** The usage lines of either version in their per-agent shape (src/usage.ts folds them); no file gives none. */
      usageLines: () =>
        Effect.gen(function* () {
          if (!(yield* exists(usageFile))) return { calls: [], waits: [], notices: [], began: [], failures: [] };
          const records = yield* Effect.fromResult(readUsage(usageFile, yield* readText(usageFile)));
          // Each record in its place by its kind; a call's line has none (issue #170).
          const waits = records.flatMap((r): LimitWait[] =>
            "kind" in r && r.kind === "usage_limit_wait"
              ? [{ agent: r.agent, limitType: r.limit_type, basis: r.basis, fromMs: Date.parse(r.from), untilMs: Date.parse(r.until), endedMs: Date.parse(r.ended), outcome: r.outcome }]
              : [],
          );
          const notices = records.flatMap((r): RateLimitNotice[] => ("kind" in r && r.kind === "rate_limit_event" ? [{ agent: r.agent, session: r.session, info: r.rate_limit_info }] : []));
          const calls = records.flatMap((r): UsageLine[] =>
            "kind" in r
              ? []
              : r.agent !== "codex"
                ? [{ agent: r.agent, session: r.session, turns: r.num_turns, totalCostUsd: r.total_cost_usd }]
                : [{ agent: "codex", thread: r.thread, inputTokens: r.input_tokens, outputTokens: r.output_tokens }],
          );
          const began = records.flatMap((r): LimitWaitBegan[] =>
            "kind" in r && r.kind === "usage_limit_wait_began" ? [{ agent: r.agent, limitType: r.limit_type, basis: r.basis, fromMs: Date.parse(r.from), untilMs: Date.parse(r.until) }] : [],
          );
          const failures = records.flatMap((r): CallFailure[] => ("kind" in r && r.kind === "claude_call_failed" ? [callFailureOf(r)] : []));
          return { calls, waits, notices, began, failures };
        }),
      /**
       * A wait for a usage limit, as actually spent (issue #68): its scheduled end apart from its actual one; then its
       * note is removed from the checkpoint, which keeps any other wait still active (issue #179; issue #264, W2-R3-1).
       */
      recordLimitWait: (key, wait) =>
        Effect.gen(function* () {
          const record: UsageRecord = { version: VERSION, kind: "usage_limit_wait", agent: wait.agent, time: yield* now, limit_type: wait.limitType, basis: wait.basis, from: iso(wait.fromMs), until: iso(wait.untilMs), ended: iso(wait.endedMs), outcome: wait.outcome };
          yield* append(usageFile, (yield* serialize(usageFile, record)) + "\n");
          yield* waitEnded(key);
        }),
      /** The start of a wait for a usage limit (issue #179): its line in usage.jsonl, then the checkpoint's waiting note. */
      recordLimitWaitBegan: (wait) =>
        Effect.gen(function* () {
          const note: WaitingNote = { agent: wait.agent, limit_type: wait.limitType, basis: wait.basis, from: iso(wait.fromMs), until: iso(wait.untilMs) };
          const record: UsageRecord = { version: VERSION, kind: "usage_limit_wait_began", time: yield* now, ...note };
          yield* append(usageFile, (yield* serialize(usageFile, record)) + "\n");
          return yield* waitBegan(note);
        }),
      /** A rate-limit notice of a Claude Code request, its info whole (issue #170). */
      recordRateLimit: (notice) =>
        Effect.gen(function* () {
          const record: UsageRecord = { version: VERSION, kind: "rate_limit_event", agent: notice.agent, time: yield* now, session: notice.session, rate_limit_info: notice.info };
          yield* append(usageFile, (yield* serialize(usageFile, record)) + "\n");
        }),
      /** A failed Claude Code request's facts (issue #192). */
      recordCallFailure: (failure) =>
        Effect.gen(function* () {
          const record: UsageRecord = { version: VERSION, kind: "claude_call_failed", time: yield* now, ...callFailedFields(failure) };
          yield* append(usageFile, (yield* serialize(usageFile, record)) + "\n");
        }),
      fileHash: (subject) =>
        typeof subject === "object" && "work" in subject
          ? diffText().pipe(Effect.map((text) => (text === null ? "" : createHash("sha256").update(text).digest("hex"))))
          : recordHash(subject),
      observeFile: (subject) =>
        typeof subject === "object" && "work" in subject
          ? diffText().pipe(Effect.map((text) => ({ hash: text === null ? "" : createHash("sha256").update(text).digest("hex"), text: "" })))
          : Effect.gen(function* () {
              const file = at(reviewedFile(subject));
              if (!(yield* exists(file))) return { hash: "", text: "" };
              const bytes = yield* io("read", file, fs.readFile(file));
              return { hash: createHash("sha256").update(bytes).digest("hex"), text: new TextDecoder().decode(bytes) };
            }),
      recordHash,
      /** Written to a temporary name and renamed into place, like the JSON records. */
      readChangeRecord: (phase) =>
        Effect.gen(function* () {
          const file = at({ kind: "changes", phase });
          return (yield* exists(file)) ? yield* readText(file) : "";
        }),
      readUserDecisions: () => exists(decisionsFile).pipe(Effect.flatMap((present) => (present ? readText(decisionsFile) : Effect.succeed("")))),
      changeRecord: (phase, since) =>
        Effect.gen(function* () {
          const diff = yield* diffWithTree();
          yield* writeDiff(at({ kind: "changes", phase }), diff?.text ?? "");
          if (diff === null) return;
          // Issue #252: the tree this review read, and the change since the latest earlier review's, from one snapshot.
          yield* writeJson(at({ kind: "reviewedTree", phase }), { version: VERSION, tree: diff.tree });
          if (since !== null) yield* writeDiff(at({ kind: "changesSince", phase }), yield* diffTrees(since.tree, diff.tree));
        }),
      batchChangeRecord: (phase, round) =>
        Effect.gen(function* () {
          const file = at({ kind: "batchChange", phase, round });
          const recorded = (yield* exists(baselineFile)) ? yield* decodedOrNull(at({ kind: "reviewedTree", phase }), ReviewedTreeFile) : null;
          yield* writeDiff(file, recorded === null ? "" : yield* diffTrees(recorded.tree, yield* workingTree()));
        }),
      readBatchChange: (phase, round) =>
        Effect.gen(function* () {
          const file = at({ kind: "batchChange", phase, round });
          return (yield* exists(file)) ? yield* readText(file) : "";
        }),
      codeReviewRecords: () =>
        Effect.gen(function* () {
          const names = (yield* exists(dir)) ? yield* list(dir) : [];
          const reviews = names.flatMap((n) => {
            const m = /^work-review-(\d+)$/u.exec(n);
            return m === null ? [] : [Number(m[1])];
          }).sort((a, b) => a - b);
          const records: CodeReviewRecord[] = [];
          for (const review of reviews) {
            const diffFile = at({ kind: "changes", phase: review });
            if (!(yield* exists(diffFile))) continue;
            const files = (yield* list(path.dirname(diffFile))).flatMap((n) => {
              const m = /^review-(\d+)\.json$/u.exec(n);
              return m === null ? [] : [Number(m[1])];
            }).sort((a, b) => a - b);
            const findings = new Map<string, string>();
            for (const round of files) {
              const decoded = yield* decodedOrNull(at({ kind: "review", subject: { work: review }, round }), WorkReview);
              for (const i of decoded?.issues ?? []) if (!findings.has(i.id)) findings.set(i.id, i.location);
            }
            records.push({ review, diff: yield* readText(diffFile), findings: [...findings].map(([id, location]) => ({ id, location })) });
          }
          return records;
        }),
      reviewedTreeBefore: (phase) =>
        Effect.gen(function* () {
          for (let review = phase - 1; review >= 1; review--) {
            const recorded = yield* decodedOrNull(at({ kind: "reviewedTree", phase: review }), ReviewedTreeFile);
            if (recorded !== null && (yield* treeExists(recorded.tree))) return { review, tree: recorded.tree };
          }
          return null;
        }),
      /**
       * Keeps a reply that did not match its schema, as plan-review/invalid-replies/<agent>-<n>.json, and returns
       * that relative path. The file is created exclusively (`wx`) and the number is retried while the name is
       * taken (finding 23): a gap in the sequence never leads to an overwrite.
       */
      saveInvalidReply: (agent, content) =>
        Effect.gen(function* () {
          const d = path.dirname(at({ kind: "invalidReply", agent, n: 1 }));
          yield* mkdir(d);
          let n = (yield* list(d)).filter((name) => name.startsWith(`${agent}-`)).length + 1;
          for (;;) {
            const artifact: Artifact = { kind: "invalidReply", agent, n };
            const file = at(artifact);
            const created = yield* fs.writeFileString(file, content, { flag: "wx" }).pipe(
              Effect.map(() => true),
              Effect.catch((e) => (alreadyExists(e) ? Effect.succeed(false) : Effect.fail(new FileSystemError({ operation: "create", path: file, message: e.message })))),
            );
            if (created) return recordPath(root, artifact);
            n++;
          }
        }),
      /**
       * The project outside plan-review/ (decision Q1): every path git lists as changed, staged, renamed,
       * unmerged or untracked, with its porcelain v2 record and what is in the working tree at it.
       * Gitignored files are unobserved; the excluded paths (plan-review/, ignorePaths) are dropped.
       */
      checkpoint,
      /** The creation of decision-<k>/ is the allocation: the lowest k whose directory does not exist yet, created exclusively. */
      openDecision: (question) =>
        Effect.gen(function* () {
          yield* mkdir(dir);
          for (let k = 1; ; k++) {
            const d = path.dirname(at({ kind: "decisionQuestion", decision: k }));
            const created = yield* journaled(
              [d],
              fs.makeDirectory(d).pipe(
                Effect.map(() => true),
                Effect.catch((e) => (alreadyExists(e) ? Effect.succeed(false) : Effect.fail(new FileSystemError({ operation: "create directory", path: d, message: e.message })))),
              ),
            );
            if (!created) continue;
            yield* saveRecord({ kind: "decisionQuestion", decision: k }, { version: VERSION, decision: k, phase: question.phase, label: question.label, question: question.question, options: question.options });
            return k;
          }
        }),
      savePlan: (recorded: RecordedPlan) =>
        Effect.gen(function* () {
          yield* saveRecord({ kind: "planFile" }, { version: VERSION, plan: recorded });
          // plan.md follows plan.json; a reader of plan.md never sees a plan that plan.json does not hold (F2).
          yield* ownWrite(Effect.gen(function* () {
            const temporary = yield* temporaryOf(plan);
            yield* writeText(temporary, renderPlanMarkdown(recorded));
            yield* renameInto(temporary, plan);
          }));
        }),
      loadPlan: () => {
        const file = at({ kind: "planFile" });
        return exists(file).pipe(
          Effect.flatMap((present) =>
            present ? readText(file).pipe(Effect.flatMap((text) => Effect.fromResult(decodeText(file, PlanFile, text))), Effect.map((f) => Option.some(f.plan))) : Effect.succeed(Option.none<RecordedPlan>()),
          ),
        );
      },
      saveAnalysisWrite: (decision, output) => saveRecord({ kind: "analysisWrite", decision }, output),
      saveAnalysis: (decision, analysis) => saveRecord({ kind: "analysis", decision }, { version: VERSION, analysis }),
      saveTerms: (entries) => saveRecord({ kind: "terms" }, { version: VERSION, entries }),
      loadTerms: () => {
        const file = at({ kind: "terms" });
        return exists(file).pipe(
          Effect.flatMap((present) => (present ? readText(file).pipe(Effect.flatMap((text) => Effect.fromResult(decodeText(file, TermsFile, text))), Effect.map((f) => f.entries)) : Effect.succeed([]))),
        );
      },
      loadAnalysis: (decision) => {
        const file = at({ kind: "analysis", decision });
        return readText(file).pipe(Effect.flatMap((text) => Effect.fromResult(decodeText(file, AnalysisFile, text))), Effect.map((f) => f.analysis));
      },
      saveIssueBefore: (text) => saveRecord({ kind: "issueBefore" }, { version: VERSION, title: text.title, text: text.text }),
      loadIssueBefore: () => {
        const file = at({ kind: "issueBefore" });
        return readText(file).pipe(Effect.flatMap((text) => Effect.fromResult(decodeText(file, IssueBeforeFile, text))), Effect.map((f) => ({ title: f.title, text: f.text })));
      },
      saveIssue: (record) => saveRecord({ kind: "issue" }, record),
      loadIssue: () => {
        const file = at({ kind: "issue" });
        return readText(file).pipe(Effect.flatMap((text) => Effect.fromResult(decodeText(file, IssueFile, text))));
      },
      saveCitedIssues: (markdown) => writeRecordText(at({ kind: "cited" }), markdown.replace(/\n$/u, "")),
      saveVerdict: (verdict, record) => saveRecord({ kind: "verdict", verdict }, { version: VERSION, verdict: record }),
      loadVerdict: (verdict) => {
        const file = at({ kind: "verdict", verdict });
        return readText(file).pipe(Effect.flatMap((text) => Effect.fromResult(decodeText(file, VerdictFile, text))), Effect.map((f) => f.verdict));
      },
      saveAmendmentDraft: (draft) => saveRecord({ kind: "amendmentDraft" }, { version: VERSION, draft }),
      loadAmendmentDraft: () => {
        const file = at({ kind: "amendmentDraft" });
        return readText(file).pipe(Effect.flatMap((text) => Effect.fromResult(decodeText(file, AmendmentDraftFile, text))), Effect.map((f) => f.draft));
      },
      saveAmendmentFiling: (record) => saveRecord({ kind: "amendmentFiling" }, { version: VERSION, ...record }),
      saveUnfiledAmendment: (markdown) => writeRecordText(at({ kind: "amendmentUnfiled" }), markdown.replace(/\n$/u, "")),
      saveChoice: (decision, choice) => saveRecord({ kind: "chosen", decision }, { version: VERSION, decision, answer: choice.answer, option: choice.option }),
      readContext: () =>
        Effect.gen(function* () {
          const read = (file: string) => exists(file).pipe(Effect.flatMap((present) => (present ? readText(file) : Effect.succeed(null))));
          return { requirements: yield* read(requirements), plan: yield* read(plan) };
        }),
      readRecordSources: () =>
        Effect.gen(function* () {
          const names = (yield* exists(dir)) ? yield* list(dir) : [];
          const numbered = (pattern: RegExp) =>
            names
              .flatMap((n) => {
                const m = pattern.exec(n);
                return m === null ? [] : [Number(m[1])];
              })
              .sort((a, b) => a - b);
          /** The records listed, in order, each a path relative to the run's records directory; read at the end by one add. */
          const entries: Readonly<{ path: string; format: RecordSource["format"] }>[] = [];
          const listed = (artifact: Artifact, format: RecordSource["format"]) => void entries.push({ path: pathOf(artifact), format });
          /** The names in a subdirectory of the records, in name order, none where it is absent. */
          const namesIn = (sub: string) =>
            Effect.gen(function* () {
              const full = path.join(dir, sub);
              return (yield* exists(full)) ? [...(yield* list(full))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)) : [];
            });
          for (const review of numbered(/^work-review-(\d+)$/u)) {
            const subject = { work: review };
            const files = yield* list(path.join(dir, `work-review-${review}`));
            const batches = files.flatMap((n) => {
              const m = /^in-place-(\d+)\.diff$/u.exec(n);
              return m === null ? [] : [Number(m[1])];
            });
            const diffs: readonly Artifact[] = [{ kind: "changes", phase: review }, { kind: "changesSince", phase: review }, ...batches.map((round): Artifact => ({ kind: "batchChange", phase: review, round }))];
            for (const artifact of diffs) listed(artifact, "diff");
            /** A JSON record's artifact by its name, or null; a name whose artifact's path differs from it is none. */
            const jsonArtifact = (name: string): Readonly<{ round: number; artifact: Artifact }> | null => {
              const patterns: readonly [RegExp, (m: RegExpExecArray) => Artifact][] = [
                [/^in-place-(\d+)\.json$/u, (m) => ({ kind: "inPlaceCorrection", phase: review, round: Number(m[1]) })],
                [/^review-(\d+)\.json$/u, (m) => ({ kind: "review", subject, round: Number(m[1]) })],
                [/^review-(\d+)-(.+)\.json$/u, (m) => ({ kind: "reviewPart", subject, round: Number(m[1]), part: m[2]! })],
                [/^cc-(\d+)\.json$/u, (m) => ({ kind: "response", subject, round: Number(m[1]) })],
                [/^cc-(\d+)-corrective-(\d+)\.json$/u, (m) => ({ kind: "correction", subject, round: Number(m[1]), attempt: Number(m[2]) })],
                [/^cc-(\d+)-investigation-(\d+)\.json$/u, (m) => ({ kind: "investigation", subject, round: Number(m[1]), attempt: Number(m[2]) })],
                [/^round-(\d+)\.json$/u, (m) => ({ kind: "round", subject, round: Number(m[1]) })],
              ];
              for (const [pattern, artifactOf] of patterns) {
                const m = pattern.exec(name);
                if (m === null) continue;
                const artifact = artifactOf(m);
                return pathOf(artifact) === `work-review-${review}/${name}` ? { round: Number(m[1]), artifact } : null;
              }
              return null;
            };
            const jsons = files
              .flatMap((name) => {
                const found = jsonArtifact(name);
                return found === null ? [] : [{ name, ...found }];
              })
              .sort((a, b) => a.round - b.round || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
            for (const { artifact } of jsons) listed(artifact, "json");
          }
          for (const phase of numbered(/^execution-(\d+)$/u)) {
            listed({ kind: "execution", phase }, "json");
            listed({ kind: "reportAmendment", phase }, "json");
          }
          listed({ kind: "feedback" }, "text");
          // Code review 4 (W4-R3-9-1): the plan-phase and refinement records, every one that can hold the project's text;
          // conversation.md, which renders them with Interloq's own lines, is not among them.
          for (const subject of LOG_SUBJECTS) if (subject !== "amendment" && !(typeof subject === "object" && "work" in subject)) listed({ kind: "log", subject }, "json");
          const subjectDirs: readonly string[] = [
            ...numbered(/^planning-(\d+)$/u).map((plan) => subjectDir({ plan })),
            ...(["questions", "questionReading", "terms", "requirements", "update"] as const).map(subjectDir),
            ...numbered(/^verdict-(\d+)$/u).map((verdict) => subjectDir({ verdict })),
            ...numbered(/^decision-(\d+)$/u).map((decision) => subjectDir({ decision })),
          ];
          for (const sub of subjectDirs) for (const name of yield* namesIn(sub)) if (name.endsWith(".json")) entries.push({ path: `${sub}/${name}`, format: "json" });
          for (const kind of ["questions", "terms", "issueBefore", "issue"] as const) listed({ kind }, "json");
          listed({ kind: "cited" }, "text");
          const suites = [...new Set(numbered(/^suite-(\d+)(?:\.log|\.json|-counts\.json)$/u))];
          for (const n of suites) listed({ kind: "suiteLog", n }, "text");
          for (const n of suites) {
            listed({ kind: "suiteRecord", n }, "json");
            listed({ kind: "suiteCountsFile", n }, "json");
          }
          for (const name of yield* namesIn("invalid-replies")) entries.push({ path: `invalid-replies/${name}`, format: "json" });
          listed({ kind: "decisions" }, "text");
          const records: RecordSource[] = [];
          // Each record read on its own: an absent file skipped, one whose read failed with text null.
          for (const entry of entries) {
            const file = path.join(dir, entry.path);
            if (!(yield* Effect.orElseSucceed(exists(file), () => true))) continue;
            records.push({ ...entry, text: yield* Effect.orElseSucceed(readText(file), () => null) });
          }
          return records;
        }),
      readRequirementsText: () => exists(requirements).pipe(Effect.flatMap((present) => (present ? readText(requirements) : Effect.succeed(null)))),
      projectSnapshot: (): Effect.Effect<Snapshot, StoreError> =>
        Effect.gen(function* () {
          const records = (yield* statusRecords()).filter((r) => !excluded(r.path, ignorePaths));
          const entries = new Map<string, { record: (typeof records)[number]; content: WorkingTreeEntry }>();
          for (const record of records) entries.set(record.path, { record, content: yield* inspect(record.path) });
          return { entries };
        }),
      journalMark: Ref.get(journal).pipe(Effect.map((writes) => writes.length)),
      ownWritesSince: (mark) => Ref.get(journal).pipe(Effect.map((writes) => writes.slice(mark))),
      recordsSnapshot: (): Effect.Effect<RecordsSnapshot, StoreError> => recordsRead(snapshotNow),
      recordsBaseline: () =>
        recordsRead(Effect.gen(function* () {
          const snapshot = yield* snapshotNow;
          return { snapshot, mark: (yield* Ref.get(journal)).length };
        })),
      recordsChangedSince: (baseline) =>
        recordsRead(Effect.gen(function* () {
          const current = yield* snapshotNow;
          return compareJournaled(baseline.snapshot, (yield* Ref.get(journal)).slice(baseline.mark), current);
        })),
    };
  });

/** Issue #278: the permits of the records gate; a write takes one, a records read all. */
const RECORD_WRITE_PERMITS = 2 ** 20;

export const storeLayer = (project: string, root: RunRoot, ignorePaths: readonly string[]): Layer.Layer<Store, never, Platform> => Layer.effect(Store, makeStore(project, root, ignorePaths));

/**
 * Creates the records directory of a run, <project>/plan-review/<root>, exclusively: `-2`, `-3`, … while the name
 * exists (as openDecision allocates decision-<k>). Returns the root as created.
 */
export const allocateRunRoot = (projectDir: string, root: RunRoot): Effect.Effect<RunRoot, FileSystemError, Platform> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const records = path.join(path.resolve(projectDir), RECORDS_DIR);
    const runs = path.join(records, RUNS_DIR);
    yield* fs.makeDirectory(runs, { recursive: true }).pipe(Effect.mapError((e) => new FileSystemError({ operation: "create directory", path: runs, message: e.message })));
    for (let k = 1; ; k++) {
      const candidate = suffixedRoot(root, k);
      const d = path.join(records, candidate);
      const created = yield* fs.makeDirectory(d).pipe(
        Effect.map(() => true),
        Effect.catch((e) => (e.reason._tag === "AlreadyExists" ? Effect.succeed(false) : Effect.fail(new FileSystemError({ operation: "create directory", path: d, message: e.message })))),
      );
      if (created) return candidate;
    }
  });
