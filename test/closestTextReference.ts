/**
 * A brute-force reference of the closest text (issue #286), for the property tests of src/closestText.ts and of the
 * repair prompt of src/prompts.ts: every run of consecutive words of every text, with no bound on its length, its
 * insertion/deletion distance from the passage computed by a plain LCS table.
 */

type Word = Readonly<{ text: string; start: number; end: number }>;

const wordsOf = (text: string): readonly Word[] => [...text.matchAll(/\S+/gu)].map((m) => ({ text: m[0], start: m.index, end: m.index + m[0].length }));

const lcs = (a: readonly string[], b: readonly string[]): number => {
  const table = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) table[i]![j] = a[i - 1] === b[j - 1] ? table[i - 1]![j - 1]! + 1 : Math.max(table[i - 1]![j]!, table[i]![j - 1]!);
  return table[a.length]![b.length]!;
};

export type ReferenceRun = Readonly<{ text: string; distance: number }>;

/** Every run of every text, in document order (text, start word, end word), with its distance from the passage. */
export const referenceRuns = (passage: string, texts: readonly string[]): readonly ReferenceRun[] => {
  const wanted = wordsOf(passage).map((w) => w.text);
  return texts.flatMap((text) => {
    const words = wordsOf(text);
    return words.flatMap((first, i) =>
      words.slice(i).map((last, k) => {
        const run = words.slice(i, i + k + 1).map((w) => w.text);
        return { text: text.slice(first.start, last.end), distance: wanted.length + run.length - 2 * lcs(wanted, run) };
      }),
    );
  });
};

/** The closest text as the requirements state it: the runs at the least distance, deduplicated, at most three, in order. */
export const referenceClosest = (passage: string, texts: readonly string[]): Readonly<{ min: number | null; runs: readonly string[] }> => {
  const n = wordsOf(passage).length;
  const runs = referenceRuns(passage, texts);
  if (n === 0 || runs.length === 0) return { min: runs.length === 0 ? null : Math.min(...runs.map((r) => r.distance)), runs: [] };
  const min = Math.min(...runs.map((r) => r.distance));
  if (2 * min > n) return { min, runs: [] };
  return { min, runs: [...new Set(runs.filter((r) => r.distance === min).map((r) => r.text))].slice(0, 3) };
};
