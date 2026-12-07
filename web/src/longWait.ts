// Issue #264: the dashboard's notice of a long wait for a usage limit (pure): where a wait's stated end is more than an
// hour away, the notice names the end, what ends the wait at once, and what Stop task does. It asserts nothing more.
import type { Agent } from "../../src/agents.ts";
import type { RunMode } from "../../src/runMode.ts";
import { LONG_WAIT_MS, type RunView, shownLimitWait } from "./state.ts";

/** The length past which a wait is long, stated once in web/src/state.ts, where the shown wait is chosen by it. */
export { LONG_WAIT_MS } from "./state.ts";

/** What the notice shows: the agent and its limit, the refusal's time and the wait's end, the refusal's link, the run's mode. */
export type LongWaitNotice = Readonly<{ agent: Agent; limitType: string | null; fromMs: number; untilMs: number; url: string | null; mode: RunMode }>;

/** The notice of a run's wait: one where the run is in progress and waits for a stated reset more than an hour away. */
export const longWaitNoticeOf = (run: RunView): LongWaitNotice | null => {
  // Issue #264 (W2-R3-1): the wait the status line shows, so the notice and Try again now concern one wait.
  const wait = shownLimitWait(run);
  if (run.ended !== null || run.mode === null || wait === null || wait.basis.kind !== "reset" || wait.untilMs - wait.fromMs <= LONG_WAIT_MS) return null;
  return { agent: wait.agent, limitType: wait.limitType, fromMs: wait.fromMs, untilMs: wait.untilMs, url: wait.refusalUrl, mode: run.mode };
};
