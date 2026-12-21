// Issue #258: no test reads the computer's clock outside the tests of real child processes, which keep real time. A test
// of a wait inside the program runs on Effect's test clock, and a test's own wait for an event on a counting clock
// (test/eventWait.ts). The reads are found on TypeScript's tokens, so a comment or a string naming one is no read.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { test } from "node:test";
import { findWallClockReads, testSourceFiles } from "./sourceTokens.ts";

const root = new URL("../", import.meta.url);

/** The real-process tests, the only files that may read the computer's clock, each with its reason. */
export const WALL_CLOCK_EXCEPTIONS: ReadonlyMap<string, string> = new Map([
  ["test/suiteExec.test.ts", "it runs real shell processes, whose grace and ceiling are real time"],
  ["test/ilcliCodex.test.ts", "it runs bin/ilcli's run check as a real Node process, whose own timer is real time"],
  ["test/codexExec.test.ts", "it runs the Codex launcher against real child processes"],
]);

test("the finder rejects an executable read and accepts one in a comment, a string or a template", () => {
  const found = (text: string): number => findWallClockReads(text).length;
  assert.equal(found("const t = Date.now();"), 1, "Date.now()");
  assert.equal(found("const t = performance.now();"), 1, "performance.now()");
  assert.equal(found("const t = process.hrtime.bigint();"), 1, "process.hrtime");
  assert.equal(found("const t = new Date();"), 1, "new Date()");
  assert.equal(found("// Date.now()"), 0, "a comment");
  assert.equal(found('const s = "Date.now()";'), 0, "a string");
  assert.equal(found("const s = `Date.now()`;"), 0, "a template");
  assert.equal(found("const d = new Date(0);"), 0, "a fixed instant");
});

test("every exception names an existing file", () => {
  for (const file of WALL_CLOCK_EXCEPTIONS.keys()) assert.ok(fs.existsSync(new URL(file, root)), `${file} does not exist`);
});

test("no test outside the real-process tests reads the computer's clock", () => {
  const reads = testSourceFiles(root)
    .filter((file) => !WALL_CLOCK_EXCEPTIONS.has(file))
    .flatMap((file) => findWallClockReads(fs.readFileSync(new URL(file, root), "utf8")).map((r) => `${file}:${r.line} ${r.read}`));
  assert.deepEqual(reads, [], "these tests read the computer's clock; use Effect's test clock or a counting clock (test/eventWait.ts)");
});
