// Issue #285 (requirement 3, decision Q1): a code review's response refused as too long as the first request of its new
// session is made once more in a new session that names the change by its path, Claude Code allowed to read; only a
// refusal of that try halts.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect } from "effect";
import { program } from "../src/program.ts";
import * as prompts from "../src/prompts.ts";
import { finished, issue, respond, scriptedStart, tempRepo, type TestOptions, testWiring } from "./helpers.ts";

const TOO_LONG = "Prompt is too long";
const noQuestions = { questions_for_user: [] };
const read = (dir: string, name: string): string => fs.readFileSync(path.join(dir, name), "utf8");
const run = async (options: TestOptions) => {
  const { wiring, probe } = testWiring(tempRepo(), options);
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)));
  return { code, probe };
};
const inOrder = (text: string, parts: readonly string[]): void => {
  let at = -1;
  for (const part of parts) {
    const found = text.indexOf(part, at + 1);
    assert.ok(found > at, `not found in order: ${part.slice(0, 100)}`);
    at = found;
  }
};

test("(a) the response refused as its new session's first request is made once more by path, readProject; the line said and written; 0", async () => {
  const { code, probe } = await run({
    steps: [{ output: noQuestions, plan: "v1" }, { sessionTooLong: TOO_LONG }, { output: respond([["W1-R1-1", "rejected"]]) }],
    reviews: [{ issues: [] }, { issues: [issue("W1-R1-1")] }, { issues: [] }],
    execs: [finished],
    config: { maxIdleRounds: 9 },
  });
  assert.equal(code, 0, read(probe.dir, "conversation.md").slice(-2000));
  const [, embedded, byPath] = probe.planner.prompts;
  assert.ok(!embedded!.includes(prompts.CHANGE_BY_PATH_SENTENCE));
  assert.ok(byPath!.includes(prompts.CHANGE_BY_PATH_SENTENCE));
  assert.deepEqual(probe.planner.capabilities.slice(1), ["readOnly", "readProject"]);
  const line = probe.ui.said.find((l) => l.startsWith("Code review 1, cycle 1: the response's prompt was too long even for a new session"));
  assert.ok(line !== undefined && line.includes("work-review-1/changes.diff"), probe.ui.said.join("\n"));
  assert.ok(read(probe.dir, "conversation.md").includes(line));
});

test("(b) the by-path try refused too halts with 1 (role names)", async () => {
  const { code, probe } = await run({
    steps: [{ output: noQuestions, plan: "v1" }, { sessionTooLong: TOO_LONG }, { sessionTooLong: TOO_LONG }],
    reviews: [{ issues: [] }, { issues: [issue("W1-R1-1")] }],
    execs: [finished],
  });
  assert.equal(code, 1);
  assert.ok(probe.ui.said.some((l) => l.includes(`HALTED: ${prompts.sessionTooLongText("claude", TOO_LONG)}`)));
});

test("(c) a repair turn refused after the embedded response succeeded makes no by-path try; the renewed request refused halts", async () => {
  const { code, probe } = await run({
    steps: [{ output: noQuestions, plan: "v1" }, { output: { not: "a response" } }, { sessionTooLong: TOO_LONG }, { sessionTooLong: TOO_LONG }],
    reviews: [{ issues: [] }, { issues: [issue("W1-R1-1")] }],
    execs: [finished],
  });
  assert.equal(code, 1);
  assert.ok(!probe.planner.prompts.some((p) => p.includes(prompts.CHANGE_BY_PATH_SENTENCE)));
  assert.ok(probe.planner.history.get("renewed-1")?.[0]?.includes(prompts.FRESH_SESSION_SENTENCE));
});

