import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect } from "effect";
import { pathOf, RECORDS_DIR, runRootOf } from "../src/artifacts.ts";
import { platformLayer } from "../src/platform.ts";
import type * as S from "../src/schema.ts";
import type { StoreShape } from "../src/services.ts";
import { makeStore } from "../src/store.ts";
import { EARLIER_ROOT, tempRepo, TEST_ROOT } from "./helpers.ts";

// Issue #292 (S3): the store reads an earlier run's execution reports, newest phase first, and writes nothing there.

const run = Effect.runPromise;
const storeOf = (repo: string): Promise<StoreShape> => run(makeStore(repo, TEST_ROOT, []).pipe(Effect.provide(platformLayer)));
const entry = (step: string, observed: string): S.StepTestFirst => ({ step, tests: [{ test: "t", observed }], refactor: "r" });
const outcome = (testFirst: readonly S.StepTestFirst[]): S.ExecOutcome => ({ status: "finished", summary: "", question: "", remainingWork: "", userInput: null, checks: [], testFirst });

const write = (dir: string, rel: string, text: string): void => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};
const snapshot = (dir: string): Record<string, string> =>
  Object.fromEntries((fs.readdirSync(dir, { recursive: true, withFileTypes: true }) as fs.Dirent[]).filter((d) => d.isFile()).map((d) => {
    const file = path.join(d.parentPath, d.name);
    return [path.relative(dir, file), fs.readFileSync(file, "utf8")];
  }));

test("an earlier run's reports are read newest phase first, a report that does not decode skipped, and nothing written", async () => {
  const repo = tempRepo();
  const dir = path.join(repo, RECORDS_DIR, EARLIER_ROOT);
  write(dir, pathOf({ kind: "execution", phase: 1 }), JSON.stringify(outcome([entry("S1", "one")])));
  write(dir, pathOf({ kind: "execution", phase: 3 }), JSON.stringify(outcome([entry("S2", "three")])));
  write(dir, pathOf({ kind: "execution", phase: 2 }), "not json");
  write(dir, "planning-1/cc-0.json", "{}");
  const before = snapshot(dir);
  const got = await run((await storeOf(repo)).earlierTestFirst(EARLIER_ROOT));
  assert.deepEqual(got, [{ phase: 3, testFirst: [entry("S2", "three")] }, { phase: 1, testFirst: [entry("S1", "one")] }]);
  assert.deepEqual(snapshot(dir), before);
});

test("an earlier run whose directory does not exist has no reports", async () => {
  const repo = tempRepo();
  assert.deepEqual(await run((await storeOf(repo)).earlierTestFirst(runRootOf("implementation", "9", "2025-01-01T00:00:00.000Z"))), []);
});
