// Issue #258 (W2-R1-2-3, P3-R1-3): a test's wait for the program's progress is bounded by EVENT_WAIT_MS, never by a short
// bound of its own that a loaded machine can exhaust. The audit reads every file under test/ with TypeScript's parser,
// so a callback's parentheses never hide a call's bound: a call of waitUntil, within, until or releaseAll with a number
// among its own arguments, and a helper of one of those names with a numeric default, are findings. The real-process
// tests keep real time (S5) and are outside it.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { test } from "node:test";
import ts from "typescript";
import { declared, programOf, stripped } from "./sourceTokens.ts";

const root = new URL("../", import.meta.url);
const WAITS = new Set(["waitUntil", "within", "until", "releaseAll", "pollUntil", "bounded", "awaitPoint"]);
const OUTSIDE = new Set(["test/eventWaitBounds.test.ts", "test/suiteExec.test.ts", "test/codexExec.test.ts", "test/ilcliCodex.test.ts"]);

/** The real-process tests' bounds that may stay (issue #258, S47): each finding with the reason it is not a wait the load can eat. */
export const REAL_PROCESS_BOUNDS: ReadonlyMap<string, string> = new Map([]);

/** The short bounds that stay, each because its test exercises the helper's own deadline or bounds no wait for the program's progress. */
export const ALLOWED_SHORT_BOUNDS: ReadonlyMap<string, string> = new Map([
  ["test/suiteParts.scenario.test.ts: releaseAll(50)", "test (0b) exercises releaseAll's own deadline and the runs it names"],
  ["test/suiteParts.scenario.test.ts: within(50)", "test (0) exercises within's own deadline and its message"],
  ["test/suiteParts.scenario.test.ts: until(50)", "tests (0c) to (0e) exercise until's own deadline: its rejection, the condition's calls and the clock's progress"],
  ["test/eventWait.test.ts: waitUntil(50)", "it exercises waitUntil's own rejection at its deadline"],
  ["test/recordsOnlyCorrection.scenario.test.ts: pollUntil(20)", "the test of pollUntil's own deadline: it rejects at 20 ms while a check is pending, and ignores a late result"],
  ["test/recordsOnlyCorrection.scenario.test.ts: bounded(1_000)", "the same test bounds its wait for pollUntil's own rejection, which comes at 20 ms"],
  ["test/webServer.test.ts: poll(3)", "no polling deadline: the scenario is repeated three times, each with a longer pause between a start and the next tab's connection, and asserts nothing when the count ends"],
  ["test/program.test.ts: awaitPoint(5_000)", "the test of awaitPoint's own observation: it is cancelled when the point is reached, long before this bound"],
  ["test/program.test.ts: awaitPoint(50)", "the test of awaitPoint's own deadline: it interrupts the program and rejects when the bound runs out"],
  ['test/webServer.test.ts: Effect.timeout("2 seconds")', "it bounds no wait for the program's progress: it asserts that the server's interruption does not complete while the HTTP shutdown waits for the tab, which load can only make truer"],
]);

const nameOf = (expr: ts.Expression): string | undefined =>
  ts.isIdentifier(expr) ? expr.text : ts.isPropertyAccessExpression(expr) ? expr.name.text : undefined;

const ARITHMETIC: ReadonlySet<ts.SyntaxKind> = new Set([ts.SyntaxKind.PlusToken, ts.SyntaxKind.MinusToken, ts.SyntaxKind.AsteriskToken, ts.SyntaxKind.SlashToken]);
const COMPARISONS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.LessThanToken, ts.SyntaxKind.LessThanEqualsToken, ts.SyntaxKind.GreaterThanToken, ts.SyntaxKind.GreaterThanEqualsToken,
]);
const UPDATES: ReadonlySet<ts.SyntaxKind> = new Set([ts.SyntaxKind.PlusEqualsToken, ts.SyntaxKind.MinusEqualsToken]);
const SLEEPS = new Set(["sleep", "realSleep", "setTimeout"]);

/**
 * Whether an identifier names a numeric constant the file declares: a `const` whose initializer is a number, or
 * arithmetic over numbers and such constants. An import, or `EVENT_WAIT_MS` itself, never is. `path` holds the
 * declarations on the chain being resolved, so a cycle ends.
 */
const numericConstant = (id: ts.Identifier, checker: ts.TypeChecker, path: ReadonlySet<ts.Node>): boolean => {
  if (id.text === "EVENT_WAIT_MS") return false;
  const named = declared(id, checker);
  if (named === undefined || path.has(named.declaration) || !ts.isVariableDeclaration(named.declaration)) return false;
  if ((ts.getCombinedNodeFlags(named.declaration) & ts.NodeFlags.Const) === 0 || ts.isFunctionDeclaration(named.value)) return false;
  const next = new Set([...path, named.declaration]);
  const numeric = (e: ts.Expression): boolean => {
    const x = stripped(e);
    if (ts.isNumericLiteral(x)) return true;
    if (ts.isIdentifier(x)) return numericConstant(x, checker, next);
    return ts.isBinaryExpression(x) && ARITHMETIC.has(x.operatorToken.kind) && numeric(x.left) && numeric(x.right);
  };
  return numeric(named.value);
};

