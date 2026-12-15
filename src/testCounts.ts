/**
 * The counts of a test run as Interloq reports them (issue #39): what one command that ran reported, and the counts file
 * a final command writes to the path Interloq names in `COUNTS_FILE_VARIABLE`. Pure, also imported by the browser,
 * `scripts/test-all.ts` and `e2e/`, so it imports nothing but `effect`. A command whose runner counts nothing, a build or a
 * type check, carries no number: `Uncounted` has no field for one.
 */
import { Effect, Option, Result, Schema } from "effect";
import { SUITE_OUTCOMES, type SuiteOutcome } from "./suite.ts";

/** The environment variable naming the file a final command writes its counts to. */
export const COUNTS_FILE_VARIABLE = "INTERLOQ_TEST_COUNTS_FILE";

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER));

/** Passed, failed and skipped tests, each as the runner reported it. */
export const TestCountsSchema = Schema.Struct({ passed: Count, failed: Count, skipped: Count });
export type TestCounts = Readonly<{ passed: number; failed: number; skipped: number }>;

export const COMMAND_SCOPES = ["whole", "selection"] as const;
/** Whether a command ran all of its tests or a selection of them. */
export type CommandScope = (typeof COMMAND_SCOPES)[number];
export const COMMAND_OUTCOMES = ["passed", "failed"] as const;
export type CommandOutcome = (typeof COMMAND_OUTCOMES)[number];

const CommandName = Schema.String.check(Schema.isPattern(/\S/u));

export const CommandReportSchema = Schema.Union([
  Schema.Struct({
    _tag: Schema.Literal("Counted"),
    name: CommandName,
    outcome: Schema.Literals(COMMAND_OUTCOMES),
    scope: Schema.Literals(COMMAND_SCOPES),
    counts: TestCountsSchema,
  }),
  Schema.Struct({ _tag: Schema.Literal("Uncounted"), name: CommandName, outcome: Schema.Literals(COMMAND_OUTCOMES) }),
]);
/** One command that ran: counted by its runner, or not (a build, a type check, a runner that reported nothing). */
export type CommandReport =
  | Readonly<{ _tag: "Counted"; name: string; outcome: CommandOutcome; scope: CommandScope; counts: TestCounts }>
  | Readonly<{ _tag: "Uncounted"; name: string; outcome: CommandOutcome }>;

export const CountsFileSchema = Schema.Struct({ version: Schema.Literal(2), commands: Schema.NonEmptyArray(CommandReportSchema) });
export type CountsFile = Readonly<{ version: 2; commands: readonly [CommandReport, ...CommandReport[]] }>;

/** Both formats of the counts file refuse a property they do not name. */
const STRICT = { onExcessProperty: "error" } as const;
const decodeFile = Schema.decodeUnknownResult(Schema.fromJsonString(CountsFileSchema), STRICT);

/** A counts file's text decoded, or why it is not one. */
export const decodeCountsFile = (text: string): Result.Result<CountsFile, string> =>
  Result.mapError(decodeFile(text), (error) => error.message);

export const encodeCountsFile = (file: CountsFile): string => `${JSON.stringify(file, null, 2)}\n`;

/** A counted command whose passed count fell between two runs. */
export type Fall = Readonly<{ name: string; before: number; after: number }>;

/** Each command counted in both lists whose passed count fell: a change, never a verdict. */
export const fallenCounts = (before: readonly CommandReport[], after: readonly CommandReport[]): readonly Fall[] =>
  after.flatMap((now, i): Fall[] => {
    if (now._tag !== "Counted" || after.findIndex((r) => r.name === now.name) !== i) return [];
    const earlier = before.find((r) => r.name === now.name);
    return earlier !== undefined && earlier._tag === "Counted" && now.counts.passed < earlier.counts.passed
      ? [{ name: now.name, before: earlier.counts.passed, after: now.counts.passed }]
      : [];
  });

/**
 * What a suite run's command reported of its counts: the commands it wrote, nothing (it wrote no counts file, or a file
 * that ended no part), or a file that did not decode, whose reason is kept in the record alone and said nowhere.
 */
export type SuiteReported =
  | Readonly<{ _tag: "Reported"; commands: readonly [CommandReport, ...CommandReport[]] }>
  | Readonly<{ _tag: "NotReported" }>
  | Readonly<{ _tag: "Unreadable"; reason: string }>;
