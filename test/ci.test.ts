import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { auditedSourceFiles, findTimeoutOverrides, timeoutOverridesUnder } from "./sourceTokens.ts";
import { TEST_TIMEOUT_MS } from "./testTimeout.ts";

// A drift check between .github/workflows/ci.yml and the tools of this machine (the container image in development,
// the runner in CI), like test/deps.test.ts for the npm packages. It does not prove that the workflow runs on GitHub:
// that is the developer's check.
const root = new URL("../", import.meta.url);
const readText = (relative: string): string | undefined => {
  const file = new URL(relative, root);
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : undefined;
};
const workflow = (): string => readText(".github/workflows/ci.yml") ?? "(absent)";
const versionOf = (command: string, args: readonly string[]): string => {
  const result = spawnSync(command, args, { encoding: "utf8" });
  const match = /\d+\.\d+\.\d+/.exec(`${result.stdout ?? ""}${result.stderr ?? ""}`);
  assert.ok(
    match !== null,
    `${command} ${args.join(" ")} printed no version: this container is older than container/Dockerfile, ` +
      `or was changed by hand. Rebuild it: bin/ilcli build, then down, then shell.`,
  );
  return match[0];
};
const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const dockerfile = (): string => readText("container/Dockerfile") ?? "(absent)";
/** The value of an `ARG NAME=value` of the image, which is where its tools are pinned. */
const argOf = (name: string): string => {
  const match = new RegExp(`^ARG ${escape(name)}=(\\S+)$`, "m").exec(dockerfile());
  assert.ok(match !== null, `container/Dockerfile declares no ARG ${name}`);
  return match[1];
};

test("the workflow sets up Node from .node-version", () => {
  assert.match(workflow(), /node-version-file: \.node-version/, "the workflow does not read .node-version");
});

test("the workflow installs bats at the version this machine runs, from the bats-core tag", () => {
  const bats = versionOf("bats", ["--version"]);
  assert.match(workflow(), /bats-core\/bats-core/, "the workflow does not install bats from bats-core");
  assert.match(workflow(), new RegExp(`--branch v${escape(bats)}\\b`), `the workflow does not install bats ${bats}`);
});

test("the workflow sets up this machine's Ruby and installs this machine's bashly with it, not with sudo", () => {
  const ruby = versionOf("ruby", ["-e", "print RUBY_VERSION"]);
  const bashly = versionOf("bashly", ["--version"]);
  assert.match(workflow(), /uses: ruby\/setup-ruby@/, "the workflow does not set up Ruby");
  assert.match(workflow(), new RegExp(`ruby-version: ["']?${escape(ruby)}["']?\\s`), `the workflow does not set up Ruby ${ruby}`);
  assert.match(workflow(), new RegExp(`gem install bashly -v ${escape(bashly)}\\b`), `the workflow does not install bashly ${bashly}`);
  assert.doesNotMatch(workflow(), /sudo gem install/, "bashly is installed with sudo, so with the runner's system Ruby");
});

test("the release job pushes to release with the deploy key, and the test job has a time limit", () => {
  assert.match(workflow(), /refs\/heads\/release/, "the workflow does not push to refs/heads/release");
  assert.match(workflow(), /secrets\.RELEASE_DEPLOY_KEY/, "the workflow does not use the secret RELEASE_DEPLOY_KEY");
  assert.match(workflow(), /timeout-minutes: \d+/, "the test job has no timeout-minutes");
});

// The developer's decision of 19 Oct 2026 (the run of issue #179): npm test leaves out the end-to-end tests, and the
// workflow runs them as a step of their own after it, so a release still waits for them.
test("the test job runs npm test and then the end-to-end tests, which are playwright test", () => {
  const text = workflow();
  const suite = text.indexOf("run: npm test\n");
  const e2e = text.indexOf("run: npm run test:e2e\n");
  assert.ok(suite >= 0, "the workflow has no step running npm test");
  assert.ok(e2e >= 0, "the workflow has no step running npm run test:e2e");
  assert.ok(suite < e2e, "the end-to-end step does not come after npm test");
  const scripts = (JSON.parse(readText("package.json") ?? "{}") as { scripts?: Record<string, string> }).scripts ?? {};
  assert.equal(scripts["test:e2e"], "playwright test", "package.json's test:e2e is not playwright test");
});

