import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import * as K from "../src/keptCorrections.ts";
import type { IssueId, LogEntry } from "../src/schema.ts";
import * as prompts from "../src/prompts.ts";
import { referenceClosest } from "./closestTextReference.ts";
import { nearPassage } from "../src/nearPassage.ts";

const word = fc.stringMatching(/^[a-z]{1,6}$/);
const words = fc.array(word, { minLength: 1, maxLength: 5 });
const space = fc.constantFrom(" ", "  ", "\n", "\t", " \n ");
const spaced = (ws: readonly string[], seps: readonly string[]) => ws.map((w, i) => (i === 0 ? w : seps[i % seps.length] + w)).join("");

test("occursInTexts is invariant under any re-spacing of the passage and the text", () => {
  fc.assert(
    fc.property(words, words, words, fc.array(space, { minLength: 1, maxLength: 3 }), fc.array(space, { minLength: 1, maxLength: 3 }), (before, passage, after, s1, s2) => {
      const text = [...before, ...passage, ...after];
      assert.equal(K.occursInTexts(spaced(passage, s1), [spaced(text, s2)]), true);
      assert.equal(K.occursInTexts(passage.join(" "), [text.join(" ")]), K.occursInTexts(spaced(passage, s2), [spaced(text, s1)]));
    }),
    { numRuns: 200 },
  );
});

const corrections = fc.uniqueArray(fc.stringMatching(/^P1-R[1-9]-[1-9]$/), { maxLength: 4 }).chain((ids) =>
  fc.tuple(...ids.map((i) => fc.uniqueArray(words.map((w) => `${i} ${w.join(" ")} .`), { minLength: 1, maxLength: 2 }).map((passages) => ({ id: i, passages })))),
);

test("a reply keeping every baseline passage, with an entry per accepted disposition found in it, has no problems", () => {
  fc.assert(
    fc.property(corrections, fc.uniqueArray(fc.stringMatching(/^P1-R9-[1-9]$/), { maxLength: 3 }), (baseline, accepted) => {
      const texts = [...baseline.flatMap((c) => c.passages.map((p) => `before ${p} after`)), ...accepted.map((a) => `new ${a} text`)];
      const problems = K.keptCorrectionProblems({
        baseline,
        restatable: new Set(baseline.map((c) => c.id)),
        dispositions: accepted.map((a) => ({ id: a as IssueId, action: "accepted" as const, reverses: null })),
        entries: accepted.map((a) => ({ id: a, passages: [`${a} text`] })),
        texts,
      });
      assert.deepEqual(problems, []);
    }),
    { numRuns: 200 },
  );
});

// Issue #308: a dropped recorded passage is refused exactly where nearPassage finds nothing near it; otherwise its
// correction is restated with passages the texts hold.
test("removing one baseline passage gives one correctionMissing for its id where nothing is near it, none where it is reversed or restated", () => {
  fc.assert(
    fc.property(corrections.filter((c) => c.length > 0), fc.nat(), fc.constantFrom("none", "reversed", "restated"), (baseline, pick, exemption) => {
      const dropped = baseline[pick % baseline.length];
      const gone = dropped.passages[0];
      const texts = baseline.flatMap((c) => c.passages).filter((p) => p !== gone);
      const outcome = K.keptCorrectionsOutcome({
        baseline,
        restatable: new Set(baseline.map((c) => c.id)),
        dispositions: exemption === "reversed" ? [{ id: "P1-R9-9" as IssueId, action: "rejected", reverses: dropped.id as IssueId }] : [],
        entries: exemption === "restated" ? [{ id: dropped.id, passages: [] }] : [],
        texts,
      });
      const missing = outcome.problems.filter((p) => p.kind === "correctionMissing");
      if (exemption !== "none") return assert.deepEqual(missing, []);
      const near = nearPassage(gone, texts).kind;
      if (near === "none") {
        assert.deepEqual(missing.map((p) => p.id), [dropped.id]);
        assert.equal(missing[0].passage, gone);
      } else {
        assert.deepEqual(missing, []);
        const restated = outcome.entries.filter((e) => e.id === dropped.id);
        assert.equal(restated.length, near === "near" ? 1 : 0);
        for (const e of restated) for (const p of e.passages) assert.ok(K.occursInTexts(p, texts), p);
      }
    }),
    { numRuns: 200, examples: [[[{ id: "P1-R1-1", passages: ["P1-R1-1 abcdef ghijkl .", "P1-R1-1 abcdef ghijkm ."] }], 0, "none"]] },
  );
});