const SuiteReportedSchema = Schema.Union([
  Schema.Struct({ _tag: Schema.Literal("Reported"), commands: Schema.NonEmptyArray(CommandReportSchema) }),
  Schema.Struct({ _tag: Schema.Literal("NotReported") }),
  Schema.Struct({ _tag: Schema.Literal("Unreadable"), reason: Schema.String }),
]);
// Issue #261: the counts file as lines, so a suite announces its parts before it runs them and records each start and end.

const ISO_SHAPE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d+)?(Z|([+-])(\d{2}):(\d{2}))$/u;

const daysIn = (year: number, month: number): number =>
  month === 2 ? (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;

/** Whether a text is a real ISO instant: its shape, and each field within its range. */
const realIsoTime = (text: string): boolean => {
  const m = ISO_SHAPE.exec(text);
  if (m === null) return false;
  const [year, month, day, hour, minute, second] = [m[1], m[2], m[3], m[4], m[5], m[6]].map(Number) as [number, number, number, number, number, number];
  const offsetOk = m[8] === "Z" || (Number(m[10]) <= 23 && Number(m[11]) <= 59);
  return (
    month >= 1 && month <= 12 && day >= 1 && day <= daysIn(year, month) && hour <= 23 && minute <= 59 && second <= 59 && offsetOk &&
    Number.isFinite(Date.parse(text))
  );
};

/** A real ISO instant, as a line's writer observed it. */
export const IsoTime = Schema.String.check(Schema.isPattern(ISO_SHAPE), Schema.makeFilter((t: string) => realIsoTime(t)));

export const SUITE_LINE_VERSION = 3;
export const CLOSED_STATES = ["unfinished", "notRun"] as const;
export type ClosedState = (typeof CLOSED_STATES)[number];

export const SuiteLineSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("parts"),
    version: Schema.Literal(SUITE_LINE_VERSION),
    names: Schema.NonEmptyArray(CommandName),
    at: IsoTime,
  }),
  Schema.Struct({ kind: Schema.Literal("started"), name: CommandName, at: IsoTime }),
  Schema.Struct({ kind: Schema.Literal("ended"), report: CommandReportSchema, at: IsoTime }),
  Schema.Struct({ kind: Schema.Literal("closed"), name: CommandName, state: Schema.Literals(CLOSED_STATES), at: IsoTime }),
]);
/**
 * One line of a counts file: the announcement of the parts (always the first line), a part's start, a part's end with its
 * report, or a part Interloq closed after the suite run ended without its end (`closed`, written by Interloq alone).
 */
export type SuiteLine =
  | Readonly<{ kind: "parts"; version: typeof SUITE_LINE_VERSION; names: readonly [string, ...string[]]; at: string }>
  | Readonly<{ kind: "started"; name: string; at: string }>
  | Readonly<{ kind: "ended"; report: CommandReport; at: string }>
  | Readonly<{ kind: "closed"; name: string; state: ClosedState; at: string }>;

/** One line's text: compact JSON and a newline, so a line is complete exactly when it ends with one. */
export const encodeSuiteLine = (line: SuiteLine): string => `${JSON.stringify(line)}\n`;

/** A part's state: not started, running, ended with its report, started and stopped at the run's end, or never run. */
export type SuitePartState =
  | Readonly<{ _tag: "NotStarted" }>
  | Readonly<{ _tag: "Running"; startedAt: string }>
  | Readonly<{ _tag: "Ended"; startedAt: string | null; endedAt: string; report: CommandReport }>
  | Readonly<{ _tag: "Unfinished"; startedAt: string; endedAt: string }>
  | Readonly<{ _tag: "NotRun" }>;
export type SuitePart = Readonly<{ name: string; state: SuitePartState }>;

export const SuitePartStateSchema = Schema.Union([
  Schema.Struct({ _tag: Schema.Literal("NotStarted") }),
  Schema.Struct({ _tag: Schema.Literal("Running"), startedAt: IsoTime }),
  Schema.Struct({ _tag: Schema.Literal("Ended"), startedAt: Schema.NullOr(IsoTime), endedAt: IsoTime, report: CommandReportSchema }),
  Schema.Struct({ _tag: Schema.Literal("Unfinished"), startedAt: IsoTime, endedAt: IsoTime }),
  Schema.Struct({ _tag: Schema.Literal("NotRun") }),
]);
export const SuitePartSchema = Schema.Struct({ name: CommandName, state: SuitePartStateSchema });

