// Issue #296: the phase that drafts, reviews and files an amendment of a rule that failed, over testLayer with scripted
// agents and the fake filing; every outcome said and written, and nothing the phase does fails the run.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect, type Exit, Fiber, type Layer, Option } from "effect";
import { amendmentKeyIn, amendmentKeyOf, type Quoter, quoterOf, type RecurringCorrections } from "../src/amendment.ts";
import { amendFailedRule, type AmendmentOutcome } from "../src/amendRule.ts";
import { FileSystemError, TrackerAuthRefused, TrackerUnreachable } from "../src/errors.ts";
import * as prompts from "../src/prompts.ts";
import type * as S from "../src/schema.ts";
import { renderDecision } from "../src/render.ts";
import { OpenQuestions, type Services, Store, type StoreShape } from "../src/services.ts";
import { makeWebUi } from "../src/webUi.ts";
import { encodeSuiteLine, SUITE_LINE_VERSION } from "../src/testCounts.ts";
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
const amend = async (options: TestOptions, settings: Readonly<{ own?: boolean; filing?: boolean; before?: (dir: string) => void; fake?: FakeRuleIssues; phase?: number; recurring?: RecurringCorrections; buildQuoter?: (sources: readonly string[]) => Quoter; onProbe?: (probe: ReturnType<typeof testLayer>["probe"]) => void }> = {}): Promise<Run> => {
  const fake = settings.fake ?? makeFakeRuleIssues();
  const { layer, probe } = testLayer(tempRepo(), options);
  settings.onProbe?.(probe);
  const outcome = await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* Store;
      yield* store.init("task");
      settings.before?.(probe.dir);
      return yield* amendFailedRule({ recurring: settings.recurring ?? recurring, root: TEST_ROOT, interloqRoot: "/opt/interloq", own: settings.own ?? true, phase: settings.phase ?? 1, ...(settings.buildQuoter === undefined ? {} : { buildQuoter: settings.buildQuoter }) }, settings.filing === false ? Option.none() : Option.some(fake.shape));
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

test("(4) an objection still open when the review ends with no counted issue is filed with the agents' disagreement stated", async () => {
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
  const { outcome, conversation, probe } = await amend({ steps: [drafted({ ...DRAFT, rule: { kind: "existing", name: "NO_SUCH_RULE", amended_wording: "w" } }), { sessionTooLong: "Prompt is too long" }, drafted()], reviews: [{ issues: [] }] });
  assert.equal(outcome._tag, "Filed");
  const replaced = prompts.sessionReplacedLine("SESSION", "Prompt is too long").split("SESSION");
  assert.equal(conversation.split("\n").filter((l) => l.startsWith(replaced[0]!) && l.includes(replaced[1]!)).length, 1, conversation);
  const renewed = [...probe.planner.history.entries()].filter(([session]) => session.startsWith("renewed-"));
  assert.equal(renewed.length, 1, JSON.stringify([...probe.planner.history.keys()]));
  const replay = renewed[0]![1][0] ?? "";
  assert.ok(replay.includes("Draft an amendment of the rule that failed"), replay);
  assert.ok(replay.includes("NO_SUCH_RULE"), replay);
  assert.ok(replay.includes("Name an existing rule by its exported name"), replay);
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

test("(21) in another project, plan.json unreadable: Unprotected naming it, nothing opened, unfiled.md withholding the copies", async () => {
  const late = lateAnswer(4, `Keep it, since ${privatePhrase}.`);
  const copyingDraft = drafted({ ...DRAFT, reason: `Because ${privatePhrase}.` });
  const unreadable = (store: StoreShape): StoreShape => {
    const fail = Effect.fail(new FileSystemError({ operation: "read", path: "plan", message: "unreadable" }));
    return late.wrap({ ...store, readContext: () => fail, loadPlan: () => fail });
  };
  const { outcome, fake, probe } = await amend(
    {
      answers: [late.answer],
      config: { maxIdleRounds: 9 },
      store: unreadable,
      steps: [copyingDraft, drafted(), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]])],
      reviews: [quoting, quoting, quoting, { issues: [] }],
    },
    { own: false, onProbe: late.onProbe, before: (dir) => fs.writeFileSync(path.join(dir, "requirements.md"), `# Requirements\n\n${privatePhrase}.\n`) },
  );
  assert.ok(outcome._tag === "Unprotected" && outcome.unreadable.includes("plan.json"), JSON.stringify(outcome));
  assert.equal((await fake.opened()).length, 0);
  const unfiled = read(probe.dir, "amendment/unfiled.md");
  assert.ok(!unfiled.includes("ninety days of reconciliation"), unfiled);
  assert.ok(unfiled.includes(prompts.amendmentPositionWithheld), unfiled);
  assert.ok(unfiled.includes(prompts.amendmentAnswerWithheld), unfiled);
});

// ---- S17: the amendment's disputes closed and their answers recorded on every exit of the phase ------------------------

const D_ANSWER = "Follow the reviewer on A-R1-1, here and now.";
const NOTED = `${D_ANSWER} ${prompts.AMENDMENT_ANSWER_NOT_APPLIED}`;
const both: ReviewStep = { issues: [issue("A-R1-1", "The rule would not have prevented it."), issue("A-R1-2", "Nor this.")] };
const rejectBoth = (draft: S.AmendmentDraft = DRAFT) => response([["A-R1-1", "rejected"], ["A-R1-2", "rejected"]], draft);
type Probe = ReturnType<typeof testLayer>["probe"];
const dTaken = (probe: Probe | null) => probe !== null && probe.ui.takes.some((t) => t.text === D_ANSWER);