// Issue #286: the repair prompt names the closest text of the returned file; the check itself stays verbatim.

test("(P2) a source run with one fresh word inserted, or one interior word removed, is named by the repair prompt", () => {
  const pool = Array.from({ length: 20 }, (_, i) => `w${i}`);
  const others = fc.array(fc.constantFrom("o1", "o2", "o3", "o4"), { maxLength: 6 });
  fc.assert(
    fc.property(
      fc.shuffledSubarray(pool, { minLength: 5, maxLength: 9 }),
      others,
      others,
      fc.array(others.map((ws) => ws.join(" ")), { maxLength: 3 }),
      fc.boolean(),
      fc.nat(),
      (run, before, after, otherTexts, insert, at) => {
        const k = run.length;
        const passageWords = insert ? [...run.slice(0, 1 + (at % (k - 1))), "fresh", ...run.slice(1 + (at % (k - 1)))] : run.filter((_, i) => i !== 2 + (at % (k - 4)));
        const source = run.join(" ");
        const texts = [...otherTexts, [...before, source, ...after].join(" ")];
        const repair = prompts.keptCorrectionsRepairPrompt([{ kind: "passageNotInReply", id: "Q-R1-1", passage: passageWords.join(" ") }], texts);
        assert.ok(repair.includes(JSON.stringify(source)), repair);
      },
    ),
    { numRuns: 200 },
  );
});

const docWord = fc.constantFrom("a", "b", "c", "d", "e");
const docText = fc.tuple(fc.array(docWord, { maxLength: 8 }), fc.array(space, { minLength: 1, maxLength: 3 })).map(([w, s]) => spaced(w, s));

test("(P3) the closest text never makes a passage found: a passage is found exactly where it stands verbatim, whitespace aside", () => {
  fc.assert(
    fc.property(fc.array(docWord, { minLength: 1, maxLength: 5 }), fc.array(docText, { maxLength: 4 }), (passageWords, texts) => {
      const passage = passageWords.join(" ");
      const found = texts.some((t) => K.normalizedSpace(t).includes(K.normalizedSpace(passage)));
      assert.equal(K.occursInTexts(passage, texts), found);
      const problems = K.keptCorrectionProblems({ baseline: [], restatable: new Set(), dispositions: [{ id: "P1-R1-1" as IssueId, action: "accepted", reverses: null }], entries: [{ id: "P1-R1-1", passages: [passage] }], texts });
      assert.equal(problems.some((p) => p.kind === "passageNotInReply"), !found);
      const blank = K.keptCorrectionProblems({ baseline: [], restatable: new Set(), dispositions: [{ id: "P1-R1-1" as IssueId, action: "accepted", reverses: null }], entries: [{ id: "P1-R1-1", passages: ["  "] }], texts });
      assert.deepEqual(blank.map((p) => p.kind), ["passageBlank"]);
    }),
    { numRuns: 200 },
  );
});

test("(P4) the prompt's line of a missing passage quotes exactly the reference's closest runs, or names none", () => {
  fc.assert(
    fc.property(fc.array(docWord, { minLength: 1, maxLength: 6 }), fc.array(docText, { maxLength: 4 }), fc.constantFrom("passageNotInReply" as const, "correctionMissing" as const), (passageWords, texts, kind) => {
      const passage = passageWords.join(" ");
      fc.pre(!K.occursInTexts(passage, texts));
      const problem = { kind, id: "P1-R1-1", passage };
      const reference = referenceClosest(passage, texts);
      const repair = prompts.keptCorrectionsRepairPrompt([problem], texts);
      // Read what the prompt delivers, independently of closestTextClause (code review 1 of issue #286, W1-R1-2-2).
      const prefix = `- ${prompts.keptCorrectionProblemText(problem)}; `;
      const line = repair.split("\n").find((l) => l.startsWith(prefix));
      assert.ok(line !== undefined && line.endsWith("."), repair);
      const remainder = line.slice(prefix.length, -1);
      if (reference.min === null || 2 * reference.min > passageWords.length) {
        assert.equal(remainder, "no text of the file resembles it");
        return;
      }
      const lead = reference.runs.length === 1 ? "the closest text of the file is " : "the closest texts of the file, equally close, are ";
      assert.ok(remainder.startsWith(lead), remainder);
      const quoted = [...remainder.slice(lead.length).matchAll(/"(?:[^"\\]|\\.)*"/g)].map((m) => JSON.parse(m[0]) as string);
      assert.deepEqual(quoted, reference.runs);
    }),
    { numRuns: 300 },
  );
});

