import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import fc from "fast-check";
import { Codex, type ThreadOptions } from "@openai/codex-sdk";
import { classifiedText, codexArgs, codexEnv, exitText, lastLine, plainFailure, splitLines, turnEnd } from "../src/codexArgs.ts";
import { UNREADABLE_EVENT_TEXT, unreadableEventFault } from "../src/prompts.ts";

// Issue #158: Interloq starts the Codex CLI itself; its arguments and environment are the SDK's.

const START: ThreadOptions = { workingDirectory: "/proj", sandboxMode: "danger-full-access", approvalPolicy: "never" };

test("codexArgs: a first turn with the options startPhase passes, with and without a model", () => {
  assert.deepEqual(codexArgs({ options: START, threadId: null, outputSchemaFile: "/tmp/s/schema.json" }), [
    "exec", "--experimental-json", "--sandbox", "danger-full-access", "--cd", "/proj",
    "--output-schema", "/tmp/s/schema.json", "--config", 'approval_policy="never"',
  ]);
  assert.deepEqual(codexArgs({ options: { ...START, model: "gpt-x" }, threadId: null, outputSchemaFile: null }), [
    "exec", "--experimental-json", "--model", "gpt-x", "--sandbox", "danger-full-access", "--cd", "/proj",
    "--config", 'approval_policy="never"',
  ]);
});

test("codexArgs: a resumed turn ends with resume, --, and the thread's id", () => {
  assert.deepEqual(codexArgs({ options: START, threadId: "th-1", outputSchemaFile: "/s.json" }), [
    "exec", "--experimental-json", "--sandbox", "danger-full-access", "--cd", "/proj",
    "--output-schema", "/s.json", "--config", 'approval_policy="never"', "resume", "--", "th-1",
  ]);
});

test("codexEnv: the defined inherited variables, the originator, the executable's directories first on PATH", () => {
  const env = codexEnv({ A: "1", B: undefined, PATH: "/usr/bin:/x:/bin" }, ["/x", "/y"]);
  assert.deepEqual(env, { A: "1", PATH: "/x:/y:/usr/bin:/bin", CODEX_INTERNAL_ORIGINATOR_OVERRIDE: "codex_sdk_ts" });
  assert.equal(codexEnv({ CODEX_INTERNAL_ORIGINATOR_OVERRIDE: "mine" }, []).CODEX_INTERNAL_ORIGINATOR_OVERRIDE, "mine");
  assert.equal(codexEnv({}, []).PATH, undefined);
});

const options: fc.Arbitrary<ThreadOptions> = fc.record(
  {
    model: fc.string({ minLength: 1 }),
    threadSource: fc.string(),
    sandboxMode: fc.constantFrom("read-only", "workspace-write", "danger-full-access"),
    workingDirectory: fc.string({ minLength: 1 }),
    skipGitRepoCheck: fc.boolean(),
    modelReasoningEffort: fc.constantFrom("minimal", "low", "medium", "high"),
    networkAccessEnabled: fc.boolean(),
    webSearchMode: fc.constantFrom("disabled", "cached", "live"),
    webSearchEnabled: fc.boolean(),
    approvalPolicy: fc.constantFrom("never", "on-request", "on-failure", "untrusted"),
    additionalDirectories: fc.array(fc.string({ minLength: 1 }), { maxLength: 3 }),
  },
  { requiredKeys: [] },
) as fc.Arbitrary<ThreadOptions>;

test("property: codexArgs begins with exec --experimental-json, resumes iff a thread id is given, and carries each option", () => {
  fc.assert(
    fc.property(options, fc.option(fc.string({ minLength: 1 }), { nil: null }), (o, threadId) => {
      const args = codexArgs({ options: o, threadId, outputSchemaFile: null });
      assert.deepEqual(args.slice(0, 2), ["exec", "--experimental-json"]);
      const at = args.indexOf("resume");
      assert.equal(threadId !== null, at >= 0 && args[at + 1] === "--" && args[at + 2] === threadId);
      if (o.model) assert.ok(args.includes("--model") && args.includes(o.model));
      if (o.sandboxMode) assert.ok(args.includes("--sandbox"));
      if (o.workingDirectory) assert.equal(args[args.indexOf("--cd") + 1], o.workingDirectory);
      if (o.skipGitRepoCheck) assert.ok(args.includes("--skip-git-repo-check"));
      for (const d of o.additionalDirectories ?? []) assert.ok(args.includes(d));
      if (o.approvalPolicy) assert.ok(args.includes(`approval_policy="${o.approvalPolicy}"`));
    }),
  );
});

