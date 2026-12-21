import assert from "node:assert/strict";
import { test } from "node:test";
import { countingClock } from "./eventWait.ts";
import { within } from "./suitePartsHarness.ts";

const timeouts = (): number => process.getActiveResourcesInfo().filter((r) => r === "Timeout").length;

test("a counting clock's time is the sum of its completed sleeps, an aborted sleep excluded", async () => {
  const clock = countingClock();
  await clock.sleep(5);
  await clock.sleep(7);
  const abort = new AbortController();
  const aborted = clock.sleep(10_000, abort.signal);
  abort.abort();
  await aborted;
  assert.equal(clock.now(), 12);
});

test("within leaves no timer behind once its promise fulfills or rejects", async () => {
  const before = timeouts();
  await within("a resolved promise", Promise.resolve(1));
  await assert.rejects(within("a rejected promise", Promise.reject(new Error("no"))));
  assert.equal(timeouts(), before, "within left a timer running");
});