/** The phase run as a fiber: interrupted once `interruptWhen` holds, if given; then a further withdrawal of the amendment's disputes. */
const amendExit = async (options: TestOptions, settings: Readonly<{ own?: boolean; filing?: boolean; fake?: FakeRuleIssues; onProbe?: (probe: Probe) => void; before?: (dir: string) => void; interruptWhen?: (probe: Probe) => boolean; onInterrupt?: () => void }> = {}) => {
  const fake = settings.fake ?? makeFakeRuleIssues();
  const { layer, probe } = testLayer(tempRepo(), options);
  settings.onProbe?.(probe);
  const { exit, after } = await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* Store;
      yield* store.init("task");
      settings.before?.(probe.dir);
      const fiber = yield* Effect.forkChild(amendFailedRule({ recurring, root: TEST_ROOT, interloqRoot: "/opt/interloq", own: settings.own ?? true, phase: 1 }, settings.filing === false ? Option.none() : Option.some(fake.shape)));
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

// ---- S24: a late-answered objection keeps both agents' structured positions -------------------------------------------

const LONG = "x".repeat(3_000);
const positioned: ReviewStep = { issues: [{ ...issue("A-R1-1", LONG), concern: "CONCERN-REVIEWER", remedy: "REMEDY-REVIEWER" }, { ...issue("A-R1-2", LONG), concern: "CONCERN-REVIEWER", remedy: "REMEDY-REVIEWER" }] };
const rejectPositioned = (): PlanningStep => {
  const out = rejectBoth().output as { dispositions: Record<string, unknown>[] };
  return { output: { ...out, dispositions: out.dispositions.map((d) => ({ ...d, rationale: LONG, concern: "CONCERN-PLANNER", remedy: "REMEDY-PLANNER" })) } };
};
const MARKERS = ["CONCERN-REVIEWER", "REMEDY-REVIEWER", "CONCERN-PLANNER", "REMEDY-PLANNER"];
const objectionOf = (body: string) => body.split("\n").find((l) => l.startsWith("- `A-R1-1`:")) ?? "";
const positionedLate = () => {
  const late = lateAnswer(4, D_ANSWER);
  const options: TestOptions = { answers: [late.answer], config: { maxIdleRounds: 9 }, store: late.wrap, steps: [drafted(), rejectPositioned(), rejectPositioned(), rejectPositioned()], reviews: [positioned, positioned, positioned, { issues: [] }] };
  return { options, onProbe: late.onProbe };
};

test("(22a) a dispute answered after the final boundary: the filed body holds both agents' concerns and remedies", async () => {
  const late = positionedLate();
  const r = await amendExit(late.options, { onProbe: late.onProbe });
  assert.ok(r.exit._tag === "Success" && r.exit.value._tag === "Filed", JSON.stringify(r.exit));
  const [filed] = await r.fake.issues();
  assert.ok(filed !== undefined);
  const d = objectionOf(filed.body);
  for (const m of MARKERS) assert.ok(d.includes(m), `${m} in ${d.slice(0, 300)}`);
});

test("(22b) the same with no token: unfiled.md holds both agents' concerns and remedies", async () => {
  const late = positionedLate();
  const { layer, probe } = testLayer(tempRepo(), late.options);
  late.onProbe(probe);
  const outcome = await Effect.runPromise(
    Effect.gen(function* () {
      yield* (yield* Store).init("task");
      return yield* amendFailedRule({ recurring, root: TEST_ROOT, interloqRoot: "/opt/interloq", own: true, phase: 1 }, Option.none());
    }).pipe(Effect.provide(layer as Layer.Layer<Services>)),
  );
  assert.equal(outcome._tag, "NoToken");
  const d = objectionOf(read(probe.dir, "amendment/unfiled.md"));
  for (const m of MARKERS) assert.ok(d.includes(m), `${m} in ${d.slice(0, 300)}`);
});

test("(22c) an unanswered standing dispute: the filed body holds both agents' concerns and remedies", async () => {
  const { outcome, fake } = await amend({ config: { maxIdleRounds: 9 }, steps: [drafted(), rejectPositioned(), rejectPositioned(), rejectPositioned()], reviews: [positioned, positioned, positioned, { issues: [] }] });
  assert.equal(outcome._tag, "Filed");
  const [filed] = await fake.issues();
  const d = objectionOf(filed?.body ?? "");
  for (const m of MARKERS) assert.ok(d.includes(m), `${m} in ${d.slice(0, 300)}`);
});

// ---- S25: an answer the loop's boundary already recorded is not recorded again by the cleanup -------------------------

const boundaryFail = new FileSystemError({ operation: "write", path: "checkpoint.json", message: "boundary write refused" });
/**
 * A store whose first `op` after the loop's appendDecision of D (its unannotated text) fails once, is held at a gate, or
 * runs as it is; `subjects` collects the subject the boundary wrote D's record under.
 */
const afterBoundary = (op: "checkpoint" | "saveLog", mode: "fail" | "hold" | "none") => {
  let recorded = false;
  let done = false;
  const subjects: string[] = [];
  const held = resolvable();
  const release = resolvable();
  const due = () => mode !== "none" && recorded && !done;
  const act = <A, E>(run: Effect.Effect<A, E>): Effect.Effect<A, E | FileSystemError> => {
    done = true;
    return mode === "fail" ? Effect.fail(boundaryFail) : Effect.andThen(Effect.sync(() => held.resolve()), Effect.andThen(Effect.promise(() => release.promise), run));
  };
  const noted = (subject: string, decision: string) =>
    Effect.sync(() => {
      if (decision !== D_ANSWER) return;
      recorded = true;
      subjects.push(subject);
    });
  const wrap = (store: StoreShape): StoreShape => ({
    ...store,
    appendDecision: (event) => Effect.andThen(noted(event.subject, event.decision), store.appendDecision(event)),
    checkpoint: (point) => (op === "checkpoint" && due() && point.subject === "amendment" && point.stage === "decided" ? act(store.checkpoint(point)) : store.checkpoint(point)),
    saveLog: (subject, entries) => (op === "saveLog" && due() && subject === "amendment" ? act(store.saveLog(subject, entries)) : store.saveLog(subject, entries)),
  });
  return { wrap, held, release, subjects };
};
const APPLIED: S.AmendmentDraft = { ...DRAFT, reason: "Applied the developer's decision." };
const boundaryOptions = (wrap: (s: StoreShape) => StoreShape): TestOptions => ({
  answers: [{ beside: D_ANSWER }],
  config: { maxIdleRounds: 9 },
  store: wrap,
  steps: [drafted(), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]]), { output: { draft: APPLIED } }],
  reviews: [raised("A-R1-1"), raised("A-R1-1"), raised("A-R1-1"), { issues: [] }],
});
/** D's decision once in user-decisions.md, conversation.md and the amendment's log, annotated or not. */
const assertOnce = (dir: string) => {
  assert.equal(occurrences(read(dir, "user-decisions.md"), `Decision: ${D_ANSWER}`), 1, read(dir, "user-decisions.md"));
  assert.equal(occurrences(read(dir, "conversation.md"), `**User decision** on `), 1, read(dir, "conversation.md"));
  const log = JSON.parse(read(dir, "amendment-log.json") || '{"entries":[]}') as { entries: { id: string; source: string; rationale: string }[] };
  assert.equal(log.entries.filter((e) => e.source === "user" && e.id === "A-R1-1" && e.rationale.startsWith(D_ANSWER)).length, 1, JSON.stringify(log.entries));
};

test("(23a) the checkpoint after the boundary's record of D failing: DraftFailed, D once in each record", async () => {
  const b = afterBoundary("checkpoint", "fail");
  const r = await amendExit(boundaryOptions(b.wrap));
  assert.ok(r.exit._tag === "Success" && r.exit.value._tag === "DraftFailed", JSON.stringify(r.exit));
  assertOnce(r.probe.dir);
});

