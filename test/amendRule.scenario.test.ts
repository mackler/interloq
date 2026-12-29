// Issue #296: the phase that drafts, reviews and files an amendment of a rule that failed, over testLayer with scripted
// agents and the fake filing; every outcome said and written, and nothing the phase does fails the run.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect, type Exit, Fiber, type Layer, Option } from "effect";
import { amendmentKeyIn, amendmentKeyOf, type RecurringCorrections } from "../src/amendment.ts";
import { amendFailedRule, type AmendmentOutcome } from "../src/amendRule.ts";
import { FileSystemError, TrackerAuthRefused, TrackerUnreachable } from "../src/errors.ts";
import * as prompts from "../src/prompts.ts";
import type * as S from "../src/schema.ts";
import { renderDecision } from "../src/render.ts";
import { OpenQuestions, type Services, Store, type StoreShape } from "../src/services.ts";
import { makeWebUi } from "../src/webUi.ts";
import type { RunEvent } from "../src/protocol.ts";
import { makeFakeRuleIssues, type FakeRuleIssues } from "./fakeRuleIssues.ts";
import { waitUntil } from "./eventWait.ts";
import { issue, type PlanningStep, resolvable, respond, type ReviewStep, TEST_ROOT, tempRepo, type TestOptions, testLayer } from "./helpers.ts";

const recurring: RecurringCorrections = { corrections: [{ id: "W2-R1-1", review: 2, cycle: 1, problem: "the step's report lacks a fact", rationale: "accepted" }, { id: "W3-R1-1", review: 3, cycle: 1, problem: "again", rationale: "accepted" }] };
const DRAFT: S.AmendmentDraft = { rule: { kind: "existing", name: "TEST_FIRST_RULE", amended_wording: "Amended." }, reason: "It let the case through.", decided_behaviors: ["behavior 4"] };
const drafted = (draft: S.AmendmentDraft = DRAFT): PlanningStep => ({ output: { draft } });
const response = (dispositions: Parameters<typeof respond>[0], draft: S.AmendmentDraft = DRAFT): PlanningStep => ({ output: { ...respond(dispositions), draft } });
const raised = (id: string): ReviewStep => ({ issues: [issue(id, "The rule would not have prevented it.")] });

type Run = Readonly<{ outcome: AmendmentOutcome; probe: ReturnType<typeof testLayer>["probe"]; fake: FakeRuleIssues; conversation: string }>;
const amend = async (options: TestOptions, settings: Readonly<{ own?: boolean; filing?: boolean; before?: (dir: string) => void; fake?: FakeRuleIssues; phase?: number; onProbe?: (probe: ReturnType<typeof testLayer>["probe"]) => void }> = {}): Promise<Run> => {
  const fake = settings.fake ?? makeFakeRuleIssues();
  const { layer, probe } = testLayer(tempRepo(), options);
  settings.onProbe?.(probe);
  const outcome = await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* Store;
      yield* store.init("task");
      settings.before?.(probe.dir);
      return yield* amendFailedRule({ recurring, root: TEST_ROOT, interloqRoot: "/opt/interloq", own: settings.own ?? true, phase: settings.phase ?? 1 }, settings.filing === false ? Option.none() : Option.some(fake.shape));
    }).pipe(Effect.provide(layer as Layer.Layer<Services>)),
  );
  const conversation = fs.readFileSync(path.join(probe.dir, "conversation.md"), "utf8");
  return { outcome, probe, fake, conversation };
};
const filingRecord = (dir: string) => JSON.parse(fs.readFileSync(path.join(dir, "amendment", "issue.json"), "utf8"));

