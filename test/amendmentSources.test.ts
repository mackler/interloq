// Code review 2 of issue #296 (W2-R2-1): every text a code review's records hold is a source an issue filed from another
// project may not quote: each text field of a log entry, and each side of each hunk of a change record.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { diffCodeTexts, jsonStrings, logEntryTexts, quoterOf, quoterOfHashed, quotesRecords, recordSourceTexts } from "../src/amendment.ts";
import type { RecordSource } from "../src/services.ts";
import { encodeSuiteLine, SUITE_LINE_VERSION } from "../src/testCounts.ts";
import { AMENDMENT_SOURCES_CPU_LIMIT_MS, measured } from "./longPassageFixture.ts";
import type * as S from "../src/schema.ts";

const base = { id: "W1-R1-1", phase: 1, round: 1, problem: "M-PROBLEM", rationale: "M-RATIONALE", superseded: false } as const;
const review: S.LogEntry = {
  ...base,
  source: "review",
  severity: "major",
  location: "M-LOCATION",
  evidence: "M-EVIDENCE",
  action: "rejected",
  duplicate_of: null,
  reverses: null,
  file_change: null,
  task_dispute: false,
  work_effects: { reviewer: { kind: "differs", difference: "M-REVIEWER-DIFF" }, planner: { kind: "differs", difference: "M-PLANNER-DIFF" } },
  kept_passages: ["M-KEPT"],
  reviewer_position: { concern: "M-R-CONCERN", remedy: "M-R-REMEDY" },
  planner_position: { concern: "M-P-CONCERN", remedy: "M-P-REMEDY" },
  resolution: { text: "M-RESOLUTION", changes: ["M-CHANGE"] },
  investigations: [],
} as unknown as S.LogEntry;
const selfCorrection: S.LogEntry = {
  ...base,
  source: "self_correction",
  action: "accepted",
  file_change: null,
  kept_passages: ["M-KEPT"],
  planner_position: { concern: "M-P-CONCERN", remedy: "M-P-REMEDY" },
  resolution: { text: "M-RESOLUTION", changes: ["M-CHANGE"] },
  investigations: [],
} as unknown as S.LogEntry;
const user: S.LogEntry = { ...base, source: "user", action: "decided_by_user" } as unknown as S.LogEntry;

const has = (texts: readonly string[], markers: readonly string[]) => {
  for (const m of markers) assert.ok(texts.some((t) => t.includes(m)), `${m} in ${JSON.stringify(texts)}`);
};

test("logEntryTexts of a review entry gives every text field it holds", () => {
  has(logEntryTexts(review), ["M-PROBLEM", "M-RATIONALE", "M-LOCATION", "M-EVIDENCE", "M-REVIEWER-DIFF", "M-PLANNER-DIFF", "M-KEPT", "M-R-CONCERN", "M-R-REMEDY", "M-P-CONCERN", "M-P-REMEDY", "M-RESOLUTION", "M-CHANGE"]);
});

test("logEntryTexts of a self-correction and of a user entry gives every text field each holds", () => {
  has(logEntryTexts(selfCorrection), ["M-PROBLEM", "M-RATIONALE", "M-KEPT", "M-P-CONCERN", "M-P-REMEDY", "M-RESOLUTION", "M-CHANGE"]);
  has(logEntryTexts(user), ["M-PROBLEM", "M-RATIONALE"]);
});

const DIFF = [
  "diff --git a/src/a.ts b/src/a.ts",
  "index 1111111..2222222 100644",
  "--- a/src/a.ts",
  "+++ b/src/a.ts",
  "@@ -1,3 +1,4 @@",
  " context one",
  "-removed line",
  "+added alpha bravo charlie",
  "+delta echo foxtrot",
  "+golf hotel india",
  " context two",
  "@@ -10,2 +11,2 @@",
  "-old tail",
  "+new tail",
  "\\ No newline at end of file",
].join("\n");

test("diffCodeTexts gives each hunk's old and new side, with no prefix and no header line", () => {
  assert.deepEqual(diffCodeTexts(DIFF), ["context one\nremoved line\ncontext two", "context one\nadded alpha bravo charlie\ndelta echo foxtrot\ngolf hotel india\ncontext two", "old tail", "new tail"]);
});

test("a nine-word passage spanning three added lines is a quotation of the diff's sides, not of the raw diff", () => {
  const passage = "alpha bravo charlie delta echo foxtrot golf hotel india";
  assert.equal(quotesRecords(passage, [DIFF]), false);
  assert.equal(quotesRecords(passage, diffCodeTexts(DIFF)), true);
});

// ---- Code review 3 (W3-R3-1): the JSON records and reviewer-feedback.md are sources too ---------------------------------

test("jsonStrings gives every string value in document order, keys excluded", () => {
  assert.deepEqual(jsonStrings(JSON.stringify({ a: "x y", b: [{ c: "z" }], d: 1 })), ["x y", "z"]);
});

