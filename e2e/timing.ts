// Every timing of the end-to-end tests, in one place (issue #258). Each value is the one the tests used before, sized for
// the load of the parallel suite (c64b4e5); this module only names them. It imports nothing, so playwright.config.ts,
// the specs and the scenario server read it alike. test/ci.test.ts pins Playwright's timeout and expect.timeout to it.

/** One wait for a condition, the page's or Playwright's: expect.timeout, and toHaveEnded's argument. */
export const EXPECT_WAIT_MS = 60_000;
/** A shorter wait for a condition the scenario reaches within a few seconds when unloaded. */
export const SHORT_WAIT_MS = 30_000;
/** A wait for a page change that follows one click or one frame. */
export const QUICK_WAIT_MS = 10_000;
/** A brief assertion or click, retried by its caller where it may miss. */
export const BRIEF_ASSERT_MS = 5_000;
/** The settings menu's attribute waits in closeSettings and toTheList. */
export const SETTINGS_WAIT_MS = 2_000;
/** A check whose absence is the ordinary case: whether Stop task is enabled. */
export const INSTANT_CHECK_MS = 1_000;
/** Every test's timeout (playwright.config.ts), unless a tier below raises it. */
export const TEST_TIMEOUT_MS_E2E = 360_000;
/** The scenario servers' start (playwright.config.ts's webServer timeout). */
export const SERVER_START_TIMEOUT_MS = 120_000;
/** The wait for the `long` scenario's first prompt: its run reaches its idle pause only after its review cycles, about
 * 1.3 s each under the suite's load (suite run 2 of issue #13's run, 4 Nov 2026). The one source for both spec files. */
export const LONG_FIRST_PROMPT_MS = 300_000;
/** The timeout of every test of a `long` server: the first prompt's wait plus the rest of the test. */
export const LONG_TEST_TIMEOUT_MS = 480_000;
/** The wait for a scripted run of several phases to end, or to reach its execution, under the suite's load: in issue
 * #219's suite run 2 six phases at about 13 s a review cycle did not end within the default 60 s. */
export const WHOLE_RUN_END_MS = 240_000;
/** The run spec's tests that wait for a whole run's end: that wait and three minutes more. */
export const RUN_SPEC_WHOLE_RUN_TEST_TIMEOUT_MS = WHOLE_RUN_END_MS + 180_000;
/** The layout spec's tests that wait for a whole run's end: that wait and two minutes more. */
export const LAYOUT_WHOLE_RUN_TEST_TIMEOUT_MS = WHOLE_RUN_END_MS + 120_000;
/** L36's timeout: the live panel's 1,000 lines under the suite's load (issue #13's run). */
export const LIVE_OUTPUT_TEST_TIMEOUT_MS = 900_000;
/** L36's wait for the long-named process, and for the panel's 1,000 lines (issue #163's run). */
export const LIVE_FIRST_PROCESS_MS = 180_000;
export const LIVE_LINES_MS = 330_000;
/** L37's timeout: the compact panel under its question after four answered questions. */
export const COMPACT_OUTPUT_TEST_TIMEOUT_MS = 600_000;
/** A scenario server's hold of a planning call, and of a code-review part's next call. */
export const PLANNING_HOLD_MS = 20_000;
export const CALL_HOLD_MS = 5_000;
/** A pause after an event the page must ignore, long enough for the page to have acted on it had it not ignored it. */
export const SETTLE_PAUSE_MS = 300;
/** The interval of an in-page loop that asks the server again for a run's replay until it holds an event. */
export const PAGE_POLL_MS = 500;
/** The same loop's interval where it waits for a call's end, which follows a held call within seconds. */
export const FAST_PAGE_POLL_MS = 250;
/** How often a scenario server checks that the Playwright runner that started it still exists (suite run 9 of #219). */
export const RUNNER_CHECK_MS = 1_000;
/** The suiteParts scenario's staged suite (issue #261): the wait before its first part starts, long enough for test (42)
 * to see all three parts listed not started before any runs. */
export const SUITE_PART_FIRST_DELAY_MS = 6_000;
/** The same suite's wait before each later start or end of a part, long enough for the page to show each state. */
export const SUITE_PART_NEXT_DELAY_MS = 3_000;
/** The suitePartsLayout and suitePartsShortLayout suites' wait before each line, which only orders the lines for L50 to
 * L50b, which measure the rows once part 2 runs. */
export const SUITE_PART_LAYOUT_DELAY_MS = 1_000;
/** How often the liveOutput scenarios' scripted process prints a tick, in milliseconds (issue #221). */
export const LIVE_TICK_MS = 300;
