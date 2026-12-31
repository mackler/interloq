import assert from "node:assert/strict";
import { test } from "node:test";
import { Result } from "effect";
import * as K from "../src/keptCorrections.ts";
import { keptCorrectionsRepairPrompt } from "../src/prompts.ts";
import type { IssueId, LogEntry } from "../src/schema.ts";
import type * as S from "../src/schema.ts";
import { LONG_CLOSEST_RUN, LONG_FAR_PASSAGE, LONG_FIELD, CLOSEST_TEXT_CPU_LIMIT_MS, RECORDED_PASSAGE_CPU_LIMIT_MS, measured } from "./longPassageFixture.ts";

const id = (s: string) => s as IssueId;
const review = (i: string, action: "accepted" | "partially_accepted" | "rejected", kept: string[], extra: Partial<LogEntry> = {}): LogEntry =>
  ({ id: id(i), phase: 1, round: 1, source: "review", severity: "major", location: "l", problem: "p", evidence: "e", action, rationale: "r", duplicate_of: null, reverses: null, reviewer_position: null, planner_position: null, resolution: null, investigations: [], superseded: false, file_change: null, task_dispute: false, work_effects: null, kept_passages: kept, ...extra }) as LogEntry;
const self = (i: string, kept: string[]): LogEntry => ({ id: id(i), phase: 1, round: 2, source: "self_correction", problem: "p", action: "plan_error", rationale: "r", superseded: false, file_change: null, kept_passages: kept, planner_position: null, resolution: null, investigations: [] });
const disp = (i: string, action: "accepted" | "partially_accepted" | "rejected", reverses: string | null = null) => ({ id: id(i), action, reverses: reverses === null ? null : id(reverses) });
const base: K.KeptCorrectionsInput = { baseline: [], restatable: new Set(), dispositions: [], entries: [], texts: [] };
const kinds = (input: K.KeptCorrectionsInput) => K.keptCorrectionProblems(input).map((p) => [p.kind, p.id, p.passage]);

test("the baseline: current entries of the loop's phase with passages, review and self-correction alike", () => {
  const log = [review("A", "accepted", ["retry twice"]), review("B", "accepted", []), review("C", "accepted", ["gone"], { superseded: true }), review("D", "accepted", ["other phase"], { phase: 2 }), self("E", ["kept on"])];
  assert.deepEqual(K.keptBaselineOf(log, 1), [{ id: "A", passages: ["retry twice"] }, { id: "E", passages: ["kept on"] }]);
  assert.deepEqual([...K.restatable(log, 1)].sort(), ["A", "B", "E"]);
  assert.deepEqual([...K.restatable([review("R", "rejected", [])], 1)], []);
});

test("every problem kind, sorted by kind then id", () => {
  assert.deepEqual(kinds({ ...base, dispositions: [disp("B", "accepted"), disp("A", "partially_accepted")] }), [["entryMissing", "A", ""], ["entryMissing", "B", ""]]);
  assert.deepEqual(kinds({ ...base, dispositions: [disp("A", "accepted")], entries: [{ id: "A", passages: [] }, { id: "A", passages: [] }] }), [["entryDuplicate", "A", ""]]);
  assert.deepEqual(kinds({ ...base, dispositions: [disp("A", "rejected")], entries: [{ id: "A", passages: [] }] }), [["entryNotAccepted", "A", ""]]);
  assert.deepEqual(kinds({ ...base, dispositions: [disp("A", "accepted")], entries: [{ id: "A", passages: ["  "] }] }), [["passageBlank", "A", ""]]);
  assert.deepEqual(kinds({ ...base, dispositions: [disp("A", "accepted")], entries: [{ id: "A", passages: ["absent"] }], texts: ["present"] }), [["passageNotInReply", "A", "absent"]]);
  assert.deepEqual(kinds({ ...base, baseline: [{ id: "A", passages: ["retry twice", "kept"] }], texts: ["kept here"] }), [["correctionMissing", "A", "retry twice"]]);
  assert.deepEqual(kinds({ ...base, baseline: [{ id: "Z", passages: ["x"] }], dispositions: [disp("B", "accepted")] }), [["entryMissing", "B", ""], ["correctionMissing", "Z", "x"]]);
});

