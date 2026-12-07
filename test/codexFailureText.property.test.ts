import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { classifyCodex, NETWORK_CODES } from "../src/transport.ts";
import { Result } from "effect";
import { CODEX_CAPACITY_TYPE, CODEX_QUOTA_TYPE, CODEX_RATE_LIMIT_TYPE, CODEX_USAGE_LIMIT_TYPE, type LimitReset, timeZoneOf } from "../src/limitReset.ts";
import { codexRetryTextAt } from "./helpers.ts";
import { classifiedText, codexFailureMessage, exitText, plainFailure } from "../src/codexArgs.ts";
import { turnFailure } from "../src/codex.ts";

// Issue #270 (issue #66 applies): a recorded cause decides a failed Codex turn's classification alone, whatever the
// CLI's log lines in its exit text name.
const RUNS = { numRuns: 200, seed: 20261201 };

const LIMIT_CAUSES: readonly (readonly [string, string])[] = [
  ["exceeded retry limit, last status: 429 Too Many Requests", CODEX_RATE_LIMIT_TYPE],
  ["rate limit reached", CODEX_RATE_LIMIT_TYPE],
  ["You've hit your usage limit. Try again later.", CODEX_USAGE_LIMIT_TYPE],
  ["Quota exceeded. Check your plan and billing details.", CODEX_QUOTA_TYPE],
  ["Selected model is at capacity. Please try a different model.", CODEX_CAPACITY_TYPE],
];
const CREDENTIAL_LOG = [
  "failed to connect to websocket: HTTP error: 403 Forbidden, url: wss://chatgpt.com/backend-api/codex/responses",
  "unexpected status 401 Unauthorized",
  "HTTP 403",
  "unauthorized",
];
const CREDENTIAL_CAUSES = ["unexpected status 401 Unauthorized", "HTTP error: 403 Forbidden", "401 Unauthorized", "not logged in"];
const OTHER_LOG = ["429 Too Many Requests", "usage limit", "quota", "at capacity", "rate limit", "HTTP 503"];

/** Arbitrary log lines with at least one of the given lines inserted at arbitrary positions. */
const logWith = (inserted: readonly string[]): fc.Arbitrary<string> =>
  fc
    .tuple(fc.array(fc.string(), { maxLength: 6 }), fc.array(fc.tuple(fc.constantFrom(...inserted), fc.nat()), { minLength: 1, maxLength: 4 }))
    .map(([lines, inserts]) =>
      inserts.reduce<readonly string[]>((acc, [line, at]) => [...acc.slice(0, at % (acc.length + 1)), line, ...acc.slice(at % (acc.length + 1))], lines).join("\n"),
    );
const exitOf = (code: number, log: string): string => exitText({ code, signal: null }, log) ?? "";
const reset: fc.Arbitrary<LimitReset> = fc.oneof(fc.constant<LimitReset>({ kind: "unknown" }), fc.integer({ min: 1, max: 4e12 }).map((atMs): LimitReset => ({ kind: "instant", atMs })));

test("a recorded limit cause stays a limit whatever credential statuses the CLI's log names", () => {
  fc.assert(
    fc.property(fc.constantFrom(...LIMIT_CAUSES), logWith(CREDENTIAL_LOG), fc.integer({ min: 1, max: 255 }), reset, ([cause, limitType], log, code, r) => {
      const kept = limitType === CODEX_CAPACITY_TYPE ? { kind: "unknown" } : r;
      assert.deepEqual(classifyCodex({ kind: "recorded", cause, exit: exitOf(code, log) }, null, r), { kind: "limited", reset: kept, limitType });
    }),
    RUNS,
  );
});

test("a recorded credential cause stays permanent whatever the CLI's log names", () => {
  fc.assert(
    fc.property(fc.constantFrom(...CREDENTIAL_CAUSES), logWith([...OTHER_LOG, ...CREDENTIAL_LOG]), fc.integer({ min: 1, max: 255 }), reset, (cause, log, code, r) => {
      assert.deepEqual(classifyCodex({ kind: "recorded", cause, exit: exitOf(code, log) }, null, r), { kind: "permanent" });
    }),
    RUNS,
  );
});

// Issue #270 (W1-R1-1): which text is classified, and the network code of a transport fault.
test("classifiedText is a recorded failure's cause and a plain failure's text", () => {
  fc.assert(
    fc.property(fc.string(), fc.string(), fc.string(), (cause, exit, text) => {
      assert.equal(classifiedText({ kind: "recorded", cause, exit }), cause);
      assert.equal(classifiedText(plainFailure(text)), text);
    }),
    RUNS,
  );
});

