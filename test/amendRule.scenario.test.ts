// Issue #296: the phase that drafts, reviews and files an amendment of a rule that failed, over testLayer with scripted
// agents and the fake filing; every outcome said and written, and nothing the phase does fails the run.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect, type Layer, Option } from "effect";
import { amendmentKeyIn, amendmentKeyOf, type RecurringCorrections } from "../src/amendment.ts";
import { amendFailedRule, type AmendmentOutcome } from "../src/amendRule.ts";
import { FileSystemError, TrackerUnreachable } from "../src/errors.ts";
import * as prompts from "../src/prompts.ts";
import type * as S from "../src/schema.ts";
import { type Services, Store, type StoreShape } from "../src/services.ts";
import { makeFakeRuleIssues, type FakeRuleIssues } from "./fakeRuleIssues.ts";
import { issue, type PlanningStep, respond, type ReviewStep, TEST_ROOT, tempRepo, type TestOptions, testLayer } from "./helpers.ts";

const recurring: RecurringCorrections = { corrections: [{ id: "W2-R1-1", review: 2, cycle: 1, problem: "the step's report lacks a fact", rationale: "accepted" }, { id: "W3-R1-1", review: 3, cycle: 1, problem: "again", rationale: "accepted" }] };
const DRAFT: S.AmendmentDraft = { rule: { kind: "existing", name: "TEST_FIRST_RULE", amended_wording: "Amended." }, reason: "It let the case through.", decided_behaviors: ["behavior 4"] };
const drafted = (draft: S.AmendmentDraft = DRAFT): PlanningStep => ({ output: { draft } });
const response = (dispositions: Parameters<typeof respond>[0], draft: S.AmendmentDraft = DRAFT): PlanningStep => ({ output: { ...respond(dispositions), draft } });
const raised = (id: string): ReviewStep => ({ issues: [issue(id, "The rule would not have prevented it.")] });

type Run = Readonly<{ outcome: AmendmentOutcome; probe: ReturnType<typeof testLayer>["probe"]; fake: FakeRuleIssues; conversation: string }>;
const amend = async (options: TestOptions, settings: Readonly<{ own?: boolean; filing?: boolean; before?: (dir: string) => void; fake?: FakeRuleIssues }> = {}): Promise<Run> => {
  const fake = settings.fake ?? makeFakeRuleIssues();
  const { layer, probe } = testLayer(tempRepo(), options);
  const outcome = await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* Store;
      yield* store.init("task");
      settings.before?.(probe.dir);
      return yield* amendFailedRule({ recurring, root: TEST_ROOT, interloqRoot: "/opt/interloq", own: settings.own ?? true }, settings.filing === false ? Option.none() : Option.some(fake.shape));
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
  const { outcome, probe } = await amend({ steps: [drafted()], reviews: [{ issues: [] }], store: failing(() => false, "saveAmendmentFiling") });
  assert.equal(outcome._tag, "Filed");
  assert.ok(probe.ui.said.some((s) => s.includes("filed as issue #") && s.includes(prompts.amendmentRecordFailedNote)));
});

test("(13) the phase's own lines failing to be written still draft, review and file one issue, each line said", async () => {
  const own = [prompts.amendmentDraftingLine, "The amendment of the rule is filed"];
  const { outcome, probe, fake } = await amend({ steps: [drafted()], reviews: [{ issues: [] }], store: (s) => failing((t) => own.some((o) => t.startsWith(o)), "converse")(failing(() => false, "saveAmendmentFiling")(s)) });
  assert.equal(outcome._tag, "Filed");
  assert.equal((await fake.issues()).length, 1);
  assert.ok(probe.ui.said.includes(prompts.amendmentDraftingLine));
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
