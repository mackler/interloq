import { flushSync, mount, unmount } from "svelte";
import { afterEach, describe, expect, test } from "vitest";
import Dashboard from "./components/Dashboard.svelte";
import * as prompts from "../../src/prompts.ts";
import { plainBlocks, plainPieces } from "../../src/pieces.ts";
import type { PresentedQuestion } from "../../src/question.ts";
import { shownOf } from "./test-setup.ts";
import type { ProcessKey } from "../../src/liveOutput.ts";
import { applyOutput, COMPACT_PANEL_LINES, EMPTY_PANEL, type LivePanel } from "./livePanel.ts";
import { type AnsweredEntry, type Dashboard as DashboardView, emptyDashboard, emptyRun, foldEvent, type RunView } from "./state.ts";
import type { LimitWaitBasis } from "../../src/limitReset.ts";
import type { UiEvent } from "../../src/uiEvents.ts";

// Issue #22: the "You and Interloq" panel as a dashboard, mounted in jsdom.
let mounted: ReturnType<typeof mount>[] = [];
afterEach(() => {
  for (const m of mounted) unmount(m);
  mounted = [];
  document.body.innerHTML = "";
});

const question: PresentedQuestion = {
  number: 3,
  origin: { kind: "relayed" },
  context: { blocks: plainBlocks("The context."), by: "agent" },
  history: [],
  explanations: [shownOf({ id: "z", term: "zod", senses: ["A library."] })],
  question: [{ text: "Which ", ref: "", code: false }, { text: "zod", ref: "z", code: false }, { text: "?", ref: "", code: false }],
  options: [{ label: plainPieces("A"), description: plainPieces("a"), figure: null, answer: { token: "1" } }],
  attached: { kind: "request", blocks: [{ kind: "code", text: "npm i zod" }] },
  decision: null,
};
const entry = (i: number, asked: AnsweredEntry["asked"] = { _tag: "NotShown" }): AnsweredEntry => ({ key: `1-${i}`, asked, answer: `answer **${i}**` });

const runWith = (dashboard: Partial<DashboardView>, more: Partial<RunView> = {}): RunView => ({
  ...emptyRun(1),
  item: { id: "22", title: "The dashboard" },
  dashboard: { ...emptyDashboard, ...dashboard },
  ...more,
});

const mountDashboard = (run: RunView, extra: { compact?: boolean; answersOpen?: boolean } = {}) => {
  const toggles: boolean[] = [];
  const props = $state({ run, answersOpen: extra.answersOpen ?? false, compact: extra.compact ?? false, onAnswers: (open: boolean) => void toggles.push(open) });
  const target = document.createElement("div");
  document.body.appendChild(target);
  mounted.push(mount(Dashboard, { target, props }));
  flushSync();
  return { target, props, toggles };
};