/** A fake CLI that records its argv and stdin, then prints a converging turn. */
const recordingCli = (dir: string): { path: string; record: string } => {
  const record = path.join(dir, "record.json");
  const file = path.join(dir, "codex");
  fs.writeFileSync(
    file,
    `#!/usr/bin/env node
const fs = require("node:fs");
let input = "";
process.stdin.on("data", (d) => (input += d));
process.stdin.on("end", () => {
  fs.writeFileSync(${JSON.stringify(record)}, JSON.stringify({ argv: process.argv.slice(2), input }));
  const out = (e) => process.stdout.write(JSON.stringify(e) + "\\n");
  out({ type: "thread.started", thread_id: "th-9" });
  out({ type: "item.completed", item: { id: "m", type: "agent_message", text: "{}" } });
  out({ type: "turn.completed", usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } });
});
`,
    { mode: 0o755 },
  );
  return { path: file, record };
};

const drain = async (events: AsyncGenerator<unknown>): Promise<void> => {
  for await (const _ of events) void _;
};

/** The schema file's position compared, its path not: each turn writes a fresh one. */
const withoutSchemaPath = (args: readonly string[]): string[] => args.map((a, i) => (i > 0 && args[i - 1] === "--output-schema" ? "<schema>" : a));

const SEAM_OPTIONS: readonly ThreadOptions[] = [START, { ...START, model: "gpt-x" }, { model: "m", skipGitRepoCheck: true, modelReasoningEffort: "high", networkAccessEnabled: false, webSearchMode: "live", additionalDirectories: ["/a", "/b"], threadSource: "src" }];