// The image is now part of the repository (container/Dockerfile), so the same drift check covers it: its pins are
// what this machine runs, and its Node is the one .node-version gives CI. A rebuild cannot move them apart silently.
test("the image builds on the Node of .node-version", () => {
  const node = (readText(".node-version") ?? "(absent)").trim();
  assert.match(
    dockerfile(),
    new RegExp(`^FROM node:${escape(node)}-`, "m"),
    `container/Dockerfile does not build on node:${node}, so a rebuild could drift from .node-version`,
  );
});

test("the image pins the bats and bashly this machine runs, and the Playwright the package pins", () => {
  assert.equal(argOf("BATS_VERSION"), versionOf("bats", ["--version"]), "the image's bats is not the one running here");
  assert.equal(argOf("BASHLY_VERSION"), versionOf("bashly", ["--version"]), "the image's bashly is not the one running here");
  const pinned = (JSON.parse(readText("package.json") ?? "{}") as { devDependencies?: Record<string, string> }).devDependencies?.["@playwright/test"];
  assert.equal(argOf("PLAYWRIGHT_VERSION"), pinned, "the image's Playwright is not the pin in package.json");
});

// Issue #75 (requirements Q3): the end-to-end tests run on half of each machine's cores. The one source of the worker
// count is playwright.config.ts, which this machine and the CI runner both read; nothing else may set it.
// Issue #258: Playwright's test timeout and expect timeout are the named tiers of e2e/timing.ts.
test("playwright.config.ts takes its timeout and expect.timeout from e2e/timing.ts", async () => {
  const config = (await import("../playwright.config.ts")).default as { timeout?: number; expect?: { timeout?: number } };
  const timing = await import("../e2e/timing.ts");
  assert.equal(config.timeout, timing.TEST_TIMEOUT_MS_E2E);
  assert.equal(config.expect?.timeout, timing.EXPECT_WAIT_MS);
});

test("the end-to-end worker count is 50% of the cores, set in playwright.config.ts alone", async () => {
  const config = (await import("../playwright.config.ts")).default;
  assert.equal(config.workers, "50%", "playwright.config.ts does not set workers to 50%");
  assert.equal(config.fullyParallel, true, "playwright.config.ts does not run the tests in parallel");
  noOverride("test:e2e", /--workers|(^|\s)-j\s*\d|PLAYWRIGHT_WORKERS/m);
});

/** Asserts that neither the workflow, the image nor the npm script `script` sets the setting `what` matching `override`. */
const noOverride = (script: string, override: RegExp, what = "the worker count"): void => {
  const scripts = (JSON.parse(readText("package.json") ?? "{}") as { scripts?: Record<string, string> }).scripts ?? {};
  for (const [where, text] of [[".github/workflows/ci.yml", workflow()], ["container/Dockerfile", dockerfile()], [`package.json's ${script}`, scripts[script] ?? ""]] as const) {
    assert.doesNotMatch(text, override, `${where} overrides ${what}`);
  }
};

// Issue #172 (the suite run of 18 Oct 2026): npm test runs the component tests beside the other stages, and Vitest
// waits a fixed 60 s for each forked worker to start, which a fork per core missed under that load. The one source of
// their worker count is web/vite.config.ts. Issue #41's suite run of 3 Nov 2026: half the cores missed that wait too.
test("the component tests' worker count is 25% of the cores, set in web/vite.config.ts alone", async () => {
  const config = (await import("../web/vite.config.ts")).default as { test?: { maxWorkers?: number | string } };
  assert.equal(config.test?.maxWorkers, "25%", "web/vite.config.ts does not set maxWorkers to 25%");
  noOverride("test:web", /--maxWorkers|--max-workers|VITEST_MAX_WORKERS/);
});