test("(1) a draft accepted by a review with no counted issue is filed once, naming the run and the rule, its calls readRules", async () => {
  const { outcome, probe, fake, conversation } = await amend({ steps: [drafted()], reviews: [{ issues: [] }] });
  assert.equal(outcome._tag, "Filed");
  const [filed] = await fake.issues();
  assert.ok(filed !== undefined && filed.body.includes(`plan-review/${TEST_ROOT}`) && filed.body.includes("TEST_FIRST_RULE"));
  assert.equal(amendmentKeyIn(filed.body), amendmentKeyOf(TEST_ROOT));
  assert.equal(filingRecord(probe.dir).outcome, "Filed");
  assert.ok(fs.existsSync(path.join(probe.dir, "amendment-log.json")));
  assert.ok(fs.existsSync(path.join(probe.dir, "amendment", "review-1.json")));
  assert.deepEqual(probe.planner.capabilities, ["readRules"]);
  assert.match(conversation, new RegExp(prompts.amendmentFiledLine(filed.number, null).replace(/[.#()]/g, "\\$&")));
});

test("(2) a first draft naming a rule that does not exist is repaired to a known rule, then filed", async () => {
  const { outcome, fake } = await amend({ steps: [drafted({ ...DRAFT, rule: { kind: "existing", name: "NO_SUCH_RULE", amended_wording: "w" } }), drafted()], reviews: [{ issues: [] }] });
  assert.equal(outcome._tag, "Filed");
  assert.equal((await fake.issues()).length, 1);
});

test("(2b) a first draft naming a padded rule name is repaired, and the filed issue names the rule exactly", async () => {
  const { outcome, fake } = await amend({ steps: [drafted({ ...DRAFT, rule: { kind: "existing", name: " TEST_FIRST_RULE", amended_wording: "w" } }), drafted()], reviews: [{ issues: [] }] });
  assert.equal(outcome._tag, "Filed");
  const [filed] = await fake.issues();
  assert.ok(filed !== undefined);
  assert.equal(filed.title, prompts.amendmentIssueTitle("TEST_FIRST_RULE"));
  assert.ok(filed.body.includes("`TEST_FIRST_RULE` of src/prompts.ts"));
  assert.ok(!filed.body.includes("` TEST_FIRST_RULE`"));
});

test("(3) two invalid drafts are DraftFailed: nothing filed, the line in conversation.md", async () => {
  const bad = drafted({ ...DRAFT, rule: { kind: "existing", name: "NO_SUCH_RULE", amended_wording: "w" } });
  const { outcome, fake, conversation, probe } = await amend({ steps: [bad, bad], reviews: [] });
  assert.equal(outcome._tag, "DraftFailed");
  assert.equal((await fake.opened()).length, 0);
  assert.match(conversation, /The amendment of the rule was not completed/);
  assert.equal(filingRecord(probe.dir).outcome, "DraftFailed");
});

test("(4) an objection still open when the review converges is filed with the agents' disagreement stated", async () => {
  const { outcome, fake } = await amend({
    config: { maxIdleRounds: 9 },
    steps: [drafted(), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]])],
    reviews: [raised("A-R1-1"), raised("A-R1-1"), raised("A-R1-1"), { issues: [] }],
  });
  assert.equal(outcome._tag, "Filed");
  const [filed] = await fake.issues();
  assert.ok(filed !== undefined && filed.body.includes(prompts.AMENDMENT_UNAGREED) && filed.body.includes("A-R1-1"), filed?.body);
});

test("(6) with no token the issue's text is written to unfiled.md, the line naming it and the variable", async () => {
  const { outcome, probe, conversation } = await amend({ steps: [drafted()], reviews: [{ issues: [] }] }, { filing: false });
  assert.equal(outcome._tag, "NoToken");
  assert.ok(fs.readFileSync(path.join(probe.dir, "amendment", "unfiled.md"), "utf8").includes("TEST_FIRST_RULE"));
  assert.ok(conversation.includes("INTERLOQ_ISSUES_TOKEN"));
  assert.ok(conversation.includes(`plan-review/${TEST_ROOT}/amendment/unfiled.md`));
});

test("(7) a filing whose creation is applied and whose answer is lost opens one issue", async () => {
  const fake = makeFakeRuleIssues();
  await fake.failAfterNext(new TrackerUnreachable({ tracker: "GitHub", message: "lost", status: null }));
  const { outcome } = await amend({ steps: [drafted()], reviews: [{ issues: [] }] }, { fake });
  assert.equal(outcome._tag, "AlreadyFiled");
  assert.equal((await fake.issues()).length, 1);
  assert.equal((await fake.opened()).length, 1);
});

const privatePhrase = "the ledger keeps ninety days of reconciliation entries for each household account";
const quoting: ReviewStep = { issues: [{ ...issue("A-R1-1"), concern: `It says ${privatePhrase}.` }] };
test("(10) in another project, an objection copying its requirements is withheld from the filed body", async () => {
  const { fake } = await amend(
    {
      config: { maxIdleRounds: 9 },
      steps: [drafted(), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]])],
      reviews: [quoting, quoting, quoting, { issues: [] }],
    },
    { own: false, before: (dir) => fs.writeFileSync(path.join(dir, "requirements.md"), `# Requirements\n\n${privatePhrase}.\n`) },
  );
  const [filed] = await fake.issues();
  assert.ok(filed !== undefined);
  assert.ok(!filed.body.includes("ninety days of reconciliation"), filed.body);
  assert.ok(filed.body.includes(prompts.amendmentPositionWithheld));
});

