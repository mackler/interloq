import assert from "node:assert/strict";
import { test } from "node:test";
import { plainFailure } from "../src/codexArgs.ts";
import { turnFailure } from "../src/codex.ts";
import { TransportFault } from "../src/errors.ts";
import { OBSERVED_CAUSE, OBSERVED_STDERR } from "./codexOutage261.ts";
import { classifyCodex, codexNetworkCodeOf, type NetworkCode } from "../src/transport.ts";

// Issue #266: the Codex 0.155.1 CLI's texts that mean the network is down give a network code, so an outage is waited
// out with nothing asked, while a refusal stated beside them keeps its classification.

const EXIT = "the Codex CLI exited with code 1: Reading prompt from stdin...";

const rows: readonly (readonly [string, NetworkCode])[] = [
  [OBSERVED_STDERR, "EAI_AGAIN"],
  ["failed to lookup address information: Name does not resolve", "ENOTFOUND"],
  ["failed to lookup address information: Name or service not known", "ENOTFOUND"],
  ["failed to lookup address information: No address associated with hostname", "ENOTFOUND"],
  ["failed to lookup address information: Try again", "EAI_AGAIN"],
  ["client error (Connect): dns error: something", "EAI_AGAIN"],
  ["tcp connect error: Connection refused (os error 111)", "ECONNREFUSED"],
  ["tcp connect error: Network unreachable (os error 101)", "ENETUNREACH"],
  ["Network is unreachable", "ENETUNREACH"],
  ["tcp connect error: No route to host (os error 113)", "EHOSTUNREACH"],
  ["Host is unreachable", "EHOSTUNREACH"],
  ["IO error: Connection reset by peer (os error 104)", "ECONNRESET"],
  ["tcp connect error: Connection timed out (os error 110)", "ETIMEDOUT"],
  ["Operation timed out", "ETIMEDOUT"],
  ["IO error: Broken pipe (os error 32)", "EPIPE"],
  [OBSERVED_CAUSE, "ENETUNREACH"],
  ["error sending request for url (https://chatgpt.com/backend-api/codex/responses)", "ENETUNREACH"],
  ["failed to connect to websocket: IO error", "ENETUNREACH"],
  ["tcp connect error", "ENETUNREACH"],
];

test("(a) each of Codex's network-down texts gives its network code", () => {
  for (const [text, code] of rows) assert.equal(codexNetworkCodeOf(null, text), code, text);
});

test("(a) a code given or named as a word still wins", () => {
  assert.equal(codexNetworkCodeOf("ECONNRESET", OBSERVED_CAUSE), "ECONNRESET");
  assert.equal(codexNetworkCodeOf(null, `${OBSERVED_CAUSE} (ENETDOWN)`), "ENETDOWN");
  assert.equal(codexNetworkCodeOf(null, "the model replied nothing useful"), null);
});

test("(b) the observed cause is a transport fault, plain and recorded", () => {
  assert.equal(classifyCodex(OBSERVED_CAUSE).kind, "transport");
  assert.equal(classifyCodex({ kind: "recorded", cause: OBSERVED_CAUSE, exit: EXIT }).kind, "transport");
  assert.equal(classifyCodex(OBSERVED_STDERR).kind, "transport");
});

test("(c) turnFailure gives a TransportFault with the network code", () => {
  const recorded = turnFailure({ kind: "recorded", cause: OBSERVED_CAUSE, exit: `${EXIT}\n${OBSERVED_STDERR}` });
  assert.ok(recorded instanceof TransportFault, String(recorded));
  assert.equal(recorded.networkCode, "ENETUNREACH");
  const plain = turnFailure(plainFailure(OBSERVED_STDERR));
  assert.ok(plain instanceof TransportFault, String(plain));
  assert.equal(plain.networkCode, "EAI_AGAIN");
});

const PERMANENT_REFUSALS = ["401 Unauthorized", "403 Forbidden", "invalid api key", "400 Bad Request"] as const;
const LIMIT_REFUSALS = ["usage limit", "429 Too Many Requests"] as const;

test("(d) a refusal stated beside a network text keeps its classification", () => {
  for (const base of [OBSERVED_CAUSE, OBSERVED_STDERR]) {
    for (const refusal of PERMANENT_REFUSALS) {
      const text = `${base} ${refusal}`;
      assert.equal(classifyCodex(text).kind, "permanent", text);
      assert.ok(!(turnFailure(plainFailure(text)) instanceof TransportFault), text);
    }
    for (const refusal of LIMIT_REFUSALS) {
      const text = `${base} ${refusal}`;
      assert.equal(classifyCodex(text).kind, "limited", text);
      assert.ok(!(turnFailure(plainFailure(text)) instanceof TransportFault), text);
    }
  }
});

test("(e) a network text only in a recorded failure's exit text changes nothing (issue #270)", () => {
  const failure = { kind: "recorded", cause: "the model refused the request", exit: `${EXIT}\nfailed to lookup address information: Try again` } as const;
  assert.equal(classifyCodex(failure).kind, "permanent");
  assert.ok(!(turnFailure(failure) instanceof TransportFault));
});

test("(f) a phrase inside a longer word gives no code", () => {
  assert.equal(codexNetworkCodeOf(null, "aConnection refusedb"), null);
  assert.equal(codexNetworkCodeOf(null, "xdns errors"), null);
});