/** An expression's text where it is a short bound: a number, or a numeric constant the file declares. */
const boundOf = (expr: ts.Expression, source: ts.SourceFile, checker: ts.TypeChecker): string | undefined =>
  ts.isNumericLiteral(expr) || (ts.isIdentifier(expr) && numericConstant(expr, checker, new Set())) ? expr.getText(source) : undefined;

/** The bound of the first timer inside a node: any call with a short bound among its arguments, a setTimeout call's included. */
const timerIn = (node: ts.Node, source: ts.SourceFile, checker: ts.TypeChecker): string | undefined => {
  if (ts.isCallExpression(node)) {
    for (const a of node.arguments) {
      const bound = boundOf(a, source, checker);
      if (bound !== undefined) return bound;
    }
  }
  return ts.forEachChild(node, (child) => timerIn(child, source, checker));
};

/** Whether a node contains, outside nested functions, a node the predicate accepts; `enter` may open one nested function. */
const contains = (node: ts.Node, accept: (n: ts.Node) => boolean, enter: (n: ts.Node) => ts.Node | undefined = () => undefined): boolean => {
  if (accept(node)) return true;
  if (ts.isFunctionLike(node)) {
    const opened = enter(node);
    return opened !== undefined && contains(opened, accept, enter);
  }
  return ts.forEachChild(node, (child) => contains(child, accept, enter) || undefined) === true;
};

const calleeName = (call: ts.CallExpression): string | undefined => nameOf(call.expression);
const isSleepCall = (n: ts.Node): boolean =>
  ts.isCallExpression(n) && (SLEEPS.has(calleeName(n) ?? "") || (ts.isPropertyAccessExpression(n.expression) && ts.isIdentifier(n.expression.expression) &&
    n.expression.expression.text === "Effect" && n.expression.name.text === "sleep"));
/** `new Promise(executor)` whose executor, a function passed directly, calls setTimeout. */
const isPromiseTimer = (n: ts.Node): boolean => {
  if (!ts.isNewExpression(n) || !ts.isIdentifier(n.expression) || n.expression.text !== "Promise") return false;
  const executor = n.arguments?.[0];
  return executor !== undefined && (ts.isArrowFunction(executor) || ts.isFunctionExpression(executor)) &&
    contains(executor.body, (m) => ts.isCallExpression(m) && calleeName(m) === "setTimeout");
};
/** Whether a loop's body awaits a sleep, directly or through a Promise-wrapped timer. */
const sleeps = (body: ts.Node): boolean =>
  contains(body, (n) => (ts.isAwaitExpression(n) || ts.isYieldExpression(n)) && n.expression !== undefined &&
    (isSleepCall(stripped(n.expression)) || isPromiseTimer(stripped(n.expression))));

/** A loop's counters: its for initializer's variables, and the variables its incrementor or body updates. */
const countersOf = (loop: ts.IterationStatement): ReadonlySet<string> => {
  const names = new Set<string>();
  if (ts.isForStatement(loop) && loop.initializer !== undefined && ts.isVariableDeclarationList(loop.initializer)) {
    for (const d of loop.initializer.declarations) if (ts.isIdentifier(d.name)) names.add(d.name.text);
  }
  const updates = (n: ts.Node): boolean => {
    if ((ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken) &&
      ts.isIdentifier(n.operand)) names.add(n.operand.text);
    if (ts.isBinaryExpression(n) && UPDATES.has(n.operatorToken.kind) && ts.isIdentifier(n.left)) names.add(n.left.text);
    return false;
  };
  if (ts.isForStatement(loop) && loop.incrementor !== undefined) contains(loop.incrementor, updates);
  contains(loop.statement, updates);
  return names;
};

/** A counter as a comparison's operand reads it: the identifier itself, or the identifier of `n++` and its kin. */
const counterIn = (expr: ts.Expression): string | undefined => {
  const e = stripped(expr);
  if (ts.isIdentifier(e)) return e.text;
  return (ts.isPostfixUnaryExpression(e) || ts.isPrefixUnaryExpression(e)) && ts.isIdentifier(e.operand) ? e.operand.text : undefined;
};

