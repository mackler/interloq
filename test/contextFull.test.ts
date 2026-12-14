import assert from "node:assert/strict";
import { test } from "node:test";
import { type ContextFullStep, contextFullStep } from "../src/contextFull.ts";

const sequence = (shortenable: boolean, fallback: boolean): readonly ContextFullStep[] =>
  [0, 1, 2, 3].map((firstRefusals) => contextFullStep({ heldEarlier: false, firstRefusals, shortenable, fallback }));

test("a thread that held earlier turns starts a new thread, whatever the count", () => {
  for (const n of [0, 1, 2, 5]) assert.equal(contextFullStep({ heldEarlier: true, firstRefusals: n, shortenable: true, fallback: true }), "newThread");
  assert.equal(contextFullStep({ heldEarlier: true, firstRefusals: 0, shortenable: false, fallback: false }), "newThread");
});

test("a stage part's first-turn refusals: another thread, the shorter request, the fallback, a halt", () => {
  assert.deepEqual(sequence(true, true), ["anotherThread", "shorterRequest", "fallback", "halt"]);
  assert.deepEqual(sequence(true, false), ["anotherThread", "shorterRequest", "halt", "halt"]);
});

test("any other request skips the shorter request", () => {
  assert.deepEqual(sequence(false, true), ["anotherThread", "fallback", "halt", "halt"]);
  assert.deepEqual(sequence(false, false), ["anotherThread", "halt", "halt", "halt"]);
});
