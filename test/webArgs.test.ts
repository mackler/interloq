import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_PORT, distMissingMessage, installedRootOf, parsePort } from "../src/webArgs.ts";
import { amendmentDraftPrompt } from "../src/prompts.ts";
import { TEST_ROOT } from "./helpers.ts";

// Plan step 3.5 (Q4): `node src/web.ts [port]`, default 8090; the server refuses to start without the build.
test("parsePort: the default, a given port, and the invalid ones", () => {
  assert.equal(parsePort(["8091"]), 8091);
  assert.equal(parsePort([]), DEFAULT_PORT);
  assert.equal(DEFAULT_PORT, 8090);
  for (const bad of ["0", "65536", "-1", "80.5", "abc", "8090x", ""]) assert.equal(parsePort([bad]), null, bad);
  assert.equal(parsePort(["8091", "extra"]), null);
});

test("distMissingMessage names the file and the command that builds it", () => {
  const text = distMissingMessage("/opt/interloq/web/dist/index.html");
  assert.match(text, /\/opt\/interloq\/web\/dist\/index\.html/);
  assert.match(text, /npm run build/);
});

test("installedRootOf gives the directory two levels above the module, with no trailing separator", () => {
  assert.equal(installedRootOf("file:///opt/interloq/src/web.ts"), "/opt/interloq");
  assert.equal(installedRootOf("file:///opt/interloq/src/program.ts"), "/opt/interloq");
});

test("the seam: the drafting prompt built from installedRootOf names the installed prompts with no doubled separator", () => {
  const prompt = amendmentDraftPrompt(TEST_ROOT, { corrections: [{ id: "W2-R1-1", review: 2, cycle: 1, problem: "p", rationale: "r" }] }, installedRootOf("file:///opt/interloq/src/web.ts"), true);
  assert.ok(prompt.includes("/opt/interloq/src/prompts.ts"), prompt);
  assert.ok(!prompt.includes("//"), prompt);
});
