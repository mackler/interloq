import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { lastLine, splitLines } from "../src/codexArgs.ts";

// Issue #284: splitting the CLI's output at `\n` alone gives back the lines written, however the output is cut into chunks.
const RUNS = { numRuns: 200, seed: 20261212 };
const char = fc.constantFrom("a", "{", '"', " ", " ", " ", "\r", "é");
/** A line as the CLI could write it: no `\n`, and no trailing `\r`, which would be read as part of a `\r\n`. */
const line = fc.array(char, { maxLength: 12 }).map((cs) => cs.join("")).filter((l) => !l.endsWith("\r"));
const separator = fc.constantFrom("\n", "\r\n");

/** The text cut at the given positions. */
const chunksOf = (text: string, cuts: readonly number[]): readonly string[] => {
  const at = [...new Set(cuts.map((c) => c % (text.length + 1)))].sort((a, b) => a - b);
  return [...at, text.length].map((end, i) => text.slice(i === 0 ? 0 : at[i - 1], end));
};

/** Every line split from the chunks folded from "", and the rest left at the end. */
const folded = (chunks: readonly string[]): Readonly<{ lines: readonly string[]; rest: string }> =>
  chunks.reduce((acc, chunk) => {
    const split = splitLines(acc.rest, chunk);
    return { lines: [...acc.lines, ...split.lines], rest: split.rest };
  }, { lines: [] as readonly string[], rest: "" });

test("every line ended by its own separator is given back, nothing left over", () => {
  fc.assert(
    fc.property(fc.array(fc.tuple(line, separator), { maxLength: 8 }), fc.array(fc.nat(), { maxLength: 6 }), (written, cuts) => {
      const text = written.map(([l, s]) => l + s).join("");
      const result = folded(chunksOf(text, cuts));
      assert.deepEqual(result.lines, written.map(([l]) => l));
      assert.equal(lastLine(result.rest), null);
    }),
    RUNS,
  );
});

test("a last line with no separator is the one lastLine gives", () => {
  fc.assert(
    fc.property(fc.array(fc.tuple(line, separator), { maxLength: 8 }), line.filter((l) => l !== ""), fc.array(fc.nat(), { maxLength: 6 }), (written, last, cuts) => {
      const text = written.map(([l, s]) => l + s).join("") + last;
      const result = folded(chunksOf(text, cuts));
      assert.deepEqual(result.lines, written.map(([l]) => l));
      assert.equal(lastLine(result.rest), last);
    }),
    RUNS,
  );
});