test("a validated reversal and a restatement exempt a dropped passage; a reverses of null does not", () => {
  const baseline = [{ id: "A", passages: ["retry twice"] }];
  assert.deepEqual(kinds({ ...base, baseline, dispositions: [disp("B", "rejected", "A")], texts: ["no"] }), []);
  assert.deepEqual(kinds({ ...base, baseline, restatable: new Set(["A"]), entries: [{ id: "A", passages: ["make two retry attempts"] }], texts: ["we make two retry attempts"] }), []);
  // validateRound leaves a self-reference as null, and only a non-null reverses pauses (P1-R1-2).
  assert.deepEqual(kinds({ ...base, baseline, dispositions: [disp("A", "rejected", null)], texts: ["no"] }), [["correctionMissing", "A", "retry twice"]]);
  // A restatement whose passage is not in the reply is reported as such.
  assert.deepEqual(kinds({ ...base, baseline, restatable: new Set(["A"]), entries: [{ id: "A", passages: ["missing"] }], texts: ["no"] }), [["passageNotInReply", "A", "missing"]]);
  // An id re-raised and rejected may restate the correction it already carries.
  assert.deepEqual(kinds({ ...base, baseline, restatable: new Set(["A"]), dispositions: [disp("A", "rejected")], entries: [{ id: "A", passages: ["retry twice"] }], texts: ["retry  twice"] }), []);
  // An empty list of passages is valid: a correction that only removed text.
  assert.deepEqual(kinds({ ...base, dispositions: [disp("A", "accepted")], entries: [{ id: "A", passages: [] }] }), []);
});

test("a passage reflowed in its whitespace stands; one across two fields does not", () => {
  assert.equal(K.occursInTexts("retry   twice\nthen stop", ["We retry twice then  stop."]), true);
  assert.equal(K.occursInTexts("retry twice then stop", ["We retry twice", "then stop."]), false);
});

const pieces = (text: string): S.Piece[] => [{ text, ref: "", code: false }];
const para = (text: string): S.Block[] => [{ kind: "paragraph", pieces: pieces(text) }];
const option = (label: string, description: string) => ({ label: pieces(label), description: pieces(description), figure: null });

test("each subject's texts carry its fields", () => {
  const plan: S.Plan = { stages: [{ number: 1, title: "Stage one", steps: [{ id: "S1", number: 1, label: "Step label", text: "The step retries twice." }] }] };
  assert.equal(K.occursInTexts("retries twice", K.planTexts(plan)), true);
  assert.equal(K.occursInTexts("Stage one", K.planTexts(plan)), true);
  const question: S.QuestionEntry = { id: "Q1", context: para("The cache lives in memory."), history: [], question: pieces("Which store?"), reason: para("r"), proposed_answers: [option("Disk", "d")], default_answer: "Disk", skip_if: null };
  assert.equal(K.occursInTexts("cache lives in memory", K.questionListTexts([question])), true);
  const term: S.TermsEntry = { id: "Q1", explanations: [{ id: "t1", term: "cache", senses: ["a copy kept close at hand"] }], context: [], history: [], question: pieces("Which store?"), reason: [], proposed_answers: [] };
  assert.equal(K.occursInTexts("a copy kept close", K.termsTexts([term])), true);
  const el = (text: string, counterarguments: S.Argument[] = []) => ({ text, counterarguments });
  const entry = { id: "E1", title: "Faster", comparative_condition: el("c"), starting_cause: el("s", [{ id: "a1", text: "counter", equivalent_to: "", replies: [{ id: "a2", text: "a nested defense", equivalent_to: "", replies: [] }] }]), intermediate_steps: el("i"), threshold: el("t"), effect_on_persons: el("e"), reason_the_effect_matters: el("r"), extent: { per_person: el("p"), persons_affected: el("pa"), likelihood: el("l"), timing: el("ti") } };
  const analysis: S.DecisionAnalysis = { decision: "d", columns: [{ kind: "argued", option: "A", advantages: [entry], disadvantages: [] }, { kind: "unclear", option: "B", unclear: "B could mean two things" }], recommendation: { option: "A", reason: "because it is faster" } };
  for (const passage of ["a nested defense", "B could mean two things", "because it is faster", "Faster", "ti"]) assert.equal(K.occursInTexts(passage, K.analysisTexts(analysis)), true, passage);
});

test("the validation fails with CorrectionDropped and the repair prompt of its problems", () => {
  const validation = K.keptCorrectionsValidation<{ text: string }>({ baseline: [{ id: "A", passages: ["retry twice"] }], restatable: new Set(), dispositionsOf: () => [] }, (r) => [r.text], () => [], (r) => r);
  const failed = validation({ text: "nothing" });
  assert.ok(Result.isFailure(failed));
  assert.equal(failed.failure.error._tag, "CorrectionDropped");
  assert.equal(failed.failure.repair, keptCorrectionsRepairPrompt([{ kind: "correctionMissing", id: "A", passage: "retry twice" }], ["nothing"]));
  assert.ok(Result.isSuccess(validation({ text: "we retry twice" })));
});

