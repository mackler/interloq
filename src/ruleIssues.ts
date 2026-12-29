// The filing of an amendment of a rule as an issue of Interloq's own repository (issue #296, requirements Q1 and Q2),
// an edge over the injected HTTP client, the token a parameter: it never mentions process.env (src/trackerLive.ts reads
// it). Its requests are mapped by the GitHub tracker's own functions, so statuses, the rate limit and the token-free
// errors are the tracker's.
import { Effect, Layer, Option, Result, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { amendmentKeyIn, RULE_ISSUES_REPOSITORY } from "./amendment.ts";
import { TrackerBodyInvalid } from "./errors.ts";
import { pagesOf, sendWith, type Target } from "./github.ts";
import { GithubIssue, isPullRequest } from "./githubIssues.ts";
import { type FiledIssue, RuleIssues, type RuleIssuesShape } from "./services.ts";
import { itemUrlFrom } from "./tracker.ts";
import type { GithubToken } from "./trackerConfig.ts";

const ISSUES_URL = `https://api.github.com/repos/${RULE_ISSUES_REPOSITORY.owner}/${RULE_ISSUES_REPOSITORY.repo}/issues`;
const decodeIssue = Schema.decodeUnknownResult(GithubIssue);
const decodeIssues = Schema.decodeUnknownResult(Schema.Array(GithubIssue));
const filedOf = (issue: GithubIssue): FiledIssue => ({ number: issue.number, url: Option.getOrNull(itemUrlFrom(issue.html_url)) });
const target: Target = { kind: "listing", what: `the issues of ${RULE_ISSUES_REPOSITORY.owner}/${RULE_ISSUES_REPOSITORY.repo}` };

export const githubRuleIssues = (token: GithubToken): Layer.Layer<RuleIssues, never, HttpClient.HttpClient> =>
  Layer.effect(
    RuleIssues,
    Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient;
      const send = sendWith(client, token);
      const pages = pagesOf(send, decodeIssues, "issues");
      const shape: RuleIssuesShape = {
        open: (issue) =>
          Effect.flatMap(send(HttpClientRequest.post(ISSUES_URL).pipe(HttpClientRequest.bodyJsonUnsafe({ title: issue.title, body: issue.body })), target), ({ json }) => {
            const decoded = decodeIssue(json);
            return Result.isFailure(decoded) ? Effect.fail(new TrackerBodyInvalid({ id: target.what, message: `GitHub's answer is not an issue: ${decoded.failure.message}` })) : Effect.succeed(filedOf(decoded.success));
          }),
        find: (key) =>
          Effect.map(pages(HttpClientRequest.get(ISSUES_URL).pipe(HttpClientRequest.setUrlParams({ state: "all", per_page: "100" })), target, []), (issues) =>
            Option.map(Option.fromNullishOr(issues.find((issue) => !isPullRequest(issue) && issue.body !== null && amendmentKeyIn(issue.body) === key)), filedOf),
          ),
      };
      return shape;
    }),
  );
