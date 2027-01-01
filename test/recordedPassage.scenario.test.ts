/**
 * Issue #308, over testWiring through program: a passage recorded in round 1 whose sentence round 2's plan changes by
 * punctuation alone is kept, the plan's text recorded in its place, with no repair turn; one changed beyond its
 * allowance is still refused and repaired, and since issue #309 accepted on a second failure with no passage for it.
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect } from "effect";
import { planTexts } from "../src/keptCorrections.ts";
import { normalizedSpace } from "../src/nearPassage.ts";
import { program } from "../src/program.ts";
import { CLOSEST_TEXT_SENTENCE, keptCorrectionsRepairPrompt, passageReplacedNote, unverifiedCorrectionsLine, unverifiedCorrectionsReviewNote } from "../src/prompts.ts";
import * as S from "../src/schema.ts";
import { finished, issue, respond, scriptedStart, tempRepo, testWiring } from "./helpers.ts";

const RETRY = "The call is retried twice: the backoff is five seconds between the tries";
const PERIOD = "The call is retried twice. The backoff is five seconds between the tries";
const FAR = "The call fails at once and nothing is tried again after that point";
const LOG = "Each failed try is written to the log with its error code";
const planOf = (s1: string, s2: string): S.Plan => ({ stages: [{ number: 1, title: "Plan", steps: [{ id: "S1", number: 1, label: "Retry", text: `${s1}.` }, { id: "S2", number: 2, label: "Log", text: s2 }] }] });
const answer = (id: string, passage: string, p: S.Plan) => ({ ...respond([[id, "accepted"]]), [S.CORRECTION_PASSAGES_FIELD]: [{ id, passages: [passage] }], plan: p });
const scenario = (s1: string) =>
  testWiring(tempRepo(), {
    steps: [
      { output: { questions_for_user: [], plan: planOf("Start", "Nothing is logged.") } },
      { output: answer("P1-R1-1", RETRY, planOf(RETRY, "Nothing is logged.")) },
      { output: answer("P1-R2-1", LOG, planOf(s1, LOG)) },
      // The old code's repair turn, and in (b) the repair that fails again.
      { output: answer("P1-R2-1", LOG, planOf(s1, LOG)) },
    ],
    reviews: [{ issues: [issue("P1-R1-1")] }, { issues: [issue("P1-R2-1")] }, { issues: [] }, { issues: [] }],
    execs: [finished],
  });

test("(a) a recorded passage changed by punctuation alone is kept by the plan's text, with no repair turn", async () => {
  const { wiring, probe } = scenario(PERIOD);
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
  assert.ok(!probe.planner.prompts.some((p) => p.includes(CLOSEST_TEXT_SENTENCE)), "no repair turn");
  const text = fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8");
  assert.ok(!text.includes("Halted"), text.slice(-2000));
  assert.ok(text.includes(passageReplacedNote({ kind: "recorded", id: "P1-R1-1", recorded: RETRY, kept: normalizedSpace(PERIOD), edits: 2 })), text.slice(-3000));
  const log = JSON.parse(fs.readFileSync(path.join(probe.dir, "issue-log.json"), "utf8")).entries as S.LogEntry[];
  const p1 = log.filter((e) => e.id === "P1-R1-1" && !e.superseded).at(-1);
  assert.ok(p1 !== undefined && p1.source !== "user");
  assert.deepEqual(p1.kept_passages, [normalizedSpace(PERIOD)]);
});

test("(b) a recorded passage changed beyond its allowance gets the repair turn and, refused again, is accepted with no passage for it", async () => {
  const { wiring, probe } = scenario(FAR);
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
  const problems = [{ kind: "correctionMissing" as const, id: "P1-R1-1", passage: RETRY }];
  assert.ok(probe.planner.prompts.includes(keptCorrectionsRepairPrompt(problems, planTexts(planOf(FAR, LOG)))));
  const text = fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8");
  assert.ok(!text.includes("Halted"), text.slice(-2000));
  const log = JSON.parse(fs.readFileSync(path.join(probe.dir, "issue-log.json"), "utf8")).entries as S.LogEntry[];
  const p1 = log.filter((e) => e.id === "P1-R1-1" && !e.superseded).at(-1);
  assert.ok(p1 !== undefined && p1.source !== "user");
  assert.deepEqual(p1.kept_passages, []);
  // Issue #309: the third plan review is asked to verify the correction, and the line says so.
  const unverified = { fileLabel: "plan.json", heading: "Planning phase 1", round: 2, corrections: [{ id: "P1-R1-1", passages: [RETRY] }] } as const;
  assert.ok(probe.reviewer.prompts[2]?.includes(unverifiedCorrectionsReviewNote(unverified)), probe.reviewer.prompts[2]);
  assert.ok(text.includes(unverifiedCorrectionsLine(unverified)), text.slice(-3000));
});