// Issue #219 (suite run 5): four test files never ran when their forked workers, each a new Node process, missed
// Vitest's fixed 60 s start wait at a quarter of the cores. A worker thread skips that process's start. The one source
// of the pool is web/vite.config.ts.
test("the component tests run in worker threads, set in web/vite.config.ts alone", async () => {
  const config = (await import("../web/vite.config.ts")).default as { test?: { pool?: string } };
  assert.equal(config.test?.pool, "threads", "web/vite.config.ts does not run the component tests in worker threads");
  noOverride("test:web", /--pool|VITEST_POOL/, "the pool");
});

// Issue #258: a per-test timeout guards against a hang and never measures speed, so one rule sets it for both runners:
// TEST_TIMEOUT_MS of test/testTimeout.ts. Issue #172 (the suite run of 18 Oct 2026) had raised Vitest's to 120 s after
// two property tests took 41 s and 51 s under npm test's load.
test("the component tests' per-test timeout is TEST_TIMEOUT_MS, set in web/vite.config.ts alone", async () => {
  const config = (await import("../web/vite.config.ts")).default as { test?: { testTimeout?: number } };
  assert.equal(config.test?.testTimeout, TEST_TIMEOUT_MS, "web/vite.config.ts does not set testTimeout to TEST_TIMEOUT_MS");
  noOverride("test:web", /--testTimeout|--test-timeout|VITEST_TEST_TIMEOUT/, "the per-test timeout");
});

test("the unit tests' per-test timeout is TEST_TIMEOUT_MS, passed by package.json's test:unit alone", () => {
  const scripts = (JSON.parse(readText("package.json") ?? "{}") as { scripts?: Record<string, string> }).scripts ?? {};
  const flags = (scripts["test:unit"] ?? "").match(/--test-timeout=\S+/g) ?? [];
  assert.deepEqual(flags, [`--test-timeout=${TEST_TIMEOUT_MS}`], "package.json's test:unit does not pass --test-timeout=TEST_TIMEOUT_MS once");
  for (const [where, text] of [[".github/workflows/ci.yml", workflow()], ["container/Dockerfile", dockerfile()]] as const) {
    assert.doesNotMatch(text, /--test-timeout/, `${where} overrides the per-test timeout`);
  }
});

test("the override finder finds each form of a per-test timeout and nothing else", () => {
  const found = (text: string): number => findTimeoutOverrides(text).length;
  assert.equal(found('test("a", { timeout: 5 }, async () => {});'), 1, "(a) an options object with timeout");
  assert.equal(found('describe.skip("a", { concurrency: 1, timeout }, () => {});'), 1, "(a) a shorthand timeout");
  assert.equal(found('const slow = { timeout: 30_000 };\ntest("a", slow, async () => {});'), 1, "(b) a shared options object");
  assert.equal(found('it("a", async () => {}, 10_000);'), 1, "(c) Vitest's positional timeout");
  assert.equal(found('test.only("a", () => {}, LIMIT);'), 1, "(c) a positional timeout by name");
  assert.equal(found("test.setTimeout(900_000);"), 1, "(d) test.setTimeout");
  assert.equal(found("t.timeout = 5;"), 1, "(d) t.timeout");
  assert.equal(found("vi.setConfig({ testTimeout: 5 });"), 1, "(d) vi.setConfig");
  assert.equal(found('const a = Effect.timeout("1 second");'), 0, "Effect.timeout is no override");
  assert.equal(found('execFile("x", [], { timeout: 5 });'), 0, "a child process's timeout is no override");
  assert.equal(found('test("a", () => { run({ input: { timeout: 30 } }); });'), 0, "fixture data is no override");
  assert.equal(found('// test("a", { timeout: 1 }, f)\ntest("b", () => {});'), 0, "a comment is no override");
  assert.equal(found('const t = `test("a", { timeout: 1 })`;'), 0, "a template is no override");
  assert.equal(found('const slow: { timeout: number } = { timeout: 5 };\ntest("a", slow, () => {});'), 1, "(b) a typed shared options object");
  assert.equal(found('const timeout = false;\ntest("a", { skip: timeout }, () => {});'), 0, "a value named timeout is no property");
  assert.equal(found("const testTimeout = true;\nvi.setConfig({ globals: testTimeout });"), 0, "vi.setConfig with testTimeout as a value is no override");
});