const failing = (pick: (text: string) => boolean, op: "converse" | "saveAmendmentFiling" | "saveAmendmentDraft" | "saveUnfiledAmendment", after = 0) => (store: StoreShape): StoreShape => {
  let seen = 0;
  const fail = Effect.fail(new FileSystemError({ operation: "write", path: op, message: "disk full" }));
  switch (op) {
    case "converse":
      return { ...store, converse: (text) => (pick(text) ? fail : store.converse(text)) };
    case "saveAmendmentFiling":
      return { ...store, saveAmendmentFiling: () => fail };
    case "saveUnfiledAmendment":
      return { ...store, saveUnfiledAmendment: () => fail };
    case "saveAmendmentDraft":
      return { ...store, saveAmendmentDraft: (draft) => (seen++ < after ? store.saveAmendmentDraft(draft) : fail) };
  }
};

test("(12) a filing whose record cannot be written is still said with its number and the note", async () => {
  const { outcome, probe, fake, conversation } = await amend({ steps: [drafted()], reviews: [{ issues: [] }], store: failing(() => false, "saveAmendmentFiling") });
  assert.equal(outcome._tag, "Filed");
  const [filed] = await fake.issues();
  assert.ok(filed !== undefined);
  const said = `${prompts.amendmentFiledLine(filed.number, null)} ${prompts.amendmentRecordFailedNote}`;
  assert.ok(probe.ui.said.includes(said), probe.ui.said.join("\n"));
  assert.ok(conversation.includes(said), conversation);
});

test("(13) the phase's own lines failing to be written still draft, review and file one issue, each line said", async () => {
  const own = [prompts.amendmentDraftingLine, "The amendment of the rule is filed"];
  const { outcome, probe, fake } = await amend({ steps: [drafted()], reviews: [{ issues: [] }], store: (s) => failing((t) => own.some((o) => t.startsWith(o)), "converse")(failing(() => false, "saveAmendmentFiling")(s)) });
  assert.equal(outcome._tag, "Filed");
  assert.equal((await fake.issues()).length, 1);
  assert.ok(probe.ui.said.includes(prompts.amendmentDraftingLine));
  const [filed] = await fake.issues();
  assert.ok(probe.ui.said.includes(`${prompts.amendmentFiledLine(filed!.number, null)} ${prompts.amendmentRecordFailedNote}`), probe.ui.said.join("\n"));
});

test("(15) a draft that cannot be saved after the first response stops the phase: DraftFailed, no further review, nothing filed", async () => {
  const { outcome, probe, fake } = await amend({ steps: [drafted(), response([["A-R1-1", "accepted"]])], reviews: [raised("A-R1-1"), { issues: [] }], store: failing(() => false, "saveAmendmentDraft", 1) });
  assert.equal(outcome._tag, "DraftFailed");
  assert.equal(probe.reviewer.prompts.length, 1);
  assert.equal((await fake.opened()).length, 0);
});

test("(16) with no token and unfiled.md unwritable, the line names the draft and claims no saved file", async () => {
  const { outcome, conversation } = await amend({ steps: [drafted()], reviews: [{ issues: [] }], store: failing(() => false, "saveUnfiledAmendment") }, { filing: false });
  assert.equal(outcome._tag, "NoToken");
  assert.ok(conversation.includes(prompts.amendmentUnfiledFailedNote(`plan-review/${TEST_ROOT}/amendment/draft.json`)));
  assert.ok(!conversation.includes("amendment/unfiled.md"));
});

test("(18) a round record the review loop writes failing to be written is DraftFailed, nothing filed", async () => {
  const { outcome, fake } = await amend({ steps: [drafted()], reviews: [{ issues: [] }], store: failing((t) => t.includes("Amendment of a rule, round"), "converse") });
  assert.equal(outcome._tag, "DraftFailed");
  assert.equal((await fake.opened()).length, 0);
});

