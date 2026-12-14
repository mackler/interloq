import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { type ContextFullStep, contextFullStep } from "../src/contextFull.ts";

const ORDER: readonly ContextFullStep[] = ["anotherThread", "shorterRequest", "fallback", "halt"];

test("property: first-turn refusals go forward, use only what exists, and halt by the fourth", () => {
  fc.assert(
    fc.property(fc.boolean(), fc.boolean(), fc.integer({ min: 4, max: 50 }), (shortenable, fallback, length) => {
      const steps = Array.from({ length }, (_, firstRefusals) => contextFullStep({ heldEarlier: false, firstRefusals, shortenable, fallback }));
      assert.ok(steps.slice(3).every((s) => s === "halt"));
      assert.ok(!steps.includes("newThread"));
      if (!shortenable) assert.ok(!steps.includes("shorterRequest"));
      if (!fallback) assert.ok(!steps.includes("fallback"));
      for (let i = 1; i < steps.length; i++) assert.ok(ORDER.indexOf(steps[i]!) >= ORDER.indexOf(steps[i - 1]!));
      assert.equal(steps[0], "anotherThread");
    }),
  );
});

test("property: newThread exactly where the thread held earlier turns", () => {
  fc.assert(
    fc.property(fc.boolean(), fc.nat(10), fc.boolean(), fc.boolean(), (heldEarlier, firstRefusals, shortenable, fallback) => {
      assert.equal(contextFullStep({ heldEarlier, firstRefusals, shortenable, fallback }) === "newThread", heldEarlier);
    }),
  );
});
