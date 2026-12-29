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
import { exitCodeOfEnding } from "../src/ending.ts";
import { keyOf } from "../src/itemComments.ts";
import type { Conclusion } from "../src/program.ts";
import { program, type Wiring } from "../src/program.ts";
import { decodeServer, type Stamped } from "../src/protocol.ts";
import { emptyRun, foldEvent } from "../web/src/state.ts";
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
  // S15: the verdict stood in planning phase 1, so the amendment's records and its cycle on the page are phase 1's.
  assert.equal(JSON.parse(fs.readFileSync(path.join(probe.dir, "checkpoint.json"), "utf8")).phase, 1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(probe.dir, "amendment", "round-1.json"), "utf8")).phase, 1);
  const run = probe.ui.notified.reduce((view, event) => foldEvent(view, { time: "2026-12-29T00:00:00.000Z", event: { _tag: "Notified", event } } as Stamped), emptyRun(1));
  const holding = run.timeline.filter((e) => e.groups.some((g) => g.subject === "amendment"));
  assert.deepEqual(holding.map((e) => e.phase), [{ kind: "planning", n: 1 }]);
  // S18: the send-back's comment is on the item, and the ending the run concluded is the send-back.
  const comments = item.comments ?? [];
  assert.ok(comments.some((c) => c.body.includes(MISSING) && keyOf(c.body) !== null), JSON.stringify(comments));
  assert.equal(exitCodeOfEnding(observed.at(-1)!.ending), 0);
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
  // S18: the code the conclusion derives is the send-back's 0, not an interruption's 130.
  assert.equal(exitCodeOfEnding(observed.at(-1)!.ending), 0);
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
  const { probe, wiring, observed } = setup({ steps: [...verdictStands.steps!, { output: { draft: DRAFT } }], reviews: [{ issues: [] }, { issues: [] }] }, (w) => w);
  await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)));
  const ofAmendment = probe.ui.notified.filter((e: UiEvent) => "subject" in e && e.subject === "amendment");
  assert.ok(ofAmendment.length > 0);
  for (const [seq, event] of ofAmendment.entries()) {
    const decoded = decodeServer(JSON.stringify({ type: "event", run: 1, seq, time: "2026-12-29T00:00:00.000Z", event: { _tag: "Notified", event } }));
    assert.ok(Result.isSuccess(decoded), Result.isFailure(decoded) ? decoded.failure : "");
  }
  // S18: the whole run, its Started, every event notified and the Ended the manager publishes from the conclusion, each
  // decoded as the page decodes it and folded by the page's reducer from an empty run.
  const ending = observed.at(-1)!.ending;
  const sequence = [
    { _tag: "Started", project: probe.project, location: probe.project, task: "t", mode: "implementation", item: { id: scriptedItem.id, title: scriptedItem.title } },
    ...probe.ui.notified.map((event) => ({ _tag: "Notified", event })),
    { _tag: "Ended", code: exitCodeOfEnding(ending), ending },
  ];
  const run = sequence.reduce((view, event, seq) => {
    const decoded = decodeServer(JSON.stringify({ type: "event", run: 1, seq, time: "2026-12-29T00:00:00.000Z", event }));
    assert.ok(Result.isSuccess(decoded) && decoded.success.type === "event", Result.isFailure(decoded) ? decoded.failure : "");
    const message = decoded.success as Extract<typeof decoded.success, { type: "event" }>;
    return foldEvent(view, { time: message.time, event: message.event });
  }, emptyRun(1));
  assert.deepEqual(run.timeline.filter((e) => e.groups.some((g) => g.subject === "amendment")).map((e) => e.phase), [{ kind: "planning", n: 1 }]);
  assert.equal(run.ended?.ending._tag, "SentBack");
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

test("(17d) a q answer to E while a response is held after D was answered: the amendment stopped, nothing filed, sent back with 0, D recorded", async () => {
  const D_ANSWER = "Follow the reviewer on A-R1-1, here and now.";
  const both = { issues: ["A-R1-1", "A-R1-2"].map((id) => ({ id, severity: "major", location: "the rule", problem: `It would not have prevented the case (${id}).`, evidence: "e", concern: "c", remedy: "r" })) } as never;
  const rejectBoth = { output: { dispositions: ["A-R1-1", "A-R1-2"].map((id) => ({ id, action: "rejected", rationale: "no", duplicate_of: "", reverses: "", concern: "c", remedy: "r", resolution: null })), self_corrections: [], reviewer_feedback: "", questions_for_user: [], draft: DRAFT } };
  const reached = resolvable();
  let probeRef: { ui: { takes: readonly { text: string }[] } } | null = null;
  const dTaken = () => probeRef !== null && probeRef.ui.takes.some((t) => t.text === D_ANSWER);
  const { probe, fake, observed, wiring } = setup(
    {
      answers: [{ beside: D_ANSWER, when: () => reached.promise }, { beside: "q", when: () => waitUntil(dTaken, "D's answer to be taken") }],
      config: { maxIdleRounds: 9 },
      steps: [...verdictStands.steps!, { output: { draft: DRAFT } }, rejectBoth, rejectBoth, rejectBoth, { ...rejectBoth, onCall: reached.resolve, gate: () => new Promise<void>(() => {}) }],
      reviews: [{ issues: [] }, both, both, both, both, { issues: [] }],
    },
    (w) => w,
  );
  probeRef = probe;
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)));
  assert.equal(code, 0);
  assert.equal((await fake.opened()).length, 0);
  assert.ok(conversationOf(probe.dir).includes(prompts.amendmentStoppedLine));
  assert.equal(observed.at(-1)?.ending._tag, "SentBack");
  const noted = `${D_ANSWER} ${prompts.AMENDMENT_ANSWER_NOT_APPLIED}`;
  assert.equal(fs.readFileSync(path.join(probe.dir, "user-decisions.md"), "utf8").split(`Decision: ${noted}`).length - 1, 1);
  const log = JSON.parse(fs.readFileSync(path.join(probe.dir, "amendment-log.json"), "utf8")) as { entries: { id: string; source: string; rationale: string }[] };
  assert.equal(log.entries.filter((e) => e.source === "user" && e.id === "A-R1-1" && e.rationale === noted).length, 1);
});
