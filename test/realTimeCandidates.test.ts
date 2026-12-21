// Issue #258 (S13): the tests that may still lean on real time. A scan of every test/*.ts and web/src/*.test.ts file for
// a sleep or timer of a literal or named duration, a one-second answer wait, a Ui on a held clock and a race; each match
// is moved onto a test clock or allowed below with its reason, and an entry no longer matched fails, so the list never
// outlives its cases.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { test } from "node:test";

const root = new URL("../", import.meta.url);
const SELF = "test/realTimeCandidates.test.ts";
const CANDIDATE = /\b(sleep|setTimeout)\([^)]*\b[0-9][0-9_]{1,5}\)|answerTimeoutSeconds: 1\b|withTiming\(|\bsleep\([A-Za-z_][\w.]*( \* [0-9]+)?\)|Promise\.race\(/g;

const PAUSE = "a pause that lets the program's own work run before the test asserts that something did not happen, or before it opens a gate; it asserts no duration, so load can only delay what it waits for";
const RACE = "a race of the awaited event against the run's end or a hang bound; it asserts no duration and fails only where the program never reaches the event";
const FAKE = "a delay inside a fake or a gate's release that orders the scripted steps; nothing asserts its length";
const YIELD = "a yield in a loop bounded by a count of polls or a counting clock; it asserts no duration";
const REAL = "a real-process test, whose processes keep real time";
const HELD = "the configured one-second wait, counted down on a held or instant clock (S13)";
const TIMING = "webUi.test.ts's Ui on the held clock (S13)";
const S14 = "moved by S14";

/** Each match the scan finds, `<file>: <match>`, with the reason it may stay. */
export const ALLOWED_REAL_TIME: ReadonlyMap<string, string> = new Map([
  ["test/chain.scenario.test.ts: answerTimeoutSeconds: 1", HELD],
  ["test/chain.scenario.test.ts: sleep(100)", PAUSE],
  ["test/chain.scenario.test.ts: sleep(200)", PAUSE],
  ["test/chain.scenario.test.ts: sleep(300)", PAUSE],
  ["test/chain.scenario.test.ts: sleep(50)", PAUSE],
  ["test/chain.scenario.test.ts: sleep(500)", PAUSE],
  ["test/claude.test.ts: Promise.race(", S14],
  ["test/claude.test.ts: sleep(10)", S14],
  ["test/claude.test.ts: sleep(10_000)", S14],
  ["test/claude.test.ts: sleep(150)", S14],
  ["test/claude.test.ts: sleep(2_000)", S14],
  ["test/claude.test.ts: sleep(50)", S14],
  ["test/claude.test.ts: sleep(BOUND * 2)", S14],
  ["test/codex.test.ts: sleep(10)", PAUSE],
  ["test/codexExec.test.ts: sleep(20)", REAL],
  ["test/codexExec.test.ts: sleep(settle)", REAL],
  ["test/codexLimit.scenario.test.ts: Promise.race(", RACE],
  ["test/codexLogStatus.scenario.test.ts: Promise.race(", RACE],
  ["test/codexRateLimit.scenario.test.ts: Promise.race(", RACE],
  ["test/commitCheck.scenario.test.ts: Promise.race(", RACE],
  ["test/completeReview.scenario.test.ts: Promise.race(", RACE],
  ["test/concurrentLimitWaits.scenario.test.ts: Promise.race(", RACE],
  ["test/concurrentLimitWaits.scenario.test.ts: setTimeout(r, 100)", PAUSE],
  ["test/concurrentRefusalRuns.scenario.test.ts: Promise.race(", RACE],
  ["test/contextFull.scenario.test.ts: setTimeout(release, 300)", FAKE],
  ["test/continuing.scenario.test.ts: Promise.race(", RACE],
  ["test/continuing.scenario.test.ts: sleep(10)", PAUSE],
  ["test/continuing.scenario.test.ts: sleep(30_000)", RACE],
  ["test/decisionAbandon.scenario.test.ts: sleep(100)", FAKE],
  ["test/ending.scenario.test.ts: sleep(10)", PAUSE],
  ["test/ending.scenario.test.ts: sleep(20)", PAUSE],
  ["test/firstAnnouncement.scenario.test.ts: Promise.race(", RACE],
  ["test/firstAnnouncement.scenario.test.ts: setTimeout(r, 200)", PAUSE],
  ["test/firstClarification.scenario.test.ts: setTimeout(release, 100)", FAKE],
  ["test/helpers.ts: Promise.race(", RACE],
  ["test/itemReturn.scenario.test.ts: sleep(10)", PAUSE],
  ["test/itemReturn.scenario.test.ts: sleep(20)", PAUSE],
  ["test/limitRefusalRun.scenario.test.ts: Promise.race(", RACE],
  ["test/limitRefusalRun.scenario.test.ts: setTimeout(r, 200)", PAUSE],
  ["test/narration.scenario.test.ts: sleep(100)", PAUSE],
  ["test/narration.scenario.test.ts: sleep(50)", YIELD],
  ["test/networkOutage.scenario.test.ts: Promise.race(", RACE],
  ["test/preparation.manager.scenario.test.ts: sleep(200)", PAUSE],
  ["test/preparation.manager.scenario.test.ts: sleep(300)", PAUSE],
  ["test/preparation.scenario.test.ts: setTimeout(r, 10)", YIELD],
  ["test/preparationPass.test.ts: setTimeout(r, 50)", PAUSE],
  ["test/preparationUi.test.ts: setTimeout(r, 20)", PAUSE],
  ["test/program.test.ts: Promise.race(", RACE],
  ["test/program.test.ts: sleep(10)", PAUSE],
  ["test/program.test.ts: sleep(30_000)", RACE],
  ["test/rateLimitWaiting.test.ts: Promise.race(", RACE],
  ["test/rateLimitWaiting.test.ts: setTimeout(resolve, 50)", PAUSE],
  ["test/recordsOnlyCorrection.scenario.test.ts: setTimeout(r, 150)", PAUSE],
  ["test/recordsOnlyCorrection.scenario.test.ts: setTimeout(r, 200)", PAUSE],
  ["test/replayCapacity.test.ts: sleep(10)", YIELD],
  ["test/retry.test.ts: Promise.race(", RACE],
  ["test/retry.test.ts: setTimeout(r, 100)", PAUSE],
  ["test/retry.test.ts: setTimeout(r, 20)", FAKE],
  ["test/retry.test.ts: setTimeout(r, 50)", PAUSE],
  ["test/reviewContinues.scenario.test.ts: sleep(200)", PAUSE],
  ["test/run.test.ts: Promise.race(", RACE],
  ["test/runManager.test.ts: Promise.race(", RACE],
  ["test/runManager.test.ts: answerTimeoutSeconds: 1", HELD],
  ["test/runManager.test.ts: sleep(10)", YIELD],
  ["test/runManager.test.ts: sleep(100)", PAUSE],
  ["test/runManager.test.ts: sleep(50)", PAUSE],
  ["test/runManager.test.ts: sleep(5_000)", RACE],
  ["test/state.test.ts: setTimeout(r, 100)", PAUSE],
  ["test/store.test.ts: Promise.race(", RACE],
  ["test/suite.scenario.test.ts: setTimeout(releaseLine, 30)", FAKE],
  ["test/suite.scenario.test.ts: sleep(50)", YIELD],
  ["test/suiteExec.test.ts: sleep(10)", REAL],
  ["test/suiteExec.test.ts: sleep(100)", REAL],
  ["test/suiteExec.test.ts: sleep(20)", REAL],
  ["test/suiteExec.test.ts: sleep(200)", REAL],
  ["test/suiteExec.test.ts: sleep(50)", REAL],
  ["test/suiteExec.test.ts: sleep(800)", REAL],
  ["test/suitePartsHarness.ts: Promise.race(", RACE],
  ["test/suitePartsHarness.ts: sleep(10)", YIELD],
  ["test/trackerRetry.test.ts: setTimeout(res, 20)", FAKE],
  ["test/trackerRetry.test.ts: setTimeout(res, 50)", PAUSE],
  ["test/usageLimit.scenario.test.ts: Promise.race(", RACE],
  ["test/webServer.test.ts: sleep(100)", PAUSE],
  ["test/webServer.test.ts: sleep(50)", PAUSE],
  ["test/webUi.test.ts: sleep(10)", PAUSE],
  ["test/webUi.test.ts: withTiming(", TIMING],
]);

const files = (dir: string, keep: (name: string) => boolean): string[] =>
  fs.readdirSync(new URL(dir, root), { withFileTypes: true }).flatMap((e) => (e.isFile() && keep(e.name) ? [`${dir}${e.name}`] : []));

const candidates = (): readonly string[] =>
  [...new Set(
    [...files("test/", (n) => n.endsWith(".ts")), ...files("web/src/", (n) => n.endsWith(".test.ts"))]
      .filter((f) => f !== SELF)
      .flatMap((f) => [...fs.readFileSync(new URL(f, root), "utf8").matchAll(CANDIDATE)].map((m) => `${f}: ${m[0]}`)),
  )].sort();

test("every test's lean on real time is moved onto a test clock or allowed with its reason", () => {
  assert.deepEqual(candidates(), [...ALLOWED_REAL_TIME.keys()].sort());
});
