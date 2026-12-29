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

// Code review 2 of issue #296 (W2-R2-3-1, W2-R2-2): how the amendment's race ended, told apart.
import { Cause } from "effect";
import { amendmentExitOf } from "../src/amendRule.ts";
import { ServerFault } from "../src/errors.ts";

test("amendmentExitOf: an interruption is Stopped", () => {
  assert.deepEqual(amendmentExitOf(Cause.interrupt()), { _tag: "Stopped" });
});
test("amendmentExitOf: the developer's stop is Stopped", () => {
  assert.deepEqual(amendmentExitOf(Cause.fail(new UserStopped({ where: "x" }))), { _tag: "Stopped" });
});
test("amendmentExitOf: the server's fault is Faulted with it", () => {
  const error = new ServerFault({ message: "uncaught" });
  assert.deepEqual(amendmentExitOf(Cause.fail(error)), { _tag: "Faulted", error });
});
test("amendmentExitOf: another typed failure is Failed with its describe", () => {
  const error = new FileSystemError({ operation: "write", path: "p", message: "disk full" });
  assert.deepEqual(amendmentExitOf(Cause.fail(error)), { _tag: "Failed", text: describe(error) });
});
test("amendmentExitOf: a defect is Defect with its message", () => {
  assert.deepEqual(amendmentExitOf(Cause.die(new Error("boom"))), { _tag: "Defect", message: "boom" });
});
