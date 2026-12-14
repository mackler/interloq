import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import fc from "fast-check";
import { Result } from "effect";
import {
  COLOR_MODES, COLOR_SCHEMES, isColorMode, isColorScheme, SCHEME_SELECTOR, scopedSchemeCss,
} from "../src/colorScheme.ts";
import { COLOR_MODE_NAMES, COLOR_SCHEME_NAMES } from "../src/prompts.ts";

const RUNS = { numRuns: 200, seed: 20261214 };
const LIVETHEME = "node_modules/m3-svelte/package/etc/livetheme";
const count = (text: string, part: string): number => text.split(part).length - 1;

test("a scheme file's selector is scoped to its scheme", () => {
  const css = `${SCHEME_SELECTOR}\n  --a: 1;\n}\n`;
  const neutral = scopedSchemeCss("neutral2021", css);
  assert.ok(Result.isSuccess(neutral));
  assert.equal(neutral.success, `:root[data-color-scheme="neutral2021"] {\n  --a: 1;\n}\n`);
  const vibrant = scopedSchemeCss("vibrant2025", css);
  assert.ok(Result.isSuccess(vibrant));
  assert.equal(vibrant.success, `:root:not([data-color-scheme]), :root[data-color-scheme="vibrant2025"] {\n  --a: 1;\n}\n`);
});

test("a scheme file without its selector, or with it twice, is refused", () => {
  const missing = scopedSchemeCss("rainbow2021", ":root { --a: 1; }");
  assert.ok(Result.isFailure(missing));
  assert.equal(missing.failure.reason, "missing");
  const repeated = scopedSchemeCss("rainbow2021", `${SCHEME_SELECTOR}}\n${SCHEME_SELECTOR}}`);
  assert.ok(Result.isFailure(repeated));
  assert.equal(repeated.failure.reason, "repeated");
});

test("property: any body after the selector is scoped once and never left unscoped", () => {
  const body = fc.string().filter((s) => !(SCHEME_SELECTOR + s).slice(1).includes(SCHEME_SELECTOR));
  fc.assert(fc.property(fc.constantFrom(...COLOR_SCHEMES), body, (scheme, rest) => {
    const scoped = scopedSchemeCss(scheme, SCHEME_SELECTOR + rest);
    assert.ok(Result.isSuccess(scoped));
    assert.equal(count(scoped.success, `data-color-scheme="${scheme}"`), 1);
    assert.equal(count(scoped.success, ":root, .m3-theme"), 0);
  }), RUNS);
});

test("seam: the schemes are m3-svelte's livetheme files, and each is accepted", () => {
  const files = readdirSync(LIVETHEME).filter((f) => f.endsWith(".css")).map((f) => f.slice(0, -4)).sort();
  assert.deepEqual([...COLOR_SCHEMES].sort(), files);
  for (const scheme of COLOR_SCHEMES) {
    assert.ok(Result.isSuccess(scopedSchemeCss(scheme, readFileSync(`${LIVETHEME}/${scheme}.css`, "utf8"))), scheme);
  }
});

test("property: isColorScheme and isColorMode accept exactly their tuples", () => {
  const value = fc.oneof(fc.string(), fc.constantFrom<string>(...COLOR_SCHEMES, ...COLOR_MODES));
  fc.assert(fc.property(value, (v) => {
    assert.equal(isColorScheme(v), (COLOR_SCHEMES as readonly string[]).includes(v));
    assert.equal(isColorMode(v), (COLOR_MODES as readonly string[]).includes(v));
  }), RUNS);
  assert.equal(isColorScheme(42), false);
  assert.equal(isColorMode(null), false);
});

test("every scheme and mode has a distinct name in words", () => {
  for (const names of [Object.values(COLOR_SCHEME_NAMES), Object.values(COLOR_MODE_NAMES)]) {
    assert.ok(names.every((n) => n.trim() !== ""));
    assert.equal(new Set(names).size, names.length);
  }
});
