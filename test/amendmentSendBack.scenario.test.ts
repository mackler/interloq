// Issue #296: at the send-back of an implementation run whose corrections recurred, Interloq drafts, reviews and files an
// amendment of the rule that failed, before the run's ending is recorded; Stop task and a q answer stop the amendment
// alone, and the ending is the send-back's, exit 0, whatever becomes of the amendment. Over testWiring through program,
// the corrections given by the test seam Wiring.sendBackRecurrence in place of #295's answer.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect, Fiber, Result } from "effect";
import { amendmentKeyIn, type RecurringCorrections } from "../src/amendment.ts";
import { RUNS_DIR } from "../src/artifacts.ts";
import type { Conclusion } from "../src/program.ts";
import { program, type Wiring } from "../src/program.ts";
import { decodeServer } from "../src/protocol.ts";
import * as prompts from "../src/prompts.ts";
import type { UiEvent } from "../src/uiEvents.ts";
import { waitUntil } from "./eventWait.ts";
import { makeFakeRuleIssues } from "./fakeRuleIssues.ts";
import { notRefined, type PlanningStep, resolvable, scriptedItem, scriptedStart, tempRepo, type TestOptions, testWiring } from "./helpers.ts";

const recurrence: RecurringCorrections = { corrections: [{ id: "W2-R1-1", review: 2, cycle: 1, problem: "p2", rationale: "r2" }, { id: "W3-R1-1", review: 3, cycle: 1, problem: "p3", rationale: "r3" }] };
const MISSING = "The requirements leave the retention period open.";
const DRAFT = { rule: { kind: "existing", name: "TEST_FIRST_RULE", amended_wording: "Amended." }, reason: "It let the case through.", decided_behaviors: [] };
const verdictStands: TestOptions = { steps: [{ output: notRefined(MISSING) }], reviews: [{ issues: [] }] };

const setup = (options: TestOptions, wire: (w: Wiring) => Wiring) => {
  const { wiring, probe } = testWiring(tempRepo(), options);
  const observed: Conclusion[] = [];
  const fake = makeFakeRuleIssues();
  const full: Wiring = wire({ ...wiring, ruleIssues: fake.layer, sendBackRecurrence: recurrence, interloqRoot: "/opt/interloq", observeConclusion: (c) => Effect.sync(() => void observed.push(c)) });
  return { probe, fake, observed, wiring: full };
};
const conversationOf = (dir: string) => fs.readFileSync(path.join(dir, "conversation.md"), "utf8");

test("(a) a send-back with recurring corrections drafts, reviews and files one amendment, and still ends sent back with 0", async () => {
  const { probe, fake, observed, wiring } = setup({ steps: [...verdictStands.steps!, { output: { draft: DRAFT } }], reviews: [{ issues: [] }, { issues: [] }] }, (w) => w);
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)));
  assert.equal(code, 0);
  const [filed] = await fake.issues();
  assert.ok(filed !== undefined, conversationOf(probe.dir));
  assert.ok(filed.body.includes(`plan-review/${RUNS_DIR}/${path.basename(probe.dir)}`) && filed.body.includes("TEST_FIRST_RULE"));
  assert.ok(amendmentKeyIn(filed.body) !== null);
  const item = (await Effect.runPromise(probe.tracker!.items)).find((i) => i.id === scriptedItem.id)!;
  assert.equal(item.state, "unrefined");
  assert.equal(observed.at(-1)?.ending._tag, "SentBack");
});

const gatedDraft = (gate: Promise<void>, reached: () => void): PlanningStep => ({ output: { draft: DRAFT }, onCall: reached, gate: () => gate });

test("(b) Stop task during the drafting call files nothing, says the amendment stopped, and the ending stays sent back with 0", async () => {
  const held = resolvable();
  let reached = false;
  const { probe, fake, observed, wiring } = setup({ steps: [...verdictStands.steps!, gatedDraft(held.promise, () => (reached = true))], reviews: [{ issues: [] }, { issues: [] }] }, (w) => w);
  const fiber = Effect.runFork(Effect.scoped(program(scriptedStart(probe.project), wiring)));
  await waitUntil(() => reached, "the drafting call to be made");
  await Effect.runPromise(Fiber.interrupt(fiber));
  assert.equal((await fake.opened()).length, 0);
  assert.ok(conversationOf(probe.dir).includes(prompts.amendmentStoppedLine));
  assert.equal(observed.at(-1)?.ending._tag, "SentBack");
});

test("(d) without the seam no drafting call is made and nothing is filed: the send-back of issue #186 unchanged", async () => {
  const { probe, fake, observed, wiring } = setup(verdictStands, (w) => {
    const { sendBackRecurrence: _, ...rest } = w;
    return rest;
  });
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)));
  assert.equal(code, 0);
  assert.equal(probe.planner.prompts.length, 1);
  assert.equal((await fake.opened()).length, 0);
  assert.equal(observed.at(-1)?.ending._tag, "SentBack");
});

test("(e) with no filing, unfiled.md is written and the ending is sent back with 0", async () => {
  const { probe, observed, wiring } = setup({ steps: [...verdictStands.steps!, { output: { draft: DRAFT } }], reviews: [{ issues: [] }, { issues: [] }] }, (w) => {
    const { ruleIssues: _, ...rest } = w;
    return rest;
  });
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)));
  assert.equal(code, 0);
  assert.ok(fs.existsSync(path.join(probe.dir, "amendment", "unfiled.md")));
  assert.equal(observed.at(-1)?.ending._tag, "SentBack");
});

test("(f) every event the amendment's loop emitted decodes in the page", async () => {
  const { probe, wiring } = setup({ steps: [...verdictStands.steps!, { output: { draft: DRAFT } }], reviews: [{ issues: [] }, { issues: [] }] }, (w) => w);
  await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)));
  const ofAmendment = probe.ui.notified.filter((e: UiEvent) => "subject" in e && e.subject === "amendment");
  assert.ok(ofAmendment.length > 0);
  for (const [seq, event] of ofAmendment.entries()) {
    const decoded = decodeServer(JSON.stringify({ type: "event", run: 1, seq, time: "2026-12-29T00:00:00.000Z", event: { _tag: "Notified", event } }));
    assert.ok(Result.isSuccess(decoded), Result.isFailure(decoded) ? decoded.failure : "");
  }
});

const raised = { issues: [{ id: "A-R1-1", severity: "major", location: "the rule", problem: "It would not have prevented the case.", evidence: "e", concern: "c", remedy: "r" }] } as never;
const rejected = { output: { dispositions: [{ id: "A-R1-1", action: "rejected", rationale: "no", duplicate_of: "", reverses: "", concern: "c", remedy: "r", resolution: null }], self_corrections: [], reviewer_feedback: "", questions_for_user: [], draft: DRAFT } };
test("(c) a q answer to an amendment's dispute beside the run stops the amendment: nothing filed, the ending sent back with 0", async () => {
  const held = resolvable();
  const { probe, fake, observed, wiring } = setup(
    { answers: [{ beside: "q" }], config: { maxIdleRounds: 9 }, steps: [...verdictStands.steps!, { output: { draft: DRAFT } }, rejected, rejected, { ...rejected, gate: () => held.promise }], reviews: [{ issues: [] }, raised, raised, raised, raised] },
    (w) => w,
  );
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)));
  held.resolve();
  assert.equal(code, 0);
  assert.equal((await fake.opened()).length, 0);
  assert.ok(conversationOf(probe.dir).includes(prompts.amendmentStoppedLine));
  assert.equal(observed.at(-1)?.ending._tag, "SentBack");
});