test("jsonStrings of a text that is not JSON is that text", () => {
  assert.deepEqual(jsonStrings("not { json"), ["not { json"]);
});

test("jsonStrings of an array nested 10,000 levels deep gives its one string", () => {
  assert.deepEqual(jsonStrings(`${"[".repeat(10_000)}"deep"${"]".repeat(10_000)}`), ["deep"]);
});

test("recordSourceTexts gives a diff its text and sides, a json record its strings, a text record its text, a null text nothing", () => {
  const records: readonly RecordSource[] = [
    { path: "work-review-1/changes.diff", format: "diff", text: DIFF },
    { path: "work-review-1/cc-1.json", format: "json", text: JSON.stringify({ reviewer_feedback: "F" }) },
    { path: "reviewer-feedback.md", format: "text", text: "T" },
    { path: "execution-1/result.json", format: "json", text: null },
  ];
  assert.deepEqual(recordSourceTexts(records), [DIFF, ...diffCodeTexts(DIFF), "F", "T"]);
});

/** The string leaves of a JSON value in JSON.stringify's order, keys excluded. */
const leaves = (v: unknown): readonly string[] => (typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(leaves) : v !== null && typeof v === "object" ? Object.values(v).flatMap(leaves) : []);
const hasString = (v: unknown) => leaves(v).length > 0;

test("property: jsonStrings equals the string leaves of any JSON value", () => {
  fc.assert(
    fc.property(fc.jsonValue({ maxDepth: 6 }).filter(hasString), (v) => {
      // JSON.parse of the serialized value is the value whose order the program reads.
      assert.deepEqual(jsonStrings(JSON.stringify(v)), leaves(JSON.parse(JSON.stringify(v))));
    }),
  );
});

/** A diff text of diff --git, @@, context, +, - and no-newline lines and others, in any order. */
const diffText = fc
  .array(
    fc.oneof(
      fc.constant("diff --git a/x b/x"),
      fc.constant("@@ -1,2 +1,2 @@"),
      fc.string({ maxLength: 8 }).map((t) => ` ${t}`),
      fc.string({ maxLength: 8 }).map((t) => `+${t}`),
      fc.string({ maxLength: 8 }).map((t) => `-${t}`),
      fc.constant("\\ No newline at end of file"),
      fc.string({ maxLength: 8 }),
    ),
    { maxLength: 30 },
  )
  .map((lines) => lines.join("\n"));

const recordSource: fc.Arbitrary<RecordSource> = fc.oneof(
  fc.record({ path: fc.constant("a.diff"), format: fc.constant("diff" as const), text: fc.option(diffText, { nil: null }) }),
  fc.record({ path: fc.constant("a.json"), format: fc.constant("json" as const), text: fc.option(fc.jsonValue({ maxDepth: 4 }).map((v) => JSON.stringify(v)), { nil: null }) }),
  fc.record({ path: fc.constant("a.md"), format: fc.constant("text" as const), text: fc.option(fc.string(), { nil: null }) }),
);
const expectedTexts = (r: RecordSource): readonly string[] => (r.text === null ? [] : r.format === "diff" ? [r.text, ...diffCodeTexts(r.text)] : r.format === "json" ? jsonStrings(r.text) : [r.text]);

test("property: recordSourceTexts is each record's texts in order", () => {
  fc.assert(
    fc.property(fc.array(recordSource, { minLength: 1 }).filter((rs) => rs.some((r) => r.text !== null)), (records) => {
      assert.deepEqual(recordSourceTexts(records), records.flatMap(expectedTexts));
    }),
  );
});

// ---- Code review 3 (W3-R1-1): the sources prepared in linear time -----------------------------------------------------

/** diffCodeTexts as code review 2 wrote it, the fold whose output the linear rewrite keeps. */
const referenceDiffCodeTexts = (diff: string): readonly string[] => {
  type Fold = Readonly<{ hunks: readonly (readonly string[])[]; open: boolean }>;
  const { hunks } = diff.split("\n").reduce<Fold>(
    (acc, line) =>
      line.startsWith("@@")
        ? { hunks: [...acc.hunks, []], open: true }
        : line.startsWith("diff --git ")
          ? { ...acc, open: false }
          : acc.open && /^[ +-]/u.test(line)
            ? { ...acc, hunks: [...acc.hunks.slice(0, -1), [...(acc.hunks.at(-1) ?? []), line]] }
            : acc,
    { hunks: [], open: false },
  );
  return hunks.flatMap((lines) => {
    const side = (keep: string) => lines.filter((l) => l.startsWith(" ") || l.startsWith(keep)).map((l) => l.slice(1)).join("\n");
    return [side("-"), side("+")];
  });
};

