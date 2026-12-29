import assert from "node:assert/strict";
import { test } from "node:test";
import { amendmentIssueOf, amendmentKeyIn, amendmentKeyOf, IDENTITIES_CHARACTER_LIMIT, type RecurringCorrections, type StandingObjection } from "../src/amendment.ts";
import { RECORDS_DIR, runRootOf } from "../src/artifacts.ts";
import { amendmentAnswerWithheld, amendmentPositionWithheld } from "../src/prompts.ts";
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

test("5,000 corrections with long ids are listed within the identities' limit, the rest named by one line", () => {
  const many: RecurringCorrections = { corrections: Array.from({ length: 5000 }, (_, i) => ({ id: `${i}-${"x".repeat(1000)}`, review: 2, cycle: i, problem: "p", rationale: "r" })) as unknown as RecurringCorrections["corrections"] };
  const issue = amendmentIssueOf({ ...base, recurring: many, own: false });
  assert.ok(issue.body.length <= 65_536);
  assert.match(issue.body, /more correction/);
  const identities = issue.body.split("\n").filter((l) => l.startsWith("- `") && l.includes("code review"));
  assert.ok(identities.join("\n").length <= IDENTITIES_CHARACTER_LIMIT);
});
