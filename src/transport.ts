// The classification of the agents' failures (issue #26): the one place where an SDK's failure is inspected to decide
// whether a retry could fix it. Pure: no I/O, no Effect.
import { classifiedText, type CodexFailureText } from "./codexArgs.ts";
import { CODEX_CAPACITY_TYPE, CODEX_QUOTA_TYPE, CODEX_RATE_LIMIT_TYPE, CODEX_USAGE_LIMIT_TYPE, type LimitRefusal, type LimitReset, codexRetryTimeIn, timeOfDayIn, type TimeZoneName } from "./limitReset.ts";

/**
 * What src/claudeEvents.ts keeps of a failed Claude Code call. The terminal facts (the result's status, reason and
 * subtype, the stream error's code) belong to the failure by construction; `assistantError` and `retrySeen` are only
 * what was seen after the last sign of progress.
 */
export type ClaudeFailure = Readonly<{
  streamCode: string | null;
  apiStatus: number | null;
  terminalReason: string | null;
  assistantError: string | null;
  retrySeen: Readonly<{ status: number | null; error: string }> | null;
  subtype: string | null;
  /** The latest usage-limit rejection the stream reported after the last sign of progress (issue #68), or null. */
  rejection: Rejection | null;
  /** The text of the error result (issue #122), or null when the call had no error result (a stream failure, an abort). */
  resultText: string | null;
  /**
   * How the Claude Code process ended (issue #157), read by processEndOf from the value the stream threw; null for
   * every other failure and for an aborted call.
   */
  processEnd: ProcessEnd | null;
}>;

/**
 * A usage-limit rejection of Claude Code (issue #68), in its two cases: one that states the instant the limit lifts
 * (milliseconds since the epoch), which the program waits for, and one that does not, a limit with no known end unless
 * the error result's text names its reset (issue #170).
 */
export type Rejection =
  | Readonly<{ kind: "withReset"; resetsAtMs: number; limitType: string | null }>
  | Readonly<{ kind: "withoutReset"; limitType: string | null }>;

/** The fields of the Agent SDK's SDKRateLimitInfo that the program reads. */
export type RateLimitInfo = Readonly<{ status: string; resetsAt?: number; rateLimitType?: string }>;

/**
 * The rejection a rate-limit event states, or null when its status is not "rejected". `withReset` only for a finite
 * positive `resetsAt` (seconds), so a missing or unusable instant is `withoutReset` by construction.
 */
export const rejectionOf = (info: RateLimitInfo): Rejection | null => {
  if (info.status !== "rejected") return null;
  const limitType = info.rateLimitType ?? null;
  const resetsAt = info.resetsAt;
  return resetsAt !== undefined && Number.isFinite(resetsAt) && resetsAt > 0 ? { kind: "withReset", resetsAtMs: resetsAt * 1000, limitType } : { kind: "withoutReset", limitType };
};

/**
 * How the Claude Code process of a call ended abnormally (issue #157): killed by a signal, or exited by itself with a
 * nonzero code. Never both, so a tagged union.
 */
export type ProcessEnd = Readonly<{ kind: "signal"; signal: string }> | Readonly<{ kind: "exit"; code: number }>;

/** The start of the stderr tail the Agent SDK may append after the value (its `formatStderrTail`). */
export const PROCESS_STDERR_TAIL = ". stderr: ";

/** What may follow the value in the SDK's text: the end of the message or the stderr tail (W1-R1-1, W1-S1-1). */
const VALUE_END = `(?=$|${PROCESS_STDERR_TAIL.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`;

/** The Agent SDK's text for a process killed by a signal: the whole message, or its start before the stderr tail. */
export const PROCESS_SIGNAL_PATTERN = new RegExp(`^Claude Code process terminated by signal (SIG[A-Z0-9]+)${VALUE_END}`);
/** The Agent SDK's text for a process that exited with a code: the whole message, or its start before the stderr tail. */
export const PROCESS_EXIT_PATTERN = new RegExp(`^Claude Code process exited with code (-?\\d+)${VALUE_END}`);