// Code review 1 of issue #286 (W1-R1-1): the validation over a large document returns its failure, never throws.
test("over a large document the validation fails with CorrectionDropped and names the closest run, for both problems", () => {
  const ws = (count: number): string[] => Array.from({ length: count }, (_, i) => `w${i}`);
  // Issue #297: "freshly", not "fresh", so that the passage lies beyond its allowance of character edits (nearPassage of
  // src/nearPassage.ts finds w29 five edits from "fresh", within the allowance of a 111-character passage).
  const big = [...ws(29), "freshly"].join(" ");
  const field = Array.from({ length: 5000 }, (_, i) => `w${i % 30}`).join(" ");
  const xs = "x ".repeat(7000);
  const missing = K.keptCorrectionsValidation<{ text: string }>({ baseline: [{ id: "A", passages: [big] }], restatable: new Set(), dispositionsOf: () => [] }, (r) => [r.text], () => [], (r) => r);
  const notInReply = K.keptCorrectionsValidation<{ text: string }>({ baseline: [], restatable: new Set(), dispositionsOf: () => [disp("A", "accepted")] }, (r) => [r.text], () => [{ id: "A", passages: [big] }], (r) => r);
  for (const [name, validation] of [["correctionMissing", missing], ["passageNotInReply", notInReply]] as const) {
    for (const [text, expected] of [[field, JSON.stringify(ws(29).join(" "))], [xs, "no text of the file resembles it"]] as const) {
      let r!: ReturnType<typeof validation>;
      assert.doesNotThrow(() => { r = validation({ text }); }, name);
      assert.ok(Result.isFailure(r), name);
      assert.equal(r.failure.error._tag, "CorrectionDropped");
      assert.equal(r.failure.budget, "keptCorrections");
      assert.ok(r.failure.repair.includes(expected), `${name}: ${expected.slice(0, 20)}`);
    }
  }
});

// Code review 1 of the run of 20 Dec 2026 of issue #267 (W1-R1-1): the repair prompt over a long text and a long
// dropped passage is built in bounded time.
test("the validation over a long text with a dropped long passage builds its repair prompt within its bound of processor time", () => {
  const validation = K.keptCorrectionsValidation<{ text: string }>({ baseline: [{ id: "A", passages: [LONG_FAR_PASSAGE] }], restatable: new Set(), dispositionsOf: () => [] }, (r) => [r.text], () => [], (r) => r);
  // W2-R1-5-1: a warm validation, the least of five calls after one warm-up; W3-R1-22-5: the first measured call asserted.
  const { first: r, leastMs } = measured(() => validation({ text: LONG_FIELD }), 5);
  assert.ok(Result.isFailure(r));
  assert.equal(r.failure.error._tag, "CorrectionDropped");
  assert.equal(r.failure.budget, "keptCorrections");
  assert.ok(r.failure.repair.includes(JSON.stringify(LONG_CLOSEST_RUN)));
  assert.ok(leastMs < CLOSEST_TEXT_CPU_LIMIT_MS, `the validation took ${Math.round(leastMs)} ms`);
});

// Issue #297: a named passage near the file's text is taken from the file; a recorded one gets no tolerance.
const STEP = "The call is retried twice with a backoff of five seconds between the tries.";
const NEAR = STEP.replace("backoff", "backof");

test("keptCorrectionsOutcome takes a near named passage from the file and reports no problem", () => {
  const outcome = K.keptCorrectionsOutcome({ ...base, dispositions: [disp("A", "accepted")], entries: [{ id: "A", passages: ["kept", NEAR] }], texts: ["kept", STEP] });
  assert.deepEqual(outcome.problems, []);
  assert.deepEqual(outcome.entries, [{ id: "A", passages: ["kept", STEP] }]);
  assert.deepEqual(outcome.replacements, [{ kind: "named", id: "A", named: NEAR, kept: STEP, edits: 1 }]);
});

