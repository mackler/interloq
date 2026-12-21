// Issue #273 (Q3): the rail shows why another cycle follows a cycle with no issue: the batch of corrections made in place
// under its cycle while the loop runs, and under the loop's summary once it finished, worded by batchRailLine; W2-R2-1:
// in each state the events established.
import { flushSync, mount, unmount } from "svelte";
import { afterEach, expect, test } from "vitest";
import TimelineRail from "./components/TimelineRail.svelte";
import { batchRailLine, type BatchShown } from "../../src/prompts.ts";
import { railView } from "./rail.ts";
import { emptyRun, type RoundGroup, type TimelineEntry } from "./state.ts";

let mounted: ReturnType<typeof mount>[] = [];
afterEach(() => {
  for (const m of mounted) unmount(m);
  mounted = [];
  document.body.innerHTML = "";
});

const cycle = (round: number) => ({ round, raised: 0, counted: 0, reviewIds: [] });
const entryWith = (group: RoundGroup): TimelineEntry => ({
  phase: { kind: "work", n: 1 }, label: "Code review", groups: [group], steps: [], state: group.done ? "done" : "active", plan: null,
  began: "2026-12-11T00:00:00.000Z", ended: group.done ? "2026-12-11T00:10:00.000Z" : null, currentStep: null, lastStarted: null, acted: [], record: null,
  result: null, counts: [], parts: null,
});
const show = (group: RoundGroup): HTMLElement => {
  const entry = entryWith(group);
  const run = { ...emptyRun(1), timeline: [entry] };
  const root = document.createElement("div");
  document.body.appendChild(root);
  mounted.push(mount(TimelineRail, { target: root, props: { timeline: [entry], busy: false, rail: railView(run, false, false), onToggle: () => {} } }));
  flushSync();
  return root;
};
const group = (batches: readonly BatchShown[], done: boolean): RoundGroup => ({ subject: { work: 1 }, heading: "Code review", rounds: [cycle(1), cycle(2), cycle(3)], corrections: 1, result: done ? "converged" : null, done, batches });

// W2-R2-1: each state of a batch, from its scheduled announcement to its review.
const all = { round: 2, reviewed: ["A"], withoutReview: [] };
const mixed = { round: 2, reviewed: ["A"], withoutReview: ["B"] };
const CASES: readonly BatchShown[] = [
  { _tag: "Scheduled", batch: all, ended: false },
  { _tag: "Made", batch: { round: 2, reviewed: [], withoutReview: ["A"] }, outcome: { round: 2, made: ["A"], notMade: [] }, review: "none" },
  { _tag: "Made", batch: mixed, outcome: { round: 2, made: ["A", "B"], notMade: [] }, review: "pending" },
  { _tag: "Made", batch: all, outcome: { round: 2, made: ["A"], notMade: [] }, review: "reviewed" },
  { _tag: "Made", batch: all, outcome: { round: 2, made: ["A"], notMade: [] }, review: "notReviewed" },
  { _tag: "Scheduled", batch: all, ended: true },
  { _tag: "Legacy", batch: all },
];

test("a scheduled batch's line says the corrections are being made", () => {
  const root = show(group([CASES[0]!], false));
  expect(root.querySelector("[data-batch]")?.textContent).toBe("Making corrections in place after cycle 2.");
});

test("while the loop runs, each case's line stands right after its cycle's line", () => {
  for (const batch of CASES) {
    const root = show(group([batch], false));
    const line = root.querySelector("[data-batch]");
    expect(line?.textContent).toBe(batchRailLine(batch));
    expect(line?.previousElementSibling?.textContent).toContain("2");
    expect(line?.previousElementSibling?.hasAttribute("data-cycle")).toBe(true);
    expect(line?.nextElementSibling?.hasAttribute("data-cycle")).toBe(true);
    document.body.innerHTML = "";
  }
});

test("once the loop finished, the line stands after its summary", () => {
  for (const batch of CASES) {
    const root = show(group([batch], true));
    const line = root.querySelector("[data-batch]");
    expect(line?.textContent).toBe(batchRailLine(batch));
    expect(line?.previousElementSibling?.hasAttribute("data-summary")).toBe(true);
    document.body.innerHTML = "";
  }
  const root = show(group([CASES[1]!], true));
  const line = root.querySelector("[data-batch]");
  expect(line?.previousElementSibling?.hasAttribute("data-summary")).toBe(true);
});

test("the line wraps within the rail's column", () => {
  const root = show(group([CASES[2]!], false));
  const style = getComputedStyle(root.querySelector("[data-batch]")!);
  expect(style.overflowWrap).toBe("anywhere");
  expect(style.minWidth).toBe("0px");
});
