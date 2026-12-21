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
      if (node.kind !== ts.SyntaxKind.EndOfFileToken) {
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

/** Whether an object literal's tokens, `{` first, name a property at its top level. */
/** Each token with its bracket depth within `tokens`, an opening bracket counted at its own depth. */
const withDepth = (tokens: readonly SourceToken[]): readonly (readonly [SourceToken, number])[] => {
  let depth = 0;
  return tokens.map((t) => {
    if (OPEN.has(t.text)) depth++;
    if (CLOSE.has(t.text)) depth--;
    return [t, depth] as const;
  });
};

const hasProperty = (object: readonly SourceToken[], name: string): boolean =>
  withDepth(object).some(([t, depth], i) => {
    const next = object[i + 1]?.text;
    return depth === 1 && t.kind === ts.SyntaxKind.Identifier && t.text === name && (next === ":" || next === "," || next === "}") && object[i - 1]?.text !== ".";
  });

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
  const declared = new Map<string, readonly SourceToken[]>();
  tokens.forEach((t, i) => {
    if (t.kind === ts.SyntaxKind.Identifier && tokens[i + 1]?.text === "=" && tokens[i + 2]?.text === "{") {
      declared.set(t.text, tokens.slice(i + 2, argumentsAt(tokens, i + 2).end));
    }
  });
  const found: TimeoutOverride[] = [];
  tokens.forEach((t, i) => {
    const before = tokens[i - 1]?.text;
    if (t.kind === ts.SyntaxKind.Identifier && t.text === "test" && before !== "." && tokens[i + 1]?.text === "." && tokens[i + 2]?.text === "setTimeout") {
      found.push({ line: t.line, form: "test.setTimeout" });
    }
    if (t.text === "t" && before !== "." && tokens[i + 1]?.text === "." && tokens[i + 2]?.text === "timeout") found.push({ line: t.line, form: "t.timeout" });
    if (t.text === "vi" && tokens[i + 1]?.text === "." && tokens[i + 2]?.text === "setConfig" && tokens[i + 3]?.text === "(") {
      const { end } = argumentsAt(tokens, i + 3);
      if (tokens.slice(i + 3, end).some((u) => u.text === "testTimeout")) found.push({ line: t.line, form: "vi.setConfig testTimeout" });
    }
    if (t.kind !== ts.SyntaxKind.Identifier || !TEST_CALLS.has(t.text) || before === ".") return;
    let open = i + 1;
    while (tokens[open]?.text === "." && MODIFIERS.has(tokens[open + 1]?.text ?? "")) open += 2;
    if (tokens[open]?.text !== "(") return;
    const { args } = argumentsAt(tokens, open);
    const options = args.find((arg) =>
      (arg[0].text === "{" && hasProperty(arg, "timeout")) ||
      (arg.length === 1 && arg[0].kind === ts.SyntaxKind.Identifier && hasProperty(declared.get(arg[0].text) ?? [], "timeout")));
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

/** Every .ts file under test/ and every *.test.ts file under web/src/, relative to the repository's root. */
export const testSourceFiles = (root: URL): readonly string[] => {
  const files = (dir: string): string[] =>
    fs.readdirSync(new URL(dir, root), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${dir}${e.name}/`) : [`${dir}${e.name}`]));
  return [...files("test/").filter((f) => f.endsWith(".ts")), ...files("web/src/").filter((f) => f.endsWith(".test.ts"))];
};
