// Issue #265: the journal of Interloq's own writes replays any sequence of appends to one file, and a write that read a
// stale preimage is reported; concurrent writes of conversation.md through a real store replay with no change.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { Effect } from "effect";
import fc from "fast-check";
import { compareJournaled, type OwnWrite } from "../src/snapshot.ts";
import { platformLayer } from "../src/platform.ts";
import { makeStore } from "../src/store.ts";
import type { ConversationEntry } from "../src/services.ts";
import { tempRepo, TEST_ROOT } from "./helpers.ts";

const FILE = "conversation.md";
/** A text's entry as the Store's `entryOf` writes it for a regular file. */
const entryOf = (text: string): string => `file:${createHash("sha256").update(text).digest("hex")}`;
/** The journal of appends applied one after another to `base`, and the final text. */
const journalOf = (base: string, appends: readonly string[]): { writes: OwnWrite[]; final: string } =>
  appends.reduce<{ writes: OwnWrite[]; final: string }>(
    (acc, a) => ({ writes: [...acc.writes, { path: FILE, before: entryOf(acc.final), after: entryOf(acc.final + a) }].filter((w) => w.before !== w.after), final: acc.final + a }),
    { writes: [], final: base },
  );

test("a journal of appends applied one after another replays to the file's final entry", () => {
  fc.assert(
    fc.property(fc.string(), fc.array(fc.string(), { maxLength: 8 }), (base, appends) => {
      const { writes, final } = journalOf(base, appends);
      return compareJournaled(new Map([[FILE, entryOf(base)]]), writes, new Map([[FILE, entryOf(final)]])).length === 0;
    }),
    { numRuns: 300 },
  );
});

test("an entry whose preimage is an earlier write's, as two interleaved writes journal it, is reported changed", () => {
  const scenario = fc.array(fc.string({ minLength: 1 }), { minLength: 2, maxLength: 6 }).chain((appends) =>
    fc.integer({ min: 1, max: appends.length - 1 }).chain((k) => fc.record({ appends: fc.constant(appends), k: fc.constant(k), j: fc.integer({ min: 0, max: k - 1 }) })),
  );
  fc.assert(
    fc.property(fc.string(), scenario, (base, { appends, k, j }) => {
      const { writes, final } = journalOf(base, appends);
      const stale = writes.map((w, i) => (i === k ? { ...w, before: writes[j]!.before } : w));
      assert.deepEqual(compareJournaled(new Map([[FILE, entryOf(base)]]), stale, new Map([[FILE, entryOf(final)]])), [{ kind: "content_changed", path: FILE }]);
    }),
    { numRuns: 300 },
  );
});

type Op = { kind: "converse"; text: string } | { kind: "entry"; key: number | null; text: string };
const op: fc.Arbitrary<Op> = fc.oneof(
  fc.record({ kind: fc.constant("converse" as const), text: fc.string({ minLength: 1, maxLength: 20 }) }),
  fc.record({ kind: fc.constant("entry" as const), key: fc.option(fc.integer({ min: 0, max: 3 }), { nil: null }), text: fc.string({ maxLength: 20 }) }),
);

test("fibers writing conversation.md at once through a real store leave a journal that replays", async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(fc.array(op, { minLength: 1, maxLength: 6 }), { minLength: 2, maxLength: 4 }), async (fibers) => {
      const program = Effect.gen(function* () {
        const store = yield* makeStore(tempRepo(), TEST_ROOT, []);
        yield* store.init("task");
        const baseline = yield* store.recordsBaseline();
        yield* Effect.all(
          fibers.map((ops) =>
            Effect.gen(function* () {
              const keys: (ConversationEntry | null)[] = [];
              for (const o of ops) {
                if (o.kind === "converse") yield* store.converse(o.text);
                else keys.push(yield* store.converseEntry(o.key === null ? null : (keys[o.key % Math.max(keys.length, 1)] ?? null), o.text));
              }
            }),
          ),
          { concurrency: "unbounded" },
        );
        return yield* store.recordsChangedSince(baseline);
      });
      assert.deepEqual(await Effect.runPromise(program.pipe(Effect.provide(platformLayer))), []);
    }),
    { numRuns: 15 },
  );
});
