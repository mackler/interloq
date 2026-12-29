// The catalog of the program's records under <project>/plan-review/ (finding 28 of
// docs/functional-design-review.md): typed identities and one `pathOf`, so that no workflow builds a path. Pure.
import type { Agent } from "./agents.ts";
import { type Figure, figureFileOf } from "./figure.ts";
import type { Brand } from "effect";
import type { RunMode } from "./runMode.ts";

/**
 * A reviewed subject: the question list, the requirements, the plan of one planning phase, the work of one execution
 * phase (the work review), or the analysis of decision k (decision support, numbered across the run).
 */
export type SubjectId = "update" | "amendment" | "questions" | "questionReading" | "terms" | "requirements" | Readonly<{ plan: number }> | Readonly<{ work: number }> | Readonly<{ decision: number }> | Readonly<{ verdict: number }>;
/**
 * A subject whose phase follows from its identity; a decision's phase is where it took place, which its identity does
 * not say, and so is a verdict's (issue #186: numbered across the run, given at a planning phase or an execution phase).
 */
export type PhasedSubject = Exclude<SubjectId, Readonly<{ decision: number }> | Readonly<{ verdict: number }> | "amendment">;

export type Artifact =
  | Readonly<{ kind: "conversation" | "decisions" | "feedback" | "usage" | "questions" | "terms" | "requirements" | "plan" | "planFile" | "checkpoint" | "config" | "parked" | "issue" | "issueBefore" | "cited" }>
  | Readonly<{ kind: "log"; subject: SubjectId }>
  | Readonly<{ kind: "review" | "response" | "round"; subject: SubjectId; round: number }>
  /** The raw reply of corrective turn `attempt` of a round (issue #30), beside the round's response. */
  | Readonly<{ kind: "correction"; subject: SubjectId; round: number; attempt: number }>
  /** The raw reply of investigation turn `attempt` of a round (issue #38), beside the round's response. */
  | Readonly<{ kind: "investigation"; subject: SubjectId; round: number; attempt: number }>
  | Readonly<{ kind: "planWrite" | "execution"; phase: number }>
  /** Issue #267: execution-<k>/report-amendment.json, the amendment of execution k's report by its code review. */
  | Readonly<{ kind: "reportAmendment"; phase: number }>
  /** Issue #269: work-review-<k>/in-place-<n>.json, the batch of corrections code review k made in place at the end of cycle n. */
  | Readonly<{ kind: "inPlaceCorrection"; phase: number; round: number }>
  /**
   * Issue #300: work-review-<k>/in-place-<n>.diff, the change the batch made at the end of cycle n made to the project,
   * from the tree the previous cycle reviewed to the tree after the batch; the batch request is given it.
   */
  | Readonly<{ kind: "batchChange"; phase: number; round: number }>
  /** The tree of the project at the start of the run (Q7), and the change record a work review reads. */
  | Readonly<{ kind: "baseline" }>
  | Readonly<{ kind: "changes"; phase: number }>
  /**
   * Issue #252: the tree code review `phase` last read (written at each cycle), and the change from the tree of the
   * latest earlier code review to the current project, which code review `phase` is given.
   */
  | Readonly<{ kind: "reviewedTree" | "changesSince"; phase: number }>
  /** Issue #252: the raw reply of one part of a code review's cycle, beside the cycle's merged review. */
  | Readonly<{ kind: "reviewPart"; subject: SubjectId; round: number; part: string }>
  /** The output of suite run n, the whole suite Interloq runs after the review of the work finds nothing left to correct (issue #162). */
  | Readonly<{ kind: "suiteLog"; n: number }>
  /**
   * Issue #39: suite run n's counts, as the command itself writes them to the path Interloq names (written outside the
   * store, so not a guarded record), and Interloq's record of them.
   */
  | Readonly<{ kind: "suiteCountsFile" | "suiteRecord"; n: number }>
  | Readonly<{ kind: "invalidReply"; agent: Agent; n: number }>
  /** Decision k: the question and its options, the reviewed analysis, the analysis call's raw output, the user's choice. */
  | Readonly<{ kind: "decisionQuestion" | "analysis" | "analysisWrite" | "chosen"; decision: number }>
  /** Issue #186: verdict n, Claude Code's verdict that the item is not refined, the verdict subject's reviewed file. */
  | Readonly<{ kind: "verdict"; verdict: number }>
  /**
   * Issue #296: amendment/draft.json, the draft of an amendment of a rule that failed (the amendment subject's reviewed
   * file), amendment/issue.json, Interloq's record of its filing, and amendment/unfiled.md, the issue's title and body
   * where it could not be filed or confirmed.
   */
  | Readonly<{ kind: "amendmentDraft" | "amendmentFiling" | "amendmentUnfiled" }>
  /** Issue #98: an option's picture, figures/<sha256 of its markup>.svg, which conversation.md links. */
  | Readonly<{ kind: "figure"; figure: Figure }>;

