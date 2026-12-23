// The records of an earlier implementation run of item 1, as test/earlierPlan.scenario.test.ts (issue #180),
// test/parkedMerge.scenario.test.ts (issue #185) and test/earlierStepRecord.scenario.test.ts (issue #292) read them.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { pathOf, type RunRoot } from "../src/artifacts.ts";
import * as prompts from "../src/prompts.ts";
import type { Baseline } from "../src/records.ts";
import { subjectHeading } from "../src/render.ts";
import type * as S from "../src/schema.ts";
import type { RecordedPlan } from "../src/schema.ts";

export const step = (id: string, number: number, status: RecordedPlan["stages"][number]["steps"][number]["status"]) => ({ id, number, label: `Step ${id}`, text: `The text of ${id}.`, status });
export const EARLIER_PLAN: RecordedPlan = { stages: [{ number: 1, title: "Plan", steps: [step("S1", 1, "done"), step("S2", 2, "started"), step("S3", 3, "pending")] }] };
export const revision = (plan: RecordedPlan) => ({ questions_for_user: [], plan: { stages: plan.stages.map((s) => ({ ...s, steps: s.steps.map(({ status: _, ...rest }) => rest) })) } });
export const treeOf = (repo: string): string => execFileSync("git", ["-C", repo, "write-tree"], { encoding: "utf8" }).trim();

export type Earlier = { agreed?: boolean; plan?: RecordedPlan; tree?: string; secondPhase?: boolean; executions?: readonly { phase: number; testFirst: readonly S.StepTestFirst[] }[] };
/** An earlier run of item 1 as its records leave it: a planning round without a response and, where it agreed, the block its loop writes. */
export const earlierRun = (repo: string, root: RunRoot, options: Earlier): Baseline => {
  const dir = path.join(repo, "plan-review", root);
  const round = (phase: number, n: number) => {
    fs.mkdirSync(path.join(dir, `planning-${phase}`), { recursive: true });
    fs.writeFileSync(path.join(dir, `planning-${phase}`, `round-${n}.json`), JSON.stringify({ version: 2, kind: "no_response", subject: `planning-${phase}`, phase, round: n, reconstructed: false, review: { issues: [] } }));
  };
  round(1, 1);
  if (options.secondPhase) round(2, 1);
  const agreedBlock = (options.agreed ?? true) ? prompts.reviewConvergedMarkdown(subjectHeading({ plan: 1 }), 1, prompts.PLAN_FILE_LABEL) : "";
  fs.writeFileSync(path.join(dir, "conversation.md"), `# Conversation record\n\n${agreedBlock}`);
  fs.writeFileSync(path.join(dir, "plan.json"), JSON.stringify({ version: 2, plan: options.plan ?? EARLIER_PLAN }));
  const baseline: Baseline = { version: 2, tree: options.tree ?? treeOf(repo), uncommitted: [], start_commit: null, time: "2025-12-31T00:00:00.000Z" };
  fs.writeFileSync(path.join(dir, "baseline.json"), JSON.stringify(baseline));
  for (const e of options.executions ?? []) writeEarlierExecution(repo, root, e.phase, e.testFirst);
  return baseline;
};

/** Issue #292: an earlier run's execution phase k, finished, its report holding the given test-first entries. */
export const writeEarlierExecution = (repo: string, root: RunRoot, phase: number, testFirst: readonly S.StepTestFirst[]): void => {
  const file = path.join(repo, "plan-review", root, pathOf({ kind: "execution", phase }));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const outcome: S.ExecOutcome = { status: "finished", summary: "", question: "", remainingWork: "", userInput: null, checks: [], testFirst };
  fs.writeFileSync(file, JSON.stringify(outcome));
};