test("(23b) the log save after the boundary's record of D failing: D once in each record, the log's the cleanup's", async () => {
  const b = afterBoundary("saveLog", "fail");
  const r = await amendExit(boundaryOptions(b.wrap));
  assert.ok(r.exit._tag === "Success" && r.exit.value._tag === "DraftFailed", JSON.stringify(r.exit));
  assertOnce(r.probe.dir);
  const log = JSON.parse(read(r.probe.dir, "amendment-log.json")) as { entries: { id: string; source: string; rationale: string }[] };
  assert.ok(log.entries.some((e) => e.source === "user" && e.rationale === NOTED));
});

test("(23c) the checkpoint after the boundary's record of D held and the phase interrupted: D once in each record", async () => {
  const b = afterBoundary("checkpoint", "hold");
  let reached = false;
  void b.held.promise.then(() => (reached = true));
  const r = await amendExit(boundaryOptions(b.wrap), { interruptWhen: () => reached, onInterrupt: () => b.release.resolve() });
  assert.equal(r.exit._tag, "Failure");
  assertOnce(r.probe.dir);
  assert.deepEqual([r.after.withdrawn.length, r.after.answered.length], [0, 0]);
});

/** The phase with OpenQuestions spied, the first answered dispute's recordSubject the withdrawal returns kept in `seen`. */
const spiedRun = (options: TestOptions, seen: (subject: string) => void) => {
  const { layer, probe } = testLayer(tempRepo(), options);
  const run = Effect.gen(function* () {
    yield* (yield* Store).init("task");
    const open = yield* OpenQuestions;
    const spied = { ...open, withdrawWhere: (s: "amendment") => Effect.tap(open.withdrawWhere(s), (w) => Effect.sync(() => w.answered.forEach((a) => seen(a.dispute.recordSubject)))) };
    return yield* Effect.exit(amendFailedRule({ recurring, root: TEST_ROOT, interloqRoot: "/opt/interloq", own: true, phase: 1 }, Option.some(makeFakeRuleIssues().shape)).pipe(Effect.provideService(OpenQuestions, spied)));
  }).pipe(Effect.provide(layer as Layer.Layer<Services>));
  return { probe, exit: Effect.runPromise(run) };
};

test("(23d) the seam: the subject the boundary writes for D is D's recordSubject as the withdrawal returns it", async () => {
  const written = afterBoundary("checkpoint", "none");
  const succeeded = spiedRun(boundaryOptions(written.wrap), () => undefined);
  const exit = await succeeded.exit;
  assert.ok(exit._tag === "Success" && exit.value._tag === "Filed", JSON.stringify(exit));
  const returned: string[] = [];
  await spiedRun(boundaryOptions(afterBoundary("checkpoint", "fail").wrap), (s) => returned.push(s)).exit;
  assert.equal(returned.length, 1, "the withdrawal returned D answered in (23a)'s run");
  assert.deepEqual(written.subjects, returned);
  assert.ok(read(succeeded.probe.dir, "user-decisions.md").includes(`Subject: ${returned[0]}\nDecision: ${D_ANSWER}`), read(succeeded.probe.dir, "user-decisions.md"));
});

// ---- S27: every record of a code review is a quotation source; an unreadable source withholds the filing ---------------

const P1 = "the evidence names the household ledger reconciliation batch at the close";
const P2 = "the remedy moves the quarterly statement export behind the archive switch";
const P3 = "the change renames the overdraft notification sender into the billing module";
const P4 = "the planner's difference keeps the shared expense splitter under its old name";
const P5 = "the previous diff adds the recurring transfer scheduler beside the cash ledger";
const P6 = "the batch diff moves the currency rounding helper into the settlement folder";
const P7 = "quarterly ledger totals round every settlement amount toward the nearest cent";
const P7_LINES = ["quarterly ledger totals", "round every settlement amount", "toward the nearest cent"];
const reviewEntry = {
  id: "W1-R1-1", phase: 1, round: 1, problem: "a problem", rationale: "a rationale", superseded: false, source: "review", severity: "major", location: "src/a.ts", evidence: P1, action: "rejected",
  duplicate_of: null, reverses: null, file_change: null, task_dispute: false, work_effects: { reviewer: { kind: "none" }, planner: { kind: "differs", difference: P4 } }, kept_passages: [],
  reviewer_position: { concern: "c", remedy: "r" }, planner_position: { concern: "c", remedy: P2 }, resolution: null, investigations: [],
};
const diffOf = (added: readonly string[]) => ["diff --git a/src/a.ts b/src/a.ts", "--- a/src/a.ts", "+++ b/src/a.ts", "@@ -1,1 +1,4 @@", " kept", ...added.map((l) => `+${l}`)].join("\n");
/** The run's code-review records, each holding its phrase, written before the phase. */
const codeReviewRecords = (dir: string) => {
  fs.writeFileSync(path.join(dir, "work-review-log.json"), JSON.stringify({ version: 2, entries: [reviewEntry] }));
  fs.mkdirSync(path.join(dir, "work-review-2"), { recursive: true });
  fs.writeFileSync(path.join(dir, "work-review-2", "changes.diff"), diffOf([P3, ...P7_LINES]));
  fs.writeFileSync(path.join(dir, "work-review-2", "since-previous.diff"), diffOf([P5]));
  fs.writeFileSync(path.join(dir, "work-review-2", "in-place-1.diff"), diffOf([P6]));
};
const copying = (phrase: string) => ({ ...DRAFT, reason: `Because ${phrase}.` });
const refusedQuoting = (probe: Probe) => assert.ok(probe.planner.prompts.some((p) => p.includes("quotes the project's records")), "a repair prompt naming the quotation");
const lacks = (body: string, phrase: string) => assert.ok(!body.toLowerCase().includes(phrase.split(" ").slice(2, 10).join(" ")), body);

test("(24a) the drafting reply copying a log entry's evidence is refused, repaired, and the filed body lacks it", async () => {
  const { outcome, probe, fake } = await amend({ steps: [drafted(copying(P1)), drafted()], reviews: [{ issues: [] }] }, { own: false, before: codeReviewRecords });
  assert.equal(outcome._tag, "Filed");
  refusedQuoting(probe);
  lacks((await fake.issues())[0]?.body ?? "", P1);
});

test("(24b) a response's draft copying a change record is refused in that response's validation and repaired", async () => {
  const { outcome, probe, fake } = await amend({ steps: [drafted(), response([["A-R1-1", "accepted"]], copying(P3)), response([["A-R1-1", "accepted"]], APPLIED)], reviews: [raised("A-R1-1"), { issues: [] }] }, { own: false, before: codeReviewRecords });
  assert.equal(outcome._tag, "Filed");
  refusedQuoting(probe);
  lacks((await fake.issues())[0]?.body ?? "", P3);
});

