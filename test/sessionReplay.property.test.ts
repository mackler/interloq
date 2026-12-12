// Issue #285: a fresh session's prompt, built independently and compared whole, and its order of parts.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { after, afterReply, freshPromptOf, HALTS, type Replay } from "../src/sessionReplay.ts";
import { EARLIER_REPLY_HEADING, EARLIER_REQUEST_HEADING, FRESH_SESSION_SENTENCE, REQUEST_NOW_HEADING } from "../src/prompts.ts";

const RUNS = { numRuns: 200, seed: 20261212 };
const text = fc.oneof(fc.string(), fc.constantFrom("", "x", EARLIER_REQUEST_HEADING, REQUEST_NOW_HEADING, "x\n\ny"));
const exchange = fc.record({ prompt: text, reply: text });

const expected = (context: string | null, exchanges: ReadonlyArray<{ prompt: string; reply: string }>, prompt: string): string =>
  [
    FRESH_SESSION_SENTENCE,
    ...(context === null ? [] : [context]),
    ...exchanges.flatMap((x) => [`${EARLIER_REQUEST_HEADING}\n\n${x.prompt}`, `${EARLIER_REPLY_HEADING}\n\n${x.reply}`]),
    `${REQUEST_NOW_HEADING}\n\n${prompt}`,
  ].join("\n\n");

const chained = (start: Replay, exchanges: ReadonlyArray<{ prompt: string; reply: string }>): Replay =>
  exchanges.reduce((replay, x) => afterReply(replay, x.prompt, x.reply), start);

test("the fresh prompt is the sentence, the context, each exchange's two sections and the request", () => {
  fc.assert(
    fc.property(fc.option(text, { nil: null }), fc.array(exchange, { maxLength: 4 }), text, (context, exchanges, prompt) =>
      freshPromptOf(chained(after(context), exchanges), prompt) === expected(context, exchanges, prompt)),
    RUNS,
  );
});

test("each distinct prompt and reply occurs once, in chain order, after the context", () => {
  fc.assert(
    fc.property(fc.nat({ max: 5 }), (n) => {
      const exchanges = Array.from({ length: n }, (_, i) => ({ prompt: `<<p${i}>>`, reply: `<<r${i}>>` }));
      const fresh = freshPromptOf(chained(after("<<c>>"), exchanges), "<<now>>");
      assert.ok(fresh !== null);
      const markers = ["<<c>>", ...exchanges.flatMap((x) => [x.prompt, x.reply]), "<<now>>"];
      let at = -1;
      for (const m of markers) {
        assert.equal(fresh.split(m).length - 1, 1, m);
        const found = fresh.indexOf(m);
        assert.ok(found > at, m);
        at = found;
      }
    }),
    RUNS,
  );
});

test("Halts stays Halts under any chain", () => {
  fc.assert(fc.property(fc.array(exchange, { maxLength: 4 }), text, (exchanges, prompt) => freshPromptOf(chained(HALTS, exchanges), prompt) === null), RUNS);
});