/** The form of a signal's name; the SDK attaches `signal` only in that form, and "unknown" otherwise. */
const SIGNAL_NAME = /^SIG[A-Z0-9]+$/;

/**
 * The ending of the Claude Code process that a thrown value states, or null. Total. The Agent SDK 0.3.283 throws, from
 * its process transport's `getProcessExitError`, `Error("Claude Code process exited with code N" + tail)` or
 * `Error("Claude Code process terminated by signal SIGX" + tail)`, the tail ". stderr: …" or empty, and attaches to it
 * as own properties `errorClass` with `exitCode` (an integer) or `signal` (a name of the form SIGX, else "unknown").
 * The own fields are read first, then the message, in which the value must be followed by the end of the message or
 * the SDK's stderr tail (`PROCESS_STDERR_TAIL`); a zero code, a non-integer code and any other text are no ending.
 * test/processEndSeam.test.ts reads both texts and both fields from the SDK's source.
 */
export const processEndOf = (thrown: unknown): ProcessEnd | null => {
  if (typeof thrown !== "object" || thrown === null) return null;
  const own = (key: string): unknown => (Object.hasOwn(thrown, key) ? (thrown as Record<string, unknown>)[key] : undefined);
  const exitCode = own("exitCode");
  if (typeof exitCode === "number" && Number.isInteger(exitCode) && exitCode !== 0) return { kind: "exit", code: exitCode };
  const signal = own("signal");
  if (typeof signal === "string" && SIGNAL_NAME.test(signal)) return { kind: "signal", signal };
  const message = (thrown as { message?: unknown }).message;
  if (typeof message !== "string") return null;
  const bySignal = PROCESS_SIGNAL_PATTERN.exec(message);
  if (bySignal !== null && bySignal[1] !== undefined) return { kind: "signal", signal: bySignal[1] };
  const byExit = PROCESS_EXIT_PATTERN.exec(message);
  const code = byExit === null ? 0 : Number(byExit[1]);
  return Number.isInteger(code) && code !== 0 ? { kind: "exit", code } : null;
};

/**
 * What a failed Claude Code call is (issue #68): permanent, a transport fault, a usage limit with its reset as far as it
 * is known (issues #68 and #170), a session too long (issue #122), or a process that ended abnormally (issue #157).
 */
export type FailureKind =
  | Readonly<{ kind: "permanent" }>
  | Readonly<{ kind: "transport" }>
  | LimitRefusal
  | Readonly<{ kind: "contextTooLong" }>
  | Readonly<{ kind: "processEnded"; end: ProcessEnd }>;

/**
 * The text of a rejection because the session's history no longer fits Claude Code's context (issue #122). Inferred
 * from the page's message of the run of issue #117, not observed in a record.
 */
export const CONTEXT_TOO_LONG_PATTERN = /prompt is too long/i;

/**
 * The error codes of Node.js that name a dropped, refused or timed-out connection, or a network that cannot be reached
 * (issue #201 added `ENOTFOUND`, `EHOSTUNREACH`, `ENETUNREACH` and `ENETDOWN`). Each is transport evidence for both
 * agents, and a fault that carries one is tried again without limit once its retries are used up (src/retryPolicy.ts).
 */
export const NETWORK_CODES = ["ECONNRESET", "ETIMEDOUT", "ECONNREFUSED", "EPIPE", "EAI_AGAIN", "ENOTFOUND", "EHOSTUNREACH", "ENETUNREACH", "ENETDOWN"] as const;
export type NetworkCode = (typeof NETWORK_CODES)[number];

/** Whether a code is one of the network codes. */
export const isNetworkCode = (code: string): code is NetworkCode => (NETWORK_CODES as readonly string[]).includes(code);

/** A network code named as a whole word in a text. */
const NAMED_NETWORK_CODE = new RegExp(`\\b(${NETWORK_CODES.join("|")})\\b`);