type PartEvent = Exclude<SuiteLine, { kind: "parts" }>;
type Transition = Readonly<{
  from: readonly SuitePartState["_tag"][];
  applies: (line: PartEvent) => boolean;
  next: (line: PartEvent, state: SuitePartState) => SuitePartState;
}>;

const startedAtOf = (state: SuitePartState): string | null => (state._tag === "Running" || state._tag === "Unfinished" ? state.startedAt : null);

/** Every transition a part's lines may follow; a part Ended, Unfinished or NotRun takes no further line. */
export const TRANSITIONS: readonly Transition[] = [
  { from: ["NotStarted"], applies: (l) => l.kind === "started", next: (l) => ({ _tag: "Running", startedAt: l.at }) },
  {
    from: ["NotStarted", "Running"],
    applies: (l) => l.kind === "ended",
    next: (l, s) => (l.kind === "ended" ? { _tag: "Ended", startedAt: startedAtOf(s), endedAt: l.at, report: l.report } : s),
  },
  {
    from: ["Running"],
    applies: (l) => l.kind === "closed" && l.state === "unfinished",
    next: (l, s) => ({ _tag: "Unfinished", startedAt: startedAtOf(s) ?? l.at, endedAt: l.at }),
  },
  { from: ["NotStarted"], applies: (l) => l.kind === "closed" && l.state === "notRun", next: () => ({ _tag: "NotRun" }) },
];

/**
 * A counts file's lines in file order, the first the announcement. With `whole` false only complete lines are read; with
 * `whole` true a non-blank final fragment is read too. None where no complete line is an announcement.
 */
export const readSuiteLines = (
  text: string,
  whole: boolean,
): Result.Result<Option.Option<readonly [SuiteLine, ...SuiteLine[]]>, string> => {
  const segments = text.split("\n");
  const tail = segments[segments.length - 1] ?? "";
  const texts = whole && !BLANK_TAIL.test(tail) ? segments : segments.slice(0, -1);
  const [first, ...rest] = texts;
  if (first === undefined) return Result.succeed(Option.none());
  const head = decodeLine(first);
  if (Result.isFailure(head) || head.success.kind !== "parts") return Result.succeed(Option.none());
  const announced = head.success;
  if (new Set(announced.names).size !== announced.names.length) return Result.fail(`the announcement names a part twice: ${first}`);
  const read = rest.reduce<Result.Result<ReadState, string>>(
    (state, lineText, i) =>
      Result.flatMap(state, ({ lines, parts }) =>
        Result.flatMap(
          Result.mapError(decodeLine(lineText), (error) => `line ${i + 2} is not a counts line: ${error.message}`),
          (line): Result.Result<ReadState, string> => {
            if (line.kind === "parts") return Result.fail(`line ${i + 2} announces the parts a second time`);
            const name = partNameOf(line);
            const part = parts.find((p) => p.name === name);
            if (part === undefined) return Result.fail(`line ${i + 2} names a part not announced: ${name}`);
            if (transitionOf(part.state, line) === undefined) return Result.fail(`line ${i + 2} cannot follow ${part.state._tag} of ${name}`);
            return Result.succeed({ lines: [...lines, line], parts: appliedLine(parts, line) });
          },
        ),
      ),
    Result.succeed({ lines: [announced], parts: appliedLine([], announced) }),
  );
  return Result.map(read, ({ lines }) => Option.some(lines as readonly [SuiteLine, ...SuiteLine[]]));
};

type ReadState = Readonly<{ lines: readonly SuiteLine[]; parts: readonly SuitePart[] }>;
const BLANK_TAIL = /^[ \t\r]*$/u;
const decodeLine = Schema.decodeUnknownResult(Schema.fromJsonString(SuiteLineSchema), STRICT);
const partNameOf = (line: PartEvent): string => (line.kind === "ended" ? line.report.name : line.name);
const transitionOf = (state: SuitePartState, line: PartEvent): Transition | undefined =>
  TRANSITIONS.find((t) => t.from.includes(state._tag) && t.applies(line));