const TRANSPORT_CAUSES = ["HTTP 503 Service Unavailable", "HTTP 502 Bad Gateway", "stream disconnected before completion"];
test("the transport causes the network-code properties use classify as transport", () => {
  for (const cause of TRANSPORT_CAUSES) assert.equal(classifyCodex(cause).kind, "transport", cause);
});

/** Arbitrary log lines with one network code inserted at an arbitrary position. */
const logWithCode = fc
  .tuple(fc.array(fc.string(), { maxLength: 6 }), fc.constantFrom(...NETWORK_CODES), fc.nat())
  .map(([lines, code, at]) => [...lines.slice(0, at % (lines.length + 1)), `connect failed: ${code}`, ...lines.slice(at % (lines.length + 1))].join("\n"));

test("the CLI's log never gives a recorded transport fault its network code; the thrown code still does", () => {
  fc.assert(
    fc.property(fc.constantFrom(...TRANSPORT_CAUSES), logWithCode, fc.integer({ min: 1, max: 255 }), fc.constantFrom(...NETWORK_CODES), (cause, log, code, thrown) => {
      const failure = { kind: "recorded", cause, exit: exitOf(code, log) } as const;
      const fault = turnFailure(failure, null);
      assert.equal(fault._tag, "TransportFault");
      assert.deepEqual({ networkCode: (fault as { networkCode: unknown }).networkCode, message: fault.message }, { networkCode: null, message: codexFailureMessage(failure) });
      assert.equal((turnFailure(failure, thrown) as { networkCode: unknown }).networkCode, thrown);
    }),
    RUNS,
  );
});

const NEUTRAL_WORDS = ["connect", "failed", "retrying", "socket", "closed", "stream", "request", "after", "while", "sending"];
test("a plain transport text keeps the network code it names", () => {
  fc.assert(
    fc.property(fc.constantFrom(...TRANSPORT_CAUSES), fc.array(fc.constantFrom(...NEUTRAL_WORDS), { maxLength: 8 }), fc.constantFrom(...NETWORK_CODES), fc.nat(), (cause, words, n, at) => {
      const i = at % (words.length + 1);
      const log = [...words.slice(0, i), n, ...words.slice(i)].join(" ");
      const text = `${cause} ${log}`;
      fc.pre(classifyCodex(plainFailure(text)).kind === "transport");
      assert.equal((turnFailure(plainFailure(text), null) as { networkCode: unknown }).networkCode, n);
    }),
    RUNS,
  );
});

// Issue #264: a time that reads back changes no other field of the refusal: with a zone and without, the same kind,
// limit type, agent and message; only the reset differs.
test("reading the time to try again changes no field of a refusal but its reset", () => {
  const utc = timeZoneOf("UTC");
  assert.ok(Result.isSuccess(utc));
  const phrase = fc.option(fc.integer({ min: Date.parse("2020-01-01T00:00:00Z"), max: Date.parse("2100-01-01T00:00:00Z") }).map((ms) => ` or ${codexRetryTextAt(ms, "UTC")}.`), { nil: "" });
  const text = fc.oneof(fc.constantFrom(...LIMIT_CAUSES.map(([c]) => c), ...CREDENTIAL_CAUSES, ...OTHER_LOG), fc.string());
  const failure = fc.oneof(
    fc.tuple(text, phrase).map(([t, p]) => plainFailure(t + p)),
    fc.tuple(text, phrase, fc.string()).map(([t, p, exit]) => ({ kind: "recorded" as const, cause: t + p, exit })),
  );
  fc.assert(
    fc.property(failure, (f) => {
      const read = classifyCodex(f, null, { kind: "unknown" }, false, utc.success);
      const unread = classifyCodex(f, null, { kind: "unknown" }, false, null);
      assert.equal(read.kind, unread.kind);
      if (read.kind === "limited" && unread.kind === "limited") assert.equal(read.limitType, unread.limitType);
      const a = turnFailure(f, null, { kind: "unknown" }, null, utc.success);
      const b = turnFailure(f, null, { kind: "unknown" }, null, null);
      assert.equal(a._tag, b._tag);
      assert.equal(a.message, b.message);
      assert.equal(a.message, codexFailureMessage(f));
      if (a._tag === "UsageLimited" && b._tag === "UsageLimited") {
        assert.equal(a.agent, b.agent);
        assert.equal(a.limitType, b.limitType);
      }
    }),
    RUNS,
  );
});