/** The directory of the records, relative to the project. */
export const RECORDS_DIR = "plan-review";

/**
 * The records directory of one run, relative to plan-review/ (issue #120): `runs/<start time>-<mode>-<item>`, built
 * by runRootOf alone, or that name with the suffix the store adds on a clash (`-2`, `-3`, …). The mode separates the
 * two runs that can be in progress at once, one per mode; the start time separates successive runs of one mode and
 * orders a listing; the item says which item the records belong to; `runs/` keeps every run apart from
 * plan-review/config.json and from the archives and loose files of runs before this change.
 */
export type RunRoot = Brand.Branded<string, "RunRoot">;
/** The directory that holds every run's records directory, relative to plan-review/. */
export const RUNS_DIR = "runs";
/** The chain's state (issue #147), relative to plan-review/: beside runs/, outside every run's records directory. */
export const CHAIN_FILE = "chain.json";
/** The longest item id a root carries; an item id is the adapter's own and may be long. */
const ITEM_IN_ROOT = 40;
/** An item id as a root carries it: its characters outside [A-Za-z0-9] become `_`, cut to ITEM_IN_ROOT; never contains `-`. */
export const itemInRoot = (item: string): string => item.replace(/[^A-Za-z0-9]/g, "_").slice(0, ITEM_IN_ROOT);
/** A run's root: the time with `:` and `.` replaced by `-`, as the archive names had; the item as itemInRoot gives it. Total. */
/** What a records directory belongs to: a run of either mode, or an unattended preparation of an item's questions (issue #131). */
export type RootKind = RunMode | "preparation";
export const runRootOf = (kind: RootKind, item: string, startedAtIso: string): RunRoot =>
  `${RUNS_DIR}/${startedAtIso.replace(/[:.]/g, "-")}-${kind}-${itemInRoot(item)}` as RunRoot;
/**
 * The roots of the item's implementation runs among the entry names of plan-review/runs/ (issue #180), without the
 * run's own root, newest first: by the time part descending (its fixed-width form sorts as text), then by the clash
 * suffix descending (none counting as 1). Since the item part never contains `-`, a trailing `-<k>` is the suffix.
 */
export const implementationRootsOf = (names: readonly string[], item: string, own: RunRoot): readonly RunRoot[] => {
  // The item part is [A-Za-z0-9_] only, so it needs no escaping in the pattern.
  const pattern = new RegExp(`^(\\d{4}-\\d{2}-\\d{2}T\\d{2}-\\d{2}-\\d{2}-\\d{3}Z)-implementation-${itemInRoot(item)}(?:-([2-9]|[1-9]\\d+))?$`);
  const runs = names.flatMap((name) => {
    const m = pattern.exec(name);
    const root = `${RUNS_DIR}/${name}` as RunRoot;
    return m === null || root === own ? [] : [{ root, time: m[1], k: m[2] === undefined ? 1 : Number(m[2]) }];
  });
  return [...runs].sort((a, b) => (a.time === b.time ? b.k - a.k : a.time < b.time ? 1 : -1)).map((r) => r.root);
};
/** A root with the suffix that the store adds when the name exists: `-2` for k = 2. */
export const suffixedRoot = (root: RunRoot, k: number): RunRoot => (k <= 1 ? root : (`${root}-${k}` as RunRoot));
/** The path of an artifact of a run as messages and prompts name it, relative to the project: `plan-review/<root>/<path>`. */
/** Issue #44: a run's records directory in its project, `<project>/plan-review/<root>`, which the store and the run manager share. */
export const recordsDirOf = (project: string, root: RunRoot): string => `${project}/${RECORDS_DIR}/${root}`;
export const recordPath = (root: RunRoot, artifact: Artifact): string => `${RECORDS_DIR}/${root}/${pathOf(artifact)}`;

