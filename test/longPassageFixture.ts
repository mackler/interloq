/**
 * The long passage and field of the bounded-time tests of the closest-text search (code review 1 of the run of 20 Dec
 * 2026 of issue #267, W1-R1-1). Sized by measuring the search as it stood: P = 200 and R = 5 took 3,610 ms.
 */

/** The passage's words. */
export const LONG_PASSAGE_WORDS = 200;
/** How many copies of the run the field holds. */
export const LONG_FIELD_COPIES = 5;

const ws = (count: number): string[] => Array.from({ length: count }, (_, i) => `w${i}`);

/** The run the field repeats, and the closest run to the passage, at distance 2. */
export const LONG_CLOSEST_RUN = ws(LONG_PASSAGE_WORDS).join(" ");

/** The run with its middle word replaced by `fresh`. */
export const LONG_PASSAGE = ws(LONG_PASSAGE_WORDS)
  .map((w, i) => (i === Math.floor(LONG_PASSAGE_WORDS / 2) ? "fresh" : w))
  .join(" ");

/** The run repeated LONG_FIELD_COPIES times, joined by spaces. */
export const LONG_FIELD = Array.from({ length: LONG_FIELD_COPIES }, () => LONG_CLOSEST_RUN).join(" ");

/**
 * The least elapsed time of `times` calls of `run`, in milliseconds, after one warm-up call that is not counted (work
 * review 2 of the run of 20 Dec 2026 of issue #267, W2-R1-5-1): a regression slows every call, a burst of the machine's
 * load only some, as test/replayCapacity.test.ts holds its bound.
 */
export const leastElapsedMs = (run: () => unknown, times: number): number => {
  run();
  let least = Infinity;
  for (let k = 0; k < times; k++) {
    const start = performance.now();
    run();
    least = Math.min(least, performance.now() - start);
  }
  return least;
};
