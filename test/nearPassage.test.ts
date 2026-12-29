/**
 * nearPassage of src/nearPassage.ts by examples (issue #297): the passages of the run of #295 mis-copied by one character,
 * the misquote of run #285 accepted at two edits, the allowance's boundaries, and a long field within its bound.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { allowedEdits, nearPassage } from "../src/nearPassage.ts";
import { questionListTexts } from "../src/keptCorrections.ts";
import type * as S from "../src/schema.ts";
import { reply2of285 } from "./run285Replies.ts";
import { measured, NEAR_PASSAGE_CPU_LIMIT_MS } from "./longPassageFixture.ts";

const P74 =
  "indent the lines of the `try` block's body that stand at the enclosing function's indentation (before the merge, lines ~64–106, at two spaces) by two spaces, leaving the block's first line (~63, `if (drive !== undefined) …`, already at four spaces) as it is";
const P74_MISCOPIED = P74.replace("~64–106", "~64–06");
const STEP_TEXT = `Before it: ${P74}. Then the check.`;

test("a passage held exactly is exact", () => {
  assert.deepEqual(nearPassage(P74, [STEP_TEXT]), { kind: "exact" });
});

test("whitespace differences alone are exact", () => {
  assert.deepEqual(nearPassage(P74.replaceAll(" ", "  \n"), [STEP_TEXT]), { kind: "exact" });
});

test("the P7-R1-4 passage of #295, one character missing, is near the plan's text", () => {
  assert.deepEqual(nearPassage(P74_MISCOPIED, ["unrelated field", STEP_TEXT]), { kind: "near", text: P74, edits: 1 });
});

test("the sed passage of #295, a backtick before sed, is near the text starting at sed", () => {
  const field =
    "check: `s=$(grep -n 'x' test/endingSeam.test.ts | head -1 | cut -d: -f1); e=$(awk 'NR>s' test/endingSeam.test.ts); sed -n \"$((s+1)),$((e-1))p\" test/endingSeam.test.ts | grep -cE '^  [^ ]'`, expecting 0 (no line)";
  const passage = "`sed -n \"$((s+1)),$((e-1))p\" test/endingSeam.test.ts | grep -cE '^  [^ ]'`, expecting 0";
  const found = nearPassage(passage, [field]);
  assert.equal(found.kind, "near");
  if (found.kind !== "near") return;
  assert.equal(found.edits, 1);
  assert.ok(found.text.startsWith("sed -n"), found.text);
  assert.ok(found.text.endsWith("expecting 0"), found.text);
});

test("a passage under 20 characters with one character changed is none", () => {
  assert.deepEqual(nearPassage("abcdefghijklmnopqrs".replace("j", "J"), ["abcdefghijklmnopqrs"]), { kind: "none" });
});

test("the misquote of run #285, `whole` dropped, is near the question's text two edits away", () => {
  const misquote = "the diff of the change (the list of every line the execution added or removed, kept in the file";
  const texts = questionListTexts(reply2of285.questions as unknown as readonly S.QuestionEntry[]);
  assert.deepEqual(nearPassage(misquote, texts), { kind: "near", text: misquote.slice(2), edits: 2 });
});

test("a passage the document does not hold is none", () => {
  const texts = questionListTexts(reply2of285.questions as unknown as readonly S.QuestionEntry[]);
  assert.deepEqual(nearPassage("the changes are named by their file's path and Claude Code is told to read them", texts), { kind: "none" });
});

test("allowedEdits of 19, 20, 39 and 40 characters is 0, 1, 1, 2", () => {
  assert.deepEqual([19, 20, 39, 40].map((n) => allowedEdits("a".repeat(n))), [0, 1, 1, 2]);
});

test("a near text is never trimmed after it was chosen (P1-R1-1)", () => {
  assert.deepEqual(nearPassage("1234567890123456789 b", ["1234567890123456789 x"]), { kind: "near", text: "1234567890123456789 x", edits: 1 });
});

test("a 250-character passage against a field of 200,000 characters is found within its bound", () => {
  const words = Array.from({ length: 40000 }, (_, i) => `w${(i * 7919) % 10007}`);
  const field = words.join(" ").slice(0, 200000);
  const start = field.indexOf(" ", 100000) + 1;
  const exact = field.slice(start, start + 250).trimEnd();
  const passage = exact.slice(0, 120) + exact.slice(121);
  const { first, leastMs } = measured(() => nearPassage(passage, [field]), 5);
  assert.equal(first.kind, "near");
  if (first.kind === "near") assert.equal(first.edits, 1);
  assert.ok(leastMs < NEAR_PASSAGE_CPU_LIMIT_MS, `${leastMs} ms`);
});
