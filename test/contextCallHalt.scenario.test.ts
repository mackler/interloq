// Issue #265 (code review 1, W1-R1-1-1): a context call that changes a guarded record halts the run through `program`,
// and the HALTED line said and recorded names the context call, never a work response. The context call is that of the
// disputed pause the plan review opens beside the run (issue #243), the incident's path of 10 Nov 2026.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Clock, Effect } from "effect";
import { program } from "../src/program.ts";
import * as prompts from "../src/prompts.ts";
import { finished, haltReasonOf, issue, respond, SCRIPTED_CONTEXT, scriptedStart, steppingClock, tempRepo, testWiring } from "./helpers.ts";

const START = Date.UTC(2026, 11, 14, 15, 0);
const noQuestions = { questions_for_user: [] };
const differs = (difference: string) => ({ kind: "differs", difference }) as const;

test("a context call that changes a guarded record halts the run, and its HALTED line names the context call", async () => {
  const raised = { ...issue("P1-R1-1"), work_effect: differs("the reviewer's change") };
  const rejected = () => {
    const r = respond([["P1-R1-1", "rejected"]]);
    return { ...r, dispositions: r.dispositions.map((d) => ({ ...d, work_effect: differs("the implementer's plan") })) };
  };
  const { wiring, probe } = testWiring(tempRepo(), {
    steps: [{ output: noQuestions, plan: "v1" }, { output: rejected() }, { output: rejected() }, { output: rejected() }, { output: rejected() }],
    reviews: [{ issues: [raised] }, { issues: [raised] }, { issues: [raised] }, { issues: [] }, { issues: [] }],
    contexts: [{ output: SCRIPTED_CONTEXT, editRecord: { file: "foreign.md", content: "x" } }],
    execs: [finished],
  });
  const { clock } = steppingClock(START);
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)).pipe(Effect.provideService(Clock.Clock, clock)));
  assert.equal(code, 1);
  assert.ok(probe.planner.contextPrompts.length >= 1, "no context call was made");
  const reason = haltReasonOf(probe.ui.said.join("\n"));
  assert.ok(reason !== null, `no halt was said: ${probe.ui.said.join("\n")}`);
  assert.ok(reason.includes(prompts.guardedCallPhrase("context")), reason);
  assert.ok(!reason.includes("work response"), reason);
  const conversation = fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8");
  assert.ok(conversation.includes(prompts.haltRecord(reason)), "the halt's record is not in conversation.md");
});
