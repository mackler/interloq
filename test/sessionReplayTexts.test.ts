// Issue #285: the lines and texts of a request made again in a new session.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as prompts from "../src/prompts.ts";

const inOrder = (text: string, parts: readonly string[]): void => {
  let at = -1;
  for (const part of parts) {
    const found = text.indexOf(part, at + 1);
    assert.ok(found > at, part);
    at = found;
  }
};

test("the replacement's line names the session and the trimmed message", () => {
  const line = prompts.sessionReplacedLine("s-42", "  Prompt is too long \n");
  for (const part of ["s-42", "(Prompt is too long)", "new session"]) assert.ok(line.includes(part), part);
});

test("the by-path line names the code review, the cycle, the path and the trimmed message", () => {
  const line = prompts.changeByPathLine(2, 3, "runs/x/work-review-2/changes.diff", " too long ");
  for (const part of ["Code review 2", "cycle 3", "runs/x/work-review-2/changes.diff", "(too long)"]) assert.ok(line.includes(part), part);
});

test("the loop's replay context holds the opening, the review, the entries and the file under its label, in order", () => {
  const text = prompts.loopReplayContext("OPENING", "REVIEW", "ENTRIES", "LABEL", "FILE");
  inOrder(text, [prompts.SESSION_OPENING_HEADING, "OPENING", "REVIEW", "ENTRIES", "LABEL", "FILE"]);
});

test("a fresh execution prompt holds the sentence, the execute prompt and then the continuation", () => {
  inOrder(prompts.freshExecutionPrompt("EXECUTE", "CONTINUE"), [prompts.FRESH_SESSION_SENTENCE, "EXECUTE", "CONTINUE"]);
  assert.ok(prompts.FRESH_SESSION_SENTENCE.length > 0);
});
