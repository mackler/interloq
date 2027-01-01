import assert from "node:assert/strict";
import { test } from "node:test";
import { Result } from "effect";
import * as K from "../src/keptCorrections.ts";
import { nearPassage } from "../src/nearPassage.ts";
import { appendUserDecision } from "../src/issueLog.ts";
import { keptCorrectionsRepairPrompt, passageReplacedNote } from "../src/prompts.ts";
import type { IssueId, LogEntry } from "../src/schema.ts";
import type * as S from "../src/schema.ts";
import { LONG_CLOSEST_RUN, LONG_FAR_PASSAGE, LONG_FIELD, CLOSEST_TEXT_CPU_LIMIT_MS, RECORDED_PASSAGE_CPU_LIMIT_MS, measured } from "./longPassageFixture.ts";

const id = (s: string) => s as IssueId;
const review = (i: string, action: "accepted" | "partially_accepted" | "rejected", kept: string[], extra: Partial<LogEntry> = {}): LogEntry =>
  ({ id: id(i), phase: 1, round: 1, source: "review", severity: "major", location: "l", problem: "p", evidence: "e", action, rationale: "r", duplicate_of: null, reverses: null, reviewer_position: null, planner_position: null, resolution: null, investigations: [], superseded: false, file_change: null, task_dispute: false, work_effects: null, kept_passages: kept, ...extra }) as LogEntry;
const self = (i: string, kept: string[]): LogEntry => ({ id: id(i), phase: 1, round: 2, source: "self_correction", problem: "p", action: "plan_error", rationale: "r", superseded: false, file_change: null, kept_passages: kept, planner_position: null, resolution: null, investigations: [] });
const disp = (i: string, action: "accepted" | "partially_accepted" | "rejected", reverses: string | null = null) => ({ id: id(i), action, reverses: reverses === null ? null : id(reverses) });
const base: K.KeptCorrectionsInput = { baseline: [], restatable: new Set(), dispositions: [], entries: [], texts: [] };
// Issue #297: a passage one character edit from the file's text.
const STEP = "The call is retried twice with a backoff of five seconds between the tries.";
const NEAR = STEP.replace("backoff", "backof");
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

// Issue #309: the check's failure carries its problems, its repair and the value accepted once its budget is spent.
type Reply = { text: string; entries: readonly S.CorrectionPassages[] };
const replyCheck = (setup: K.KeptCorrectionsSetup<Reply>) => K.keptCorrectionsValidation<Reply>(setup, (r) => [r.text], (r) => r.entries, (r, entries) => ({ ...r, entries }));

test("the validation fails with its problems, the repair prompt and the reply accepted with the fallback", () => {
  const setup = { baseline: [{ id: "A", passages: ["retry twice"] }], restatable: new Set(["A"]), dispositionsOf: () => [] };
  const failed = replyCheck(setup)({ text: "nothing", entries: [] });
  assert.ok(Result.isFailure(failed));
  assert.equal(failed.failure.budget, "keptCorrections");
  if (failed.failure.budget !== "keptCorrections") return;
  const problems = [{ kind: "correctionMissing" as const, id: "A", passage: "retry twice" }];
  assert.deepEqual(failed.failure.problems, problems);
  assert.equal(failed.failure.repair, keptCorrectionsRepairPrompt(problems, ["nothing"]));
  const outcome = K.keptCorrectionsOutcome({ baseline: setup.baseline, restatable: setup.restatable, dispositions: [], entries: [], texts: ["nothing"] });
  assert.deepEqual(failed.failure.accept, { value: { text: "nothing", entries: outcome.fallback }, notes: [] });
  // A near named passage kept in the fallback brings its replacement's note.
  const near = replyCheck({ baseline: [{ id: "A", passages: ["retry twice"] }], restatable: new Set(["A"]), dispositionsOf: () => [disp("B", "accepted")] })({ text: STEP, entries: [{ id: "B", passages: [NEAR] }] });
  assert.ok(Result.isFailure(near) && near.failure.budget === "keptCorrections");
  if (Result.isFailure(near) && near.failure.budget === "keptCorrections") {
    assert.deepEqual(near.failure.accept.value.entries, [{ id: "B", passages: [STEP] }, { id: "A", passages: [] }]);
    assert.deepEqual(near.failure.accept.notes, [passageReplacedNote({ kind: "named", id: "B", named: NEAR, kept: STEP, edits: 1 })]);
  }
  const validation = K.keptCorrectionsValidation<{ text: string }>({ baseline: [{ id: "A", passages: ["retry twice"] }], restatable: new Set(), dispositionsOf: () => [] }, (r) => [r.text], () => [], (r) => r);
  assert.ok(Result.isSuccess(validation({ text: "we retry twice" })));
});