test("(8) a response whose question breaks a question rule gets its repair turn, and the repaired response is reviewed", async () => {
  const badQuestion = { context: [], history: [], question: [{ text: "Which? 3", ref: "missing", code: false }], explanations: [], options: [] };
  const { outcome, probe } = await amend({
    steps: [drafted(), { output: { ...respond([["A-R1-1", "accepted"]], { questions_for_user: [badQuestion] as never }), draft: DRAFT } }, response([["A-R1-1", "accepted"]], { ...DRAFT, reason: "Amended for A-R1-1." })],
    reviews: [raised("A-R1-1"), { issues: [] }],
  });
  assert.equal(outcome._tag, "Filed");
  assert.equal(probe.reviewer.prompts.length, 2);
  assert.ok(fs.readdirSync(path.join(probe.dir, "invalid-replies")).length >= 1);
});

test("(9) the drafting call's repair turn refused as too long is made again in a new session, and the repaired draft filed", async () => {
  const { outcome, conversation } = await amend({ steps: [drafted({ ...DRAFT, rule: { kind: "existing", name: "NO_SUCH_RULE", amended_wording: "w" } }), { sessionTooLong: "Prompt is too long" }, drafted()], reviews: [{ issues: [] }] });
  assert.equal(outcome._tag, "Filed");
  assert.ok(conversation.length > 0);
});

test("(11) an answer for Codex's position during the review is applied with readRules, and the applied draft reviewed and filed", async () => {
  const applied: S.AmendmentDraft = { ...DRAFT, reason: "Applied the developer's decision." };
  const { outcome, probe, fake } = await amend({
    answers: [{ beside: "1" }],
    config: { maxIdleRounds: 9 },
    steps: [drafted(), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]]), { output: { draft: applied } }],
    reviews: [raised("A-R1-1"), raised("A-R1-1"), raised("A-R1-1"), { issues: [] }],
  });
  assert.equal(outcome._tag, "Filed");
  assert.ok(probe.planner.capabilities.every((c) => c === "readRules"), String(probe.planner.capabilities));
  const [filed] = await fake.issues();
  assert.ok(filed !== undefined && filed.body.includes("Applied the developer's decision."), filed?.body);
});

test("(19) a review Codex declines for a limit is finished by the fallback, whose every prompt names the installed rules", async () => {
  const declined: ReviewStep = { issues: [], failure: "You've hit your usage limit. Visit https://chatgpt.com/codex/settings/usage to purchase more credits or try again later." };
  const { outcome, probe, fake } = await amend({ steps: [drafted()], reviews: [declined], fallbackReviews: [{ issues: [] }] });
  assert.equal(outcome._tag, "Filed");
  assert.equal((await fake.issues()).length, 1);
  assert.ok(probe.reviewer.fallbackPrompts.length > 0);
  for (const prompt of probe.reviewer.fallbackPrompts) {
    assert.ok(prompt.includes("/opt/interloq/src/prompts.ts"), prompt);
    assert.ok(prompt.includes("/opt/interloq/CLAUDE.md"), prompt);
  }
});

test("(20) the amendment's rounds, checkpoint and decisions are recorded under the run's last phase, not its corrections' reviews", async () => {
  const { outcome, probe } = await amend(
    {
      answers: [{ beside: "1" }],
      config: { maxIdleRounds: 9 },
      steps: [drafted(), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]]), { output: { draft: DRAFT } }],
      reviews: [raised("A-R1-1"), raised("A-R1-1"), raised("A-R1-1"), { issues: [] }],
    },
    { phase: 1 },
  );
  assert.equal(outcome._tag, "Filed");
  const log = JSON.parse(fs.readFileSync(path.join(probe.dir, "amendment-log.json"), "utf8")) as { entries: { phase: number }[] };
  assert.ok(log.entries.length > 0);
  assert.deepEqual([...new Set(log.entries.map((e) => e.phase))], [1]);
  const round = JSON.parse(fs.readFileSync(path.join(probe.dir, "amendment", "round-1.json"), "utf8")) as { phase: number };
  assert.equal(round.phase, 1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(probe.dir, "checkpoint.json"), "utf8")).phase, 1);
  // The decision appended to user-decisions.md names no phase; its entry in the amendment's log does.
  assert.ok(fs.readFileSync(path.join(probe.dir, "user-decisions.md"), "utf8").includes("A-R1-1"));
  assert.ok((log.entries as { phase: number; source?: string }[]).some((e) => e.source === "user" && e.phase === 1));
});

/**
 * An answer to an amendment's dispute given after the loop's final boundary: the store's checkpoint of the amendment's
 * final round (`rounds`, the number of scripted reviews) is held until the answer has been taken, so no boundary of the
 * loop reads it and only the phase's collection after the loop does.
 */
