// Issue #39 (S10, decision Q2): the Full test suite row on the rail. Closed it shows passed or failed as before; opened,
// one line per command that counts tests, its text the one commandReportText gives; a click asks to open the row's
// shared scope.
import { flushSync, mount, unmount } from "svelte";
import { afterEach, describe, expect, test } from "vitest";
import TimelineRail from "./components/TimelineRail.svelte";
import { commandReportText, suiteResultText } from "../../src/prompts.ts";
import type { CommandReport } from "../../src/testCounts.ts";
import { emptyUiState, type UiScope, withFlag } from "../../src/uiState.ts";
import { railView } from "./rail.ts";
import { emptyRun, type TimelineEntry } from "./state.ts";

let mounted: ReturnType<typeof mount>[] = [];
afterEach(() => {
  for (const m of mounted) unmount(m);
  mounted = [];
  document.body.innerHTML = "";
});

const unit: CommandReport = { _tag: "Counted", name: "npm run test:unit", outcome: "passed", scope: "whole", counts: { passed: 10, failed: 0, skipped: 1 } };
const web: CommandReport = { _tag: "Counted", name: "npm run test:web", outcome: "passed", scope: "whole", counts: { passed: 300, failed: 0, skipped: 3 } };
const build: CommandReport = { _tag: "Uncounted", name: "npm run build", outcome: "passed" };
const entry: TimelineEntry = {
  phase: { kind: "suite", n: 1 }, label: "Full test suite", groups: [], steps: [], state: "done", plan: null,
  began: "2026-11-03T00:00:00.000Z", ended: "2026-11-03T00:10:00.000Z", currentStep: null, lastStarted: null, acted: [], record: null,
  result: "passed", counts: [build, unit, web], parts: null,
};
const scope: UiScope = { _tag: "RailPhase", phase: "suite-1" };

const show = (open: boolean, toggles: Array<[UiScope, boolean]> = []): HTMLElement => showWith(open ? withFlag(emptyUiState, { scope, open: true }) : emptyUiState, toggles);
const showWith = (ui: typeof emptyUiState, toggles: Array<[UiScope, boolean]> = []): HTMLElement => {
  const run = { ...emptyRun(1), timeline: [entry], ui };
  const root = document.createElement("div");
  document.body.appendChild(root);
  mounted.push(mount(TimelineRail, { target: root, props: { timeline: [entry], busy: false, rail: railView(run, false, false), onToggle: (s: UiScope, o: boolean) => void toggles.push([s, o]) } }));
  flushSync();
  return root;
};

describe("the Full test suite row (issue #39)", () => {
  test("closed by the developer's choice: its result and no count line; a click asks to open its scope", () => {
    const toggles: Array<[UiScope, boolean]> = [];
    const root = showWith(withFlag(emptyUiState, { scope, open: false }), toggles);
    expect(root.querySelector("[data-phase-result]")?.textContent).toBe(suiteResultText("passed"));
    expect(root.querySelector("[data-suite-counts]")).toBeNull();
    root.querySelector<HTMLButtonElement>(".rail-toggle")!.click();
    expect(toggles).toEqual([[scope, true]]);
  });
  test("issue #261 (S14): untouched, a counts-only row is open with its count lines, and a click asks to close it", () => {
    const toggles: Array<[UiScope, boolean]> = [];
    const root = showWith(emptyUiState, toggles);
    expect([...root.querySelectorAll("[data-suite-counts] li")].map((li) => li.textContent)).toEqual([commandReportText(unit), commandReportText(web)]);
    root.querySelector<HTMLButtonElement>(".rail-toggle")!.click();
    expect(toggles).toEqual([[scope, false]]);
  });
  test("open: one line per counted command, each its commandReportText, the result still on the row", () => {
    const root = show(true);
    expect(root.querySelector("[data-phase-result]")?.textContent).toBe(suiteResultText("passed"));
    const lines = [...root.querySelectorAll("[data-suite-counts] li")].map((li) => li.textContent);
    expect(lines).toEqual([commandReportText(unit), commandReportText(web)]);
  });
});

