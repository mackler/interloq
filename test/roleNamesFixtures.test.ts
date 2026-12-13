// Issue #280: examples of the predicates the role names' tests share.
import assert from "node:assert/strict";
import { test } from "node:test";
import { namesAgentBare, namesRole } from "./roleNamesFixtures.ts";

test("an agent in a clause after a role, and the Codex CLI, are not bare", () => {
  for (const t of ["the reviewer (Codex) declined", "Reviewer (Claude Code, x): limit", "the Codex CLI wrote", "the default of the Codex login"]) assert.equal(namesAgentBare(t), false, t);
});

test("an agent named anywhere else is bare", () => {
  for (const t of ["Codex reviews", "[claude: Read a.txt]", "the reviewer is now Claude Code"]) assert.equal(namesAgentBare(t), true, t);
});

test("namesRole finds the role's name or phrase", () => {
  assert.equal(namesRole("Reviewer (Codex): x", "reviewer"), true);
  assert.equal(namesRole("the implementer and the reviewer", "both"), true);
  assert.equal(namesRole("the implementer", "reviewer"), false);
  assert.equal(namesRole("anything", "none"), true);
});

test("placeholder and case", () => {
  assert.equal(namesRole("which \${REVIEWER} reviewed", "reviewer"), false);
  assert.equal(namesRole("REVIEWER said", "reviewer"), false);
  assert.equal(namesRole("The reviewer said", "reviewer"), true);
  assert.equal(namesRole("Reviewer: x", "reviewer"), true);
  assert.equal(namesRole("by the reviewer", "reviewer"), true);
  // Code review 3 (S34): regression assertions of S11's predicate, a placeholder never counting as a role.
  assert.equal(namesRole("which \${REVIEWER} reviewed", "none"), false);
  assert.equal(namesRole("the implementer and the reviewer \${X}", "both"), false);
});
