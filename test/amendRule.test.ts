import assert from "node:assert/strict";
import { test } from "node:test";
import { Option } from "effect";
import { filingFailureOutcome } from "../src/amendRule.ts";
import { describe, FileSystemError, UserStopped } from "../src/errors.ts";

// Issue #296: a filing's failure is an outcome, never the run's end, except the developer's stop.
test("a store error of the filing is FilingFailed with its describe; the developer's stop is none", () => {
  const error = new FileSystemError({ operation: "write", path: "p", message: "disk full" });
  assert.deepEqual(filingFailureOutcome(error), Option.some({ _tag: "FilingFailed", text: describe(error) }));
  assert.ok(Option.isNone(filingFailureOutcome(new UserStopped({ where: "x" }))));
});
