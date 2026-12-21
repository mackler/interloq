// A test file's source as tokens (issue #258): read through TypeScript's parser, so comments are no tokens and a
// string, template or regular-expression literal is one token whose text is never searched. test/ci.test.ts finds the
// per-test timeout overrides on it, and test/wallClock.test.ts the reads of the wall clock.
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

/** Whether the tokens from `i` on have the given texts, in order. */
const textsAt = (tokens: readonly SourceToken[], i: number, ...texts: readonly string[]): boolean => texts.every((t, k) => tokens[i + k]?.text === t);

const OPEN = new Set(["(", "[", "{"]);
const CLOSE = new Set([")", "]", "}"]);

/** The arguments of the call whose `(` is at `open`, each its tokens, and the index after its `)`. */
const argumentsAt = (tokens: readonly SourceToken[], open: number): { readonly args: readonly (readonly SourceToken[])[]; readonly end: number } => {
  const args: SourceToken[][] = [[]];
  let depth = 0;
  for (let i = open; i < tokens.length; i++) {
    const t = tokens[i].text;
    if (OPEN.has(t)) depth++;
    if (CLOSE.has(t)) depth--;
    if (depth === 0) return { args: args.filter((a) => a.length > 0), end: i + 1 };
    if (i === open) continue;
    if (depth === 1 && t === ",") args.push([]);
    else args[args.length - 1].push(tokens[i]);
  }
  return { args: args.filter((a) => a.length > 0), end: tokens.length };
};

/** Each token with its bracket depth within `tokens`, an opening bracket counted at its own depth. */
const withDepth = (tokens: readonly SourceToken[]): readonly (readonly [SourceToken, number])[] => {
  let depth = 0;
  return tokens.map((t) => {
    if (OPEN.has(t.text)) depth++;
    if (CLOSE.has(t.text)) depth--;
    return [t, depth] as const;
  });
};

/**
 * Whether an object literal's tokens, `{` first, name `name` as a property at its top level: after `{` or `,`, and
 * followed by `:` (a keyed property) or `,` or `}` (a shorthand one). A name after `:` is a value, never a property.
 */
const hasProperty = (object: readonly SourceToken[], name: string): boolean =>
  object[0]?.text === "{" &&
  withDepth(object).some(([t, depth], i) => {
    const before = object[i - 1]?.text;
    const next = object[i + 1]?.text;
    return depth === 1 && t.kind === ts.SyntaxKind.Identifier && t.text === name && (before === "{" || before === ",") && (next === ":" || next === "," || next === "}");
  });

/** Whether an argument is an object literal with the property, or names one the file declares. */
const objectWith = (arg: readonly SourceToken[], declared: ReadonlyMap<string, readonly SourceToken[]>, name: string): boolean =>
  hasProperty(arg, name) || (arg.length === 1 && arg[0].kind === ts.SyntaxKind.Identifier && hasProperty(declared.get(arg[0].text) ?? [], name));

const DECLARATIONS = new Set(["const", "let", "var"]);

/** The object literals a file declares by name: `name = {…}`, and `const name: <type> = {…}` with its type skipped. */
const declaredObjects = (tokens: readonly SourceToken[]): ReadonlyMap<string, readonly SourceToken[]> => {
  const declared = new Map<string, readonly SourceToken[]>();
  const record = (name: string, at: number): void => {
    if (tokens[at]?.text === "{") declared.set(name, tokens.slice(at, argumentsAt(tokens, at).end));
  };
  tokens.forEach((t, i) => {
    if (t.kind !== ts.SyntaxKind.Identifier) return;
    if (tokens[i + 1]?.text === "=") return record(t.text, i + 2);
    if (tokens[i + 1]?.text !== ":" || !DECLARATIONS.has(tokens[i - 1]?.text ?? "")) return;
    let depth = 0;
    for (let j = i + 2; j < tokens.length; j++) {
      const u = tokens[j].text;
      if (OPEN.has(u)) depth++;
      if (CLOSE.has(u)) depth--;
      if (depth < 0 || (depth === 0 && u === ";")) return;
      if (depth === 0 && u === "=") return record(t.text, j + 1);
    }
  });
  return declared;
};

