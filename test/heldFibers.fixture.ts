// The fixture file of the failed-wait regression of test/heldProcesses.test.ts (issue #258, S66), run in a child
// `node --test` without `--test-force-exit`: each test leaves forked work or a gate holding a live timer when its wait
// fails or never ends, so a cleanup that missed either would keep the child alive. Named so that `test/*.test.ts`
// does not run it.
import { test } from "node:test";
import { Effect } from "effect";
import { heldProcesses } from "./heldProcesses.ts";

test("a wait that fails while a forked fiber holds a timer", async (t) => {
  const held = heldProcesses(t);
  const fiber = Effect.runFork(
    Effect.callback<never>(() => {
      const handle = setInterval(() => {}, 1_000);
      return Effect.sync(() => clearInterval(handle));
    }),
  );
  held.fiber(fiber);
  await Promise.reject(new Error("forced wait failure"));
});

test("a wait that never ends while a gate holds a timer", async (t) => {
  const held = heldProcesses(t);
  const handle = setInterval(() => {}, 1_000);
  held.finalizer(async () => clearInterval(handle));
  await new Promise<void>(() => {});
});