/**
 * The network code a failure carried (issue #201): the code given if it is a network code, else the first network code
 * named as a whole word in the texts, in order, else null. Pure and total.
 */
export const networkCodeOf = (code: string | null, texts: readonly string[]): NetworkCode | null => {
  if (code !== null && isNetworkCode(code)) return code;
  for (const text of texts) {
    const named = NAMED_NETWORK_CODE.exec(text);
    if (named !== null && isNetworkCode(named[1]!)) return named[1]!;
  }
  return null;
};

/** A text of the Codex CLI that means the network is down, and the network code it stands for (issue #266). */
export type CodexNetworkText = Readonly<{ pattern: RegExp; code: NetworkCode }>;

/** A whole phrase, any case, never inside a longer word: one of the alternatives, each written as a regular expression. */
const phrase = (...alternatives: readonly string[]): RegExp => new RegExp(`(?<![A-Za-z0-9_])(?:${alternatives.join("|")})(?![A-Za-z0-9_])`, "i");
const LOOKUP = "failed to lookup address information";

/**
 * The texts of the Codex 0.155.1 CLI that mean the network is down (issue #266), each with the network code it stands
 * for, read in this order, the first that the text holds winning, so a specific reason beats a generic wrapper. Read
 * from the CLI's binary and from the DNS outage of 10 Nov 2026 (the run of #261): Rust's resolver error
 * `failed to lookup address information: <gai_strerror>`, musl's resolver texts (`Try again` for EAI_AGAIN, `Name does
 * not resolve` for EAI_NONAME) and its OS error texts, reqwest's and hyper's `error sending request`, `tcp connect error`
 * and `dns error`, and Codex's own `Connection failed:` and `failed to connect to websocket`. A connection failure that
 * names no reason is `ENETUNREACH`, the code whose line (`networkRetryLine`) says the network is unreachable. A bare
 * `Try again` is never matched alone.
 */
export const CODEX_NETWORK_TEXTS: readonly CodexNetworkText[] = [
  { pattern: phrase(`${LOOKUP}:\\s*(?:Name does not resolve|Name or service not known|No address associated with hostname)`), code: "ENOTFOUND" },
  { pattern: phrase(LOOKUP, "dns error"), code: "EAI_AGAIN" },
  { pattern: phrase("Connection refused"), code: "ECONNREFUSED" },
  { pattern: phrase("Network unreachable", "Network is unreachable"), code: "ENETUNREACH" },
  { pattern: phrase("No route to host", "Host is unreachable"), code: "EHOSTUNREACH" },
  { pattern: phrase("Connection reset by peer"), code: "ECONNRESET" },
  { pattern: phrase("Connection timed out", "Operation timed out"), code: "ETIMEDOUT" },
  { pattern: phrase("Broken pipe"), code: "EPIPE" },
  { pattern: phrase("Connection failed:", "error sending request", "failed to connect to websocket", "tcp connect error"), code: "ENETUNREACH" },
];

/**
 * The network code of a Codex failure (issue #266): `networkCodeOf` first (a code given, or a network code named as a
 * word), else the code of the first entry of `CODEX_NETWORK_TEXTS` whose phrase the text holds, else null. Pure and total.
 */
export const codexNetworkCodeOf = (code: string | null, text: string): NetworkCode | null =>
  networkCodeOf(code, [text]) ?? CODEX_NETWORK_TEXTS.find((entry) => entry.pattern.test(text))?.code ?? null;

/**
 * The HTTP statuses in a message (400 to 599): after "status", "status code" or "HTTP[/version]", or before a reason
 * phrase of capitalized words ("408 Request Timeout", "501 Not Implemented"). Other numbers are not statuses.
 */
const statusesIn = (message: string): readonly number[] => [
  ...[...message.matchAll(/\b(?:status(?: code)?|http(?:\/[\d.]+)?)\s*[:=]?\s*([45]\d\d)\b/gi)].map((m) => Number(m[1])),
  ...[...message.matchAll(/\b([45]\d\d)\s+[A-Z][A-Za-z-]*(?:\s+[A-Z][A-Za-z-]*)*\b/g)].map((m) => Number(m[1])),
];

