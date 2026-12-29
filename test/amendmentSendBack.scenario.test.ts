// Issue #296: at the send-back of an implementation run whose corrections recurred, Interloq drafts, reviews and files an
// amendment of the rule that failed, before the run's ending is recorded; Stop task and a q answer stop the amendment
// alone, and the ending is the send-back's, exit 0, whatever becomes of the amendment. Over testWiring through program,
// the corrections given by the test seam Wiring.sendBackRecurrence in place of #295's answer.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Deferred, Effect, Exit, Fiber, Result } from "effect";
import { amendmentKeyIn, type RecurringCorrections } from "../src/amendment.ts";
import { RUNS_DIR } from "../src/artifacts.ts";
import { exitCodeOfEnding } from "../src/ending.ts";
import { keyOf } from "../src/itemComments.ts";
import type { Conclusion } from "../src/program.ts";
import { makeFaultSignal, program, type Wiring } from "../src/program.ts";
import { ServerFault } from "../src/errors.ts";
import type { StoreShape } from "../src/services.ts";
import { decodeServer, type RunEvent, type ServerMessage, type Stamped } from "../src/protocol.ts";
import { HttpServer } from "effect/http";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { OFF_SETTINGS } from "../src/chain.ts";
import { platformLayer } from "../src/platform.ts";
import { makeRunManager, type RunManager } from "../src/runManager.ts";
import { makeWebServer } from "../src/webServer.ts";
import { emptyRun, foldEvent, initialState, reduce } from "../web/src/state.ts";
import * as prompts from "../src/prompts.ts";
import type { UiEvent } from "../src/uiEvents.ts";
import { waitUntil } from "./eventWait.ts";
import { makeFakeRuleIssues } from "./fakeRuleIssues.ts";
import { fakeTrackerOf, MANAGER_ITEMS, notRefined, type PlanningStep, resolvable, scriptedItem, scriptedStart, startOf, tempDir, tempRepo, type TestOptions, testWiring, trackerAccessOf } from "./helpers.ts";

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

/**
 * S33 (W1-R1-3-6): the send-back with recurring corrections run through the real run manager and read as a tab reads it,
 * the replay the real web server sends; returns the run's events as decoded and the page's view of the run.
 */
const throughTheManager = async () => {
  const repo = tempRepo();
  const tracker = fakeTrackerOf(MANAGER_ITEMS);
  const fake = makeFakeRuleIssues();
  const options: TestOptions = { tracker, steps: [...verdictStands.steps!, { output: { draft: DRAFT } }], reviews: [{ issues: [] }, { issues: [] }] };
  const wiringOf = (ui: Parameters<Parameters<typeof makeRunManager>[0]>[0]): Wiring => ({ ...testWiring(repo, options).wiring, ui: Effect.succeed(ui), ruleIssues: fake.layer, sendBackRecurrence: recurrence, interloqRoot: "/opt/interloq" });
  const manager: RunManager = await Effect.runPromise(makeRunManager(wiringOf, repo, [], "test", trackerAccessOf(tracker), OFF_SETTINGS).pipe(Effect.provide(platformLayer)));
  const id = await Effect.runPromise(manager.start(startOf("implementation", MANAGER_ITEMS[0]!.id)));
  assert.equal(typeof id, "number");
  await waitUntil(async () => (await Effect.runPromise(manager.replay)).runs.some((r) => r.events.some((e) => e.event._tag === "Ended")), "the run's end");
  const dist = tempDir("pr-dist-");
  fs.writeFileSync(path.join(dist, "index.html"), "<!doctype html><title>Interloq</title>");
  const frames = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const web = yield* makeWebServer(manager, dist);
        yield* HttpServer.serveEffect(web.handler);
        const address = (yield* HttpServer.HttpServer).address;
        const port = address._tag === "UnixPathAddress" ? 0 : address.port;
        return yield* Effect.promise(
          () =>
            new Promise<string[]>((resolve, reject) => {
              const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
              const raw: string[] = [];
              ws.onerror = () => reject(new Error("the WebSocket failed"));
              ws.onmessage = (e) => {
                raw.push(String(e.data));
                if (raw.length === 2) {
                  ws.close();
                  resolve(raw);
                }
              };
            }),
        );
      }),
    ).pipe(Effect.provide(NodeHttpServer.layerTest)),
  );
  const decoded: ServerMessage[] = frames.map((f) => {
    const message = decodeServer(f);
    assert.ok(Result.isSuccess(message), `a frame did not decode: ${f.slice(0, 200)}`);
    return message.success;
  });
  const replay = decoded.find((m): m is Extract<ServerMessage, { type: "replay" }> => m.type === "replay");
  const events = replay?.runs.find((r) => r.id === id)?.events.map((e) => e.event) ?? [];
  const view = decoded.reduce(reduce, initialState).modes.implementation.runs.find((r) => r.id === id);
  return { events, view, fake };
};