test("the override finder reads type arguments, scopes, named and parenthesized callbacks and quoted keys as TypeScript does (W2-R1-1-1, W2-R1-1-2, W2-R2-1-1, W2-R2-1-2, W2-R4-1)", () => {
  const found = (text: string): number => findTimeoutOverrides(text).length;
  // Defects of the token recognizer: each is one override.
  assert.equal(found('it("a", () => fn<A, B>(), 5);'), 1, "a positional timeout after a callback with type arguments");
  assert.equal(found('const opts = { timeout: 5 }; function f() { const opts = {}; } test("a", opts, () => {});'), 1, "an outer options object shadowed in a function");
  assert.equal(found("const o = { testTimeout: 5 }; function f() { const o = {}; } vi.setConfig(o);"), 1, "an outer setConfig object shadowed in a function");
  assert.equal(found('const body = () => {}; it("a", body, 5);'), 1, "a named callback");
  assert.equal(found('it("a", (() => {}), 5);'), 1, "a parenthesized callback");
  assert.equal(found('const body = () => {}; test.only("a", body, 5);'), 1, "a named callback of test.only");
  assert.equal(found('test.only("a", (() => {}), 5);'), 1, "a parenthesized callback of test.only");
  assert.equal(found('test("a", { "timeout": 5 }, () => {});'), 1, "a quoted timeout key");
  assert.equal(found("const options = { 'timeout': 5 }; test(\"a\", options, () => {});"), 1, "a quoted timeout key of a named object");
  assert.equal(found('vi.setConfig({ "testTimeout": 5 });'), 1, "a quoted testTimeout key");
  // Defects of the token recognizer: none is an override.
  assert.equal(found('test("a", { skip: fn<A, timeout, B>() }, () => {});'), 0, "timeout as a type argument");
  assert.equal(found("vi.setConfig({ globals: fn<A, testTimeout, B>() });"), 0, "testTimeout as a type argument");
  assert.equal(found('const opts = {}; function f() { const opts = { timeout: 5 }; } test("a", opts, () => {});'), 0, "an inner options object out of scope");
  assert.equal(found("const o = {}; function f() { const o = { testTimeout: 5 }; } vi.setConfig(o);"), 0, "an inner setConfig object out of scope");
  assert.equal(found("const setter = test.setTimeout;"), 0, "test.setTimeout read, not called");
  // Preservation controls.
  assert.equal(found('const opts = {}; const body = () => {}; test("a", opts, body);'), 0, "options then a named callback");
  assert.equal(found('test("a", { skip: "timeout" }, () => {});'), 0, "timeout as a string value");
  assert.equal(found('vi.setConfig({ globals: "testTimeout" });'), 0, "testTimeout as a string value");
});