// Code review 1 of issue #286 (W1-R1-1): the validation over a large document returns its failure, never throws.
test("over a large document the validation fails with its problems and names the closest run, for both problems", () => {
  const ws = (count: number): string[] => Array.from({ length: count }, (_, i) => `w${i}`);
  // Issue #297: "freshly", not "fresh", so that the passage lies beyond its allowance of character edits (nearPassage of
  // src/nearPassage.ts finds w29 five edits from "fresh", within the allowance of a 111-character passage).
  const big = [...ws(29), "freshly"].join(" ");
  const field = Array.from({ length: 5000 }, (_, i) => `w${i % 30}`).join(" ");
  const xs = "x ".repeat(7000);
  // Code review 1 of issue #309 (W1-R1-1-2): functional adapters over the reply, so a wrong accepted value shows.
  const missingSetup = { baseline: [{ id: "A", passages: [big] }], restatable: new Set<string>(), dispositionsOf: () => [] };
  const notInReplySetup = { baseline: [], restatable: new Set<string>(), dispositionsOf: () => [disp("A", "accepted")] };
  const cases = [
    ["correctionMissing", missingSetup, [] as readonly S.CorrectionPassages[]],
    ["passageNotInReply", notInReplySetup, [{ id: "A", passages: [big] }]],
  ] as const;
  for (const [name, setup, entries] of cases) {
    const validation = replyCheck(setup);
    for (const [text, expected] of [[field, JSON.stringify(ws(29).join(" "))], [xs, "no text of the file resembles it"]] as const) {
      let r!: ReturnType<typeof validation>;
      assert.doesNotThrow(() => { r = validation({ text, entries }); }, name);
      assert.ok(Result.isFailure(r), name);
      assert.equal(r.failure.budget, "keptCorrections");
      assert.ok(r.failure.budget === "keptCorrections" && r.failure.problems.map((p) => [p.kind, p.id]).join() === [name, "A"].join(), name);
      assert.ok(r.failure.repair.includes(expected), `${name}: ${expected.slice(0, 20)}`);
      if (r.failure.budget !== "keptCorrections") continue;
      const outcome = K.keptCorrectionsOutcome({ baseline: setup.baseline, restatable: setup.restatable, dispositions: setup.dispositionsOf(), entries, texts: [text] });
      assert.deepEqual(r.failure.accept.value.entries, outcome.fallback, name);
      assert.deepEqual(r.failure.accept.notes, outcome.fallbackReplacements.map(passageReplacedNote), name);
    }
  }
});

// Code review 1 of the run of 20 Dec 2026 of issue #267 (W1-R1-1): the repair prompt over a long text and a long
// dropped passage is built in bounded time.
test("the validation over a long text with a dropped long passage builds its repair prompt within its bound of processor time", () => {
  const setup = { baseline: [{ id: "A", passages: [LONG_FAR_PASSAGE] }], restatable: new Set<string>(), dispositionsOf: () => [] };
  const validation = replyCheck(setup);
  // W2-R1-5-1: a warm validation, the least of five calls after one warm-up; W3-R1-22-5: the first measured call asserted.
  const { first: r, leastMs } = measured(() => validation({ text: LONG_FIELD, entries: [] }), 5);
  assert.ok(Result.isFailure(r));
  assert.equal(r.failure.budget, "keptCorrections");
  assert.ok(r.failure.budget === "keptCorrections" && r.failure.problems.map((p) => p.kind).join() === "correctionMissing");
  assert.ok(r.failure.repair.includes(JSON.stringify(LONG_CLOSEST_RUN)));
  assert.ok(leastMs < CLOSEST_TEXT_CPU_LIMIT_MS, `the validation took ${Math.round(leastMs)} ms`);
  // Code review 1 of issue #309 (W1-R1-1-2): the value accepted, its reference computed outside the timed interval.
  if (r.failure.budget !== "keptCorrections") return;
  const outcome = K.keptCorrectionsOutcome({ baseline: setup.baseline, restatable: setup.restatable, dispositions: [], entries: [], texts: [LONG_FIELD] });
  assert.deepEqual(r.failure.accept.value.entries, outcome.fallback);
  assert.deepEqual(r.failure.accept.notes, outcome.fallbackReplacements.map(passageReplacedNote));
});