/** The bounds a polling loop compares its counters with, in its condition and in the conditions of its body's `if`s. */
const pollBounds = (loop: ts.IterationStatement, source: ts.SourceFile, checker: ts.TypeChecker): readonly string[] => {
  if (!sleeps(loop.statement)) return [];
  const counters = countersOf(loop);
  const bounds: string[] = [];
  const compare = (n: ts.Node): boolean => {
    if (ts.isBinaryExpression(n) && COMPARISONS.has(n.operatorToken.kind)) {
      for (const [side, other] of [[n.left, n.right], [n.right, n.left]] as const) {
        const counter = counterIn(side);
        const bound = boundOf(stripped(other), source, checker);
        if (counter !== undefined && counters.has(counter) && bound !== undefined) bounds.push(`poll(${bound})`);
      }
    }
    return false;
  };
  const condition = ts.isForStatement(loop) ? loop.condition : ts.isWhileStatement(loop) || ts.isDoStatement(loop) ? loop.expression : undefined;
  if (condition !== undefined) contains(condition, compare);
  contains(loop.statement, (n) => {
    if (ts.isIfStatement(n)) contains(n.expression, compare);
    return false;
  });
  return bounds;
};

/**
 * The short bounds of one file's waits, each as `<name>(<value>)`: a bound of a wait helper or its default, a number or
 * a numeric constant the file declares (W2-R1-2-3, W4-R2-1), a fixed duration of Effect.timeout or Effect.timeoutOption
 * in either form (W4-R1-7-1), a race against a timer, written in the race or named by a variable the file declares
 * (W3-R1-2-2, P4-R1-1, P4-R2-1), and a polling loop's count (`poll(<value>)`, W4-R1-2-1, P5-R1-1).
 */
export const shortBoundsIn = (text: string): readonly string[] => {
  const program = programOf(new Map([["/source.ts", text]]));
  const source = program.getSourceFile("/source.ts")!;
  const checker = program.getTypeChecker();
  const found: string[] = [];
  const defaults = (name: string, params: ts.NodeArray<ts.ParameterDeclaration>): void => {
    for (const p of params) {
      const bound = p.initializer === undefined ? undefined : boundOf(p.initializer, source, checker);
      if (bound !== undefined) found.push(`${name}(${bound})`);
    }
  };
  /** A race element's timer: inside it, or in the initializer of the variable it names. */
  const raceTimer = (element: ts.Expression): string | undefined => {
    const inside = timerIn(element, source, checker);
    if (inside !== undefined || !ts.isIdentifier(element)) return inside;
    const declaration = checker.getSymbolAtLocation(element)?.valueDeclaration;
    return declaration !== undefined && ts.isVariableDeclaration(declaration) && declaration.initializer !== undefined ? timerIn(declaration.initializer, source, checker) : undefined;
  };
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const name = nameOf(callee);
      if (name !== undefined && WAITS.has(name)) {
        for (const arg of node.arguments) {
          const bound = boundOf(arg, source, checker);
          if (bound !== undefined) found.push(`${name}(${bound})`);
        }
      }
      if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)) {
        const [object, member] = [callee.expression.text, callee.name.text];
        const first = node.arguments[0];
        if (object === "Effect" && (member === "timeout" || member === "timeoutOption")) {
          // The duration alone (data-last, inside a pipe) or after the effect (data-first).
          const duration = node.arguments.length === 1 ? first : node.arguments.length === 2 ? node.arguments[1] : undefined;
          const bound = duration === undefined ? undefined : ts.isStringLiteral(duration) ? duration.getText(source) : boundOf(duration, source, checker);
          if (bound !== undefined) found.push(`Effect.${member}(${bound})`);
        }
        if (object === "Promise" && member === "race" && first !== undefined && ts.isArrayLiteralExpression(first)) {
          for (const element of first.elements) {
            const timer = raceTimer(element);
            if (timer !== undefined) found.push(`Promise.race(${timer})`);
          }
        }
      }
    }
    if (ts.isForStatement(node) || ts.isWhileStatement(node) || ts.isDoStatement(node)) found.push(...pollBounds(node, source, checker));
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

test("the audit finds the two-argument Effect.timeout, named numeric constants and the pollUntil and bounded helpers (W4-R1-7-1, W4-R2-1)", () => {
  assert.deepEqual(shortBoundsIn('Effect.timeout(work, "2 seconds");'), ['Effect.timeout("2 seconds")'], "the data-first Effect.timeout");
  assert.deepEqual(shortBoundsIn("Effect.timeoutOption(work, 2000);"), ["Effect.timeoutOption(2000)"], "the data-first Effect.timeoutOption");
  assert.deepEqual(shortBoundsIn('const RUN_LEVEL_MS = 60_000; await within("x", p, RUN_LEVEL_MS);'), ["within(RUN_LEVEL_MS)"], "a named bound");
  assert.deepEqual(shortBoundsIn("const B = 2 * 30_000; await Promise.race([p, sleep(B)]);"), ["Promise.race(B)"], "a race against a named duration");
  assert.deepEqual(shortBoundsIn("const D = 10_000; const until = async (ms = D) => {};"), ["until(D)"], "a named default");
  assert.deepEqual(shortBoundsIn('await pollUntil(() => ok(), "x", 60_000);'), ["pollUntil(60_000)"], "pollUntil");
  assert.deepEqual(shortBoundsIn("await bounded(p, 10_000);"), ["bounded(10_000)"], "bounded");
});