const lateAnswer = (rounds: number, text: string) => {
  const reached = resolvable();
  let probe: ReturnType<typeof testLayer>["probe"] | null = null;
  let gated = false;
  const wrap = (store: StoreShape): StoreShape => ({
    ...store,
    checkpoint: (point) => {
      if (gated || point.subject !== "amendment" || point.round !== rounds) return store.checkpoint(point);
      gated = true;
      reached.resolve();
      return Effect.andThen(Effect.promise(() => waitUntil(() => probe !== null && probe.ui.takes.some((t) => t.text === text), "the late answer to be taken")), store.checkpoint(point));
    },
  });
  return { answer: { beside: text, when: () => reached.promise }, wrap, onProbe: (p: ReturnType<typeof testLayer>["probe"]) => void (probe = p) };
};

test("(21) in another project, requirements.md protects its text though plan.md and plan.json cannot be read", async () => {
  const late = lateAnswer(4, `Keep it, since ${privatePhrase}.`);
  const copyingDraft = drafted({ ...DRAFT, reason: `Because ${privatePhrase}.` });
  const unreadable = (store: StoreShape): StoreShape => {
    const fail = Effect.fail(new FileSystemError({ operation: "read", path: "plan", message: "unreadable" }));
    return late.wrap({ ...store, readContext: () => fail, loadPlan: () => fail });
  };
  const { outcome, fake } = await amend(
    {
      answers: [late.answer],
      config: { maxIdleRounds: 9 },
      store: unreadable,
      steps: [copyingDraft, drafted(), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]])],
      reviews: [quoting, quoting, quoting, { issues: [] }],
    },
    { own: false, onProbe: late.onProbe, before: (dir) => fs.writeFileSync(path.join(dir, "requirements.md"), `# Requirements\n\n${privatePhrase}.\n`) },
  );
  assert.equal(outcome._tag, "Filed");
  const [filed] = await fake.issues();
  assert.ok(filed !== undefined);
  assert.ok(!filed.body.includes("ninety days of reconciliation"), filed.body);
  assert.ok(filed.body.includes(prompts.amendmentPositionWithheld), filed.body);
  assert.ok(filed.body.includes(prompts.amendmentAnswerWithheld), filed.body);
});

// ---- S17: the amendment's disputes closed and their answers recorded on every exit of the phase ------------------------

const D_ANSWER = "Follow the reviewer on A-R1-1, here and now.";
const NOTED = `${D_ANSWER} ${prompts.AMENDMENT_ANSWER_NOT_APPLIED}`;
const both: ReviewStep = { issues: [issue("A-R1-1", "The rule would not have prevented it."), issue("A-R1-2", "Nor this.")] };
const rejectBoth = (draft: S.AmendmentDraft = DRAFT) => response([["A-R1-1", "rejected"], ["A-R1-2", "rejected"]], draft);
type Probe = ReturnType<typeof testLayer>["probe"];
const dTaken = (probe: Probe | null) => probe !== null && probe.ui.takes.some((t) => t.text === D_ANSWER);