// Issue #297: a named passage near the file's text is taken from the file; a recorded one gets no tolerance.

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

// Issue #309: the correction passages a reply is accepted with once its problems remain after the repair turn.
test("(i) fallback: a recorded passage missing gives its correction no passage", () => {
  assert.deepEqual(K.keptCorrectionsOutcome({ ...base, baseline: [{ id: "A", passages: ["retry twice"] }], texts: ["nothing"] }).fallback, [{ id: "A", passages: [] }]);
});

test("(ii) fallback: a correction with one near and one missing passage gets no passage", () => {
  const outcome = K.keptCorrectionsOutcome({ ...base, baseline: [{ id: "A", passages: [STEP, "retry twice"] }], texts: [NEAR] });
  assert.deepEqual([outcome.fallback, outcome.fallbackReplacements], [[{ id: "A", passages: [] }], []]);
});

test("(iii) fallback: an entry with a passage not in the file gets none, a valid entry of another id is kept whole", () => {
  const outcome = K.keptCorrectionsOutcome({ ...base, dispositions: [disp("A", "accepted"), disp("B", "accepted")], entries: [{ id: "A", passages: ["absent"] }, { id: "B", passages: ["kept", NEAR] }], texts: ["kept", STEP] });
  assert.deepEqual(outcome.fallback, [{ id: "A", passages: [] }, { id: "B", passages: ["kept", STEP] }]);
  assert.deepEqual(outcome.fallbackReplacements, [{ kind: "named", id: "B", named: NEAR, kept: STEP, edits: 1 }]);
});

test("(iv) fallback: two entries of one id keep the first", () => {
  const outcome = K.keptCorrectionsOutcome({ ...base, dispositions: [disp("A", "accepted")], entries: [{ id: "A", passages: ["kept"] }, { id: "A", passages: ["absent"] }], texts: ["kept"] });
  assert.deepEqual(outcome.fallback, [{ id: "A", passages: ["kept"] }]);
});

test("(v) fallback: an entry of an id neither accepted nor restatable is dropped, an accepted one beside it kept", () => {
  // Code review 1 of issue #309 (W1-R1-1-1): a permitted entry beside the forbidden one, so a fallback that ignores the
  // accepted-or-restatable condition shows the forbidden entry.
  const outcome = K.keptCorrectionsOutcome({ ...base, dispositions: [disp("A", "rejected"), disp("B", "accepted")], entries: [{ id: "A", passages: ["kept"] }, { id: "B", passages: ["kept"] }], texts: ["kept"] });
  assert.deepEqual(outcome.fallback, [{ id: "B", passages: ["kept"] }]);
});

test("(vi) fallback: a reply with no problem is accepted with its entries", () => {
  for (const input of [
    { ...base, dispositions: [disp("A", "accepted")], entries: [{ id: "A", passages: ["kept", NEAR] }], texts: ["kept", STEP] },
    { ...base, baseline: [{ id: "A", passages: ["kept", STEP] }], texts: ["kept", NEAR] },
    { ...base, baseline: [{ id: "A", passages: [STEP] }], dispositions: [disp("B", "accepted")], entries: [{ id: "B", passages: ["kept"] }], texts: ["kept", NEAR] },
  ]) {
    const outcome = K.keptCorrectionsOutcome(input);
    assert.deepEqual(outcome.problems, []);
    assert.deepEqual([outcome.fallback, outcome.fallbackReplacements], [outcome.entries, outcome.replacements]);
  }
});

