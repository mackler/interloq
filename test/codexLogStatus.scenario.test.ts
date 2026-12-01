// Issue #270: the halt of the implementation run of #261. A code review's parts, each refused once with a recorded 429
// whose CLI's exit text names websocket 403s, wait out the rate limit as behavior 14 says, nothing asked, and the run
// ends 0 once Codex accepts. The scripted turns fail by the adapter's own mapping (turnFailure of src/codex.ts).
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Clock, Effect } from "effect";
import { CODEX_RATE_LIMIT_TYPE, USAGE_LIMIT_RETRY_SECONDS } from "../src/limitReset.ts";
import { program } from "../src/program.ts";
import * as prompts from "../src/prompts.ts";
import { REVIEW_PURPOSE } from "../src/services.ts";
import type { UiEvent } from "../src/uiEvents.ts";
import { HALT, HALTED_TEXT } from "./codexHalt270.ts";
import { fakeTrackerOf, finished, scriptedItem, scriptedStart, steppingClock, tempRepo, testWiring } from "./helpers.ts";

const START = Date.UTC(2026, 10, 27, 0, 13);
const read = (dir: string, file: string) => fs.readFileSync(path.join(dir, file), "utf8");
type Waiting = Extract<UiEvent, { _tag: "UsageLimitWaiting" }>;

test("a code review whose two parts are refused with #261's halt waits for each, says the wait, and ends 0", async () => {
  const { wiring, probe } = testWiring(tempRepo(), {
    tracker: fakeTrackerOf([scriptedItem]),
    steps: [{ output: { questions_for_user: [] }, plan: "v1" }],
    reviews: [{ issues: [] }, { issues: [], failure: HALT }, { issues: [] }],
    partReviews: { "step-S1": [{ issues: [], failure: HALT }, { issues: [] }] },
    execs: [finished],
    execScripts: [{ reports: [["S1", "started"], ["S1", "done"]] }],
  });
  const { clock, sleeps } = steppingClock(START);
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)).pipe(Effect.provideService(Clock.Clock, clock)));
  assert.equal(code, 0);
  assert.deepEqual(probe.ui.asked, []);
  const waits = probe.ui.notified.filter((e): e is Waiting => e._tag === "UsageLimitWaiting");
  assert.deepEqual(
    waits.map((w) => [w.agent, w.purpose, w.limitType, w.basis.kind]),
    [
      ["codex", REVIEW_PURPOSE, CODEX_RATE_LIMIT_TYPE, "noKnownEnd"],
      ["codex", REVIEW_PURPOSE, CODEX_RATE_LIMIT_TYPE, "noKnownEnd"],
    ],
  );
  const conversation = read(probe.dir, "conversation.md");
  const refusal = prompts.limitRefusalLine("codex", HALTED_TEXT);
  for (const said of [refusal, ...waits.map((w) => prompts.usageLimitWaitLine("codex", CODEX_RATE_LIMIT_TYPE, w.basis, w.untilMs))]) {
    assert.ok(probe.ui.said.includes(said), said);
    assert.ok(conversation.includes(said), said);
  }
  const usageWaits = read(probe.dir, "usage.jsonl").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l.kind === "usage_limit_wait");
  assert.deepEqual(usageWaits.map((w) => [w.agent, w.limit_type, w.outcome]), [
    ["codex", CODEX_RATE_LIMIT_TYPE, "elapsed"],
    ["codex", CODEX_RATE_LIMIT_TYPE, "elapsed"],
  ]);
  // The two parts wait at once on the stepping clock, whose shared time the first sleep advances, so each wait's span,
  // not each sleep, is the 5-minute retry interval.
  assert.deepEqual(waits.map((w) => w.untilMs - w.fromMs), [USAGE_LIMIT_RETRY_SECONDS * 1000, USAGE_LIMIT_RETRY_SECONDS * 1000]);
  assert.ok(sleeps.length > 0 && sleeps.every((ms) => ms <= USAGE_LIMIT_RETRY_SECONDS * 1000), String(sleeps));
});
