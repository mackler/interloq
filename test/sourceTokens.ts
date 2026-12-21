// A test file's source as TypeScript reads it (issue #258). test/wallClock.test.ts finds the reads of the wall clock on
// its tokens: comments are no tokens, and a string, template or regular-expression literal is one token whose text is
// never searched. test/ci.test.ts finds the per-test timeout overrides on its syntax tree, its names resolved through
// TypeScript's own checker, so scopes, type arguments and parentheses are TypeScript's.
import * as fs from "node:fs";
import ts from "typescript";

export interface SourceToken {
  readonly kind: ts.SyntaxKind;
  readonly text: string;
  readonly line: number;
}

export const testSourceTokens = (text: string): readonly SourceToken[] => {
  const source = ts.createSourceFile("source.ts", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const tokens: SourceToken[] = [];
  const visit = (node: ts.Node): void => {
    const children = node.getChildren(source);
    if (children.length === 0) {
      if (node.kind !== ts.SyntaxKind.EndOfFileToken && node.kind !== ts.SyntaxKind.SyntaxList) {
        tokens.push({ kind: node.kind, text: node.getText(source), line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1 });
      }
      return;
    }
    for (const child of children) visit(child);
  };
  visit(source);
  return tokens;
};

export interface TimeoutOverride {
  readonly line: number;
  readonly form: string;
}

/** A program over in-memory files alone: no library, no import followed, every file a module of its own. */
export const programOf = (files: ReadonlyMap<string, string>): ts.Program => {
  const options: ts.CompilerOptions = {
    noLib: true,
    noResolve: true,
    types: [],
    target: ts.ScriptTarget.Latest,
    moduleDetection: ts.ModuleDetectionKind.Force,
  };
  const host: ts.CompilerHost = {
    getSourceFile: (name, version) => {
      const text = files.get(name);
      return text === undefined ? undefined : ts.createSourceFile(name, text, version, true, ts.ScriptKind.TS);
    },
    getDefaultLibFileName: () => "lib.d.ts",
    writeFile: () => {},
    getCurrentDirectory: () => "/",
    getCanonicalFileName: (name) => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    fileExists: (name) => files.has(name),
    readFile: (name) => files.get(name),
  };
  return ts.createProgram({ rootNames: [...files.keys()], options, host });
};

/** An expression with its parentheses and type assertions removed, at any depth; shared with test/eventWaitBounds.test.ts. */
export const stripped = (expr: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr) || ts.isTypeAssertionExpression(expr)
    ? stripped(expr.expression)
    : expr;

/** The declaration an identifier names in its scope, with what it names: a variable's initializer, stripped, or a function declaration. */
export const declared = (
  id: ts.Identifier,
  checker: ts.TypeChecker,
): { readonly declaration: ts.Node; readonly value: ts.Expression | ts.FunctionDeclaration } | undefined => {
  const symbol = checker.getSymbolAtLocation(id);
  const declaration = symbol?.valueDeclaration ?? symbol?.declarations?.[0];
  if (declaration === undefined) return undefined;
  if (ts.isVariableDeclaration(declaration)) {
    return declaration.initializer === undefined ? undefined : { declaration, value: stripped(declaration.initializer) };
  }
  if (ts.isFunctionDeclaration(declaration)) return { declaration, value: declaration };
  return undefined;
};

/** A property's name as text, where it is an identifier, a string literal or a computed string literal. */
const propertyName = (name: ts.PropertyName): string | undefined => {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text;
  if (ts.isComputedPropertyName(name) && ts.isStringLiteralLike(name.expression)) return name.expression.text;
  return undefined;
};

/**
 * Whether an expression is an object literal with the property at its top level, or names one in its scope through
 * aliases and spreads of any length. `path` holds the declarations on the chain being resolved: one met again ends that
 * branch, so a cyclic spread contributes nothing and every resolution ends.
 */
const objectWith = (expr: ts.Expression, name: string, checker: ts.TypeChecker, path: ReadonlySet<ts.Node>): boolean => {
  const e = stripped(expr);
  if (ts.isIdentifier(e)) {
    const named = declared(e, checker);
    if (named === undefined || path.has(named.declaration) || ts.isFunctionDeclaration(named.value)) return false;
    return objectWith(named.value, name, checker, new Set([...path, named.declaration]));
  }
  if (!ts.isObjectLiteralExpression(e)) return false;
  return e.properties.some((p) =>
    ((ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && propertyName(p.name) === name) ||
    (ts.isSpreadAssignment(p) && objectWith(p.expression, name, checker, path)));
};

/** Whether an expression is a function, or names one in its scope. */
const isFunctionArg = (expr: ts.Expression, checker: ts.TypeChecker): boolean => {
  const e = stripped(expr);
  if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return true;
  if (!ts.isIdentifier(e)) return false;
  const value = declared(e, checker)?.value;
  return value !== undefined && (ts.isFunctionDeclaration(value) || ts.isArrowFunction(value) || ts.isFunctionExpression(value));
};

const NO_PATH: ReadonlySet<ts.Node> = new Set();

const TEST_CALLS = new Set(["test", "it", "describe"]);
const MODIFIERS = new Set(["only", "skip", "todo"]);

/** The registration a callee names: test, it or describe, through any chain of only, skip and todo; else none. */
const registrationOf = (callee: ts.Expression): string | undefined => {
  if (ts.isIdentifier(callee)) return TEST_CALLS.has(callee.text) ? callee.text : undefined;
  if (ts.isPropertyAccessExpression(callee) && MODIFIERS.has(callee.name.text)) return registrationOf(callee.expression);
  return undefined;
};

/** Whether an expression is `object.member`, `object` an unqualified identifier. */
const isMember = (expr: ts.Expression, object: string, member: string): boolean =>
  ts.isPropertyAccessExpression(expr) && ts.isIdentifier(expr.expression) && expr.expression.text === object && expr.name.text === member;

/** The per-test timeouts one source file of a program sets. */
const overridesIn = (source: ts.SourceFile, checker: ts.TypeChecker): readonly TimeoutOverride[] => {
  const found: TimeoutOverride[] = [];
  const lineOf = (node: ts.Node): number => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node) && isMember(node, "t", "timeout")) found.push({ line: lineOf(node), form: "t.timeout" });
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const args = node.arguments;
      if (isMember(callee, "test", "setTimeout")) found.push({ line: lineOf(node), form: "test.setTimeout" });
      if (isMember(callee, "vi", "setConfig") && args[0] !== undefined && objectWith(args[0], "testTimeout", checker, NO_PATH)) {
        found.push({ line: lineOf(node), form: "vi.setConfig testTimeout" });
      }
      const registration = registrationOf(callee);
      if (registration !== undefined) {
        const last = args[args.length - 1];
        if (args.some((arg) => objectWith(arg, "timeout", checker, NO_PATH))) {
          found.push({ line: lineOf(node), form: `${registration} options with timeout` });
        } else if (registration !== "describe" && args.length >= 3 && (ts.isNumericLiteral(last) || ts.isIdentifier(last)) &&
          isFunctionArg(args[args.length - 2], checker)) {
          found.push({ line: lineOf(node), form: `${registration} positional timeout` });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
};

/** The per-test timeouts of each file, read in one program over all of them. */
const overridesOfFiles = (files: ReadonlyMap<string, string>): ReadonlyMap<string, readonly TimeoutOverride[]> => {
  const program = programOf(files);
  const checker = program.getTypeChecker();
  return new Map([...files.keys()].map((name) => [name, overridesIn(program.getSourceFile(name)!, checker)]));
};

/**
 * The per-test timeouts a test file sets, read on TypeScript's syntax tree with its own scopes: (a) a test, it or
 * describe call with an argument that is an object literal with a timeout property; (b) one whose argument names such
 * an object in its scope; (c) an it or test call whose last argument, after a function, is a number or a name; (d) a
 * call of test.setTimeout, t.timeout, and vi.setConfig with testTimeout. Nothing else is one: Effect.timeout, a child
 * process's timeout and fixture data are not.
 */
export const findTimeoutOverrides = (text: string): readonly TimeoutOverride[] =>
  overridesOfFiles(new Map([["/source.ts", text]])).get("/source.ts") ?? [];

/** Every file under `dir` of `root`, relative to the repository's root. */
const filesUnder = (root: URL, dir: string): string[] =>
  fs.readdirSync(new URL(dir, root), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(root, `${dir}${e.name}/`) : [`${dir}${e.name}`]));

/** Every .ts file under test/ and every *.test.ts file under web/src/, relative to the repository's root. */
export const testSourceFiles = (root: URL): readonly string[] => [
  ...filesUnder(root, "test/").filter((f) => f.endsWith(".ts")),
  ...filesUnder(root, "web/src/").filter((f) => f.endsWith(".test.ts")),
];

/**
 * Every .ts file under test/ and under web/src/, relative to the repository's root: the timeout audit's scope, since a
 * setup file or a helper can register a test or call vi.setConfig.
 */
export const auditedSourceFiles = (root: URL): readonly string[] =>
  ["test/", "web/src/"].flatMap((dir) => filesUnder(root, dir).filter((f) => f.endsWith(".ts")));

/** Every per-test timeout set under `root`'s test/ and web/src/, each as `<file>:<line> <form>`; every file is parsed. */
export const timeoutOverridesUnder = (root: URL): readonly string[] => {
  const files = auditedSourceFiles(root);
  const found = overridesOfFiles(new Map(files.map((file) => [`/${file}`, fs.readFileSync(new URL(file, root), "utf8")])));
  return files.flatMap((file) => (found.get(`/${file}`) ?? []).map((o) => `${file}:${o.line} ${o.form}`));
};

export interface WallClockRead {
  readonly line: number;
  readonly read: string;
}

/** Whether the tokens from `i` on have the given texts, in order. */
const textsAt = (tokens: readonly SourceToken[], i: number, ...texts: readonly string[]): boolean => texts.every((t, k) => tokens[i + k]?.text === t);

/** The global objects through which a wall-clock read may be qualified (W2-R1-5-1). */
const GLOBAL_OBJECTS: ReadonlySet<string> = new Set(["globalThis", "window", "self", "global"]);

/** Every executable read of the computer's clock in a source text. */
export const findWallClockReads = (text: string): readonly WallClockRead[] => {
  const tokens = testSourceTokens(text);
  const at = (i: number, ...texts: readonly string[]): boolean => textsAt(tokens, i, ...texts);
  // A read qualified by `.` is a member of another object unless that object is a global one, itself unqualified.
  const qualifiedByOther = (i: number): boolean =>
    tokens[i - 1]?.text === "." &&
    !(GLOBAL_OBJECTS.has(tokens[i - 2]?.text ?? "") && tokens[i - 3]?.text !== ".");
  return tokens.flatMap((t, i): WallClockRead[] => {
    if (qualifiedByOther(i)) return [];
    if (at(i, "Date", ".", "now", "(")) return [{ line: t.line, read: "Date.now()" }];
    if (at(i, "performance", ".", "now", "(")) return [{ line: t.line, read: "performance.now()" }];
    if (at(i, "process", ".", "hrtime")) return [{ line: t.line, read: "process.hrtime" }];
    if (at(i, "new", "Date", "(", ")")) return [{ line: t.line, read: "new Date()" }];
    return [];
  });
};
