// Issue #264: the dashboard's notice of a long wait for a usage limit (pure): where a wait's stated end is more than an
// hour away, the notice names the end, what ends the wait at once, and what Stop task does. It asserts nothing more.
import type { Agent } from "../../src/agents.ts";
import type { RunMode } from "../../src/runMode.ts";
import type { RunView } from "./state.ts";

/** A wait is long, and announced, where its stated end is more than this after the refusal: a constant, not a setting. */
export const LONG_WAIT_MS = 3_600_000;

/** What the notice shows: the agent and its limit, the refusal's time and the wait's end, the refusal's link, the run's mode. */
export type LongWaitNotice = Readonly<{ agent: Agent; limitType: string | null; fromMs: number; untilMs: number; url: string | null; mode: RunMode }>;

/** The notice of a run's wait: one where the run is in progress and waits for a stated reset more than an hour away. */
export const longWaitNoticeOf = (run: RunView): LongWaitNotice | null => {
  const wait = run.limitWait;
  if (run.ended !== null || run.mode === null || wait === null || wait.basis.kind !== "reset" || wait.untilMs - wait.fromMs <= LONG_WAIT_MS) return null;
  return { agent: wait.agent, limitType: wait.limitType, fromMs: wait.fromMs, untilMs: wait.untilMs, url: wait.refusalUrl, mode: run.mode };
};
