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
 * - The LCS of the passage and every candidate run of a text comes from one seaweed combing of that text
 *   (seaweedExits, runLcs; code review 1 of the run of 20 Dec 2026 of issue #267, W1-R1-1), so a text of W words costs
 *   O(W × n) where it cost O(W × n²).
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
 * Where each seaweed leaves the grid whose rows are the passage's words and whose columns are a text's words.
 * bottomOf[k]: the bottom position where the seaweed entering at the top of column k leaves, -1 where it leaves through
 * the right side. columnAtBottom[p]: the column whose top seaweed leaves at bottom position p, -1 where a seaweed from
 * the left side leaves there.
 */
export type SeaweedExits = Readonly<{ bottomOf: Int32Array; columnAtBottom: Int32Array }>;

/**
 * The seaweed combing of the grid (Tiskin's semi-local string comparison), O(rows × columns) time and O(rows + columns)
 * memory. Seaweeds are labeled along the start boundary, the left side from the bottom row up (0 to n - 1), then the
 * top from the left (n to n + W - 1). At each cell the seaweed from the left and the one from the top bounce, the first
 * going down and the second right, where the words match or where they have crossed before (the left one's label is
 * the larger); otherwise they cross.
 */
export const seaweedExits = (wanted: readonly string[], words: readonly string[]): SeaweedExits => {
  const n = wanted.length;
  const across = Int32Array.from({ length: n }, (_, row) => n - 1 - row);
  const down = Int32Array.from({ length: words.length }, (_, column) => n + column);
  for (let row = 0; row < n; row++) {
    const want = wanted[row];
    for (let column = 0; column < words.length; column++) {
      const fromLeft = across[row]!;
      const fromTop = down[column]!;
      if (want === words[column] || fromLeft > fromTop) {
        across[row] = fromTop;
        down[column] = fromLeft;
      }
    }
  }
  const bottomOf = new Int32Array(words.length).fill(-1);
  const columnAtBottom = new Int32Array(words.length).fill(-1);
  for (let p = 0; p < words.length; p++) {
    const label = down[p]!;
    if (label >= n) {
      bottomOf[label - n] = p;
      columnAtBottom[p] = label - n;
    }
  }
  return { bottomOf, columnAtBottom };
};

/**
 * The LCS of the passage and words[start..end), for 0 <= start <= end <= W: the run's length less the top seaweeds of
 * its columns that leave through the bottom before end (a seaweed never leaves left of where it entered). O(end - start).
 */
export const runLcs = (exits: SeaweedExits, start: number, end: number): number => {
  let crossing = 0;
  for (let k = start; k < end; k++) {
    const b = exits.bottomOf[k]!;
    if (b >= 0 && b < end) crossing++;
  }
  return end - start - crossing;
};

/** The closest runs seen so far: the least distance and at most CLOSEST_RUNS_NAMED distinct texts at it. */
type Closest = { least: number; runs: string[] };

/**
 * Folds one candidate into the closest runs, in document order: a smaller distance replaces them, an equal one is
 * appended where new and not full. The run's text, text[from, to), is sliced only where the candidate is kept, and no
 * closure is allocated per candidate (work review 2 of the run of 20 Dec 2026 of issue #267, W2-R1-5-1).
 */
const keep = (state: Closest, distance: number, text: string, from: number, to: number): void => {
  if (distance > state.least) return;
  if (distance < state.least) {
    state.least = distance;
    state.runs = [text.slice(from, to)];
    return;
  }
  if (state.runs.length >= CLOSEST_RUNS_NAMED) return;
  const run = text.slice(from, to);
  if (!state.runs.includes(run)) state.runs.push(run);
};

/**
 * Folds the candidate runs of one text, in order of start word then end word, into the closest runs. One combing per
 * text, then each start's first candidate counted directly and each later end in O(1): the run extended by word j
 * gains the crossing of the top seaweed that leaves at bottom position j where it entered at a column >= start. So a
 * text of W words costs O(W × n), n the passage's words.
 */
const foldText = (state: Closest, text: string, wanted: readonly string[]): void => {
  const n = wanted.length;
  const slack = Math.floor(n / 2);
  const words = wordsOf(text);
  const exits = seaweedExits(wanted, words.map((w) => w.text));
  for (let i = 0; i < words.length; i++) {
    const first = i + Math.max(1, n - slack);
    if (first > words.length) break;
    let lcs = runLcs(exits, i, first);
    for (let end = first; end <= i + n + slack && end <= words.length; end++) {
      if (end > first) lcs += 1 - (exits.columnAtBottom[end - 1]! >= i ? 1 : 0);
      keep(state, n + (end - i) - 2 * lcs, text, words[i]!.start, words[end - 1]!.end);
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
