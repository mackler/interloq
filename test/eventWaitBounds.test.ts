// Issue #258 (W2-R1-2-3, P3-R1-3): a test's wait for the program's progress is bounded by EVENT_WAIT_MS, never by a short
// bound of its own that a loaded machine can exhaust. The audit reads every file under test/ with TypeScript's parser,
// so a callback's parentheses never hide a call's bound: a call of waitUntil, within, until or releaseAll with a number
// among its own arguments, and a helper of one of those names with a numeric default, are findings. The real-process
// tests keep real time (S5) and are outside it.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const root = new URL("../", import.meta.url);
const WAITS = new Set(["waitUntil", "within", "until", "releaseAll"]);
const OUTSIDE = new Set(["test/eventWaitBounds.test.ts", "test/suiteExec.test.ts", "test/codexExec.test.ts", "test/ilcliCodex.test.ts"]);

/** The short bounds that stay, each because its test exercises the helper's own deadline. */
export const ALLOWED_SHORT_BOUNDS: ReadonlyMap<string, string> = new Map([
  ["test/suiteParts.scenario.test.ts: releaseAll(50)", "test (0b) exercises releaseAll's own deadline and the runs it names"],
  ["test/suiteParts.scenario.test.ts: within(50)", "test (0) exercises within's own deadline and its message"],
  ["test/suiteParts.scenario.test.ts: until(50)", "tests (0c) to (0e) exercise until's own deadline: its rejection, the condition's calls and the clock's progress"],
  ["test/eventWait.test.ts: waitUntil(50)", "it exercises waitUntil's own rejection at its deadline"],
]);

const nameOf = (expr: ts.Expression): string | undefined =>
  ts.isIdentifier(expr) ? expr.text : ts.isPropertyAccessExpression(expr) ? expr.name.text : undefined;

/** The short bounds of one file's waits, each as `<name>(<value>)`. */
export const shortBoundsIn = (text: string): readonly string[] => {
  const source = ts.createSourceFile("source.ts", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const found: string[] = [];
  const defaults = (name: string, params: ts.NodeArray<ts.ParameterDeclaration>): void => {
    for (const p of params) if (p.initializer !== undefined && ts.isNumericLiteral(p.initializer)) found.push(`${name}(${p.initializer.getText(source)})`);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const name = nameOf(node.expression);
      if (name !== undefined && WAITS.has(name)) {
        for (const arg of node.arguments) if (ts.isNumericLiteral(arg)) found.push(`${name}(${arg.getText(source)})`);
      }
    }
    if (ts.isFunctionDeclaration(node) && node.name !== undefined && WAITS.has(node.name.text)) defaults(node.name.text, node.parameters);
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && WAITS.has(node.name.text) && node.initializer !== undefined &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))) {
      defaults(node.name.text, node.initializer.parameters);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
};

test("the audit finds a call's numeric bound behind a callback's parentheses and a helper's numeric default", () => {
  assert.deepEqual(shortBoundsIn('await waitUntil(() => f(g(1)), "x", 5_000);'), ["waitUntil(5_000)"]);
  assert.deepEqual(shortBoundsIn("await releaseAll(50);"), ["releaseAll(50)"]);
  assert.deepEqual(shortBoundsIn('await h.until("a", () => ok(), 2000);'), ["until(2000)"]);
  assert.deepEqual(shortBoundsIn("const until = async (what: string, ok: () => boolean, ms = 30_000) => {};"), ["until(30_000)"]);
  assert.deepEqual(shortBoundsIn("async function releaseAll(ms = 2_000) {}"), ["releaseAll(2_000)"]);
  assert.deepEqual(shortBoundsIn('await waitUntil(() => f(5), "x");'), [], "a number inside the callback is no bound");
  assert.deepEqual(shortBoundsIn("const until = async (ms = EVENT_WAIT_MS) => {};"), [], "a named default is no short bound");
});

test("every wait for the program's progress under test/ is bounded by EVENT_WAIT_MS, but for the allowed exceptions", () => {
  const files = fs.readdirSync(new URL("test/", root)).filter((f) => f.endsWith(".ts")).map((f) => `test/${f}`).filter((f) => !OUTSIDE.has(f));
  const findings = new Set(files.flatMap((file) => shortBoundsIn(fs.readFileSync(new URL(file, root), "utf8")).map((b) => `${file}: ${b}`)));
  assert.deepEqual([...findings].sort(), [...ALLOWED_SHORT_BOUNDS.keys()].sort(), "these waits carry a bound of their own; let EVENT_WAIT_MS of test/testTimeout.ts bound them");
});
