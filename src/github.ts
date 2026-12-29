// The GitHub tracker (issue #120, part 1): the Tracker port over GitHub Issues, an edge. The HTTP client is injected
// as a service and the token is a parameter: this module never mentions process.env, by the developer's instruction,
// since a global is a hidden input. Errors are built from statuses and the adapter's own words, never from an
// HttpClientError or its request, which carry the Authorization header.
import { Effect, Layer, Option, Result, Schema } from "effect";
import { HttpClient, type HttpClientError, HttpClientRequest, type HttpClientResponse } from "effect/http";
import { type TrackerCredentialMissing, TrackerAuthRefused, TrackerBodyInvalid, TrackerItemNotFound, TrackerRateLimited, TrackerRequestRefused, TrackerStateAmbiguous, TrackerUnreachable } from "./errors.ts";
import { type Headers, isGithubRateLimit, rateLimitResetOf } from "./trackerRateLimit.ts";
import { commentOf, GithubComment, type GithubIssue, GithubIssue as GithubIssueSchema, citedOfIssue, isPullRequest, issueNumberOf, itemOf, labelNamesOf, nextPage, relabeled } from "./githubIssues.ts";
import { type GithubTrackerConfig, stageLabelsOfConfig } from "./schema.ts";
import { Tracker, type TrackerError, type TrackerShape } from "./services.ts";
import { type CitedItem, type CommentId, type ItemComment, type ItemId, type ItemState, NO_OBSOLETE_LABEL_TEXT, positiveDecimalOf, type TrackerItem } from "./tracker.ts";
import { type Environment, type GithubToken, githubCredential } from "./trackerConfig.ts";
import { type ItemText, OPENING_LINE, type Refinement, withDeveloperText, withRefinement } from "./refinement.ts";

const TRACKER = "GitHub";
const API = "https://api.github.com";
const PAGE_SIZE = "100";

const decodeIssue = Schema.decodeUnknownResult(GithubIssueSchema);
const decodeIssues = Schema.decodeUnknownResult(Schema.Array(GithubIssueSchema));
const decodeComments = Schema.decodeUnknownResult(Schema.Array(GithubComment));

/** What a request is for, which decides what a 404 means and what a body that does not decode names. */
export type Target = Readonly<{ kind: "listing"; what: string }> | Readonly<{ kind: "item"; id: ItemId }>;
const named = (target: Target): string => (target.kind === "item" ? target.id : target.what);

/**
 * What a status of GitHub's answer means, or null for a 2xx: the one mapping, whether the client returned the answer
 * or failed it with a StatusCodeError (a client wrapped by HttpClient.filterStatusOk; W1-R1-2). Issue #219: GitHub's
 * rate limit, a 429 or a 403 with no requests remaining or a retry-after, is TrackerRateLimited with the reset `headers`
 * state, read before a 403 is taken for a refused credential.
 */
export const statusFailure = (status: number, method: string, target: Target, headers: Headers): TrackerError | null => {
  if (status >= 200 && status <= 299) return null;
  const message = `GitHub answered ${method} ${named(target)} with status ${status}`;
  if (isGithubRateLimit(status, headers)) return new TrackerRateLimited({ tracker: TRACKER, status, message, reset: rateLimitResetOf(headers) });
  if (status === 401 || status === 403) return new TrackerAuthRefused({ tracker: TRACKER, status });
  if ((status === 404 || status === 410) && target.kind === "item") return new TrackerItemNotFound({ id: target.id });
  // Issue #171: any other 4xx is permanent; anything else, a 5xx in practice, is unreachable with its status.
  if (status >= 400 && status <= 499) return new TrackerRequestRefused({ tracker: TRACKER, status, message });
  return new TrackerUnreachable({ tracker: TRACKER, message, status });
};

/**
 * A failure of the client as the tracker's error. Of the HttpClientError only a StatusCodeError's status is read,
 * since every reason holds the request, whose headers carry the token.
 */
