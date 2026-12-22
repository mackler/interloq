// The one rule for how long a test may take (issue #258). TEST_TIMEOUT_MS is the hang guard of every unit, scenario and
// component test: package.json's test:unit passes it to node:test as --test-timeout, and web/vite.config.ts gives it to
// Vitest as testTimeout. It never measures speed: a passing test is no slower under it, only a hang reports later. It is
// 180 s because the largest per-test timeout before this rule, three scenario files' 180 s (three times their 60 s
// run-level bound), needed that much under npm test's load. No test sets its own; test/ci.test.ts checks both runners and that no test file overrides it.
export const TEST_TIMEOUT_MS = 180_000;

// The bound of a test's wait for an event (a page frame, a gate, a run reaching a state). It equals the largest wait
// budget a test had before this rule, so no wait lost headroom, and lies below TEST_TIMEOUT_MS, so a stuck wait fails
// with its own message before the hang guard ends the test.
export const EVENT_WAIT_MS = 120_000;