const UNKNOWN_RESET: LimitReset = { kind: "unknown" };

/**
 * A Codex refusal no wait can fix (issue #251): a schema Codex refused, a refused credential, a model that does not
 * exist, or a plan that does not include Codex. Permanent whatever else the message says. "Selected model is at
 * capacity" names a model but says nothing of its existence, so none of these matches it.
 */
const codexNoWaitFixes = /invalid_json_schema|outputSchema|unauthorized|invalid api key|not logged in|log in again|model_not_found|does not exist or you do not have access|unknown model|to use codex with your chatgpt plan/i;
/** A Codex usage limit (issue #251), waited out until its reset where the session file records one. */
const codexUsageLimit = /usage limit|hit your limit/i;
/** A Codex quota (issue #251). */
const codexQuota = /quota/i;
/** A Codex model at capacity or overloaded (issue #251): always waited out with no known end. */
const codexCapacity = /at capacity|overloaded/i;
/** Codex refused the request for too many at once (issue #233), named in words where no status is given. */
const codexRateLimited = /rate limit|too many requests/i;
const codexTransport = new RegExp(`stream disconnected|connection reset|connection closed|timed out|timeout|WebSocket protocol error|Reconnecting|socket hang up|${NETWORK_CODES.join("|")}`, "i");

/**
 * The Codex CLI's refusal to resume a thread (issue #262), as run 2026-11-08T19-37-05-071Z-implementation-256 met it:
 * "thread/resume failed: list_turns is not supported yet (code -32601)". The JSON-RPC code alone is not matched, since
 * -32601 is the generic "method not found".
 */
const codexResumeFailed = /thread\/resume failed|list_turns is not supported/i;
/**
 * Codex's refusal of a turn whose thread's context window is full (issue #268): the sentence the run of #261 halted on,
 * "Codex ran out of room in the model's context window", and the wire text of the 0.155.1 binary's
 * `ContextWindowExceeded`. Its log line "Context window exceeded while compacting; removing oldest history item" is not
 * a failure and is not matched, nor is the bare prefix "Error running remote compact task", which the binary also uses
 * for compaction failures that are not a full window.
 */