const clientFailure = (error: HttpClientError.HttpClientError, method: string, target: Target): TrackerError => {
  const reason = error.reason;
  switch (reason._tag) {
    case "StatusCodeError":
      return statusFailure(reason.response.status, method, target, reason.response.headers) ?? new TrackerUnreachable({ tracker: TRACKER, message: `the client refused GitHub's answer to ${method} ${named(target)} with status ${reason.response.status}`, status: reason.response.status });
    case "DecodeError":
    case "EmptyBodyError":
      return new TrackerBodyInvalid({ id: named(target), message: "GitHub's answer could not be decoded" });
    case "TransportError":
    case "EncodeError":
    case "InvalidUrlError":
      return new TrackerUnreachable({ tracker: TRACKER, message: `the request ${method} ${named(target)} reached no answer from GitHub`, status: null });
  }
};

/** One answer of GitHub: its JSON and the next page's URL. */
export type Answer = Readonly<{ json: unknown; link: string | undefined }>;

/** A request with GitHub's headers and the bearer token (issue #296: shared with the filing of src/ruleIssues.ts). */
export const authorized =
  (token: GithubToken) =>
  (request: HttpClientRequest.HttpClientRequest): HttpClientRequest.HttpClientRequest =>
    request.pipe(
      HttpClientRequest.bearerToken(token),
      HttpClientRequest.setHeader("accept", "application/vnd.github+json"),
      HttpClientRequest.setHeader("x-github-api-version", "2022-11-28"),
      HttpClientRequest.setHeader("user-agent", "Interloq"),
    );

/**
 * Sends a request and maps every failure once: the network, a refused token, a missing item, any other status, a body
 * that is not JSON. The status is mapped before the body is read, so TrackerBodyInvalid means the server answered 2xx.
 */
export const sendWith =
  (client: HttpClient.HttpClient, token: GithubToken) =>
  (request: HttpClientRequest.HttpClientRequest, target: Target): Effect.Effect<Answer, TrackerError> =>
    Effect.gen(function* () {
      const response: HttpClientResponse.HttpClientResponse = yield* Effect.mapError(client.execute(authorized(token)(request)), (error) => clientFailure(error, request.method, target));
      const refused = statusFailure(response.status, request.method, target, response.headers);
      if (refused !== null) return yield* Effect.fail(refused);
      const json = yield* Effect.mapError(response.json, () => new TrackerBodyInvalid({ id: named(target), message: "GitHub's answer is not JSON" }));
      return { json, link: response.headers["link"] };
    });

type Send = (request: HttpClientRequest.HttpClientRequest, target: Target) => Effect.Effect<Answer, TrackerError>;
type Decode<A> = (json: unknown) => Result.Result<readonly A[], Readonly<{ message: string }>>;

/** One page of a listing: its elements decoded, and the next page's URL. */
const pageOf =
  <A>(send: Send, decode: Decode<A>, what: string) =>
  (request: HttpClientRequest.HttpClientRequest, target: Target): Effect.Effect<Readonly<{ items: readonly A[]; next: Option.Option<string> }>, TrackerError> =>
    Effect.flatMap(send(request, target), ({ json, link }) => {
      const decoded = decode(json);
      return Result.isFailure(decoded)
        ? Effect.fail(new TrackerBodyInvalid({ id: named(target), message: `GitHub's answer is not a list of ${what}: ${decoded.failure.message}` }))
        : Effect.succeed({ items: decoded.success, next: nextPage(link) });
    });

/**
 * Every page of a listing, following each answer's Link header until there is none; each page decoded by `decode`, its
 * failure naming `what`. Issue #296: shared with the filing's search of src/ruleIssues.ts.
 */
export const pagesOf = <A>(send: Send, decode: Decode<A>, what: string) => {
  const page = pageOf(send, decode, what);
  const pages = (request: HttpClientRequest.HttpClientRequest, target: Target, before: readonly A[]): Effect.Effect<readonly A[], TrackerError> =>
    Effect.flatMap(page(request, target), ({ items, next }): Effect.Effect<readonly A[], TrackerError> => {
      const all = [...before, ...items];
      return Option.match(next, { onNone: () => Effect.succeed(all), onSome: (url) => pages(HttpClientRequest.get(url), target, all) });
    });
  return pages;
};