/** The phase recorded in a subject's log entries: 0 for the question list and the requirements. */
export const phaseOf = (subject: PhasedSubject): number => (typeof subject !== "object" ? 0 : "plan" in subject ? subject.plan : subject.work);
/** The subdirectory of plan-review/ that holds a subject's round files. */
export const subjectDir = (subject: SubjectId): string =>
  subject === "update"
    ? "update-check"
    : subject === "amendment"
    ? "amendment"
    : subject === "questions"
    ? "question-review"
    : subject === "questionReading"
    ? "question-reading"
    : subject === "terms"
      ? "terms-review"
      : subject === "requirements"
      ? "requirements-review"
      : "plan" in subject
        ? `planning-${subject.plan}`
        : "work" in subject
          ? `work-review-${subject.work}`
          : "verdict" in subject
            ? `verdict-${subject.verdict}`
            : `decision-${subject.decision}`;
const VERDICT_DIR = /^verdict-([1-9][0-9]*)$/;
const PLANNING_DIR = /^planning-([1-9][0-9]*)$/;
const WORK_DIR = /^work-review-([1-9][0-9]*)$/;
const DECISION_DIR = /^decision-([1-9][0-9]*)$/;
/** The subject of a subdirectory name, or null for a name that is not one. */
export const subjectOf = (dirName: string): SubjectId | null => {
  if (dirName === "update-check") return "update";
  if (dirName === "amendment") return "amendment";
  if (dirName === "question-review") return "questions";
  if (dirName === "question-reading") return "questionReading";
  if (dirName === "terms-review") return "terms";
  if (dirName === "requirements-review") return "requirements";
  const planning = PLANNING_DIR.exec(dirName);
  if (planning !== null) return { plan: Number(planning[1]) };
  const work = WORK_DIR.exec(dirName);
  if (work !== null) return { work: Number(work[1]) };
  const verdict = VERDICT_DIR.exec(dirName);
  if (verdict !== null) return { verdict: Number(verdict[1]) };
  const decision = DECISION_DIR.exec(dirName);
  return decision === null ? null : { decision: Number(decision[1]) };
};
/** The file a subject's review reads. */
export const reviewedFile = (subject: SubjectId): Artifact =>
  subject === "update"
    ? { kind: "issue" }
    : subject === "amendment"
    ? { kind: "amendmentDraft" }
    : subject === "questions" || subject === "terms" || subject === "requirements"
    ? { kind: subject }
    : subject === "questionReading"
    ? { kind: "questions" }
    : "plan" in subject
      ? { kind: "planFile" }
      : "work" in subject
        ? { kind: "changes", phase: subject.work }
        : "verdict" in subject
          ? { kind: "verdict", verdict: subject.verdict }
          : { kind: "analysis", decision: subject.decision };