// Issue #297: a named passage built from a field with random character edits is refused exactly where nearPassage finds
// nothing within its allowance; otherwise its entry is rewritten to a text the field holds.
test("(P5) a named passage is refused exactly where nearPassage is none, and otherwise its rewritten entry is in the texts", () => {
  const field = fc.array(fc.constantFrom("a", "b", "c", " "), { minLength: 40, maxLength: 70 }).map((cs) => cs.join(""));
  fc.assert(
    fc.property(
      field,
      fc.nat(),
      fc.array(fc.record({ at: fc.nat(), ch: fc.constantFrom("a", "b", "c", "x") }), { maxLength: 4 }),
      (text, start, edits) => {
        const from = start % 20;
        const passage = edits.reduce((p, e) => { const i = e.at % p.length; return p.slice(0, i) + e.ch + p.slice(i + 1); }, text.slice(from, from + 40));
        fc.pre(passage.trim() !== "");
        const input = { baseline: [], restatable: new Set<string>(), dispositions: [{ id: "A" as IssueId, action: "accepted" as const, reverses: null }], entries: [{ id: "A", passages: [passage] }], texts: [text] };
        const outcome = K.keptCorrectionsOutcome(input);
        const refused = outcome.problems.some((p) => p.kind === "passageNotInReply");
        assert.equal(refused, nearPassage(passage, [text]).kind === "none");
        if (!refused) assert.ok(K.occursInTexts(outcome.entries[0]!.passages[0]!, [text]));
      },
    ),
    { numRuns: 200 },
  );
});

test("(P6) a recorded passage is refused exactly where nearPassage is none, restated where near, and left alone where exact", () => {
  const field = fc.array(fc.constantFrom("a", "b", "c", " "), { minLength: 40, maxLength: 70 }).map((cs) => cs.join(""));
  fc.assert(
    fc.property(
      field,
      fc.nat(),
      fc.array(fc.record({ at: fc.nat(), ch: fc.constantFrom("a", "b", "c", "x") }), { maxLength: 4 }),
      (text, start, edits) => {
        const from = start % 20;
        const passage = edits.reduce((p, e) => { const i = e.at % p.length; return p.slice(0, i) + e.ch + p.slice(i + 1); }, text.slice(from, from + 40));
        fc.pre(passage.trim() !== "");
        const outcome = K.keptCorrectionsOutcome({ baseline: [{ id: "A", passages: [passage] }], restatable: new Set(["A"]), dispositions: [], entries: [], texts: [text] });
        const kind = nearPassage(passage, [text]).kind;
        if (kind === "none") assert.deepEqual(outcome.problems.map((p) => [p.kind, p.id]), [["correctionMissing", "A"]]);
        else assert.deepEqual(outcome.problems, []);
        if (kind === "near") {
          assert.deepEqual(outcome.entries.map((e) => e.id), ["A"]);
          assert.ok(K.occursInTexts(outcome.entries[0]!.passages[0]!, [text]));
          assert.deepEqual(outcome.replacements.map((r) => r.kind), ["recorded"]);
        } else assert.deepEqual([outcome.entries, outcome.replacements], [[], []]);
      },
    ),
    { numRuns: 200, examples: [["abcabcabc abcabcabc abcabcabc abcabcabc abcabc", 0, []], ["abcabcabc abcabcabc abcabcabc abcabcabc abcabc", 0, [{ at: 5, ch: "x" }]]] },
  );
});

