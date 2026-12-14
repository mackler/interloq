import assert from "node:assert/strict";
import { test } from "node:test";
import { guardedCallPhrase, sessionTooLongText, suiteStoppedText } from "../src/prompts.ts";
import { CheckCommandInvalid, ClaudeSessionTooLong, ConfigInvalid, DecisionFormatUnreadable, decodeRunError, GitError, haltMessage, ProjectChanged, RecordsChanged, RoundInvalid, RoundLimitStop, SuiteStopped } from "../src/errors.ts";

test("haltMessage reports a typed error with its description", () => {
  const error = new ProjectChanged({ during: "planning", fileLabel: null, changes: [{ kind: "content_changed", path: "a.txt" }] });
  const message = haltMessage(error);
  assert.match(message ?? "", /^HALTED: the project outside plan-review\/ changed during a planning-phase call/);
  assert.match(message ?? "", /a\.txt/);
});

test("haltMessage returns null for an unrelated error", () => {
  assert.equal(haltMessage(new TypeError("x is not a function")), null);
});

test("haltMessage reports ConfigInvalid with the file and field path", () => {
  const error = new ConfigInvalid({ file: "/p/plan-review/config.json", path: "maxRounds", message: "Expected number" });
  assert.equal(haltMessage(error), "HALTED: /p/plan-review/config.json is not a valid configuration: Expected number (at maxRounds)");
});

// Finding 10: a value that only carries one of our tags is not one of our errors; the payload is validated.
test("haltMessage returns null for a tagged value without the payload of its tag", () => {
  assert.equal(haltMessage({ _tag: "GitError" }), null);
  assert.equal(haltMessage({ _tag: "ProjectChanged", during: "planning", fileLabel: null, changes: "none" }), null);
  assert.equal(haltMessage({ _tag: "NotOurs", message: "m" }), null);
});

test("decodeRunError accepts an instance and a plain payload alike, and haltMessage renders both", () => {
  const instance = new GitError({ args: ["status"], message: "not a repository" });
  assert.equal(haltMessage(instance), "HALTED: git status failed: not a repository");
  const plain = { _tag: "GitError", args: ["status"], message: "not a repository" };
  assert.equal(decodeRunError(plain)?._tag, "GitError");
  assert.equal(haltMessage(plain), "HALTED: git status failed: not a repository");
  assert.equal(decodeRunError(null), null);
});

// Stage A (finding 1 of docs/gui-review.md); issue #265: the halt names the guarded call.
for (const call of ["workResponse", "context"] as const) {
  test(`RecordsChanged of the call ${call} names the call and the changed records, and haltMessage renders an instance and a plain value alike`, () => {
    const changes = [{ kind: "content_changed", path: "plan.md" }, { kind: "added", path: "notes/x.md" }] as const;
    const instance = new RecordsChanged({ call, changes });
    const plain = { _tag: "RecordsChanged", call, changes };
    const message = haltMessage(instance) ?? "";
    assert.ok(message.startsWith(`HALTED: a record under plan-review/ changed during ${guardedCallPhrase(call)}`), message);
    assert.match(message, /content changed: plan\.md/);
    assert.match(message, /added: notes\/x\.md/);
    assert.equal(haltMessage(plain), message);
    if (call === "context") assert.ok(!message.includes("work response"), message);
  });
  test(`RecordsChanged of the call ${call} round-trips through decodeRunError`, () => {
    const plain = { _tag: "RecordsChanged", call, changes: [{ kind: "removed", path: "requirements.md" }] };
    assert.deepEqual(decodeRunError(plain), plain);
  });
}

// Issue #14: the user reads "cycle" where the program says "round".
test("the cycle limit's stop and an invalid cycle are described in cycles", () => {
  assert.equal(haltMessage(new RoundLimitStop({ heading: "Planning phase 1" })), "HALTED: stopped by the user at the cycle limit of Planning phase 1");
  const invalid = new RoundInvalid({ duplicateIssues: ["A"], missing: [], duplicateDispositions: [], unknownDispositions: [], emptyIds: [], collidingIds: [], blankEffects: [], blankPositions: [] });
  assert.match(haltMessage(invalid) ?? "", /^HALTED: the cycle is invalid: /);
});

// Decision support, plan step 2.1: the format of docs/decision-making.md is read before the run.
test("DecisionFormatUnreadable names the file, round-trips through decodeRunError and is rendered by haltMessage", () => {
  const error = new DecisionFormatUnreadable({ file: "/opt/interloq/docs/decision-making.md", message: "ENOENT" });
  assert.equal(haltMessage(error), "HALTED: the decision-making format /opt/interloq/docs/decision-making.md could not be read: ENOENT");
  assert.equal(decodeRunError({ _tag: "DecisionFormatUnreadable", file: "f", message: "m" })?._tag, "DecisionFormatUnreadable");
});

// Issue #122: a session too long for Claude Code to accept is a halt of its own, naming its cause.
test("ClaudeSessionTooLong names the cause, round-trips through decodeRunError and is rendered by haltMessage (role names)", () => {
  const error = new ClaudeSessionTooLong({ message: "Prompt is too long", agent: "claude" });
  assert.equal(haltMessage(error), `HALTED: ${sessionTooLongText("claude", "Prompt is too long")}`);
  assert.match(sessionTooLongText("claude", "Prompt is too long"), /session/);
  assert.equal(decodeRunError({ _tag: "ClaudeSessionTooLong", message: "Prompt is too long" })?._tag, "ClaudeSessionTooLong");
});

// Issue #181: the developer stops the run after the final suite was stopped outside the work.
test("SuiteStopped names the command and the reason, round-trips through decodeRunError and is rendered by haltMessage", () => {
  const fields = { command: "npm test", suite: 2, stops: 2, reason: "it ran longer than 40 minutes and was stopped" };
  assert.equal(haltMessage(new SuiteStopped(fields)), `HALTED: ${suiteStoppedText(fields.command, fields.suite, fields.stops, fields.reason)}`);
  assert.deepEqual(decodeRunError({ _tag: "SuiteStopped", ...fields }), { _tag: "SuiteStopped", ...fields });
});

test("issue #162: CheckCommandInvalid names each command and script, and round-trips through decodeRunError", () => {
  const error = new CheckCommandInvalid({ problems: [{ _tag: "MissingScript", command: "npm run x", script: "x" }, { _tag: "NoManifest", command: "npm test" }] });
  assert.match(haltMessage(error) ?? "", /"npm run x" names the script "x"/u);
  assert.match(haltMessage(error) ?? "", /"npm test" runs an npm script, and the project has no package.json/u);
  assert.deepEqual(decodeRunError({ _tag: "CheckCommandInvalid", problems: [{ _tag: "NoManifest", command: "npm test" }] }), { _tag: "CheckCommandInvalid", problems: [{ _tag: "NoManifest", command: "npm test" }] });
});