const FIXED: Record<Extract<Artifact, { kind: string }>["kind"] & ("conversation" | "decisions" | "feedback" | "usage" | "questions" | "terms" | "requirements" | "plan" | "planFile" | "checkpoint" | "config" | "parked" | "issue" | "issueBefore" | "cited"), string> = {
  conversation: "conversation.md",
  decisions: "user-decisions.md",
  feedback: "reviewer-feedback.md",
  usage: "usage.jsonl",
  questions: "questions.json",
  /** The explanations of the agreed questions' terms, the terms subject's reviewed file (S17, issue #36). */
  terms: "terms.json",
  requirements: "requirements.md",
  /** Rendered from plan.json for the developer to read (issue #6, F2). */
  plan: "plan.md",
  /** The plan with the status of each step, the plan subject's reviewed file (issue #6, F1). */
  planFile: "plan.json",
  checkpoint: "checkpoint.json",
  config: "config.json",
  /** The record of the parking of a halted run's work (issue #147), written after the run ended. */
  parked: "parked.json",
  /** Issue #216: the issue's title and text as Bring Up to Date now holds them, the update subject's reviewed file. */
  issue: "issue.json",
  /** Issue #216: the issue's title and text as read when the run began. */
  issueBefore: "issue-before.json",
  /** Issue #216: the issues the item cites, two levels deep, as read. */
  cited: "cited-issues.md",
};
const ROUND_FILE = { review: "review", response: "cc", round: "round" } as const;
/** The path of an artifact relative to plan-review/, with "/" separators. */
export const pathOf = (artifact: Artifact): string => {
  switch (artifact.kind) {
    case "log":
      return artifact.subject === "update"
        ? "update-log.json"
        : artifact.subject === "amendment"
        ? "amendment-log.json"
        : artifact.subject === "questions"
        ? "questions-log.json"
        : artifact.subject === "questionReading"
        ? "question-reading-log.json"
        : artifact.subject === "terms"
          ? "terms-log.json"
          : artifact.subject === "requirements"
          ? "requirements-log.json"
          : "plan" in artifact.subject
            ? "issue-log.json"
            : "work" in artifact.subject
              ? "work-review-log.json"
              : "verdict" in artifact.subject
                ? "verdict-log.json"
                : "decision-log.json";
    case "review":
    case "response":
    case "round":
      return `${subjectDir(artifact.subject)}/${ROUND_FILE[artifact.kind]}-${artifact.round}.json`;
    case "correction":
      return `${subjectDir(artifact.subject)}/${ROUND_FILE.response}-${artifact.round}-corrective-${artifact.attempt}.json`;
    case "investigation":
      return `${subjectDir(artifact.subject)}/${ROUND_FILE.response}-${artifact.round}-investigation-${artifact.attempt}.json`;
    case "planWrite":
      return `planning-${artifact.phase}/cc-0.json`;
    case "execution":
      return `execution-${artifact.phase}/result.json`;
    case "reportAmendment":
      return `execution-${artifact.phase}/report-amendment.json`;
    case "inPlaceCorrection":
      return `${subjectDir({ work: artifact.phase })}/in-place-${artifact.round}.json`;
    case "batchChange":
      return `${subjectDir({ work: artifact.phase })}/in-place-${artifact.round}.diff`;
    case "baseline":
      return "baseline.json";
    case "changes":
      return `work-review-${artifact.phase}/changes.diff`;
    case "reviewedTree":
      return `work-review-${artifact.phase}/tree.json`;
    case "changesSince":
      return `work-review-${artifact.phase}/since-previous.diff`;
    case "reviewPart":
      return `${subjectDir(artifact.subject)}/${ROUND_FILE.review}-${artifact.round}-${artifact.part}.json`;
    case "suiteLog":
      return `suite-${artifact.n}.log`;
    case "suiteCountsFile":
      return `suite-${artifact.n}-counts.json`;
    case "suiteRecord":
      return `suite-${artifact.n}.json`;
    case "invalidReply":
      return `invalid-replies/${artifact.agent}-${artifact.n}.json`;
    case "decisionQuestion":
      return `decision-${artifact.decision}/question.json`;
    case "analysis":
      return `decision-${artifact.decision}/analysis.json`;
    case "analysisWrite":
      return `decision-${artifact.decision}/cc-0.json`;
    case "chosen":
      return `decision-${artifact.decision}/chosen.json`;
    case "verdict":
      return `verdict-${artifact.verdict}/verdict.json`;
    case "amendmentDraft":
      return "amendment/draft.json";
    case "amendmentFiling":
      return "amendment/issue.json";
    case "amendmentUnfiled":
      return "amendment/unfiled.md";
    case "figure":
      // The one source of the path, which the record's link uses too (figureMarkdown of src/render.ts).
      return figureFileOf(artifact.figure);
    default:
      return FIXED[artifact.kind];
  }
};
/** The ten issue logs (one subject of each; issue #186 adds the verdicts', issue #216 the update's, issue #166 the question reading's, issue #296 the amendment's). */
export const LOG_SUBJECTS: readonly SubjectId[] = [{ plan: 1 }, "update", "questions", "questionReading", "terms", "requirements", { work: 1 }, { decision: 1 }, { verdict: 1 }, "amendment"];

/**
 * Whether a path relative to a run's records directory is a record that a read-only call must leave unchanged (finding
 * 1 of docs/gui-review.md). Exempt: what the program itself writes during a call (usage.jsonl; invalid-replies/,
 * written before a repair turn). Every other path is guarded, a kind added later included. No archive lives inside a
 * run's directory (issue #120).
 */
/** Issue #39: a suite run's counts file, which the command writes outside the store's journal. */
const SUITE_COUNTS_FILE = /^suite-\d+-counts\.json$/u;
export const guardedRecord = (relPath: string): boolean =>
  relPath !== pathOf({ kind: "usage" }) && relPath !== pathOf({ kind: "parked" }) && !SUITE_COUNTS_FILE.test(relPath) && relPath !== "invalid-replies" && !relPath.startsWith("invalid-replies/");
