// Issue #265: the calls the records guard covers, and the halt that names the guarded call.
import assert from "node:assert/strict";
import { test } from "node:test";
import { agentOfGuardedCall, GUARDED_CALLS, guardedCallOf } from "../src/guardedCall.ts";
import { describe, RecordsChanged } from "../src/errors.ts";
import { guardedCallPhrase } from "../src/prompts.ts";
import { ROLE_DISPLAY } from "../src/agents.ts";

const changes = [{ kind: "content_changed" as const, path: "conversation.md" }];
const implementerCalls = GUARDED_CALLS.filter((c) => c !== "reviewTurn");

test("a review turn is the Claude Code reviewer's; every other guarded call the implementer's", () => {
  for (const call of GUARDED_CALLS) assert.equal(agentOfGuardedCall(call), call === "reviewTurn" ? "claudeReviewer" : "claude", call);
});

test("a planning call's guarded call follows from its purpose and capability", () => {
  assert.equal(guardedCallOf("context", "readProject"), "context");
  assert.equal(guardedCallOf("planning", "inPlace"), "inPlaceCorrection");
  assert.equal(guardedCallOf("planning", "readOnly"), "workResponse");
  assert.equal(guardedCallOf("planning", "readProject"), "workResponse");
  assert.equal(guardedCallOf("planning", "readRules"), "amendment");
  assert.equal(guardedCallOf("context", "readRules"), "context");
  assert.equal(agentOfGuardedCall("amendment"), "claude");
});

test("the implementer's guarded calls have distinct phrases, each named by the halt", () => {
  const phrases = implementerCalls.map((c) => guardedCallPhrase(c));
  for (const p of phrases) assert.ok(p.length > 0);
  assert.equal(new Set(phrases).size, phrases.length);
  for (const call of implementerCalls) {
    const text = describe(new RecordsChanged({ call, changes }));
    assert.ok(text.includes(guardedCallPhrase(call)), text);
    assert.ok(text.includes(ROLE_DISPLAY.implementer.phrase), text);
    assert.equal(text.includes("work response"), call === "workResponse", text);
  }
});

test("a review turn's halt names the reviewer and no call of the implementer", () => {
  const text = describe(new RecordsChanged({ call: "reviewTurn", changes }));
  assert.ok(text.includes("review turn"), text);
  for (const call of implementerCalls) assert.ok(!text.includes(guardedCallPhrase(call)), text);
});
