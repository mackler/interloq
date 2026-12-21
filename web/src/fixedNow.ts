// The page's tests' fixed instant (issue #258): a test that stamps a countdown takes its instant from here, with the
// browser's Date fixed at it, so what the component renders depends on no read of the computer's clock. Timers stay
// real; each test file restores the real Date after each test (vi.useRealTimers).
import { vi } from "vitest";

export const FIXED_NOW = Date.UTC(2026, 10, 1, 20, 0, 0);

/** Fixes the browser's Date at FIXED_NOW, its timers left real, and returns that instant. */
export const fixedNow = (): number => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(FIXED_NOW);
  return FIXED_NOW;
};