test("(vii) fallback over the worst input: one entry per id in first-occurrence order", () => {
  // Passages under 20 characters have no allowance of edits (issue #297), so each is judged by one exact search.
  const present = (k: number) => `[e${k}]`;
  const absent = (k: number) => `{zq${k}}`;
  const entries = Array.from({ length: 2000 }, (_, k) => ({ id: `E${k % 1000}`, passages: [k % 2 === 0 ? present(k) : absent(k)] }));
  const baseline = Array.from({ length: 1000 }, (_, c) => ({ id: `C${c}`, passages: Array.from({ length: 5 }, (_, j) => (c % 2 === 1 && j === 2 ? absent(100000 + c) : `[r${c}-${j}]`)) }));
  const texts = [entries.filter((_, k) => k % 2 === 0).map((e) => e.passages[0]).join(" | "), baseline.flatMap((c) => c.passages.filter((p) => !p.startsWith("{"))).join(" | ")];
  const outcome = K.keptCorrectionsOutcome({ ...base, baseline, restatable: new Set(baseline.map((c) => c.id)), dispositions: Array.from({ length: 1000 }, (_, j) => disp(`E${j}`, "accepted")), entries, texts });
  const reference = [
    ...Array.from({ length: 1000 }, (_, j) => ({ id: `E${j}`, passages: j % 2 === 0 ? [present(j)] : [] })),
    ...baseline.filter((_, c) => c % 2 === 1).map((c) => ({ id: c.id, passages: [] })),
  ];
  assert.deepEqual(outcome.fallback, reference);
});

// Issue #309: the corrections the next review verifies, and the developer's decisions that end a correction's protection.
const roundOf = (dispositions: ReturnType<typeof disp>[], correctionPassages: S.CorrectionPassages[]) => ({ dispositions, correctionPassages }) as unknown as Parameters<typeof K.unverifiedCorrections>[2];

test("unverifiedCorrections: a baseline correction whose first entry is empty is named with its recorded passages", () => {
  const log = [review("A", "accepted", ["retry twice"]), review("B", "accepted", ["log each try"]), review("C", "accepted", ["kept"]), review("D", "accepted", ["gone"], { superseded: true }), review("E", "accepted", ["other"], { phase: 2 }), review("F", "accepted", ["reversed"])];
  const round = roundOf([disp("X", "rejected", "F")], [{ id: "A", passages: [] }, { id: "B", passages: ["log each try"] }, { id: "D", passages: [] }, { id: "E", passages: [] }, { id: "F", passages: [] }, { id: "C", passages: [] }, { id: "C", passages: ["kept"] }, { id: "B", passages: [] }]);
  assert.deepEqual(K.unverifiedCorrections(log, 1, round), [{ id: "A", passages: ["retry twice"] }, { id: "C", passages: ["kept"] }]);
  assert.deepEqual(K.unverifiedCorrections(log, 1, roundOf([], [])), []);
});

test("unverifiedCorrections over the worst input matches a reference", () => {
  const long = (k: number) => `${k} `.padEnd(10000, "x");
  const log = [
    ...Array.from({ length: 9000 }, (_, k) => review(`S${k}`, "accepted", ["old"], { superseded: true })),
    ...Array.from({ length: 500 }, (_, k) => review(`C${k}`, "accepted", [long(k)])),
    ...Array.from({ length: 500 }, (_, k) => review(`N${k}`, "accepted", [])),
  ];
  const entries = [...Array.from({ length: 500 }, (_, k) => ({ id: `C${k}`, passages: k % 2 === 1 ? [] : [long(k)] })), ...Array.from({ length: 500 }, (_, k) => ({ id: `C${k}`, passages: k % 2 === 1 ? [long(k)] : [] }))];
  const reference = Array.from({ length: 500 }, (_, k) => k).filter((k) => k % 2 === 1).map((k) => ({ id: `C${k}`, passages: [long(k)] }));
  assert.deepEqual(K.unverifiedCorrections(log, 1, roundOf([], entries)), reference);
});

test("undecided: a correction the developer decided is dropped, one whose review entry is current is kept", () => {
  const decidedA = appendUserDecision([review("A", "accepted", ["a"]), review("B", "accepted", ["b"])], id("A"), "do it another way", 1, 2);
  // Another phase's decision on C, followed by a review entry of C in this phase: C's latest current entry is the review's.
  const log = [...appendUserDecision(decidedA, id("C"), "d", 2, 1), review("C", "accepted", ["c"])];
  const list = [{ id: "A", passages: ["a"] }, { id: "B", passages: ["b"] }, { id: "C", passages: ["c"] }, { id: "Z", passages: ["z"] }];
  assert.deepEqual(K.undecided(list, log, 1), [{ id: "B", passages: ["b"] }, { id: "C", passages: ["c"] }, { id: "Z", passages: ["z"] }]);
});

