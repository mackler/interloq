// Issue #276: the reviewer, the fallback reviewer and the bound of a reviewer's session in the configuration.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import fc from "fast-check";
import { Cause, Effect, Exit, Option } from "effect";
import { theRoleAndAgent } from "../src/agents.ts";
import { describe } from "../src/errors.ts";
import { namesAgentBare } from "./roleNamesFixtures.ts";
import { loadConfig } from "../src/config.ts";
import { platformLayer } from "../src/platform.ts";
import { tempRepo } from "./helpers.ts";

const setup = () => {
  const project = tempRepo();
  fs.mkdirSync(path.join(project, "plan-review"), { recursive: true });
  const shared = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pr-shared-")), "config.json");
  return { project, shared, own: path.join(project, "plan-review", "config.json") };
};
const load = (project: string, shared: string) => Effect.runPromise(loadConfig(project, shared).pipe(Effect.provide(platformLayer)));
const refused = async (project: string, shared: string, ...texts: RegExp[]) => {
  const exit = await Effect.runPromiseExit(loadConfig(project, shared).pipe(Effect.provide(platformLayer)));
  assert.ok(Exit.isFailure(exit), "the configuration was accepted");
  const error = Cause.findErrorOption(exit.cause);
  assert.ok(Option.isSome(error), Cause.pretty(exit.cause));
  assert.equal(error.value._tag, "ConfigInvalid");
  for (const text of texts) assert.match(describe(error.value), text);
};
const write = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value));
const SONNET = { agent: "claude", model: "claude-sonnet-5-5[1m]", effort: "high" } as const;

test("the reviewer is Codex by default, with no fallback and a session bound of 500,000", async () => {
  const { project, shared } = setup();
  const config = await load(project, shared);
  assert.deepEqual(config.reviewer, { agent: "codex" });
  assert.equal(config.fallbackReviewer, null);
  assert.equal(config.reviewTurnInputLimit, 500_000);
});

test("a Claude Code reviewer and a fallback reviewer decode", async () => {
  const { project, shared, own } = setup();
  write(own, { reviewer: SONNET });
  assert.deepEqual((await load(project, shared)).reviewer, SONNET);
  write(own, { reviewer: { agent: "codex" }, fallbackReviewer: SONNET });
  const config = await load(project, shared);
  assert.deepEqual(config.reviewer, { agent: "codex" });
  assert.deepEqual(config.fallbackReviewer, SONNET);
});

test("a malformed reviewer or fallback reviewer is ConfigInvalid", async () => {
  for (const value of [
    { reviewer: { agent: "claude", effort: "high" } },
    { reviewer: { agent: "claude", model: " ", effort: "high" } },
    { reviewer: { agent: "claude", model: "m", effort: "huge" } },
    { reviewer: { agent: "claude", model: "m", effort: "high", extra: 1 } },
    { reviewer: { agent: "gemini" } },
    { fallbackReviewer: { agent: "codex" } },
    { fallbackReviewer: { agent: "claude", model: "m" } },
  ]) {
    const { project, shared, own } = setup();
    write(own, value);
    await refused(project, shared, new RegExp(Object.keys(value)[0]!));
  }
});

test("a fallback reviewer beside a Claude Code reviewer is ConfigInvalid, from one file or two, naming the fallback's file", async () => {
  const one = setup();
  write(one.own, { reviewer: SONNET, fallbackReviewer: SONNET });
  await refused(one.project, one.shared, /fallbackReviewer/, new RegExp(one.own.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  const two = setup();
  write(two.shared, { fallbackReviewer: SONNET });
  write(two.own, { reviewer: SONNET });
  await refused(two.project, two.shared, /fallbackReviewer/, new RegExp(two.shared.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
});

test("the old name codexTurnInputLimit is read as reviewTurnInputLimit; both in one file are ConfigInvalid", async () => {
  const a = setup();
  write(a.own, { codexTurnInputLimit: 1 });
  assert.equal((await load(a.project, a.shared)).reviewTurnInputLimit, 1);
  const b = setup();
  write(b.own, { codexTurnInputLimit: 1, reviewTurnInputLimit: 2 });
  await refused(b.project, b.shared, /codexTurnInputLimit/, /reviewTurnInputLimit/);
  const c = setup();
  write(c.own, { codexTurnInputLimit: 0 });
  await refused(c.project, c.shared, /codexTurnInputLimit/);
});

test("across files, the later source's key wins, whichever name each uses", async () => {
  await fc.assert(
    fc.asyncProperty(fc.integer({ min: 1, max: 10_000_000 }), fc.integer({ min: 1, max: 10_000_000 }), fc.boolean(), fc.boolean(), fc.constantFrom("none", "shared", "own", "both"), async (s, o, sharedOld, ownOld, where) => {
      const { project, shared, own } = setup();
      if (where === "shared" || where === "both") write(shared, { [sharedOld ? "codexTurnInputLimit" : "reviewTurnInputLimit"]: s });
      if (where === "own" || where === "both") write(own, { [ownOld ? "codexTurnInputLimit" : "reviewTurnInputLimit"]: o });
      const expected = where === "none" ? 500_000 : where === "shared" ? s : o;
      assert.equal((await load(project, shared)).reviewTurnInputLimit, expected);
    }),
    { numRuns: 25 },
  );
});

test("a fallback reviewer beside a Claude Code reviewer: the refusal's role names name no agent bare", async () => {
  const { project, shared, own } = setup();
  write(own, { reviewer: SONNET, fallbackReviewer: SONNET });
  const exit = await Effect.runPromiseExit(loadConfig(project, shared).pipe(Effect.provide(platformLayer)));
  assert.ok(Exit.isFailure(exit));
  const error = Cause.findErrorOption(exit.cause);
  assert.ok(Option.isSome(error));
  const text = describe(error.value);
  assert.ok(text.includes(theRoleAndAgent("codex")), text);
  assert.ok(!namesAgentBare(text), text);
});
