/**
 * Issue #297, over testWiring through program: a plan response names three passages, one one character off the plan's
 * text, one the plan does not hold, one exact; only the second is refused, and its repair reply mis-copies the third by
 * one character, as the repair reply of the run of #295 did. The planning phase ends without a halt, the third
 * correction is kept by the plan's own text, and conversation.md says so.
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect } from "effect";
import { planTexts } from "../src/keptCorrections.ts";
import { normalizedSpace } from "../src/nearPassage.ts";
import { program } from "../src/program.ts";
import { keptCorrectionsRepairPrompt, PASSAGE_TAKEN_HEADING } from "../src/prompts.ts";
import * as S from "../src/schema.ts";
import { finished, issue, respond, scriptedStart, tempRepo, testWiring } from "./helpers.ts";

const RETRY = "The call is retried twice with a backoff of five seconds between the tries.";
const TOKEN = "The token is read from the environment, never from a file on disk.";
const LOG = "Each failed try is written to the log with its error code and time.";
const FAR = "Secrets are loaded from the configuration directory at start.";
const plan: S.Plan = { stages: [{ number: 1, title: "Plan", steps: [{ id: "S1", number: 1, label: "Retry", text: `${RETRY} ${TOKEN}` }, { id: "S2", number: 2, label: "Log", text: LOG }] }] };
const first: S.Plan = { stages: [{ number: 1, title: "Plan", steps: [{ id: "S1", number: 1, label: "Retry", text: "The call fails at once." }, { id: "S2", number: 2, label: "Log", text: "Nothing is logged." }] }] };
const answer = (passages: [string, string[]][]) => ({
  ...respond([["P1-R1-1", "accepted"], ["P1-R1-2", "accepted"], ["P1-R1-3", "accepted"]]),
  [S.CORRECTION_PASSAGES_FIELD]: passages.map(([id, ps]) => ({ id, passages: ps })),
  plan,
});

test("a passage mis-copied by one character, and another mis-copied in the repair reply, end the planning phase without a halt", async () => {
  const { wiring, probe } = testWiring(tempRepo(), {
    steps: [
      { output: { questions_for_user: [], plan: first } },
      { output: answer([["P1-R1-1", [RETRY.replace("backoff", "backof")]], ["P1-R1-2", [FAR]], ["P1-R1-3", [LOG]]]) },
      { output: answer([["P1-R1-1", [RETRY]], ["P1-R1-2", [TOKEN]], ["P1-R1-3", [LOG.replace("written", "writen")]]]) },
    ],
    reviews: [{ issues: [issue("P1-R1-1"), issue("P1-R1-2"), issue("P1-R1-3")] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
  const repair = keptCorrectionsRepairPrompt([{ kind: "passageNotInReply", id: "P1-R1-2", passage: FAR }], planTexts(plan));
  assert.ok(probe.planner.prompts.includes(repair), "the repair turn names P1-R1-2's passage alone");
  assert.ok(!repair.includes("P1-R1-1") && !repair.includes("P1-R1-3"));
  const text = fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8");
  assert.ok(!text.includes("CorrectionDropped") && !text.includes("Halted"), text.slice(-2000));
  assert.ok(text.includes(PASSAGE_TAKEN_HEADING) && text.slice(text.indexOf(PASSAGE_TAKEN_HEADING)).includes("P1-R1-3"), text.slice(-3000));
  const log = JSON.parse(fs.readFileSync(path.join(probe.dir, "issue-log.json"), "utf8")).entries as S.LogEntry[];
  const p3 = log.filter((e) => e.id === "P1-R1-3" && e.source !== "user" && !e.superseded).at(-1);
  assert.ok(p3 !== undefined && p3.source !== "user");
  assert.deepEqual(p3.kept_passages, [normalizedSpace(LOG)]);
});
