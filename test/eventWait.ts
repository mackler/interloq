// A test's wait for an event, bounded without reading the computer's clock (issue #258). A test of a wait inside the
// program runs on Effect's test clock; a wait in the test itself (for a page frame, a gate, a run reaching a state) is
// bounded on a counting clock, whose time is the sum of the sleeps it was asked for. Under load the bound stretches in
// real time, which a hang guard may do: TEST_TIMEOUT_MS still caps the test.

/** A clock whose time advances only by the sleeps it completes; an aborted sleep counts nothing. */
export type CountingClock = Readonly<{ now: () => number; sleep: (ms: number, signal?: AbortSignal) => Promise<void> }>;

export const countingClock = (): CountingClock => {
  let slept = 0;
  const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
    new Promise<void>((resolve) => {
      if (signal?.aborted === true) return resolve();
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", stop);
        slept += ms;
        resolve();
      }, ms);
      const stop = (): void => {
        clearTimeout(timer);
        resolve();
      };
      signal?.addEventListener("abort", stop, { once: true });
    });
  return { now: () => slept, sleep };
};
