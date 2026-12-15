import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { classifyCodex, codexNetworkCodeOf, type NetworkCode } from "../src/transport.ts";

// Issue #266: any of Codex's network-down phrases standing as a whole phrase in surrounding text is a transport fault
// with that phrase's code (or a more specific earlier row's), and a refusal appended keeps its own classification.

const PHRASES: readonly (readonly [string, NetworkCode])[] = [
  ["failed to lookup address information: Name does not resolve", "ENOTFOUND"],
  ["failed to lookup address information: Try again", "EAI_AGAIN"],
  ["dns error", "EAI_AGAIN"],
  ["Connection refused", "ECONNREFUSED"],
  ["Network is unreachable", "ENETUNREACH"],
  ["No route to host", "EHOSTUNREACH"],
  ["Connection reset by peer", "ECONNRESET"],
  ["Connection timed out", "ETIMEDOUT"],
  ["Broken pipe", "EPIPE"],
  ["Connection failed: error sending request", "ENETUNREACH"],
  ["failed to connect to websocket", "ENETUNREACH"],
  ["tcp connect error", "ENETUNREACH"],
];

/** The words whose presence would make another rule of classifyCodex apply, or another row of the table match. */
const EXCLUDED = /lookup|dns|connect|refused|network|unreachable|route|host|reset|timed|timeout|pipe|request|websocket|tcp|sending|limit|quota|capacity|overloaded|unauthorized|forbidden|api key|logged|log in|model|schema|codex|plan|stream|closed|reconnect|socket|hang|resume|context|room|many|e[a-z]{3,}/i;
const filler = fc.stringMatching(/^[a-z ]{0,30}$/).filter((t) => !EXCLUDED.test(t));
const separator = fc.constantFrom(" ", ": ", "\n");

test("a network-down phrase in any text is a transport fault with its code", () => {
  fc.assert(
    fc.property(fc.integer({ min: 0, max: PHRASES.length - 1 }), filler, separator, filler, (i, prefix, sep, suffix) => {
      const [phrase, code] = PHRASES[i]!;
      const text = `${prefix}${sep}${phrase}${sep}${suffix}`;
      assert.equal(classifyCodex(text).kind, "transport", text);
      assert.equal(codexNetworkCodeOf(null, text), code, text);
    }),
    { numRuns: 200 },
  );
});

const REFUSALS: readonly (readonly [string, "permanent" | "limited"])[] = [
  ["401 Unauthorized", "permanent"],
  ["403 Forbidden", "permanent"],
  ["invalid api key", "permanent"],
  ["400 Bad Request", "permanent"],
  ["usage limit", "limited"],
  ["429 Too Many Requests", "limited"],
];

test("a refusal appended to a network-down phrase keeps the refusal's classification", () => {
  fc.assert(
    fc.property(fc.integer({ min: 0, max: PHRASES.length - 1 }), fc.integer({ min: 0, max: REFUSALS.length - 1 }), filler, separator, (i, r, prefix, sep) => {
      const [refusal, kind] = REFUSALS[r]!;
      const text = `${prefix}${sep}${PHRASES[i]![0]}${sep}${refusal}`;
      assert.equal(classifyCodex(text).kind, kind, text);
    }),
    { numRuns: 200 },
  );
});