/**
 * The first element of a listing that `matches`, its pages requested in order and none after the page holding it
 * (code review 1 of issue #296, W1-R1-2-1: a failure of a later page never hides a match already read).
 */
export const firstInPages = <A>(send: Send, decode: Decode<A>, what: string, matches: (a: A) => boolean) => {
  const page = pageOf(send, decode, what);
  const first = (request: HttpClientRequest.HttpClientRequest, target: Target): Effect.Effect<Option.Option<A>, TrackerError> =>
    Effect.flatMap(page(request, target), ({ items, next }): Effect.Effect<Option.Option<A>, TrackerError> => {
      const found = items.find(matches);
      return found !== undefined ? Effect.succeed(Option.some(found)) : Option.match(next, { onNone: () => Effect.succeed(Option.none()), onSome: (url) => first(HttpClientRequest.get(url), target) });
    });
  return first;
};

export const githubTracker = (config: GithubTrackerConfig, token: GithubToken): Effect.Effect<TrackerShape, never, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    // Issue #216: the label of each state the configuration labels, obsolete only where its label is set.
    const stages = stageLabelsOfConfig(config);
    const noObsoleteLabel = (id: ItemId): TrackerBodyInvalid => new TrackerBodyInvalid({ id, message: NO_OBSOLETE_LABEL_TEXT });
    const issuesUrl = `${API}/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/issues`;
    const send = sendWith(client, token);

    const pages = pagesOf(send, decodeIssues, "issues");
    const commentPages = pagesOf(send, decodeComments, "comments");

    /** An issue as an item; a pull request is none, and an issue with no state or two is its typed failure. */
    const itemOfIssue = (issue: GithubIssue, id: string): Result.Result<TrackerItem, TrackerError> =>
      Result.mapError(itemOf(stages, issue), (failure) =>
        failure._tag === "Ambiguous" ? new TrackerStateAmbiguous({ id, labels: failure.labels }) : new TrackerBodyInvalid({ id, message: "the issue is closed and carries no stage label, so it is in no state" }),
      );

    /**
     * The open issues in a state among those carrying `labels` (none, or several, which GitHub's comma requires all
     * of), with the extra parameters given; pull requests dropped, an ambiguous issue failing the listing.
     */
    const listed = (state: ItemState, labels: readonly string[], extra: Readonly<Record<string, string>>, what: string): Effect.Effect<readonly TrackerItem[], TrackerError> => {
      const params = { state: "open", per_page: PAGE_SIZE, ...(labels.length === 0 ? {} : { labels: labels.join(",") }), ...extra };
      const target: Target = { kind: "listing", what: `${what} of ${config.owner}/${config.repo}` };
      return Effect.flatMap(pages(HttpClientRequest.get(issuesUrl).pipe(HttpClientRequest.setUrlParams(params)), target, []), (issues): Effect.Effect<readonly TrackerItem[], TrackerError> => {
        const items = Result.all(issues.filter((issue) => !isPullRequest(issue)).map((issue) => itemOfIssue(issue, String(issue.number))));
        return Result.isFailure(items) ? Effect.fail(items.failure) : Effect.succeed(items.success.filter((item) => item.state === state));
      });
    };
    // An open issue with no stage label is unrefined (requirements, Q1), so only the whole open list finds those.
    const stateLabels = (state: ItemState): readonly string[] => (state === "unrefined" ? [] : [stages[state] ?? ""]);
    // Obsolete with no label configured is no listable state: none, and no request (issue #216).
    const list = (state: ItemState): Effect.Effect<readonly TrackerItem[], TrackerError> => (stages[state] === undefined ? Effect.succeed([]) : listed(state, stateLabels(state), {}, `the ${state} issues`));
    /** Issue #131: the marked issues in a state, newest first by GitHub's own sort; none, and no request, with no mark configured. */
    const listMarked = (state: ItemState): Effect.Effect<readonly TrackerItem[], TrackerError> =>
      config.prepareLabel === null || stages[state] === undefined ? Effect.succeed([]) : listed(state, [...stateLabels(state), config.prepareLabel], { sort: "created", direction: "desc" }, `the marked ${state} issues`);

    /** The issue or pull request an id names; an id outside GitHub's format is one that does not exist. */
    const fetched = (id: ItemId): Effect.Effect<GithubIssue & Readonly<{ url: string }>, TrackerError> =>
      Option.match(issueNumberOf(id), {
        onNone: () => Effect.fail(new TrackerItemNotFound({ id })),
        onSome: (number) => {
          const url = `${issuesUrl}/${number}`;
          return Effect.flatMap(send(HttpClientRequest.get(url), { kind: "item", id }), ({ json }): Effect.Effect<GithubIssue & Readonly<{ url: string }>, TrackerError> => {
            const issue = decodeIssue(json);
            if (Result.isFailure(issue)) return Effect.fail(new TrackerBodyInvalid({ id, message: `GitHub's answer is not an issue: ${issue.failure.message}` }));
            return Effect.succeed({ ...issue.success, url });
          });
        },
      });
    /** The issue an id names; an id outside GitHub's format and a pull request are items that do not exist. */
    const issueOf = (id: ItemId): Effect.Effect<GithubIssue & Readonly<{ url: string }>, TrackerError> =>
      Effect.flatMap(fetched(id), (issue) => (isPullRequest(issue) ? Effect.fail(new TrackerItemNotFound({ id })) : Effect.succeed(issue)));
    /** Issue #216: a cited issue, with no check of its labels. */
    const readCited = (id: ItemId): Effect.Effect<CitedItem, TrackerError> => Effect.map(fetched(id), citedOfIssue);

    /** The issue an id names with the item it is: an issue read refuses (no state, or two) is refused here too, so that no write reaches it. */
    const itemIssueOf = (id: ItemId): Effect.Effect<Readonly<{ issue: GithubIssue & Readonly<{ url: string }>; item: TrackerItem }>, TrackerError> =>
      Effect.flatMap(issueOf(id), (issue) => Effect.map(Effect.fromResult(itemOfIssue(issue, id)), (item) => ({ issue, item })));

    const read = (id: ItemId): Effect.Effect<TrackerItem, TrackerError> => Effect.map(itemIssueOf(id), ({ item }) => item);

    const patch = (url: string, id: ItemId, body: Readonly<Record<string, unknown>>): Effect.Effect<void, TrackerError> =>
      Effect.asVoid(send(HttpClientRequest.patch(url).pipe(HttpClientRequest.bodyJsonUnsafe(body)), { kind: "item", id }));

    /** The developer's text is never replaced: withRefinement appends the section or replaces it alone. */
    const writeRefinement = (id: ItemId, refinement: Refinement): Effect.Effect<void, TrackerError> =>
      Effect.flatMap(itemIssueOf(id), ({ issue }) => {
        const body = withRefinement(issue.body ?? "", refinement);
        return Result.isFailure(body) ? Effect.fail(new TrackerBodyInvalid({ id, message: `the issue's section "${OPENING_LINE}" is malformed: ${body.failure.reason}` })) : patch(issue.url, id, { body: body.success });
      });

    /** Issue #216: one PATCH of the title and the body, the developer's text replaced around the section, which is kept byte for byte. */
    const writeText = (id: ItemId, text: ItemText): Effect.Effect<void, TrackerError> =>
      Effect.flatMap(itemIssueOf(id), ({ issue }) => {
        const body = withDeveloperText(issue.body ?? "", text);
        return Result.isFailure(body) ? Effect.fail(new TrackerBodyInvalid({ id, message: `the issue's section "${OPENING_LINE}" is malformed: ${body.failure.reason}` })) : patch(issue.url, id, { title: text.title, body: body.success });
      });

    /**
     * One PATCH of the full label set, not a DELETE and a POST, which could stop half done: after the add alone the
     * issue carries two stage labels, which blocks its stage's listing (Q3); after the remove alone an open issue reads
     * as unrefined. A label added on GitHub between the read and the PATCH is overwritten.
     */
    const setState = (id: ItemId, state: ItemState): Effect.Effect<void, TrackerError> =>
      Effect.flatMap(itemIssueOf(id), ({ issue }) => Result.match(relabeled(labelNamesOf(issue), stages, state), { onFailure: () => Effect.fail(noObsoleteLabel(id)), onSuccess: (labels) => patch(issue.url, id, { labels }) }));

    /** Issue #186: one POST of the comment, after the issue is read, so that it refuses what read refuses; the answer's JSON is not used. */
    const comment = (id: ItemId, text: string): Effect.Effect<void, TrackerError> =>
      Effect.flatMap(itemIssueOf(id), ({ issue }) => Effect.asVoid(send(HttpClientRequest.post(`${issue.url}/comments`).pipe(HttpClientRequest.bodyJsonUnsafe({ body: text })), { kind: "item", id })));

    /** Issue #186: every page of the issue's comments, oldest first as GitHub lists them; an id outside GitHub's format names no item. */
    const comments = (id: ItemId): Effect.Effect<readonly ItemComment[], TrackerError> =>
      Option.match(issueNumberOf(id), {
        onNone: () => Effect.fail(new TrackerItemNotFound({ id })),
        onSome: (number) =>
          Effect.map(commentPages(HttpClientRequest.get(`${issuesUrl}/${number}/comments`).pipe(HttpClientRequest.setUrlParams({ per_page: PAGE_SIZE })), { kind: "item", id }, []), (cs) => cs.map(commentOf)),
      });
    /**
     * Issue #131: one DELETE of the comment, with no read of the issue first, since the comment's URL does not need it.
     * A comment already gone (404, 410) counts as deleted, so the operation is idempotent and the tracker retry may
     * repeat it; the mapping is here, not in statusFailure, which other requests share. An id outside GitHub's format,
     * the item's or the comment's, names nothing and sends nothing.
     */
    const deleteComment = (id: ItemId, comment: CommentId): Effect.Effect<void, TrackerError> =>
      Option.match(Option.all([issueNumberOf(id), positiveDecimalOf(comment)]), {
        onNone: () => Effect.fail(new TrackerItemNotFound({ id })),
        onSome: ([, number]) => {
          const request = HttpClientRequest.delete(`${issuesUrl}/comments/${number}`);
          const target: Target = { kind: "item", id };
          const gone = (status: number): boolean => status === 404 || status === 410;
          return Effect.flatMap(
            Effect.catch(client.execute(authorized(token)(request)), (error) =>
              error.reason._tag === "StatusCodeError" && gone(error.reason.response.status) ? Effect.succeed(null) : Effect.fail(clientFailure(error, request.method, target)),
            ),
            (response): Effect.Effect<void, TrackerError> => {
              if (response === null || gone(response.status)) return Effect.void;
              const refused = statusFailure(response.status, request.method, target, response.headers);
              return refused === null ? Effect.void : Effect.fail(refused);
            },
          );
        },
      });
    const tracker: TrackerShape = { list, listMarked, read, readCited, writeText, writeRefinement, setState, comment, comments, deleteComment };
    return tracker;
  });

/** The GitHub tracker of its configuration, its token from the environment given: refused, before any request, when the credential is absent. */
export const githubTrackerFrom = (config: GithubTrackerConfig, env: Environment): Result.Result<Layer.Layer<Tracker, never, HttpClient.HttpClient>, TrackerCredentialMissing> =>
  Result.map(githubCredential(env), (token) => githubTrackerLayer(config, token));
export const githubTrackerLayer = (config: GithubTrackerConfig, token: GithubToken): Layer.Layer<Tracker, never, HttpClient.HttpClient> => Layer.effect(Tracker, githubTracker(config, token));