describe("the dashboard", () => {
  test("its header is the item's headline, and the panel's name before Started", () => {
    const { target } = mountDashboard(runWith({}));
    expect(target.querySelector("h2")?.textContent).toBe(prompts.itemHeadline("22", "The dashboard"));
    expect(target.querySelector("section")?.getAttribute("aria-label")).toBe("You and Interloq");
    const before = mountDashboard({ ...emptyRun(2) });
    expect(before.target.querySelector("h2")?.textContent).toBe("You and Interloq");
  });

  test("the model lines are shown once named", () => {
    expect(mountDashboard(runWith({})).target.querySelector("[data-models]")).toBe(null);
    const { target } = mountDashboard(runWith({ models: { claude: "Claude Code model: x", codex: "Codex model: y", claudeReviewer: null } }));
    expect(target.querySelector("[data-models]")?.textContent).toMatch(/Claude Code model: x.*Codex model: y/s);
    expect(target.querySelector("[data-models]")?.textContent).not.toMatch(/reviewer/);
  });

  // Issue #276: the Claude Code reviewer's model line, once named.
  test("the Claude Code reviewer's model line is shown once named", () => {
    const { target } = mountDashboard(runWith({ models: { claude: "Claude Code model: x", codex: null, claudeReviewer: "Claude Code reviewer model: z" } }));
    expect(target.querySelector("[data-models]")?.textContent).toMatch(/Claude Code model: x.*Claude Code reviewer model: z/s);
  });

  test("the status's text, Idle's text, and the countdown of each wait", () => {
    expect(mountDashboard(runWith({ status: { _tag: "Interloq", text: "Planning began." } })).target.querySelector("[data-status]")?.textContent).toBe("Planning began.");
    expect(mountDashboard(runWith({})).target.querySelector("[data-status]")?.textContent).toBe(prompts.NO_AGENT_WORKING);
    const now = Date.now();
    const retry = mountDashboard(runWith({ status: { _tag: "Activity", text: "Codex — retry" } }, { retry: { agent: "codex", purpose: "review", text: "retry", wait: { fromMs: now - 1000, untilMs: now + 60_000, waitId: 1 } } }));
    expect(retry.target.querySelector("[data-retry-wait]")).not.toBe(null);
    const limit = mountDashboard(runWith({}, { limitWaits: [{ agent: "claude", purpose: "planning", limitType: null, basis: { kind: "reset", assumedZone: null }, fromMs: now - 1000, untilMs: now + 60_000, waitId: 2, refusalUrl: null }] }));
    expect(limit.target.querySelector("[data-limit-wait]")).not.toBe(null);
  });

  test("Claude Code's latest message is rendered Markdown with its heading", () => {
    const { target } = mountDashboard(runWith({ claude: { heading: "Clarification", body: "**bold**", running: [] } }));
    const region = target.querySelector("[data-claude]");
    expect(region?.querySelector("strong")?.textContent).toBe("bold");
    expect(region?.textContent).toMatch(/Claude/);
    expect(region?.textContent).toMatch(/Clarification/);
    expect(mountDashboard(runWith({})).target.querySelector("[data-claude]")).toBe(null);
  });

  // Issue #40: the note on a message written while Claude Code's commands had not ended.
  test("Claude Code's latest message carries the note naming the commands running when it was written, and none otherwise", () => {
    const { target } = mountDashboard(runWith({ claude: { heading: null, body: "tests passed", running: ["npm test", "watch log"] } }));
    const note = target.querySelector("[data-claude] [data-claude-running]");
    expect(note?.querySelector("p")?.textContent).toBe(prompts.runningNoteLead(2));
    expect([...(note?.querySelectorAll("li") ?? [])].map((li) => li.textContent)).toEqual(["npm test", "watch log"]);
    const none = mountDashboard(runWith({ claude: { heading: null, body: "done", running: [] } }));
    expect(none.target.querySelector("[data-claude]")).not.toBe(null);
    expect(none.target.querySelector("[data-claude-running]")).toBe(null);
  });

  test("the last answer shows its question as presented, its attached material and its explanations, and the answer as Markdown", () => {
    const { target } = mountDashboard(runWith({ answers: [entry(1), entry(2, { _tag: "Question", question })] }));
    const last = target.querySelector("[data-last-answer]");
    expect(last?.textContent).toMatch(/Which zod\?/);
    expect(last?.textContent).toMatch(/npm i zod/);
    expect(last?.querySelector("[data-ref=z]")?.textContent).toBe("zod");
    expect(last?.querySelector("[data-your-answer] strong")?.textContent).toBe("2");
    expect(last?.textContent).toMatch(new RegExp(prompts.LAST_ANSWER_LABEL));
    const hinted = mountDashboard(runWith({ answers: [entry(1, { _tag: "Hint", hint: "Continue?" })] }));
    expect(hinted.target.querySelector("[data-last-answer]")?.textContent).toMatch(/Continue\?/);
  });

  test("every answer is under a heading closed at first, which reports a click and lists them in order when open", () => {
    const answers = [entry(1), entry(2), entry(3)];
    const closed = mountDashboard(runWith({ answers }));
    const button = closed.target.querySelector<HTMLButtonElement>("[data-answers-heading] button");
    expect(button?.getAttribute("aria-expanded")).toBe("false");
    expect(button?.textContent).toMatch(new RegExp(prompts.allAnswersHeading(3).replace(/[()]/g, "\\$&")));
    expect(closed.target.querySelector("[data-answers]")).toBe(null);
    button?.click();
    expect(closed.toggles).toEqual([true]);
    const open = mountDashboard(runWith({ answers }), { answersOpen: true });
    expect([...open.target.querySelectorAll("[data-answers] [data-answer]")].map((e) => e.querySelector("[data-your-answer]")?.textContent?.trim())).toEqual(["answer 1", "answer 2", "answer 3"]);
    expect(mountDashboard(runWith({})).target.querySelector("[data-answers-heading] button")).toBe(null);
  });

  test("the clarification's help is shown while set", () => {
    expect(mountDashboard(runWith({ clarificationHelp: "Type /done" })).target.querySelector("[data-clarification-help]")?.textContent).toBe("Type /done");
    expect(mountDashboard(runWith({})).target.querySelector("[data-clarification-help]")).toBe(null);
  });

  test("compact: the status, ellipsized with its whole text as its title, and the heading of every answer, nothing else", () => {
    const run = runWith({ status: { _tag: "Interloq", text: "A long line" }, models: { claude: "m", codex: null, claudeReviewer: null }, claude: { heading: null, body: "c", running: [] }, clarificationHelp: "h", answers: [entry(1), entry(2)] });
    const { target } = mountDashboard(run, { compact: true });
    const status = target.querySelector("[data-status]");
    expect(status?.textContent).toBe("A long line");
    expect(status?.getAttribute("title")).toBe("A long line");
    expect(status?.classList.contains("compact")).toBe(true);
    for (const attr of ["data-models", "data-claude", "data-last-answer", "data-clarification-help"]) expect(target.querySelector(`[${attr}]`), attr).toBe(null);
    expect(target.querySelector("h2")).toBe(null);
    expect(target.querySelector("section")?.getAttribute("aria-label")).toBe(prompts.DASHBOARD_COMPACT_NAME);
    expect(target.querySelector("[data-answers-heading] button")).not.toBe(null);
    const open = mountDashboard(run, { compact: true, answersOpen: true });
    expect(open.target.querySelectorAll("[data-answers] [data-answer]").length).toBe(2);
  });
});