test("(24c) an applied decision's draft copying a planner's remedy is refused in the application's validation and repaired", async () => {
  const { outcome, probe, fake } = await amend(
    {
      answers: [{ beside: "1" }],
      config: { maxIdleRounds: 9 },
      steps: [drafted(), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]]), { output: { draft: copying(P2) } }, { output: { draft: APPLIED } }],
      reviews: [raised("A-R1-1"), raised("A-R1-1"), raised("A-R1-1"), { issues: [] }],
    },
    { own: false, before: codeReviewRecords },
  );
  assert.equal(outcome._tag, "Filed");
  refusedQuoting(probe);
  lacks((await fake.issues())[0]?.body ?? "", P2);
});

test("(24d) a standing objection's remedy copying a change record is withheld, the copy absent from the filed body", async () => {
  const quotingRemedy: ReviewStep = { issues: [{ ...issue("A-R1-1"), remedy: `Do it, since ${P3}.` }] };
  const { fake } = await amend(
    { config: { maxIdleRounds: 9 }, steps: [drafted(), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]])], reviews: [quotingRemedy, quotingRemedy, quotingRemedy, { issues: [] }] },
    { own: false, before: codeReviewRecords },
  );
  const body = (await fake.issues())[0]?.body ?? "";
  assert.ok(body.includes(prompts.amendmentPositionWithheld), body);
  lacks(body, P3);
});

test("(24e) a late answer copying a log entry's evidence is withheld, the copy absent from the filed body", async () => {
  const late = lateScript(undefined, `Keep it, since ${P1}.`);
  const r = await amendExit(late.options, { own: false, onProbe: late.onProbe, before: codeReviewRecords });
  assert.ok(r.exit._tag === "Success" && r.exit.value._tag === "Filed", JSON.stringify(r.exit));
  const body = (await r.fake.issues())[0]?.body ?? "";
  assert.ok(body.includes(prompts.amendmentAnswerWithheld), body);
  lacks(body, P1);
});

const requirementsUnreadable = (store: StoreShape): StoreShape => ({ ...store, readRequirementsText: () => Effect.fail(new FileSystemError({ operation: "read", path: "requirements.md", message: "unreadable" })) });

test("(24f) in another project, requirements.md unreadable: Unprotected naming it, nothing opened, unfiled.md written and the line said", async () => {
  const { outcome, probe, fake, conversation } = await amend({ steps: [drafted()], reviews: [{ issues: [] }], store: requirementsUnreadable }, { own: false });
  assert.ok(outcome._tag === "Unprotected" && outcome.unreadable.includes("requirements.md"), JSON.stringify(outcome));
  assert.equal((await fake.opened()).length, 0);
  assert.ok(read(probe.dir, "amendment/unfiled.md").includes("TEST_FIRST_RULE"));
  assert.ok(conversation.includes(prompts.amendmentUnprotectedLine({ _tag: "Saved", path: `plan-review/${TEST_ROOT}/amendment/unfiled.md` }, ["requirements.md"])), conversation);
  assert.equal(filingRecord(probe.dir).outcome, "Unprotected");
});

test("(24g) in Interloq's own repository, requirements.md unreadable changes nothing: the issue is filed", async () => {
  const { outcome } = await amend({ steps: [drafted()], reviews: [{ issues: [] }], store: requirementsUnreadable }, { own: true });
  assert.equal(outcome._tag, "Filed");
});

test("(24h) a draft copying a work-effect difference, a since-previous diff or an in-place diff is refused, repaired, and the copy never filed", async () => {
  for (const phrase of [P4, P5, P6]) {
    const { outcome, probe, fake } = await amend({ steps: [drafted(copying(phrase)), drafted()], reviews: [{ issues: [] }] }, { own: false, before: codeReviewRecords });
    assert.equal(outcome._tag, "Filed", phrase);
    refusedQuoting(probe);
    lacks((await fake.issues())[0]?.body ?? "", phrase);
  }
});

test("(24i) a change record whose read fails: Unprotected naming it, nothing opened", async () => {
  const sinceUnread = (store: StoreShape): StoreShape => ({ ...store, readRecordSources: () => Effect.map(store.readRecordSources(), (rs) => rs.map((r) => (r.path.endsWith("since-previous.diff") ? { ...r, text: null } : r))) });
  const { outcome, fake } = await amend({ steps: [drafted()], reviews: [{ issues: [] }], store: sinceUnread }, { own: false, before: codeReviewRecords });
  assert.ok(outcome._tag === "Unprotected" && outcome.unreadable.includes("work-review-2/since-previous.diff"), JSON.stringify(outcome));
  assert.equal((await fake.opened()).length, 0);
});

test("(24j) a draft copying code that spans three added lines is refused, repaired, and the copy never filed", async () => {
  const { outcome, probe, fake } = await amend({ steps: [drafted(copying(P7)), drafted()], reviews: [{ issues: [] }] }, { own: false, before: codeReviewRecords });
  assert.equal(outcome._tag, "Filed");
  refusedQuoting(probe);
  lacks((await fake.issues())[0]?.body ?? "", P7);
});

// ---- S29: a records-guard halt of an amendment call names the amendment ------------------------------------------------

test("(25) a guarded record changed during the drafting call: DraftFailed, the halted line naming the amendment's call", async () => {
  const { outcome, conversation } = await amend({ steps: [{ ...drafted(), editRecord: { file: "foreign.md", content: "x" } }], reviews: [{ issues: [] }] });
  assert.equal(outcome._tag, "DraftFailed");
  const halted = conversation.split("\n").find((l) => l.startsWith("The amendment of the rule was not completed")) ?? "";
  assert.ok(halted.includes(prompts.guardedCallPhrase("amendment")), halted);
  assert.ok(!halted.includes(prompts.guardedCallPhrase("workResponse")), halted);
});

// ---- S36: the plan's stage titles and step labels are quotation sources -------------------------------------------------

const P8 = "the stage title reconciles every household budget envelope against the monthly statement";
const P9 = "the step label exports each shared expense receipt into the tax summary folder";
/** The run's plan.json: one stage titled P8 of one done step labeled P9, its text holding neither. */
const planRecords = (dir: string) =>
  fs.writeFileSync(
    path.join(dir, "plan.json"),
    JSON.stringify({ version: 2, plan: { stages: [{ number: 1, title: P8, steps: [{ id: "S1", number: 1, label: P9, text: "Write the code.", status: "done" }] }] } }),
  );

test("(26a) the drafting reply copying a stage title is refused, repaired, and the filed body lacks it", async () => {
  const { outcome, probe, fake } = await amend({ steps: [drafted(copying(P8)), drafted()], reviews: [{ issues: [] }] }, { own: false, before: planRecords });
  assert.equal(outcome._tag, "Filed");
  refusedQuoting(probe);
  lacks((await fake.issues())[0]?.body ?? "", P8);
});

