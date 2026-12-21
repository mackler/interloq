// The paragraphs of the "longChoices" scenario (issue #12), the long step label of the "planSteps" scenario (issue
// #116), and the long item of every scenario's tracker (issue #125), shared by e2e/server.ts, e2e/ports.ts and
// e2e/layout.spec.ts.

/** A plan step's label long enough to wrap in the rail's 14rem column, as the live run's labels did (issue #116). */
/** Issue #40: a long command line with a long run without spaces or hyphens, which the note on Claude Code's message must wrap. */
export const NARRATION_LONG_COMMAND = `npx playwright test e2e/layout.spec.ts --grep=${"/workspace/scratch/a_very_long_path_segment_without_any_space_or_hyphen".repeat(6)}`;
export const LONG_STEP_LABEL = "The store, which keeps the plan and its records on disk between two runs";

/**
 * An item's title long enough to wrap in a tab's list at every tested width, 1280 px included, where the list is at
 * most 56rem wide, and a body whose excerpt wraps too (issue #125): a row sized for one line of each overlapped the next.
 */
export const LONG_ITEM_TITLE = "A tab's item list overlaps its rows when a title is long enough to wrap onto a second line, so its supporting text is drawn over the next item's title and a reader cannot tell which excerpt belongs to which issue";
export const LONG_ITEM_BODY = "Every item in a tab's list whose title wraps to a second line has its supporting text drawn on top of the next item's title. The list is unreadable where it overlaps, and the overlapping text belongs to two different issues. A fix must keep every title readable.";

/** Three numbered answers of a paragraph each, one with a long unbroken path (issue #12). */
export const LONG_ANSWERS = [
  "1. Absolute clock time: the local time the message was published, shown in the message header. It never changes, so it needs no timer and no screen-reader handling for changing text, and it reads the same in the replay as it did live.",
  "2. Relative time: how long ago the message was published, such as five minutes ago, updated by a timer while the page is open. It answers the question of recency at a glance but changes under the reader, which needs care for assistive technology.",
  "3. Both, with the absolute time in the header and the relative time as its title; the configuration lives in /workspace/plan-review/archive-2026-09-27T19-14-30-277Z/work-review-1/changes.diff and nowhere else, so that nothing else has to change.",
] as const;

/** Issue #221: the live panel's scenarios: a process name of 200 characters, which no line may cut. */
export const LIVE_LONG_NAME = "npm run test:unit -- " + Array.from({ length: 12 }, (_, i) => `test/part${i + 1}.test.ts`).join(" ").slice(0, 161) + " && echo done-200x";
/** The text of the colored line, red in the process's output. */
export const LIVE_RED_TEXT = "red line";
/** The length of the long line, which the panel wraps and never cuts. */
export const LIVE_LONG_LINE = 700;
/** How often the scripted process prints a tick, in milliseconds: a named tier of e2e/timing.ts, re-exported. */
export { LIVE_TICK_MS } from "./timing.ts";

/** Issue #41: the sentence that ends the timing statement of the argumentStructure scenario, which L47 looks for last. */
export const ARGUMENT_TIMING_MARKER = "This is the last sentence of the timing statement.";

/** Issue #243 (suite run 2): Claude Code's own question the "long" scenario ends waiting on, which L4–L6 assert. */
export const LONG_RUN_QUESTION = "Which database should the service use?";

/** Issue #261: the parts the suiteParts server's suite announces, and the layout server's, long enough to wrap in a 14rem rail. */
export const SUITE_PART_NAMES = ["npm run test:unit", "npm run test:web", "npm run test:cli"] as const;
/** Issue #261 (S93): the suitePartsShortLayout server's parts, one letter each, so a running part's time fits beside its name unless the CSS puts it below. */
export const SUITE_PART_SHORT_NAMES = ["a", "b", "c"] as const;
export const SUITE_PART_LONG_NAMES = [
  "npm run test:unit -- the scenarios of every review loop of the program",
  "npm run test:web -- the components of the page mounted in jsdom",
  "npm run test:cli -- the developer's command over temporary repositories",
] as const;
