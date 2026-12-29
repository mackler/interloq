import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { Result } from "effect";
import { amendmentIssueOf, amendmentKeyIn, amendmentKeyOf, amendmentValidation, IDENTITIES_CHARACTER_LIMIT, QUOTE_WORDS, quoterOf, quotesRecords, type RecurringCorrection, type StandingObjection } from "../src/amendment.ts";
import { runRootOf } from "../src/artifacts.ts";
import { AMENDMENT_HEADINGS } from "../src/prompts.ts";
import type * as S from "../src/schema.ts";

// Issue #296: for any root, valid draft, corrections and objections: the marker reads back, the body fits a GitHub issue,
// and a run of another project's body holds none of its private texts.
const root = fc.tuple(fc.string({ minLength: 1, maxLength: 1000 }), fc.date({ min: new Date("2000-01-01"), max: new Date("2100-01-01"), noInvalidDate: true })).map(([item, d]) => runRootOf("implementation", item, d.toISOString()));
// Distinctive tokens: each private text is words no draft or fixed text contains.
let counter = 0;
const token = fc.integer({ min: 0, max: 1_000_000 }).map((n) => `zq${n}x${counter++}`);
const privateText = fc.array(token, { minLength: QUOTE_WORDS, maxLength: 12 }).map((ws) => ws.join(" "));
const text = fc.string({ minLength: 1, maxLength: 400 }).filter((t) => t.trim() !== "");
const draft: fc.Arbitrary<S.AmendmentDraft> = fc.record({
  rule: fc.oneof(fc.record({ kind: fc.constant("existing" as const), name: fc.constant("TEST_FIRST_RULE"), amended_wording: text }), fc.record({ kind: fc.constant("none" as const), new_rule: text })),
  reason: text,
  decided_behaviors: fc.array(fc.constantFrom("behavior 4", "behavior 7", "b"), { maxLength: 2000 }),
});
const correction = (t: fc.Arbitrary<string>): fc.Arbitrary<RecurringCorrection> => fc.record({ id: fc.string({ minLength: 1, maxLength: 1500 }), review: fc.nat(99), cycle: fc.nat(99), problem: t, rationale: t });
const objection = (t: fc.Arbitrary<string>): fc.Arbitrary<StandingObjection> => fc.record({ id: fc.string({ maxLength: 50 }), concern: t, remedy: t, plannerConcern: t, plannerRemedy: t, answer: fc.option(t, { nil: null }) });

test("the marker reads back the key and the body never exceeds 65,536 characters", () => {
  fc.assert(
    fc.property(root, draft, fc.array(correction(fc.string({ maxLength: 3000 })), { minLength: 1, maxLength: 300 }), fc.array(objection(fc.string({ maxLength: 5000 })), { maxLength: 40 }), fc.boolean(), fc.boolean(), (r, d, cs, os, own, agreed) => {
      fc.pre(Result.isSuccess(amendmentValidation<{ draft: S.AmendmentDraft }>(null)({ draft: d })));
      const issue = amendmentIssueOf({ root: r, draft: d, recurring: { corrections: cs as [RecurringCorrection, ...RecurringCorrection[]] }, own, sources: [], agreed, standing: os });
      assert.equal(amendmentKeyIn(issue.body), amendmentKeyOf(r));
      assert.ok(issue.body.length <= 65_536, String(issue.body.length));
    }),
    { numRuns: 60 },
  );
});

test("a run of another project's body holds no problem, rationale or eight-word run of its records", () => {
  fc.assert(
    fc.property(root, draft, fc.array(correction(privateText), { minLength: 1, maxLength: 20 }), fc.array(objection(privateText), { maxLength: 5 }), fc.array(privateText, { maxLength: 3 }), (r, d, cs, os, extra) => {
      const sources = [...cs.flatMap((c) => [c.problem, c.rationale]), ...os.flatMap((o) => [o.concern, o.remedy, o.plannerConcern, o.plannerRemedy, ...(o.answer === null ? [] : [o.answer])]), ...extra];
      fc.pre(Result.isSuccess(amendmentValidation<{ draft: S.AmendmentDraft }>(sources)({ draft: d })));
      const body = amendmentIssueOf({ root: r, draft: d, recurring: { corrections: cs as [RecurringCorrection, ...RecurringCorrection[]] }, own: false, sources, agreed: false, standing: os }).body;
      for (const source of sources) {
        const words = source.split(" ");
        for (let i = 0; i + QUOTE_WORDS <= words.length; i++) assert.ok(!body.includes(words.slice(i, i + QUOTE_WORDS).join(" ")), source);
        for (const word of words) assert.ok(!body.includes(word), word);
      }
    }),
    { numRuns: 60 },
  );
});

test("the corrections' section never exceeds the identities' limit", () => {
  fc.assert(
    fc.property(fc.integer({ min: 1, max: 6000 }), fc.integer({ min: 1, max: 1500 }), fc.boolean(), (n, idLength, own) => {
      const cs = Array.from({ length: n }, (_, i) => ({ id: `${i}${"y".repeat(idLength)}`, review: 1, cycle: i % 100, problem: "p", rationale: "r" }));
      const body = amendmentIssueOf({ root: runRootOf("implementation", "1", "2026-01-01T00:00:00.000Z"), draft: { rule: { kind: "none", new_rule: "x" }, reason: "r", decided_behaviors: [] }, recurring: { corrections: cs as [RecurringCorrection, ...RecurringCorrection[]] }, own, sources: [], agreed: true, standing: [] }).body;
      const lines = body.split("\n");
      const start = lines.indexOf(AMENDMENT_HEADINGS.corrections) + 2;
      const end = lines.indexOf("", start);
      const section = lines.slice(start, end === -1 ? lines.length : end).join("\n");
      assert.ok(section.length <= IDENTITIES_CHARACTER_LIMIT, String(section.length));
    }),
    { numRuns: 60 },
  );
});

test("quoterOf(sources) answers every text as quotesRecords(text, sources) does", () => {
  const wordy = fc.array(fc.constantFrom("a", "b", "c", "d", "e"), { maxLength: 30 }).map((ws) => ws.join(" "));
  fc.assert(
    fc.property(fc.array(wordy, { maxLength: 4 }), fc.array(wordy, { minLength: 1, maxLength: 5 }), (sources, texts) => {
      const quoter = quoterOf(sources);
      for (const text of texts) assert.equal(quoter(text), quotesRecords(text, sources));
    }),
  );
});