test("the seam: the SDK's exec and codexArgs give the CLI the same arguments, first and resumed turns", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-args-"));
  try {
    const cli = recordingCli(dir);
    for (const o of SEAM_OPTIONS) {
      const codex = new Codex({ codexPathOverride: cli.path });
      const first = codex.startThread(o);
      await drain((await first.runStreamed("prompt", { outputSchema: { type: "object" } })).events);
      const sdkFirst = JSON.parse(fs.readFileSync(cli.record, "utf8")).argv as string[];
      assert.deepEqual(withoutSchemaPath(sdkFirst), withoutSchemaPath(codexArgs({ options: o, threadId: null, outputSchemaFile: "x" })));
      const resumed = codex.resumeThread("th-9", o);
      await drain((await resumed.runStreamed("again")).events);
      const sdkResumed = JSON.parse(fs.readFileSync(cli.record, "utf8")).argv as string[];
      assert.deepEqual(sdkResumed, [...codexArgs({ options: o, threadId: "th-9", outputSchemaFile: null })]);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("exitText: the Codex CLI exit text of a nonzero exit or a signal, none for a clean exit", () => {
  assert.equal(exitText({ code: 0, signal: null }, "x"), null);
  assert.equal(exitText({ code: 2, signal: null }, "bad"), "the Codex CLI exited with code 2: bad");
  assert.equal(exitText({ code: null, signal: "SIGTERM" }, ""), "the Codex CLI exited with signal SIGTERM: ");
});

test("turnEnd: a kept error wins over a nonzero exit; otherwise the Codex CLI exit text or nothing", () => {
  const epipe = new Error("write EPIPE");
  assert.deepEqual(turnEnd(epipe, { code: 3, signal: null }, ""), { kind: "kept", error: epipe });
  assert.deepEqual(turnEnd(null, { code: 3, signal: null }, "e"), { kind: "exited", text: "the Codex CLI exited with code 3: e" });
  assert.equal(turnEnd(null, { code: 0, signal: null }, ""), null);
});

// Issue #233: the failure Codex recorded when its CLI exits without printing it.
import type { ThreadEvent } from "@openai/codex-sdk";
import { classifyCodex } from "../src/transport.ts";
import { CODEX_RATE_LIMIT_TYPE } from "../src/limitReset.ts";
import { recordedFailureText, sessionFailureOf, streamFailureOf } from "../src/codexArgs.ts";

const TOO_MANY = "exceeded retry limit, last status: 429 Too Many Requests";
const completeWithError = { type: "task_complete", last_agent_message: null, error: { message: TOO_MANY, codex_error_info: { response_too_many_failed_attempts: { http_status_code: 429 } } } };
const wrapped = (payload: object) => JSON.stringify({ timestamp: "2026-11-02T12:40:01.000Z", type: "event_msg", payload });

test("streamFailureOf: the turn.failed message and the last error notice, each null where absent", () => {
  const events = [
    { type: "thread.started", thread_id: "t" },
    { type: "error", message: "Reconnecting... 1/5" },
    { type: "error", message: "Reconnecting... 2/5" },
    { type: "turn.failed", error: { message: TOO_MANY } },
  ] as ThreadEvent[];
  assert.deepEqual(streamFailureOf(events), { failed: TOO_MANY, notice: "Reconnecting... 2/5" });
  assert.deepEqual(streamFailureOf([]), { failed: null, notice: null });
});

test("sessionFailureOf: the last turn's task_complete error, wrapped in a payload or at the top level", () => {
  assert.equal(sessionFailureOf([wrapped({ type: "task_started" }), wrapped(completeWithError)]), TOO_MANY);
  assert.equal(sessionFailureOf([JSON.stringify({ type: "task_started" }), JSON.stringify(completeWithError)]), TOO_MANY);
});

test("sessionFailureOf: an earlier turn's error before a clean turn, garbage lines and no lines give null", () => {
  assert.equal(sessionFailureOf([wrapped({ type: "task_started" }), wrapped(completeWithError), wrapped({ type: "task_started" }), wrapped({ type: "task_complete", last_agent_message: "ok" })]), null);
  assert.equal(sessionFailureOf(["not json", "{", "42", "null"]), null);
  assert.equal(sessionFailureOf([]), null);
});

test("sessionFailureOf: an error record's message where no task_complete carries one, garbage skipped", () => {
  assert.equal(sessionFailureOf(["{", wrapped({ type: "task_started" }), wrapped({ type: "error", message: "boom" }), wrapped({ type: "task_complete", last_agent_message: null })]), "boom");
});

// Issue #280 (S14): the exit text exitText gives reaches the recorded failure's text whole.
test("Codex CLI exit seam: recordedFailureText keeps the exit text exitText gives", () => {
  assert.equal(recordedFailureText(TOO_MANY, exitText({ code: 1, signal: null }, "Reading prompt from stdin...\n")!), `${TOO_MANY} (the Codex CLI exited with code 1: Reading prompt from stdin...)`);
});

test("recordedFailureText: the recorded cause first, the exit kept as evidence, trimmed", () => {
  assert.equal(recordedFailureText(TOO_MANY, "Codex Exec exited with code 1: Reading prompt from stdin...\n"), `${TOO_MANY} (Codex Exec exited with code 1: Reading prompt from stdin...)`);
});

// Issue #251: a recorded 429 is limited with the rate type, unless the text also names a limit of another type or a
// refusal no wait can fix.
const OTHER_EVIDENCE = /usage limit|hit your limit|quota|at capacity|overloaded|invalid_json_schema|outputSchema|unauthorized|forbidden|invalid api key|not logged in|log in again|model_not_found|does not exist or you do not have access|unknown model|to use codex with your chatgpt plan|\b4\d\d\b/gi;
test("property: recordedFailureText begins with the cause, contains the trimmed exit, and a recorded 429 is limited", () => {
  fc.assert(
    fc.property(fc.string(), fc.string(), (exitTail, extra) => {
      const exit = `Codex Exec exited with code 1: ${exitTail}`;
      const text = recordedFailureText(`${TOO_MANY}${extra.replace(OTHER_EVIDENCE, "")}`, exit);
      assert.ok(text.startsWith(TOO_MANY));
      assert.ok(text.includes(exit.trim()));
      if (text.replace(TOO_MANY, "").match(OTHER_EVIDENCE) === null) assert.deepEqual(classifyCodex(text), { kind: "limited", reset: { kind: "unknown" }, limitType: CODEX_RATE_LIMIT_TYPE });
    }),
    { numRuns: 200 },
  );
});

// Issue #251: the reset of a Codex limit read from its session file's rate_limits.
import { sessionLimitResetOf } from "../src/codexArgs.ts";
const tokenCount = (rate_limits: unknown): string => JSON.stringify({ timestamp: "2026-11-03T19:13:00.000Z", type: "event_msg", payload: { type: "token_count", info: null, rate_limits } });
const RESET_S = 1793990000;
test("sessionLimitResetOf: an exhausted window's reset, the later of two, and one named by rate_limit_reached_type", () => {
  assert.deepEqual(sessionLimitResetOf([tokenCount({ primary: { used_percent: 100, window_minutes: 300, resets_at: RESET_S } })]), { kind: "instant", atMs: RESET_S * 1000 });
  assert.deepEqual(
    sessionLimitResetOf([tokenCount({ primary: { used_percent: 100, resets_at: RESET_S }, secondary: { used_percent: 101, resets_at: RESET_S + 60 } })]),
    { kind: "instant", atMs: (RESET_S + 60) * 1000 },
  );
  assert.deepEqual(
    sessionLimitResetOf([tokenCount({ primary: { used_percent: 40, resets_at: RESET_S }, secondary: { used_percent: 99, resets_at: RESET_S + 7 }, rate_limit_reached_type: "secondary" })]),
    { kind: "instant", atMs: (RESET_S + 7) * 1000 },
  );
  assert.deepEqual(
    sessionLimitResetOf([tokenCount({ primary: { used_percent: 100, resets_at: 1 } }), tokenCount({ primary: { used_percent: 100, resets_at: RESET_S } })]),
    { kind: "instant", atMs: RESET_S * 1000 },
  );
});

test("sessionLimitResetOf: no exhausted window, no rate_limits, malformed JSON or a non-numeric resets_at gives null", () => {
  assert.equal(sessionLimitResetOf([tokenCount({ primary: { used_percent: 99, resets_at: RESET_S } })]), null);
  assert.equal(sessionLimitResetOf([JSON.stringify({ type: "event_msg", payload: { type: "token_count" } })]), null);
  assert.equal(sessionLimitResetOf(["{", "not json"]), null);
  assert.equal(sessionLimitResetOf([tokenCount({ primary: { used_percent: 100, resets_at: "soon" } })]), null);
  assert.equal(sessionLimitResetOf([tokenCount({ primary: { used_percent: 100, resets_at: -5 } })]), null);
  assert.equal(sessionLimitResetOf([]), null);
});

test("property: the reset is null exactly when no window is exhausted with a finite positive resets_at, else the largest", () => {
  const window = fc.record({ used_percent: fc.oneof(fc.integer({ min: 0, max: 120 }), fc.constant("x")), resets_at: fc.oneof(fc.integer({ min: -10, max: 2_000_000_000 }), fc.constant(null)) });
  fc.assert(
    fc.property(fc.dictionary(fc.constantFrom("primary", "secondary", "tertiary"), window), fc.option(fc.constantFrom("primary", "secondary", "tertiary"), { nil: undefined }), (windows, reached) => {
      const limits = reached === undefined ? windows : { ...windows, rate_limit_reached_type: reached };
      const exhausted = Object.entries(windows).filter(([k, w]) => (typeof w.used_percent === "number" && w.used_percent >= 100) || k === reached);
      const resets = exhausted.map(([, w]) => w.resets_at).filter((r): r is number => typeof r === "number" && r > 0);
      const expected = resets.length === 0 ? null : { kind: "instant", atMs: Math.max(...resets) * 1000 };
      assert.deepEqual(sessionLimitResetOf([tokenCount(limits)]), expected);
    }),
    { numRuns: 200 },
  );
});

// Issue #270 (W1-R1-1): the text a failure is classified by is its recorded cause, else its plain text.
test("classifiedText: a recorded failure's cause alone, a plain failure's whole text", () => {
  assert.equal(classifiedText({ kind: "recorded", cause: "HTTP 503 Service Unavailable", exit: "Codex Exec exited with code 1: ENETDOWN" }), "HTTP 503 Service Unavailable");
  assert.equal(classifiedText(plainFailure("x ENETDOWN")), "x ENETDOWN");
});

// Issue #284: the CLI's output is split at `\n` alone; U+2028 and U+2029 stay inside the line that carries them.
test("splitLines: an event carrying U+2028 or U+2029 inside a string is one line", () => {
  for (const sep of [" ", " "]) {
    const event = `{"a":"x${sep}y"}`;
    assert.deepEqual(splitLines("", `${event}\n`), { lines: [event], rest: "" });
  }
});

test("splitLines: a \\r before the \\n is dropped, a lone \\r kept, the text after the last \\n is the rest", () => {
  assert.deepEqual(splitLines("", "a\r\nb"), { lines: ["a"], rest: "b" });
  assert.deepEqual(splitLines("", "a\rb\n"), { lines: ["a\rb"], rest: "" });
  assert.deepEqual(splitLines("ab", "c\n\nd"), { lines: ["abc", ""], rest: "d" });
});

test("lastLine: none where nothing is left, else the text without one trailing \\r", () => {
  assert.equal(lastLine(""), null);
  assert.equal(lastLine("b\r"), "b");
  assert.equal(lastLine("b"), "b");
});

test("issue #284: an unreadable line's fault names where the line is kept, or says it could not be kept", () => {
  const kept = unreadableEventFault("plan-review/runs/r/invalid-replies/codex-1.json");
  assert.ok(kept.startsWith(UNREADABLE_EVENT_TEXT), kept);
  assert.match(kept, /plan-review\/runs\/r\/invalid-replies\/codex-1\.json/);
  const lost = unreadableEventFault(null);
  assert.ok(lost.startsWith(UNREADABLE_EVENT_TEXT), lost);
  assert.match(lost, /could not be kept/);
});