// Issue #309: the fallback a reply is accepted with leaves, run through the check again, no problem but an accepted issue
// with no entry, and gives every correction one of whose recorded passages is missing no passage.
test("(P7) the fallback passes the check but for entryMissing, and clears every correction with a missing passage", () => {
  const ids = ["A", "B", "C", "D"];
  const field = fc.array(fc.constantFrom("a", "b", "c", " "), { minLength: 40, maxLength: 70 }).map((cs) => cs.join(""));
  const edits = fc.array(fc.record({ at: fc.nat(), ch: fc.constantFrom("a", "b", "c", "x") }), { maxLength: 4 });
  const slice = fc.tuple(fc.nat(), edits, fc.boolean()).map(([start, es, blank]) => (text: string) => {
    if (blank) return "  ";
    const from = start % 20;
    return es.reduce((p, e) => { const i = e.at % p.length; return p.slice(0, i) + e.ch + p.slice(i + 1); }, text.slice(from, from + 40));
  });
  const passagesOf = fc.array(slice, { maxLength: 3 });
  fc.assert(
    fc.property(
      field,
      fc.subarray(ids).chain((bs) => fc.tuple(...bs.map((i) => fc.array(slice, { minLength: 1, maxLength: 3 }).map((ps) => ({ id: i, ps }))))),
      fc.array(fc.record({ id: fc.constantFrom(...ids), action: fc.constantFrom("accepted" as const, "partially_accepted" as const, "rejected" as const), reverses: fc.option(fc.constantFrom(...ids), { nil: null }) }), { maxLength: 4 }),
      fc.subarray(ids),
      fc.array(fc.record({ id: fc.constantFrom(...ids, "Z"), ps: passagesOf }), { maxLength: 6 }),
      (text, rawBaseline, rawDispositions, extraRestatable, rawEntries) => {
        const baseline = rawBaseline.map((c) => ({ id: c.id, passages: c.ps.map((f) => f(text)).filter((p) => p.trim() !== "") })).filter((c) => c.passages.length > 0);
        const dispositions = rawDispositions.map((d) => ({ id: d.id as IssueId, action: d.action, reverses: d.reverses === d.id ? null : (d.reverses as IssueId | null) }));
        const restatable = new Set([...baseline.map((c) => c.id), ...extraRestatable]);
        const entries = rawEntries.map((e) => ({ id: e.id, passages: e.ps.map((f) => f(text)) }));
        const input = { baseline, restatable, dispositions, entries, texts: [text] };
        const first = K.keptCorrectionsOutcome(input);
        const again = K.keptCorrectionsOutcome({ ...input, entries: first.fallback });
        assert.deepEqual(again.problems.filter((p) => p.kind !== "entryMissing"), [], JSON.stringify(first.fallback));
        for (const p of first.problems.filter((q) => q.kind === "correctionMissing"))
          assert.ok(first.fallback.some((e) => e.id === p.id && e.passages.length === 0), p.id);
      },
    ),
    { numRuns: 300 },
  );
});

// Issue #309: the corrections the next review verifies, and those the developer's decisions exclude, against references.
const logEntry = (i: string, phase: number, source: "review" | "self_correction" | "user", superseded: boolean, kept: readonly string[]): LogEntry =>
  source === "user"
    ? ({ id: i as IssueId, phase, round: 1, source, problem: "p", action: "decided_by_user", rationale: "d", superseded } as LogEntry)
    : source === "review"
      ? ({ id: i as IssueId, phase, round: 1, source, severity: "major", location: "l", problem: "p", evidence: "e", action: "accepted", rationale: "r", duplicate_of: null, reverses: null, reviewer_position: null, planner_position: null, resolution: null, investigations: [], superseded, file_change: null, task_dispute: false, work_effects: null, kept_passages: kept } as LogEntry)
      : ({ id: i as IssueId, phase, round: 1, source, problem: "p", action: "plan_error", rationale: "r", superseded, file_change: null, kept_passages: kept, planner_position: null, resolution: null, investigations: [] } as LogEntry);
const genLog = fc.array(
  fc.record({ id: fc.constantFrom("A", "B", "C", "D"), phase: fc.constantFrom(1, 2), source: fc.constantFrom("review" as const, "self_correction" as const, "user" as const), superseded: fc.boolean(), kept: fc.array(fc.constantFrom("p", "q", "r"), { maxLength: 2 }) }),
  { maxLength: 10 },
).map((es) => es.map((e) => logEntry(e.id, e.phase, e.source, e.superseded, e.kept)));

test("(P8) unverifiedCorrections names exactly the baseline ids whose first entry is empty and which no disposition reverses", () => {
  fc.assert(
    fc.property(
      genLog,
      fc.constantFrom(1, 2),
      fc.array(fc.record({ id: fc.constantFrom("A", "B", "C", "D"), passages: fc.array(fc.constantFrom("p", "q"), { maxLength: 2 }) }), { maxLength: 6 }),
      fc.array(fc.record({ id: fc.constantFrom("X", "Y"), reverses: fc.option(fc.constantFrom("A", "B", "C", "D"), { nil: null }) }), { maxLength: 3 }),
      (log, phase, correctionPassages, reversals) => {
        const dispositions = reversals.map((r) => ({ id: r.id as IssueId, action: "rejected" as const, reverses: r.reverses as IssueId | null }));
        const round = { dispositions, correctionPassages } as unknown as Parameters<typeof K.unverifiedCorrections>[2];
        const reversed = new Set<string>(reversals.flatMap((r) => (r.reverses === null ? [] : [r.reverses])));
        const reference = log
          .filter((e) => !e.superseded && e.phase === phase && e.source !== "user" && e.kept_passages.length > 0)
          .filter((e) => !reversed.has(e.id) && correctionPassages.find((c) => c.id === e.id)?.passages.length === 0)
          .map((e) => ({ id: e.id as string, passages: e.source === "user" ? [] : e.kept_passages }));
        assert.deepEqual(K.unverifiedCorrections(log, phase, round), reference);
      },
    ),
    { numRuns: 300 },
  );
});

