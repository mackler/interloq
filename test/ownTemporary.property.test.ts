// Issue #278: the temporary name of Interloq's own record writes, built and recognized from one source.
import assert from "node:assert/strict";
import * as path from "node:path";
import { test } from "node:test";
import fc from "fast-check";
import { Effect, FileSystem, Layer } from "effect";
import * as NodeChildProcessSpawner from "@effect/platform-node/NodeChildProcessSpawner";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import type { Platform } from "../src/platform.ts";
import { isOwnTemporary, temporaryNameOf } from "../src/snapshot.ts";
import { makeStore } from "../src/store.ts";
import { tempRepo, TEST_ROOT } from "./helpers.ts";

const segment = fc.string({ minLength: 1, maxLength: 12 }).filter((s) => !s.includes("/"));
const file = fc.array(segment, { minLength: 1, maxLength: 4 }).map((parts) => parts.join("/"));
const counter = fc.nat({ max: Number.MAX_SAFE_INTEGER });

test("every name temporaryNameOf builds is an own temporary, the two halts of 10 Dec 2026 among them", () => {
  assert.ok(isOwnTemporary("work-review-2/review-6-step-S18.json.tmp-22624-700"));
  assert.ok(isOwnTemporary("work-review-1/review-2-step-S5.json.tmp-22624-131"));
  fc.assert(fc.property(file, counter, counter, (f, pid, n) => isOwnTemporary(temporaryNameOf(f, pid, n))), { numRuns: 300 });
});

test("a record's own name, and names only like a temporary one, are not own temporaries", () => {
  for (const name of ["plan.md", "review-6-stage-1.json", "x.tmp-a-1", "x.tmp-1", "x.tmp-1-1.json"]) assert.equal(isOwnTemporary(name), false, name);
  const extension = fc.constantFrom(".json", ".md", ".diff", ".svg");
  fc.assert(fc.property(file, extension, (base, ext) => !isOwnTemporary(base + ext)), { numRuns: 300 });
});

test("the seam: the Store renames its records from a name temporaryNameOf builds", async () => {
  const renamed: string[] = [];
  const recording = Layer.effect(
    FileSystem.FileSystem,
    Effect.gen(function* () {
      const live = yield* FileSystem.FileSystem;
      return FileSystem.make({ ...live, rename: (from, to) => Effect.suspend(() => { renamed.push(from); return live.rename(from, to); }) });
    }),
  ).pipe(Layer.provide(NodeFileSystem.layer));
  const platform: Layer.Layer<Platform> = Layer.provideMerge(NodeChildProcessSpawner.layer, Layer.mergeAll(recording, NodePath.layer));
  const repo = tempRepo();
  const store = await Effect.runPromise(makeStore(repo, TEST_ROOT, []).pipe(Effect.provide(platform)));
  await Effect.runPromise(store.saveRawReply({ work: 1 }, 1, { reviewPart: "stage-1" }, { issues: [] }));
  const target = path.join(store.dir, "work-review-1", "review-1-stage-1.json");
  const from = renamed.find((p) => p.startsWith(target));
  assert.ok(from !== undefined, `no rename onto ${target}: ${renamed.join(", ")}`);
  assert.ok(isOwnTemporary(from));
  assert.ok(Array.from({ length: 20 }, (_, n) => temporaryNameOf(target, process.pid, n)).includes(from));
});
