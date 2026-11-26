// Issue #261: the lines of a counts file in the tests, each check failing with a message naming the text.
import assert from "node:assert/strict";
import { Option, Result } from "effect";
import { readSuiteLines, type SuiteLine } from "../src/testCounts.ts";

/** The lines a text reads to, each check failing with a message naming the text before it is unwrapped. */
export const linesOf = (text: string, whole: boolean): readonly SuiteLine[] => {
  const read = readSuiteLines(text, whole);
  assert.ok(Result.isSuccess(read), `expected the lines of ${JSON.stringify(text)}, got ${Result.isFailure(read) ? read.failure : ""}`);
  assert.ok(Option.isSome(read.success), `expected an announcement in ${JSON.stringify(text)}`);
  return read.success.value;
};
