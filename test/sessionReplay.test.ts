// Issue #285: what a new session is given after Claude Code refused a session as too long.
import assert from "node:assert/strict";
import { test } from "node:test";
import { after, afterReply, freshPromptOf, HALTS, UNCHANGED } from "../src/sessionReplay.ts";
import { EARLIER_REPLY_HEADING, EARLIER_REQUEST_HEADING, FRESH_SESSION_SENTENCE, REQUEST_NOW_HEADING } from "../src/prompts.ts";

test("a request nothing can carry has no fresh prompt", () => {
  assert.equal(freshPromptOf(HALTS, "p"), null);
});

test("a self-contained request is given its prompt unchanged", () => {
  assert.equal(freshPromptOf(UNCHANGED, "the prompt"), "the prompt");
});

test("a request after a chain gets the sentence, the context, each exchange and the request, in order", () => {
  const replay = afterReply(afterReply(after("CONTEXT"), "P1", "R1"), "P2", "R2");
  const fresh = freshPromptOf(replay, "NOW");
  assert.ok(fresh !== null);
  const parts = [FRESH_SESSION_SENTENCE, "CONTEXT", EARLIER_REQUEST_HEADING, "P1", EARLIER_REPLY_HEADING, "R1", "P2", "R2", REQUEST_NOW_HEADING, "NOW"];
  let at = -1;
  for (const part of parts) {
    const found = fresh.indexOf(part, at + 1);
    assert.ok(found > at, part);
    at = found;
  }
});

test("afterReply: Halts stays Halts, Unchanged starts a chain with no context, After extends its chain", () => {
  assert.deepEqual(afterReply(HALTS, "p", "r"), HALTS);
  assert.deepEqual(afterReply(UNCHANGED, "p", "r"), { _tag: "After", context: null, exchanges: [{ prompt: "p", reply: "r" }] });
  assert.deepEqual(afterReply(after("c"), "p", "r"), { _tag: "After", context: "c", exchanges: [{ prompt: "p", reply: "r" }] });
  assert.deepEqual(afterReply(afterReply(after("c"), "p", "r"), "q", "s"), { _tag: "After", context: "c", exchanges: [{ prompt: "p", reply: "r" }, { prompt: "q", reply: "s" }] });
});
