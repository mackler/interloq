// Issue #296: the filing of an amendment's issue under the tracker retry, reconciled by its marker: after a POST that may
// have been applied, nothing is opened again until a listing shows the key absent. Over test/fakeRuleIssues.ts, with
// the unattended environment the filing uses, its records held.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Ref } from "effect";
import { amendmentIssueOf, type RecurringCorrections } from "../src/amendment.ts";
import { runRootOf } from "../src/artifacts.ts";
import { TrackerAuthRefused, TrackerBodyInvalid, TrackerRateLimited, TrackerUnreachable } from "../src/errors.ts";
import * as S from "../src/schema.ts";
import { fileIssueWithRetry, heldTrackerEnv, unattendedTrackerEnv } from "../src/trackerRetry.ts";
import { makeFakeRuleIssues } from "./fakeRuleIssues.ts";
import { ScriptedUi } from "./helpers.ts";

const root = runRootOf("implementation", "296", "2026-12-29T02:13:26.650Z");
const recurring: RecurringCorrections = { corrections: [{ id: "W2-R1-1", review: 2, cycle: 1, problem: "p", rationale: "r" }] };
const issue = amendmentIssueOf({ root, draft: { rule: { kind: "existing", name: "TEST_FIRST_RULE", amended_wording: "w" }, reason: "r", decided_behaviors: [] }, recurring, own: true, sources: [], agreed: true, standing: [] });
const unreached = () => new TrackerUnreachable({ tracker: "GitHub", message: "no answer", status: null });

const setup = () => {
  const fake = makeFakeRuleIssues();
  const ui = new ScriptedUi([]);
  const held = Effect.runSync(Ref.make<readonly string[]>([]));
  const env = unattendedTrackerEnv(heldTrackerEnv(ui, { ...S.defaultConfig, maxTrackerRetries: 2, trackerRetryDelaySeconds: 0.01 }, held));
  const file = () => Effect.runPromise(fileIssueWithRetry(fake.shape, issue, env));
  return { fake, ui, file };
};

test("(a) a first POST that succeeds is Filed, one issue", async () => {
  const t = setup();
  const outcome = await t.file();
  assert.equal(outcome._tag, "Filed");
  assert.equal((await t.fake.issues()).length, 1);
});

test("(b) a POST whose issue was created and whose answer was lost opens exactly one issue: AlreadyFiled", async () => {
  const t = setup();
  await t.fake.failAfterNext(unreached());
  const outcome = await t.file();
  assert.ok(outcome._tag === "AlreadyFiled" && outcome.issue.number === (await t.fake.issues())[0]!.number);
  assert.equal((await t.fake.issues()).length, 1);
  assert.equal((await t.fake.opened()).length, 1);
});

test("(c) a POST lost before it was applied is posted again after the listing shows the key absent", async () => {
  const t = setup();
  await t.fake.failNext(unreached());
  const outcome = await t.file();
  assert.equal(outcome._tag, "Filed");
  assert.equal((await t.fake.issues()).length, 1);
  assert.equal((await t.fake.opened()).length, 2);
});

test("(d) a listing unreachable on every repeat after a lost POST is Unconfirmed, with no second POST", async () => {
  const t = setup();
  await t.fake.failNext(unreached());
  for (let i = 0; i < 5; i++) await t.fake.failFindNext(unreached());
  const outcome = await t.file();
  assert.equal(outcome._tag, "Unconfirmed");
  assert.equal((await t.fake.opened()).length, 1);
});

test("(e) a 401 on the first POST is NotFiled, with no repeat", async () => {
  const t = setup();
  await t.fake.failNext(new TrackerAuthRefused({ tracker: "GitHub", status: 401 }));
  const outcome = await t.file();
  assert.equal(outcome._tag, "NotFiled");
  assert.equal((await t.fake.opened()).length, 1);
  assert.equal(await t.fake.finds(), 0);
});

test("(f) a 429 is waited out and the issue then filed, the repeats unspent", async () => {
  const t = setup();
  await t.fake.failNext(new TrackerRateLimited({ tracker: "GitHub", status: 429, message: "slow down", reset: { _tag: "After", seconds: 0 } }));
  const outcome = await t.file();
  assert.equal(outcome._tag, "Filed");
  assert.equal(t.ui.notified.filter((e) => e._tag === "TrackerRateLimitWaiting").length, 1);
  assert.equal(t.ui.notified.filter((e) => e._tag === "TrackerRetrying").length, 0);
});

test("(g) a lost POST followed by a listing refused with 401 is Unconfirmed, with no second POST", async () => {
  const t = setup();
  await t.fake.failNext(unreached());
  await t.fake.failFindNext(new TrackerAuthRefused({ tracker: "GitHub", status: 401 }));
  const outcome = await t.file();
  assert.equal(outcome._tag, "Unconfirmed");
  assert.equal((await t.fake.opened()).length, 1);
});

test("(h) a POST that created the issue but whose 2xx answer cannot be decoded opens exactly one issue: AlreadyFiled", async () => {
  const t = setup();
  await t.fake.failAfterNext(new TrackerBodyInvalid({ id: "issues", message: "not JSON" }));
  const outcome = await t.file();
  assert.equal(outcome._tag, "AlreadyFiled");
  assert.equal((await t.fake.issues()).length, 1);
  assert.equal((await t.fake.opened()).length, 1);
});
