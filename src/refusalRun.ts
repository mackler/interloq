// A run of refusals for a limit (issue #264): consecutive refusals of one call that share the agent, the limit type and
// the reset, so that its later refusals are written as one line replaced in place rather than one line per try. Pure.
// The message is not compared, since a Codex message carries the CLI's exit text, which varies per try.
import type { Agent } from "./agents.ts";
import type { UsageLimited } from "./errors.ts";
import type { LimitReset } from "./limitReset.ts";
import type { ConversationEntry } from "./services.ts";

/**
 * A run of refusals: its agent, limit type and reset, how many refusals it holds, the times of its first and latest,
 * and `entry`, the store's key of its aggregate entry in conversation.md, null before its second refusal (W4-R2-1).
 */
export type RefusalRun = Readonly<{ agent: Agent; limitType: string | null; reset: LimitReset; count: number; firstMs: number; latestMs: number; entry: ConversationEntry | null }>;

/** Whether two resets are the same, field by field. */
export const sameReset = (a: LimitReset, b: LimitReset): boolean => {
  switch (a.kind) {
    case "instant":
      return b.kind === "instant" && a.atMs === b.atMs;
    case "timeOfDay":
      return b.kind === "timeOfDay" && a.at.zone === b.at.zone && a.at.time.hour === b.at.time.hour && a.at.time.minute === b.at.time.minute;
    case "localTime":
      return (
        b.kind === "localTime" &&
        a.at.zone === b.at.zone &&
        a.at.time.hour === b.at.time.hour &&
        a.at.time.minute === b.at.time.minute &&
        (a.at.date === null ? b.at.date === null : b.at.date !== null && a.at.date.year === b.at.date.year && a.at.date.month === b.at.date.month && a.at.date.day === b.at.date.day)
      );
    case "unknown":
      return b.kind === "unknown";
  }
};

/** Whether a refusal continues a run: the same agent, limit type and reset. */
export const sameLimit = (run: RefusalRun, error: UsageLimited): boolean =>
  run.agent === error.agent && run.limitType === error.limitType && sameReset(run.reset, error.reset);

/** The run a refusal at `atMs` leaves: the run continued where it is the same limit, else a new run of one refusal. */
export const refusalRunAfter = (run: RefusalRun | null, error: UsageLimited, atMs: number): RefusalRun =>
  run !== null && sameLimit(run, error)
    ? { ...run, count: run.count + 1, latestMs: atMs }
    : { agent: error.agent, limitType: error.limitType, reset: error.reset, count: 1, firstMs: atMs, latestMs: atMs, entry: null };