test("(a2) through the real run manager, the published Ended carries the ending SentBack with code 0, and one issue is filed", async () => {
  const { events, fake } = await throughTheManager();
  const ended = events.find((e): e is Extract<RunEvent, { _tag: "Ended" }> => e._tag === "Ended");
  assert.ok(ended !== undefined, "the replay holds no Ended");
  assert.equal(ended.ending._tag, "SentBack");
  assert.equal(ended.code, 0);
  assert.equal((await fake.issues()).length, 1);
});

test("(f) every event the amendment's loop emitted decodes in the page, and the published run folds with its cycle under the verdict's phase", async () => {
  const { probe, wiring } = setup({ steps: [...verdictStands.steps!, { output: { draft: DRAFT } }], reviews: [{ issues: [] }, { issues: [] }] }, (w) => w);
  await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)));
  const ofAmendment = probe.ui.notified.filter((e: UiEvent) => "subject" in e && e.subject === "amendment");
  assert.ok(ofAmendment.length > 0);
  for (const [seq, event] of ofAmendment.entries()) {
    const decoded = decodeServer(JSON.stringify({ type: "event", run: 1, seq, time: "2026-12-29T00:00:00.000Z", event: { _tag: "Notified", event } }));
    assert.ok(Result.isSuccess(decoded), Result.isFailure(decoded) ? decoded.failure : "");
  }
  // S33 (W1-R1-3-6): the run's events as the real manager published them and the real server sent them, decoded and
  // folded by the page's reducer, the Ended the manager's own.
  const { view } = await throughTheManager();
  assert.ok(view !== undefined, "the page holds no view of the run");
  assert.deepEqual(view.timeline.filter((e) => e.groups.some((g) => g.subject === "amendment")).map((e) => e.phase), [{ kind: "planning", n: 1 }]);
  assert.equal(view.ended?.ending._tag, "SentBack");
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

// ---- S30: the amendment raced with the server's fault, and its failures told apart -------------------------------------

test("(g) the server's fault while the drafting call is held: Halted with the fault, exit 1, its record written, nothing opened", async () => {
  const held = resolvable();
  let reached = false;
  const { probe, fake, observed, wiring } = setup({ steps: [...verdictStands.steps!, gatedDraft(held.promise, () => (reached = true))], reviews: [{ issues: [] }, { issues: [] }] }, (w) => w);
  const signal = Effect.runSync(makeFaultSignal);
  const fiber = Effect.runFork(Effect.scoped(program(scriptedStart(probe.project), wiring, signal)));
  // Code review 3 (W3-R1-7-2): the wait for the run's end is bounded, and a failed wait leaves nothing held.
  try {
    await waitUntil(() => reached, "the drafting call to be made");
    Effect.runSync(Deferred.fail(signal.fault, new ServerFault({ message: "write EPIPE" })));
    await waitUntil(() => fiber.pollUnsafe() !== undefined, "the run to end after the server's fault");
    const exit = fiber.pollUnsafe()!;
    assert.ok(Exit.isSuccess(exit) && exit.value === 1, JSON.stringify(exit));
    assert.equal(observed.at(-1)?.ending._tag, "Halted");
    assert.ok(conversationOf(probe.dir).includes(prompts.serverFaultRecord("write EPIPE")), conversationOf(probe.dir));
    assert.ok(Effect.runSync(Deferred.isDone(signal.recorded)), "the server-fault record was not marked written");
    assert.equal((await fake.opened()).length, 0);
  } finally {
    held.resolve();
    if (fiber.pollUnsafe() === undefined) Effect.runFork(Fiber.interrupt(fiber));
  }
});

test("(h) a defect in the amendment: its line with the defect's message, not the stopped line, nothing opened, sent back with 0", async () => {
  const dying = (store: StoreShape): StoreShape => ({ ...store, saveAmendmentDraft: () => Effect.die(new Error("draft writer broke")) });
  const { probe, fake, observed, wiring } = setup({ steps: [...verdictStands.steps!, { output: { draft: DRAFT } }], reviews: [{ issues: [] }, { issues: [] }], store: dying }, (w) => w);
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring)));
  assert.equal(code, 0);
  const line = prompts.amendmentDefectLine("draft writer broke");
  assert.ok(conversationOf(probe.dir).includes(line), conversationOf(probe.dir));
  assert.ok(probe.ui.said.includes(line), probe.ui.said.join("\n"));
  assert.ok(!conversationOf(probe.dir).includes(prompts.amendmentStoppedLine));
  assert.equal((await fake.opened()).length, 0);
  assert.equal(observed.at(-1)?.ending._tag, "SentBack");
});
