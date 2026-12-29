import assert from "node:assert/strict";
import { test } from "node:test";
import { Result } from "effect";
import { ISSUES_TOKEN_VARIABLE, issuesCredential } from "../src/trackerConfig.ts";

// Issue #296 (requirements Q2): the token Interloq files an amendment's issue with, absent or blank refused by its name.
test("an absent or blank INTERLOQ_ISSUES_TOKEN is refused naming the variable, never a value", () => {
  assert.equal(ISSUES_TOKEN_VARIABLE, "INTERLOQ_ISSUES_TOKEN");
  for (const env of [{}, { INTERLOQ_ISSUES_TOKEN: "  " }]) {
    const result = issuesCredential(env);
    assert.ok(Result.isFailure(result));
    assert.equal(result.failure.variable, ISSUES_TOKEN_VARIABLE);
  }
  const ok = issuesCredential({ INTERLOQ_ISSUES_TOKEN: "github_pat_X" });
  assert.ok(Result.isSuccess(ok) && ok.success === "github_pat_X");
});
