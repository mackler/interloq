// Issue #298: over the scripted wiring, a step that asks the execution's report to record a fact the report lacks is
// reviewed by a stage part that says such facts are not judged; nothing is raised, batched or planned again.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect } from "effect";
import { program } from "../src/program.ts";
import * as prompts from "../src/prompts.ts";
import { finished, scriptedStart, tempRepo, testWiring } from "./helpers.ts";

const stepText = "Change a.txt. Record in the execution's report the reference files read. Check: `npm run test:unit`.";
const plan = { stages: [{ number: 1, title: "the work", steps: [{ id: "S1", number: 1, label: "Change a.txt", text: stepText }] }] };

test("a stage part whose step asks the report for a fact it lacks says such facts are not judged, and nothing is raised", async () => {
  assert.ok(prompts.REPORT_FACTS_NOT_JUDGED.length > 0);
  const { wiring, probe } = testWiring(tempRepo(), {
    steps: [{ output: { questions_for_user: [], plan } }],
    reviews: [{ issues: [] }, { issues: [] }],
    partReviews: { "stage-1": [{ issues: [] }] },
    execs: [{ ...finished, checks: [] }],
    execScripts: [{ reports: [["S1", "started"], ["S1", "done"]] }],
  });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
  const review1 = probe.reviewer.partPrompts.filter((p) => p.includes("work-review-1/"));
  const stage = review1.find((p) => p.startsWith("Interloq review part: stage-1."));
  assert.ok(stage !== undefined, review1.map((p) => p.slice(0, 80)).join("\n"));
  assert.ok(stage.includes(stepText), "the part shows the step's text");
  assert.ok(stage.includes(prompts.REPORT_FACTS_NOT_JUDGED), "the part says the report's facts are not judged");
  assert.equal(review1.length, 1, "code review 1 had one cycle");
  assert.ok(!fs.existsSync(path.join(probe.dir, "work-review-1/in-place-1.json")));
  assert.ok(!fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8").includes(prompts.IN_PLACE_HEADING));
  assert.ok(!fs.existsSync(path.join(probe.dir, "planning-2")));
});