test("(26b) a response's draft copying a step label is refused in that response's validation and repaired", async () => {
  const { outcome, probe, fake } = await amend({ steps: [drafted(), response([["A-R1-1", "accepted"]], copying(P9)), response([["A-R1-1", "accepted"]], APPLIED)], reviews: [raised("A-R1-1"), { issues: [] }] }, { own: false, before: planRecords });
  assert.equal(outcome._tag, "Filed");
  refusedQuoting(probe);
  lacks((await fake.issues())[0]?.body ?? "", P9);
});

test("(26c) an applied decision's draft copying a stage title is refused in the application's validation and repaired", async () => {
  const { outcome, probe, fake } = await amend(
    {
      answers: [{ beside: "1" }],
      config: { maxIdleRounds: 9 },
      steps: [drafted(), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]]), { output: { draft: copying(P8) } }, { output: { draft: APPLIED } }],
      reviews: [raised("A-R1-1"), raised("A-R1-1"), raised("A-R1-1"), { issues: [] }],
    },
    { own: false, before: planRecords },
  );
  assert.equal(outcome._tag, "Filed");
  refusedQuoting(probe);
  lacks((await fake.issues())[0]?.body ?? "", P8);
});

const labelRemedy: ReviewStep = { issues: [{ ...issue("A-R1-1"), remedy: `Do it, since ${P9}.` }] };
const standingLabel: TestOptions = { config: { maxIdleRounds: 9 }, steps: [drafted(), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]])], reviews: [labelRemedy, labelRemedy, labelRemedy, { issues: [] }] };

test("(26d) a standing objection's remedy copying a step label is withheld, the copy absent from the filed body", async () => {
  const { fake } = await amend(standingLabel, { own: false, before: planRecords });
  const body = (await fake.issues())[0]?.body ?? "";
  assert.ok(body.includes(prompts.amendmentPositionWithheld), body);
  lacks(body, P9);
});

test("(26e) a late answer copying a stage title is withheld, the copy absent from the filed body", async () => {
  const late = lateScript(undefined, `Keep it, since ${P8}.`);
  const r = await amendExit(late.options, { own: false, onProbe: late.onProbe, before: planRecords });
  assert.ok(r.exit._tag === "Success" && r.exit.value._tag === "Filed", JSON.stringify(r.exit));
  const body = (await r.fake.issues())[0]?.body ?? "";
  assert.ok(body.includes(prompts.amendmentAnswerWithheld), body);
  lacks(body, P8);
});

test("(26f) (26d) with no token: unfiled.md lacks the step label and withholds the position", async () => {
  const { probe } = await amend(standingLabel, { own: false, filing: false, before: planRecords });
  const unfiled = read(probe.dir, "amendment/unfiled.md");
  assert.ok(unfiled.includes(prompts.amendmentPositionWithheld), unfiled);
  lacks(unfiled, P9);
});

test("(26g) (26e) with no token: unfiled.md lacks the stage title and withholds the answer", async () => {
  const late = lateScript(undefined, `Keep it, since ${P8}.`);
  const r = await amendExit(late.options, { own: false, filing: false, onProbe: late.onProbe, before: planRecords });
  const unfiled = read(r.probe.dir, "amendment/unfiled.md");
  assert.ok(unfiled.includes(prompts.amendmentAnswerWithheld), unfiled);
  lacks(unfiled, P8);
});

// ---- S37: every record of the run's code reviews and executions, and reviewer-feedback.md, is a quotation source --------

const P10 = "the in-place correction rewrites the pantry inventory sync into the grocery planner";
const P11 = "the planner's feedback says the recurring bill reminder should move into settings";
const P12 = "the execution summary moved the savings goal tracker beside the monthly budget view";
const P13 = "the report amendment records the receipt scanner timing beside the export queue";
const P14 = "the reviewer feedback file says the allowance calculator needs another household rule";
/** codeReviewRecords' files, and an in-place batch, a response, an execution's report and its amendment, and reviewer-feedback.md, each holding its phrase. */
const runRecords = (dir: string) => {
  codeReviewRecords(dir);
  fs.writeFileSync(path.join(dir, "work-review-2", "in-place-1.json"), JSON.stringify({ version: 2, phase: 2, round: 1, corrections: [{ id: "W2-R1-1", round: 1, outcome: { kind: "records", text: P10 } }] }));
  fs.writeFileSync(path.join(dir, "work-review-2", "cc-1.json"), JSON.stringify({ dispositions: [], self_corrections: [], reviewer_feedback: P11, questions_for_user: [] }));
  fs.mkdirSync(path.join(dir, "execution-2"), { recursive: true });
  fs.writeFileSync(path.join(dir, "execution-2", "result.json"), JSON.stringify({ status: "finished", summary: P12, remainingWork: "", checks: [], testFirst: [] }));
  fs.writeFileSync(path.join(dir, "execution-2", "report-amendment.json"), JSON.stringify({ version: 2, phase: 2, review: 2, amendments: [{ id: "W2-R1-1", round: 1, text: P13 }] }));
  fs.writeFileSync(path.join(dir, "reviewer-feedback.md"), `# Feedback\n\n${P14}.\n`);
};

test("(27a) a draft copying an in-place batch, a response, an execution's report, its amendment or reviewer-feedback.md is refused, repaired, and the copy never filed", async () => {
  for (const phrase of [P10, P11, P12, P13, P14]) {
    const { outcome, probe, fake } = await amend({ steps: [drafted(copying(phrase)), drafted()], reviews: [{ issues: [] }] }, { own: false, before: runRecords });
    assert.equal(outcome._tag, "Filed", phrase);
    refusedQuoting(probe);
    lacks((await fake.issues())[0]?.body ?? "", phrase);
  }
});

test("(27b) a response's draft copying an execution's summary is refused in that response's validation and repaired", async () => {
  const { outcome, probe, fake } = await amend({ steps: [drafted(), response([["A-R1-1", "accepted"]], copying(P12)), response([["A-R1-1", "accepted"]], APPLIED)], reviews: [raised("A-R1-1"), { issues: [] }] }, { own: false, before: runRecords });
  assert.equal(outcome._tag, "Filed");
  refusedQuoting(probe);
  lacks((await fake.issues())[0]?.body ?? "", P12);
});

test("(27c) an applied decision's draft copying a report amendment is refused in the application's validation and repaired", async () => {
  const { outcome, probe, fake } = await amend(
    {
      answers: [{ beside: "1" }],
      config: { maxIdleRounds: 9 },
      steps: [drafted(), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]]), { output: { draft: copying(P13) } }, { output: { draft: APPLIED } }],
      reviews: [raised("A-R1-1"), raised("A-R1-1"), raised("A-R1-1"), { issues: [] }],
    },
    { own: false, before: runRecords },
  );
  assert.equal(outcome._tag, "Filed");
  refusedQuoting(probe);
  lacks((await fake.issues())[0]?.body ?? "", P13);
});

