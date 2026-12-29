import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Option, Result } from "effect";
import { amendmentMarkerLine, type AmendmentIssue } from "../src/amendment.ts";
import type { CommentKey } from "../src/itemComments.ts";
import { githubRuleIssues } from "../src/ruleIssues.ts";
import { RuleIssues, type RuleIssuesShape, type TrackerError } from "../src/services.ts";
import { issuesCredential } from "../src/trackerConfig.ts";
import { type Answer, json, makeStub, type SentRequest, type Stub } from "./stubHttp.ts";

// Issue #296: the filing of an amendment's issue in mackler/interloq over GitHub's REST API.
const SECRET = "github_pat_ISSUES_SECRET";
const TOKEN = Result.getOrThrow(issuesCredential({ INTERLOQ_ISSUES_TOKEN: SECRET }));
const ISSUES = "https://api.github.com/repos/mackler/interloq/issues";
const key = "runs/2026-12-29T02-13-26-650Z-implementation-296" as CommentKey;
const issue: AmendmentIssue = { title: "Amend TEST_FIRST_RULE", body: `The body.\n\n${amendmentMarkerLine(key)}`, key };
const ghIssue = (number: number, body: string | null, more: Record<string, unknown> = {}) => ({ number, title: `t${number}`, body, state: "open", labels: [], html_url: `https://github.com/mackler/interloq/issues/${number}`, ...more });

const errors: TrackerError[] = [];
const run = <A>(stub: Stub, use: (issues: RuleIssuesShape) => Effect.Effect<A, TrackerError>): Promise<Result.Result<A, TrackerError>> =>
  Effect.runPromise(Effect.result(Effect.flatMap(RuleIssues, use).pipe(Effect.provide(githubRuleIssues(TOKEN)), Effect.provide(stub.layer)))).then((r) => {
    if (Result.isFailure(r)) errors.push(r.failure);
    return r;
  });

test("open sends one POST of the title and body with the bearer header, and returns the issue's number", async () => {
  const stub = makeStub(() => json(ghIssue(301, issue.body), 201));
  const r = await run(stub, (i) => i.open(issue));
  assert.ok(Result.isSuccess(r));
  assert.equal(r.success.number, 301);
  const [sent] = stub.sent() as [SentRequest];
  assert.equal(sent.method, "POST");
  assert.equal(`${sent.url.origin}${sent.url.pathname}`, ISSUES);
  assert.equal(sent.headers["authorization"], `Bearer ${SECRET}`);
  assert.deepEqual(JSON.parse(sent.body ?? ""), { title: issue.title, body: issue.body });
});

test("open answered 201 with a body that is not JSON fails with TrackerBodyInvalid after one POST", async () => {
  const stub = makeStub(() => new Response("<html>", { status: 201 }));
  const r = await run(stub, (i) => i.open(issue));
  assert.ok(Result.isFailure(r) && r.failure._tag === "TrackerBodyInvalid");
  assert.equal(stub.sent().length, 1);
});

test("find follows two pages, skips a pull request and finds the key on page 2; none where it is absent", async () => {
  const next = `${ISSUES}?page=2`;
  const pages = (withKey: boolean) =>
    makeStub((request): Answer =>
      request.url.searchParams.get("page") === "2"
        ? json([ghIssue(7, withKey ? issue.body : "other"), ghIssue(8, issue.body, { pull_request: {} })])
        : json([ghIssue(5, null), ghIssue(6, "unrelated")], 200, { link: `<${next}>; rel="next"` }),
    );
  const found = await run(pages(true), (i) => i.find(key));
  assert.ok(Result.isSuccess(found) && Option.isSome(found.success) && found.success.value.number === 7);
  const stub = pages(false);
  const absent = await run(stub, (i) => i.find(key));
  assert.ok(Result.isSuccess(absent) && Option.isNone(absent.success));
  const first = stub.sent()[0]!;
  assert.equal(first.method, "GET");
  assert.equal(first.url.searchParams.get("state"), "all");
  assert.equal(first.url.searchParams.get("per_page"), "100");
});

test("a 401 is refused, a 503 unreachable with its status, a 429 a rate limit, and no error carries the token", async () => {
  const of = async (status: number) => {
    const r = await run(makeStub(() => json({ message: "x" }, status)), (i) => i.open(issue));
    assert.ok(Result.isFailure(r));
    return r.failure;
  };
  assert.equal((await of(401))._tag, "TrackerAuthRefused");
  const unreachable = await of(503);
  assert.ok(unreachable._tag === "TrackerUnreachable" && unreachable.status === 503);
  assert.equal((await of(429))._tag, "TrackerRateLimited");
  for (const error of errors) assert.ok(!JSON.stringify(error).includes(SECRET) && !String(error).includes(SECRET));
});

test("find stops at the first page holding the key: a 503 on a later page is never requested", async () => {
  const next = `${ISSUES}?page=2`;
  const stub = makeStub((request): Answer => (request.url.searchParams.get("page") === "2" ? new Response("unavailable", { status: 503 }) : json([ghIssue(9, issue.body)], 200, { link: `<${next}>; rel="next"` })));
  const found = await run(stub, (i) => i.find(key));
  assert.ok(Result.isSuccess(found) && Option.isSome(found.success) && found.success.value.number === 9);
  assert.equal(stub.sent().length, 1);
});
