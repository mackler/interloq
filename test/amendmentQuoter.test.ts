// Code review 2 of issue #296 (W2-R3-1-2): the quotation check builds its run set once per validation and per issue, so
// a draft with many fields, or an issue with many objections, costs one pass over the sources.
import assert from "node:assert/strict";
import { test } from "node:test";
import { amendmentIssueOf, amendmentValidation, type StandingObjection } from "../src/amendment.ts";
import type * as S from "../src/schema.ts";
import { TEST_ROOT } from "./helpers.ts";
import { AMENDMENT_QUOTE_CPU_LIMIT_MS, measured } from "./longPassageFixture.ts";

/** One source of 200,000 characters of distinct words. */
const SOURCE = Array.from({ length: 42_000 }, (_, n) => `w${n.toString(36)}`).join(" ").slice(0, 200_000);
const eight = (k: number) => Array.from({ length: 8 }, (_, i) => `b${k}x${i}`).join(" ");
const draft: S.AmendmentDraft = { rule: { kind: "existing", name: "TEST_FIRST_RULE", amended_wording: "Amended." }, reason: "It let the case through.", decided_behaviors: Array.from({ length: 2_000 }, (_, k) => eight(k)) };

test("the validation of a draft with 2,000 decided behaviors against a 200,000-character source is within the bound", () => {
  const validate = amendmentValidation<S.AmendmentReply>([SOURCE]);
  const { leastMs } = measured(() => validate({ draft }), 1);
  assert.ok(leastMs <= AMENDMENT_QUOTE_CPU_LIMIT_MS, `${leastMs} ms`);
});

test("the issue with 200 standing objections against a 200,000-character source is rendered within the bound", () => {
  const standing: readonly StandingObjection[] = Array.from({ length: 200 }, (_, k) => ({ id: `A-R1-${k}`, concern: eight(k), remedy: eight(k + 1), plannerConcern: eight(k + 2), plannerRemedy: eight(k + 3), answer: eight(k + 4) }));
  const small: S.AmendmentDraft = { ...draft, decided_behaviors: ["behavior 4"] };
  const recurring = { corrections: [{ id: "W2-R1-1", review: 2, cycle: 1, problem: "p", rationale: "r" }] } as const;
  const { leastMs } = measured(() => amendmentIssueOf({ root: TEST_ROOT, draft: small, recurring, own: false, sources: [SOURCE], agreed: false, standing }), 1);
  assert.ok(leastMs <= AMENDMENT_QUOTE_CPU_LIMIT_MS, `${leastMs} ms`);
});