// Issue #261 (S33): with parts the row is an open disclosure whose region lists each part by name, and no count lines.
describe("the Full test suite row with parts (issue #261)", () => {
  const partsEntry: TimelineEntry = {
    ...entry,
    state: "active",
    ended: null,
    result: null,
    parts: { forecast: false, parts: [{ name: "npm run a", state: { _tag: "NotStarted" } }, { name: "npm run b", state: { _tag: "NotStarted" } }, { name: "npm run c", state: { _tag: "NotStarted" } }] },
  };
  const showParts = (ui = emptyUiState): HTMLElement => {
    const run = { ...emptyRun(1), timeline: [partsEntry], ui };
    const root = document.createElement("div");
    document.body.appendChild(root);
    mounted.push(mount(TimelineRail, { target: root, props: { timeline: [partsEntry], busy: false, rail: railView(run, false, false), onToggle: () => {} } }));
    flushSync();
    return root;
  };
  test("open while untouched, each part with its name inside the region its button controls, and no count lines", () => {
    const root = showParts();
    expect(root.querySelectorAll("[data-suite-part]").length).toBe(3);
    const toggle = root.querySelector<HTMLButtonElement>(".rail-toggle")!;
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const region = document.getElementById(toggle.getAttribute("aria-controls")!)!;
    expect([...region.querySelectorAll("[data-suite-part] [data-part-name]")].map((n) => n.textContent)).toEqual(["npm run a", "npm run b", "npm run c"]);
    expect(root.querySelector("[data-suite-counts]")).toBeNull();
  });
  test("closed by the developer's choice, the parts are not shown", () => {
    const root = showParts(withFlag(emptyUiState, { scope, open: false }));
    expect(root.querySelector("[data-suite-part]")).toBeNull();
  });
});