const batchRemedy: ReviewStep = { issues: [{ ...issue("A-R1-1"), remedy: `Do it, since ${P10}.` }] };
const standingBatch: TestOptions = { config: { maxIdleRounds: 9 }, steps: [drafted(), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]])], reviews: [batchRemedy, batchRemedy, batchRemedy, { issues: [] }] };

test("(27d) a standing objection's remedy copying an in-place batch is withheld, the copy absent from the filed body", async () => {
  const { fake } = await amend(standingBatch, { own: false, before: runRecords });
  const body = (await fake.issues())[0]?.body ?? "";
  assert.ok(body.includes(prompts.amendmentPositionWithheld), body);
  lacks(body, P10);
});

test("(27e) a late answer copying reviewer-feedback.md is withheld, the copy absent from the filed body", async () => {
  const late = lateScript(undefined, `Keep it, since ${P14}.`);
  const r = await amendExit(late.options, { own: false, onProbe: late.onProbe, before: runRecords });
  assert.ok(r.exit._tag === "Success" && r.exit.value._tag === "Filed", JSON.stringify(r.exit));
  const body = (await r.fake.issues())[0]?.body ?? "";
  assert.ok(body.includes(prompts.amendmentAnswerWithheld), body);
  lacks(body, P14);
});

test("(27f) (27d) with no token: unfiled.md lacks the batch's copy and withholds the position", async () => {
  const { probe } = await amend(standingBatch, { own: false, filing: false, before: runRecords });
  const unfiled = read(probe.dir, "amendment/unfiled.md");
  assert.ok(unfiled.includes(prompts.amendmentPositionWithheld), unfiled);
  lacks(unfiled, P10);
});

test("(27g) an in-place batch whose read fails: Unprotected naming it, nothing opened", async () => {
  const batchUnread = (store: StoreShape): StoreShape => ({ ...store, readRecordSources: () => Effect.map(store.readRecordSources(), (rs) => rs.map((r) => (r.path.endsWith("in-place-1.json") ? { ...r, text: null } : r))) });
  const { outcome, fake } = await amend({ steps: [drafted()], reviews: [{ issues: [] }], store: batchUnread }, { own: false, before: runRecords });
  assert.ok(outcome._tag === "Unprotected" && outcome.unreadable.includes("work-review-2/in-place-1.json"), JSON.stringify(outcome));
  assert.equal((await fake.opened()).length, 0);
});

// ---- S39: a dispute decided at a boundary is never listed as standing after a Proceed ---------------------------------

test("(28) a dispute decided at a round's boundary and the review then proceeding in that round: the decided dispute is not listed as standing", async () => {
  // D (A-R1-1) is opened in cycle 3 and answered for Codex's position, so cycle 3's boundary records the decision and
  // applies it; the limit's question, opened at cycle 2's end, is answered Proceed only once that application runs, so
  // the boundary after the application ends the review with Proceed in cycle 3, the round of D's last review entry.
  const probe: { current: Probe | null } = { current: null };
  const { outcome, fake } = await amend(
    {
      answers: [{ beside: "p", when: () => waitUntil(() => probe.current !== null && probe.current.planner.prompts.length >= 5, "the application of the decision on A-R1-1") }, { beside: "1" }],
      config: { maxIdleRounds: 9, maxRounds: 2 },
      steps: [drafted(), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]]), { output: { draft: APPLIED }, gate: () => waitUntil(() => probe.current !== null && probe.current.ui.takes.some((t) => t.text === "p"), "the Proceed answer to be taken") }],
      reviews: [raised("A-R1-1"), raised("A-R1-1"), raised("A-R1-1")],
    },
    { onProbe: (p) => void (probe.current = p) },
  );
  assert.equal(outcome._tag, "Filed");
  // The self-check: the decision is in the log after D's last review entry, of the same round, and the review proceeded.
  const entries = (JSON.parse(read(probe.current!.dir, "amendment-log.json")) as { entries: { id: string; source: string; round: number }[] }).entries.filter((e) => e.id === "A-R1-1");
  assert.deepEqual(entries.map((e) => `${e.source} ${e.round}`), ["review 1", "review 2", "review 3", "user 3"]);
  // The tail of the review loop's Proceed line in round 3, which pins that the loop ended with Proceed.
  assert.ok(read(probe.current!.dir, "conversation.md").includes(" after round 3 of Amendment of a rule"), read(probe.current!.dir, "conversation.md"));
  const body = (await fake.issues())[0]?.body ?? "";
  assert.ok(body.includes(prompts.AMENDMENT_UNAGREED), body);
  const unagreed = body.split(prompts.AMENDMENT_UNAGREED)[1] ?? "";
  assert.ok(!unagreed.includes("A-R1-1"), body);
});

// ---- Code review 4 (W4-R1-1-1): ids that quote another project's records -----------------------------------------------

const P15 = "the household ledger rounds every shared expense to the nearest whole cent before splitting";
const quotingIds = { corrections: [{ id: P15, review: 2, cycle: 1, problem: "p", rationale: "r" }, recurring.corrections[1]] } as unknown as RecurringCorrections;
const raisedP15: ReviewStep = { issues: [issue(P15)] };
const p15Script: TestOptions = {
  config: { maxIdleRounds: 9 },
  steps: [drafted(), response([[P15, "rejected"]]), response([[P15, "rejected"]]), response([[P15, "rejected"]])],
  reviews: [raisedP15, raisedP15, raisedP15, { issues: [] }],
};
const p15Settings = { own: false, recurring: quotingIds, before: (dir: string) => fs.writeFileSync(path.join(dir, "requirements.md"), `# Requirements\n\n${P15}.\n`) };
const withheldIds = (text: string) => {
  assert.ok(!text.includes("rounds every shared expense"), text);
  assert.ok(text.includes(prompts.amendmentIdWithheld("correction", 1)), text);
  assert.ok(text.includes(prompts.amendmentIdWithheld("objection", 1)), text);
};

test("(29a) in another project, a correction's and a standing objection's id quoting the records are withheld from the filed body", async () => {
  const { outcome, fake, probe } = await amend(p15Script, p15Settings);
  assert.equal(outcome._tag, "Filed");
  withheldIds((await fake.issues())[0]?.body ?? "");
  assert.ok(read(probe.dir, "amendment-log.json").includes(P15));
});

test("(29b) with no token, unfiled.md withholds the ids quoting the records", async () => {
  const { probe } = await amend(p15Script, { ...p15Settings, filing: false });
  withheldIds(read(probe.dir, "amendment/unfiled.md"));
});

// ---- Code review 4 (W4-R3-9-1): the plan-phase and refinement records are quotation sources; conversation.md is not --