const codexContextFull = /ran out of room in the model['’]s context window|\bcontext window exceeded\b(?! while compacting)/i;

/** The code of a thrown value (`ECONNRESET`, …), or null: both adapters read it here (W1-R1-2). */
export const errorCode = (e: unknown): string | null => {
  const code = typeof e === "object" && e !== null ? (e as { code?: unknown }).code : undefined;
  return typeof code === "string" ? code : null;
};

/**
 * The reset a usage-limit or quota refusal keeps (issue #264): the one Codex's session file recorded for an exhausted
 * window wins; where it recorded none, the time to try again the classified text states, read in the zone the Codex CLI
 * writes its local times in; none where no zone is known or the text states no time Interloq reads.
 */
const statedReset = (session: LimitReset, message: string, zone: TimeZoneName | null): LimitReset => {
  if (session.kind !== "unknown" || zone === null) return session;
  const at = codexRetryTimeIn(message, zone);
  return at === null ? session : { kind: "localTime", at };
};

export type CodexFailureKind = Readonly<{ kind: "permanent" }> | Readonly<{ kind: "transport" }> | Readonly<{ kind: "resumeFailed" }> | Readonly<{ kind: "contextFull" }> | LimitRefusal;
const CODEX_PERMANENT: CodexFailureKind = { kind: "permanent" };
/**
 * What a failed Codex turn is, by its message, the code of the thrown value if any, and the reset Codex's session file
 * recorded (issue #251, `unknown` where none). The evidence is read in this order: a refusal no wait can fix
 * (`codexNoWaitFixes`), a 401 or a 403 is permanent; then, on a turn that resumed its thread (`resumed`), the CLI's
 * refusal to resume is `resumeFailed` (issue #262), since repeating a refused resume cannot succeed; then, on any turn, a
 * full context window is `contextFull` (issue #268), which the review loop answers with a new thread; then a usage limit, a quota, a model at capacity or overloaded, and
 * a 429 or a rate limit named in words are each `limited` with their limit type, waited out and tried again (issues
 * #233 and #251), the session file's reset kept for all but capacity, since a usage window's reset says nothing of the
 * model's capacity; then any other 4xx is permanent; then a network code, one of Codex's network-down texts
 * (`CODEX_NETWORK_TEXTS`, issue #266), a transport pattern or a 5xx is a transport fault a retry could fix; anything else is permanent.
 * Issue #270: the failure is a string (one plain text) or a `CodexFailureText`. Where Codex recorded a cause (the streamed
 * `turn.failed`, the session file's failure, the last `error` notice), that cause alone is classified: the CLI's exit
 * text, with its log lines, stays in the message as evidence and never changes the classification, so a websocket 403
 * the CLI logs during a rate-limited burst does not make a 429 permanent. With no recorded cause the text is classified
 * whole, so a 401 or 403 in the CLI's log still halts.
 * Issue #264 (the developer's instruction of 10 Nov 2026, superseding issue #251's rule that no reset is read from a
 * Codex message's text): a usage limit or a quota whose classified text states a time to try again keeps that time,
 * read in `zone`, where the session file recorded no reset (`statedReset`); `zone` null reads nothing.
 */
export const classifyCodex = (failure: string | CodexFailureText, code: string | null = null, reset: LimitReset = UNKNOWN_RESET, resumed = false, zone: TimeZoneName | null = null): CodexFailureKind => {
  const message = typeof failure === "string" ? failure : classifiedText(failure);
  const statuses = statusesIn(message);
  const inRange = (from: number, to: number): boolean => statuses.some((s) => s >= from && s <= to);
  const limited = (limitType: string, kept: LimitReset): CodexFailureKind => ({ kind: "limited", reset: kept, limitType });
  if (codexNoWaitFixes.test(message) || statuses.includes(401) || statuses.includes(403)) return CODEX_PERMANENT;
  if (resumed && codexResumeFailed.test(message)) return { kind: "resumeFailed" };
  if (codexContextFull.test(message)) return { kind: "contextFull" };
  if (codexUsageLimit.test(message)) return limited(CODEX_USAGE_LIMIT_TYPE, statedReset(reset, message, zone));
  if (codexQuota.test(message)) return limited(CODEX_QUOTA_TYPE, statedReset(reset, message, zone));
  if (codexCapacity.test(message)) return limited(CODEX_CAPACITY_TYPE, UNKNOWN_RESET);
  if (statuses.includes(429) || codexRateLimited.test(message)) return limited(CODEX_RATE_LIMIT_TYPE, reset);
  if (inRange(400, 499)) return CODEX_PERMANENT;
  return codexNetworkCodeOf(code, message) !== null || codexTransport.test(message) || inRange(500, 599) ? { kind: "transport" } : CODEX_PERMANENT;
};

/** The assistant errors of the Agent SDK (SDKAssistantMessageError) that no retry fixes. */
export const PERMANENT_ASSISTANT_ERRORS: readonly string[] = [
  "rate_limit",
  "billing_error",
  "authentication_failed",
  "oauth_org_not_allowed",
  "account_on_hold",
  "verification_required",
  "invalid_request",
  "model_not_found",
  "max_output_tokens",
  "cloud_credential_error",
];
const RETRYABLE_ASSISTANT_ERRORS: readonly string[] = ["server_error", "overloaded"];
const STOPPING_SUBTYPES: readonly string[] = ["error_max_turns", "error_max_budget_usd", "error_max_structured_output_retries"];
const is4xx = (s: number | null): boolean => s !== null && s >= 400 && s <= 499;
const is5xx = (s: number | null): boolean => s !== null && s >= 500 && s <= 599;

const PERMANENT: FailureKind = { kind: "permanent" };
const TRANSPORT: FailureKind = { kind: "transport" };
const CONTEXT_TOO_LONG: FailureKind = { kind: "contextTooLong" };

/** A rate limit's evidence: a 429, or the rate_limit error. */
const isRateLimit = (status: number | null, error: string | null): boolean => status === 429 || error === "rate_limit";
const isOtherPermanentError = (e: string | null): boolean => e !== null && e !== "rate_limit" && PERMANENT_ASSISTANT_ERRORS.includes(e);

/**
 * What a failed Claude Code call is, by the facts kept of it, in this order of evidence:
 * 1. A rejection because the session is too long (issue #122), since it usually carries a 4xx status as well.
 * 2. A reset the error result's text names (issue #170, `timeOfDayIn`): `limited`, by the instant of a rate-limit
 *    event's reset where one states it, else by the text's time of day. It comes before other permanent evidence
 *    because the text was the one fact the refusal of 15 Oct 2026 recorded, and its form occurs in no other error.
 * 3. Permanent evidence other than the rate limit.
 * 4. A usage-limit rejection that states its reset (issue #68): `limited` with its instant.
 * 5. A rate limit with no usable reset (a rejection without one, a 429, the rate_limit error, in the result or an
 *    api_retry): `limited` with no known end (issue #170), where it was permanent before.
 * 6. A process that ended by a signal or a nonzero exit (issue #157), the call's terminal fact: `processEnded`.
 * 7. The transport evidence (a stream code or an error result's text naming a network code, issue #201; a 5xx; a
 *    retryable assistant error; an api_retry with no status or a 5xx); anything else is permanent.
 * `terminalReason` alone is never sufficient. A planning or context call classifies its failure with `processEnd` null
 * (src/claude.ts, `callFailure`), so only an execution call is ever `processEnded`.
 */
export const classifyClaude = (failure: ClaudeFailure | null): FailureKind => {
  if (failure === null) return CODEX_PERMANENT;
  const { streamCode, apiStatus, assistantError, retrySeen, subtype, rejection, resultText } = failure;
  if (resultText !== null && CONTEXT_TOO_LONG_PATTERN.test(resultText)) return CONTEXT_TOO_LONG;
  const limitType = rejection?.limitType ?? null;
  const eventReset: LimitReset | null = rejection !== null && rejection.kind === "withReset" ? { kind: "instant", atMs: rejection.resetsAtMs } : null;
  const textReset = resultText === null ? null : timeOfDayIn(resultText);
  if (textReset !== null) return { kind: "limited", reset: eventReset ?? { kind: "timeOfDay", at: textReset }, limitType };
  const otherPermanent =
    (is4xx(apiStatus) && !isRateLimit(apiStatus, null)) ||
    isOtherPermanentError(assistantError) ||
    (retrySeen !== null && ((is4xx(retrySeen.status) && !isRateLimit(retrySeen.status, null)) || isOtherPermanentError(retrySeen.error))) ||
    (subtype !== null && STOPPING_SUBTYPES.includes(subtype));
  if (otherPermanent) return CODEX_PERMANENT;
  if (eventReset !== null) return { kind: "limited", reset: eventReset, limitType };
  const rateLimited = rejection !== null || isRateLimit(apiStatus, assistantError) || (retrySeen !== null && isRateLimit(retrySeen.status, retrySeen.error));
  if (rateLimited) return { kind: "limited", reset: UNKNOWN_RESET, limitType };
  if (failure.processEnd !== null) return { kind: "processEnded", end: failure.processEnd };
  const transport =
    (streamCode !== null && isNetworkCode(streamCode)) ||
    (resultText !== null && networkCodeOf(null, [resultText]) !== null) ||
    is5xx(apiStatus) ||
    (assistantError !== null && RETRYABLE_ASSISTANT_ERRORS.includes(assistantError)) ||
    (retrySeen !== null && (retrySeen.status === null || is5xx(retrySeen.status)));
  return transport ? TRANSPORT : PERMANENT;
};
