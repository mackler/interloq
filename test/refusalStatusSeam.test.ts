// Issue #264 (W3-R1-1, code review 4; P5-R1-4): the page's status for a repeated refusal is the run's aggregate line as
// conversation.md holds it. The aggregate names the run's latest refusal by the instant src/retry.ts read for it, while
// the wait's own start is a later read of the clock; the two reads are scripted to fall in different minutes, so a status
// built from the wait's start would name the wrong minute.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Clock, Effect, Layer } from "effect";
import { UsageLimited } from "../src/errors.ts";
import { CODEX_USAGE_LIMIT_TYPE } from "../src/limitReset.ts";
import { platformLayer } from "../src/platform.ts";
import { withTransportRetry } from "../src/retry.ts";
import * as S from "../src/schema.ts";
import { Decider, RunConfig, Store, Ui } from "../src/services.ts";
import { makeStore } from "../src/store.ts";
import { describeEvent, type UiEvent } from "../src/uiEvents.ts";
import { emptyRun, foldEvent, limitWaitStatus } from "../web/src/state.ts";
import { limitEntries } from "./limitEntries.ts";
import { noDecider, ScriptedUi, tempRepo, TEST_ROOT } from "./helpers.ts";

const UNREAD = "You've hit your usage limit. Try again later.";
const FIRST = Date.UTC(2026, 10, 10, 1, 10);
const RETRY_READ = Date.UTC(2026, 10, 10, 1, 16, 59, 500);
const WAIT_READ = Date.UTC(2026, 10, 10, 1, 17, 0, 500);
type Waiting = Extract<UiEvent, { _tag: "UsageLimitWaiting" }>;

test("the second refusal's status and description equal the aggregate line written, its latest try the retry's own read", async () => {
  const repo = tempRepo();
  const store = await Effect.runPromise(makeStore(repo, TEST_ROOT, []).pipe(Effect.provide(platformLayer)));
  await Effect.runPromise(store.init("task"));
  const ui = new ScriptedUi([]);
  const layer = Layer.mergeAll(Layer.succeed(Store, store), Layer.succeed(Ui, ui), Layer.succeed(RunConfig, { ...S.defaultConfig, maxTransportRetries: 1 }), Layer.succeed(Decider, noDecider));
  // The reads: FIRST until the second refusal; its first read after it (src/retry.ts's) RETRY_READ, every later WAIT_READ.
  let now = FIRST;
  let next: number[] = [];
  const read = (): number => (next.length > 0 ? next.shift()! : now);
  const nanos = () => BigInt(read()) * 1_000_000n;
  const clock: Clock.Clock = {
    currentTimeMillisUnsafe: read,
    currentTimeMillis: Effect.sync(read),
    currentTimeNanosUnsafe: nanos,
    currentTimeNanos: Effect.sync(nanos),
    monotonicTimeNanosUnsafe: nanos,
    monotonicTimeNanos: Effect.sync(nanos),
    sleep: () => Effect.void,
  };
  let calls = 0;
  const attempt = (): Effect.Effect<string, UsageLimited> =>
    Effect.suspend(() => {
      calls++;
      if (calls === 2) {
        next = [RETRY_READ];
        now = WAIT_READ;
      }
      return calls <= 2 ? Effect.fail(new UsageLimited({ agent: "codex", message: UNREAD, reset: { kind: "unknown" }, limitType: CODEX_USAGE_LIMIT_TYPE })) : Effect.succeed("reply");
    });
  await Effect.runPromise(withTransportRetry("codex", "review", "the review", attempt, Effect.void).pipe(Effect.provideService(Clock.Clock, clock), Effect.provide(layer)));
  const waits = ui.notified.filter((e): e is Waiting => e._tag === "UsageLimitWaiting");
  const second = waits[1];
  assert.ok(second !== undefined);
  // The two reads fall in different minutes, so the test cannot pass by accident.
  assert.equal(new Date(second.latestRefusalMs ?? 0).getUTCMinutes(), 16);
  assert.equal(new Date(second.fromMs).getUTCMinutes(), 17);
  const conversation = fs.readFileSync(path.join(store.dir, "conversation.md"), "utf8");
  const aggregate = limitEntries(conversation).find((e) => /refused 2 times/u.test(e));
  assert.ok(aggregate !== undefined, conversation);
  assert.match(aggregate, /latest try at 2026-11-10 01:16 UTC/u);
  assert.equal(describeEvent(second), aggregate);
  const started = { _tag: "Started", task: "t", project: "/p", location: "/p", mode: "implementation", item: { id: "1", title: "t" } } as never;
  const folded = [...waits].reduce((r, event) => foldEvent(r, { time: new Date(FIRST).toISOString(), event: { _tag: "Notified", event } }), foldEvent(emptyRun(1), { time: new Date(FIRST).toISOString(), event: started }));
  const wait = folded.limitWaits.find((w) => w.waitId === second.wait);
  assert.ok(wait !== undefined);
  assert.equal(limitWaitStatus(wait), aggregate);
});
