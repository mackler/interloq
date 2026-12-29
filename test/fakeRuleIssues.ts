// Issue #296: the filing of an amendment's issue in memory, for the tests of the filing's retry and of the amendment's
// phase: every POST recorded, a scripted failure before an operation, or after a POST whose issue was created.
import { Effect, Layer, Option, Ref } from "effect";
import { type AmendmentIssue, amendmentKeyIn } from "../src/amendment.ts";
import { type FiledIssue, RuleIssues, type RuleIssuesShape, type TrackerError } from "../src/services.ts";

type Failure = Readonly<{ operation: "open" | "find"; error: TrackerError; when: "before" | "after" }>;
type State = Readonly<{ issues: readonly (AmendmentIssue & { number: number })[]; opened: readonly AmendmentIssue[]; finds: number; failures: readonly Failure[] }>;

export type FakeRuleIssues = Readonly<{
  layer: Layer.Layer<RuleIssues>;
  shape: RuleIssuesShape;
  /** Every POST, whether it created an issue or not. */
  opened: () => Promise<readonly AmendmentIssue[]>;
  /** The issues the repository holds. */
  issues: () => Promise<readonly (AmendmentIssue & { number: number })[]>;
  finds: () => Promise<number>;
  failNext: (error: TrackerError) => Promise<void>;
  failFindNext: (error: TrackerError) => Promise<void>;
  /** The next POST creates its issue, and its answer is lost with `error`. */
  failAfterNext: (error: TrackerError) => Promise<void>;
}>;

const FIRST_NUMBER = 400;

export const makeFakeRuleIssues = (): FakeRuleIssues => {
  const ref = Ref.makeUnsafe<State>({ issues: [], opened: [], finds: 0, failures: [] });
  const take = (operation: Failure["operation"]): Effect.Effect<Failure | null> =>
    Ref.modify(ref, (s): [Failure | null, State] => {
      const i = s.failures.findIndex((f) => f.operation === operation);
      return i < 0 ? [null, s] : [s.failures[i]!, { ...s, failures: s.failures.filter((_, j) => j !== i) }];
    });
  const filed = (n: number): FiledIssue => ({ number: n, url: null });
  const shape: RuleIssuesShape = {
    open: (issue) =>
      Effect.gen(function* () {
        const failure = yield* take("open");
        yield* Ref.update(ref, (s) => ({ ...s, opened: [...s.opened, issue] }));
        if (failure !== null && failure.when === "before") return yield* Effect.fail(failure.error);
        const number = yield* Ref.modify(ref, (s): [number, State] => {
          const n = FIRST_NUMBER + s.issues.length;
          return [n, { ...s, issues: [...s.issues, { ...issue, number: n }] }];
        });
        if (failure !== null) return yield* Effect.fail(failure.error);
        return filed(number);
      }),
    find: (key) =>
      Effect.gen(function* () {
        const failure = yield* take("find");
        yield* Ref.update(ref, (s) => ({ ...s, finds: s.finds + 1 }));
        if (failure !== null) return yield* Effect.fail(failure.error);
        const issues = (yield* Ref.get(ref)).issues;
        return Option.map(Option.fromNullishOr(issues.find((i) => amendmentKeyIn(i.body) === key)), (i) => filed(i.number));
      }),
  };
  const run = <A>(e: Effect.Effect<A>): Promise<A> => Effect.runPromise(e);
  const fail = (operation: Failure["operation"], when: Failure["when"]) => (error: TrackerError) => run(Ref.update(ref, (s) => ({ ...s, failures: [...s.failures, { operation, error, when }] })));
  return {
    layer: Layer.succeed(RuleIssues, shape),
    shape,
    opened: () => run(Effect.map(Ref.get(ref), (s) => s.opened)),
    issues: () => run(Effect.map(Ref.get(ref), (s) => s.issues)),
    finds: () => run(Effect.map(Ref.get(ref), (s) => s.finds)),
    failNext: fail("open", "before"),
    failFindNext: fail("find", "before"),
    failAfterNext: fail("open", "after"),
  };
};
