// Issue #278: the halt of RecordsChanged names a changed path that is a temporary file of Interloq's own write.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { describe, RecordsChanged } from "../src/errors.ts";
import { guardedCallPhrase, ownTemporaryNote } from "../src/prompts.ts";
import { temporaryNameOf } from "../src/snapshot.ts";

const p = temporaryNameOf("work-review-2/review-6-step-S18.json", 22624, 700);
const q = temporaryNameOf("work-review-1/review-2-step-S5.json", 22624, 131);

test("the note names each temporary file as Interloq's own, and is empty for none", () => {
  const one = ownTemporaryNote([p]);
  assert.ok(one.includes(p));
  assert.ok(one.includes("Interloq's own"));
  assert.ok(one.includes("a defect of Interloq"));
  assert.ok(one.includes("is a temporary file"));
  const two = ownTemporaryNote([p, q]);
  assert.ok(two.includes(p) && two.includes(q));
  assert.ok(two.includes("are temporary files"));
  assert.equal(ownTemporaryNote([]), "");
});

test("the halt of a temporary file of Interloq's own write says so", () => {
  const text = describe(new RecordsChanged({ call: "workResponse", changes: [{ kind: "added", path: p }] }));
  assert.ok(text.includes("a defect of Interloq"));
  assert.ok(text.includes(ownTemporaryNote([p])));
});

for (const call of ["workResponse", "context"] as const) {
  test(`the halt of a record alone during the call ${call} names the call (role names)`, () => {
    const text = describe(new RecordsChanged({ call, changes: [{ kind: "added", path: "plan.md" }] }));
    assert.equal(text, `a record under plan-review/ changed during ${guardedCallPhrase(call)} of the implementer, which may not change a record. Either the implementer changed it, or another process did.\n  added: plan.md`);
    assert.ok(!text.includes("a defect of Interloq"));
  });
}

test("a halt naming a record and a temporary file names only the temporary file as Interloq's own", () => {
  const text = describe(new RecordsChanged({ call: "workResponse", changes: [{ kind: "added", path: "plan.md" }, { kind: "added", path: p }] }));
  assert.ok(text.includes(ownTemporaryNote([p])));
  assert.ok(!text.includes(ownTemporaryNote(["plan.md", p])));
});

test("every name temporaryNameOf builds is named Interloq's own in the halt", () => {
  const segment = fc.string({ minLength: 1, maxLength: 10 }).filter((s) => !s.includes("/") && !s.includes("\n"));
  const file = fc.array(segment, { minLength: 1, maxLength: 3 }).map((parts) => parts.join("/"));
  fc.assert(
    fc.property(file, fc.nat(), fc.nat(), (f, pid, n) => {
      const name = temporaryNameOf(f, pid, n);
      const text = describe(new RecordsChanged({ call: "workResponse", changes: [{ kind: "added", path: name }] }));
      return text.includes("a defect of Interloq") && text.includes(name);
    }),
    { numRuns: 200 },
  );
});