const P16 = "the plan review asked that the shared wallet balance refresh after every transfer";
const P17 = "the first plan moved the debt simplification pass into the nightly settlement job";
const P18 = "the suite log shows the currency rounding test failing on the euro conversion path";
const P19 = "malformed reply naming the recurring split template for roommates";
const P20 = "the developer decided that archived groups keep their balances visible to every member";
const P21 = "the conversation record says the invite link expires after seven quiet days";
const P22 = "npm run test:unit -- --grep 'settle\tup' --households fourteen";
const P23 = "alpha household ledger beta settlement gamma currency delta";
const planPhaseRecords = (dir: string) => {
  fs.writeFileSync(path.join(dir, "issue-log.json"), JSON.stringify({ version: 2, entries: [{ id: "P1-R1-1", problem: P16 }] }));
  fs.mkdirSync(path.join(dir, "planning-1"), { recursive: true });
  fs.writeFileSync(path.join(dir, "planning-1", "cc-0.json"), JSON.stringify({ plan: { stages: [] }, note: P17 }));
  fs.writeFileSync(path.join(dir, "suite-1.log"), `ok 1\n${P18}\n`);
  fs.mkdirSync(path.join(dir, "invalid-replies"), { recursive: true });
  const w = P19.split(" ");
  fs.writeFileSync(path.join(dir, "invalid-replies", "codex-1.json"), `${w.slice(0, 4).join(" ")}\n${w.slice(4).join(" ")}\n`);
  fs.writeFileSync(path.join(dir, "user-decisions.md"), `# Decisions\n\n${P20}.\n`);
  fs.appendFileSync(path.join(dir, "conversation.md"), `\n${P21}.\n`);
  fs.writeFileSync(path.join(dir, "suite-1.json"), JSON.stringify({ version: 2, suite: 1, command: P22, result: "Passed", reported: { _tag: "NotReported" } }));
  fs.writeFileSync(path.join(dir, "suite-1-counts.json"), encodeSuiteLine({ kind: "parts", version: SUITE_LINE_VERSION, names: [P23], at: "2026-12-29T00:00:00.000Z" }) + encodeSuiteLine({ kind: "started", name: P23, at: "2026-12-29T00:00:01.000Z" }));
};

test("(30a) a draft copying a plan review's log, a plan write, a suite log, a malformed reply or user-decisions.md is refused, repaired, and the copy never filed", async () => {
  for (const phrase of [P16, P17, P18, P19, P20]) {
    const { outcome, probe, fake } = await amend({ steps: [drafted(copying(phrase)), drafted()], reviews: [{ issues: [] }] }, { own: false, before: planPhaseRecords });
    assert.equal(outcome._tag, "Filed", phrase);
    refusedQuoting(probe);
    lacks((await fake.issues())[0]?.body ?? "", phrase);
  }
});

test("(30b) a response's draft copying a plan write is refused in that response's validation and repaired", async () => {
  const { outcome, probe, fake } = await amend({ steps: [drafted(), response([["A-R1-1", "accepted"]], copying(P17)), response([["A-R1-1", "accepted"]], APPLIED)], reviews: [raised("A-R1-1"), { issues: [] }] }, { own: false, before: planPhaseRecords });
  assert.equal(outcome._tag, "Filed");
  refusedQuoting(probe);
  lacks((await fake.issues())[0]?.body ?? "", P17);
});

test("(30c) an applied decision's draft copying a suite log is refused in the application's validation and repaired", async () => {
  const { outcome, probe, fake } = await amend(
    {
      answers: [{ beside: "1" }],
      config: { maxIdleRounds: 9 },
      steps: [drafted(), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]]), { output: { draft: copying(P18) } }, { output: { draft: APPLIED } }],
      reviews: [raised("A-R1-1"), raised("A-R1-1"), raised("A-R1-1"), { issues: [] }],
    },
    { own: false, before: planPhaseRecords },
  );
  assert.equal(outcome._tag, "Filed");
  refusedQuoting(probe);
  lacks((await fake.issues())[0]?.body ?? "", P18);
});

const remedyP16: ReviewStep = { issues: [{ ...issue("A-R1-1"), remedy: `Do it, since ${P16}.` }] };
const standingP16: TestOptions = { config: { maxIdleRounds: 9 }, steps: [drafted(), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]])], reviews: [remedyP16, remedyP16, remedyP16, { issues: [] }] };

test("(30d) a standing objection's remedy copying a plan review's log is withheld, the copy absent from the filed body", async () => {
  const { fake } = await amend(standingP16, { own: false, before: planPhaseRecords });
  const body = (await fake.issues())[0]?.body ?? "";
  assert.ok(body.includes(prompts.amendmentPositionWithheld), body);
  lacks(body, P16);
});

test("(30e) a late answer copying user-decisions.md is withheld, the copy absent from the filed body", async () => {
  const late = lateScript(undefined, `Keep it, since ${P20}.`);
  const r = await amendExit(late.options, { own: false, onProbe: late.onProbe, before: planPhaseRecords });
  assert.ok(r.exit._tag === "Success" && r.exit.value._tag === "Filed", JSON.stringify(r.exit));
  const body = (await r.fake.issues())[0]?.body ?? "";
  assert.ok(body.includes(prompts.amendmentAnswerWithheld), body);
  lacks(body, P20);
});

test("(30f) (30d) and (30e) with no token: unfiled.md lacks both copies and withholds the position and the answer", async () => {
  const { probe } = await amend(standingP16, { own: false, filing: false, before: planPhaseRecords });
  const unfiled = read(probe.dir, "amendment/unfiled.md");
  assert.ok(unfiled.includes(prompts.amendmentPositionWithheld), unfiled);
  lacks(unfiled, P16);
  const late = lateScript(undefined, `Keep it, since ${P20}.`);
  const r = await amendExit(late.options, { own: false, filing: false, onProbe: late.onProbe, before: planPhaseRecords });
  const lateUnfiled = read(r.probe.dir, "amendment/unfiled.md");
  assert.ok(lateUnfiled.includes(prompts.amendmentAnswerWithheld), lateUnfiled);
  lacks(lateUnfiled, P20);
});

test("(30g) a suite log or a suite record whose read fails: Unprotected naming it, nothing opened", async () => {
  for (const name of ["suite-1.log", "suite-1.json"]) {
    const unread = (store: StoreShape): StoreShape => ({ ...store, readRecordSources: () => Effect.map(store.readRecordSources(), (rs) => rs.map((r) => (r.path === name ? { ...r, text: null } : r))) });
    const { outcome, fake } = await amend({ steps: [drafted()], reviews: [{ issues: [] }], store: unread }, { own: false, before: planPhaseRecords });
    assert.ok(outcome._tag === "Unprotected" && outcome.unreadable.includes(name), JSON.stringify(outcome));
    assert.equal((await fake.opened()).length, 0);
  }
});