/** The phase run as a fiber: interrupted once `interruptWhen` holds, if given; then a further withdrawal of the amendment's disputes. */
const amendExit = async (options: TestOptions, settings: Readonly<{ own?: boolean; fake?: FakeRuleIssues; onProbe?: (probe: Probe) => void; before?: (dir: string) => void; interruptWhen?: (probe: Probe) => boolean; onInterrupt?: () => void }> = {}) => {
  const fake = settings.fake ?? makeFakeRuleIssues();
  const { layer, probe } = testLayer(tempRepo(), options);
  settings.onProbe?.(probe);
  const { exit, after } = await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* Store;
      yield* store.init("task");
      settings.before?.(probe.dir);
      const fiber = yield* Effect.forkChild(amendFailedRule({ recurring, root: TEST_ROOT, interloqRoot: "/opt/interloq", own: settings.own ?? true, phase: 1 }, Option.some(fake.shape)));
      if (settings.interruptWhen !== undefined) {
        const when = settings.interruptWhen;
        yield* Effect.promise(() => waitUntil(() => when(probe) || fiber.pollUnsafe() !== undefined, "the point to interrupt the phase at"));
        // The interruption is requested before a held write is released, so it falls while the write is in flight.
        const interrupting = yield* Effect.forkChild(Fiber.interrupt(fiber));
        yield* Effect.yieldNow;
        settings.onInterrupt?.();
        yield* Fiber.join(interrupting);
      }
      const exit: Exit.Exit<AmendmentOutcome, unknown> = yield* Fiber.await(fiber);
      const after = yield* (yield* OpenQuestions).withdrawWhere("amendment");
      return { exit, after };
    }).pipe(Effect.provide(layer as Layer.Layer<Services>)),
  );
  return { exit, after, probe, fake };
};
const read = (dir: string, name: string) => (fs.existsSync(path.join(dir, name)) ? fs.readFileSync(path.join(dir, name), "utf8") : "");
const occurrences = (text: string, part: string) => text.split(part).length - 1;
/** D's answer once in each record with the new note, which claims no filing; E withdrawn by the phase. */
const assertRecorded = (r: Readonly<{ probe: Probe; after: Readonly<{ withdrawn: readonly unknown[]; answered: readonly unknown[] }> }>, id = "A-R1-1") => {
  assert.equal(occurrences(read(r.probe.dir, "user-decisions.md"), `Decision: ${NOTED}`), 1, read(r.probe.dir, "user-decisions.md"));
  const log = JSON.parse(read(r.probe.dir, "amendment-log.json") || '{"entries":[]}') as { entries: { id: string; source: string; rationale: string }[] };
  assert.equal(log.entries.filter((e) => e.source === "user" && e.id === id && e.rationale === NOTED).length, 1, JSON.stringify(log.entries));
  assert.doesNotMatch(prompts.AMENDMENT_ANSWER_NOT_APPLIED, /\bfiled\b/);
  assert.deepEqual([r.after.withdrawn.length, r.after.answered.length], [0, 0], "E was withdrawn by the phase");
};
/** The shared script: both disputes opened over three reviews, then a fourth response held until D's answer is taken. */
const heldScript = (probeOf: () => Probe | null, fourth: Partial<PlanningStep> = {}, after: PlanningStep[] = [], held?: () => Promise<void>): TestOptions => {
  const reached = resolvable();
  return {
  answers: [{ beside: D_ANSWER, when: () => reached.promise }],
  config: { maxIdleRounds: 9 },
  steps: [drafted(), rejectBoth(), rejectBoth(), rejectBoth(), { ...rejectBoth(), ...fourth, onCall: reached.resolve, gate: held ?? (() => waitUntil(() => dTaken(probeOf()), "D's answer to be taken")) }, ...after],
  reviews: [both, both, both, both, both, { issues: [] }],
  };
};

test("(17a) a response held while D is answered, then failing its validation twice: DraftFailed, D recorded, E withdrawn", async () => {
  let probe: Probe | null = null;
  const bad = { output: { ...respond([["A-R1-1", "rejected"], ["A-R1-2", "rejected"]]), draft: { ...DRAFT, rule: { kind: "existing", name: "NO_SUCH_RULE", amended_wording: "w" } } } } as PlanningStep;
  const r = await amendExit(heldScript(() => probe, bad, [bad]), { onProbe: (p) => (probe = p) });
  assert.ok(r.exit._tag === "Success" && r.exit.value._tag === "DraftFailed", JSON.stringify(r.exit));
  assertRecorded(r);
});

const never = () => new Promise<void>(() => {});
const disk = (op: string) => new FileSystemError({ operation: "write", path: op, message: "disk full" });

test("(17b) the draft unsaved after the held response: DraftFailed, D recorded, E withdrawn", async () => {
  let probe: Probe | null = null;
  const r = await amendExit({ ...heldScript(() => probe), store: failing(() => false, "saveAmendmentDraft", 4) }, { onProbe: (p) => (probe = p) });
  assert.ok(r.exit._tag === "Success" && r.exit.value._tag === "DraftFailed", JSON.stringify(r.exit));
  assertRecorded(r);
});

test("(17c) Stop task while the response is held: the phase interrupted, D recorded, E withdrawn", async () => {
  let probe: Probe | null = null;
  const r = await amendExit(heldScript(() => probe, {}, [], never), { onProbe: (p) => (probe = p), interruptWhen: dTaken });
  assert.equal(r.exit._tag, "Failure");
  assertRecorded(r);
});