const isFunction = (arg: readonly SourceToken[]): boolean =>
  arg[0]?.text === "function" || arg[0]?.text === "async" || withDepth(arg).some(([t, depth]) => depth === 0 && t.text === "=>");

const TEST_CALLS = new Set(["test", "it", "describe"]);
const MODIFIERS = new Set(["only", "skip", "todo"]);

/**
 * The per-test timeouts a test file sets: (a) a test, it or describe call whose options argument is an object literal
 * with a timeout property; (b) one whose options argument names an object literal with a timeout property the file
 * declares; (c) a Vitest it or test call whose last argument, after its function, is a number or a name; (d)
 * test.setTimeout(, t.timeout, and vi.setConfig( with testTimeout. Nothing else is one: Effect.timeout, a child
 * process's timeout and fixture data are not.
 */
export const findTimeoutOverrides = (text: string): readonly TimeoutOverride[] => {
  const tokens = testSourceTokens(text);
  const declared = declaredObjects(tokens);
  const found: TimeoutOverride[] = [];
  tokens.forEach((t, i) => {
    const before = tokens[i - 1]?.text;
    if (before !== "." && textsAt(tokens, i, "test", ".", "setTimeout")) {
      found.push({ line: t.line, form: "test.setTimeout" });
    }
    if (before !== "." && textsAt(tokens, i, "t", ".", "timeout")) found.push({ line: t.line, form: "t.timeout" });
    if (textsAt(tokens, i, "vi", ".", "setConfig", "(")) {
      const first = argumentsAt(tokens, i + 3).args[0];
      if (first !== undefined && objectWith(first, declared, "testTimeout")) found.push({ line: t.line, form: "vi.setConfig testTimeout" });
    }
    if (t.kind !== ts.SyntaxKind.Identifier || !TEST_CALLS.has(t.text) || before === ".") return;
    let open = i + 1;
    while (tokens[open]?.text === "." && MODIFIERS.has(tokens[open + 1]?.text ?? "")) open += 2;
    if (tokens[open]?.text !== "(") return;
    const { args } = argumentsAt(tokens, open);
    const options = args.find((arg) => objectWith(arg, declared, "timeout"));
    if (options !== undefined) {
      found.push({ line: t.line, form: `${t.text} options with timeout` });
      return;
    }
    const last = args[args.length - 1];
    const positional = t.text !== "describe" && args.length >= 3 && last.length === 1 &&
      (last[0].kind === ts.SyntaxKind.NumericLiteral || last[0].kind === ts.SyntaxKind.Identifier) && isFunction(args[args.length - 2]);
    if (positional) found.push({ line: t.line, form: `${t.text} positional timeout` });
  });
  return found;
};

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
export const timeoutOverridesUnder = (root: URL): readonly string[] =>
  auditedSourceFiles(root).flatMap((file) =>
    findTimeoutOverrides(fs.readFileSync(new URL(file, root), "utf8")).map((o) => `${file}:${o.line} ${o.form}`));

export interface WallClockRead {
  readonly line: number;
  readonly read: string;
}

/** Every executable read of the computer's clock in a source text. */
export const findWallClockReads = (text: string): readonly WallClockRead[] => {
  const tokens = testSourceTokens(text);
  const at = (i: number, ...texts: readonly string[]): boolean => textsAt(tokens, i, ...texts);
  return tokens.flatMap((t, i): WallClockRead[] => {
    if (tokens[i - 1]?.text === ".") return [];
    if (at(i, "Date", ".", "now", "(")) return [{ line: t.line, read: "Date.now()" }];
    if (at(i, "performance", ".", "now", "(")) return [{ line: t.line, read: "performance.now()" }];
    if (at(i, "process", ".", "hrtime")) return [{ line: t.line, read: "process.hrtime" }];
    if (at(i, "new", "Date", "(", ")")) return [{ line: t.line, read: "new Date()" }];
    return [];
  });
};