test("the audit finds the bound of program.test.ts's awaitPoint (W9-R1-9-1)", () => {
  assert.deepEqual(shortBoundsIn("await awaitPoint(fiber, point, 120_000);"), ["awaitPoint(120_000)"]);
  assert.deepEqual(shortBoundsIn("const B = 120_000; await awaitPoint(fiber, point, B);"), ["awaitPoint(B)"]);
});

test("the audit finds a count-bounded polling loop, a Promise-wrapped timer's included (W4-R1-2-1, P5-R1-1)", () => {
  assert.deepEqual(shortBoundsIn("for (let i = 0; i < 200; i++) { const p = await f(); if (p !== null) return p; await sleep(2); }"), ["poll(200)"]);
  assert.deepEqual(shortBoundsIn('for (let waited = 0; written < 2; waited += 10) { if (waited > 60_000) throw new Error("x"); await sleep(10); }'), ["poll(60_000)"]);
  assert.deepEqual(shortBoundsIn("for (let i = 0; i < 1000 && !condition(); i++) await sleep(2);"), ["poll(1000)"]);
  assert.deepEqual(shortBoundsIn('let n = 0; while (!done()) { if (n++ > 500) throw new Error("x"); await sleep(2); }'), ["poll(500)"]);
  assert.deepEqual(
    shortBoundsIn('for (let waited = 0; tagged(t.ui.notified, "TrackerRetrying").length === 0 && waited < 5000; waited += 5) await new Promise((resolve) => setTimeout(resolve, 5));'),
    ["poll(5000)"],
  );
  assert.deepEqual(shortBoundsIn('for (let waited = 0; !(await check()); waited += 5) { if (waited > 10_000) assert.fail("x"); await new Promise((r) => setTimeout(r, 5)); }'), ["poll(10_000)"]);
  assert.deepEqual(shortBoundsIn('for (let waited = 0; written < 2; waited += 10) { if (waited > 60_000) assert.fail("x"); await new Promise((r) => setTimeout(r, 10)); }'), ["poll(60_000)"]);
});

test("the audit leaves an imported bound, a loop that does not sleep and a timer outside a loop alone (preservation controls)", () => {
  assert.deepEqual(shortBoundsIn('import { EVENT_WAIT_MS } from "./testTimeout.ts"; await within("x", p, EVENT_WAIT_MS);'), []);
  assert.deepEqual(shortBoundsIn("for (let i = 0; i < 3; i++) await run(x);"), []);
  assert.deepEqual(shortBoundsIn("for (let i = 0; i < 50; i++) yield* Effect.yieldNow;"), []);
  assert.deepEqual(shortBoundsIn("for (let s = 0; s < 5; s++) samples.push(await measure());"), []);
  assert.deepEqual(shortBoundsIn("const settle = () => new Promise((r) => setTimeout(r, 50)); await settle();"), []);
});

test("every wait for the program's progress under test/ is bounded by EVENT_WAIT_MS, but for the allowed exceptions", () => {
  const files = fs.readdirSync(new URL("test/", root)).filter((f) => f.endsWith(".ts")).map((f) => `test/${f}`).filter((f) => !OUTSIDE.has(f));
  const findings = new Set(files.flatMap((file) => shortBoundsIn(fs.readFileSync(new URL(file, root), "utf8")).map((b) => `${file}: ${b}`)));
  assert.deepEqual([...findings].sort(), [...ALLOWED_SHORT_BOUNDS.keys()].sort(), "these waits carry a bound of their own; let EVENT_WAIT_MS of test/testTimeout.ts bound them");
});

const REAL_PROCESS_FILES = ["test/suiteExec.test.ts", "test/codexExec.test.ts", "test/ilcliCodex.test.ts"];
test("the real-process tests hold no count-bounded poll or short race outside their allowance", () => {
  const findings = new Set(REAL_PROCESS_FILES.flatMap((file) => shortBoundsIn(fs.readFileSync(new URL(file, root), "utf8")).map((b) => `${file}: ${b}`)));
  assert.deepEqual([...findings].sort(), [...REAL_PROCESS_BOUNDS.keys()].sort(), "a real-process test's wait for an event is bounded by EVENT_WAIT_MS, or allowed in REAL_PROCESS_BOUNDS with its reason");
});