test("(17j) over the real web Ui, the held response failing twice cancels the unanswered dispute's prompt and not the answered one's", async () => {
  const events: RunEvent[] = [];
  const ui = await Effect.runPromise(makeWebUi((e) => Effect.sync(() => void events.push(e))));
  /** The question's issue id by its number, from the questions presented. */
  const idOf = (n: number | null) =>
    events.flatMap((e) => (e._tag === "Notified" && e.event._tag === "QuestionPresented" && e.event.question.number === n && e.event.question.origin.kind === "pause" && "id" in e.event.question.origin ? [String(e.event.question.origin.id)] : [])).at(0);
  const cancelledNow = () => events.flatMap((e) => (e._tag === "PromptCancelled" ? [e.prompt] : []));
  const besides = () => events.flatMap((e) => (e._tag === "Asked" && e.beside !== null && !cancelledNow().includes(e.prompt) ? [{ prompt: e.prompt, id: idOf(e.beside) }] : []));
  const bad = { output: { ...respond([["A-R1-1", "rejected"], ["A-R1-2", "rejected"]]), draft: { ...DRAFT, rule: { kind: "existing", name: "NO_SUCH_RULE", amended_wording: "w" } } } } as PlanningStep;
  // The page answers the question it shows, the one opened last; the other dispute stays unanswered.
  let answered: Readonly<{ prompt: number; id: string | undefined }> = { prompt: -1, id: undefined };
  let other: Readonly<{ prompt: number; id: string | undefined }> = { prompt: -1, id: undefined };
  const answerShown = async () => {
    await waitUntil(() => new Set(besides().map((b) => b.id)).size === 2, "both disputes to be open beside the run");
    answered = besides().at(-1)!;
    other = besides().filter((b) => b.id !== answered.id).at(-1)!;
    assert.equal(await Effect.runPromise(ui.answer(answered.prompt, D_ANSWER)), "taken");
  };
  const r = await amendExit({ ...heldScript(() => null, bad, [bad], answerShown), answers: [], ui });
  assert.ok(r.exit._tag === "Success" && r.exit.value._tag === "DraftFailed", JSON.stringify(r.exit));
  assert.ok(cancelledNow().includes(other.prompt), JSON.stringify([other, cancelledNow()]));
  assert.ok(!cancelledNow().includes(answered.prompt), JSON.stringify([answered, cancelledNow()]));
  assertRecorded(r, answered.id);
});

/** The late script: both disputes opened over three reviews, the fourth raising nothing; D answered after the final boundary. */
const lateScript = (store?: (s: StoreShape) => StoreShape, answer = D_ANSWER) => {
  const late = lateAnswer(4, answer);
  const options: TestOptions = {
    answers: [late.answer],
    config: { maxIdleRounds: 9 },
    store: (s) => late.wrap(store === undefined ? s : store(s)),
    steps: [drafted(), rejectBoth(), rejectBoth(), rejectBoth()],
    reviews: [both, both, both, { issues: [] }],
  };
  return { options, onProbe: late.onProbe };
};

test("(5) an answer to D after the final boundary: the issue states D's objection with the answer, not agreed, and both records hold it", async () => {
  const late = lateScript();
  const r = await amendExit(late.options, { onProbe: late.onProbe });
  assert.ok(r.exit._tag === "Success" && r.exit.value._tag === "Filed", JSON.stringify(r.exit));
  const [filed] = await r.fake.issues();
  assert.ok(filed !== undefined && filed.body.includes("A-R1-1") && filed.body.includes(D_ANSWER), filed?.body);
  assert.ok(filed.body.includes(prompts.AMENDMENT_UNAGREED));
  assertRecorded(r);
});

test("(14) in another project, a late answer copying requirements.md is withheld from the body and kept in the records", async () => {
  const copying = `Keep it, since ${privatePhrase}.`;
  const late = lateScript(undefined, copying);
  const r = await amendExit(late.options, { own: false, onProbe: late.onProbe, before: (dir) => fs.writeFileSync(path.join(dir, "requirements.md"), `# Requirements\n\n${privatePhrase}.\n`) });
  assert.ok(r.exit._tag === "Success" && r.exit.value._tag === "Filed", JSON.stringify(r.exit));
  const [filed] = await r.fake.issues();
  assert.ok(filed !== undefined && !filed.body.includes("ninety days of reconciliation") && filed.body.includes(prompts.amendmentAnswerWithheld), filed?.body);
  const noted = `${copying} ${prompts.AMENDMENT_ANSWER_NOT_APPLIED}`;
  assert.equal(occurrences(read(r.probe.dir, "user-decisions.md"), `Decision: ${noted}`), 1);
  assert.ok(read(r.probe.dir, "amendment-log.json").includes(JSON.stringify(noted).slice(1, -1)));
});

