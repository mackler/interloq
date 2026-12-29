// Issue #296: the filing of an amendment's issue under the tracker retry, reconciled by its marker: after a POST that may
// have been applied, nothing is opened again until a listing shows the key absent. Over test/fakeRuleIssues.ts, with
// the unattended environment the filing uses, its records held.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Clock, Effect, Ref, Result } from "effect";
import { amendmentIssueOf, type RecurringCorrections } from "../src/amendment.ts";
import { runRootOf } from "../src/artifacts.ts";
import { TrackerAuthRefused, TrackerBodyInvalid, TrackerRateLimited, TrackerUnreachable } from "../src/errors.ts";
import * as prompts from "../src/prompts.ts";
import * as S from "../src/schema.ts";
import { fileIssueWithRetry, heldTrackerEnv, unattendedTrackerEnv } from "../src/trackerRetry.ts";
import { githubRuleIssues } from "../src/ruleIssues.ts";
import { RuleIssues } from "../src/services.ts";
import { issuesCredential } from "../src/trackerConfig.ts";
import { makeFakeRuleIssues } from "./fakeRuleIssues.ts";
import { type Answer, json, makeStub } from "./stubHttp.ts";
import { heldClock, ScriptedUi } from "./helpers.ts";

const root = runRootOf("implementation", "296", "2026-12-29T02:13:26.650Z");
const recurring: RecurringCorrections = { corrections: [{ id: "W2-R1-1", review: 2, cycle: 1, problem: "p", rationale: "r" }] };
const issue = amendmentIssueOf({ root, draft: { rule: { kind: "existing", name: "TEST_FIRST_RULE", amended_wording: "w" }, reason: "r", decided_behaviors: [] }, recurring, own: true, sources: [], agreed: true, standing: [] });
const unreached = () => new TrackerUnreachable({ tracker: "GitHub", message: "no answer", status: null });

const setup = (retries = 2) => {
  const fake = makeFakeRuleIssues();
  const ui = new ScriptedUi([]);
  const held = Effect.runSync(Ref.make<readonly string[]>([]));
  const env = unattendedTrackerEnv(heldTrackerEnv(ui, { ...S.defaultConfig, maxTrackerRetries: retries, trackerRetryDelaySeconds: 0.01 }, held));
  const file = () => Effect.runPromise(fileIssueWithRetry(fake.shape, issue, env));
  const filing = fileIssueWithRetry(fake.shape, issue, env);
  return { fake, ui, file, filing, held: () => Effect.runSync(Ref.get(held)) };
};
const LANDED = prompts.trackerWriteLandedLine("GitHub", prompts.trackerOperationText({ kind: "fileIssue" }));
const assertLanded = (t: ReturnType<typeof setup>) => {
  assert.ok(t.ui.said.includes(LANDED), "the landed line is said");
  assert.ok(t.held().some((r) => r.includes(LANDED)), "the landed line is recorded");
};
const limited = (seconds: number) => new TrackerRateLimited({ tracker: "GitHub", status: 429, message: "slow down", reset: { _tag: "After", seconds } });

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
  assertLanded(t);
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

test("(f) a 429 is waited out on the clock and the issue then filed", async () => {
  const t = setup();
  await t.fake.failNext(limited(30));
  const held = heldClock(0);
  const promise = Effect.runPromise(t.filing.pipe(Effect.provideService(Clock.Clock, held.clock)));
  await held.sleepRegistered(31_000);
  held.advance(29_000);
  assert.equal((await t.fake.opened()).length, 1);
  assert.equal((await t.fake.issues()).length, 0);
  assert.ok(held.pending().includes(31_000));
  held.advance(2_001);
  const outcome = await promise;
  assert.equal(outcome._tag, "Filed");
  assert.equal((await t.fake.opened()).length, 2);
  assert.equal((await t.fake.issues()).length, 1);
  assert.equal(t.ui.notified.filter((e) => e._tag === "TrackerRateLimitWaiting").length, 1);
  assert.equal(t.ui.notified.filter((e) => e._tag === "TrackerRetrying").length, 0);
});