test("the override finder follows local aliases of any length and ends at a cyclic spread (W3-R1-1-1, W3-R1-1-2)", () => {
  // Each call wrapped, so a throw is reported as this test's failure.
  const found = (text: string): number | string => {
    try {
      return findTimeoutOverrides(text).length;
    } catch (error) {
      return String(error);
    }
  };
  assert.equal(found('const base = { timeout: 5 }; const opts = base; test("a", opts, () => {});'), 1, "an alias of an options object");
  assert.equal(found('const base = { timeout: 5 }; const opts = base; test("a", { ...opts }, () => {});'), 1, "a spread of an alias");
  assert.equal(found("const base = { testTimeout: 5 }; const opts = base; vi.setConfig(opts);"), 1, "an alias of a setConfig object");
  assert.equal(found('const a = { timeout: 5 }; const b = a; const c = b; test("a", c, () => {});'), 1, "a two-step chain");
  assert.equal(found('var opts: { timeout?: number } | undefined = { ...opts }; test("a", opts, () => {});'), 0, "a cyclic spread");
  assert.equal(found('var opts: { timeout?: number } | undefined = { ...opts, timeout: 5 }; test("a", opts, () => {});'), 1, "a cyclic spread beside a timeout");
  assert.equal(found("var o: { testTimeout?: number } | undefined = { ...o }; vi.setConfig(o);"), 0, "a cyclic setConfig spread");
  assert.equal(found("var o: { testTimeout?: number } | undefined = { ...o, testTimeout: 5 }; vi.setConfig(o);"), 1, "a cyclic setConfig spread beside a testTimeout");
  // Preservation control (P4-R1-3).
  assert.equal(found('var a: any = b; var b: any = a; test("x", a, () => {});'), 0, "a mutual alias");
});

test("the tree audit reads each file's own declarations, never another file's (P3-R1-1)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "timeout-audit-"));
  try {
    fs.mkdirSync(path.join(dir, "test"));
    fs.mkdirSync(path.join(dir, "web", "src"), { recursive: true });
    const files = new Map([
      ["test/a.test.ts", 'const opts = {}; test("a", opts, () => {});\n'],
      ["test/b.test.ts", 'const opts = { timeout: 5 }; test("b", opts, () => {});\n'],
      ["test/c.test.ts", 'const base = { timeout: 5 }; const opts = base; test("c", opts, () => {});\nvar cyc: { timeout?: number } | undefined = { ...cyc, timeout: 5 }; test("d", cyc, () => {});\n'],
    ]);
    for (const [file, text] of files) fs.writeFileSync(path.join(dir, file), text);
    const audited = timeoutOverridesUnder(pathToFileURL(`${dir}/`));
    assert.deepEqual(audited, [
      "test/b.test.ts:1 test options with timeout",
      "test/c.test.ts:1 test options with timeout",
      "test/c.test.ts:2 test options with timeout",
    ]);
    const alone = [...files].flatMap(([file, text]) => findTimeoutOverrides(text).map((o) => `${file}:${o.line} ${o.form}`));
    assert.deepEqual(audited, alone, "the tree's findings differ from each file read alone");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the tree audit parses every file under test/ and web/src/, a positional timeout and a setup file's setConfig included", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "timeout-audit-"));
  try {
    fs.mkdirSync(path.join(dir, "test"));
    fs.mkdirSync(path.join(dir, "web", "src"), { recursive: true });
    fs.writeFileSync(path.join(dir, "test", "a.test.ts"), 'it("a", () => {}, 5);\n');
    fs.writeFileSync(path.join(dir, "web", "src", "test-setup.ts"), "\nvi.setConfig({ testTimeout: 5 });\n");
    const audited = pathToFileURL(`${dir}/`);
    assert.ok(auditedSourceFiles(audited).includes("web/src/test-setup.ts"), "the audit does not list web/src/test-setup.ts");
    assert.deepEqual(
      [...timeoutOverridesUnder(audited)].sort(),
      ["test/a.test.ts:1 it positional timeout", "web/src/test-setup.ts:2 vi.setConfig testTimeout"],
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("no test file sets its own per-test timeout", () => {
  assert.deepEqual(timeoutOverridesUnder(root), [], "these tests set their own timeout; TEST_TIMEOUT_MS of test/testTimeout.ts is the one rule");
});
