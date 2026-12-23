// Issue #293: over the scripted wiring, a step whose text names a check its execution did not report is reviewed by a
// stage part that says the code review does not judge step checks; nothing is raised, batched or planned again.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect } from "effect";
import { program } from "../src/program.ts";
import * as prompts from "../src/prompts.ts";
import { finished, scriptedStart, tempRepo, testWiring } from "./helpers.ts";

const noQuestions = { questions_for_user: [] };
const plan = { stages: [{ number: 1, title: "the work", steps: [{ id: "S1", number: 1, label: "Change a.txt", text: "Change a.txt. Check: `npm run test:unit`." }] }] };

test("a stage part whose step names a check missing from the report says checks are not judged, and nothing is raised", async () => {
  const { wiring, probe } = testWiring(tempRepo(), {
    steps: [{ output: { ...noQuestions, plan } }],
    reviews: [{ issues: [] }, { issues: [] }],
    partReviews: { "stage-1": [{ issues: [] }] },
    execs: [{ ...finished, checks: [] }],
    execScripts: [{ reports: [["S1", "started"], ["S1", "done"]] }],
  });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
  const review1 = probe.reviewer.partPrompts.filter((p) => p.includes("work-review-1/"));
  const stage = review1.find((p) => p.startsWith("Interloq review part: stage-1."));
  assert.ok(stage !== undefined, review1.map((p) => p.slice(0, 80)).join("\n"));
  assert.ok(stage.includes("npm run test:unit"), "the part shows the step's text with its check");
  assert.ok(stage.includes(prompts.STEP_CHECKS_NOT_JUDGED), "the part says step checks are not judged");
  assert.ok(!stage.includes('"check"'), "the part offers no correction of kind check");
  assert.equal(review1.length, 1, "code review 1 had one cycle");
  assert.ok(!fs.existsSync(path.join(probe.dir, "work-review-1/in-place-1.json")));
  assert.ok(!fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8").includes(prompts.IN_PLACE_HEADING));
  assert.ok(!fs.existsSync(path.join(probe.dir, "planning-2")));
});