test("property: diffCodeTexts equals the reference fold over any diff text", () => {
  fc.assert(fc.property(diffText, (diff) => assert.deepEqual(diffCodeTexts(diff), referenceDiffCodeTexts(diff))));
});

const header = ["diff --git a/src/a.ts b/src/a.ts", "--- a/src/a.ts", "+++ b/src/a.ts"];
const addedHunk = (lines: number, tag: string) => [`@@ -0,0 +1,${lines} @@`, ...Array.from({ length: lines }, (_, n) => `+${tag} line ${n} of the file`)];
const ONE_HUNK = [...header, ...addedHunk(20_000, "one")].join("\n");
const SMALL_HUNKS = [...header, ...Array.from({ length: 5_000 }, (_, k) => [`@@ -${k},2 +${k},2 @@`, ` keep ${k}`, `-old ${k}`, `+new ${k}`, ` tail ${k}`]).flat()].join("\n");

test("(i) diffCodeTexts of one hunk of 20,000 added lines is within the bound", () => {
  const { leastMs } = measured(() => diffCodeTexts(ONE_HUNK), 1);
  assert.ok(leastMs <= AMENDMENT_SOURCES_CPU_LIMIT_MS, `${leastMs} ms`);
});

test("(ii) diffCodeTexts of 5,000 hunks of four lines is within the bound", () => {
  const { leastMs } = measured(() => diffCodeTexts(SMALL_HUNKS), 1);
  assert.ok(leastMs <= AMENDMENT_SOURCES_CPU_LIMIT_MS, `${leastMs} ms`);
});

// (iii)'s records, smaller than (i)'s and (ii)'s so its bound stays near the others (code review 4, W4-R5-9-1): the
// quadratic referenceDiffCodeTexts still took 3,884 ms of processor time over ONE_HUNK_III on 29 Dec 2026 (399 MHz).
const ONE_HUNK_III = [...header, ...addedHunk(15_000, "one")].join("\n");
const SMALL_HUNKS_III = [...header, ...Array.from({ length: 1_000 }, (_, k) => [`@@ -${k},2 +${k},2 @@`, ` keep ${k}`, `-old ${k}`, `+new ${k}`, ` tail ${k}`]).flat()].join("\n");
const THREE_HUNKS_III = [...header, ...addedHunk(1_000, "a"), ...addedHunk(1_000, "b"), ...addedHunk(1_000, "c")].join("\n");
const III_RECORDS: readonly RecordSource[] = [
  { path: "work-review-1/changes.diff", format: "diff", text: ONE_HUNK_III },
  { path: "work-review-1/since-previous.diff", format: "diff", text: THREE_HUNKS_III },
  { path: "work-review-1/in-place-1.diff", format: "diff", text: SMALL_HUNKS_III },
  { path: "work-review-1/cc-1.json", format: "json", text: JSON.stringify({ items: Array.from({ length: 2_000 }, (_, k) => `string ${k} of the record`) }) },
];

test("(iii) the quoter over large change records and a JSON record of 2,000 strings is built and asked within the bound", () => {
  const { first, leastMs } = measured(() => quoterOf(recordSourceTexts(III_RECORDS))("a draft that copies nothing of the records at all here"), 5);
  assert.equal(first, false);
  assert.ok(leastMs <= AMENDMENT_SOURCES_CPU_LIMIT_MS, `${leastMs} ms`);
});

// Code review 4 (W4-R1-1-2): the quoter as it stood, joined runs in a Set, the reference both quoters are held to.
const referenceWords = (text: string): readonly string[] => text.toLowerCase().split(/\s+/u).filter((w) => w !== "");
const referenceRuns = (ws: readonly string[]): readonly string[] => Array.from({ length: Math.max(0, ws.length - 8 + 1) }, (_, i) => ws.slice(i, i + 8).join(" "));
const referenceQuotes = (text: string, sources: readonly string[]): boolean => {
  const runs = new Set(sources.flatMap((s) => referenceRuns(referenceWords(s))));
  return runs.size > 0 && referenceRuns(referenceWords(text)).some((r) => runs.has(r));
};
const smallWord = fc.constantFrom("ab", "AB", "cd", "Cd");
const gap = fc.constantFrom(" ", "  ", "\t", "\n", " \n ");
const smallText = fc.array(fc.tuple(smallWord, gap), { minLength: 6, maxLength: 30 }).map((ps) => ps.map(([w, g]) => w + g).join(""));

test("property: quoterOf answers every text as the joined-run reference does", () => {
  fc.assert(fc.property(fc.array(smallText, { maxLength: 4 }), smallText, (sources, text) => assert.equal(quoterOf(sources)(text), referenceQuotes(text, sources))), { numRuns: 500 });
});