test("(30h) a draft copying conversation.md alone is accepted with no repair turn and filed", async () => {
  const { outcome, probe, fake } = await amend({ steps: [drafted(copying(P21))], reviews: [{ issues: [] }] }, { own: false, before: planPhaseRecords });
  assert.equal(outcome._tag, "Filed");
  assert.ok(!probe.planner.prompts.some((p) => p.includes("quotes the project's records")));
  assert.ok(((await fake.issues())[0]?.body ?? "").includes(P21));
});

test("(30i) a draft copying a suite record's command or a counts file's part name is refused, repaired, and the copy never filed", async () => {
  for (const phrase of [P22.replace("\t", " "), P23]) {
    const { outcome, probe, fake } = await amend({ steps: [drafted({ ...DRAFT, reason: `Because ${phrase} matters.` }), drafted()], reviews: [{ issues: [] }] }, { own: false, before: planPhaseRecords });
    assert.equal(outcome._tag, "Filed", phrase);
    refusedQuoting(probe);
    lacks((await fake.issues())[0]?.body ?? "", phrase);
  }
});

// ---- Code review 4 (W4-R4-7-1): two answers of the same text, under two disputes, each recorded once ------------------

/** D answered `1` during the loop, recorded by a boundary; E answered `1` after the final boundary, by the cleanup. */
const sameTextScript = (cleanupStore?: (s: StoreShape) => StoreShape) => {
  const reached = resolvable();
  let probe: Probe | null = null;
  let gated = false;
  const twice = () => probe !== null && probe.ui.takes.filter((t) => t.text === "1").length >= 2;
  const wrap = (store: StoreShape): StoreShape => ({
    ...store,
    checkpoint: (point) => {
      if (gated || point.subject !== "amendment" || point.round !== 4) return store.checkpoint(point);
      gated = true;
      reached.resolve();
      return Effect.andThen(Effect.promise(() => waitUntil(twice, "E's answer to be taken")), store.checkpoint(point));
    },
  });
  const options: TestOptions = {
    answers: [{ beside: "1" }, { beside: "1", when: () => reached.promise }],
    config: { maxIdleRounds: 9 },
    store: (s) => wrap(cleanupStore === undefined ? s : cleanupStore(s)),
    steps: [drafted(), rejectBoth(), rejectBoth(), rejectBoth(), { output: { draft: APPLIED } }],
    reviews: [both, both, both, { issues: [] }],
  };
  return { options, onProbe: (p: Probe) => void (probe = p) };
};
const assertEachOnce = (r: Readonly<{ probe: Probe }>) => {
  const decisions = read(r.probe.dir, "user-decisions.md");
  const blocks = decisions.split("\n\n").filter((b) => b.startsWith("Subject: "));
  const blockOf = (id: string) => blocks.filter((b) => b.startsWith(`Subject: issue ${id},`));
  assert.equal(blockOf("A-R1-1").length, 1, decisions);
  assert.equal(blockOf("A-R1-2").length, 1, decisions);
  assert.ok(!blockOf("A-R1-1")[0]!.includes(prompts.AMENDMENT_ANSWER_NOT_APPLIED), decisions);
  assert.ok(blockOf("A-R1-2")[0]!.includes(prompts.AMENDMENT_ANSWER_NOT_APPLIED), decisions);
  const conversation = read(r.probe.dir, "conversation.md");
  const linesOf = (id: string) => conversation.split("\n").filter((l) => l.startsWith(`**User decision** on issue ${id},`));
  assert.equal(linesOf("A-R1-1").length, 1, conversation);
  assert.equal(linesOf("A-R1-2").length, 1, conversation);
  assert.ok(!linesOf("A-R1-1")[0]!.includes(prompts.AMENDMENT_ANSWER_NOT_APPLIED) && linesOf("A-R1-2")[0]!.includes(prompts.AMENDMENT_ANSWER_NOT_APPLIED), conversation);
  const log = JSON.parse(read(r.probe.dir, "amendment-log.json")) as { entries: { id: string; source: string }[] };
  for (const id of ["A-R1-1", "A-R1-2"]) assert.equal(log.entries.filter((e) => e.source === "user" && e.id === id).length, 1, JSON.stringify(log.entries));
};

test("(31a) two disputes both answered 1, one at a boundary and one after the loop: each recorded once under its own id", async () => {
  const s = sameTextScript();
  const r = await amendExit(s.options, { onProbe: s.onProbe });
  assert.ok(r.exit._tag === "Success", JSON.stringify(r.exit));
  assertEachOnce(r);
});

test("(31b) as (31a), Stop task while the cleanup's first write of E is held, then released: each recorded once under its own id", async () => {
  const held = resolvable();
  const release = resolvable();
  let done = false;
  let reached = false;
  void held.promise.then(() => (reached = true));
  const holdE = (store: StoreShape): StoreShape => ({
    ...store,
    appendDecisionRecord: (event) =>
      done || !event.decision.includes(prompts.AMENDMENT_ANSWER_NOT_APPLIED)
        ? store.appendDecisionRecord(event)
        : Effect.andThen(Effect.sync(() => { done = true; held.resolve(); }), Effect.andThen(Effect.promise(() => release.promise), store.appendDecisionRecord(event))),
  });
  const s = sameTextScript(holdE);
  const r = await amendExit(s.options, { onProbe: s.onProbe, interruptWhen: () => reached, onInterrupt: release.resolve });
  assert.ok(reached, "the cleanup's write of E was held");
  assert.equal(r.exit._tag, "Failure");
  assertEachOnce(r);
});

// ---- S56: one quotation index for the amendment's review -----------------------------------------------------------

const P24 = "the household budget forecast must carry every pending reimbursement forward";

test("(32) one quotation index serves the drafting call, a response and an applied decision, each copy refused and repaired", async () => {
  let built = 0;
  const counting = (sources: readonly string[]): Quoter => {
    built++;
    return quoterOf(sources);
  };
  const { outcome, probe, fake } = await amend(
    {
      answers: [{ beside: "1" }],
      config: { maxIdleRounds: 9 },
      steps: [
        drafted(copying(P24)), drafted(),
        response([["A-R1-1", "rejected"]], copying(P24)), response([["A-R1-1", "rejected"]]),
        response([["A-R1-1", "rejected"]]), response([["A-R1-1", "rejected"]]),
        { output: { draft: copying(P24) } }, { output: { draft: APPLIED } },
      ],
      reviews: [raised("A-R1-1"), raised("A-R1-1"), raised("A-R1-1"), { issues: [] }],
    },
    { own: false, buildQuoter: counting, before: (dir) => fs.writeFileSync(path.join(dir, "requirements.md"), `# Requirements\n\n${P24}.\n`) },
  );
  assert.equal(outcome._tag, "Filed");
  assert.equal(probe.planner.prompts.filter((p) => p.includes("quotes the project's records")).length, 3, probe.planner.prompts.join("\n----\n"));
  lacks((await fake.issues())[0]?.body ?? "", P24);
  assert.equal(built, 1);
});