// Issue #261 (S6): each part's mark, named for assistive technology, its time, its note and, once ended, its counts.
import { vi } from "vitest";
import { partCountsText, SUITE_PART_STATE_LABEL } from "../../src/prompts.ts";
import { soFarText } from "./rail.ts";
import type { SuitePart } from "../../src/testCounts.ts";
describe("each part's mark, time, note and counts (issue #261)", () => {
  const T0 = "2026-11-26T09:00:00.000Z";
  const T1 = "2026-11-26T09:01:05.000Z";
  const NOW = Date.parse("2026-11-26T09:02:00.000Z");
  const whole: CommandReport = { _tag: "Counted", name: "npm run a", outcome: "passed", scope: "whole", counts: { passed: 12, failed: 0, skipped: 3 } };
  const selected: CommandReport = { _tag: "Counted", name: "npm run b", outcome: "failed", scope: "selection", counts: { passed: 4, failed: 1, skipped: 0 } };
  const rows = (parts: SuitePart[], forecast = false): HTMLElement[] => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const e: TimelineEntry = { ...entry, state: "active", ended: null, result: null, counts: [], parts: { forecast, parts: parts as [SuitePart, ...SuitePart[]] } };
    const root = document.createElement("div");
    document.body.appendChild(root);
    mounted.push(mount(TimelineRail, { target: root, props: { timeline: [e], busy: false, rail: railView({ ...emptyRun(1), timeline: [e] }, false, false), onToggle: () => {} } }));
    flushSync();
    vi.useRealTimers();
    return [...root.querySelectorAll<HTMLElement>("[data-suite-part]")];
  };
  const mark = (row: HTMLElement) => row.querySelector<HTMLElement>("[data-part-mark]")!;
  const text = (row: HTMLElement, attr: string) => row.querySelector(`[${attr}]`)?.textContent?.trim() ?? "";
  test("not started, running with its indicator and time, then passed and failed with their glyphs", () => {
    const three = rows([{ name: "npm run a", state: { _tag: "NotStarted" } }, { name: "npm run b", state: { _tag: "NotStarted" } }, { name: "npm run c", state: { _tag: "NotStarted" } }]);
    expect(three.map((r) => [mark(r).dataset.mark, mark(r).textContent?.trim(), mark(r).getAttribute("role"), mark(r).getAttribute("aria-label")])).toEqual(
      Array.from({ length: 3 }, () => ["notStarted", "○", "img", SUITE_PART_STATE_LABEL.notStarted]),
    );
    const [running] = rows([{ name: "npm run a", state: { _tag: "Running", startedAt: T0 } }]);
    expect(mark(running!).dataset.mark).toBe("running");
    const indicator = mark(running!).firstElementChild!;
    expect([indicator.getAttribute("role"), indicator.getAttribute("aria-label")]).toEqual(["progressbar", SUITE_PART_STATE_LABEL.running]);
    expect(text(running!, "data-part-time")).toBe(soFarText({ began: T0 }, NOW));
    expect(running!.getAttribute("aria-current")).toBe("step");
    const [p, f] = rows([
      { name: "npm run a", state: { _tag: "Ended", startedAt: T0, endedAt: T1, report: whole } },
      { name: "npm run b", state: { _tag: "Ended", startedAt: T0, endedAt: T1, report: selected } },
    ]);
    expect([mark(p!).dataset.mark, mark(p!).textContent?.trim(), mark(f!).dataset.mark, mark(f!).textContent?.trim()]).toEqual(["passed", "✓", "failed", "✕"]);
  });
  test("two parts running at once each carry the indicator", () => {
    const both = rows([{ name: "npm run a", state: { _tag: "Running", startedAt: T0 } }, { name: "npm run b", state: { _tag: "Running", startedAt: T0 } }]);
    expect(both.map((r) => mark(r).dataset.mark)).toEqual(["running", "running"]);
  });
  test("an early end: unfinished with ◐ and a fixed time, not run with its note, nothing running", () => {
    const [u, n] = rows([{ name: "npm run a", state: { _tag: "Unfinished", startedAt: T0, endedAt: T1 } }, { name: "npm run b", state: { _tag: "NotRun" } }]);
    expect([mark(u!).dataset.mark, mark(u!).textContent?.trim()]).toEqual(["unfinished", "◐"]);
    expect(text(u!, "data-part-time")).toBe("took 1:05");
    expect([mark(n!).dataset.mark, text(n!, "data-part-note")]).toEqual(["notRun", "not run"]);
    expect([u, n].some((r) => mark(r!).dataset.mark === "running")).toBe(false);
  });
  test("a forecast's parts are noted as expected", () => {
    const [x] = rows([{ name: "npm run a", state: { _tag: "NotStarted" } }], true);
    expect(text(x!, "data-part-note")).toBe("expected");
  });
  test("every mark but the running one is an image named by its state", () => {
    const shown = rows([
      { name: "npm run a", state: { _tag: "NotStarted" } },
      { name: "npm run b", state: { _tag: "Ended", startedAt: T0, endedAt: T1, report: whole } },
      { name: "npm run c", state: { _tag: "Ended", startedAt: T0, endedAt: T1, report: selected } },
      { name: "npm run d", state: { _tag: "Unfinished", startedAt: T0, endedAt: T1 } },
      { name: "npm run e", state: { _tag: "NotRun" } },
    ]);
    const states = ["notStarted", "passed", "failed", "unfinished", "notRun"] as const;
    expect(shown.map((r) => [mark(r).getAttribute("role"), mark(r).getAttribute("aria-label")])).toEqual(states.map((s) => ["img", SUITE_PART_STATE_LABEL[s]]));
    const [expected] = rows([{ name: "npm run a", state: { _tag: "NotStarted" } }], true);
    expect([mark(expected!).getAttribute("role"), mark(expected!).getAttribute("aria-label")]).toEqual(["img", SUITE_PART_STATE_LABEL.expected]);
  });
  test("an ended counted part shows its counts, a part not ended none", () => {
    const [a, b, c] = rows([
      { name: "npm run a", state: { _tag: "Ended", startedAt: T0, endedAt: T1, report: whole } },
      { name: "npm run b", state: { _tag: "Ended", startedAt: T0, endedAt: T1, report: selected } },
      { name: "npm run c", state: { _tag: "Running", startedAt: T0 } },
    ]);
    expect(text(a!, "data-part-counts")).toBe("12 passed, 0 failed, 3 skipped");
    expect(text(b!, "data-part-counts")).toBe("4 passed, 1 failed, 0 skipped (a selection)");
    expect(text(a!, "data-part-counts")).toBe(partCountsText(whole._tag === "Counted" ? whole.counts : { passed: 0, failed: 0, skipped: 0 }, "whole"));
    expect(text(b!, "data-part-counts")).toBe(partCountsText(selected._tag === "Counted" ? selected.counts : { passed: 0, failed: 0, skipped: 0 }, "selection"));
    expect(text(c!, "data-part-counts")).toBe("");
    const unended = rows([
      { name: "npm run a", state: { _tag: "NotStarted" } },
      { name: "npm run b", state: { _tag: "Running", startedAt: T0 } },
      { name: "npm run c", state: { _tag: "Unfinished", startedAt: T0, endedAt: T1 } },
      { name: "npm run d", state: { _tag: "NotRun" } },
    ]);
    expect(unended.map((r) => r.querySelector("[data-part-counts]"))).toEqual([null, null, null, null]);
    const [forecast] = rows([{ name: "npm run a", state: { _tag: "NotStarted" } }], true);
    expect(forecast!.querySelector("[data-part-counts]")).toBeNull();
  });
});