// Issue #49: the live panel, plain preformatted text, in the full and the compact dashboard at all times.
describe("the live panel in the dashboard", () => {
  const mountWith = (output: LivePanel, compact = false) => {
    const target = document.createElement("div");
    document.body.appendChild(target);
    mounted.push(mount(Dashboard, { target, props: { run: runWith({}), answersOpen: false, compact, onAnswers: () => undefined, output } }));
    flushSync();
    return target;
  };
  const region = (target: HTMLElement) => target.querySelector(`section[aria-label="${prompts.LIVE_OUTPUT_NAME}"]`);
  const K = "claude:t1" as ProcessKey;

  test("a line with markup is shown as its characters, never as markup", () => {
    const panel = applyOutput(EMPTY_PANEL, { _tag: "Printed", key: K, name: "cat", text: "<b>x</b> `y`\n" });
    const screen = region(mountWith(panel))?.querySelector("[data-live-screen]");
    expect(screen?.textContent).toContain("<b>x</b> `y`");
    expect(screen?.querySelector("b")).toBe(null);
    expect(screen?.querySelector("code")).toBe(null);
  });

  // Issue #221: icons in place of the sentence headers, and no note.
  test("the empty header, a running process's icon, and neither the note nor the old headers", () => {
    expect(region(mountWith(EMPTY_PANEL))?.textContent).toContain(prompts.LIVE_OUTPUT_EMPTY);
    const running = applyOutput(EMPTY_PANEL, { _tag: "Started", key: K, name: "npm test" });
    const r = region(mountWith(running));
    expect(r?.querySelector(`[role="img"][aria-label="${prompts.outputRunningName("npm test", null)}"]`)).not.toBe(null);
    const ended = applyOutput(applyOutput(running, { _tag: "Printed", key: K, name: "npm test", text: "ok\n" }), { _tag: "Finished", key: K, name: "npm test", status: { _tag: "Exited", code: 0 } });
    const text = region(mountWith(ended))?.textContent ?? "";
    expect(text).toContain("ok");
    for (const old of ["Interloq does not write or check this text", "Still running", "No process is running"]) expect(text).not.toContain(old);
  });

  // Issue #200, requirements Q2: the compact panel is present only while a process runs, a silent one included.
  const eightLines = Array.from({ length: 8 }, (_, i) => i).reduce<LivePanel>(
    (p, i) => applyOutput(p, { _tag: "Printed", key: K, name: "ls", text: `line ${i}\n` }),
    EMPTY_PANEL,
  );
  const finished = applyOutput(eightLines, { _tag: "Finished", key: K, name: "ls", status: { _tag: "Succeeded" } });

  test("the compact dashboard's panel is four lines high while a process runs, and keeps every line", () => {
    const r = region(mountWith(eightLines, true));
    expect((r?.querySelector("[data-live-screen]") as HTMLElement | null)?.style.getPropertyValue("--shown")).toBe(String(COMPACT_PANEL_LINES));
    expect(r?.querySelectorAll("[data-live-line]").length).toBe(9);
    expect(r?.querySelector("[data-live-resize]")).toBe(null);
  });

  test("the compact dashboard's panel is absent once no process runs, though finished lines exist", () => {
    expect(region(mountWith(finished, true))).toBe(null);
  });

  test("the compact dashboard's panel is absent with nothing printed", () => {
    expect(region(mountWith(EMPTY_PANEL, true))).toBe(null);
  });

  test("the compact dashboard's panel shows a silent running process with the running header", () => {
    const silent = applyOutput(EMPTY_PANEL, { _tag: "Started", key: K, name: "npm test" });
    expect(region(mountWith(silent, true))?.querySelector(`[aria-label="${prompts.outputRunningName("npm test", null)}"]`)).not.toBe(null);
  });

  test("the full dashboard's panel stays with nothing running", () => {
    expect(region(mountWith(EMPTY_PANEL))).not.toBe(null);
    expect(region(mountWith(finished))).not.toBe(null);
  });
});