test("(d) a by-path response followed by an investigation turn refused on its session: replayed after the by-path prompt and its reply, readProject; 0", async () => {
  const ID = "W1-R1-1";
  const disputing = { ...respond([["W1-R2-1", "rejected"]]), self_corrections: [{ id: ID, new_action: "accepted" as const, explanation: "the point was right after all", concern: "c", remedy: "r", resolution: null }] };
  const { code, probe } = await run({
    steps: [
      { output: noQuestions, plan: "v1" },
      { output: respond([[ID, "rejected"]]) },
      { sessionTooLong: TOO_LONG },
      { output: { ...respond([["W1-R2-1", "rejected"]]), self_corrections: [{ id: ID, new_action: "rejected" as const, explanation: "the rejection stands, firmly", concern: "c", remedy: "r", resolution: null }] } },
      { sessionTooLong: TOO_LONG },
      { output: disputing },
      { output: noQuestions, plan: "v2" },
    ],
    reviews: [{ issues: [] }, { issues: [issue(ID)] }, { issues: [issue("W1-R2-1")] }, { issues: [] }, { issues: [] }, { issues: [] }, { issues: [] }],
    execs: [finished, finished],
    config: { maxIdleRounds: 9 },
  });
  assert.ok([0, 1].includes(code));
  const byPath = probe.planner.prompts.find((p) => p.includes(prompts.CHANGE_BY_PATH_SENTENCE))!;
  const investigation = probe.planner.prompts[probe.planner.prompts.indexOf(byPath) + 1]!;
  const fresh = [...probe.planner.history.entries()].filter(([s]) => s.startsWith("renewed-")).map(([, ps]) => ps[0]!).find((p) => p.includes(prompts.FRESH_SESSION_SENTENCE));
  assert.ok(fresh !== undefined, [...probe.planner.history.keys()].join(","));
  inOrder(fresh, [prompts.FRESH_SESSION_SENTENCE, byPath, prompts.EARLIER_REPLY_HEADING, "the rejection stands, firmly", prompts.REQUEST_NOW_HEADING, investigation]);
  const at = probe.planner.prompts.indexOf(byPath);
  assert.deepEqual(probe.planner.capabilities.slice(at, at + 3), ["readProject", "readProject", "readProject"]);
  assert.equal(code, 0, read(probe.dir, "conversation.md").slice(-2000));
});

test("(c2) a validation repair turn refused after the embedded response decoded makes no by-path try; the renewed request replays the response and its reply; 1 (role names)", async () => {
  const { code, probe } = await run({
    steps: [{ output: noQuestions, plan: "v1" }, { output: respond([]) }, { sessionTooLong: TOO_LONG }, { sessionTooLong: TOO_LONG }],
    reviews: [{ issues: [] }, { issues: [issue("W1-R1-1")] }],
    execs: [finished],
  });
  assert.equal(code, 1);
  assert.ok(probe.ui.said.some((l) => l.includes(`HALTED: ${prompts.sessionTooLongText("claude", TOO_LONG)}`)), probe.ui.said.join("\n"));
  assert.ok(!probe.planner.prompts.some((p) => p.includes(prompts.CHANGE_BY_PATH_SENTENCE)));
  assert.ok(!read(probe.dir, "conversation.md").includes("the response's prompt was too long even for a new session"));
  const [, response, repair] = probe.planner.prompts;
  assert.ok(repair!.includes("W1-R1-1"), repair);
  const renewed = probe.planner.history.get("renewed-1")?.[0];
  assert.ok(renewed !== undefined, [...probe.planner.history.keys()].join(","));
  const recorded = fs.existsSync(path.join(probe.dir, "work-review-1", "cc-1.json"))
    ? read(probe.dir, "work-review-1/cc-1.json")
    : fs.readdirSync(path.join(probe.dir, "invalid-replies")).map((f) => read(path.join(probe.dir, "invalid-replies"), f)).find((t) => t.includes('"dispositions"'))!;
  assert.ok(recorded.includes('"dispositions"'), recorded);
  const afterResponse = renewed.indexOf(response!) + response!.length;
  const replyStart = renewed.indexOf(prompts.EARLIER_REPLY_HEADING, afterResponse) + prompts.EARLIER_REPLY_HEADING.length;
  const replyEnd = renewed.indexOf(prompts.REQUEST_NOW_HEADING, replyStart);
  assert.equal(renewed.slice(replyStart, replyEnd).trim(), recorded.trim());
  inOrder(renewed, [prompts.FRESH_SESSION_SENTENCE, response!, prompts.EARLIER_REPLY_HEADING, recorded.trim(), prompts.REQUEST_NOW_HEADING, repair!]);
});