// Issue #261 (S45, W1-R1-1): a forecast taken from a legacy counts file may repeat a command's name; its rows render,
// keyed by position, live and in a replay alike, and give way to the announced parts and to the phase's end.
import { reduce, initialState, shownRun, type ViewState } from "./state.ts";
import { PREPARATION_VIEW_OFF } from "../../src/preparationSwitch.ts";
import { helloChain } from "./testChain.ts";
import type { RunEvent, ServerMessage, Stamped } from "../../src/protocol.ts";
import type { UiEvent } from "../../src/uiEvents.ts";
describe("a forecast repeating a command's name (issue #261, S45)", () => {
  const hello: ServerMessage = { type: "hello", preparation: PREPARATION_VIEW_OFF, chain: helloChain, location: "/p", current: { refinement: [], implementation: 1 }, incarnation: "a" };
  const started: RunEvent = { _tag: "Started", project: "/p", location: "/p", task: "the task", mode: "implementation", item: { id: "1", title: "the task" } };
  const notified = (event: UiEvent): RunEvent => ({ _tag: "Notified", event });
  const suite = { kind: "suite", n: 1 } as const;
  const stamp = (events: readonly RunEvent[]): Stamped[] => events.map((event, s) => ({ time: new Date(Date.UTC(2026, 10, 26, 9, 0, s)).toISOString(), event }));
  const views = (events: readonly RunEvent[]): ViewState[] => {
    const all = [started, ...events];
    const live: ServerMessage[] = [hello, { type: "replay", ui: [], runs: [] }, ...stamp(all).map(({ time, event }, seq): ServerMessage => ({ type: "event", run: 1, seq, time, event }))];
    const replay: ServerMessage[] = [hello, { type: "replay", ui: [], runs: [{ id: 1, events: stamp(all) }] }];
    return [live.reduce(reduce, initialState), replay.reduce(reduce, initialState)];
  };
  const forecast = notified({ _tag: "SuiteParts", phase: suite, forecast: true, parts: [{ name: "npm test", state: { _tag: "NotStarted" } }, { name: "npm test", state: { _tag: "NotStarted" } }] });
  const began = notified({ _tag: "PhaseBegan", phase: suite });
  const render = (view: ViewState): HTMLElement => {
    const run = shownRun(view, "implementation").run!;
    const root = document.createElement("div");
    document.body.appendChild(root);
    expect(() => mounted.push(mount(TimelineRail, { target: root, props: { timeline: run.timeline, busy: false, rail: railView(run, false, false), onToggle: () => {} } }))).not.toThrow();
    flushSync();
    return root;
  };
  const partRows = (root: HTMLElement) => [...root.querySelectorAll("[data-suite-part]")].map((r) => [r.querySelector("[data-part-name]")?.textContent, r.querySelector("[data-part-note]")?.textContent?.trim()]);
  test("its two rows render, each named npm test and noted expected", () => {
    for (const view of views([began, forecast])) expect(partRows(render(view))).toEqual([["npm test", "expected"], ["npm test", "expected"]]);
  });
  test("announced parts replace it; an empty SuiteParts and the phase's end leave no part row", () => {
    const announced = notified({ _tag: "SuiteParts", phase: suite, forecast: false, parts: [{ name: "npm run a", state: { _tag: "NotStarted" } }] });
    for (const view of views([began, forecast, announced])) expect(partRows(render(view))).toEqual([["npm run a", undefined]]);
    for (const view of views([began, forecast, notified({ _tag: "SuiteParts", phase: suite, forecast: false, parts: [] })])) expect(partRows(render(view))).toEqual([]);
    for (const view of views([began, forecast, notified({ _tag: "PhaseEnded", phase: suite, result: "passed" })])) expect(partRows(render(view))).toEqual([]);
  });
});