/** The parts after one accepted line: the announcement gives every part NotStarted, every other line its transition. */
export const appliedLine = (parts: readonly SuitePart[], line: SuiteLine): readonly SuitePart[] => {
  if (line.kind === "parts") return line.names.map((name) => ({ name, state: { _tag: "NotStarted" } }));
  const name = partNameOf(line);
  return parts.map((part) => {
    if (part.name !== name) return part;
    const transition = transitionOf(part.state, line);
    return transition === undefined ? part : { name, state: transition.next(line, part.state) };
  });
};

/** The parts the lines give. */
export const partsOf = (lines: readonly SuiteLine[]): readonly SuitePart[] => lines.reduce(appliedLine, []);

/** The parts closed at a suite run's end: running ones unfinished, unstarted ones not run, and the lines recording it. */
export const closedParts = (parts: readonly SuitePart[], at: string): Readonly<{ parts: readonly SuitePart[]; lines: readonly SuiteLine[] }> => {
  const lines = parts.flatMap((part): SuiteLine[] =>
    part.state._tag === "Running"
      ? [{ kind: "closed", name: part.name, state: "unfinished", at }]
      : part.state._tag === "NotStarted"
        ? [{ kind: "closed", name: part.name, state: "notRun", at }]
        : [],
  );
  return { parts: lines.reduce(appliedLine, parts), lines };
};

/** What Interloq writes to a counts file at a suite run's end. */
export type ClosingWrite =
  | Readonly<{ _tag: "Nothing" }>
  | Readonly<{ _tag: "Append"; text: string }>
  | Readonly<{ _tag: "Rewrite"; text: string; droppedFragment: boolean }>;

export const closingWrite = (text: string, closed: readonly SuiteLine[]): ClosingWrite => {
  const cut = text.lastIndexOf("\n") + 1;
  const prefix = text.slice(0, cut);
  const tail = text.slice(cut);
  const added = closed.map(encodeSuiteLine).join("");
  const nothing: ClosingWrite = { _tag: "Nothing" };
  if (tail === "") return closed.length === 0 ? nothing : { _tag: "Append", text: added };
  if (BLANK_TAIL.test(tail)) return closed.length === 0 ? nothing : { _tag: "Rewrite", text: prefix + added, droppedFragment: false };
  if (Result.isSuccess(readSuiteLines(text, true))) return closed.length === 0 ? nothing : { _tag: "Append", text: `\n${added}` };
  if (Result.isSuccess(readSuiteLines(text, false))) return { _tag: "Rewrite", text: prefix + added, droppedFragment: true };
  return nothing;
};

/** How often Interloq reads a running suite's counts file. */
export const SUITE_PARTS_POLL_MS = 500;

/** Interloq's record of suite run n (`suite-<n>.json`), so a later run's counts can be compared with this one's. */
export const SuiteRecordSchema = Schema.Struct({
  version: Schema.Literal(2),
  suite: Schema.Int,
  command: Schema.String,
  result: Schema.Literals(SUITE_OUTCOMES),
  reported: SuiteReportedSchema,
  parts: Schema.Array(SuitePartSchema).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
});
export type SuiteRecord = Readonly<{
  version: 2;
  suite: number;
  command: string;
  result: SuiteOutcome;
  reported: SuiteReported;
  parts: readonly SuitePart[];
}>;

/**
 * What a suite run's counts file, read or absent, reports: the legacy file's commands; else the ended parts of an
 * announced file in announcement order, nothing where it ended no part or there is no file, or why it cannot be read.
 */
export const suiteReportedOf = (text: Option.Option<string>): SuiteReported =>
  Option.match(text, {
    onNone: (): SuiteReported => ({ _tag: "NotReported" }),
    onSome: (t) =>
      Result.match(decodeCountsFile(t), {
        onSuccess: (file): SuiteReported => ({ _tag: "Reported", commands: file.commands }),
        onFailure: (legacy): SuiteReported =>
          Result.match(readSuiteLines(t, true), {
            onFailure: (reason): SuiteReported => ({ _tag: "Unreadable", reason }),
            onSuccess: (lines) =>
              Option.match(lines, {
                onNone: (): SuiteReported => ({ _tag: "Unreadable", reason: `not a counts file: ${legacy}` }),
                onSome: (ls): SuiteReported => {
                  const [first, ...rest] = partsOf(ls).flatMap((p) => (p.state._tag === "Ended" ? [p.state.report] : []));
                  return first === undefined ? { _tag: "NotReported" } : { _tag: "Reported", commands: [first, ...rest] };
                },
              }),
          }),
      }),
  });