test("(17e) as (5), the filing refused with 401: unfiled.md states D's objection with the answer, and the records hold it", async () => {
  const late = lateScript();
  const fake = makeFakeRuleIssues();
  await fake.failNext(new TrackerAuthRefused({ tracker: "GitHub", status: 401 }));
  const r = await amendExit(late.options, { onProbe: late.onProbe, fake });
  assert.ok(r.exit._tag === "Success" && r.exit.value._tag === "NotFiled", JSON.stringify(r.exit));
  const unfiled = read(r.probe.dir, "amendment/unfiled.md");
  assert.ok(unfiled.includes("A-R1-1") && unfiled.includes(D_ANSWER), unfiled);
  assertRecorded(r);
});

/** A store whose first write of D's record (`op`) is held until released, and whose release is what the test calls. */
const holdingFirst = (op: "appendDecisionRecord" | "saveLog") => {
  const held = resolvable();
  const release = resolvable();
  let done = false;
  const wrap = (store: StoreShape): StoreShape =>
    op === "appendDecisionRecord"
      ? { ...store, appendDecisionRecord: (event) => (done || event.decision !== NOTED ? store.appendDecisionRecord(event) : Effect.andThen(Effect.sync(() => { done = true; held.resolve(); }), Effect.andThen(Effect.promise(() => release.promise), store.appendDecisionRecord(event)))) }
      : { ...store, saveLog: (subject, log) => (done || subject !== "amendment" || !log.some((e) => e.source === "user" && e.rationale === NOTED) ? store.saveLog(subject, log) : Effect.andThen(Effect.sync(() => { done = true; held.resolve(); }), Effect.andThen(Effect.promise(() => release.promise), store.saveLog(subject, log)))) };
  let reached = false;
  void held.promise.then(() => (reached = true));
  return { wrap, reached: () => reached, release: release.resolve };
};

test("(17f) the record of D held and the phase interrupted while it is held: after the release each record holds D once", async () => {
  const hold = holdingFirst("appendDecisionRecord");
  const late = lateScript(hold.wrap);
  const r = await amendExit(late.options, { onProbe: late.onProbe, interruptWhen: hold.reached, onInterrupt: hold.release });
  assertRecorded(r);
});

test("(17i) the amendment log's save of D held and the phase interrupted while it is held: after the release the log holds D once", async () => {
  const hold = holdingFirst("saveLog");
  const late = lateScript(hold.wrap);
  const r = await amendExit(late.options, { onProbe: late.onProbe, interruptWhen: hold.reached, onInterrupt: hold.release });
  assertRecorded(r);
});

test("(17g) the record of D failing once before it is written while the log is saved: DraftFailed, the log and then the record hold D once", async () => {
  let failed = 0;
  const late = lateScript((store) => ({ ...store, appendDecisionRecord: (event) => (event.decision === NOTED && failed++ === 0 ? Effect.fail(disk("user-decisions.md")) : store.appendDecisionRecord(event)) }));
  const r = await amendExit(late.options, { onProbe: late.onProbe });
  assert.equal(failed > 0, true);
  assert.ok(r.exit._tag === "Success" && r.exit.value._tag === "DraftFailed", JSON.stringify(r.exit));
  assertRecorded(r);
});

const dLine = renderDecision({ subject: "", id: null, decision: NOTED, phase: 1, round: 1 }).conversation.split(": ").slice(-1)[0]!;
test("(17h) D's transcript line failing once before it is written: the record once, the line once, written by the retry", async () => {
  let failed = 0;
  const late = lateScript((store) => ({ ...store, converse: (text) => (text.endsWith(dLine) && failed === 0 ? Effect.andThen(Effect.sync(() => void (failed += 1)), Effect.fail(disk("conversation.md"))) : store.converse(text)) }));
  const r = await amendExit(late.options, { onProbe: late.onProbe });
  assert.equal(failed, 1);
  assertRecorded(r);
  assert.equal(occurrences(read(r.probe.dir, "conversation.md"), dLine), 1);
});

test("(17k) D's transcript line written and then failing once: the line once and the record once after finalization", async () => {
  let wrote = 0;
  let failed = 0;
  const late = lateScript((store) => ({
    ...store,
    converse: (text) => (text.endsWith(dLine) && failed === 0 ? Effect.andThen(Effect.andThen(store.converse(text), Effect.sync(() => { wrote += 1; failed += 1; })), Effect.fail(disk("conversation.md"))) : store.converse(text)),
  }));
  const r = await amendExit(late.options, { onProbe: late.onProbe });
  assert.deepEqual([wrote, failed], [1, 1]);
  assertRecorded(r);
  assert.equal(occurrences(read(r.probe.dir, "conversation.md"), dLine), 1);
});