// Issue #261 (S46, W1-R1-S6-3): a collapsed running suite row's indicator says that parts are running, not that an agent
// is working.
import { AGENT_WORKING_LABEL } from "../../src/prompts.ts";
describe("a collapsed running suite row (issue #261, S46)", () => {
  test("its indicator is named Running and the running part, not with the agent wording", () => {
    const e: TimelineEntry = { ...entry, state: "active", ended: null, result: null, counts: [], parts: { forecast: false, parts: [{ name: "npm run test:unit", state: { _tag: "Running", startedAt: "2026-11-03T00:00:00.000Z" } }] } };
    const run = { ...emptyRun(1), timeline: [e], ui: withFlag(emptyUiState, { scope, open: false }) };
    const root = document.createElement("div");
    document.body.appendChild(root);
    mounted.push(mount(TimelineRail, { target: root, props: { timeline: [e], busy: false, rail: railView(run, false, false), onToggle: () => {} } }));
    flushSync();
    const name = root.querySelector("[data-collapsed] [data-running] [role=progressbar]")?.getAttribute("aria-label");
    expect(name).toBe("Running: npm run test:unit");
    expect(name).not.toContain(AGENT_WORKING_LABEL);
  });
});

// Issue #261 (S93, W2-R1-3-1): a running part's row is laid out as every other part's row; the collapsed summary's flex
// rule is the summary's alone.
describe("a running part's row layout (issue #261, S93)", () => {
  const T0 = "2026-11-03T00:00:00.000Z";
  const T1 = "2026-11-03T00:01:00.000Z";
  const mountWith = (parts: SuitePart[], ui = emptyUiState): HTMLElement => {
    const e: TimelineEntry = { ...entry, state: "active", ended: null, result: null, counts: [], parts: { forecast: false, parts: parts as [SuitePart, ...SuitePart[]] } };
    const root = document.createElement("div");
    document.body.appendChild(root);
    mounted.push(mount(TimelineRail, { target: root, props: { timeline: [e], busy: false, rail: railView({ ...emptyRun(1), timeline: [e], ui }, false, false), onToggle: () => {} } }));
    flushSync();
    return root;
  };
  test("the running row's display is not flex and equals the other rows'", () => {
    const report: CommandReport = { _tag: "Counted", name: "a", outcome: "passed", scope: "whole", counts: { passed: 12, failed: 0, skipped: 3 } };
    const root = mountWith([
      { name: "a", state: { _tag: "Ended", startedAt: T0, endedAt: T1, report } },
      { name: "b", state: { _tag: "Running", startedAt: T1 } },
      { name: "c", state: { _tag: "NotStarted" } },
    ]);
    const [first, running, third] = [...root.querySelectorAll<HTMLElement>("li[data-suite-part]")].map((li) => [li.dataset.suitePart, getComputedStyle(li).display]);
    expect(running, "the running part's row").not.toEqual(["running", "flex"]);
    expect([first![1], third![1]], "the other rows' display").toEqual([running![1], running![1]]);
  });
  test("the collapsed summary of a running suite still lays out as flex", () => {
    const root = mountWith([{ name: "b", state: { _tag: "Running", startedAt: T1 } }], withFlag(emptyUiState, { scope, open: false }));
    const summary = root.querySelector<HTMLElement>("[data-collapsed] [data-running]");
    expect(summary).not.toBeNull();
    expect(getComputedStyle(summary!).display).toBe("flex");
  });
});
