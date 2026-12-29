import assert from "node:assert/strict";
import { test } from "node:test";
import { Schema } from "effect";
import { agentJsonSchema } from "../src/jsonSchema.ts";
import * as S from "../src/schema.ts";

// Issue #296: the drafting call's reply, a rule of src/prompts.ts amended or a new rule where none exists.
const decode = Schema.decodeUnknownSync(S.AmendmentReply);
const encode = Schema.encodeSync(S.AmendmentReply);

test("an existing rule's reply and a new rule's reply each round-trip", () => {
  const existing: S.AmendmentReply = { draft: { rule: { kind: "existing", name: "TEST_FIRST_RULE", amended_wording: "Write the test first." }, reason: "It was not.", decided_behaviors: ["behavior 4"] } };
  const none: S.AmendmentReply = { draft: { rule: { kind: "none", new_rule: "A new rule." }, reason: "None existed.", decided_behaviors: [] } };
  for (const reply of [existing, none]) assert.deepEqual(decode(encode(reply)), reply);
});

test("a reply with an unknown kind of rule does not decode", () => {
  assert.throws(() => decode({ draft: { rule: { kind: "other", name: "X" }, reason: "r", decided_behaviors: [] } }));
});

test("the reply's JSON Schema has an anyOf of two closed objects at rule", () => {
  const json = agentJsonSchema(S.AmendmentReply) as Record<string, any>;
  const draft = json.properties.draft;
  const rule = (draft.$ref !== undefined ? json.$defs[draft.$ref.split("/").pop()] : draft).properties.rule;
  const resolved = rule.$ref !== undefined ? json.$defs[rule.$ref.split("/").pop()] : rule;
  assert.equal(resolved.anyOf.length, 2);
  for (const member of resolved.anyOf) assert.equal(member.additionalProperties, false);
});
