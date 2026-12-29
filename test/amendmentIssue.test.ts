import assert from "node:assert/strict";
import { test } from "node:test";
import { amendmentIssueOf, amendmentKeyIn, amendmentKeyOf, IDENTITIES_CHARACTER_LIMIT, quotesRecords, type RecurringCorrections, type StandingObjection } from "../src/amendment.ts";
import { RECORDS_DIR, runRootOf } from "../src/artifacts.ts";
import { AMENDMENT_HEADINGS, amendmentAnswerWithheld, amendmentIdWithheld, amendmentPositionWithheld } from "../src/prompts.ts";
import type * as S from "../src/schema.ts";

// Issue #296: the issue's text, its records directory, its rule and its marker from one RunRoot.
const root = runRootOf("implementation", "296", "2026-12-29T02:13:26.650Z");
const draft: S.AmendmentDraft = { rule: { kind: "existing", name: "TEST_FIRST_RULE", amended_wording: "Amended words." }, reason: "The rule let it through.", decided_behaviors: ["behavior 4"] };
const recurring: RecurringCorrections = { corrections: [{ id: "W2-R1-1", review: 2, cycle: 1, problem: "zebra quartz problem text", rationale: "xylophone rationale text" }] };
const base = { root, draft, recurring, own: true, sources: [], agreed: true, standing: [] as readonly StandingObjection[] };

test("the body names the records directory and the rule, and its marker's key is the root's", () => {
  const issue = amendmentIssueOf(base);
  assert.ok(issue.body.includes(`${RECORDS_DIR}/${root}`));
  assert.ok(issue.body.includes("TEST_FIRST_RULE"));
  assert.ok(issue.title.includes("TEST_FIRST_RULE"));
  assert.equal(issue.key, amendmentKeyOf(root));
  assert.equal(amendmentKeyIn(issue.body), amendmentKeyOf(root));
  assert.ok(issue.body.includes("zebra quartz problem text"), "Interloq's own repository quotes its corrections");
});

test("a run of another project quotes no correction's text", () => {
  const issue = amendmentIssueOf({ ...base, own: false });
  assert.ok(!issue.body.includes("zebra quartz") && !issue.body.includes("xylophone"));
  assert.ok(issue.body.includes("W2-R1-1"));
});

const objection: StandingObjection = { id: "A-R2-1", concern: "Codex concern one", remedy: "Codex remedy one", plannerConcern: "Claude concern one", plannerRemedy: "Claude remedy one", answer: null };
test("a draft the agents did not agree on lists each standing objection with both positions", () => {
  const issue = amendmentIssueOf({ ...base, agreed: false, standing: [objection, { ...objection, id: "A-R2-2", answer: "Keep it." }] });
  for (const text of ["A-R2-1", "A-R2-2", "Codex concern one", "Claude remedy one", "Keep it."]) assert.ok(issue.body.includes(text), text);
});

const privateSource = "alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo";
test("in another project, an objection or an answer copying the records is withheld", () => {
  const copying: StandingObjection = { ...objection, concern: `It says ${privateSource} here`, answer: `Answer: ${privateSource}` };
  const issue = amendmentIssueOf({ ...base, own: false, sources: [privateSource], agreed: false, standing: [copying] });
  assert.ok(!issue.body.includes("alpha bravo charlie delta"));
  assert.ok(issue.body.includes(amendmentPositionWithheld));
  assert.ok(issue.body.includes(amendmentAnswerWithheld));
});

// The corrections' section: from its first identity line through the omission line, separators included.
const correctionsSection = (body: string): string => {
  const lines = body.split("\n");
  const start = lines.indexOf(AMENDMENT_HEADINGS.corrections) + 2;
  const end = lines.indexOf("", start);
  return lines.slice(start, end === -1 ? lines.length : end).join("\n");
};

test("5,000 corrections with long ids are listed within the identities' limit, the rest named by one line", () => {
  const many: RecurringCorrections = { corrections: Array.from({ length: 5000 }, (_, i) => ({ id: `${i}-${"x".repeat(1000)}`, review: 2, cycle: i, problem: "p", rationale: "r" })) as unknown as RecurringCorrections["corrections"] };
  const issue = amendmentIssueOf({ ...base, recurring: many, own: false });
  assert.ok(issue.body.length <= 65_536);
  assert.match(issue.body, /more correction/);
  const section = correctionsSection(issue.body);
  assert.match(section, /more correction/);
  assert.ok(section.length <= IDENTITIES_CHARACTER_LIMIT, String(section.length));
});

test("5,000 short corrections and their omission line stay within the identities' limit", () => {
  const many = { corrections: Array.from({ length: 5000 }, () => ({ id: "W1-R1-1", review: 1, cycle: 1, problem: "p", rationale: "r" })) } as unknown as RecurringCorrections;
  const section = correctionsSection(amendmentIssueOf({ ...base, recurring: many, own: false }).body);
  assert.match(section, /more correction/);
  assert.ok(section.length <= IDENTITIES_CHARACTER_LIMIT, String(section.length));
});

test("a field over its limit is cut to its limit exactly", () => {
  const longId = "i".repeat(201);
  const one = { corrections: [{ id: longId, review: 1, cycle: 1, problem: "p", rationale: "r" }] } as RecurringCorrections;
  const ownBody = amendmentIssueOf({ ...base, recurring: one }).body;
  const cutId = `${"i".repeat(199)}…`;
  assert.ok(ownBody.includes(`\`${cutId}\``), "the identity line and the quoted line cut the id at 200");
  assert.ok(!ownBody.includes("i".repeat(200)));
  const over = (c: string) => c.repeat(2001);
  const o: StandingObjection = { id: longId, concern: over("a"), remedy: over("b"), plannerConcern: over("c"), plannerRemedy: over("d"), answer: over("e") };
  const body = amendmentIssueOf({ ...base, agreed: false, standing: [o] }).body;
  assert.ok(body.includes(`\`${cutId}\``));
  for (const c of ["a", "b", "c", "d", "e"]) {
    assert.ok(body.includes(`${c.repeat(1999)}…`), c);
    assert.ok(!body.includes(c.repeat(2000)), c);
  }
});

// Code review 4 of issue #296 (W4-R1-1-1): an id that quotes another project's records is withheld.
const privatePhrase = "papaya quokka rhubarb saffron tamarind ugli vanilla walnut xigua yam zucchini acorn";
test("in another project, a correction's or an objection's id quoting the records is withheld, and in Interloq's own shown", () => {
  const corrections: RecurringCorrections = { corrections: [{ id: privatePhrase, review: 2, cycle: 1, problem: "p", rationale: "r" }, { id: "W2-R1-9", review: 2, cycle: 2, problem: "p", rationale: "r" }] };
  const standing: readonly StandingObjection[] = [{ ...objection, id: privatePhrase }];
  const other = amendmentIssueOf({ ...base, recurring: corrections, own: false, sources: [privatePhrase], agreed: false, standing });
  assert.ok(!quotesRecords(other.body, [privatePhrase]), other.body);
  assert.ok(other.body.includes(amendmentIdWithheld("correction", 1)), other.body);
  assert.ok(other.body.includes(amendmentIdWithheld("objection", 1)), other.body);
  assert.ok(other.body.includes("`W2-R1-9`"));
  const own = amendmentIssueOf({ ...base, recurring: corrections, own: true, sources: [privatePhrase], agreed: false, standing });
  assert.equal(own.body.split(privatePhrase).length - 1 >= 2, true, own.body);
  assert.ok(!own.body.includes(amendmentIdWithheld("correction", 1)));
});
