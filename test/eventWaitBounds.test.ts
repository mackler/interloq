// Issue #258 (W2-R1-2-3, P3-R1-3): a test's wait for the program's progress is bounded by EVENT_WAIT_MS, never by a short
// bound of its own that a loaded machine can exhaust. The audit reads every file under test/ with TypeScript's parser,
// so a callback's parentheses never hide a call's bound: a call of waitUntil, within, until or releaseAll with a number
// among its own arguments, and a helper of one of those names with a numeric default, are findings. The real-process
// tests keep real time (S5) and are outside it.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { test } from "node:test";
import ts from "typescript";
import { programOf } from "./sourceTokens.ts";

const root = new URL("../", import.meta.url);
const WAITS = new Set(["waitUntil", "within", "until", "releaseAll"]);
const OUTSIDE = new Set(["test/eventWaitBounds.test.ts", "test/suiteExec.test.ts", "test/codexExec.test.ts", "test/ilcliCodex.test.ts"]);

/** The short bounds that stay, each because its test exercises the helper's own deadline or bounds no wait for the program's progress. */
export const ALLOWED_SHORT_BOUNDS: ReadonlyMap<string, string> = new Map([
  ["test/suiteParts.scenario.test.ts: releaseAll(50)", "test (0b) exercises releaseAll's own deadline and the runs it names"],
  ["test/suiteParts.scenario.test.ts: within(50)", "test (0) exercises within's own deadline and its message"],
  ["test/suiteParts.scenario.test.ts: until(50)", "tests (0c) to (0e) exercise until's own deadline: its rejection, the condition's calls and the clock's progress"],
  ["test/eventWait.test.ts: waitUntil(50)", "it exercises waitUntil's own rejection at its deadline"],
  ['test/webServer.test.ts: Effect.timeout("2 seconds")', "it bounds no wait for the program's progress: it asserts that the server's interruption does not complete while the HTTP shutdown waits for the tab, which load can only make truer"],
]);

const nameOf = (expr: ts.Expression): string | undefined =>
  ts.isIdentifier(expr) ? expr.text : ts.isPropertyAccessExpression(expr) ? expr.name.text : undefined;

/** The numeric argument of the first timer inside a node: any call with a numeric argument, a setTimeout call's included. */
const timerIn = (node: ts.Node, source: ts.SourceFile): string | undefined => {
  if (ts.isCallExpression(node)) {
    const numeric = node.arguments.find((a) => ts.isNumericLiteral(a));
    if (numeric !== undefined) return numeric.getText(source);
  }
  return ts.forEachChild(node, (child) => timerIn(child, source));
};

/**
 * The short bounds of one file's waits, each as `<name>(<value>)`: a numeric bound of a wait helper or its default
 * (W2-R1-2-3), a fixed duration of Effect.timeout or Effect.timeoutOption, and a race against a timer, written in the
 * race or named by a variable the file declares (W3-R1-2-2, P4-R1-1, P4-R2-1).
 */
export const shortBoundsIn = (text: string): readonly string[] => {
  const program = programOf(new Map([["/source.ts", text]]));
  const source = program.getSourceFile("/source.ts")!;
  const checker = program.getTypeChecker();
  const found: string[] = [];
  const defaults = (name: string, params: ts.NodeArray<ts.ParameterDeclaration>): void => {
    for (const p of params) if (p.initializer !== undefined && ts.isNumericLiteral(p.initializer)) found.push(`${name}(${p.initializer.getText(source)})`);
  };
  /** A race element's timer: inside it, or in the initializer of the variable it names. */
  const raceTimer = (element: ts.Expression): string | undefined => {
    const inside = timerIn(element, source);
    if (inside !== undefined || !ts.isIdentifier(element)) return inside;
    const declaration = checker.getSymbolAtLocation(element)?.valueDeclaration;
    return declaration !== undefined && ts.isVariableDeclaration(declaration) && declaration.initializer !== undefined ? timerIn(declaration.initializer, source) : undefined;
  };
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const name = nameOf(callee);
      if (name !== undefined && WAITS.has(name)) {
        for (const arg of node.arguments) if (ts.isNumericLiteral(arg)) found.push(`${name}(${arg.getText(source)})`);
      }
      if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)) {
        const [object, member] = [callee.expression.text, callee.name.text];
        const first = node.arguments[0];
        if (object === "Effect" && (member === "timeout" || member === "timeoutOption") && first !== undefined && (ts.isStringLiteral(first) || ts.isNumericLiteral(first))) {
          found.push(`Effect.${member}(${first.getText(source)})`);
        }
        if (object === "Promise" && member === "race" && first !== undefined && ts.isArrayLiteralExpression(first)) {
          for (const element of first.elements) {
            const timer = raceTimer(element);
            if (timer !== undefined) found.push(`Promise.race(${timer})`);
          }
        }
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

test("the audit finds a fixed Effect.timeout and a race against a timer, a local timer helper and a named timer promise included (W3-R1-2-2, P4-R1-1, P4-R2-1)", () => {
  assert.deepEqual(
    shortBoundsIn("const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)); await Promise.race([p, realSleep(2000).then(() => false)]);"),
    ["Promise.race(2000)"],
    "a race against a local timer helper",
  );
  assert.deepEqual(shortBoundsIn('await Promise.race([p, sleep(5_000).then(() => assert.fail("x"))]);'), ["Promise.race(5_000)"], "a race against sleep");
  assert.deepEqual(shortBoundsIn('const e = Fiber.await(f).pipe(Effect.timeout("2 seconds"), Effect.exit);'), ['Effect.timeout("2 seconds")'], "Effect.timeout inside a pipe");
  assert.deepEqual(
    shortBoundsIn('const late = new Promise<never>((_, reject) => { setTimeout(() => reject(new Error("x")), 1_000); }); await Promise.race([p, late]);'),
    ["Promise.race(1_000)"],
    "a race against a named timer promise",
  );
  // Preservation control (P4-R2-3).
  assert.deepEqual(shortBoundsIn("await Promise.race([p, q]);"), [], "a race of two events");
});

test("every wait for the program's progress under test/ is bounded by EVENT_WAIT_MS, but for the allowed exceptions", () => {
  const files = fs.readdirSync(new URL("test/", root)).filter((f) => f.endsWith(".ts")).map((f) => `test/${f}`).filter((f) => !OUTSIDE.has(f));
  const findings = new Set(files.flatMap((file) => shortBoundsIn(fs.readFileSync(new URL(file, root), "utf8")).map((b) => `${file}: ${b}`)));
  assert.deepEqual([...findings].sort(), [...ALLOWED_SHORT_BOUNDS.keys()].sort(), "these waits carry a bound of their own; let EVENT_WAIT_MS of test/testTimeout.ts bound them");
});