// Issue #264 (W2-R3-1): with two waits at once, the notice and Try again now concern the shown wait, and stay through the
// other wait's end.
describe("issue #264: overlapping waits on the dashboard", () => {
  const FROM = Date.now() - 1000;
  const T = new Date(FROM).toISOString();
  const waitOf = (wait: number, basis: LimitWaitBasis, untilMs: number, fromMs = FROM): UiEvent => ({ _tag: "UsageLimitWaiting", wait, agent: "codex", purpose: "review", limitType: "codex_usage_limit", basis, fromMs, untilMs, refusalUrl: "https://chatgpt.com/codex/settings/usage" });
  const RESET: LimitWaitBasis = { kind: "reset", assumedZone: null };
  const fold = (events: readonly UiEvent[]): RunView =>
    events.reduce(
      (r, event) => foldEvent(r, { time: T, event: { _tag: "Notified", event } }),
      foldEvent(emptyRun(1), { time: T, event: { _tag: "Started", task: "t", project: "/p", location: "/p", mode: "implementation", item: { id: "7", title: "t" } } as never }),
    );
  const mountWith = (run: RunView) => {
    const ended: number[] = [];
    const target = document.createElement("div");
    document.body.appendChild(target);
    mounted.push(mount(Dashboard, { target, props: { run, answersOpen: false, onAnswers: () => {}, onEndWait: (w: number) => void ended.push(w) } }));
    flushSync();
    return { target, ended };
  };
  const noticeOf = (target: HTMLElement) => target.querySelector(`[aria-label="${prompts.LONG_WAIT_NOTICE_LABEL}"]`);
  const A = waitOf(1, RESET, FROM + 2 * 86_400_000);
  const B = waitOf(2, RESET, FROM + 120_000);

  test("issue #264: the notice of A and Try again now stay through B's end, and the control ends A", () => {
    for (const events of [[A, B], [A, B, { _tag: "UsageLimitLifted", agent: "codex", limitType: "codex_usage_limit", waitedMs: 1 } as UiEvent, { _tag: "UsageLimitWaitEnded", wait: 2 } as UiEvent]]) {
      const { target, ended } = mountWith(fold(events));
      expect(noticeOf(target)).not.toBe(null);
      const button = target.querySelector<HTMLButtonElement>('button[name="end-wait"]');
      expect(button).not.toBe(null);
      button!.click();
      expect(ended).toEqual([1]);
    }
  });

  test("issue #264: with a long reset wait A near its end and a later-ending wait C with no known end, the countdown and notice concern A", () => {
    const longA = waitOf(1, RESET, FROM + 7_200_000);
    const C = waitOf(3, { kind: "noKnownEnd", attempt: 1, passed: null }, FROM + 7_200_000 + 270_000, FROM + 7_170_000);
    const { target, ended } = mountWith(fold([longA, C]));
    expect(noticeOf(target)).not.toBe(null);
    target.querySelector<HTMLButtonElement>('button[name="end-wait"]')!.click();
    expect(ended).toEqual([1]);
  });
});