test("keptCorrectionsOutcome still refuses a named passage beyond its allowance", () => {
  const far = "The token is loaded from a file on the disk every time.";
  assert.deepEqual(K.keptCorrectionsOutcome({ ...base, dispositions: [disp("A", "accepted")], entries: [{ id: "A", passages: [far] }], texts: [STEP] }).problems.map((p) => p.kind), ["passageNotInReply"]);
});

// Issue #308: a passage recorded earlier in the loop that the reply's file holds within its allowance is kept too, its
// correction restated with the file's text.
test("keptCorrectionsOutcome takes a near recorded passage from the file and restates its correction", () => {
  const outcome = K.keptCorrectionsOutcome({ ...base, baseline: [{ id: "A", passages: [STEP] }], texts: [NEAR] });
  assert.deepEqual(outcome.problems, []);
  assert.deepEqual(outcome.entries, [{ id: "A", passages: [NEAR] }]);
  assert.deepEqual(outcome.replacements, [{ kind: "recorded", id: "A", recorded: STEP, kept: NEAR, edits: 1 }]);
});

test("a restatement keeps every recorded passage of its correction in order, an exact one unchanged", () => {
  const outcome = K.keptCorrectionsOutcome({ ...base, baseline: [{ id: "A", passages: ["kept", STEP] }], texts: ["kept", NEAR] });
  assert.deepEqual(outcome.problems, []);
  assert.deepEqual(outcome.entries, [{ id: "A", passages: ["kept", NEAR] }]);
});

test("the restatements follow the reply's own entries", () => {
  const outcome = K.keptCorrectionsOutcome({ ...base, baseline: [{ id: "A", passages: [STEP] }], dispositions: [disp("B", "accepted")], entries: [{ id: "B", passages: ["kept"] }], texts: ["kept", NEAR] });
  assert.deepEqual(outcome.problems, []);
  assert.deepEqual(outcome.entries, [{ id: "B", passages: ["kept"] }, { id: "A", passages: [NEAR] }]);
});

test("a recorded passage under 20 characters, or beyond its allowance, is still refused with no entry added", () => {
  const short = K.keptCorrectionsOutcome({ ...base, baseline: [{ id: "A", passages: ["retry it twice"] }], texts: ["retry it twica"] });
  assert.deepEqual([short.problems.map((p) => p.kind), short.entries], [["correctionMissing"], []]);
  const far = K.keptCorrectionsOutcome({ ...base, baseline: [{ id: "A", passages: ["The token is loaded from a file on the disk every time."] }], texts: [STEP] });
  assert.deepEqual([far.problems.map((p) => p.kind), far.entries], [["correctionMissing"], []]);
});

test("a near recorded correction that is reversed or named gets no restatement", () => {
  const reversed = K.keptCorrectionsOutcome({ ...base, baseline: [{ id: "A", passages: [STEP] }], dispositions: [disp("B", "rejected", "A")], texts: [NEAR] });
  assert.deepEqual([reversed.entries, reversed.replacements], [[], []]);
  const named = K.keptCorrectionsOutcome({ ...base, baseline: [{ id: "A", passages: [STEP] }], restatable: new Set(["A"]), entries: [{ id: "A", passages: [NEAR] }], texts: [NEAR] });
  assert.deepEqual([named.problems, named.entries, named.replacements], [[], [{ id: "A", passages: [NEAR] }], []]);
});

test("a 250-character recorded passage one edit off in a field of 200,000 characters is kept within its bound", () => {
  const words = Array.from({ length: 40000 }, (_, i) => `w${(i * 7919) % 10007}`);
  const field = words.join(" ").slice(0, 200000);
  const start = field.indexOf(" ", 100000) + 1;
  const exact = field.slice(start, start + 250).trimEnd();
  const passage = exact.slice(0, 120) + exact.slice(121);
  const { first, leastMs } = measured(() => K.keptCorrectionsOutcome({ ...base, baseline: [{ id: "A", passages: [passage] }], texts: [field] }), 5);
  assert.deepEqual(first.problems, []);
  assert.deepEqual(first.replacements.map((r) => [r.kind, r.edits]), [["recorded", 1]]);
  assert.ok(leastMs < RECORDED_PASSAGE_CPU_LIMIT_MS, `${leastMs} ms`);
});

test("keptCorrectionsOutcome leaves exact entries as they are", () => {
  const entries = [{ id: "A", passages: [STEP] }];
  const outcome = K.keptCorrectionsOutcome({ ...base, dispositions: [disp("A", "accepted")], entries, texts: [STEP] });
  assert.deepEqual([outcome.problems, outcome.entries, outcome.replacements], [[], entries, []]);
});
