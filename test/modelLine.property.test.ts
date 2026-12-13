// Issue #280: a model line names the role, the agent's program and the model, each from its one source.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { AGENT_DISPLAY, AGENTS, roleName } from "../src/agents.ts";
import { modelLine, type NamedModel } from "../src/prompts.ts";

test("a model line names the role, the agent's program and the model (model line)", () => {
  const name = fc.stringMatching(/^[a-z0-9.\-[\]]{1,20}$/);
  // The agent from AGENTS; only Codex's model may be unnamed (the default of the Codex login).
  const model: fc.Arbitrary<NamedModel> = fc
    .constantFrom(...AGENTS)
    .chain((agent) => (agent === "codex" ? fc.option(name, { nil: null }).map((n): NamedModel => ({ agent, name: n })) : name.map((n) => ({ agent, name: n }) as NamedModel)));
  fc.assert(
    fc.property(model, (m) => {
      assert.equal(modelLine(m), `${roleName(m.agent)}: ${AGENT_DISPLAY[m.agent].program}, ${m.name ?? "the default of the Codex login"}`);
    }),
  );
});
