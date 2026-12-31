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

/**
 * The run with its middle word replaced by a word of 60 characters (issue #308): about 945 characters, so its allowance
 * of character edits (allowedEdits of src/nearPassage.ts) is 47, while it lies at least 56 edits from every substring of
 * LONG_FIELD, since the 60-character word must become a word of at most 4. It is the recorded passage beyond its
 * allowance that keeps the repair path's tests meaningful: LONG_PASSAGE is 5 edits from the field, within its allowance
 * of 44, and is now kept. It is still 2 word edits from LONG_CLOSEST_RUN, so closestText names that run.
 */
export const LONG_FAR_PASSAGE = ws(LONG_PASSAGE_WORDS)
  .map((w, i) => (i === Math.floor(LONG_PASSAGE_WORDS / 2) ? "fresh".repeat(12) : w))
  .join(" ");

/** The run repeated LONG_FIELD_COPIES times, joined by spaces. */
export const LONG_FIELD = Array.from({ length: LONG_FIELD_COPIES }, () => LONG_CLOSEST_RUN).join(" ");

/**
 * `times` calls of `run` measured after one warm-up call whose time and result are not kept (work review 2 of the run of
 * 20 Dec 2026 of issue #267, W2-R1-5-1; code review 3, W3-R1-22-5): the first measured call's result, which the tests
 * assert, and the least processor time in milliseconds (issue #258: user plus system, as process.cpuUsage() reports for
 * the process, never the computer's clock, so another process's load does not count), since a regression slows every
 * call and a burst of the machine's load only some.
 */
export const measured = <A>(run: () => A, times: number): Readonly<{ first: A; leastMs: number }> => {
  run();
  const cpuMs = (): number => {
    const { user, system } = process.cpuUsage();
    return (user + system) / 1000;
  };
  const timed = (): Readonly<{ value: A; ms: number }> => {
    const start = cpuMs();
    const value = run();
    return { value, ms: cpuMs() - start };
  };
  const first = timed();
  let leastMs = first.ms;
  for (let k = 1; k < times; k++) leastMs = Math.min(leastMs, timed().ms);
  return { first: first.value, leastMs };
};

/**
 * The processor time a long passage's search may take, the least of five warm calls (issue #258): the larger of 250 ms,
 * the elapsed bound it replaces, and five times the least measured. Measured 21 Dec 2026 at load 10 on this machine:
 * closestText's least of five 32 ms of processor time and the validation's (test/keptCorrections.test.ts) 39 to 50 ms, so
 * five times the larger is 250 ms and the bound stays 250 ms. Measured again 31 Dec 2026 at load 6.9 (issue #308), the
 * validation now judging LONG_FAR_PASSAGE with nearPassage too: its least of five 102.9 ms over three runs (40.8 ms
 * before the change), so the bound is five times that, 515 ms.
 */
export const CLOSEST_TEXT_CPU_LIMIT_MS = 515;

/**
 * The processor time nearPassage of src/nearPassage.ts may take over a 250-character passage with one edit against a
 * field of 200,000 characters, the least of five warm calls (issue #297), the same bound as the closest-text search's.
 */
export const NEAR_PASSAGE_CPU_LIMIT_MS = 250;

/**
 * The processor time keptCorrectionsOutcome may take over a 250-character recorded passage one edit off in a field of
 * 200,000 characters (issue #308), the least of five warm calls: the larger of 250 ms and five times the least measured.
 * The input is the long field of test/nearPassage.test.ts's bound test, its passage given as one correction's baseline.
 * Measured 31 Dec 2026 at load 6.9 on this machine: the least of five 55.0 ms over three runs (22.0 ms for the exact scan
 * before the change, which refused the passage), so the bound is 275 ms.
 */
export const RECORDED_PASSAGE_CPU_LIMIT_MS = 275;

/**
 * The processor time an amendment's validation of a draft with 2,000 decided behaviors, or the rendering of its issue
 * with 200 standing objections, may take against one source of 200,000 characters (code review 2 of issue #296,
 * W2-R3-1-2): the quoter's run set built once, never per field.
 */
export const AMENDMENT_QUOTE_CPU_LIMIT_MS = 500;

/**
 * The processor time the preparation of an amendment's quotation sources may take: a change record of one hunk of
 * 20,000 lines or of 5,000 hunks, and a quoter over change records of one hunk of 15,000 lines, three hunks of 1,000 and
 * 1,000 small hunks with a JSON record of 2,000 strings (code review 3 of issue #296, W3-R1-1): linear in the records'
 * size. Set by issue #258's rule from the least of five warm runs measured on 29 Dec 2026 (code review 4, W4-R5-9-1),
 * on a clock that read 399 MHz, throttled: (i) 55 ms, (ii) 87 ms, (iii) 590 ms, so five times the largest, rounded up
 * to the next 100 ms. It exceeds the 2 s the plan allowed: a smaller (iii) fixture would no longer take the quadratic
 * referenceDiffCodeTexts several seconds (3,884 ms over its 15,000-line hunk), and on a full-speed clock the margin is
 * larger than the rule's.
 */
export const AMENDMENT_SOURCES_CPU_LIMIT_MS = 3_000;