// Issue #309: an application of the user's decisions that no longer holds a recorded passage, and a later reply that
// restores or withdraws the loss.
test("missingAfterApplication: exact and near passages stand; a correction with one missing passage is returned whole, in baseline order", () => {
  const baseline = [{ id: "B", passages: ["kept", "gone for good"] }, { id: "A", passages: [STEP] }, { id: "C", passages: ["lost as well"] }];
  assert.deepEqual(K.missingAfterApplication(baseline, ["kept", NEAR]), [{ id: "B", passages: ["kept", "gone for good"] }, { id: "C", passages: ["lost as well"] }]);
  assert.deepEqual(K.missingAfterApplication(baseline, ["kept", "gone for good", STEP, "lost as well"]), []);
});

test("missingAfterApplication over the worst input matches a reference built from nearPassage", () => {
  const sentence = "The queue is read once and every failed try is logged with its code. ";
  const fields = Array.from({ length: 20 }, (_, f) => `${sentence.repeat(140)} field ${f} holds [p${f}]`.slice(-10000));
  const baseline = Array.from({ length: 200 }, (_, c) => ({ id: `C${c}`, passages: [`[p${c % 20}]`, "every failed try is logged with its code", c % 3 === 0 ? `a passage that no field holds, number ${c}` : `[p${(c + 1) % 20}]`] }));
  const reference = baseline.filter((c) => c.passages.some((p) => nearPassage(p, fields).kind === "none"));
  assert.equal(reference.length, 67);
  assert.deepEqual(K.missingAfterApplication(baseline, fields), reference);
});

test("stillLost: a restored or withdrawn loss is dropped, one left unresolved is kept with its pending passages", () => {
  const pending = [{ id: "A", passages: ["a"] }, { id: "B", passages: ["b"] }, { id: "C", passages: ["c"] }, { id: "D", passages: ["d"] }, { id: "E", passages: ["e"] }, { id: "F", passages: ["f"] }];
  const round = roundOf([disp("E", "rejected"), disp("D", "accepted")], [{ id: "A", passages: ["a again"] }, { id: "B", passages: [] }, { id: "F", passages: [] }, { id: "F", passages: ["f"] }]);
  // A restored by its entry; B emptied again; C has no entry and is judged, so the check found it; D has no entry, is not judged and is still accepted; E is withdrawn; F's first entry is empty.
  assert.deepEqual(K.stillLost(pending, new Set(["C"]), round), [{ id: "B", passages: ["b"] }, { id: "D", passages: ["d"] }, { id: "F", passages: ["f"] }]);
});

// Code review 1 of issue #309 (W1-R1-2-2): a validated reversal ends a correction's protection, so it withdraws a pending loss.
test("stillLost: a pending loss another disposition validly reverses is withdrawn", () => {
  assert.deepEqual(K.stillLost([{ id: "A", passages: ["a"] }], new Set(), roundOf([disp("B", "rejected", "A")], [{ id: "A", passages: [] }])), []);
});

test("stillLost over the worst input: every reversed pending id withdrawn, the rest as the rule gives", () => {
  const pending = Array.from({ length: 5000 }, (_, k) => ({ id: `P${k}`, passages: [`p${k}`] }));
  const dispositions = Array.from({ length: 10000 }, (_, k) => disp(`X${k}`, "rejected", k % 3 === 0 ? `P${(k % 100) * 50}` : k % 3 === 1 ? null : `Q${k}`));
  const entries = Array.from({ length: 10000 }, (_, k) => ({ id: `P${k >> 1}`, passages: k % 2 === 0 && (k >> 1) % 2 === 0 ? [] : ["again"] }));
  const reversed = new Set(dispositions.flatMap((d) => (d.reverses === null ? [] : [d.reverses as string])));
  const first = new Map<string, readonly string[]>();
  for (const e of entries) if (!first.has(e.id)) first.set(e.id, e.passages);
  const reference = pending.filter((c) => first.get(c.id)?.length === 0 && !reversed.has(c.id));
  assert.equal(reference.length, 2500 - 100);
  assert.deepEqual(K.stillLost(pending, new Set(), roundOf(dispositions, entries)), reference);
});