test("property: with every run colliding, quoterOfHashed still answers as the reference does", () => {
  fc.assert(fc.property(fc.array(smallText, { maxLength: 4 }), smallText, (sources, text) => assert.equal(quoterOfHashed(sources, () => 0)(text), referenceQuotes(text, sources))), { numRuns: 500 });
});

// ---- Code review 5 (W5-R1-1): each distinct eight-word run stored once ------------------------------------------------
// Sizes kept: 60,000 words in all for each case, against the quadratic insertion measured as S52's first failure.

test("(iv) the quoter over one source of 60,000 repeated words is built and asked within the bound", () => {
  const { first, leastMs } = measured(() => quoterOf(["repeat ".repeat(60_000)])("a draft that copies nothing of the records at all here"), 1);
  assert.equal(first, false);
  assert.ok(leastMs <= AMENDMENT_SOURCES_CPU_LIMIT_MS, `${leastMs} ms`);
});

test("(v) the quoter over two distinct sources sharing 30,000 repeated words each is built and asked within the bound", () => {
  const sources = ["alpha " + "repeat ".repeat(30_000), "bravo " + "repeat ".repeat(30_000)];
  const { first, leastMs } = measured(() => {
    const quoter = quoterOf(sources);
    return [quoter("repeat ".repeat(8)), quoter("a draft that copies nothing of the records at all here")] as const;
  }, 1);
  assert.deepEqual(first, [true, false]);
  assert.ok(leastMs <= AMENDMENT_SOURCES_CPU_LIMIT_MS, `${leastMs} ms`);
});

test("with every run colliding, a repeated run skipped at insertion still leaves each distinct run found exactly", () => {
  const quoter = quoterOfHashed(["a b c d e f g h a b c d e f g h a b c d e f g h", "a b c d e f g i"], () => 0);
  assert.equal(quoter("a b c d e f g i"), true);
  assert.equal(quoter("b c d e f g h a"), true);
  assert.equal(quoter("a b c d e f g j"), false);
});

// ---- Code review 4 (W4-R3-9-1): a text that is not one JSON value read whole and line by line -------------------------

const EIGHT = "alpha bravo charlie delta echo foxtrot golf hotel";
const countsFile = encodeSuiteLine({ kind: "parts", version: SUITE_LINE_VERSION, names: [EIGHT, "unit"], at: "2026-12-29T00:00:00.000Z" }) + encodeSuiteLine({ kind: "started", name: EIGHT, at: "2026-12-29T00:00:01.000Z" });

test("jsonStrings of a counts file in the line format gives the whole text, then each line's string values", () => {
  assert.deepEqual(jsonStrings(countsFile), [countsFile, "parts", EIGHT, "unit", "2026-12-29T00:00:00.000Z", "started", "2026-12-29T00:00:01.000Z"]);
  assert.ok(jsonStrings(countsFile).includes(EIGHT));
});

test("a part's name of eight words is quoted through jsonStrings, and not through the whole file as one text", () => {
  assert.equal(quotesRecords(EIGHT, jsonStrings(countsFile)), true);
  assert.equal(quotesRecords(EIGHT, [countsFile]), false);
});

test("a string whose JSON escapes a tab gives the tab, and a passage across it is quoted", () => {
  const text = `${JSON.stringify({ a: "one two three four\tfive six seven eight" })}\n${JSON.stringify({ b: "x" })}`;
  assert.ok(jsonStrings(text).includes("one two three four\tfive six seven eight"));
  assert.equal(quotesRecords("one two three four five six seven eight", jsonStrings(text)), true);
});

test("a file of a valid line, a malformed line and a valid line gives the whole text, the first line's strings, the malformed text and the last line's strings", () => {
  const text = `${JSON.stringify({ a: "first" })}\nnot { json\n${JSON.stringify({ b: "last" })}`;
  assert.deepEqual(jsonStrings(text), [text, "first", "not { json", "last"]);
});

test("an eight-word run across two lines of a malformed text is quoted", () => {
  assert.equal(quotesRecords("private alpha bravo charlie delta echo foxtrot golf", jsonStrings("private alpha bravo charlie\ndelta echo foxtrot golf")), true);
});

test("property: every eight-word run of a text that is not JSON is matched through jsonStrings", () => {
  const word = fc.constantFrom("kilo", "lima", "mike", "nov", "oscar", "papa");
  const sep = fc.constantFrom(" ", "\n", "  ", " \n");
  fc.assert(
    fc.property(fc.array(fc.tuple(word, sep), { minLength: 8, maxLength: 30 }), (pairs) => {
      const text = `{ ${pairs.map(([w, s]) => w + s).join("")}`;
      const ws = text.split(/\s+/u).filter((w) => w !== "");
      const quoter = quoterOf(jsonStrings(text));
      for (let i = 0; i + 8 <= ws.length; i++) assert.ok(quoter(ws.slice(i, i + 8).join(" ")), ws.slice(i, i + 8).join(" "));
    }),
  );
});
