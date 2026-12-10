// Issue #264: the notice of a long wait for a usage limit, mounted in jsdom, alone and in the dashboard.
import { type Component, flushSync, mount, unmount } from "svelte";
import { afterEach, describe, expect, test } from "vitest";
import LongWaitNotice from "./components/LongWaitNotice.svelte";
import Dashboard from "./components/Dashboard.svelte";
import * as prompts from "../../src/prompts.ts";
import type { LongWaitNotice as Notice } from "./longWait.ts";
import { emptyRun, type RunView } from "./state.ts";

let mounted: ReturnType<typeof mount>[] = [];
afterEach(() => {
  for (const m of mounted) unmount(m);
  mounted = [];
  document.body.innerHTML = "";
});
const show = <P extends Record<string, any>>(component: Component<P>, props: P): HTMLElement => {
  const target = document.createElement("div");
  document.body.appendChild(target);
  mounted.push(mount(component, { target, props }));
  flushSync();
  return target;
};
const FROM = Date.UTC(2026, 10, 11, 23, 7);
const UNTIL = FROM + 6 * 86_400_000 + 18 * 3_600_000;
const URL = "https://chatgpt.com/codex/settings/usage";
const notice = (more: Partial<Notice> = {}): Notice => ({ agent: "codex", limitType: "codex_usage_limit", fromMs: FROM, untilMs: UNTIL, url: URL, mode: "implementation", ...more });

describe("the long-wait notice", () => {
  test("a six-day wait names its end and how far off, links the refusal's address, and says what Stop task does", () => {
    const root = show(LongWaitNotice, { notice: notice() });
    const el = root.querySelector("[data-long-wait-notice]");
    expect(el?.getAttribute("role")).toBe("note");
    expect(el?.getAttribute("aria-label")).toBe(prompts.LONG_WAIT_NOTICE_LABEL);
    const text = el?.textContent ?? "";
    expect(text).toContain(prompts.longWaitEndText("codex", "codex_usage_limit", FROM, UNTIL));
    expect(text).toContain("2026-11-18 17:07 UTC");
    expect(text).toContain(prompts.longWaitStopText("implementation"));
    const link = el?.querySelector("a");
    expect(link?.getAttribute("href")).toBe(URL);
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(text.replace(/\s+/g, " ")).toContain(prompts.longWaitCreditsText(URL));
  });

  test("without an address it shows the text with no link; a refinement says its own Stop task text", () => {
    const root = show(LongWaitNotice, { notice: notice({ url: null, mode: "refinement" }) });
    const el = root.querySelector("[data-long-wait-notice]");
    expect(el?.querySelector("a")).toBe(null);
    expect(el?.textContent).toContain(prompts.longWaitCreditsText(null));
    expect(el?.textContent).toContain(prompts.longWaitStopText("refinement"));
  });

  test("issue #264: the credits paragraph comes first, before the end paragraph, with and without a link", () => {
    for (const url of [URL, null]) {
      const root = show(LongWaitNotice, { notice: notice({ url }) });
      const paragraphs = [...(root.querySelector("[data-long-wait-notice]")?.querySelectorAll("p") ?? [])].map((p) => (p.textContent ?? "").replace(/\s+/g, " "));
      expect(paragraphs[0]).toBe(prompts.longWaitCreditsText(url));
      expect(paragraphs[1]).toBe(prompts.longWaitEndText("codex", "codex_usage_limit", FROM, UNTIL));
    }
  });

  test("the full dashboard shows it right under the status line; the compact one does not", () => {
    const run: RunView = {
      ...emptyRun(1),
      mode: "implementation",
      item: { id: "264", title: "t" },
      limitWaits: [{ agent: "codex", purpose: "review", limitType: "codex_usage_limit", basis: { kind: "reset", assumedZone: null }, fromMs: FROM, untilMs: UNTIL, waitId: 2, refusalUrl: URL, refusals: 1, firstRefusalMs: FROM, latestRefusalMs: FROM }],
    };
    const full = show(Dashboard, { run, answersOpen: false, onAnswers: () => {} });
    const status = full.querySelector("[data-status]")?.closest(".line");
    const shown = full.querySelector("[data-long-wait-notice]");
    expect(shown).not.toBe(null);
    expect(status?.nextElementSibling).toBe(shown);
    const compact = show(Dashboard, { run, answersOpen: false, onAnswers: () => {}, compact: true });
    expect(compact.querySelector("[data-long-wait-notice]")).toBe(null);
  });
});

// Issue #264 (the developer's decision on W1-R1-S5-3 and W2-R1-S12-1): exactly one element marks how far down the notice
// the region above the live panel must reach: the link where the notice has one, else its credits paragraph.
describe("the notice's reserve", () => {
  test("with an address exactly the link carries data-long-wait-reserve; without one exactly the credits paragraph does", () => {
    const withUrl = show(LongWaitNotice, { notice: notice() });
    const marked = withUrl.querySelectorAll("[data-long-wait-reserve]");
    expect(marked.length).toBe(1);
    expect(marked[0]?.tagName).toBe("A");
    const without = show(LongWaitNotice, { notice: notice({ url: null }) });
    const other = without.querySelectorAll("[data-long-wait-reserve]");
    expect(other.length).toBe(1);
    expect(other[0]?.tagName).toBe("P");
    expect(other[0]?.textContent).toBe(prompts.longWaitCreditsText(null));
  });
});
