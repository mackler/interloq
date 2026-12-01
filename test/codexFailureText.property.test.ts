import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { classifyCodex } from "../src/transport.ts";
import { CODEX_CAPACITY_TYPE, CODEX_QUOTA_TYPE, CODEX_RATE_LIMIT_TYPE, CODEX_USAGE_LIMIT_TYPE, type LimitReset } from "../src/limitReset.ts";
import { exitText } from "../src/codexArgs.ts";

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
