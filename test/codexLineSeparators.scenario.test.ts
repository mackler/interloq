import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect, Layer, Result } from "effect";
import { codexReviewerLayer } from "../src/codex.ts";
import { codexThread } from "../src/codexExec.ts";
import { program } from "../src/program.ts";
import type { AgentSdk } from "../src/sdk.ts";
import { FakeSdk } from "./fakeSdk.ts";
import { finished, runDirOf, scriptedStart, tempDir, tempRepo, testWiring, type TestOptions } from "./helpers.ts";

// Issue #284: an implementation run reviewed by the real Codex adapter over the real launcher, whose CLI prints, in every
// turn, an event carrying raw U+2028 and U+2029 inside a string. readline cut that event in two and the run halted.

const noQuestions = { questions_for_user: [] };

/** The events of one turn, the command's output carrying both separators raw. */
const turnText = (): string =>
  [
    { type: "thread.started", thread_id: "th-sep" },
    { type: "item.completed", item: { id: "c1", type: "command_execution", command: "printf", aggregated_output: "x y z", exit_code: 0, status: "completed" } },
    { type: "item.completed", item: { id: "m1", type: "agent_message", text: '{"issues":[]}' } },
    { type: "turn.completed", usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } },
  ]
    .map((e) => JSON.stringify(e) + "\n")
    .join("");

/** A fake Codex CLI in a directory of its own; `first`, where given, is what its first invocation prints instead. */
const fakeCli = (first: string | null = null): string => {
  const bin = tempDir("codex-sep-");
  const events = path.join(bin, "events.jsonl");
  fs.writeFileSync(events, turnText());
  const cli = path.join(bin, "codex");
  const opening = first === null ? "" : `if [ ! -e ${bin}/first-done ]; then : > ${bin}/first-done; cat ${path.join(bin, "first.jsonl")}; exit 0; fi\n`;
  if (first !== null) fs.writeFileSync(path.join(bin, "first.jsonl"), first);
  fs.writeFileSync(cli, `#!/bin/sh\ncat > /dev/null\n${opening}cat ${events}\n`, { mode: 0o755 });
  return cli;
};

/** The SDK of the test layers with the real launcher in place of the Codex SDK's thread. */
const sdkOver = (cli: string): AgentSdk => {
  const fake = new FakeSdk();
  const home = tempDir("codex-home-");
  return {
    inheritedEnv: fake.inheritedEnv,
    localTimeZone: fake.localTimeZone,
    readOutputTail: (p) => fake.readOutputTail(p),
    query: (p) => fake.query(p),
    stepReporter: (h) => fake.stepReporter(h),
    startThread: (options) => codexThread(Result.succeed({ path: cli, pathDirs: [] }), options ?? {}, { ...process.env, CODEX_HOME: home }),
  };
};

/** An implementation run whose reviews go to the real Codex adapter over `cli`. */
const runOver = async (cli: string, options: Partial<TestOptions> = {}) => {
  const repo = tempRepo();
  const { wiring, probe } = testWiring(repo, { steps: [{ output: noQuestions, plan: "v1" }], execs: [finished], ...options });
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), { ...wiring, sdk: sdkOver(cli), agents: Layer.merge(wiring.agents, codexReviewerLayer) })));
  return { code, probe, dir: runDirOf(repo) };
};

test("issue #284: a run whose every Codex turn carries U+2028 and U+2029 in an event ends 0, its code review run", async () => {
  const { code, probe, dir } = await runOver(fakeCli());
  assert.equal(code, 0, probe.ui.said.join("\n"));
  assert.ok(fs.existsSync(path.join(dir, "work-review-1", "changes.diff")), "the code review ran");
});

// Issue #284 (S3): a turn whose CLI printed a line that is not an event is a transport fault: retried, the line kept.
test("issue #284: an unreadable line in a Codex turn is retried as a transport fault and kept in invalid-replies/", async () => {
  const cut = '{"type":"item.completed",';
  const first = `${JSON.stringify({ type: "thread.started", thread_id: "th-cut" })}\n${cut}\n`;
  const { code, probe, dir } = await runOver(fakeCli(first), { config: { transportRetryDelaySeconds: 0.01 } });
  assert.equal(code, 0, probe.ui.said.join("\n"));
  const retry = probe.ui.notified.find((e) => e._tag === "TransportRetrying");
  assert.ok(retry !== undefined && retry._tag === "TransportRetrying" && retry.agent === "codex", "the Codex turn was retried");
  assert.match(retry.fault, /invalid-replies\//);
  const kept = fs.readdirSync(path.join(dir, "invalid-replies")).filter((n) => n.startsWith("codex-"));
  assert.ok(kept.some((n) => fs.readFileSync(path.join(dir, "invalid-replies", n), "utf8") === cut), "the line is kept");
});
