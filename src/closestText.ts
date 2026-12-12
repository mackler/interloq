/**
 * The closest text of a returned document to a passage Claude Code quoted and the check of kept corrections did not
 * find (issue #286; pure, no imports, so that src/prompts.ts and src/keptCorrections.ts both import it). It words the
 * repair prompt alone: it never makes a passage found, which stays verbatim, whitespace aside.
 *
 * - A word is a maximal run of non-whitespace characters, compared exactly; whitespace is thereby normalized as
 *   normalizedSpace of src/keptCorrections.ts normalizes it.
 * - A run is a sequence of consecutive words within one text (one field of the document); its verbatim text is the
 *   field's slice from its first word's start to its last word's end, inner whitespace as the field holds it.
 * - A run's distance from the passage is the word-level edit distance with insertions and deletions only:
 *   n + m - 2·LCS, n the passage's words and m the run's.
 * - Only runs with |m - n| <= floor(n/2) are candidates, since any other run's distance exceeds half the passage's
 *   words, which the threshold below excludes anyway.
 * - Where no candidate exists, or the least distance d* has 2·d* > n, nothing is named (a correction dropped).
 * - Otherwise every candidate at d*, in document order (text, start word, end word), identical strings once, the first
 *   CLOSEST_RUNS_NAMED of them.
 */

export const CLOSEST_RUNS_NAMED = 3;

/** One to three runs, each verbatim from one text. */
export type ClosestRuns = readonly [string] | readonly [string, string] | readonly [string, string, string];

export type ClosestText = Readonly<{ kind: "close"; runs: ClosestRuns }> | Readonly<{ kind: "none" }>;

type Word = Readonly<{ text: string; start: number; end: number }>;

const wordsOf = (text: string): readonly Word[] => [...text.matchAll(/\S+/gu)].map((m) => ({ text: m[0], start: m.index, end: m.index + m[0].length }));

const runsOf = (found: readonly string[]): ClosestRuns | null => {
  const [a, b, c] = found;
  if (a === undefined) return null;
  if (b === undefined) return [a];
  if (c === undefined) return [a, b];
  return [a, b, c];
};

/**
 * One LCS row against the passage's words, extended by one word of the run: row[j] is the LCS of the run so far and
 * the passage's first j words. Returns a new row.
 */
const extendRow = (row: readonly number[], wanted: readonly string[], word: string): readonly number[] => {
  const next = new Array<number>(wanted.length + 1).fill(0);
  for (let j = 1; j <= wanted.length; j++) next[j] = wanted[j - 1] === word ? row[j - 1]! + 1 : Math.max(row[j]!, next[j - 1]!);
  return next;
};

/** The closest runs seen so far: the least distance and at most CLOSEST_RUNS_NAMED distinct texts at it. */
type Closest = { least: number; runs: string[] };

/**
 * Folds one candidate into the closest runs, in document order: a smaller distance replaces them, an equal one is
 * appended where new and not full. The run's text is sliced only where the candidate is kept.
 */
const keep = (state: Closest, distance: number, slice: () => string): void => {
  if (distance > state.least) return;
  if (distance < state.least) {
    state.least = distance;
    state.runs = [slice()];
    return;
  }
  if (state.runs.length >= CLOSEST_RUNS_NAMED) return;
  const text = slice();
  if (!state.runs.includes(text)) state.runs.push(text);
};

/** Folds the candidate runs of one text, in order of start word then end word, into the closest runs. */
const foldText = (state: Closest, text: string, wanted: readonly string[]): void => {
  const n = wanted.length;
  const slack = Math.floor(n / 2);
  const words = wordsOf(text);
  for (let i = 0; i < words.length; i++) {
    let row: readonly number[] = new Array<number>(n + 1).fill(0);
    for (let m = 1; m <= n + slack && i + m <= words.length; m++) {
      row = extendRow(row, wanted, words[i + m - 1]!.text);
      if (Math.abs(m - n) <= slack) keep(state, n + m - 2 * row[n]!, () => text.slice(words[i]!.start, words[i + m - 1]!.end));
    }
  }
};

export const closestText = (passage: string, texts: readonly string[]): ClosestText => {
  const wanted = wordsOf(passage).map((w) => w.text);
  if (wanted.length === 0) return { kind: "none" };
  const state: Closest = { least: Infinity, runs: [] };
  for (const text of texts) foldText(state, text, wanted);
  if (2 * state.least > wanted.length) return { kind: "none" };
  const runs = runsOf(state.runs);
  return runs === null ? { kind: "none" } : { kind: "close", runs };
};