test("(f2) m lost POSTs within m repeats still end Filed, with or without a 429 among them, which spends no repeat", async () => {
  for (const withLimit of [false, true]) {
    const t = setup(2);
    await t.fake.failNext(unreached());
    if (withLimit) await t.fake.failNext(limited(0));
    await t.fake.failNext(unreached());
    const outcome = await t.file();
    assert.equal(outcome._tag, "Filed", String(withLimit));
    assert.equal((await t.fake.issues()).length, 1);
    assert.equal(t.ui.notified.filter((e) => e._tag === "TrackerRetrying").length, 2, String(withLimit));
  }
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

test("(n) over the real GitHub filing, a POST created then answered 503 is found on page 1 though page 2 fails: AlreadyFiled, one POST", async () => {
  const ISSUES = "https://api.github.com/repos/mackler/interloq/issues";
  const created: unknown[] = [];
  const ghIssue = (number: number, body: string) => ({ number, title: `t${number}`, body, state: "open", labels: [], html_url: `https://github.com/mackler/interloq/issues/${number}` });
  const stub = makeStub((request): Answer => {
    if (request.method === "POST") {
      created.push(request.body);
      return new Response("unavailable", { status: 503 });
    }
    return request.url.searchParams.get("page") === "2" ? new Response("unavailable", { status: 503 }) : json(created.length === 0 ? [] : [ghIssue(41, issue.body)], 200, { link: `<${ISSUES}?page=2>; rel="next"` });
  });
  const ui = new ScriptedUi([]);
  const held = Effect.runSync(Ref.make<readonly string[]>([]));
  const env = unattendedTrackerEnv(heldTrackerEnv(ui, { ...S.defaultConfig, maxTrackerRetries: 2, trackerRetryDelaySeconds: 0.01 }, held));
  const token = Result.getOrThrow(issuesCredential({ INTERLOQ_ISSUES_TOKEN: "github_pat_x" }));
  const outcome = await Effect.runPromise(Effect.flatMap(RuleIssues, (shape) => fileIssueWithRetry(shape, issue, env)).pipe(Effect.provide(githubRuleIssues(token)), Effect.provide(stub.layer)));
  assert.ok(outcome._tag === "AlreadyFiled" && outcome.issue.number === 41, outcome._tag);
  assert.equal(stub.sent().filter((r) => r.method === "POST").length, 1);
});

test("(i) a lost POST, a listing unreachable, then a listing finding the key: AlreadyFiled, one POST, the landed line", async () => {
  const t = setup();
  await t.fake.failAfterNext(unreached());
  await t.fake.failFindNext(unreached());
  const outcome = await t.file();
  assert.equal(outcome._tag, "AlreadyFiled");
  assert.equal((await t.fake.opened()).length, 1);
  assertLanded(t);
});

test("(j) a lost POST, a listing refused with 429 and waited out, then found: the landed line", async () => {
  const t = setup();
  await t.fake.failAfterNext(unreached());
  await t.fake.failFindNext(limited(0));
  const outcome = await t.file();
  assert.equal(outcome._tag, "AlreadyFiled");
  assert.equal((await t.fake.opened()).length, 1);
  assertLanded(t);
});

test("(k) a POST lost before applied, a listing unreachable, then absent: posted in that attempt, Filed with one repeat", async () => {
  const t = setup(1);
  await t.fake.failNext(unreached());
  await t.fake.failFindNext(unreached());
  const outcome = await t.file();
  assert.equal(outcome._tag, "Filed");
  assert.equal((await t.fake.issues()).length, 1);
});

test("(l) as (k) with the listing refused with 429 and waited out: Filed with one repeat", async () => {
  const t = setup(1);
  await t.fake.failNext(unreached());
  await t.fake.failFindNext(limited(0));
  const outcome = await t.file();
  assert.equal(outcome._tag, "Filed");
  assert.equal((await t.fake.issues()).length, 1);
});

test("(m) after the attempt's own POST fails and the listing shows it absent, no third POST: the backoff, then NotFiled", async () => {
  const t = setup(1);
  await t.fake.failNext(unreached());
  await t.fake.failNext(unreached());
  await t.fake.failFindNext(unreached());
  const outcome = await t.file();
  assert.equal(outcome._tag, "NotFiled");
  assert.equal((await t.fake.opened()).length, 2);
  assert.equal(t.ui.notified.filter((e) => e._tag === "TrackerRetrying").length, 1);
});
