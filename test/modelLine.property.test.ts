// Issue #280: a model line names the role, the agent's program and the model, each from its one source.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { AGENT_DISPLAY, roleName } from "../src/agents.ts";
import { modelLine, type NamedModel } from "../src/prompts.ts";

test("a model line names the role, the agent's program and the model", () => {
  const name = fc.stringMatching(/^[a-z0-9.\-[\]]{1,20}$/);
  const model: fc.Arbitrary<NamedModel> = fc.oneof(
    name.map((n) => ({ agent: "claude" as const, name: n })),
    name.map((n) => ({ agent: "claudeReviewer" as const, name: n })),
    fc.option(name, { nil: null }).map((n) => ({ agent: "codex" as const, name: n })),
  );
  fc.assert(
    fc.property(model, (m) => {
      assert.equal(modelLine(m), `${roleName(m.agent)}: ${AGENT_DISPLAY[m.agent].program}, ${m.name ?? "the default of the Codex login"}`);
    }),
  );
});