test("(P10) undecided keeps exactly the corrections whose id's latest current entry of the phase is not the developer's", () => {
  fc.assert(
    fc.property(genLog, fc.constantFrom(1, 2), fc.array(fc.constantFrom("A", "B", "C", "D", "E"), { maxLength: 6 }), (log, phase, ids) => {
      const list = ids.map((i) => ({ id: i, passages: ["p"] }));
      const latest = (i: string) => log.filter((e) => e.id === i && !e.superseded && e.phase === phase).at(-1);
      assert.deepEqual(K.undecided(list, log, phase), list.filter((c) => latest(c.id)?.source !== "user"));
    }),
    { numRuns: 300 },
  );
});

test("(P9) missingAfterApplication returns exactly the corrections with a passage nearPassage does not find, whole and in order", () => {
  const field = fc.array(fc.constantFrom("a", "b", "c", " "), { minLength: 40, maxLength: 70 }).map((cs) => cs.join(""));
  const slice = fc.tuple(fc.nat(), fc.array(fc.record({ at: fc.nat(), ch: fc.constantFrom("a", "b", "c", "x") }), { maxLength: 5 }), fc.boolean()).map(([start, es, absent]) => (text: string) => {
    if (absent) return `zz absent ${start % 7} zz`;
    const from = start % 20;
    return es.reduce((p, e) => { const i = e.at % p.length; return p.slice(0, i) + e.ch + p.slice(i + 1); }, text.slice(from, from + 40));
  });
  fc.assert(
    fc.property(field, fc.array(fc.array(slice, { minLength: 1, maxLength: 3 }), { maxLength: 4 }), (text, specs) => {
      const baseline = specs.map((ps, k) => ({ id: `C${k}`, passages: ps.map((f) => f(text)).filter((p) => p.trim() !== "") })).filter((c) => c.passages.length > 0);
      const reference = baseline.filter((c) => c.passages.some((p) => nearPassage(p, [text]).kind === "none"));
      assert.deepEqual(K.missingAfterApplication(baseline, [text]), reference);
    }),
    { numRuns: 300 },
  );
});

test("(P11) stillLost agrees with a reference written from its rule, a reversed pending id withdrawn, in the pending list's order", () => {
  const ids = ["A", "B", "C", "D"];
  fc.assert(
    fc.property(
      fc.uniqueArray(fc.constantFrom(...ids)),
      fc.subarray(ids),
      fc.array(fc.record({ id: fc.constantFrom(...ids), action: fc.constantFrom("accepted" as const, "partially_accepted" as const, "rejected" as const, "no_change_needed" as const) }), { maxLength: 4 }),
      fc.array(fc.record({ id: fc.constantFrom(...ids), passages: fc.array(fc.constantFrom("p"), { maxLength: 1 }) }), { maxLength: 5 }),
      // Code review 1 of issue #309 (W1-R1-2-2): a disposition may reverse a pending id, an absent one, or nothing.
      fc.array(fc.option(fc.constantFrom(...ids, "Z"), { nil: null }), { maxLength: 4 }),
      (pendingIds, judgedIds, rawDispositions, correctionPassages, reversesOf) => {
        const pending = pendingIds.map((i) => ({ id: i, passages: [`old ${i}`] }));
        const dispositions = rawDispositions.map((d, k) => ({ id: d.id as IssueId, action: d.action, reverses: (reversesOf[k] ?? null) as IssueId | null }));
        const round = { dispositions, correctionPassages } as unknown as Parameters<typeof K.stillLost>[2];
        const judged = new Set(judgedIds);
        const reference = pending.filter((c) => {
          const first = correctionPassages.find((e) => e.id === c.id);
          const restored = first !== undefined ? first.passages.length > 0 : judged.has(c.id);
          const withdrawn = dispositions.some((d) => d.id === c.id && d.action !== "accepted" && d.action !== "partially_accepted");
          const reversed = dispositions.some((d) => d.reverses === c.id);
          return !restored && !withdrawn && !reversed;
        });
        assert.deepEqual(K.stillLost(pending, judged, round), reference);
      },
    ),
    { numRuns: 300 },
  );
});
