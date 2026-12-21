/// <reference types="vite/client" />
import { COMPLETED, HALTED, INTERRUPTED, SENT_BACK_NOTHING, endedEvent, endedMark } from "../../test/endingFixtures.ts";
import { PREPARATION_VIEW_OFF, type PreparationStatus } from "../../src/preparationSwitch.ts";
import { runRootOf } from "../../src/artifacts.ts";
import { type Component, createRawSnippet, flushSync, mount, unmount } from "svelte";
import { afterEach, describe, expect, test, vi } from "vitest";
import * as prompts from "../../src/prompts.ts";
import { ROLE_DISPLAY } from "../../src/agents.ts";
import { promptOf } from "../../src/userPrompts.ts";
import { elementViewsOf, viewOf } from "../../src/analysisView.ts";
import QuestionPane from "./components/QuestionPane.svelte";
import ItemList from "./components/ItemList.svelte";
import { startFrame } from "./tabs.ts";
import { TERMS_MODES } from "../../src/schema.ts";
import type { ClientMessage } from "../../src/protocol.ts";
import type { RunMode } from "../../src/runMode.ts";
import TimelineRail from "./components/TimelineRail.svelte";
import CircularIndeterminate from "./components/CircularIndeterminate.svelte";
import StatusLine from "./components/StatusLine.svelte";
import Dashboard from "./components/Dashboard.svelte";
import AnsweredQuestion from "./components/AnsweredQuestion.svelte";
import { decodeServer, listedItemOf, type ServerMessage } from "../../src/protocol.ts";
import { Result, Schema } from "effect";
import { GithubIssue, itemOf } from "../../src/githubIssues.ts";
import { GitlabIssue, itemOfIssue } from "../../src/gitlabIssues.ts";
import type { ItemId, TrackerItem } from "../../src/tracker.ts";
import { countOfKind, foreseenPhases, iterationsOf, phaseName, type UiEvent } from "../../src/uiEvents.ts";
import type { PresentedQuestion } from "../../src/question.ts";
import type { Block } from "../../src/schema.ts";
import { EXPANDED_MIN_WIDTH, floorPx } from "./layout.ts";
import TopBar from "./components/TopBar.svelte";
import MessageView from "./components/Message.svelte";
import ChatPanel from "./components/ChatPanel.svelte";
import { clockTime, fullTime, TOOLTIP_GRACE_MS } from "./time.ts";
import { type Disclosure, disclosureStateOf, railView, type RailView } from "./rail.ts";
import { emptyUiState, type UiScope, withFlag } from "../../src/uiState.ts";
import { callStartedAt, emptyRun, executing, initialState, type Message, reduce, type RoundGroup, type RunView, shownRun, type Status, type TimelineEntry, type TimelineStep, type ViewState, type Widget } from "./state.ts";
/** The run a mode's tab shows (issue #191). */
const runOf = (s: ViewState, mode: RunMode): RunView | null => shownRun(s, mode).run;
import { plainBlocks, plainPieces } from "../../src/pieces.ts";
import { tabTitle } from "./title.ts";
import { ownName } from "../../src/hostDir.ts";
import { faviconHref } from "./favicon.ts";
import { CHIME_TONES, resetChime, schemeColors } from "./alerts.ts";
import { type Mark, markedTabName, markGlyph, type Preferences } from "./notify.ts";
import { readPreferences, writePreferences } from "./storage.ts";
import { AudioContextStub, NotificationStub, shownOf } from "./test-setup.ts";
import { helloChain } from "./testChain.ts";
import { atWidth, FakeWebSocket, openApp, STARTED, stamp, TIME } from "./appHarness.ts";
import { DEFAULT_SETTINGS, OFF_SETTINGS, queueEdited } from "../../src/chain.ts";
import { FIXED_NOW, fixedNow } from "./fixedNow.ts";
const ref = (text: string, id: string) => ({ text, ref: id, code: false });

// Plan step 4.5: the components, mounted in jsdom.
let mounted: ReturnType<typeof mount>[] = [];
/** A status line's status from an activity text, as the reducer sets it (issue #22). */
const activityStatus = (text: string): Status => (text === "" ? { _tag: "Idle" } : { _tag: "Activity", text });
const show = <P extends Record<string, any>>(component: Component<P>, props: P) => {
  const target = document.createElement("div");
  document.body.appendChild(target);
  mounted.push(mount(component, { target, props }));
  flushSync();
  return target;
};
afterEach(() => {
  for (const m of mounted) unmount(m);
  mounted = [];
  document.body.innerHTML = "";
  localStorage.clear();
  vi.useRealTimers();
});
/** The answers a DecisionView mounted on its own renders under its heading (issue #133): none. */
const noAnswers = createRawSnippet(() => ({ render: () => "<div></div>" }));
const one = (root: ParentNode, selector: string): HTMLElement => {
  const el = root.querySelector<HTMLElement>(selector);
  if (el === null) throw new Error(`no element matching ${selector}`);
  return el;
};
/** Issue #290: opens the settings menu, where the alert switches and Stop task now stand. */
const openSettings = (root: ParentNode) => {
  const button = one(root, "button[name=settings]");
  if (button.getAttribute("aria-expanded") !== "true") button.click();
  flushSync();
  expect(button.getAttribute("aria-expanded")).toBe("true");
};
/** Issue #137: the question pane's section headed `heading`, a Disclosure, by its button's name. */
const sectionToggle = (root: ParentNode, heading: string): HTMLButtonElement | undefined => [...root.querySelectorAll<HTMLButtonElement>(".pane button.toggle")].find((b) => b.textContent?.trim() === heading);
/** Opens every collapsed section of the question pane, as the user does to read the context and the attached material. */
const openSections = (root: ParentNode) => {
  for (const b of root.querySelectorAll<HTMLButtonElement>(".pane button.toggle[aria-expanded=false]")) b.click();
  flushSync();
};
const type = (el: HTMLInputElement | HTMLTextAreaElement, text: string) => {
  el.value = text;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  flushSync();
};
const widget = (text: string, options: Widget["options"] = []): Widget => {
  const asked = { _tag: "Asked" as const, prompt: 7, ...promptOf(text), countdown: null, deciding: null, beside: null };
  return { asked, options, choices: asked.choices, question: null, presentedAt: null, hint: prompts.pagePromptText(asked.kind, text), countdown: null, held: true, decision: "none" };
};

// Issue #1: a message's time, shown in its header or, when grouped, given to assistive technology only.
describe("Message", () => {
  const ISO = "2026-09-27T14:03:27.000Z";
  const m = (showTime: boolean): Message => ({ key: "1-1", author: "reviewer", heading: "Plan review, round 1", body: "No issue.", format: "text", time: ISO, showTime, band: null });

  test("a shown time is in the header as <time datetime title>, visible", () => {
    const root = show(MessageView, { message: m(true) });
    const time = one(root, "header time") as HTMLTimeElement;
    expect(time.getAttribute("datetime")).toBe(ISO);
    expect(time.getAttribute("title")).toBe(fullTime(ISO));
    expect(time.textContent?.trim()).toBe(clockTime(ISO));
    expect(time.closest(".visually-hidden")).toBe(null);
  });

  test("a grouped message keeps its time for assistive technology and the title, visually hidden", () => {
    const root = show(MessageView, { message: m(false) });
    const time = one(root, "time") as HTMLTimeElement;
    expect(time.getAttribute("datetime")).toBe(ISO);
    expect(time.getAttribute("title")).toBe(fullTime(ISO));
    expect(time.textContent?.trim()).toBe(clockTime(ISO));
    expect(time.closest(".visually-hidden")).not.toBe(null);
  });

  test("the message adds no live region of its own", () => {
    for (const shown of [true, false]) expect(show(MessageView, { message: m(shown) }).querySelector("[aria-live]")).toBe(null);
  });
});

// Issue #5: Claude's messages are headed "Claude" and carry no "[claude]" prefix.
describe("Claude's messages", () => {
  // Issue #280: the message is headed by the role.
  test("a message of the implementer is headed Implementer", () => {
    const root = show(MessageView, { message: { key: "1-1", author: "implementer", heading: null, body: "x", format: "text", time: "2026-09-27T14:00:00.000Z", showTime: true, band: null } });
    expect(one(root, "header").textContent?.startsWith(ROLE_DISPLAY.implementer.name)).toBe(true);
  });

  test("the dashboard shows Claude's prose from the reducer as Claude's latest message, without the prefix (issue #22)", () => {
    const time = "2026-09-27T14:00:00.000Z";
    const state = [
      { type: "hello", preparation: PREPARATION_VIEW_OFF, chain: helloChain, location: "/p", current: { refinement: [1], implementation: null }, incarnation: "a" },
      { type: "event", run: 1, seq: 0, time, event: { _tag: "Started", project: "/p", location: "/p", task: "t", mode: "refinement", item: { id: "11", title: "t" } } },
      { type: "event", run: 1, seq: 1, time, event: { _tag: "Notified", event: { _tag: "ClaudeSaid", text: "done", running: [] } } },
    ].reduce((s, m) => reduce(s, m as Parameters<typeof reduce>[1]), initialState);
    const run = runOf(state, "refinement");
    if (run === null) throw new Error("no run");
    const root = show(Dashboard, { run, answersOpen: false, onAnswers: () => undefined });
    const region = one(root, "[data-claude]");
    expect(one(region, "header").textContent).toMatch(new RegExp(`^${ROLE_DISPLAY.implementer.name}`));
    expect(one(region, ".markdown").textContent?.trim()).toBe("done");
    expect(region.textContent).not.toContain("[claude]");
  });
});

// Issue #2: each author's article carries the class and data-author that its side rule in Message.svelte selects.
test("every author's message carries its author as class and data-author", () => {
  for (const author of ["implementer", "reviewer"] as const) {
    const root = show(MessageView, { message: { key: `1-${author}`, author, heading: null, body: "x", format: "text", time: "2026-09-27T14:00:00.000Z", showTime: true, band: null } });
    const article = one(root, "article");
    expect(article.classList.contains(author)).toBe(true);
    expect(article.dataset.author).toBe(author);
  }
});

// Issue #120: a tab's items, each with a button that starts the tab's run; the page never calls the tracker.
describe("ItemList", () => {
  const items = [
    { id: "120", title: "Two modes", excerpt: "Make the page two tabs.", url: "https://github.com/mackler/interloq/issues/120", sentBack: 0, preparation: null },
    { id: "121", title: "No address", excerpt: "", url: null, sentBack: 0, preparation: null },
  ];
  const listed = (props: Record<string, unknown> = {}) => show(ItemList, { mode: "refinement", items: { _tag: "Listed", items }, startable: { _tag: "Except", items: [] }, onStart: () => undefined, onRefresh: () => undefined, ...props });

  // Issue #219: a listing waiting out the tracker's rate limit shows its text, its countdown and Try again now, which
  // sends one frame for that wait and is then disabled.
  const waitOf = (listing: number, waitId: number, untilMs: number, fromMs = FIXED_NOW) => ({ listing, tracker: "GitLab", stated: true, fromMs, untilMs, waitId });
  test("a listing's rate-limit wait shows its text, countdown and Try again now, pressed once", () => {
    const ended: number[] = [];
    const sent = new Set<number>();
    const now = fixedNow();
    const props = { items: { _tag: "Loading" }, itemsWaits: [waitOf(1, 7, now + 30_000, now)], onEndItemsWait: (wait: number) => { ended.push(wait); sent.add(wait); }, endItemsWaitSent: (wait: number) => sent.has(wait) };
    const root = listed(props);
    const wait = root.querySelector("[data-items-wait]")!;
    expect(wait.textContent).toContain(prompts.itemsRateLimitText("GitLab", true));
    expect(wait.querySelector("[data-remaining]")).not.toBe(null);
    const button = wait.querySelector<HTMLButtonElement>("button[name=end-items-wait]")!;
    expect(button.textContent?.trim()).toBe(prompts.END_WAIT_LABEL);
    button.click();
    flushSync();
    expect(ended).toEqual([7]);
    expect(listed(props).querySelector<HTMLButtonElement>("button[name=end-items-wait]")!.disabled).toBe(true);
    expect(listed().querySelector("[data-items-wait]")).toBe(null);
  });

  // Work review 2 of issue #219 (W2-R1-1, P3-R1-1): one press ends every listing's wait still running and not yet sent,
  // and never a wait that already ran out.
  test("Try again now ends every running wait of the tab's listings once, and none that ran out", () => {
    const ended: number[] = [];
    const sent = new Set<number>();
    const now = fixedNow();
    const handlers = { onEndItemsWait: (wait: number) => { ended.push(wait); sent.add(wait); }, endItemsWaitSent: (wait: number) => sent.has(wait) };
    const both = { items: { _tag: "Loading" }, itemsWaits: [waitOf(1, 7, now + 30_000, now), waitOf(2, 8, now + 40_000, now)], ...handlers };
    listed(both).querySelector<HTMLButtonElement>("button[name=end-items-wait]")!.click();
    flushSync();
    expect([...ended].sort()).toEqual([7, 8]);
    expect(listed(both).querySelector<HTMLButtonElement>("button[name=end-items-wait]")!.disabled).toBe(true);
    ended.length = 0;
    const oneRanOut = { items: { _tag: "Loading" }, itemsWaits: [waitOf(3, 9, now - 1_000, now - 31_000), waitOf(4, 10, now + 30_000, now)], ...handlers };
    listed(oneRanOut).querySelector<HTMLButtonElement>("button[name=end-items-wait]")!.click();
    flushSync();
    expect(ended).toEqual([10]);
  });

  test("each item shows its id and title and its excerpt, and its button starts the tab's run with that item", () => {
    const started: unknown[] = [];
    const root = listed({ onStart: (item: unknown) => void started.push(item) });
    expect(root.textContent).toContain(prompts.itemHeadline("120", "Two modes"));
    expect(root.textContent).toContain("Make the page two tabs.");
    const buttons = [...root.querySelectorAll<HTMLButtonElement>("button[name=start]")];
    expect(buttons.map((b) => b.textContent?.trim())).toEqual([prompts.TAB_TEXTS.refinement.action, prompts.TAB_TEXTS.refinement.action]);
    buttons[1].click();
    expect(started).toEqual([items[1]]);
  });

  // Issue #125: the headline of an item with an address links to its page in the tracker, in a new tab, apart from the
  // start button; an item without one shows its headline as plain text.
  test("an item's headline is a link to its address that opens a new tab; an item without an address has none", () => {
    const root = listed();
    const rows = [...root.querySelectorAll("ul > li")];
    const link = rows[0].querySelector<HTMLAnchorElement>("a");
    expect(link?.getAttribute("href")).toBe(items[0].url);
    expect(link?.target).toBe("_blank");
    expect(link?.rel.split(/\s+/u)).toEqual(expect.arrayContaining(["noopener", "noreferrer"]));
    expect(link?.textContent?.trim()).toBe(prompts.itemHeadline("120", "Two modes"));
    expect(rows[1].querySelector("a")).toBeNull();
    expect(rows[1].querySelector("[data-headline]")?.textContent?.trim()).toBe(prompts.itemHeadline("121", "No address"));
  });

  test("following an item's link starts nothing", () => {
    const started: unknown[] = [];
    const root = listed({ onStart: (item: unknown) => void started.push(item) });
    const link = one(root, "ul > li a");
    link.addEventListener("click", (e) => e.preventDefault());
    link.click();
    expect(started).toEqual([]);
  });

  test("a row grows with its content: no fixed line count, no fixed height, nothing clamped or hidden", () => {
    const root = listed();
    expect(root.querySelector(".lines-1, .lines-2, .lines-3")).toBeNull();
    for (const row of root.querySelectorAll<HTMLElement>("ul > li")) {
      expect(getComputedStyle(row).height === "" || getComputedStyle(row).height === "auto").toBe(true);
      const texts = [row.querySelector<HTMLElement>("[data-headline]"), row.querySelector<HTMLElement>("[data-supporting]")].filter((e) => e !== null);
      expect(texts.length).toBeGreaterThan(0);
      for (const text of texts) {
        const style = getComputedStyle(text);
        expect(style.getPropertyValue("-webkit-line-clamp")).toBe("");
        expect(style.overflow).not.toBe("hidden");
        expect(style.textOverflow).not.toBe("ellipsis");
      }
    }
    // The CSS is the component's own: a row's minimum height is M3's one- or two-line height.
    expect(getComputedStyle(one(root, "ul > li")).minHeight).not.toBe("");
  });

  // Issue #125, the seam of the address: what an adapter reads from its tracker's response, listed by the server's own
  // listedItemOf, sent as the server sends a frame (JSON.stringify) and decoded as the page decodes it, is the href of
  // the row's link. Both sides derive from one source object per tracker.
  const LABELS = { unrefined: "u", refined: "r", implementing: "i", implemented: "d", deployed: "x" } as const;
  const githubSource = { number: 42, title: "GitHub issue", body: "Its body.", state: "open", labels: [{ name: "r" }], html_url: "https://github.com/mackler/interloq/issues/42" };
  const gitlabSource = { iid: 9, title: "GitLab issue", description: "Its description.", state: "opened", labels: ["r"], web_url: "https://gitlab.com/adammackler/iou-notes/-/issues/9" };
  const sources: readonly (readonly [string, () => TrackerItem, string])[] = [
    ["GitHub", () => Result.getOrThrow(itemOf(LABELS, Schema.decodeUnknownSync(GithubIssue)(githubSource))), githubSource.html_url],
    ["GitLab", () => Result.getOrThrow(itemOfIssue({ unrefined: "u", refined: "r", implementing: "i", implemented: "d" }, Schema.decodeUnknownSync(GitlabIssue)(gitlabSource))), gitlabSource.web_url],
  ];
  for (const [tracker, itemFrom, address] of sources) {
    test(`the address ${tracker}'s adapter reads is the href the page's row links to`, () => {
      const sent: ServerMessage = { type: "items", listing: 1, mode: "implementation", result: { _tag: "Listed", items: [listedItemOf(itemFrom(), 0)] } };
      const received = Result.getOrThrow(decodeServer(JSON.stringify(sent)));
      if (received.type !== "items" || received.result._tag !== "Listed") throw new Error("not a listing");
      const root = show(ItemList, { mode: "implementation", items: received.result, startable: { _tag: "Except", items: [] }, onStart: () => undefined, onRefresh: () => undefined });
      expect(one(root, "ul > li a").getAttribute("href")).toBe(address);
    });
  }

  test("while the mode's run is in progress, or offline, no item can be started", () => {
    for (const props of [{ startable: { _tag: "None" } }, { offline: true }]) expect([...listed(props).querySelectorAll<HTMLButtonElement>("button[name=start]")].every((b) => b.disabled)).toBe(true);
  });

  // Issue #191: an item whose refinement is in progress says so and cannot be started again; every other item can.
  test("an item being refined shows it and its start is disabled; another item's start is enabled", () => {
    const root = listed({ startable: { _tag: "Except", items: ["120"] } });
    const [first, second] = [...root.querySelectorAll("ul > li")];
    expect(first!.textContent).toContain(prompts.ITEM_IN_PROGRESS);
    expect(first!.querySelector<HTMLButtonElement>("button[name=start]")!.disabled).toBe(true);
    expect(second!.textContent).not.toContain(prompts.ITEM_IN_PROGRESS);
    expect(second!.querySelector<HTMLButtonElement>("button[name=start]")!.disabled).toBe(false);
  });

  // Issue #186 (F1): how many times Interloq sent an item back, beside it, in its text from sentBackCountText; none at 0.
  test("an item sent back twice shows the count beside it, and an item never sent back shows none", () => {
    const counted = [{ ...items[0]!, sentBack: 2, preparation: null }, items[1]!];
    const root = show(ItemList, { mode: "refinement", items: { _tag: "Listed", items: counted }, startable: { _tag: "Except", items: [] }, onStart: () => undefined, onRefresh: () => undefined });
    const [first, second] = [...root.querySelectorAll("ul > li")];
    expect(first!.querySelector(".trailing [data-sent-back]")?.textContent).toBe(prompts.sentBackCountText(2));
    expect(second!.querySelector("[data-sent-back]")).toBeNull();
    expect(prompts.sentBackCountText(1)).toBe("Sent back once");
    expect(prompts.sentBackCountText(2)).toBe("Sent back 2 times");
  });

  test("the empty state, the loading status, and the unavailable notice with Try again", () => {
    expect(show(ItemList, { mode: "implementation", items: { _tag: "Listed", items: [] }, startable: { _tag: "Except", items: [] }, onStart: () => undefined, onRefresh: () => undefined }).textContent).toContain(prompts.TAB_TEXTS.implementation.empty);
    expect(one(show(ItemList, { mode: "implementation", items: { _tag: "Loading" }, startable: { _tag: "Except", items: [] }, onStart: () => undefined, onRefresh: () => undefined }), "[role=status]").textContent).toContain(prompts.ITEMS_LOADING);
    const refreshed: string[] = [];
    const unavailable = show(ItemList, { mode: "refinement", items: { _tag: "Unavailable", notice: "the GitHub issue tracker could not be reached" }, startable: { _tag: "Except", items: [] }, onStart: () => undefined, onRefresh: () => void refreshed.push("again") });
    expect(one(unavailable, "[role=alert]").textContent).toContain("could not be reached");
    one(unavailable, "button[name=retry]").click();
    expect(refreshed).toEqual(["again"]);
  });
});


// Issue #12: the agent's options are cards in a group of their own, the fixed choices buttons below them.
const optionsGroup = (root: ParentNode) => root.querySelector<HTMLElement>(`[role=group][aria-label="${prompts.PROPOSED_ANSWERS_LABEL}"]`);
const cardsOf = (root: ParentNode): HTMLButtonElement[] => [...(optionsGroup(root)?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
/** An m3-svelte Card: its container and variant, without the size and icon classes only m3-svelte's Button sets. */
const isCard = (el: Element) =>
  el.classList.contains("m3-container") && el.classList.contains("outlined") && !el.classList.contains("s") && ![...el.classList].some((c) => c.startsWith("icon-"));
const paragraph = (n: number, topic: string) =>
  `${n}. ${topic}: ${"a sentence long enough to wrap over several lines of any window, with its reason and its consequences, ".repeat(3)}and its end ${n}.`;

describe("QuestionPane", () => {
  test("paragraph-length options are outlined cards with their full text, native buttons that send only the number (issue #12)", () => {
    const sent: string[] = [];
    const options = [1, 2, 3].map((n) => ({ label: paragraph(n, `Answer ${n}`), sends: String(n) }));
    expect(options.every((o) => o.label.length > 300)).toBe(true);
    const root = show(QuestionPane, { widget: widget(prompts.clarificationMessagePrompt, options), onAnswer: (_p: number, t: string) => void sent.push(t) });
    const cards = cardsOf(root);
    expect(cards.map((c) => c.textContent?.trim())).toEqual(options.map((o) => o.label));
    for (const card of cards) {
      expect(card.tagName).toBe("BUTTON");
      expect(card.type).toBe("button");
      expect(isCard(card), `${card.className} is a card`).toBe(true);
      expect(card.classList.contains("filled") || card.classList.contains("tonal")).toBe(false);
    }
    cards[1].click();
    expect(sent).toEqual(["2"]);
    // The fixed choices stay buttons below: End clarification the filled primary action, Quit outlined; no option among them.
    const fixed = [...root.querySelectorAll<HTMLButtonElement>(".choices button")];
    expect(fixed.map((b) => b.textContent?.trim())).toEqual([prompts.END_CLARIFICATION, prompts.END_RUN_LABEL]);
    expect(fixed[0].classList.contains("filled")).toBe(true);
    expect(fixed[1].classList.contains("outlined")).toBe(true);
  });

  test("a relayed question's options are cards too, with Quit and the text field below (issue #12, Q4)", () => {
    const sent: string[] = [];
    const options = [{ label: "A", sends: "1" }, { label: "B", sends: "2" }, { label: paragraph(3, "C"), sends: "3" }];
    const root = show(QuestionPane, { widget: widget(prompts.optionOrTextPrompt, options), onAnswer: (_p: number, t: string) => void sent.push(t) });
    const cards = cardsOf(root);
    expect(cards.map((c) => c.textContent?.trim())).toEqual(options.map((o) => o.label));
    expect(cards.map((c) => isCard(c))).toEqual([true, true, true]);
    cards[2].click();
    expect(sent).toEqual(["3"]);
    const fixed = [...root.querySelectorAll<HTMLButtonElement>(".choices button")];
    expect(fixed.map((b) => `${b.textContent?.trim()}:${b.classList.contains("outlined")}`)).toEqual([`${prompts.END_RUN_LABEL}:true`]);
    expect(root.querySelector("input[name=answer]")).not.toBe(null);
  });

  // Decision support, plan step 3.6: one "Help me decide" per question, a tonal button that sends /decide.
  test("Help me decide is a tonal button that sends /decide, never the filled primary action", () => {
    const sent: string[] = [];
    const root = show(QuestionPane, { widget: widget(prompts.withOffer(prompts.optionOrTextPrompt), [{ label: "A", sends: "1" }, { label: "B", sends: "2" }]), onAnswer: (_p: number, t: string) => void sent.push(t) });
    const fixed = [...root.querySelectorAll<HTMLButtonElement>(".choices button")];
    expect(fixed.map((b) => b.textContent?.trim())).toEqual([prompts.HELP_ME_DECIDE, prompts.END_RUN_LABEL]);
    expect(fixed[0].classList.contains("tonal")).toBe(true);
    expect(fixed[0].classList.contains("filled")).toBe(false);
    fixed[0].click();
    expect(sent).toEqual(["/decide"]);
    const decision = show(QuestionPane, { widget: widget(prompts.withOffer(prompts.decisionPrompt)), onAnswer: () => undefined });
    expect([...decision.querySelectorAll<HTMLButtonElement>(".choices button")].map((b) => `${b.textContent?.trim()}:${b.classList.contains("filled") ? "filled" : b.classList.contains("tonal") ? "tonal" : "outlined"}`)).toEqual([`${prompts.CONTINUE_WITHOUT_DECIDING}:filled`, `${prompts.HELP_ME_DECIDE}:tonal`, `${prompts.END_RUN_LABEL}:outlined`]);
  });

  test("a prompt without options has no group of cards", () => {
    const root = show(QuestionPane, { widget: widget(prompts.decisionPrompt), onAnswer: () => undefined });
    expect(optionsGroup(root)).toBe(null);
  });

  test("a choice sends its catalog text on one click; typed text is sent with Enter", () => {
    const sent: [number, string][] = [];
    const root = show(QuestionPane, { widget: widget(prompts.decisionPrompt), onAnswer: (p: number, t: string) => void sent.push([p, t]) });
    const buttons = [...root.querySelectorAll(".choices button")].map((b) => b.textContent?.trim());
    expect(buttons).toEqual([prompts.CONTINUE_WITHOUT_DECIDING, prompts.END_RUN_LABEL]);
    (root.querySelectorAll(".choices button")[0] as HTMLButtonElement).click();
    const input = one(root, "input[name=answer]") as HTMLInputElement;
    type(input, "keep the rejection");
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    flushSync();
    expect(sent).toEqual([[7, ""], [7, "keep the rejection"]]);
  });

  test("a clarification's numbered answer sends its number; a permission prompt has no text field", () => {
    const sent: string[] = [];
    const root = show(QuestionPane, { widget: widget(prompts.clarificationMessagePrompt, [{ label: "1. PostgreSQL", sends: "1" }, { label: "2. SQLite", sends: "2" }]), onAnswer: (_p: number, t: string) => void sent.push(t) });
    const two = [...cardsOf(root)].find((b) => b.textContent?.trim() === "2. SQLite") as HTMLButtonElement;
    two.click();
    expect(sent).toEqual(["2"]);
    expect(root.querySelector("textarea[name=answer]")).not.toBe(null);
    const permission = show(QuestionPane, { widget: widget(prompts.permissionPrompt), onAnswer: () => undefined });
    expect(permission.querySelector("[name=answer]")).toBe(null);
  });

  // Finding 6 of docs/gui-review.md: an input method's Enter is not an answer; a visible Send and a persistent label.
  const key = (el: Element, init: KeyboardEventInit) => {
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init }));
    flushSync();
  };
  test("Enter while an input method is composing sends nothing, on the line field and the message field", () => {
    const sent: string[] = [];
    const line = show(QuestionPane, { widget: widget(prompts.decisionPrompt), onAnswer: (_p: number, t: string) => void sent.push(t) });
    const input = one(line, "input[name=answer]") as HTMLInputElement;
    type(input, "unfinished composition");
    key(input, { isComposing: true });
    const message = show(QuestionPane, { widget: widget(prompts.clarificationMessagePrompt), onAnswer: (_p: number, t: string) => void sent.push(t) });
    const area = one(message, "textarea[name=answer]") as HTMLTextAreaElement;
    type(area, "unfinished too");
    key(area, { isComposing: true });
    key(area, { shiftKey: true });
    expect(sent).toEqual([]);
    key(input, {});
    key(area, {});
    expect(sent).toEqual(["unfinished composition", "unfinished too"]);
  });

  test("a Send button sends the field's text and is disabled while the field is empty; the field keeps its label", () => {
    const sent: string[] = [];
    const root = show(QuestionPane, { widget: widget(prompts.decisionPrompt), onAnswer: (_p: number, t: string) => void sent.push(t) });
    const send = one(root, "button[name=send]") as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    type(one(root, "input[name=answer]") as HTMLInputElement, "keep it");
    expect(send.disabled).toBe(false);
    send.click();
    flushSync();
    expect(sent).toEqual(["keep it"]);
    expect(root.querySelector("label")?.textContent).toBe("Your answer");
    expect(root.querySelector(".hint")?.textContent).toBe(prompts.answerHint("line"));
    const message = show(QuestionPane, { widget: widget(prompts.clarificationMessagePrompt), onAnswer: () => undefined });
    expect(message.querySelector("label")?.textContent).toBe("Your message");
  });

  // G-R1-1 of the defects' requirements: once the page has failed, answering stays possible and is refused by the
  // socket, and nothing typed is cleared.
  test("offline, the choices and Send stay enabled, and sending keeps the field's text; online it clears it", () => {
    const sent: string[] = [];
    const root = show(QuestionPane, { widget: widget(prompts.decisionPrompt), offline: true, onAnswer: (_p: number, t: string) => void sent.push(t) });
    const input = one(root, "input[name=answer]") as HTMLInputElement;
    type(input, "typed offline");
    const send = one(root, "button[name=send]") as HTMLButtonElement;
    expect(send.disabled).toBe(false);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    flushSync();
    expect(input.value).toBe("typed offline");
    send.click();
    flushSync();
    expect(input.value).toBe("typed offline");
    const choice = root.querySelectorAll(".choices button")[0] as HTMLButtonElement;
    expect(choice.disabled).toBe(false);
    choice.click();
    flushSync();
    expect(input.value).toBe("typed offline");
    expect(sent).toEqual(["typed offline", "typed offline", ""]);
    const online = show(QuestionPane, { widget: widget(prompts.decisionPrompt), offline: false, onAnswer: () => undefined });
    const field = one(online, "input[name=answer]") as HTMLInputElement;
    type(field, "sent online");
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    flushSync();
    expect(field.value).toBe("");
  });

  test("without a pending prompt nothing can be sent", () => {
    const root = show(QuestionPane, { widget: null, onAnswer: () => undefined });
    expect(root.querySelector("button")).toBe(null);
  });
});

/** The fields of a timeline entry that its tests do not concern: the entry of a phase with no times yet. */
const fresh = { began: null, ended: null, currentStep: null, lastStarted: null, acted: [], record: null, result: null, counts: [], parts: null } as const;

/**
 * The rail with every node opened by the user (issue #63), so that the tests of what an open node shows are unchanged:
 * the scopes come from railView itself, and each is flagged open.
 */
const allOpen = (timeline: readonly TimelineEntry[], executing: boolean, busy: boolean): RailView => {
  const run = { ...emptyRun(1), timeline, busy };
  const scopes = railView(run, executing, busy).phases.flatMap((p) => [p.node, ...p.branches.values()].flatMap((n) => (n._tag === "Disclosure" ? [n.scope] : [])));
  return railView({ ...run, ui: scopes.reduce((st, scope) => withFlag(st, { scope, open: true }), emptyUiState) }, executing, busy);
};
type RailProps = { timeline: readonly TimelineEntry[]; busy: boolean; executing?: boolean; callStartedAt?: string | null };
const showRail = (props: RailProps) => show(TimelineRail, { ...props, rail: allOpen(props.timeline, props.executing ?? false, props.busy), onToggle: () => undefined });

describe("TimelineRail", () => {
  const cycle = (round: number, raised: number | null, counted: number | null = raised) => ({ round, raised, counted, reviewIds: [] });
  // Issue #216: a refinement's rail shows Bring Up to Date before Gather Requirements, with its cycles.
  test("Bring Up to Date before Gather Requirements, with its cycles", () => {
    const root = showRail({
      busy: true,
      timeline: [
        { ...fresh, phase: { kind: "update" }, label: "Bring Up to Date", state: "done", groups: [{ subject: "update", heading: "Bring Up to Date", rounds: [cycle(1, 1), cycle(2, 0)], corrections: 1, result: "converged", done: true, batches: [] }], steps: [], plan: null },
        { ...fresh, phase: { kind: "questions" }, label: "Gather Requirements", state: "active", groups: [], steps: [], plan: null },
      ],
    });
    const entries = [...root.querySelectorAll("[data-state]")].map((e) => `${e.getAttribute("data-state")}:${e.querySelector("[data-label]")?.textContent?.trim()}`);
    expect(entries).toEqual(["done:Bring Up to Date", "active:Gather Requirements"]);
  });
  test("phases in order with their state, and the cycles grouped under each review with their issues, no limit", () => {
    const root = showRail({
      busy: true,
      timeline: [
        { ...fresh, phase: { kind: "questions" }, label: "Gather Requirements", state: "done", groups: [{ subject: "questions", heading: "Question review", rounds: [cycle(1, 0)], corrections: 0, result: "converged", done: true, batches: [] }], steps: [], plan: null },
        { ...fresh, phase: { kind: "planning", n: 1 }, label: "Planning 1", state: "active", groups: [{ subject: { plan: 1 }, heading: "Planning phase 1", rounds: [cycle(1, 2), cycle(2, 3, 1), cycle(3, null)], corrections: 2, result: null, done: false, batches: [] }], steps: [], plan: null },
      ],
    });
    const entries = [...root.querySelectorAll("[data-state]")].map((e) => `${e.getAttribute("data-state")}:${e.querySelector("[data-label]")?.textContent?.trim()}`);
    expect(entries).toEqual(["done:Gather Requirements", "active:Planning 1"]);
    const lines = [...root.querySelectorAll("[data-cycle]")].map((e) => e.textContent?.trim());
    expect(lines).toEqual(["cycle 1: 2 issues", "cycle 2: 3 issues (1 counted)", "cycle 3"]);
    expect(root.textContent).not.toMatch(/ of \d|round/);
    // A phase with one review loop does not repeat its name as a sub-heading.
    expect(root.textContent).not.toMatch(/Planning phase 1/);
    expect(root.textContent).not.toMatch(/Question review/);
    // Issue #63: the active phase's mark is the circular indicator; no linear bar remains.
    expect(root.querySelector("[data-state=active] > button > .mark .circular-indeterminate")).not.toBe(null);
    expect(root.querySelector("[data-busy]")).toBe(null);
  });

  test("a finished loop collapses to its one line, for each way it can end", () => {
    const finished = (result: "converged" | "proceed" | "revise", corrections: number) =>
      showRail({ busy: false, timeline: [{ ...fresh, phase: { kind: "planning", n: 1 }, label: "Planning 1", state: "done", groups: [{ subject: { plan: 1 }, heading: "Planning phase 1", rounds: [cycle(1, 2), cycle(2, 0)], corrections, result, done: true, batches: [] }], steps: [], plan: null }] });
    const summary = (root: HTMLElement) => [...root.querySelectorAll("[data-summary]")].map((e) => e.textContent?.trim());
    const converged = finished("converged", 2);
    expect(summary(converged)).toEqual([prompts.loopSummary(2, 2, "converged")]);
    expect(converged.querySelectorAll("[data-cycle]").length).toBe(0);
    expect(summary(finished("proceed", 1))).toEqual([prompts.loopSummary(2, 1, "proceed")]);
    expect(summary(finished("revise", 0))).toEqual([prompts.loopSummary(2, 0, "revise")]);
  });

  // Issue #21: Gather Requirements shows its steps, the clarification's count, and #14's labels and cycle lines with them.
  const questionReview = { subject: "questions" as const, heading: "Question review", rounds: [cycle(1, 1), cycle(2, 0)], corrections: 1, result: "converged" as const, done: true, batches: [] };
  const gather = (state: TimelineEntry["state"], steps: TimelineStep[]): TimelineEntry => ({ ...fresh, phase: { kind: "questions" }, label: "Gather Requirements", state, groups: [], steps, plan: null });
  const step = (kind: TimelineStep["kind"], label: string, state: TimelineStep["state"], count: TimelineStep["count"], groups: RoundGroup[] = []): TimelineStep => ({ kind, label, state, count, base: { answered: 0, total: 0 }, groups });
  const stepRows = (root: HTMLElement) => [...root.querySelectorAll("[data-step]")].map((e) => `${e.getAttribute("data-step")}:${e.querySelector("[data-step-label]")?.textContent?.trim()}:${e.getAttribute("aria-current") ?? "-"}`);

  test("during a clarification: the first step done with its loop's line, Clarification active with its count", () => {
    const root = showRail({ busy: true, timeline: [gather("active", [step("formulate", prompts.stepLabel("formulate"), "done", null, [questionReview]), step("clarification", prompts.stepLabel("clarification"), "active", { answered: 3, total: 7 })])] });
    expect(root.querySelector("[data-label]")?.textContent?.trim()).toBe("Gather Requirements");
    expect(stepRows(root)).toEqual([`done:${prompts.stepLabel("formulate")}:-`, `active:${prompts.stepLabel("clarification")}:step`]);
    expect([...root.querySelectorAll("[data-summary]")].map((e) => e.textContent?.trim())).toEqual([prompts.loopSummary(2, 1, "converged")]);
    expect(root.querySelector("[data-step=active] [data-count]")?.textContent?.trim()).toBe("3 of 7 answered");
    expect(root.textContent).not.toMatch(/Question phase|round/);
  });

  // Issue #51 (Q4), the seam of the reducer and the rail: a clarification of 8 and a follow-up of 2 are one step, 10 of 10
  // answered, and the requirements review's two cycles are one line.
  test("a finished phase with a follow-up shows one Clarification step with the summed count and one loop summary", () => {
    const q = { kind: "questions" as const };
    const turn = (answered: number, total: number): UiEvent => ({ _tag: "ClarificationTurn", heading: prompts.clarificationHeading("first"), message: "Hi", summary: null, answered, total });
    const events: UiEvent[] = [
      { _tag: "PhaseBegan", phase: q },
      { _tag: "ClarificationOpened", heading: prompts.clarificationHeading("first"), stage: "first", total: 8 },
      turn(8, 8),
      { _tag: "RoundBegan", subject: "requirements", round: 1, limit: 5 },
      { _tag: "ReviewReceived", subject: "requirements", round: 1, review: { issues: [] }, counted: 2 },
      { _tag: "ClarificationOpened", heading: prompts.clarificationHeading("first"), stage: "followUp", total: 2 },
      turn(2, 2),
      { _tag: "RoundBegan", subject: "requirements", round: 2, limit: 5 },
      { _tag: "LoopFinished", subject: "requirements", result: "converged" },
      { _tag: "PhaseEnded", phase: q, result: "converged" },
    ];
    const time = "2026-09-29T00:00:00Z";
    const messages: ServerMessage[] = [
      { type: "hello", preparation: PREPARATION_VIEW_OFF, chain: helloChain, location: "/p", current: { refinement: [1], implementation: null }, incarnation: "a" },
      { type: "replay", ui: [], runs: [] },
      { type: "event", run: 1, seq: 0, time, event: { _tag: "Started", project: "/p", location: "/p", task: "t", mode: "refinement", item: { id: "11", title: "t" } } },
      ...events.map((event, i): ServerMessage => ({ type: "event", run: 1, seq: i + 1, time, event: { _tag: "Notified", event } })),
    ];
    const s = messages.reduce(reduce, initialState);
    const root = showRail({ busy: false, timeline: runOf(s, "refinement")?.timeline ?? [] });
    expect(stepRows(root)).toEqual([`done:${prompts.stepLabel("formulate")}:-`, `done:${prompts.stepLabel("clarification")}:-`]);
    expect([...root.querySelectorAll("[data-count]")].map((e) => e.textContent?.trim())).toEqual([prompts.clarificationProgress(10, 10)]);
    expect([...root.querySelectorAll("[data-step] [data-summary]")].map((e) => e.textContent?.trim())).toEqual([prompts.loopSummary(2, 0, "converged")]);
    expect(root.textContent).not.toMatch(/More user decisions|Follow-up/);
  });

  // The re-check after #21: #14's labels and cycle lines render beside the steps of Gather Requirements.
  test("Gather Requirements with its steps, a planning loop's cycles and Implementation, together", () => {
    const planning: TimelineEntry = { ...fresh, phase: { kind: "planning", n: 1 }, label: "Planning 1", state: "done", groups: [{ subject: { plan: 1 }, heading: "Planning phase 1", rounds: [cycle(1, 2), cycle(2, 0)], corrections: 2, result: "converged", done: true, batches: [] }], steps: [], plan: null };
    const implementation: TimelineEntry = { ...fresh, phase: { kind: "execution", n: 1 }, label: "Implementation 1", state: "active", groups: [], steps: [], plan: null };
    const root = showRail({ busy: false, timeline: [gather("done", [step("formulate", prompts.stepLabel("formulate"), "done", null, [questionReview]), step("clarification", prompts.stepLabel("clarification"), "done", { answered: 2, total: 2 })]), planning, implementation] });
    expect([...root.querySelectorAll("[data-label]")].map((e) => e.textContent?.trim())).toEqual(["Gather Requirements", "Planning 1", "Implementation 1"]);
    expect([...root.querySelectorAll("[data-summary]")].map((e) => e.textContent?.trim())).toEqual([prompts.loopSummary(2, 1, "converged"), prompts.loopSummary(2, 2, "converged")]);
    expect(stepRows(root)).toEqual([`done:${prompts.stepLabel("formulate")}:-`, `done:${prompts.stepLabel("clarification")}:-`]);
    expect(root.textContent).not.toMatch(/Question phase|Execution|round| of 5/);
  });

  test("a stopped step shows the stopped mark and is not the current step", () => {
    const root = showRail({ busy: false, timeline: [gather("stopped", [step("formulate", prompts.stepLabel("formulate"), "done", null), step("clarification", prompts.stepLabel("clarification"), "stopped", { answered: 0, total: 3 })])] });
    expect(stepRows(root)).toEqual([`done:${prompts.stepLabel("formulate")}:-`, `stopped:${prompts.stepLabel("clarification")}:-`]);
    expect(root.querySelector("[data-step=stopped] .mark")?.getAttribute("aria-label")).toBe("stopped");
  });

  test("the heading and the text before any phase (issue #14, Q4)", () => {
    const root = showRail({ busy: false, timeline: [] });
    expect(root.querySelector("h2")?.textContent).toBe("Progress");
    expect(root.textContent).toMatch(/No phase has begun\./);
  });
});

describe("TopBar", () => {
  test("Stop sends stop for the run on one click, and is absent without a run in progress", () => {
    const stopped: number[] = [];
    const run = { ...emptyRun(3), project: "/p", task: "the task" };
    const root = show(TopBar, { run, location: null, connection: "open", onStop: (_i: string, r: number) => void stopped.push(r) });
    openSettings(root);
    const stop = one(root, "button[name=stop]") as HTMLButtonElement;
    expect(stop.textContent?.trim()).toBe("Stop task");
    stop.click();
    flushSync();
    // S25: Stop task is confirmed first.
    one(root, "dialog button[name=confirm-end]").click();
    expect(stopped).toEqual([3]);
    expect(root.textContent).toMatch(/connected/);
    const idle = show(TopBar, { run: null, location: null, connection: "reconnecting", onStop: () => undefined });
    expect(idle.textContent).toMatch(/reconnecting/);
    openSettings(idle);
    expect(idle.querySelector("button[name=stop]")).toBe(null);
    const ended = show(TopBar, { run: { ...run, ended: { ending: COMPLETED, runTimeMs: null } }, location: null, connection: "open", onStop: () => undefined });
    openSettings(ended);
    expect(ended.querySelector("button[name=stop]")).toBe(null);
  });

  // Issue #290: the switches and Stop task stand in the settings menu alone.
  test("the bar holds no switch and no Stop outside the opened settings menu", () => {
    const run = { ...emptyRun(3), project: "/p", task: "the task" };
    const root = show(TopBar, { run, location: null, connection: "open", onStop: () => undefined });
    expect(root.querySelector("[data-settings-popup]")).toBe(null);
    expect(root.querySelector("input[role=switch], button[name=stop]")).toBe(null);
    openSettings(root);
    const popup = one(root, "[data-settings-popup]");
    expect(popup.querySelectorAll("input[role=switch]")).toHaveLength(2);
    expect(popup.querySelector("button[name=stop]")).not.toBe(null);
  });

  // Issue #29: the bar identifies the project, the run's during a run and the server's otherwise.
  test("the headline is the project's own name and the whole identification stands beside it, with or without a run", () => {
    const run = { ...emptyRun(3), project: "/workspace", location: "/host/a", task: "the task" };
    const during = show(TopBar, { run, location: "/host/other", connection: "open", onStop: () => undefined });
    expect(one(during, "h1 .project-name").textContent?.trim()).toBe("a");
    expect(one(during, ".location").textContent?.trim()).toBe("/host/a");
    const idle = show(TopBar, { run: null, location: "/host/b", connection: "open", onStop: () => undefined });
    expect(one(idle, ".project-name").textContent?.trim()).toBe("b");
    expect(one(idle, ".location").textContent?.trim()).toBe("/host/b");
    const none = show(TopBar, { run: null, location: null, connection: "connecting", onStop: () => undefined });
    expect(none.querySelector(".location")).toBe(null);
    expect(none.querySelector(".project-name")).toBe(null);
  });

  // W1-R1-1: once a run has ended the bar shows the server's identification, as above the form for a new task.
  test("an ended run gives way to the server's identification; a run in progress keeps its own", () => {
    const run = { ...emptyRun(3), project: "/workspace", location: "/host/other", task: "the task" };
    const ended = show(TopBar, { run: { ...run, ended: { ending: COMPLETED, runTimeMs: null } }, location: "/host/server", connection: "open", onStop: () => undefined });
    expect(one(ended, "h1 .project-name").textContent?.trim()).toBe("server");
    expect(one(ended, ".location").textContent?.trim()).toBe("/host/server");
    const during = show(TopBar, { run, location: "/host/server", connection: "open", onStop: () => undefined });
    expect(one(during, ".location").textContent?.trim()).toBe("/host/other");
  });

  test("a failed page: the chip reads disconnected and Stop is disabled", () => {
    const run = { ...emptyRun(3), project: "/p", task: "the task" };
    const root = show(TopBar, { run, location: null, connection: "failed", onStop: () => undefined });
    expect(one(root, "[role=status]").textContent?.trim()).toBe("disconnected");
    openSettings(root);
    expect((one(root, "button[name=stop]") as HTMLButtonElement).disabled).toBe(true);
  });
});

// Finding 5 of docs/gui-review.md: the page mounted whole over a fake WebSocket; a draft does not survive its prompt.
describe("App and the draft", () => {
  const started = STARTED;
  const asked = (prompt: number) => ({ _tag: "Asked", prompt, ...promptOf(prompts.decisionPrompt), countdown: null });
  const openPage = () => openApp(show);

  // Issue #290: the display chosen in the settings menu is applied to the root and stored per browser, never sent.
  test("settings: a display chosen in the menu is applied and stored, and no frame is sent", async () => {
    localStorage.clear();
    const { root, ws } = await openPage();
    const before = ws.sent.length;
    openSettings(root);
    one(root, "input[name=color-scheme][value=tonalspot2025]").click();
    flushSync();
    one(root, "input[name=color-mode][value=dark]").click();
    flushSync();
    expect(document.documentElement.getAttribute("data-color-scheme")).toBe("tonalspot2025");
    expect(document.documentElement.getAttribute("data-color-mode")).toBe("dark");
    expect(JSON.parse(localStorage.getItem("interloq.display") ?? "null")).toEqual({ scheme: "tonalspot2025", mode: "dark" });
    expect(ws.sent.length).toBe(before);
    localStorage.clear();
    document.documentElement.removeAttribute("data-color-scheme");
    document.documentElement.removeAttribute("data-color-mode");
  });

  // Issue #29: the page identifies the project before any run, and the tab's title carries it.
  test("with no run the top bar shows the server's identification above the tab's list, and the tab's title its own name", async () => {
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const { default: App } = await import("./components/App.svelte");
    const root = show(App, {});
    const ws = FakeWebSocket.last!;
    ws.receive({ type: "hello", preparation: PREPARATION_VIEW_OFF, chain: helloChain, location: "/host/c", current: { refinement: [], implementation: null }, incarnation: "a" });
    ws.receive({ type: "replay", ui: [], runs: [] });
    expect(root.querySelector("section.items")).not.toBe(null);
    expect(one(root, "header .location").textContent?.trim()).toBe("/host/c");
    expect(document.title).toBe(tabTitle("/host/c"));
    ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([{ _tag: "Started", project: "/workspace", location: "/host/c", task: "t", mode: "refinement", item: { id: "11", title: "t" } }]) }] });
    expect(one(root, "header .location").textContent?.trim()).toBe("/host/c");
  });

  // Issue #142: "Explain the terms" is a text button of the question page; the text typed beside the question stays in
  // the field when the same question is asked again with its explanations, and the button is then gone.
  test("Explain the terms sends the request, and the typed text survives the question asked again", async () => {
    const { root, ws } = await openPage();
    const question = { number: 1, origin: { kind: "clarification", id: "Q1" }, context: { blocks: [], by: "agent" }, history: [], explanations: [], question: plainPieces("Which database?"), options: [{ label: plainPieces("SQLite"), description: [], figure: null, answer: { token: "1" } }, { label: plainPieces("PostgreSQL"), description: [], figure: null, answer: { token: "2" } }], attached: null, decision: null };
    const explainedQuestion = { ...question, explanations: [{ id: "t", term: "database", senses: ["A program that keeps data."] }] };
    const first = { _tag: "Asked", prompt: 1, ...promptOf(prompts.withTermsOffer(prompts.withOffer(prompts.clarificationMessagePrompt))), countdown: null };
    ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started, { _tag: "Notified", event: { _tag: "QuestionPresented", question } }, first]) }] });
    const button = () => [...root.querySelectorAll<HTMLButtonElement>(".choices button")].find((b) => b.textContent?.trim() === prompts.EXPLAIN_TERMS);
    expect(button()?.classList.contains("text")).toBe(true);
    const field = () => one(root, "[name=answer]") as HTMLTextAreaElement;
    field().value = "half an answer";
    field().dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
    button()!.click();
    flushSync();
    expect(JSON.parse(ws.sent.at(-1)!)).toEqual({ type: "answer", incarnation: "a", run: 1, prompt: 1, text: "/terms" });
    const events = [
      { _tag: "Answered", prompt: 1, text: "/terms" },
      { _tag: "Notified", event: { _tag: "QuestionExplained", question: explainedQuestion } },
      { _tag: "Notified", event: { _tag: "QuestionPresented", question: explainedQuestion } },
      { _tag: "Asked", prompt: 2, ...promptOf(prompts.withOffer(prompts.clarificationMessagePrompt)), countdown: null },
    ];
    events.forEach((event, i) => ws.receive({ type: "event", run: 1, seq: 3 + i, time: TIME, event }));
    expect(field().value).toBe("half an answer");
    expect(button()).toBe(undefined);
  });

  // Work review 1 of issue #185 (W1-R1-5): a question that expires beside its decision analysis shows its notice.
  // Issue #243: a question that counts down always ends the run when it expires; a review's limit never counts down.
  for (const then of ["abandon"] as const) {
    test(`a question beside its analysis that expires (${then}) shows the notice of its kind and no answer field`, async () => {
      const { root, ws } = await openPage();
      const presented = { number: 1, origin: { kind: "relayed" }, context: { blocks: [], by: "agent" }, history: [], explanations: [], question: plainPieces("A or B?"), options: [{ label: plainPieces("A"), description: [], figure: null, answer: { token: "1" } }, { label: plainPieces("B"), description: [], figure: null, answer: { token: "2" } }], attached: null, decision: null };
      const analysis = { decision: "d", columns: [], recommendation: { option: "", reason: "" } };
      const countdown = { fromMs: fixedNow(), untilMs: FIXED_NOW + 120_000 };
      ws.receive({
        type: "replay",
        ui: [],
        runs: [{ id: 1, events: stamp([started, { _tag: "Notified", event: { _tag: "DecisionAnalyzed", decision: 1, question: "A or B?", presented, options: [], analysis } }, { _tag: "Notified", event: { _tag: "QuestionPresented", question: presented } }, { _tag: "Asked", prompt: 1, ...promptOf(prompts.decisionPrompt), countdown }]) }],
      });
      expect(root.querySelector("[name=answer]")).not.toBe(null);
      ws.receive({ type: "event", run: 1, seq: 4, time: TIME, event: { _tag: "AnswerExpired", prompt: 1, seconds: 120 } });
      expect(one(root, "[data-expired]").textContent?.trim()).toBe(prompts.questionExpiredText(120));
      expect(root.querySelector("[name=answer]")).toBe(null);
    });
  }

  // Issue #49: the live panel holds only what arrived over this connection: a hello empties it.
  test("an output frame shows its line in the panel, and a second hello empties the panel", async () => {
    const { root, ws } = await openPage();
    ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started]) }] });
    ws.receive({ type: "output", run: 1, event: { _tag: "Printed", key: "suite:1", name: "suite", text: "ok 1 the parser\n" } });
    expect(one(root, "[data-live-output] [data-live-screen]").textContent).toContain("ok 1 the parser");
    ws.receive({ type: "hello", preparation: PREPARATION_VIEW_OFF, chain: helloChain, location: "/p", current: { refinement: [1], implementation: null }, incarnation: "a" });
    expect(one(root, "[data-live-output] [data-live-screen]").textContent).not.toContain("ok 1 the parser");
    expect(one(root, "[data-live-output]").textContent).toContain(prompts.LIVE_OUTPUT_EMPTY);
  });

  // Issue #200, requirements Q2: under a question the panel is present only while a process runs.
  test("with a question pending, the compact dashboard shows the panel only while a process runs", async () => {
    const { root, ws } = await openPage();
    ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started, asked(1)]) }] });
    expect(root.querySelector("[name=answer]")).not.toBe(null);
    const compactPanel = () => root.querySelector(`section[aria-label="${prompts.DASHBOARD_COMPACT_NAME}"] [data-live-output]`);
    expect(compactPanel()).toBe(null);
    ws.receive({ type: "output", run: 1, event: { _tag: "Started", key: "suite:1", name: "suite" } });
    ws.receive({ type: "output", run: 1, event: { _tag: "Printed", key: "suite:1", name: "suite", text: "ok 1\n" } });
    expect(compactPanel()?.textContent).toContain("ok 1");
    ws.receive({ type: "output", run: 1, event: { _tag: "Finished", key: "suite:1", name: "suite", status: { _tag: "Exited", code: 0 } } });
    expect(compactPanel()).toBe(null);
  });

  // Issue #221: the panel is the dashboard's last child in both forms, the rest above it in one scrolling region.
  test("the live panel is the last child of the full and the compact dashboard, under the region holding the status line", async () => {
    const { root, ws } = await openPage();
    ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started]) }] });
    const full = one(root, '.left .chat section[aria-label="You and Interloq"]');
    expect(full.lastElementChild?.hasAttribute("data-live-output")).toBe(true);
    expect(one(full, "[data-dashboard-above] [data-status]")).not.toBe(null);
    expect(one(full, "[data-live-output]").querySelector("[role=separator]")).not.toBe(null);
    const second = await openPage();
    second.ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started, asked(1)]) }] });
    second.ws.receive({ type: "output", run: 1, event: { _tag: "Started", key: "suite:1", name: "suite" } });
    flushSync();
    const compact = one(second.root, `.dashboard-compact section[aria-label="${prompts.DASHBOARD_COMPACT_NAME}"]`);
    expect(compact.lastElementChild?.hasAttribute("data-live-output")).toBe(true);
    expect(one(compact, "[data-dashboard-above] [data-status]")).not.toBe(null);
    expect(one(compact, "[data-live-output]").querySelector("[role=separator]")).toBe(null);
  });

  test("the full panel's height is the one the browser remembers", async () => {
    localStorage.setItem("interloq.livePanel", JSON.stringify({ lines: 20 }));
    try {
      const { root, ws } = await openPage();
      ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started]) }] });
      expect(one(root, ".left .chat [data-live-resize]").getAttribute("aria-valuenow")).toBe("20");
    } finally {
      localStorage.removeItem("interloq.livePanel");
    }
  });

  // Issue #200: under a question the compact dashboard's limit follows whether a process runs (class `running`).
  test("under a question, the compact dashboard is marked running only while a process runs", async () => {
    const { root, ws } = await openPage();
    ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started, asked(1)]) }] });
    const compact = () => one(root, ".dashboard-compact");
    expect(compact().classList.contains("running")).toBe(false);
    ws.receive({ type: "output", run: 1, event: { _tag: "Started", key: "suite:1", name: "suite" } });
    expect(compact().classList.contains("running")).toBe(true);
    ws.receive({ type: "output", run: 1, event: { _tag: "Finished", key: "suite:1", name: "suite", status: { _tag: "Exited", code: 0 } } });
    expect(compact().classList.contains("running")).toBe(false);
  });

  // W1-R1-1: above the list, the bar names the server's project, not the ended run's.
  test("after a run has ended, Back to the list shows the server's identification in the top bar and the title", async () => {
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const { default: App } = await import("./components/App.svelte");
    const root = show(App, {});
    const ws = FakeWebSocket.last!;
    ws.receive({ type: "hello", preparation: PREPARATION_VIEW_OFF, chain: helloChain, location: "/host/server", current: { refinement: [], implementation: null }, incarnation: "a" });
    ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([{ _tag: "Started", project: "/elsewhere", location: "/host/other", task: "t", mode: "refinement", item: { id: "11", title: "t" } }, endedEvent(COMPLETED)]) }] });
    expect(one(root, "button[name=new]").textContent?.trim()).toBe(prompts.BACK_TO_LIST);
    one(root, "button[name=new]").click();
    flushSync();
    expect(root.querySelector("section.items")).not.toBe(null);
    expect(one(root, "header .location").textContent?.trim()).toBe("/host/server");
    expect(document.title).toBe(tabTitle("/host/server"));
  });
  // Issue #120, S12: two M3 primary tabs, the tab being the mode; each lists its items or shows its run.
  describe("the two tabs", () => {
    const sentOf = (ws: FakeWebSocket) => ws.sent.map((m) => JSON.parse(m) as ClientMessage);
    const tabInput = (root: HTMLElement, mode: RunMode) => one(root, `input[type=radio][value=${mode}]`) as HTMLInputElement;
    const select = (root: HTMLElement, mode: RunMode) => {
      tabInput(root, mode).click();
      flushSync();
    };
    const startedIn = (mode: RunMode, id: string) => ({ _tag: "Started", project: "/p", location: "/p", task: "t", mode, item: { id, title: "t" } });
    const fixture = { id: "120", title: "Two modes", excerpt: "Make the page two tabs.", url: null, sentBack: 0, preparation: null };
    const begin = async () => {
      vi.stubGlobal("WebSocket", FakeWebSocket);
      const { default: App } = await import("./components/App.svelte");
      const root = show(App, {});
      const ws = FakeWebSocket.last!;
      ws.onopen?.({});
      ws.receive({ type: "hello", preparation: PREPARATION_VIEW_OFF, chain: helloChain, location: "/p", current: { refinement: [], implementation: null }, incarnation: "a" });
      ws.receive({ type: "replay", ui: [], runs: [] });
      return { root, ws };
    };

    test("both modes are tabs; the shown tab asks for its items, and selecting the other asks for that mode's", async () => {
      const { root, ws } = await begin();
      expect([...root.querySelectorAll("nav.tabs label")].map((l) => l.textContent?.trim())).toEqual([prompts.TAB_TEXTS.refinement.tab, prompts.TAB_TEXTS.implementation.tab]);
      expect(sentOf(ws)).toEqual([{ type: "items", mode: "refinement" }]);
      select(root, "implementation");
      expect(sentOf(ws).at(-1)).toEqual({ type: "items", mode: "implementation" });
    });

    test("a tab revisited after its list was loaded asks for its items again (S15)", async () => {
      const { root, ws } = await begin();
      select(root, "implementation");
      ws.receive({ type: "items", listing: 1, mode: "implementation", result: { _tag: "Listed", items: [fixture] } });
      select(root, "refinement");
      const before = ws.sent.length;
      select(root, "implementation");
      expect(sentOf(ws).slice(before)).toEqual([{ type: "items", mode: "implementation" }]);
    });

    test("a connection lost while the shown tab's items load: the new connection asks for them again (S16)", async () => {
      vi.useFakeTimers();
      const { ws } = await begin();
      expect(sentOf(ws)).toEqual([{ type: "items", mode: "refinement" }]);
      ws.close();
      flushSync();
      vi.advanceTimersByTime(30_000);
      flushSync();
      const next = FakeWebSocket.last!;
      expect(next).not.toBe(ws);
      next.onopen?.({});
      next.receive({ type: "hello", preparation: PREPARATION_VIEW_OFF, chain: helloChain, location: "/p", current: { refinement: [], implementation: null }, incarnation: "a" });
      expect(sentOf(next)).toEqual([{ type: "items", mode: "refinement" }]);
    });

    test("selecting a tab that shows a run in progress asks for nothing (S15)", async () => {
      const { root, ws } = await begin();
      ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([startedIn("implementation", "1")]) }] });
      const before = ws.sent.length;
      select(root, "implementation");
      expect(sentOf(ws).slice(before).filter((m) => m.type === "items")).toEqual([]);
    });

    // W2-R1-1 (work review 2 of issue #131): a change of the item being prepared while a Refinement listing is
    // outstanding is asked for once, after every outstanding listing has answered; a reconnection reissues one.
    describe("the automatic Refinement listing", () => {
      const prepView = (status: PreparationStatus) => ({ settings: { enabled: true, generation: 1 }, status });
      const prep = (status: PreparationStatus) => ({ type: "preparation", view: prepView(status) });
      const preparingOf = (id: string): PreparationStatus => ({ _tag: "Preparing", item: id, title: `t${id}` });
      const listedOf = (items: readonly unknown[]) => ({ type: "items", listing: 1, mode: "refinement", result: { _tag: "Listed", items, terms: "checked" } });
      const itemsSent = (ws: FakeWebSocket) => sentOf(ws).filter((m) => m.type === "items" && m.mode === "refinement").length;
      const listedPage = async () => {
        const page = await begin();
        page.ws.receive(listedOf([fixture]));
        return page;
      };

      test("(a) changes during an automatic listing send nothing until it answers, then exactly one more", async () => {
        const { ws } = await listedPage();
        const before = itemsSent(ws);
        ws.receive(prep(preparingOf("120")));
        expect(itemsSent(ws)).toBe(before + 1);
        ws.receive(prep({ _tag: "Idle" }));
        ws.receive(prep(preparingOf("121")));
        expect(itemsSent(ws)).toBe(before + 1);
        ws.receive(listedOf([fixture]));
        expect(itemsSent(ws)).toBe(before + 2);
      });

      test("(b) Refresh during an automatic listing, a change, then the answers in reverse order: one request, after the second", async () => {
        const { root, ws } = await listedPage();
        const before = itemsSent(ws);
        ws.receive(prep(preparingOf("120")));
        one(root, "button[name=refresh]").click();
        flushSync();
        expect(itemsSent(ws)).toBe(before + 2);
        ws.receive(prep({ _tag: "Idle" }));
        expect(itemsSent(ws)).toBe(before + 2);
        ws.receive(listedOf([fixture]));
        expect(itemsSent(ws)).toBe(before + 2);
        ws.receive(listedOf([{ ...fixture, preparation: { _tag: "Preparing" } }]));
        expect(itemsSent(ws)).toBe(before + 3);
      });

      test("(c) a reconnection of the same incarnation during an automatic listing sends one new listing", async () => {
        vi.useFakeTimers();
        const { ws } = await listedPage();
        ws.receive(prep(preparingOf("120")));
        ws.close();
        flushSync();
        vi.advanceTimersByTime(30_000);
        flushSync();
        const next = FakeWebSocket.last!;
        expect(next).not.toBe(ws);
        next.onopen?.({});
        next.receive({ type: "hello", preparation: prepView(preparingOf("120")), chain: helloChain, location: "/p", current: { refinement: [], implementation: null }, incarnation: "a" });
        expect(itemsSent(next)).toBe(1);
      });
    });

    // W3-R1-1 (work review 3 of issue #131): a frame missed while disconnected cannot be told from the hello, so a
    // reconnection of the same incarnation asks again, once, for the Refinement list it shows.
    test("a reconnection of the same incarnation with nothing outstanding sends one Refinement listing", async () => {
      vi.useFakeTimers();
      const { ws } = await begin();
      ws.receive({ type: "items", listing: 1, mode: "refinement", result: { _tag: "Listed", items: [fixture], terms: "checked" } });
      flushSync();
      ws.close();
      flushSync();
      vi.advanceTimersByTime(30_000);
      flushSync();
      const next = FakeWebSocket.last!;
      expect(next).not.toBe(ws);
      next.onopen?.({});
      next.receive({ type: "hello", preparation: { settings: { enabled: true, generation: 1 }, status: { _tag: "Idle" } }, chain: helloChain, location: "/p", current: { refinement: [], implementation: null }, incarnation: "a" });
      flushSync();
      expect(sentOf(next).filter((m) => m.type === "items" && m.mode === "refinement").length).toBe(1);
    });

    test("an item's button sends start with the tab's mode and the item's id, both from the listed item (the seam with the server)", async () => {
      const { root, ws } = await begin();
      select(root, "implementation");
      ws.receive({ type: "items", listing: 1, mode: "implementation", result: { _tag: "Listed", items: [fixture] } });
      one(root, `button[name=start][data-item="${fixture.id}"]`).click();
      expect(sentOf(ws).at(-1)).toEqual(startFrame({ mode: "implementation", item: fixture }));
      expect(sentOf(ws).at(-1)).toEqual({ type: "start", mode: "implementation", item: fixture.id });
    });

    // Issue #142 (requirements Q3): the Refinement tab's control of the choice of terms starts at the configured value
    // and changes the choice for the next refinement; the Implementation tab has none.
    test("the Refinement tab shows the choice of terms at the listing's value; a choice is sent with the next start", async () => {
      const { root, ws } = await begin();
      ws.receive({ type: "items", listing: 1, mode: "refinement", result: { _tag: "Listed", items: [fixture], terms: "checked" } });
      flushSync();
      const choice = one(root, `[role=radiogroup][aria-label="${prompts.TERMS_CHOICE_LABEL}"]`);
      const radio = (m: string) => one(choice, `input[type=radio][value=${m}]`) as HTMLInputElement;
      expect([...choice.querySelectorAll("label")].map((l) => l.textContent?.trim())).toEqual(TERMS_MODES.map((m) => prompts.TERMS_CHOICE_TEXTS[m]));
      expect(radio("checked").checked).toBe(true);
      expect(root.querySelector("ul [role=radiogroup]")).toBe(null);
      radio("onRequest").click();
      flushSync();
      expect(radio("onRequest").checked).toBe(true);
      one(root, `button[name=start][data-item="${fixture.id}"]`).click();
      expect(sentOf(ws).at(-1)).toEqual(startFrame({ mode: "refinement", item: fixture, terms: "onRequest" }));
    });

    // Issue #163: the buttons follow TERMS_MODES, least work first, On request leading.
    test("the choice of terms lists On request first, in the order of TERMS_MODES", async () => {
      const { root, ws } = await begin();
      ws.receive({ type: "items", listing: 1, mode: "refinement", result: { _tag: "Listed", items: [fixture], terms: "checked" } });
      flushSync();
      const choice = one(root, `[role=radiogroup][aria-label="${prompts.TERMS_CHOICE_LABEL}"]`);
      const values = [...choice.querySelectorAll("input[type=radio]")].map((r) => (r as HTMLInputElement).value);
      expect(values).toEqual([...TERMS_MODES]);
      expect(values[0]).toBe("onRequest");
    });

    // Issue #163 (decision Q1): a line under the choice says how a question explains its terms, while On request is
    // selected, whether the listing or a click selected it.
    test("the terms-on-request note follows the selected choice", async () => {
      const note = (root: HTMLElement) => root.querySelector("[data-terms-note]");
      const { root, ws } = await begin();
      ws.receive({ type: "items", listing: 1, mode: "refinement", result: { _tag: "Listed", items: [fixture], terms: "onRequest" } });
      flushSync();
      expect(note(root)?.textContent?.trim()).toBe(prompts.TERMS_ON_REQUEST_NOTE);
      const radio = (m: string) => one(root, `[role=radiogroup] input[type=radio][value=${m}]`) as HTMLInputElement;
      radio("checked").click();
      flushSync();
      expect(note(root)).toBe(null);
      radio("unchecked").click();
      flushSync();
      expect(note(root)).toBe(null);
      radio("onRequest").click();
      flushSync();
      expect(note(root)?.textContent?.trim()).toBe(prompts.TERMS_ON_REQUEST_NOTE);
      const second = await begin();
      second.ws.receive({ type: "items", listing: 1, mode: "refinement", result: { _tag: "Listed", items: [fixture], terms: "checked" } });
      flushSync();
      expect(note(second.root)).toBe(null);
      second.ws.receive({ type: "items", listing: 1, mode: "refinement", result: { _tag: "Listed", items: [fixture], terms: "onRequest" } });
      flushSync();
      expect(note(second.root)?.textContent?.trim()).toBe(prompts.TERMS_ON_REQUEST_NOTE);
    });

    // Issue #147 (S13): the chain's control is on the Implementation tab and not on the Refinement tab.
    test("the Implementation tab shows the chain's control, and the Refinement tab does not", async () => {
      const { root, ws } = await begin();
      ws.receive({ type: "items", listing: 1, mode: "refinement", result: { _tag: "Listed", items: [fixture], terms: "checked" } });
      flushSync();
      expect(root.querySelector("input[name=chain]")).toBe(null);
      select(root, "implementation");
      ws.receive({ type: "items", listing: 1, mode: "implementation", result: { _tag: "Listed", items: [fixture] } });
      flushSync();
      expect(root.querySelector("input[name=chain]")).not.toBe(null);
      expect(root.textContent).toContain(prompts.CHAIN_SWITCH_LABEL);
    });

    // The work review of 21 Oct 2026 of issue #147, W1-R1-1 (S30): the chain frames not yet acknowledged are the page's,
    // so a frame composed after the control's remount, a server restart or a failure never undoes an earlier one.
    const chainFrames = (ws: FakeWebSocket) => sentOf(ws).flatMap((m) => (m.type === "chain" ? [m.settings] : []));
    const commitField = (root: HTMLElement, name: string, value: string) => {
      const f = one(root, `input[name=${name}]`) as HTMLInputElement;
      f.value = value;
      f.dispatchEvent(new Event("input", { bubbles: true }));
      f.dispatchEvent(new Event("change", { bubbles: true }));
      flushSync();
    };
    // Issue #258: each test fixes the browser's Date at FIXED_NOW before the control resolves the hour.
    const hourIso = () => {
      const now = new Date(FIXED_NOW);
      const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 7, 0);
      return (at.getTime() > now.getTime() ? at : new Date(at.getFullYear(), at.getMonth(), at.getDate() + 1, 7, 0)).toISOString();
    };

    test("chain pending survives a tab switch", async () => {
      fixedNow();
      const { root, ws } = await begin();
      select(root, "implementation");
      commitField(root, "chain-runs", "3");
      select(root, "refinement");
      select(root, "implementation");
      expect((one(root, "input[name=chain-runs]") as HTMLInputElement).value).toBe("3");
      commitField(root, "chain-cutoff", "07:00");
      expect(chainFrames(ws).at(-1)).toEqual({ enabled: true, runs: 3, cutoff: hourIso() });
    });

    test("chain pending queued across a restart", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
      vi.setSystemTime(FIXED_NOW);
      const { root, ws } = await begin();
      select(root, "implementation");
      ws.close();
      flushSync();
      commitField(root, "chain-runs", "3");
      vi.advanceTimersByTime(30_000);
      flushSync();
      const next = FakeWebSocket.last!;
      expect(next).not.toBe(ws);
      next.onopen?.({});
      next.receive({ type: "hello", preparation: PREPARATION_VIEW_OFF, chain: helloChain, location: "/p", current: { refinement: [], implementation: null }, incarnation: "b" });
      commitField(root, "chain-cutoff", "07:00");
      expect(chainFrames(next)).toEqual([{ enabled: true, runs: 3, cutoff: null }, { enabled: true, runs: 3, cutoff: hourIso() }]);
    });

    // Issue #229 (S5): the chain's runs line is open per tab, kept by the page across every remount of the control.
    test("chain runs line open across the list view and the run", async () => {
      const { root, ws } = await begin();
      const entry = (item: string) => ({ item: item as ItemId, title: `item ${item}`, root: null, outcome: { _tag: "Finished" as const }, returned: null });
      const history = [entry("7"), entry("8")];
      ws.receive({ type: "chain", state: { ...helloChain, chain: { _tag: "Running", run: 3, item: "9" as ItemId, title: "nine", claim: { _tag: "Unclaimed" }, generation: 1, count: 3, halts: [], history } } });
      ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([startedIn("implementation", "9")]) }] });
      select(root, "implementation");
      const line = () => one(root, "[data-chain-runs] button") as HTMLButtonElement;
      const items = () => root.querySelectorAll("[data-chain-runs] ol.runs li").length;
      expect(line().textContent?.trim()).toBe("2 runs ended in this chain");
      expect(line().getAttribute("aria-expanded")).toBe("false");
      expect(items()).toBe(0);
      line().click();
      flushSync();
      expect(items()).toBe(2);
      const listTab = [...root.querySelectorAll<HTMLInputElement>("nav.run-tabs input[type=radio]")][0]!;
      listTab.click();
      flushSync();
      expect(root.querySelector("section.items, main.list")).not.toBe(null);
      expect(items()).toBe(2);
      const runTab = [...root.querySelectorAll<HTMLInputElement>("nav.run-tabs input[type=radio]")][1]!;
      runTab.click();
      flushSync();
      expect(root.querySelector("main.run")).not.toBe(null);
      expect(line().getAttribute("aria-expanded")).toBe("true");
      expect(items()).toBe(2);
    });

    test("chain pending withdrawn when unsent", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const { root } = await begin();
      select(root, "implementation");
      failThreeTimes();
      commitField(root, "chain-runs", "3");
      expect((one(root, "input[name=chain-runs]") as HTMLInputElement).value).toBe("");
      expect(root.textContent).toContain(prompts.notSentNotice("chain", "disconnected"));
    });

    // Issue #196 (S10): the queue's edits through App over the fake socket.
    describe("queue edits", () => {
      const queueFrames = (ws: FakeWebSocket) => sentOf(ws).filter((m) => m.type === "queue");
      const listedImplementation = async () => {
        const page = await begin();
        select(page.root, "implementation");
        page.ws.receive({ type: "items", listing: 1, mode: "implementation", result: { _tag: "Listed", items: [fixture] } });
        flushSync();
        return page;
      };
      test("Add to queue sends one queue frame, the row shows its number before the server answers, and once after the acknowledgment", async () => {
        const { root, ws } = await listedImplementation();
        one(root, `button[name=queue-add][data-item="${fixture.id}"]`).click();
        flushSync();
        const frames = queueFrames(ws);
        expect(frames.length).toBe(1);
        const frame = frames[0] as Extract<ClientMessage, { type: "queue" }>;
        expect(frame.edit.change).toEqual({ _tag: "Add", item: fixture.id, title: fixture.title });
        expect(root.textContent).toContain(prompts.queuedMarkText(1));
        ws.receive({ type: "chain", state: queueEdited(helloChain, frame.edit) });
        flushSync();
        expect(root.querySelectorAll(`[data-queued-mark]`).length).toBe(1);
        expect(root.textContent?.split(prompts.queuedMarkText(1)).length).toBe(2);
      });
      // Issue #253 (decision Q2): while the switch is off, no Add to queue, no queued mark and no queue editor; the
      // queue as it was once the switch is on again.
      test("the switch off hides Add to queue, the queued marks and the queue editor; on shows them again", async () => {
        const { root, ws } = await listedImplementation();
        const other = { ...fixture, id: "99", title: "other" };
        ws.receive({ type: "items", listing: 1, mode: "implementation", result: { _tag: "Listed", items: [fixture, other] } });
        const queued = { ...helloChain, queue: { source: "queue" as const, entries: [{ item: fixture.id as ItemId, title: fixture.title }], applied: [] } };
        ws.receive({ type: "chain", state: { ...queued, settings: OFF_SETTINGS } });
        flushSync();
        expect(root.querySelector("button[name=queue-add]")).toBe(null);
        expect(root.querySelector("[data-queued-mark]")).toBe(null);
        expect(root.querySelector(`[aria-label="${prompts.QUEUE_HEADING}"]`)).toBe(null);
        ws.receive({ type: "chain", state: { ...queued, settings: DEFAULT_SETTINGS } });
        flushSync();
        expect(root.querySelector(`button[name=queue-add][data-item="99"]`)).not.toBe(null);
        expect(root.querySelectorAll("[data-queued-mark]").length).toBe(1);
        expect(root.querySelector(`section.queue-editor[aria-label="${prompts.QUEUE_HEADING}"]`)).not.toBe(null);
      });
      test("a reconnection's hello sends no edit again", async () => {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        const { root, ws } = await listedImplementation();
        one(root, `button[name=queue-add][data-item="${fixture.id}"]`).click();
        flushSync();
        ws.close();
        flushSync();
        vi.advanceTimersByTime(30_000);
        flushSync();
        const next = FakeWebSocket.last!;
        expect(next).not.toBe(ws);
        next.onopen?.({});
        next.receive({ type: "hello", preparation: PREPARATION_VIEW_OFF, chain: helloChain, location: "/p", current: { refinement: [], implementation: null }, incarnation: "a" });
        flushSync();
        expect(queueFrames(next)).toEqual([]);
      });
    });

    test("the Implementation tab has no choice of terms", async () => {
      const { root, ws } = await begin();
      select(root, "implementation");
      ws.receive({ type: "items", listing: 1, mode: "implementation", result: { _tag: "Listed", items: [fixture] } });
      flushSync();
      expect(root.querySelector(`[aria-label="${prompts.TERMS_CHOICE_LABEL}"]`)).toBe(null);
    });

    test("a tab whose run waits carries the mark; the other tab shows its own run without an answer field", async () => {
      const { root, ws } = await begin();
      ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([startedIn("refinement", "11"), asked(1)]) }, { id: 2, events: stamp([startedIn("implementation", "1")]) }] });
      const labels = () => [...root.querySelectorAll("nav.tabs label")].map((l) => l.textContent?.trim());
      expect(labels()).toEqual([prompts.waitingTabName(prompts.TAB_TEXTS.refinement.tab), markedTabName(prompts.TAB_TEXTS.implementation.tab, { _tag: "Running" })]);
      expect(root.querySelector("input[name=answer], textarea[name=answer]")).not.toBe(null);
      select(root, "implementation");
      expect(root.querySelector("input[name=answer], textarea[name=answer]")).toBe(null);
      expect(labels()[0]).toBe(prompts.waitingTabName(prompts.TAB_TEXTS.refinement.tab));
    });

    // Issue #139: from the Refinement tab, the Implementation tab says which of the five states its run is in, by the
    // mark the title shows too (one decision, one glyph).
    describe("the Implementation tab's mark, seen from the Refinement tab (issue #139)", () => {
      const NAME = prompts.TAB_TEXTS.implementation.tab;
      const implLabel = (root: HTMLElement) => one(root, 'nav.tabs label[data-value="implementation"]');
      const FROM = Date.parse("2026-11-03T10:00:00Z");
      const UNTIL = Date.parse("2026-11-03T23:11:00Z");
      const limited = { _tag: "Notified", event: { _tag: "UsageLimitWaiting", wait: 1, agent: "claude", purpose: "planning", limitType: "five_hour", basis: { kind: "reset", assumedZone: null }, fromMs: FROM, untilMs: UNTIL, refusalUrl: null, refusals: 1, firstRefusalMs: null, latestRefusalMs: null } };
      const shows = (root: HTMLElement, mark: Mark) => {
        expect(implLabel(root).textContent?.trim()).toBe(markedTabName(NAME, mark));
        // The seam: the tab's leading glyph is the title's, both markGlyph of one mark.
        expect(document.title).toBe(tabTitle("/p", mark));
        expect(implLabel(root).textContent?.trim().startsWith(`${markGlyph(mark)} `)).toBe(true);
        expect(document.title.startsWith(`${markGlyph(mark)} `)).toBe(true);
      };
      test("(a) a run in progress: running, with the progress indicator", async () => {
        const { root, ws } = await begin();
        ws.receive({ type: "replay", ui: [], runs: [{ id: 2, events: stamp([startedIn("implementation", "1")]) }] });
        select(root, "refinement");
        shows(root, { _tag: "Running" });
        expect(implLabel(root).querySelectorAll("[role=progressbar]").length).toBe(1);
      });
      test("(b) a usage-limit wait: paused, with when it ends", async () => {
        const { root, ws } = await begin();
        ws.receive({ type: "replay", ui: [], runs: [{ id: 2, events: stamp([startedIn("implementation", "1"), limited]) }] });
        select(root, "refinement");
        shows(root, { _tag: "LimitPaused", pause: { fromMs: FROM, untilMs: UNTIL, known: true } });
        expect(implLabel(root).textContent).toContain(prompts.limitPauseText(FROM, UNTIL, true));
      });
      test("(c) a pending prompt: waiting", async () => {
        const { root, ws } = await begin();
        ws.receive({ type: "replay", ui: [], runs: [{ id: 2, events: stamp([startedIn("implementation", "1"), asked(1)]) }] });
        select(root, "refinement");
        shows(root, { _tag: "Waiting" });
        expect(implLabel(root).querySelectorAll("[role=progressbar]").length).toBe(0);
      });
      test("(d) a run that finishes off screen: finished; (e) one that halts: halted, the alert", async () => {
        for (const ending of [COMPLETED, HALTED]) {
          const { root, ws } = await begin();
          ws.receive({ type: "replay", ui: [], runs: [{ id: 2, events: stamp([startedIn("implementation", "1")]) }] });
          select(root, "refinement");
          ws.receive({ type: "event", run: 2, seq: 1, time: TIME, event: endedEvent(ending) });
          flushSync();
          shows(root, endedMark(ending));
          expect(implLabel(root).querySelector(".alert") !== null).toBe(ending._tag === "Halted");
          document.body.innerHTML = "";
        }
      });
      test("(f) a usage-limit wait and a pending prompt at once: waiting", async () => {
        const { root, ws } = await begin();
        ws.receive({ type: "replay", ui: [], runs: [{ id: 2, events: stamp([startedIn("implementation", "1"), limited, asked(1)]) }] });
        select(root, "refinement");
        shows(root, { _tag: "Waiting" });
      });
    });

    test("a refusal of one mode shows in that tab only", async () => {
      const { root, ws } = await begin();
      ws.receive({ type: "refused", mode: "implementation", reason: prompts.runInProgressText("implementation") });
      expect(root.querySelector(".refusal")).toBe(null);
      select(root, "implementation");
      expect(one(root, ".refusal[role=alert]").textContent).toContain(prompts.runInProgressText("implementation"));
      select(root, "refinement");
      expect(root.querySelector(".refusal")).toBe(null);
    });

    test("a refinement run's rail shows Gather Requirements alone", async () => {
      const { root, ws } = await begin();
      const foreseen = { _tag: "Notified", event: { _tag: "PhasesForeseen", phases: foreseenPhases("refinement", iterationsOf(1)) } };
      ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([startedIn("refinement", "11"), foreseen]) }] });
      expect(root.querySelector(".rail")?.textContent).toContain(phaseName({ kind: "questions" }, 1));
      expect(root.querySelector(".rail")?.textContent).not.toContain(phaseName({ kind: "planning", n: 1 }, 1));
    });

    test("an unavailable tracker is a notice in the tab with Try again, which asks again", async () => {
      const { root, ws } = await begin();
      ws.receive({ type: "items", listing: 1, mode: "refinement", result: { _tag: "Unavailable", notice: "the GitHub issue tracker could not be reached: timeout" } });
      expect(one(root, "section.items [role=alert]").textContent).toContain("could not be reached");
      const before = ws.sent.length;
      one(root, "button[name=retry]").click();
      flushSync();
      expect(sentOf(ws).slice(before)).toEqual([{ type: "items", mode: "refinement" }]);
    });

    // W2-R1-2 of work review 2 (S20): a notice of no mode is shown in the list view at every width, and after Back to the
    // list while the mode's ended run is still attached, exactly once.
    const globalNotice = "not a message: a frame the server could not read";
    // Issue #13: a refusal of no mode is a message, an entry of the messages' list.
    const alertsWith = (root: HTMLElement, text: string) => [...root.querySelectorAll('[data-notice="messages"] li')].filter((e) => e.textContent?.includes(text));
    test("a notice of no mode shows once in the list view at a compact width", async () => {
      const width = window.innerWidth;
      Object.defineProperty(window, "innerWidth", { configurable: true, value: EXPANDED_MIN_WIDTH - 200 });
      try {
        const { root, ws } = await begin();
        ws.receive({ type: "refused", mode: null, reason: globalNotice });
        flushSync();
        expect(root.querySelector("section.items")).not.toBe(null);
        expect(alertsWith(root, globalNotice)).toHaveLength(1);
      } finally {
        Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
      }
    });

    test("a notice of no mode shows once in the list view after Back to the list from an ended run", async () => {
      const { root, ws } = await begin();
      ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([startedIn("refinement", "11"), endedEvent(COMPLETED)]) }] });
      one(root, "button[name=new]").click();
      flushSync();
      expect(root.querySelector("section.items")).not.toBe(null);
      ws.receive({ type: "refused", mode: null, reason: globalNotice });
      flushSync();
      expect(alertsWith(root, globalNotice)).toHaveLength(1);
    });

    // Issue #13: a connection notice ends with its condition; a message stays until dismissed.
    describe("notices", () => {
      const connectionShown = (root: HTMLElement) => root.querySelectorAll('[data-notice="connection"]').length;
      const messageTexts = (root: HTMLElement) => [...root.querySelectorAll('[data-notice="messages"] li')].map((li) => li.querySelector(".notice-text")?.textContent ?? "");
      test("(a) after closing and a reconnection the page says connected with no connection notice", async () => {
        vi.useFakeTimers();
        try {
          const { root, ws } = await begin();
          ws.receive({ type: "closing" });
          expect(connectionShown(root)).toBe(1);
          expect(one(root, '[data-notice="connection"]').textContent).toContain(prompts.SERVER_CLOSED_NOTICE);
          ws.close();
          vi.advanceTimersByTime(30_000);
          flushSync();
          const next = FakeWebSocket.last!;
          expect(next).not.toBe(ws);
          next.onopen?.({});
          next.receive({ type: "hello", preparation: PREPARATION_VIEW_OFF, chain: helloChain, location: "/p", current: { refinement: [], implementation: null }, incarnation: "b" });
          expect(one(root, "header").textContent).toMatch(/connected/);
          expect(one(root, "header").textContent).not.toMatch(/reconnecting/);
          expect(connectionShown(root)).toBe(0);
          expect(root.textContent).not.toContain(prompts.SERVER_CLOSED_NOTICE);
        } finally {
          vi.useRealTimers();
        }
      });

      // W1-R1-4: a message the socket's flush produces after the reducer handled the hello.
      test("(b2) a stop discarded by the reconnection's flush is a message shown until dismissed", async () => {
        vi.useFakeTimers();
        try {
          const { root, ws } = await begin();
          ws.receive({ type: "hello", preparation: PREPARATION_VIEW_OFF, chain: helloChain, location: "/p", current: { refinement: [1], implementation: null }, incarnation: "a" });
          ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started, asked(1)]) }] });
          ws.close();
          flushSync();
          openSettings(root);
          (one(root, "button[name=stop]") as HTMLButtonElement).click();
          flushSync();
          one(root, "dialog button[name=confirm-end]").click();
          flushSync();
          vi.advanceTimersByTime(30_000);
          flushSync();
          const next = FakeWebSocket.last!;
          expect(next).not.toBe(ws);
          next.onopen?.({});
          next.receive({ type: "hello", preparation: PREPARATION_VIEW_OFF, chain: helloChain, location: "/p", current: { refinement: [], implementation: null }, incarnation: "a" });
          flushSync();
          expect(messageTexts(root)).toEqual([prompts.notSentNotice("stop", "ended")]);
          expect(connectionShown(root)).toBe(0);
          expect(one(root, "header").textContent).toMatch(/connected/);
          expect(one(root, "header").textContent).not.toMatch(/reconnecting/);
          expect(next.sent.map((m) => JSON.parse(m).type)).not.toContain("stop");
          next.receive({ type: "event", run: 1, seq: 2, time: TIME, event: endedEvent(COMPLETED) });
          flushSync();
          one(root, "button[name=new]").click();
          flushSync();
          expect(root.querySelector("section.items")).not.toBe(null);
          expect(messageTexts(root)).toEqual([prompts.notSentNotice("stop", "ended")]);
          one(root, '[data-notice="messages"] button[name="dismiss-notice"]').click();
          flushSync();
          expect(messageTexts(root)).toEqual([]);
        } finally {
          vi.useRealTimers();
        }
      });

      test("(c) two messages are both shown; dismissing one leaves the other; starting a run removes neither", async () => {
        const { root, ws } = await begin();
        ws.receive({ type: "items", listing: 1, mode: "refinement", result: { _tag: "Listed", items: [fixture], terms: "checked" } });
        ws.receive({ type: "refused", mode: null, reason: "first message" });
        ws.receive({ type: "refused", mode: null, reason: "second message" });
        expect(messageTexts(root)).toEqual(["first message", "second message"]);
        one(root, 'button[name=start][data-item="120"]').click();
        flushSync();
        expect(messageTexts(root)).toEqual(["first message", "second message"]);
        const buttons = root.querySelectorAll('[data-notice="messages"] button[name="dismiss-notice"]');
        expect(buttons).toHaveLength(2);
        expect(buttons[0].textContent?.trim()).toBe(prompts.DISMISS_NOTICE);
        (buttons[0] as HTMLElement).click();
        flushSync();
        expect(messageTexts(root)).toEqual(["second message"]);
        expect(one(root, '[data-notice="messages"]').getAttribute("aria-label")).toBe(prompts.NOTICES_LABEL);
      });
    });

    test("a prompt waiting in the hidden tab marks the browser tab's title", async () => {
      const { root, ws } = await begin();
      select(root, "implementation");
      ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([startedIn("refinement", "11"), asked(1)]) }] });
      expect(document.title).toBe(tabTitle("/p", { _tag: "Waiting" }));
    });
  });

  // Issue #16: the page alerts the user that the run waits for him, or that a run he watched has ended.
  describe("alerts", () => {
    let visibility: DocumentVisibilityState = "hidden";
    const setVisibility = (v: DocumentVisibilityState) => {
      visibility = v;
      document.dispatchEvent(new Event("visibilitychange"));
      flushSync();
    };
    const begin = (v: DocumentVisibilityState, preferences: Preferences = { desktop: "on", sound: "off" }, permission: NotificationPermission = "granted") => {
      visibility = v;
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
      writePreferences(preferences);
      NotificationStub.permission = permission;
    };
    afterEach(() => {
      delete (document as { visibilityState?: unknown }).visibilityState;
      NotificationStub.reset();
      document.head.querySelector("link[rel=icon]")?.remove();
    });
    const icon = () => document.head.querySelector("link[rel=icon]")?.getAttribute("href") ?? null;
    const WAITING: Mark = { _tag: "Waiting" };
    const name = ownName("/p");

    test("a prompt at a hidden tab: one notification, the title and the icon marked; a reconnection adds none; the answer clears", async () => {
      begin("hidden");
      const { ws } = await openPage();
      ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started, asked(1)]) }] });
      expect(NotificationStub.calls.map((c) => c.title)).toEqual([prompts.pauseNotificationTitle(name)]);
      expect(document.title).toBe(tabTitle("/p", WAITING));
      expect(icon()).toBe(faviconHref(WAITING, schemeColors()));
      ws.receive({ type: "hello", preparation: PREPARATION_VIEW_OFF, chain: helloChain, location: "/p", current: { refinement: [1], implementation: null }, incarnation: "a" });
      ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started, asked(1)]) }] });
      expect(NotificationStub.calls).toHaveLength(1);
      ws.receive({ type: "event", run: 1, seq: 2, time: TIME, event: { _tag: "Answered", prompt: 1, text: "" } });
      // Issue #139: the run goes on working, which the title and the icon now say.
      expect(document.title).toBe(tabTitle("/p", { _tag: "Running" }));
      expect(icon()).toBe(faviconHref({ _tag: "Running" }, schemeColors()));
      expect(NotificationStub.calls[0]!.closed).toBe(true);
    });

    // Issue #120, S17: each tab's run is observed on its own.
    const startedOf = (mode: RunMode, id: string) => ({ _tag: "Started", project: "/p", location: "/p", task: "t", mode, item: { id, title: "t" } });
    const selectTab = (root: HTMLElement, mode: RunMode) => {
      (one(root, `input[type=radio][value=${mode}]`) as HTMLInputElement).click();
      flushSync();
    };

    test("two prompts pending in two tabs: two notifications, and switching tabs raises none again (S17)", async () => {
      begin("hidden");
      const { root, ws } = await openPage();
      ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([startedOf("refinement", "11"), asked(1)]) }, { id: 2, events: stamp([startedOf("implementation", "1"), asked(1)]) }] });
      expect(NotificationStub.calls).toHaveLength(2);
      for (let i = 0; i < 3; i++) {
        selectTab(root, "implementation");
        selectTab(root, "refinement");
      }
      expect(NotificationStub.calls).toHaveLength(2);
    });

    test("the end of the hidden tab's run is raised while the shown tab's run is in progress (S17)", async () => {
      begin("hidden");
      const { root, ws } = await openPage();
      ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([startedOf("refinement", "11")]) }, { id: 2, events: stamp([startedOf("implementation", "1")]) }] });
      selectTab(root, "refinement");
      ws.receive({ type: "event", run: 2, seq: 1, time: TIME, event: endedEvent(COMPLETED) });
      expect(NotificationStub.calls.map((c) => c.title)).toEqual([prompts.endNotificationTitle(name, COMPLETED)]);
      expect(document.title).toBe(tabTitle("/p", endedMark(COMPLETED)));
    });

    test("the title shows the waiting marker while either tab's run waits (S17)", async () => {
      begin("visible");
      const { root, ws } = await openPage();
      ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([startedOf("refinement", "11")]) }, { id: 2, events: stamp([startedOf("implementation", "1"), asked(1)]) }] });
      for (const mode of ["refinement", "implementation", "refinement"] as const) {
        selectTab(root, mode);
        expect(document.title).toBe(tabTitle("/p", WAITING));
      }
    });

    test("a prompt at a visible tab showing it: no notification, the title still marked", async () => {
      begin("visible");
      const { ws } = await openPage();
      ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started, asked(1)]) }] });
      expect(NotificationStub.calls).toHaveLength(0);
      expect(document.title).toBe(tabTitle("/p", WAITING));
    });

    test("permission denied with the preference on: no notification, the title and the icon still marked", async () => {
      begin("hidden", { desktop: "on", sound: "off" }, "denied");
      const { ws } = await openPage();
      ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started, asked(1)]) }] });
      expect(NotificationStub.calls).toHaveLength(0);
      expect(document.title).toBe(tabTitle("/p", WAITING));
      expect(icon()).toBe(faviconHref(WAITING, schemeColors()));
    });

    test("a watched run's end at a hidden tab: one notification and the end marker, cleared when the tab is seen", async () => {
      begin("hidden");
      const { root, ws } = await openPage();
      ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started]) }] });
      ws.receive({ type: "event", run: 1, seq: 1, time: TIME, event: endedEvent(COMPLETED) });
      expect(NotificationStub.calls.map((c) => c.title)).toEqual([prompts.endNotificationTitle(name, COMPLETED)]);
      expect(document.title).toBe(tabTitle("/p", endedMark(COMPLETED)));
      expect(root.textContent).toContain(prompts.endingLine(COMPLETED));
      setVisibility("visible");
      expect(document.title).toBe(tabTitle("/p"));
    });

    // Issue #209: showing the list no longer counts as seeing the end; only the run on screen in a visible page does.
    test("a watched run's end at a tab kept hidden: New task keeps the end marker, which the visible page clears", async () => {
      begin("hidden");
      const { root, ws } = await openPage();
      ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started]) }] });
      ws.receive({ type: "event", run: 1, seq: 1, time: TIME, event: endedEvent(COMPLETED) });
      expect(document.title).toBe(tabTitle("/p", endedMark(COMPLETED)));
      one(root, "button[name=new]").click();
      flushSync();
      expect(document.title).toBe(tabTitle("/p", endedMark(COMPLETED)));
    });

    test("a run that ends at a visible tab: no notification and no marker", async () => {
      begin("visible");
      const { ws } = await openPage();
      ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started]) }] });
      ws.receive({ type: "event", run: 1, seq: 1, time: TIME, event: endedEvent(COMPLETED) });
      expect(NotificationStub.calls).toHaveLength(0);
      expect(document.title).toBe(tabTitle("/p"));
    });

    // W1-R1-1: the icon's colors are resolved for the page's scheme, never a light-dark() or var() expression.
    test("schemeColors returns what the resolution gives for each scheme color, never an unresolved expression", () => {
      const asked: string[] = [];
      const colors = schemeColors(document, (value) => {
        asked.push(value);
        return `rgb(${asked.length}, 0, 0)`;
      });
      expect(asked).toEqual(["var(--m3c-primary)", "var(--m3c-error)", "var(--m3c-tertiary)", "var(--m3c-secondary)"]);
      expect(colors).toEqual({ base: "rgb(1, 0, 0)", badge: "rgb(2, 0, 0)", ended: "rgb(3, 0, 0)", working: "rgb(4, 0, 0)" });
      for (const c of Object.values(schemeColors())) expect(c).not.toMatch(/light-dark\(|var\(/);
    });

    // W2-R1-1: the chime, observed through the silent AudioContext of test-setup.ts.
    describe("the chime", () => {
      afterEach(() => {
        AudioContextStub.reset();
        resetChime();
      });
      const SOUND: Preferences = { desktop: "off", sound: "on" };
      const pending = (ws: InstanceType<typeof FakeWebSocket>) => ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started, asked(1)]) }] });

      test("resetChime drops the cached context: the next chime builds a new one", async () => {
        begin("hidden", SOUND);
        const { ws } = await openPage();
        pending(ws);
        resetChime();
        ws.receive({ type: "event", run: 1, seq: 2, time: TIME, event: { _tag: "Answered", prompt: 1, text: "" } });
        ws.receive({ type: "event", run: 1, seq: 3, time: TIME, event: asked(2) });
        expect(AudioContextStub.constructed).toBe(2);
      });

      test("a prompt at a hidden tab with the sound on plays the chime once; a reconnection plays nothing more", async () => {
        begin("hidden", SOUND);
        const { ws } = await openPage();
        pending(ws);
        expect(AudioContextStub.started).toBe(CHIME_TONES.length);
        ws.receive({ type: "hello", preparation: PREPARATION_VIEW_OFF, chain: helloChain, location: "/p", current: { refinement: [1], implementation: null }, incarnation: "a" });
        pending(ws);
        expect(AudioContextStub.started).toBe(CHIME_TONES.length);
      });

      test("a prompt at a visible tab showing it plays nothing", async () => {
        begin("visible", SOUND);
        const { ws } = await openPage();
        pending(ws);
        expect(AudioContextStub.started).toBe(0);
      });

      test("with the sound off nothing plays", async () => {
        begin("hidden", { desktop: "off", sound: "off" });
        const { ws } = await openPage();
        pending(ws);
        expect(AudioContextStub.started).toBe(0);
      });

      test("turning the sound switch on plays nothing by itself", async () => {
        localStorage.clear();
        const { root } = await openPage();
        openSettings(root);
        one(root, "input[role=switch][name=sound-alerts]").click();
        await Promise.resolve();
        flushSync();
        expect(AudioContextStub.started).toBe(0);
      });

      test("a watched run's end at a hidden tab with the sound on plays the chime once", async () => {
        begin("hidden", SOUND);
        const { ws } = await openPage();
        ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started]) }] });
        ws.receive({ type: "event", run: 1, seq: 1, time: TIME, event: endedEvent(COMPLETED) });
        expect(AudioContextStub.started).toBe(CHIME_TONES.length);
      });
    });

    test("nothing requests the permission when the page loads", async () => {
      begin("hidden", { desktop: "on", sound: "on" }, "default");
      const { ws } = await openPage();
      ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started, asked(1)]) }] });
      expect(NotificationStub.requests).toBe(0);
    });

    // The opt-in controls in the top bar: a desktop notification needs the browser's permission, asked from the click.
    const toggle = (root: ParentNode, name: string) => one(root, `input[role=switch][name=${name}]`) as HTMLInputElement;
    const labelOf = (input: HTMLElement) => input.closest("label")?.textContent?.trim();
    const settle = async () => {
      await Promise.resolve();
      await Promise.resolve();
      flushSync();
    };

    test("two switches, off on a first visit; the desktop switch asks the browser from its click and is stored", async () => {
      localStorage.clear();
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
      const { root } = await openPage();
      openSettings(root);
      expect(labelOf(toggle(root, "desktop-alerts"))).toBe(prompts.DESKTOP_ALERTS_LABEL);
      expect(labelOf(toggle(root, "sound-alerts"))).toBe(prompts.SOUND_ALERTS_LABEL);
      expect(toggle(root, "desktop-alerts").checked).toBe(false);
      expect(toggle(root, "sound-alerts").checked).toBe(false);
      expect(NotificationStub.requests).toBe(0);
      toggle(root, "desktop-alerts").click();
      await settle();
      expect(NotificationStub.requests).toBe(1);
      expect(readPreferences()).toEqual({ ok: true, value: { desktop: "on", sound: "off" } });
      expect(toggle(root, "desktop-alerts").checked).toBe(true);
      toggle(root, "desktop-alerts").click();
      await settle();
      expect(NotificationStub.requests).toBe(1);
      expect(readPreferences()).toEqual({ ok: true, value: { desktop: "off", sound: "off" } });
      toggle(root, "sound-alerts").click();
      await settle();
      expect(readPreferences()).toEqual({ ok: true, value: { desktop: "off", sound: "on" } });
    });

    test("the browser denies: the switch stays on and a note says how to allow notifications", async () => {
      localStorage.clear();
      NotificationStub.nextAnswer = "denied";
      const { root } = await openPage();
      openSettings(root);
      toggle(root, "desktop-alerts").click();
      await settle();
      expect(toggle(root, "desktop-alerts").checked).toBe(true);
      expect(root.textContent).toContain(prompts.desktopBlockedNote("denied"));
    });

    test("a browser without notifications: the desktop switch is disabled with its note", async () => {
      localStorage.clear();
      vi.stubGlobal("Notification", undefined);
      const { root } = await openPage();
      openSettings(root);
      expect(toggle(root, "desktop-alerts").disabled).toBe(true);
      expect(root.textContent).toContain(prompts.desktopBlockedNote("unsupported"));
    });
  });

  const field = (root: ParentNode) => one(root, "[name=answer]") as HTMLInputElement;
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    FakeWebSocket.all = [];
  });

  // W2-R1-3: the conversation shown for run 1's decision 1 does not hide run 2's decision 1.
  test("the conversation toggle of one run's decision leaves the next run's decision of the same number displayed", async () => {
    const { root, ws } = await openPage();
    const analyzed = { _tag: "Notified", event: { _tag: "DecisionAnalyzed", decision: 1, question: "Which?", presented: { number: 1, origin: { kind: "relayed" }, context: { blocks: plainBlocks("c"), by: "agent" }, history: [], explanations: [], question: plainPieces("Q?"), options: [], attached: null, decision: null }, options: [], analysis: { decision: "d", columns: [], recommendation: { option: "", reason: "" } } } };
    ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started, analyzed, asked(1)]) }] });
    expect(root.querySelector('section[aria-label^="Your Choice: "]')).not.toBe(null);
    one(root, "button[name=conversation]").click();
    flushSync();
    expect(root.querySelector('section[aria-label^="Your Choice: "]')).toBe(null);
    ws.receive({ type: "hello", preparation: PREPARATION_VIEW_OFF, chain: helloChain, location: "/p", current: { refinement: [2], implementation: null }, incarnation: "a" });
    ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started, analyzed, asked(1), endedEvent(INTERRUPTED)]) }, { id: 2, events: stamp([started, analyzed, asked(1)]) }] });
    expect(root.querySelector('section[aria-label^="Your Choice: "]')).not.toBe(null);
  });

  // Issue #87: opening an entry in the page sends the change of the run's shared state, keyed by decision and entry.
  test("toggling an entry sends one ui message with the incarnation, the run, the decision and the entry", async () => {
    const { root, ws } = await openPage();
    const el = (text: string) => ({ text, counterarguments: [] });
    const e1 = { id: "e1", title: "T.", comparative_condition: el("c"), starting_cause: el("s"), intermediate_steps: el("i"), threshold: el("t"), effect_on_persons: el("e"), reason_the_effect_matters: el("r"), extent: { per_person: el("p"), persons_affected: el("a"), likelihood: el("l"), timing: el("w") } };
    const analyzed = { _tag: "Notified", event: { _tag: "DecisionAnalyzed", decision: 3, question: "Which?", presented: { number: 1, origin: { kind: "relayed" }, context: { blocks: plainBlocks("c"), by: "agent" }, history: [], explanations: [], question: plainPieces("Q?"), options: [], attached: null, decision: null }, options: [], analysis: { decision: "d", columns: [{ kind: "argued", option: "A", advantages: [e1], disadvantages: [] }], recommendation: { option: "", reason: "" } } } };
    ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started, analyzed, asked(1)]) }] });
    ws.onopen?.({});
    ws.sent = [];
    one(root, ".entry > button.toggle").click();
    flushSync();
    expect(ws.sent.map((m) => JSON.parse(m))).toEqual([{ type: "ui", incarnation: "a", run: 1, flag: { scope: { _tag: "DecisionEntry", decision: 3, entry: "e1" }, open: true } }]);
    ws.receive({ type: "ui", run: 1, state: { version: 1, choices: [{ scope: { _tag: "DecisionEntry", decision: 3, entry: "e1" }, open: true }] } });
    expect(one(root, ".entry > button.toggle").getAttribute("aria-expanded")).toBe("true");
  });

  // Issue #63: the rail in the page: everything collapsed at the start, a phase opened when it becomes active, a closed
  // one opened by a prompt inside it, and a toggle sent as the run's shared state.
  test("the rail collapses: closed at the start, opened by the run and by a prompt, a toggle sent as a ui frame", async () => {
    const { root, ws } = await openPage();
    const foreseen = { _tag: "Notified", event: { _tag: "PhasesForeseen", phases: foreseenPhases("implementation", iterationsOf(1)) } };
    const began = { _tag: "Notified", event: { _tag: "PhaseBegan", phase: { kind: "planning", n: 1 } } };
    const event = (seq: number, e: unknown) => ws.receive({ type: "event", run: 1, seq, time: TIME, event: e });
    const toggle = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button.rail-toggle")].find((b) => b.querySelector("[data-label]")?.textContent?.trim() === label)!;
    ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started, foreseen]) }] });
    ws.onopen?.({});
    // Issue #110: a phase foreseen holds nothing yet, so it is a plain row with no control.
    expect(root.querySelectorAll("button.rail-toggle").length).toBe(0);
    event(2, began);
    expect(toggle("Planning")).toBe(undefined);
    // Its first cycle is its first child: the row becomes a disclosure at that moment, opened by the run.
    event(3, { _tag: "Notified", event: { _tag: "RoundBegan", subject: { plan: 1 }, round: 1, limit: 5 } });
    expect(toggle("Planning").getAttribute("aria-expanded")).toBe("true");
    ws.sent = [];
    toggle("Planning").click();
    flushSync();
    expect(ws.sent.map((m) => JSON.parse(m))).toEqual([{ type: "ui", incarnation: "a", run: 1, flag: { scope: { _tag: "RailPhase", phase: "planning-1" }, open: false } }]);
    ws.receive({ type: "ui", run: 1, state: { version: 1, choices: [{ scope: { _tag: "RailPhase", phase: "planning-1" }, open: false }] } });
    expect(toggle("Planning").getAttribute("aria-expanded")).toBe("false");
    event(4, asked(1));
    expect(toggle("Planning").getAttribute("aria-expanded")).toBe("true");
  });

  // Issue #137: which sections of the question pane are open is the tab's own state, not the run's shared state of
  // issue #87; issue #166: a new pending prompt starts with Technical Context open.
  test("Technical Context opens for each new prompt, a click closes it, and the question pane's sections send no ui frame", async () => {
    const { root, ws } = await openPage();
    const presented = (n: number) => ({ _tag: "Notified", event: { _tag: "QuestionPresented", question: { number: n, origin: { kind: "relayed" }, context: { blocks: plainBlocks(`context ${n}`), by: "agent" }, history: [], explanations: [], question: plainPieces(`Q${n}?`), options: [], attached: null, decision: null } } });
    ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started, presented(1), asked(1)]) }] });
    ws.onopen?.({});
    const sent = ws.sent.length;
    expect(sectionToggle(root, prompts.CONTEXT_HEADING)!.getAttribute("aria-expanded")).toBe("true");
    expect(one(root, ".pane").textContent).toContain("context 1");
    sectionToggle(root, prompts.CONTEXT_HEADING)!.click();
    flushSync();
    expect(sectionToggle(root, prompts.CONTEXT_HEADING)!.getAttribute("aria-expanded")).toBe("false");
    expect(ws.sent.length).toBe(sent);
    ws.receive({ type: "event", run: 1, seq: 3, time: TIME, event: { _tag: "Answered", prompt: 1, text: "x" } });
    ws.receive({ type: "event", run: 1, seq: 4, time: TIME, event: presented(2) });
    ws.receive({ type: "event", run: 1, seq: 5, time: TIME, event: asked(2) });
    expect(one(root, ".pane h2").textContent).toContain("Q2?");
    expect(sectionToggle(root, prompts.CONTEXT_HEADING)!.getAttribute("aria-expanded")).toBe("true");
    expect(one(root, ".pane").textContent).toContain("context 2");
  });

  // S27 with decision support: beside an analysis, which shows the question, the pane keeps only its answers; the
  // analysis's "Show the conversation" shows the conversation itself.
  test("beside an analysis the pane shows only its answers; the analysis's Show the conversation shows the transcript", async () => {
    const { root, ws } = await openPage();
    const presentedQ = { number: 1, origin: { kind: "relayed" }, context: { blocks: plainBlocks("c"), by: "agent" }, history: [], explanations: [], question: plainPieces("Q?"), options: [], attached: null, decision: null };
    const analyzed = { _tag: "Notified", event: { _tag: "DecisionAnalyzed", decision: 1, question: "Which?", presented: presentedQ, options: [], analysis: { decision: "d", columns: [], recommendation: { option: "", reason: "" } } } };
    ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started, { _tag: "Notified", event: { _tag: "QuestionPresented", question: presentedQ } }, analyzed, asked(1)]) }] });
    expect(root.querySelector(".pane")).not.toBe(null);
    expect(root.querySelector(".pane .question-text")).toBe(null);
    expect(root.querySelector(".pane .top")).toBe(null);
    // Issue #137: beside an analysis the pane has neither the heading nor the collapsible sections.
    expect(root.querySelector(".pane h2")).toBe(null);
    expect(root.querySelector(".pane button.toggle")).toBe(null);
    expect(root.querySelector(".pane input[name=answer]")).not.toBe(null);
    one(root, ".decision button[name=conversation]").click();
    flushSync();
    expect((root.querySelector(".left .chat") as HTMLElement).classList.contains("hidden")).toBe(false);
    expect(root.querySelector("button[name=question]")).not.toBe(null);
    one(root, "button[name=analysis]").click();
    flushSync();
    expect(root.querySelector('section[aria-label^="Your Choice: "]')).not.toBe(null);
  });

  // W4-R2-2: an analysis held for a covered beside question is not shown over another pending question.
  test("an analysis of a covered beside question gives way to another pending question's own pane, and returns with its question", async () => {
    const { root, ws } = await openPage();
    const q = (n: number, text: string) => ({ number: n, origin: { kind: "relayed" }, context: { blocks: plainBlocks("c"), by: "agent" }, history: [], explanations: [], question: plainPieces(text), options: [], attached: null, decision: null });
    const presentedQ = (n: number, text: string) => ({ _tag: "Notified", event: { _tag: "QuestionPresented", question: q(n, text) } });
    const beside = (prompt: number, question: number, text: string) => ({ _tag: "Asked", prompt, ...promptOf(text), countdown: null, deciding: null, beside: question });
    const analyzed = { _tag: "Notified", event: { _tag: "DecisionAnalyzed", decision: 1, question: "First?", presented: q(1, "First?"), options: [], analysis: { decision: "d", columns: [], recommendation: { option: "", reason: "" } } } };
    const decided = [
      started,
      presentedQ(1, "First?"),
      beside(1, 1, prompts.withOffer(prompts.limitPrompt)),
      { _tag: "Answered", prompt: 1, text: "/decide" },
      { _tag: "Asked", prompt: 2, ...promptOf(prompts.optionOrTextPrompt), countdown: null, deciding: 1, beside: null },
      analyzed,
      { _tag: "PromptWithdrawn", prompt: 2 },
      beside(1, 1, prompts.limitPrompt),
      presentedQ(2, "Second?"),
      beside(4, 2, prompts.limitPrompt),
    ];
    ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp(decided) }] });
    expect(root.querySelector('section[aria-label^="Your Choice: "]')).toBe(null);
    expect(root.querySelector(".decision-area")).toBe(null);
    expect(one(root, ".pane h2").textContent).toContain("Second?");
    ws.receive({ type: "event", run: 1, seq: decided.length, time: TIME, event: { _tag: "Answered", prompt: 4, text: "p" } });
    ws.receive({ type: "event", run: 1, seq: decided.length + 1, time: TIME, event: { _tag: "PromptClosed", prompt: 4 } });
    ws.receive({ type: "event", run: 1, seq: decided.length + 2, time: TIME, event: beside(1, 1, prompts.limitPrompt) });
    expect(root.querySelector('section[aria-label^="Your Choice: "]')).not.toBe(null);
  });

  // Issue #280: the right panel is titled by the roles, the implementer and the reviewer.
  test("the right panel shows the role title", async () => {
    const { root, ws } = await openPage();
    ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started]) }] });
    const roles = `${ROLE_DISPLAY.implementer.name} and ${ROLE_DISPLAY.reviewer.name}`;
    expect(root.querySelector('[data-panel="right"]')?.getAttribute("aria-label")).toBe(roles);
  });

  // Issue #22: the "You and Interloq" panel is a dashboard; its status line is the activity line, moved from the right column.
  describe("the dashboard in the run view (issue #22)", () => {
    const said = (text: string) => ({ _tag: "Said", text });
    const claude = (text: string) => ({ _tag: "Notified", event: { _tag: "ClaudeSaid", text, running: [] } });
    const left = (root: HTMLElement) => one(root, ".left");
    const right = (root: HTMLElement) => one(root, ".right");

    test("the status line is in the left column and none is in the right", async () => {
      const { root, ws } = await openPage();
      ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started, said("Planning began.")]) }] });
      expect(one(left(root), ".chat [data-status]").textContent).toBe("Planning began.");
      expect(right(root).querySelector("[data-status], [data-activity]")).toBe(null);
    });

    test("Claude's prose is on the dashboard and not in the right panel", async () => {
      const { root, ws } = await openPage();
      ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started, claude("I am working.")]) }] });
      expect(one(left(root), "[data-claude]").textContent).toContain("I am working.");
      expect(right(root).textContent).not.toContain("I am working.");
    });

    test("after answering, the answer is the dashboard's last answer", async () => {
      const { root, ws } = await openPage();
      ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started, asked(1), { _tag: "Answered", prompt: 1, text: "use **x**" }]) }] });
      expect(one(left(root), "[data-last-answer] [data-your-answer] strong").textContent).toBe("x");
    });

    test("while a question is pending, the compact status line and the heading of every answer stay, opening to the earlier answers", async () => {
      const { root, ws } = await openPage();
      const events = [started, asked(1), { _tag: "Answered", prompt: 1, text: "first" }, said("Waiting for you."), asked(2)];
      ws.receive({ type: "replay", ui: [{ run: 1, state: { version: 1, choices: [{ scope: { _tag: "DashboardAnswers" }, open: true }] } }], runs: [{ id: 1, events: stamp(events) }] });
      expect(root.querySelector(".pane")).not.toBe(null);
      const compact = one(left(root), ".dashboard-compact");
      expect(one(compact, "[data-status]").textContent).toBe("Waiting for you.");
      expect(one(compact, "[data-answers] [data-answer]").textContent).toContain("first");
      // Issue #200: the compact dashboard stands under the question pane, the only place it is shown.
      expect(one(left(root), ".pane").compareDocumentPosition(compact) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    // Issue #200, requirements Q1: nothing stands below the decision page; the dashboard returns on leaving it.
    test("while an analysis is shown, no compact dashboard is below it, and the dashboard returns on leaving it", async () => {
      const { root, ws } = await openPage();
      const presentedQ = { number: 1, origin: { kind: "relayed" }, context: { blocks: plainBlocks("c"), by: "agent" }, history: [], explanations: [], question: plainPieces("Q?"), options: [], attached: null, decision: null };
      const analyzed = { _tag: "Notified", event: { _tag: "DecisionAnalyzed", decision: 1, question: "Which?", presented: presentedQ, options: [], analysis: { decision: "d", columns: [], recommendation: { option: "", reason: "" } } } };
      ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started, asked(1), { _tag: "Answered", prompt: 1, text: "/decide" }, said("Analysis ready."), analyzed, asked(2)]) }] });
      expect(root.querySelector('section[aria-label^="Your Choice: "]')).not.toBe(null);
      expect(root.querySelector(".dashboard-compact")).toBe(null);
      expect(root.querySelector(`section[aria-label="${prompts.DASHBOARD_COMPACT_NAME}"]`)).toBe(null);
      one(root, ".decision button[name=conversation]").click();
      flushSync();
      expect(root.querySelector('section[aria-label^="Your Choice: "]')).toBe(null);
      const full = one(root, '.left .chat:not(.hidden) section[aria-label="You and Interloq"]');
      expect(one(full, "[data-status]").textContent).toBe("Analysis ready.");
      expect(full.querySelector("[data-answers-heading] button")).not.toBe(null);
      expect(full.querySelector("[data-live-output]")).not.toBe(null);
      expect(root.querySelector(".dashboard-compact")).toBe(null);
      one(root, "button[name=question]").click();
      flushSync();
      expect(root.querySelector(".pane")).not.toBe(null);
      const compact = one(left(root), ".dashboard-compact");
      expect(one(compact, "[data-status]").textContent).toBe("Analysis ready.");
      expect(compact.querySelector("[data-answers-heading] button")).not.toBe(null);
    });

    // Issue #200 (the developer's decision at the stop of execution phase 1): below 840 px the second row of tabs is
    // hidden while the decision page is shown, and returns when he shows the conversation; at 840 px and wider it stays.
    const decisionPage = async (innerWidth: number) => {
      const width = window.innerWidth;
      Object.defineProperty(window, "innerWidth", { configurable: true, value: innerWidth });
      const opened = await openPage();
      const presentedQ = { number: 1, origin: { kind: "relayed" }, context: { blocks: plainBlocks("c"), by: "agent" }, history: [], explanations: [], question: plainPieces("Q?"), options: [], attached: null, decision: null };
      const analyzed = { _tag: "Notified", event: { _tag: "DecisionAnalyzed", decision: 1, question: "Which?", presented: presentedQ, options: [], analysis: { decision: "d", columns: [], recommendation: { option: "", reason: "" } } } };
      opened.ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started, asked(1), { _tag: "Answered", prompt: 1, text: "/decide" }, analyzed, asked(2)]) }] });
      flushSync();
      expect(opened.root.querySelector('section[aria-label^="Your Choice: "]')).not.toBe(null);
      return { ...opened, restore: () => Object.defineProperty(window, "innerWidth", { configurable: true, value: width }) };
    };
    const secondRowOf = (root: HTMLElement) => root.querySelector(`nav[aria-label="${prompts.runTabsLabel("refinement")}"]`);

    test("below 840 px the second row of tabs is hidden while the decision page is shown, and returns on showing the conversation", async () => {
      const { root, restore } = await decisionPage(EXPANDED_MIN_WIDTH - 200);
      try {
        expect(secondRowOf(root)).toBe(null);
        one(root, ".decision button[name=conversation]").click();
        flushSync();
        expect(root.querySelector('section[aria-label^="Your Choice: "]')).toBe(null);
        expect(secondRowOf(root)).not.toBe(null);
      } finally {
        restore();
      }
    });

    test("at 840 px and wider the second row of tabs stays on the decision page", async () => {
      const { root, restore } = await decisionPage(1280);
      try {
        expect(secondRowOf(root)).not.toBe(null);
      } finally {
        restore();
      }
    });

    // Issue #204: the run's two vertical separators, in the wide layout alone, the widths remembered per browser.
    const separators = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>("[role=separator][data-column-resize]")];
    const railSeparator = (root: HTMLElement) => one(root, '[data-column-resize="rail"]');

    test("in the wide layout a run has the rail's and the panels' separators, at today's widths, the panels' one named by the separator's role title", async () => {
      await atWidth(1280, async () => {
        const { root, ws } = await openPage();
        ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started]) }] });
        const roles = `${ROLE_DISPLAY.implementer.name} and ${ROLE_DISPLAY.reviewer.name}`;
        const [rail, panels] = separators(root);
        expect(separators(root)).toHaveLength(2);
        expect(rail?.getAttribute("aria-label")).toBe(prompts.RAIL_WIDTH_LABEL);
        expect(rail?.getAttribute("aria-valuenow")).toBe("14");
        expect(panels?.getAttribute("aria-label")).toBe(`Width of “You and Interloq” beside “${roles}”`);
        expect(panels?.getAttribute("aria-valuetext")).toBe(`You and Interloq 50 %, ${roles} 50 %`);
        expect(panels?.getAttribute("aria-valuenow")).toBe("50");
      });
    });

    test("the stored widths are shown, and a key stores the new width", async () => {
      await atWidth(1280, async () => {
        localStorage.setItem("interloq.columns", JSON.stringify({ rail: 20, left: 60 }));
        const { root, ws } = await openPage();
        ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started]) }] });
        expect(railSeparator(root).getAttribute("aria-valuenow")).toBe("20");
        expect(one(root, '[data-column-resize="panels"]').getAttribute("aria-valuenow")).toBe("60");
        railSeparator(root).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
        flushSync();
        expect(railSeparator(root).getAttribute("aria-valuenow")).toBe("21");
        expect(localStorage.getItem("interloq.columns")).toBe(JSON.stringify({ rail: 21, left: 60 }));
      });
    });

    test("the panels' separator is absent on the decision page and present beside the conversation", async () => {
      const { root, restore } = await decisionPage(1280);
      try {
        expect(root.querySelector('[data-column-resize="rail"]')).not.toBe(null);
        expect(root.querySelector('[data-column-resize="panels"]')).toBe(null);
        one(root, ".decision button[name=conversation]").click();
        flushSync();
        expect(root.querySelector('[data-column-resize="panels"]')).not.toBe(null);
      } finally {
        restore();
      }
    });

    test("below 840 px there is no separator", async () => {
      await atWidth(800, async () => {
        const { root, ws } = await openPage();
        ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started]) }] });
        expect(separators(root)).toHaveLength(0);
      });
    });

    test("the heading of every answer sends the ui frame and opens from the shared state", async () => {
      const { root, ws } = await openPage();
      ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started, asked(1), { _tag: "Answered", prompt: 1, text: "first" }]) }] });
      ws.onopen?.({});
      ws.sent = [];
      const button = () => one(left(root), ".chat [data-answers-heading] button");
      expect(button().getAttribute("aria-expanded")).toBe("false");
      button().click();
      flushSync();
      expect(ws.sent.map((m) => JSON.parse(m))).toEqual([{ type: "ui", incarnation: "a", run: 1, flag: { scope: { _tag: "DashboardAnswers" }, open: true } }]);
      ws.receive({ type: "ui", run: 1, state: { version: 1, choices: [{ scope: { _tag: "DashboardAnswers" }, open: true }] } });
      expect(button().getAttribute("aria-expanded")).toBe("true");
      expect(left(root).querySelector(".chat [data-answers] [data-answer]")).not.toBe(null);
    });
  });

  test("another tab's answer withdraws the draft with a notice; the next prompt's field is empty", async () => {
    const { root, ws } = await openPage();
    ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started, asked(1)]) }] });
    type(field(root), "draft for question one");
    ws.receive({ type: "event", run: 1, seq: 2, time: TIME, event: { _tag: "Answered", prompt: 1, text: "" } });
    ws.receive({ type: "event", run: 1, seq: 3, time: TIME, event: asked(2) });
    expect(field(root).value).toBe("");
    expect(root.textContent).toContain(prompts.draftWithdrawnNotice("draft for question one"));
  });

  // S27 (Q10): a pending prompt's pane takes the left column; the conversation is one click away and back.
  test("a pending prompt hides the conversation behind its pane; Show the conversation and Back to the question toggle", async () => {
    const { root, ws } = await openPage();
    ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started, { _tag: "Said", text: "hello" }, asked(1)]) }] });
    const chat = () => root.querySelector(".left .chat") as HTMLElement;
    expect(chat().classList.contains("hidden")).toBe(true);
    expect(root.querySelector(".pane")).not.toBe(null);
    one(root, ".pane button[name=conversation]").click();
    flushSync();
    expect(chat().classList.contains("hidden")).toBe(false);
    expect(root.querySelector(".pane")).toBe(null);
    one(root, "button[name=question]").click();
    flushSync();
    expect(chat().classList.contains("hidden")).toBe(true);
    // The answered prompt gives the column back to the conversation.
    ws.receive({ type: "event", run: 1, seq: 3, time: TIME, event: { _tag: "Answered", prompt: 1, text: "" } });
    expect(chat().classList.contains("hidden")).toBe(false);
  });

  test("after a reconnection whose replay answered the prompt, the draft is withdrawn with a notice", async () => {
    const { root, ws } = await openPage();
    ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started, asked(1)]) }] });
    type(field(root), "draft for question one");
    ws.receive({ type: "hello", preparation: PREPARATION_VIEW_OFF, chain: helloChain, location: "/p", current: { refinement: [1], implementation: null }, incarnation: "a" });
    ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started, asked(1), { _tag: "Answered", prompt: 1, text: "" }, asked(2)]) }] });
    expect(field(root).value).toBe("");
    expect(root.textContent).toMatch(/your unsent text was discarded: «draft for question one»/);
  });

  // Issue #13: a message the reconnection itself produces stays until dismissed; going back to the list removes nothing.
  test("(b) a draft withdrawn by a reconnection's replay is a message shown until its Dismiss is pressed", async () => {
    const { root, ws } = await openPage();
    ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started, asked(1)]) }] });
    type(field(root), "draft for question one");
    ws.receive({ type: "closing" });
    ws.receive({ type: "hello", preparation: PREPARATION_VIEW_OFF, chain: helloChain, location: "/p", current: { refinement: [1], implementation: null }, incarnation: "a" });
    ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started, asked(1), { _tag: "Answered", prompt: 1, text: "" }, asked(2)]) }] });
    const items = () => [...root.querySelectorAll('[data-notice="messages"] li')];
    expect(root.querySelectorAll('[data-notice="connection"]')).toHaveLength(0);
    expect(items().map((li) => li.textContent)).toEqual([expect.stringContaining(prompts.draftWithdrawnNotice("draft for question one"))]);
    (one(root, 'input[type=radio][value="list"]') as HTMLInputElement).click();
    flushSync();
    expect(items()).toHaveLength(1);
    one(root, '[data-notice="messages"] button[name="dismiss-notice"]').click();
    flushSync();
    expect(items()).toHaveLength(0);
  });

  // Defect B of docs/page-question-phase-defects.md: three frames in a row the page cannot read end in a failed page
  // that says so, refuses what it cannot send, and loses no typed text (Q5, G-R1-1, P1-R1-2).
  const failThreeTimes = () => {
    for (let i = 0; i < 3; i++) {
      FakeWebSocket.last!.receiveRaw("not json");
      vi.advanceTimersByTime(30_000);
      flushSync();
    }
  };
  const enter = (el: HTMLElement) => {
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    flushSync();
  };

  test("a failed page: the banner, Stop disabled, the prompt usable, the queued answer back in its field, a new one refused", async () => {
    vi.useFakeTimers();
    const { root, ws } = await openPage();
    ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started, asked(1)]) }] });
    ws.close();
    flushSync();
    type(field(root), "queued answer");
    enter(field(root));
    expect(field(root).value).toBe("");
    failThreeTimes();
    expect(one(root, ".failed[role=alert]").textContent).toContain(prompts.CONNECTION_FAILED_NOTICE);
    expect(one(root, "[role=status]").textContent?.trim()).toBe("disconnected");
    openSettings(root);
    expect((one(root, "button[name=stop]") as HTMLButtonElement).disabled).toBe(true);
    expect((root.querySelectorAll(".choices button")[0] as HTMLButtonElement).disabled).toBe(false);
    expect(field(root).value).toBe("queued answer");
    expect(root.textContent).toContain(prompts.notSentNotice("answer", "disconnected"));
    type(field(root), "typed after the failure");
    enter(field(root));
    expect(field(root).value).toBe("typed after the failure");
    // Issue #120: the one frame sent is the request for the shown tab's items after the first hello, before the replay.
    expect(FakeWebSocket.all.flatMap((s) => s.sent).map((m) => JSON.parse(m).type)).toEqual(["items"]);
  });

  test("several actions discarded: the newer draft stays, and the answers are kept under Not sent until dismissed", async () => {
    vi.useFakeTimers();
    const { root, ws } = await openPage();
    ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([started, asked(1)]) }] });
    ws.close();
    flushSync();
    type(field(root), "answer A");
    enter(field(root));
    type(field(root), "answer C");
    enter(field(root));
    openSettings(root);
    (one(root, "button[name=stop]") as HTMLButtonElement).click();
    flushSync();
    one(root, "dialog button[name=confirm-end]").click();
    flushSync();
    type(field(root), "draft B");
    failThreeTimes();
    expect(field(root).value).toBe("draft B");
    const kept = () => [...root.querySelectorAll(".unsent li .unsent-text")].map((e) => e.textContent);
    expect(one(root, ".unsent").textContent).toContain(prompts.UNSENT_HEADING);
    expect(kept()).toEqual(["answer A", "answer C"]);
    expect(root.textContent).toContain(prompts.notSentNotice("stop", "disconnected"));
    enter(field(root));
    expect(root.textContent).toContain(prompts.notSentNotice("answer", "disconnected"));
    expect(kept()).toEqual(["answer A", "answer C"]);
    (root.querySelectorAll(".unsent button[name=dismiss]")[0] as HTMLButtonElement).click();
    flushSync();
    expect(kept()).toEqual(["answer C"]);
  });
});

// Issue #191 (requirements Q1): under the Refinement tab, a second row of tabs, one per refinement run and one for the items.
describe("App: several refinement runs", () => {
  class Ws {
    static last: Ws | null = null;
    sent: string[] = [];
    onopen: ((e: unknown) => void) | null = null;
    onmessage: ((e: { data: unknown }) => void) | null = null;
    onclose: ((e: unknown) => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    constructor(_url: string) {
      Ws.last = this;
    }
    send(data: string) {
      this.sent.push(data);
    }
    close() {
      this.onclose?.({});
    }
    receive(m: unknown) {
      this.onmessage?.({ data: JSON.stringify(m) });
      flushSync();
    }
  }
  const TIME = "2026-09-27T14:00:00.000Z";
  const stamp = (events: readonly unknown[]) => events.map((event) => ({ time: TIME, event }));
  const startedOf = (id: string) => ({ _tag: "Started", project: "/p", location: "/p", task: "t", mode: "refinement", item: { id, title: `title ${id}` } });
  const question = (text: string) => ({ _tag: "Notified", event: { _tag: "QuestionPresented", question: { number: 1, origin: { kind: "clarification", id: "Q1" }, context: { blocks: [], by: "agent" }, history: [], explanations: [], question: plainPieces(text), options: [], attached: null, decision: null } } });
  const askedOf = (prompt: number) => ({ _tag: "Asked", prompt, ...promptOf(prompts.clarificationMessagePrompt), countdown: null });
  const secondRow = (root: HTMLElement) => root.querySelector<HTMLElement>(`nav[aria-label="${prompts.RUN_TABS_LABEL}"]`);
  /** Issue #44: each tab's visible text, without the words a tab says to assistive technology alone. */
  const runTabNames = (root: HTMLElement) =>
    [...(secondRow(root)?.querySelectorAll("label") ?? [])].map((l) => {
      const shown = l.cloneNode(true) as HTMLElement;
      for (const hidden of shown.querySelectorAll(".visually-hidden")) hidden.remove();
      return shown.textContent?.trim();
    });
  const clickRunTab = (root: HTMLElement, value: string) => {
    (one(secondRow(root)!, `input[type=radio][value="${value}"]`) as HTMLInputElement).click();
    flushSync();
  };
  const headline = (root: HTMLElement) => root.querySelector("h2.header")?.textContent?.trim();
  const field = (root: HTMLElement) => one(root, "[name=answer]") as HTMLTextAreaElement;
  const open = async (current: readonly number[] = [1, 2]) => {
    vi.stubGlobal("WebSocket", Ws);
    const { default: App } = await import("./components/App.svelte");
    const root = show(App, {});
    const ws = Ws.last!;
    ws.onopen?.({});
    ws.receive({ type: "hello", preparation: PREPARATION_VIEW_OFF, chain: helloChain, location: "/p", current: { refinement: current, implementation: null }, incarnation: "a" });
    return { root, ws };
  };
  /** Two refinement runs, the first running, the second waiting on its question. */
  const twoRuns = { type: "replay", ui: [], runs: [{ id: 1, events: stamp([startedOf("11")]) }, { id: 2, events: stamp([startedOf("12"), question("Second?"), askedOf(1)]) }] };

  test("the second row shows the items and each run in start order; a waiting run's tab and the Refinement tab are marked", async () => {
    const { root, ws } = await open();
    ws.receive(twoRuns);
    expect(runTabNames(root)).toEqual([prompts.LIST_TAB, prompts.runTabName({ id: "11", title: "title 11" }), prompts.waitingTabName(prompts.runTabName({ id: "12", title: "title 12" }))]);
    expect([...root.querySelectorAll("nav.tabs label")].map((l) => l.textContent?.trim())[0]).toBe(prompts.waitingTabName(prompts.TAB_TEXTS.refinement.tab));
    expect(headline(root)).toBe(prompts.itemHeadline("12", "title 12"));
  });

  test("clicking a run's tab shows that run; a prompt arriving in the other run changes neither the shown run nor the tab", async () => {
    const { root, ws } = await open();
    ws.receive(twoRuns);
    clickRunTab(root, "run-1");
    expect(headline(root)).toBe(prompts.itemHeadline("11", "title 11"));
    ws.receive({ type: "event", run: 2, seq: 3, time: TIME, event: { _tag: "Answered", prompt: 1, text: "x" } });
    ws.receive({ type: "event", run: 2, seq: 4, time: TIME, event: askedOf(2) });
    expect(headline(root)).toBe(prompts.itemHeadline("11", "title 11"));
    clickRunTab(root, "run-2");
    expect(root.textContent).toContain("Second?");
  });

  test("text typed in one run's answer field survives showing the other run and coming back", async () => {
    const { root, ws } = await open();
    ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([startedOf("11"), question("First?"), askedOf(1)]) }, { id: 2, events: stamp([startedOf("12"), question("Second?"), askedOf(1)]) }] });
    clickRunTab(root, "run-1");
    field(root).value = "half of the first";
    field(root).dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
    clickRunTab(root, "run-2");
    expect(field(root).value).toBe("");
    clickRunTab(root, "run-1");
    expect(field(root).value).toBe("half of the first");
  });

  test("W1-R1-1: unsent text of a run a restarted server no longer holds is discarded with a notice quoting it", async () => {
    const { root, ws } = await open([1]);
    ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([startedOf("11"), question("First?"), askedOf(1)]) }] });
    field(root).value = "typed before the restart";
    field(root).dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
    ws.receive({ type: "hello", preparation: PREPARATION_VIEW_OFF, chain: helloChain, location: "/p", current: { refinement: [], implementation: null }, incarnation: "b" });
    expect(root.textContent).toContain(prompts.draftWithdrawnNotice("typed before the restart"));
  });

  test("P2-R1-1: closing an ended run whose draft is held discards it with a notice, with no further server message", async () => {
    const { root, ws } = await open([1]);
    ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([startedOf("11"), question("First?"), askedOf(1)]) }] });
    field(root).value = "typed before the end";
    field(root).dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
    ws.receive({ type: "event", run: 1, seq: 3, time: TIME, event: endedEvent(INTERRUPTED) });
    expect(root.textContent).not.toContain(prompts.draftWithdrawnNotice("typed before the end"));
    one(root, "button[name=close]").click();
    flushSync();
    expect(root.textContent).toContain(prompts.draftWithdrawnNotice("typed before the end"));
  });

  test("the item list shows the running refinement's item as being refined, its start disabled, another's enabled", async () => {
    const { root, ws } = await open([1]);
    ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([startedOf("11")]) }] });
    clickRunTab(root, "list");
    ws.receive({ type: "items", listing: 1, mode: "refinement", result: { _tag: "Listed", items: [{ id: "11", title: "a", excerpt: "", url: null, sentBack: 0, preparation: null }, { id: "12", title: "b", excerpt: "", url: null, sentBack: 0, preparation: null }], terms: "checked" } });
    expect((one(root, 'button[name=start][data-item="11"]') as HTMLButtonElement).disabled).toBe(true);
    expect((one(root, 'button[name=start][data-item="12"]') as HTMLButtonElement).disabled).toBe(false);
    expect(root.querySelector("section.items")?.textContent).toContain(prompts.ITEM_IN_PROGRESS);
  });

  test("on an ended run, Back to the list keeps its tab, and Close removes it; both show the items", async () => {
    const { root, ws } = await open([]);
    ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([startedOf("11"), endedEvent(INTERRUPTED)]) }] });
    one(root, "button[name=new]").click();
    flushSync();
    expect(root.querySelector("section.items")).not.toBe(null);
    expect(runTabNames(root)).toHaveLength(2);
    clickRunTab(root, "run-1");
    one(root, "button[name=close]").click();
    flushSync();
    expect(root.querySelector("section.items")).not.toBe(null);
    expect(secondRow(root)).toBe(null);
  });

  describe("notifications per run", () => {
    let visibility: DocumentVisibilityState = "visible";
    const begin = (v: DocumentVisibilityState) => {
      visibility = v;
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
      writePreferences({ desktop: "on", sound: "off" });
      NotificationStub.permission = "granted";
    };
    afterEach(() => {
      delete (document as { visibilityState?: unknown }).visibilityState;
      NotificationStub.reset();
    });

    test("both runs waiting at a hidden tab: one notification per run", async () => {
      begin("hidden");
      const { ws } = await open();
      ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([startedOf("11"), askedOf(1)]) }, { id: 2, events: stamp([startedOf("12"), askedOf(1)]) }] });
      expect(NotificationStub.calls).toHaveLength(2);
    });

    test("at a visible page, a prompt of the run not on screen notifies; the shown run's fresh prompt, its question shown, does not", async () => {
      begin("visible");
      const { root, ws } = await open([1, 2]);
      ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([startedOf("11"), question("First?"), askedOf(1)]) }, { id: 2, events: stamp([startedOf("12")]) }] });
      expect(headline(root)).toBe(prompts.itemHeadline("11", "title 11"));
      expect(NotificationStub.calls).toHaveLength(0);
      ws.receive({ type: "event", run: 2, seq: 1, time: TIME, event: askedOf(1) });
      expect(NotificationStub.calls).toHaveLength(1);
      ws.receive({ type: "event", run: 1, seq: 3, time: TIME, event: { _tag: "Answered", prompt: 1, text: "x" } });
      ws.receive({ type: "event", run: 1, seq: 4, time: TIME, event: askedOf(2) });
      expect(NotificationStub.calls).toHaveLength(1);
    });

    // Issue #209: a run's end raises whenever the run is not on screen, and its tab carries the end's mark until shown.
    for (const ending of [COMPLETED, INTERRUPTED]) {
      test(`issue #209: a run that ends while another is shown in a visible page notifies once and marks its tab (${ending._tag})`, async () => {
        begin("visible");
        const { root, ws } = await open([1, 2]);
        ws.receive(twoRuns);
        expect(headline(root)).toBe(prompts.itemHeadline("12", "title 12"));
        ws.receive({ type: "event", run: 1, seq: 1, time: TIME, event: endedEvent(ending) });
        expect(NotificationStub.calls.filter((c) => c.title === prompts.endNotificationTitle("p", ending))).toHaveLength(1);
        const first = prompts.runTabName({ id: "11", title: "title 11" });
        expect(runTabNames(root)[1]).toBe(prompts.endedTabName(first, ending));
        expect(document.title).toBe(tabTitle("/p", { _tag: "Waiting" }));
        clickRunTab(root, "run-1");
        expect(runTabNames(root)[1]).toBe(first);
        expect(NotificationStub.calls.filter((c) => c.title === prompts.endNotificationTitle("p", ending))).toHaveLength(1);
      });
    }

    // Issue #44: a send-back with exit code 0 is announced as sent back, never as completed, and its screen says so.
    test("issue #44: a send-back at a hidden page: one notification titled sent back, and its screen shows the sent-back line", async () => {
      begin("hidden");
      const { root, ws } = await open([1]);
      ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([startedOf("11")]) }] });
      clickRunTab(root, "run-1");
      ws.receive({ type: "event", run: 1, seq: 1, time: TIME, event: endedEvent(SENT_BACK_NOTHING) });
      expect(NotificationStub.calls.map((c) => c.title)).toEqual(["p: the task was sent back"]);
      expect(NotificationStub.calls[0]?.options?.body).toBe(prompts.endingLine(SENT_BACK_NOTHING));
      const status = root.querySelector<HTMLElement>("[role=status][data-ending]");
      expect(status?.dataset["ending"]).toBe("SentBack");
      expect(status?.textContent).toContain(prompts.endingLine(SENT_BACK_NOTHING));
      expect(status?.textContent).not.toContain("Completed");
      expect(document.title.startsWith("↩ ")).toBe(true);
    });

    test("issue #209: with no run waiting, the title carries the unseen end's mark until the run is shown", async () => {
      begin("visible");
      const { root, ws } = await open([1, 2]);
      ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([startedOf("11")]) }, { id: 2, events: stamp([startedOf("12")]) }] });
      clickRunTab(root, "run-2");
      ws.receive({ type: "event", run: 1, seq: 1, time: TIME, event: endedEvent(COMPLETED) });
      expect(document.title).toBe(tabTitle("/p", endedMark(COMPLETED)));
      clickRunTab(root, "run-1");
      // Issue #139: run 2 is still working.
      expect(document.title).toBe(tabTitle("/p", { _tag: "Running" }));
    });

    test("issue #209: a run that ends while shown in a visible page: no notification and no mark", async () => {
      begin("visible");
      const { root, ws } = await open([1]);
      ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([startedOf("11")]) }] });
      clickRunTab(root, "run-1");
      ws.receive({ type: "event", run: 1, seq: 1, time: TIME, event: endedEvent(COMPLETED) });
      expect(NotificationStub.calls).toHaveLength(0);
      expect(runTabNames(root)[1]).toBe(prompts.runTabName({ id: "11", title: "title 11" }));
      expect(document.title).toBe(tabTitle("/p"));
    });

    test("issue #209: a run that ends while the list is shown is marked; Close this run removes its tab", async () => {
      begin("visible");
      const { root, ws } = await open([1]);
      ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([startedOf("11")]) }] });
      clickRunTab(root, "list");
      ws.receive({ type: "event", run: 1, seq: 1, time: TIME, event: endedEvent(HALTED) });
      expect(NotificationStub.calls).toHaveLength(1);
      expect(runTabNames(root)[1]).toBe(prompts.endedTabName(prompts.runTabName({ id: "11", title: "title 11" }), HALTED));
      clickRunTab(root, "run-1");
      one(root, "button[name=close]").click();
      flushSync();
      expect(secondRow(root)).toBe(null);
      expect(document.title).toBe(tabTitle("/p"));
    });

    test("W2-R1-1: a run not on screen that ends at a hidden tab raises its end notification", async () => {
      begin("hidden");
      const { root, ws } = await open([1, 2]);
      ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([startedOf("11")]) }, { id: 2, events: stamp([startedOf("12")]) }] });
      clickRunTab(root, "run-1");
      expect(headline(root)).toBe(prompts.itemHeadline("11", "title 11"));
      expect(NotificationStub.calls).toHaveLength(0);
      ws.receive({ type: "event", run: 2, seq: 1, time: TIME, event: endedEvent(COMPLETED) });
      expect(NotificationStub.calls.map((c) => c.title)).toEqual([prompts.endNotificationTitle("p", COMPLETED)]);
    });
  });
});

// Issue #133, decision Q1 (S12): the question page shows a question's history under a heading of its own, after the
// Technical Context, closed when it appears; a question without a history shows no such heading.
describe("QuestionPane: the history", () => {
  const presented = (history: readonly Block[]): PresentedQuestion => ({ number: 1, origin: { kind: "relayed" }, context: { blocks: plainBlocks("The service keeps its data."), by: "agent" }, history, explanations: [], question: plainPieces("Which database?"), options: [], attached: null, decision: null });
  const headings = (root: ParentNode) => [...root.querySelectorAll<HTMLButtonElement>(".pane button.toggle")].map((b) => b.textContent?.trim());
  test("a history is a closed section after the Technical Context, which opens to its text", () => {
    const root = show(QuestionPane, { widget: { ...widget(prompts.optionOrTextPrompt), question: presented(plainBlocks("You chose SQLite on 9 Oct 2026.")), presentedAt: null }, onAnswer: () => undefined });
    expect(headings(root)).toEqual([prompts.CONTEXT_HEADING, prompts.QUESTION_HISTORY_HEADING]);
    const toggle = sectionToggle(root, prompts.QUESTION_HISTORY_HEADING)!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    toggle.click();
    flushSync();
    expect(document.getElementById(toggle.getAttribute("aria-controls")!)?.textContent).toContain("You chose SQLite on 9 Oct 2026.");
  });
  test("a question with an empty history shows no History heading", () => {
    const root = show(QuestionPane, { widget: { ...widget(prompts.optionOrTextPrompt), question: presented([]), presentedAt: null }, onAnswer: () => undefined });
    expect(headings(root)).toEqual([prompts.CONTEXT_HEADING]);
  });
});

// Decision support, plan step 4.2: the analysis over both chat columns.
describe("DecisionView", () => {
  const el = (text: string, counterarguments: unknown[] = []) => ({ text, counterarguments });
  const entry = (id: string, counter: unknown[] = []) => ({
    id,
    title: `Title ${id}.`,
    comparative_condition: el(`c ${id}`, counter),
    starting_cause: el(`s ${id}`),
    intermediate_steps: el(`i ${id}`),
    threshold: el(`t ${id}`),
    effect_on_persons: el(`e ${id}`),
    reason_the_effect_matters: el(`r ${id}`),
    extent: { per_person: el(`pp ${id}`), persons_affected: el(`pa ${id}`), likelihood: el(`l ${id}`), timing: el(`w ${id}`) },
  });
  const arg = (id: string, equivalent_to = "", replies: unknown[] = []) => ({ id, text: `But ${id}.`, equivalent_to, replies });
  const presented = { number: 4, origin: { kind: "relayed" }, context: { blocks: plainBlocks("The service keeps its data in a database."), by: "agent" }, history: [], explanations: [], question: plainPieces("Which database?"), options: [], attached: null, decision: null };
  const event = {
    _tag: "DecisionAnalyzed" as const,
    decision: 2,
    question: "Which database?",
    presented,
    options: [{ label: "SQLite", description: "" }, { label: "PostgreSQL", description: "" }],
    analysis: {
      decision: "Which database?",
      columns: [
        { kind: "argued", option: "SQLite", advantages: [entry("E1", [arg("A1", "", [arg("A2", "E2")])])], disadvantages: [] },
        { kind: "argued", option: "PostgreSQL", advantages: [], disadvantages: [entry("E2")] },
      ],
      recommendation: { option: "SQLite", reason: "It serves every user sooner." },
    },
  } as never;
  // Issue #133: the props the reordered page takes beyond the analysis: the open heading, its change, and the answers.
  const answers = createRawSnippet(() => ({ render: () => `<div class="answers-stub">the answers</div>` }));
  const newProps = { openSection: null, onSection: () => undefined, answers };
  const withPresented = (p: object) => ({ ...(event as object), presented: { ...presented, ...p } }) as never;
  const sectionButtons = (root: ParentNode) => [...root.querySelectorAll<HTMLButtonElement>(".sections button.toggle")];
  const headingsOf = (root: ParentNode) => sectionButtons(root).map((b) => b.textContent?.trim());

  // Issue #133 (the developer's instruction of 11 Oct 2026, requirements item 1): the heading is the question.
  test("the heading reads Your Choice: and the question, and names the region; the old heading is gone", async () => {
    const { default: DecisionView } = await import("./components/DecisionView.svelte");
    const root = show(DecisionView, { event, narrow: false, open: () => true, onToggle: () => undefined, onShowConversation: () => undefined, ...newProps });
    expect(one(root, "h2").textContent?.replace(/\s+/g, " ").trim()).toBe(`${prompts.YOUR_CHOICE} Which database?`);
    expect(one(root, "section.decision").getAttribute("aria-label")).toBe(prompts.decisionRegionName("Which database?"));
    expect(root.textContent).not.toContain("the analysis of Question");
  });

  // Requirements items 2 to 4: the choices under the heading, the columns under them, the headings after the columns.
  test("in the DOM the answers follow the heading, the columns the answers, and the row of headings the columns", async () => {
    const { default: DecisionView } = await import("./components/DecisionView.svelte");
    const root = show(DecisionView, { event, narrow: false, open: () => true, onToggle: () => undefined, onShowConversation: () => undefined, ...newProps });
    const order = [".head", ".answers-stub", ".sideways", ".sections"].map((sel) => one(root, sel));
    for (let i = 1; i < order.length; i++) expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING, `${i}`).toBeTruthy();
  });

  // Requirements item 4, decision G-R1-2 and the open point "a heading with no text": each heading present only with its text.
  test("the headings: Technical Context always, History with a history, the attached material's with it, Recommendation with one", async () => {
    const { default: DecisionView } = await import("./components/DecisionView.svelte");
    const full = show(DecisionView, { event: withPresented({ history: plainBlocks("You chose SQLite on 9 Oct 2026."), attached: { kind: "request", blocks: plainBlocks("rm -rf build") } }), narrow: false, open: () => true, onToggle: () => undefined, onShowConversation: () => undefined, ...newProps });
    expect(headingsOf(full)).toEqual([prompts.CONTEXT_HEADING, prompts.QUESTION_HISTORY_HEADING, prompts.attachedHeading("request"), prompts.RECOMMENDATION_HEADING]);
    const none = { ...(event as object), analysis: { ...(event as { analysis: object }).analysis, recommendation: { option: "", reason: "" } } } as never;
    const bare = show(DecisionView, { event: none, narrow: false, open: () => true, onToggle: () => undefined, onShowConversation: () => undefined, ...newProps });
    expect(headingsOf(bare)).toEqual([prompts.CONTEXT_HEADING]);
    const agreed = show(DecisionView, { event: withPresented({ origin: { kind: "clarification", id: "Q1" }, attached: { kind: "reason", blocks: plainBlocks("The plan depends on it.") } }), narrow: false, open: () => true, onToggle: () => undefined, onShowConversation: () => undefined, ...newProps });
    expect(headingsOf(agreed)).toContain(prompts.attachedHeading("reason"));
    expect(headingsOf(agreed)).not.toContain(prompts.attachedHeading("request"));
    expect(headingsOf(full)).not.toContain(prompts.attachedHeading("reason"));
  });

  // Issue #166 (requirements Q1): the run's shared state, untouched, opens Technical Context when the page first appears.
  test("Technical Context is open when the decision page first appears, and opening Recommendation closes it", async () => {
    const { default: DecisionView } = await import("./components/DecisionView.svelte");
    const { emptyUiState, openSectionOf, withFlag } = await import("../../src/uiState.ts");
    const first = show(DecisionView, { event, narrow: false, open: () => true, onToggle: () => undefined, onShowConversation: () => undefined, ...newProps, openSection: openSectionOf(emptyUiState, 2) });
    const [context] = sectionButtons(first);
    expect(context.getAttribute("aria-expanded")).toBe("true");
    expect(first.textContent).toContain("The service keeps its data in a database.");
    const later = withFlag(emptyUiState, { scope: { _tag: "DecisionSection", decision: 2, section: "recommendation" }, open: true });
    const after = show(DecisionView, { event, narrow: false, open: () => true, onToggle: () => undefined, onShowConversation: () => undefined, ...newProps, openSection: openSectionOf(later, 2) });
    const buttons = sectionButtons(after);
    expect(buttons.map((b) => b.getAttribute("aria-expanded"))).toEqual(["false", "true"]);
    expect(after.textContent).not.toContain("The service keeps its data in a database.");
  });

  test("every heading starts closed and fits its content; a click asks to open it; only the open section's body is rendered", async () => {
    const { default: DecisionView } = await import("./components/DecisionView.svelte");
    const asked: [string, boolean][] = [];
    const event2 = withPresented({ history: plainBlocks("You chose SQLite on 9 Oct 2026.") });
    const root = show(DecisionView, { event: event2, narrow: false, open: () => true, onToggle: () => undefined, onShowConversation: () => undefined, ...newProps, onSection: (section: string, open: boolean) => void asked.push([section, open]) });
    const buttons = sectionButtons(root);
    expect(buttons.map((b) => b.getAttribute("aria-expanded"))).toEqual(buttons.map(() => "false"));
    for (const b of buttons) expect(b.classList.contains("fit")).toBe(true);
    for (const b of buttons) expect(document.getElementById(b.getAttribute("aria-controls")!)).toBe(null);
    buttons[1].click();
    expect(asked).toEqual([["history", true]]);
    const opened = show(DecisionView, { event: event2, narrow: false, open: () => true, onToggle: () => undefined, onShowConversation: () => undefined, ...newProps, openSection: "history" });
    const [context, history] = sectionButtons(opened);
    expect(history.getAttribute("aria-expanded")).toBe("true");
    expect(document.getElementById(history.getAttribute("aria-controls")!)?.textContent).toContain("You chose SQLite on 9 Oct 2026.");
    expect(document.getElementById(context.getAttribute("aria-controls")!)).toBe(null);
  });

  // The task: the opened text is set in text columns, two or three at the tested widths and one below the compact
  // breakpoint. jsdom lays out no columns (e2e/layout.spec.ts counts them), so this checks that the opened body's inner
  // wrapper carries the class the rule targets, and reads the rule from the component's source.
  test("the opened text's inner wrapper carries the text-columns class, which sets 16rem columns and one below 600 px", async () => {
    const { default: DecisionView } = await import("./components/DecisionView.svelte");
    const root = show(DecisionView, { event, narrow: false, open: () => true, onToggle: () => undefined, onShowConversation: () => undefined, ...newProps, openSection: "context" });
    const inner = one(root, ".body > *");
    expect(inner.classList.contains("text-columns")).toBe(true);
    const source = (await import("./components/DecisionView.svelte?raw")).default;
    expect(source).toMatch(/\.text-columns \{[^}]*columns: 16rem/);
    expect(source).toMatch(/@media \(max-width: 599\.98px\) \{[^}]*\.text-columns \{[^}]*columns: auto 1/);
  });

  // The task: an equivalence symbol is a link to the entry it names, and the target says what it is when reached.
  test("an equivalence symbol is a link to the entry it names, which takes the focus and says what it is", async () => {
    const { default: DecisionView } = await import("./components/DecisionView.svelte");
    const { symbolFor } = await import("../../src/analysisView.ts");
    const root = show(DecisionView, { event, narrow: false, open: () => true, onToggle: () => undefined, onShowConversation: () => undefined, ...newProps });
    const view = viewOf((event as { analysis: Parameters<typeof viewOf>[0] }).analysis);
    const target = view.columns.flatMap((c) => (c.kind === "unclear" ? [] : [...c.advantages, ...c.disadvantages])).find((e) => e.symbol === symbolFor(0))!;
    const link = [...root.querySelectorAll<HTMLAnchorElement>(".argument a")].find((a) => a.textContent === symbolFor(0))!;
    expect(link).toBeTruthy();
    const button = document.getElementById(link.getAttribute("href")!.slice(1))!;
    expect(button.tagName).toBe("BUTTON");
    expect(button.getAttribute("aria-label")).toBe(prompts.entryToggleName(target.label, target.title, true));
    expect(link.getAttribute("aria-label")).toBe(prompts.equivalenceLinkName(symbolFor(0), target.label, target.title));
    link.click();
    expect(document.activeElement).toBe(button);
  });

  test("an equivalence link names the right one of two entries whose ids a DOM id would confuse", async () => {
    const { default: DecisionView } = await import("./components/DecisionView.svelte");
    const confusable = { ...(event as object), analysis: { decision: "d", columns: [{ kind: "argued", option: "SQLite", advantages: [entry("a.b"), entry("a/b")], disadvantages: [entry("E9", [arg("A9", "a/b")])] }, { kind: "argued", option: "PostgreSQL", advantages: [], disadvantages: [] }], recommendation: { option: "", reason: "" } } } as never;
    const root = show(DecisionView, { event: confusable, narrow: false, open: () => true, onToggle: () => undefined, onShowConversation: () => undefined, ...newProps });
    const link = one(root, ".argument a");
    const button = document.getElementById(link.getAttribute("href")!.slice(1))!;
    expect(button.getAttribute("aria-label")).toBe(prompts.entryToggleName(prompts.advantageLabel(2), "Title a/b.", true));
  });

  // Issue #133 (S6): the answers beside the analysis carry no Help me decide, and two options share a row at every width.
  test("beside an analysis the answers offer no Help me decide, and two options are two columns", () => {
    const options = [{ label: "SQLite", sends: "1" }, { label: "PostgreSQL", sends: "2" }];
    const root = show(QuestionPane, { widget: widget(prompts.optionOrTextPrompt, options), answersOnly: true, onAnswer: () => undefined });
    expect([...root.querySelectorAll("button")].some((b) => b.textContent?.trim() === prompts.HELP_ME_DECIDE)).toBe(false);
    expect(one(root, ".options").style.gridTemplateColumns).toBe("repeat(2, minmax(0, 1fr))");
  });

  test("one column per option in order, the heading Disadvantages: in each, arguments offset by level, symbols, the recommendation", async () => {
    const { default: DecisionView } = await import("./components/DecisionView.svelte");
    const shown: string[] = [];
    const root = show(DecisionView, { event, narrow: false, open: () => true, onToggle: () => undefined, onShowConversation: () => void shown.push("conversation"), ...newProps, openSection: "recommendation" });
    const columns = [...root.querySelectorAll<HTMLElement>(".column")];
    expect(columns.map((c) => c.querySelector("h3")?.textContent?.trim())).toEqual(["SQLite", "PostgreSQL"]);
    expect(columns.map((c) => c.querySelector(".disadvantages-heading")?.textContent?.trim())).toEqual(["Disadvantages:", "Disadvantages:"]);
    const args = [...columns[0].querySelectorAll<HTMLElement>(".argument")];
    expect(args.map((a) => [a.textContent?.trim(), a.dataset.level])).toEqual([["But A1.", "1"], ["But A2. *", "2"]]);
    expect(columns[1].querySelector(".entry .title")?.textContent?.trim()).toBe("Disadvantage 1: Title E2. *");
    expect(columns[0].querySelector(".entry .title")?.textContent?.trim()).toBe("Advantage 1: Title E1.");
    expect(root.querySelector(".recommendation")?.textContent).toMatch(/SQLite/);
    expect(root.querySelector(".recommendation")?.textContent).toMatch(/It serves every user sooner\./);
    one(root, "button[name=conversation]").click();
    expect(shown).toEqual(["conversation"]);
  });

  // Issue #41: an opened entry shows its parts through AnalysisElements: the chain as a named ordered list, the extent's
  // four statements, and the equivalence link of issue #133 unchanged.
  test("an opened entry shows the chain of causes and the extent, and keeps its equivalence link (issue #41)", async () => {
    const { default: DecisionView } = await import("./components/DecisionView.svelte");
    const root = show(DecisionView, { event, narrow: false, open: () => true, onToggle: () => undefined, onShowConversation: () => undefined, ...newProps });
    const column = [...root.querySelectorAll<HTMLElement>(".column")][0];
    expect(column.querySelector("ol.chain")?.getAttribute("aria-label")).toBe(prompts.ELEMENT_GROUP_NAMES.chain);
    expect(column.querySelectorAll("ul.extent > li").length).toBe(4);
    const link = [...column.querySelectorAll<HTMLAnchorElement>(".argument a.equivalence")].find((a) => a.textContent === "*");
    expect(link?.getAttribute("href")).toMatch(/^#/);
    expect(link?.getAttribute("aria-label")).toBe(prompts.equivalenceLinkName("*", prompts.disadvantageLabel(1), "Title E2."));
  });

  test("a disadvantage's title keeps the error color, by DecisionView's own rule (issue #41)", async () => {
    const { default: DecisionView } = await import("./components/DecisionView.svelte");
    const root = show(DecisionView, { event, narrow: false, open: () => true, onToggle: () => undefined, onShowConversation: () => undefined, ...newProps });
    const title = [...root.querySelectorAll<HTMLElement>(".column")][1].querySelector(".entry .title");
    expect(title?.classList.contains("opposes")).toBe(true);
    const source = (await import("./components/DecisionView.svelte?raw")).default;
    expect(source).toMatch(/\.opposes \{ color: var\(--m3c-error\); \}/);
  });

  // Issue #35: both headings, and the entries labeled within each heading.
  test("each column has the headings Advantages: and Disadvantages:, and each entry its label", async () => {
    const { default: DecisionView } = await import("./components/DecisionView.svelte");
    const root = show(DecisionView, { event, narrow: false, open: () => true, onToggle: () => undefined, onShowConversation: () => undefined, ...newProps });
    const columns = [...root.querySelectorAll<HTMLElement>(".column")];
    expect(columns.map((c) => c.querySelector(".advantages-heading")?.textContent?.trim())).toEqual([prompts.ADVANTAGES_HEADING, prompts.ADVANTAGES_HEADING]);
    expect(columns.map((c) => [...c.querySelectorAll(".entry .label")].map((l) => l.textContent?.trim()))).toEqual([[prompts.advantageLabel(1)], [prompts.disadvantageLabel(1)]]);
  });

  // Issue #35, decision Q7: exactly the texts the view says oppose the option are marked, and only those are colored.
  test("the texts marked as opposing the option are exactly those the view model says oppose it", async () => {
    const { default: DecisionView } = await import("./components/DecisionView.svelte");
    const root = show(DecisionView, { event, narrow: false, open: () => true, onToggle: () => undefined, onShowConversation: () => undefined, ...newProps });
    const view = viewOf((event as { analysis: Parameters<typeof viewOf>[0] }).analysis);
    const expected = view.columns.flatMap((c) =>
      c.kind === "unclear" ? [] : [...c.advantages, ...c.disadvantages].flatMap((e) => [e.opposes, ...elementViewsOf(e).flatMap((el) => [el.opposes, ...el.arguments.map((a) => a.opposes)])]),
    );
    const marked = [...root.querySelectorAll<HTMLElement>(".title, .element-text, .argument")].map((n) => n.dataset.opposes === "true");
    expect(marked).toEqual(expected);
    expect(marked.filter(Boolean).length).toBeGreaterThan(0);
    for (const n of root.querySelectorAll<HTMLElement>("[data-opposes=true]")) expect(n.classList.contains("opposes")).toBe(true);
    for (const n of root.querySelectorAll<HTMLElement>("[data-opposes=false]")) expect(n.classList.contains("opposes")).toBe(false);
    for (const n of root.querySelectorAll<HTMLElement>("h3, .advantages-heading, .disadvantages-heading")) expect(n.classList.contains("opposes")).toBe(false);
  });

  // Issue #35, decision Q8: an unclear option's column states what is unclear, in place of its headings.
  test("an unclear column shows its statement and no headings", async () => {
    const { default: DecisionView } = await import("./components/DecisionView.svelte");
    const unclear = { ...(event as object), analysis: { decision: "d", columns: [{ kind: "argued", option: "SQLite", advantages: [entry("E1")], disadvantages: [] }, { kind: "unclear", option: "PostgreSQL", unclear: "It could mean a server or a hosted service." }], recommendation: { option: "", reason: "" } } } as never;
    const root = show(DecisionView, { event: unclear, narrow: false, open: () => true, onToggle: () => undefined, onShowConversation: () => undefined, ...newProps });
    const column = [...root.querySelectorAll<HTMLElement>(".column")][1];
    expect(column.querySelector("h3")?.textContent?.trim()).toBe("PostgreSQL");
    expect(column.querySelector(".unclear")?.textContent?.trim()).toBe("It could mean a server or a hosted service.");
    expect(column.querySelector(".advantages-heading, .disadvantages-heading, .entry")).toBe(null);
  });

  // Issue #87: every entry starts collapsed, its row the label and the whole title; a disputed entry carries the mark.
  describe("collapsed entries", () => {
    const view = viewOf((event as { analysis: Parameters<typeof viewOf>[0] }).analysis);
    const entries = view.columns.flatMap((c) => (c.kind === "unclear" ? [] : [...c.advantages, ...c.disadvantages]));
    const closed = async (toggled: [string, boolean][] = []) => {
      const { default: DecisionView } = await import("./components/DecisionView.svelte");
      return show(DecisionView, { event, narrow: false, open: () => false, onToggle: (entry: string, open: boolean) => void toggled.push([entry, open]), onShowConversation: () => undefined, ...newProps });
    };
    test("each entry is a collapsed button with its label and whole title; its elements, arguments and referents are absent", async () => {
      const root = await closed();
      const rows = [...root.querySelectorAll<HTMLButtonElement>(".entry > button.toggle")];
      expect(rows.map((b) => b.getAttribute("aria-expanded"))).toEqual(entries.map(() => "false"));
      expect(rows.map((b) => b.querySelector(".title")?.textContent?.trim())).toEqual(entries.map((e) => `${e.label} ${e.title}${e.symbol === null ? "" : ` ${e.symbol}`}`));
      for (const b of rows) {
        const controls = b.getAttribute("aria-controls");
        expect(controls).toBeTruthy();
        expect(document.getElementById(controls!)).toBe(null);
      }
      expect(root.querySelector(".element, .argument, .elements")).toBe(null);
      expect(root.textContent).not.toContain("But A1.");
      // Decision Q2 of the task: the whole title, wrapped, never cut; since issue #133 the analysis's heading wraps too.
      const source = (await import("./components/DecisionView.svelte?raw")).default;
      expect(source).not.toMatch(/text-overflow:\s*ellipsis|line-clamp/);
    });
    test("the mark is on exactly the disputed entries, named for what it means", async () => {
      const root = await closed();
      const marks = [...root.querySelectorAll<HTMLElement>(".entry")].map((e) => e.querySelector("[role=img].disputed")?.getAttribute("aria-label") ?? null);
      expect(marks).toEqual(entries.map((e) => (e.disputed ? prompts.ENTRY_DISPUTED_LABEL : null)));
      expect(marks.filter((m) => m !== null).length).toBeGreaterThan(0);
      expect(marks.filter((m) => m === null).length).toBeGreaterThan(0);
    });
    test("a click, Enter or Space on a row asks to open it; the button's name says what opens", async () => {
      const toggled: [string, boolean][] = [];
      const root = await closed(toggled);
      const first = one(root, ".entry > button.toggle") as HTMLButtonElement;
      expect(first.getAttribute("aria-label")).toBe(prompts.entryToggleName(entries[0].label, entries[0].title, false));
      first.click();
      // A native button turns Enter and Space into a click; jsdom does not, so the test checks it is a real button.
      expect(first.tagName).toBe("BUTTON");
      expect(first.getAttribute("type")).toBe("button");
      expect(toggled).toEqual([[entries[0].id, true]]);
    });
    test("an open entry shows its body, controlled by its button, and asks to close", async () => {
      const toggled: [string, boolean][] = [];
      const { default: DecisionView } = await import("./components/DecisionView.svelte");
      const root = show(DecisionView, { event, narrow: false, open: (id: string) => id === entries[0].id, onToggle: (entry: string, open: boolean) => void toggled.push([entry, open]), onShowConversation: () => undefined, ...newProps });
      const first = one(root, ".entry > button.toggle");
      expect(first.getAttribute("aria-expanded")).toBe("true");
      expect(first.getAttribute("aria-label")).toBe(prompts.entryToggleName(entries[0].label, entries[0].title, true));
      expect(document.getElementById(first.getAttribute("aria-controls")!)?.textContent).toContain("But A1.");
      first.click();
      expect(toggled).toEqual([[entries[0].id, false]]);
    });
  });

  test("below 390 px the analysis is not laid out; a message asks for a wider window", async () => {
    const { default: DecisionView } = await import("./components/DecisionView.svelte");
    const root = show(DecisionView, { event, narrow: true, open: () => true, onToggle: () => undefined, onShowConversation: () => undefined, ...newProps });
    expect(root.querySelector(".column")).toBe(null);
    expect(one(root, "[role=alert]").textContent).toBe(prompts.ENLARGE_WINDOW_NOTICE);
    expect(prompts.ENLARGE_WINDOW_NOTICE).toMatch(/390/);
  });

  // Issue #133, W1-R1-1 (the developer's decision of 12 Oct 2026, "Every control stays, windows scroll"): where the run
  // area leaves no room, the columns keep their floor and an opened text its share, and the run scrolls instead.
  test("with no room left, the columns' region still receives the floor", async () => {
    const { default: DecisionView } = await import("./components/DecisionView.svelte");
    const scroller = document.createElement("main");
    document.body.appendChild(scroller);
    const root = show(DecisionView, { event, narrow: false, open: () => true, onToggle: () => undefined, onShowConversation: () => undefined, ...newProps, scroller });
    expect(parseFloat(one(root, ".sideways").style.height)).toBeGreaterThanOrEqual(floorPx(16));
  });

  test("below 390 px, with no room left, an opened text receives its content up to the floor", async () => {
    const content = 1000;
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return { height: this.classList.contains("body-inner") ? content : 0, width: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    try {
      const { default: DecisionView } = await import("./components/DecisionView.svelte");
      const scroller = document.createElement("main");
      document.body.appendChild(scroller);
      const root = show(DecisionView, { event, narrow: true, open: () => true, onToggle: () => undefined, onShowConversation: () => undefined, ...newProps, openSection: "context", scroller });
      expect(one(root, ".body").style.height).toBe(`${Math.min(content, floorPx(16))}px`);
    } finally {
      rect.mockRestore();
    }
  });

  // jsdom has no layout, so the rule is read from the component's source: while deciding, the run scrolls, never clips.
  test("while deciding, the run container's rules scroll and clip nothing", async () => {
    const source = (await import("./components/App.svelte?raw")).default;
    const rules = [...source.matchAll(/([^{}]*\.deciding[^{}]*)\{([^}]*)\}/g)].filter(([, selector]) => /\.run[^,]*\.deciding\s*$/.test(selector.trim()));
    expect(rules.length).toBeGreaterThan(0);
    for (const [, , body] of rules) expect(body).not.toMatch(/overflow:\s*hidden/);
    expect(rules.some(([, , body]) => /overflow-y:\s*auto/.test(body))).toBe(true);
    const decision = (await import("./components/DecisionView.svelte?raw")).default;
    expect(decision).not.toMatch(/\.decision \{[^}]*overflow: hidden/);
  });
});

describe("TimelineRail: the plan", () => {
  const recorded = (text = "Add the **schema**.") => ({
    stages: [
      { key: "current-1", number: 1, title: "the schema and its records", steps: [{ id: "S1", number: 1, label: "Structured user questions (Q1)", text, status: "done" as const }, { id: "S2", number: 2, label: "The store", text: "x", status: "started" as const }] },
      { key: "current-2", number: 2, title: "the page", steps: [{ id: "S3", number: 1, label: "The rail", text: "y", status: "unfinished" as const }, { id: "S4", number: 2, label: "The tooltip", text: "z", status: "pending" as const }] },
    ],
  });
  const entry = (state: TimelineEntry["state"], plan: TimelineEntry["plan"]): TimelineEntry => ({ ...fresh, phase: { kind: "execution", n: 1 }, label: "Implementation", state, groups: [], steps: [], plan, currentStep: "S2" });
  const ahead = (kind: "planning" | "work", state: TimelineEntry["state"]): TimelineEntry => ({ ...fresh, phase: { kind, n: 1 }, label: phaseName({ kind, n: 1 }, 1), state, groups: [], steps: [], plan: null });
  const rows = (root: HTMLElement) => [...root.querySelectorAll("[data-plan-step]")].map((e) => `${e.getAttribute("data-plan-step")}:${e.querySelector("[data-plan-step-label]")?.textContent?.trim()}`);

  test("the stages and the numbered steps hang under the Implementation that carries the plan, each with its mark", () => {
    const root = showRail({ busy: true, executing: true, timeline: [ahead("planning", "done"), entry("active", recorded()), ahead("work", "ahead")] });
    expect([...root.querySelectorAll("[data-stage]")].map((e) => e.textContent?.trim())).toEqual([prompts.stageHeading(1, "the schema and its records"), prompts.stageHeading(2, "the page")]);
    expect(rows(root)).toEqual([
      `done:${prompts.planStepLabel(1, "Structured user questions (Q1)")}`,
      `current:${prompts.planStepLabel(2, "The store")}`,
      `unfinished:${prompts.planStepLabel(1, "The rail")}`,
      `pending:${prompts.planStepLabel(2, "The tooltip")}`,
    ]);
    // A running step's mark is the circular indicator, named for the step's state and the work (issue #50); its glyph stays for reduced motion.
    const marks = [...root.querySelectorAll("[data-plan-step] > .mark")].map((e) => [e.textContent?.trim(), e.getAttribute("aria-label") ?? e.querySelector("[role=progressbar]")?.getAttribute("aria-label")]);
    expect(marks).toEqual([["✓", prompts.PLAN_STEP_STATE_LABEL.done], ["●", prompts.stepWorkingLabel("planStep")], ["◐", prompts.PLAN_STEP_STATE_LABEL.unfinished], ["○", prompts.PLAN_STEP_STATE_LABEL.pending]]);
    expect(root.querySelector("[data-plan-step=current]")?.getAttribute("aria-current")).toBe("step");
  });

  test("without a running execution call a started step shows as unfinished, not current", () => {
    const root = showRail({ busy: false, executing: false, timeline: [entry("active", recorded())] });
    expect(rows(root)[1]).toBe(`unfinished:${prompts.planStepLabel(2, "The store")}`);
  });

  test("a phase ahead and a phase not reached have marks and names of their own", () => {
    const root = showRail({ busy: false, executing: false, timeline: [ahead("planning", "stopped"), entry("notReached", null), ahead("work", "ahead")] });
    const marks = [...root.querySelectorAll(".entry > .mark")].map((e) => [e.closest("[data-state]")?.getAttribute("data-state"), e.getAttribute("aria-label")]);
    expect(marks).toEqual([["stopped", prompts.TIMELINE_STATE_LABEL.stopped], ["notReached", prompts.TIMELINE_STATE_LABEL.notReached], ["ahead", prompts.TIMELINE_STATE_LABEL.ahead]]);
  });

  test("a step its phase ended without has a mark and a name of its own, apart from ahead and not reached", () => {
    const step = (kind: TimelineStep["kind"], state: TimelineStep["state"]): TimelineStep => ({ kind, label: prompts.stepLabel(kind), state, count: null, base: { answered: 0, total: 0 }, groups: [] });
    const questions: TimelineEntry = { ...fresh, phase: { kind: "questions" }, label: "Gather Requirements", state: "done", groups: [], steps: [step("formulate", "done"), step("clarification", "skipped")], plan: null };
    const root = showRail({ busy: false, executing: false, timeline: [questions, { ...entry("notReached", null), steps: [step("formulate", "notReached")] }, { ...ahead("work", "ahead"), steps: [step("formulate", "ahead")] }] });
    const mark = (state: string) => root.querySelector(`[data-step=${state}] .mark`);
    expect(mark("skipped")?.getAttribute("aria-label")).toBe(prompts.TIMELINE_STATE_LABEL.skipped);
    expect(typeof prompts.TIMELINE_STATE_LABEL.skipped).toBe("string");
    expect(prompts.TIMELINE_STATE_LABEL.skipped).not.toBe(prompts.TIMELINE_STATE_LABEL.notReached);
    const glyph = mark("skipped")?.textContent?.trim();
    expect(glyph).toBeTruthy();
    expect([mark("notReached")?.textContent?.trim(), mark("ahead")?.textContent?.trim()]).not.toContain(glyph);
  });

  test("focus opens the step's full text as a tooltip described by the step, and Escape closes it", () => {
    const root = showRail({ busy: false, executing: false, timeline: [entry("active", recorded())] });
    const button = one(root, "[data-plan-step] button");
    button.dispatchEvent(new FocusEvent("focus"));
    flushSync();
    const tip = one(root, "[role=tooltip]");
    expect(button.getAttribute("aria-describedby")).toBe(tip.id);
    expect(tip.querySelector("strong")?.textContent).toBe("schema");
    button.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    flushSync();
    expect(root.querySelector("[role=tooltip]")).toBe(null);
    button.dispatchEvent(new MouseEvent("mouseenter"));
    flushSync();
    expect(root.querySelector("[role=tooltip]")).not.toBe(null);
  });

  // W1-R1-1: the pointer crosses a gap between the button and the tooltip; the tooltip waits for it.
  test("after the pointer leaves the button the tooltip waits for it, stays open over the tooltip, and closes after both are left", () => {
    vi.useFakeTimers();
    try {
      const root = showRail({ busy: false, executing: false, timeline: [entry("active", recorded())] });
      const button = one(root, "[data-plan-step] button");
      const anchor = button.parentElement as HTMLElement;
      button.dispatchEvent(new MouseEvent("mouseenter"));
      flushSync();
      anchor.dispatchEvent(new MouseEvent("mouseleave"));
      flushSync();
      vi.advanceTimersByTime(TOOLTIP_GRACE_MS - 1);
      flushSync();
      const tip = one(root, "[role=tooltip]");
      tip.dispatchEvent(new MouseEvent("mouseenter"));
      vi.advanceTimersByTime(TOOLTIP_GRACE_MS * 2);
      flushSync();
      expect(root.querySelector("[role=tooltip]")).not.toBe(null);
      anchor.dispatchEvent(new MouseEvent("mouseleave"));
      flushSync();
      expect(root.querySelector("[role=tooltip]")).not.toBe(null);
      vi.advanceTimersByTime(TOOLTIP_GRACE_MS);
      flushSync();
      expect(root.querySelector("[role=tooltip]")).toBe(null);
    } finally {
      vi.useRealTimers();
    }
  });

  test("a step's text is sanitized: no script and no event handler survives", () => {
    const root = showRail({ busy: false, executing: false, timeline: [entry("active", recorded('<script>window.bad = 1</script><img src="x" onerror="window.bad = 2">'))] });
    const button = one(root, "[data-plan-step] button");
    button.dispatchEvent(new FocusEvent("focus"));
    flushSync();
    const tip = one(root, "[role=tooltip]");
    expect(tip.querySelector("script")).toBe(null);
    expect(tip.querySelector("[onerror]")).toBe(null);
  });
});

// Issue #42 (Q7): an indeterminate indicator written by hand, with no value and no completion, and the elapsed time of
// the current call beside it, ticking once per second. Issue #63: it is the circular indicator on the phase's mark, not
// a linear bar under the phase.
describe("TimelineRail: the busy indicator", () => {
  const active: TimelineEntry = { ...fresh, phase: { kind: "planning", n: 1 }, label: "Planning", state: "active", groups: [], steps: [], plan: null };
  afterEach(() => vi.useRealTimers());

  test("it is indeterminate: a progressbar without a value, and no element sized or moved by a value", () => {
    const root = showRail({ busy: true, executing: false, timeline: [active], callStartedAt: new Date(fixedNow()).toISOString() });
    const bar = one(root, "[role=progressbar]");
    expect(bar.getAttribute("aria-label")).toBe(prompts.stepWorkingLabel("phaseStep"));
    for (const attribute of ["aria-valuenow", "aria-valuemin", "aria-valuemax", "value"]) expect(bar.hasAttribute(attribute)).toBe(false);
    for (const el of [bar, ...bar.querySelectorAll<HTMLElement>("*")]) {
      expect(el.style.width, "a width set from a value").toBe("");
      expect(el.style.transform, "a transform set from a value").toBe("");
    }
    expect(bar.classList.contains("circular-indeterminate")).toBe(true);
    expect(bar.closest(".entry > .mark")).not.toBe(null);
    expect(root.querySelector("[data-busy], .indeterminate")).toBe(null);
  });

  test("the elapsed time of the call advances once per second from the call's start, and nothing marks it complete", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-28T12:00:05.000Z"));
    const root = showRail({ busy: true, executing: false, timeline: [active], callStartedAt: "2026-09-28T12:00:00.000Z" });
    expect(one(root, "[data-elapsed]").textContent?.trim()).toBe(prompts.runningFor(5_000));
    vi.advanceTimersByTime(60_000);
    flushSync();
    expect(one(root, "[data-elapsed]").textContent?.trim()).toBe(prompts.runningFor(65_000));
    expect(one(root, "[role=progressbar]").hasAttribute("aria-valuenow")).toBe(false);
  });

  test("no component uses LinearProgressEstimate", async () => {
    const sources = import.meta.glob("./components/*.svelte", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
    expect(Object.keys(sources).length).toBeGreaterThan(0);
    for (const [file, text] of Object.entries(sources)) expect(text.includes("LinearProgressEstimate"), file).toBe(false);
  });
});

// Issue #26 (S21): the activity line shows a retry as its count of attempts, not as progress.
test("the activity line shows retry 2 of 3", () => {
  const events: UiEvent[] = [
    { _tag: "AgentCallStarted", agent: "codex", purpose: "review", callId: "codex-1" },
    { _tag: "AgentCallEnded", agent: "codex", ok: false, callId: "codex-1" },
    { _tag: "TransportRetrying", wait: 1, agent: "codex", purpose: "review", attempt: 2, of: 3, delaySeconds: 10, fault: "stream disconnected", fromMs: 0, untilMs: 10_000 },
  ];
  const time = "2026-09-29T00:00:00Z";
  const messages: ServerMessage[] = [
    { type: "hello", preparation: PREPARATION_VIEW_OFF, chain: helloChain, location: "/p", current: { refinement: [1], implementation: null }, incarnation: "a" },
    { type: "replay", ui: [], runs: [] },
    { type: "event", run: 1, seq: 0, time, event: { _tag: "Started", project: "/p", location: "/p", task: "t", mode: "refinement", item: { id: "11", title: "t" } } },
    ...events.map((event, i): ServerMessage => ({ type: "event", run: 1, seq: i + 1, time, event: { _tag: "Notified", event } })),
  ];
  const s = messages.reduce(reduce, initialState);
  const root = show(StatusLine, { status: runOf(s, "refinement")?.dashboard.status ?? { _tag: "Idle" } });
  expect(one(root, "[data-status]").textContent).toContain("retry 2 of 3");
});

// Issue #63 (replacing W1-R1-4's indeterminate bar): the wait before a retry is known exactly, so the activity line counts
// it down with the determinate indicator of the usage-limit wait, and the time remaining beside it.
// The clock is fixed: the fraction and the time remaining are read when the component renders, so on the real clock
// whatever time passed between the test reading Date.now() and that render was added to the elapsed fraction. On a
// loaded machine (the CI runner, or npm test here) 100 ms of it was enough to read 22 where the test allowed 21.
test("the activity line counts down the wait before a retry with a determinate progressbar, and no indeterminate bar remains", () => {
  vi.useFakeTimers();
  try {
    const now = Date.UTC(2026, 9, 7, 12, 0, 0);
    vi.setSystemTime(now);
    const retrying = show(StatusLine, { status: activityStatus("Codex — connection lost, retry 1 of 3 (x)"), retry: { fromMs: now - 1000, untilMs: now + 4000, waitId: 1 } });
    const bar = one(retrying, "[role=progressbar]");
    expect(bar.getAttribute("aria-label")).toBe(prompts.RETRY_WAITING_LABEL);
    expect(Number(bar.getAttribute("aria-valuenow"))).toBe(20);
    expect(one(retrying, "[data-remaining]").textContent).toBe("0:04 left");
    expect(retrying.querySelector(".indeterminate, [data-waiting]")).toBe(null);
    const idle = show(StatusLine, { status: activityStatus("Codex — review") });
    expect(idle.querySelector("[role=progressbar]")).toBe(null);
  } finally {
    vi.useRealTimers();
  }
});

// Issue #171: a tracker request's repeat is counted down on the activity line as an agent's retry is.
test("the activity line counts down the wait before a tracker request's repeat, naming the tracker", () => {
  vi.useFakeTimers();
  try {
    const now = Date.UTC(2026, 9, 15, 12, 0, 0);
    vi.setSystemTime(now);
    const time = "2026-10-15T12:00:00Z";
    const event: UiEvent = { _tag: "TrackerRetrying", wait: 1, tracker: "GitHub", what: "reading item 155", attempt: 1, of: 5, delaySeconds: 15, fault: "no answer", fromMs: now - 3000, untilMs: now + 12_000 };
    const messages: ServerMessage[] = [
      { type: "hello", preparation: PREPARATION_VIEW_OFF, chain: helloChain, location: "/p", current: { refinement: [1], implementation: null }, incarnation: "a" },
      { type: "replay", ui: [], runs: [] },
      { type: "event", run: 1, seq: 0, time, event: { _tag: "Started", project: "/p", location: "/p", task: "t", mode: "refinement", item: { id: "155", title: "t" } } },
      { type: "event", run: 1, seq: 1, time, event: { _tag: "Notified", event } },
    ];
    const run = runOf(messages.reduce(reduce, initialState), "refinement");
    const root = show(StatusLine, { status: run?.dashboard.status ?? { _tag: "Idle" }, retry: run?.retry?.wait ?? null });
    expect(one(root, "[data-status]").textContent).toContain("GitHub");
    const bar = one(root, "[role=progressbar]");
    expect(Number(bar.getAttribute("aria-valuenow"))).toBe(20);
    expect(one(root, "[data-remaining]").textContent).toBe("0:12 left");
  } finally {
    vi.useRealTimers();
  }
});

// P1-R1-2: the countdown goes at the wait's end, between two ticks and with no further event (a wait received late, as
// after a replay), for a retry's wait and a usage limit's alike.
test("a countdown received 250 ms before its end is gone at its end, before the next one-second tick", () => {
  vi.useFakeTimers();
  try {
    const now = Date.UTC(2026, 9, 7, 12, 0, 0);
    vi.setSystemTime(now);
    const wait = { fromMs: now - 4750, untilMs: now + 250, waitId: 1 };
    for (const props of [{ status: activityStatus("Codex — retry"), retry: wait }, { status: activityStatus("Claude — waiting"), wait: { ...wait, agent: "claude" as const, purpose: "planning", limitType: "five_hour", basis: { kind: "reset", assumedZone: null } as const, refusalUrl: null, refusals: 1, firstRefusalMs: now, latestRefusalMs: now } }]) {
      vi.setSystemTime(now);
      const root = show(StatusLine, props);
      expect(root.querySelector("[role=progressbar]")).not.toBe(null);
      vi.advanceTimersByTime(250);
      flushSync();
      expect(root.querySelector("[role=progressbar]")).toBe(null);
      expect(root.querySelector("[data-remaining]")).toBe(null);
    }
  } finally {
    vi.useRealTimers();
  }
});

// Issue #50: M3's indeterminate circular progress indicator, written by hand: no value and no end, an SVG arc in the
// mark's box, and the static glyph kept for reduced motion.
describe("CircularIndeterminate", () => {
  test("a progressbar with the given name, no value, an SVG arc, and the static glyph in its markup", () => {
    const root = show(CircularIndeterminate, { label: "in progress: An agent is working", glyph: "●" });
    const bar = one(root, "[role=progressbar]");
    expect(bar.getAttribute("aria-label")).toBe("in progress: An agent is working");
    for (const attribute of ["aria-valuenow", "aria-valuemin", "aria-valuemax", "value"]) expect(bar.hasAttribute(attribute)).toBe(false);
    for (const el of [bar, ...bar.querySelectorAll<HTMLElement>("*")]) {
      expect(el.style.width, "a width set from a value").toBe("");
      expect(el.style.transform, "a transform set from a value").toBe("");
    }
    expect(bar.querySelector("svg circle, svg path")).not.toBe(null);
    expect(bar.querySelector("img")).toBe(null);
    expect(one(bar, "[data-glyph]").textContent).toBe("●");
    expect(bar.classList.contains("circular-indeterminate")).toBe(true);
  });
});

// Issue #50: the indicator and the current call's time are on the step that runs, not under the phase; the phase shows
// its own time: how long it has run, or how long it took.
describe("TimelineRail: where the indicator is", () => {
  afterEach(() => vi.useRealTimers());
  const gatherStep = (kind: TimelineStep["kind"], state: TimelineStep["state"]): TimelineStep => ({ kind, label: prompts.stepLabel(kind), state, count: null, base: { answered: 0, total: 0 }, groups: [] });
  const gather = (steps: TimelineStep[]): TimelineEntry => ({ ...fresh, phase: { kind: "questions" }, label: "Gather Requirements", state: "active", groups: [], steps, plan: null });
  const planStep = (id: string, number: number, status: "pending" | "started" | "done" | "unfinished") => ({ id, number, label: `step ${id}`, text: `text ${id}`, status });
  const implementation = (currentStep: string | null, statuses: Record<string, "pending" | "started" | "done" | "unfinished">): TimelineEntry => ({
    ...fresh,
    phase: { kind: "execution", n: 1 },
    label: "Implementation",
    state: "active",
    groups: [],
    steps: [],
    currentStep,
    plan: { stages: [{ key: "current-1", number: 1, title: "t", steps: ["S1", "S2"].map((id, i) => planStep(id, i + 1, statuses[id] ?? "pending")) }] },
  });
  const CALL = "2026-09-29T10:00:00.000Z";
  // Issue #63: the phase's indicator is its mark's circular indicator, with the call's time beside it.
  const entryBar = (root: HTMLElement) => root.querySelector(".entry > .mark [role=progressbar], .entry > button > .mark [role=progressbar]");

  test("Gather Requirements: the indicator and the call's time are inside the active step, not in the step ahead or under the phase", () => {
    const root = showRail({ busy: true, timeline: [gather([gatherStep("formulate", "active"), gatherStep("clarification", "ahead")])], callStartedAt: CALL });
    const active = one(root, "[data-step=active]");
    expect(active.querySelector("[role=progressbar]")).not.toBe(null);
    expect(active.querySelector("[data-elapsed]")).not.toBe(null);
    const ahead = one(root, "[data-step=ahead]");
    expect(ahead.querySelector("[role=progressbar]")).toBe(null);
    expect(ahead.querySelector("[data-elapsed]")).toBe(null);
    expect(entryBar(root)).toBe(null);
    expect(root.querySelectorAll("[role=progressbar]").length).toBe(1);
  });

  test("Implementation: the indicator and the call's time are inside the current plan step, not under the phase", () => {
    const root = showRail({ busy: true, executing: true, timeline: [implementation("S2", { S1: "done", S2: "started" })], callStartedAt: CALL });
    const current = one(root, "[data-plan-step=current]");
    expect(current.querySelector("[role=progressbar]")).not.toBe(null);
    expect(current.querySelector("[data-elapsed]")).not.toBe(null);
    expect(entryBar(root)).toBe(null);
    expect(root.querySelectorAll("[role=progressbar]").length).toBe(1);
  });

  test("Implementation with no step current: the phase carries the indicator, and a step left open shows as unfinished without one", () => {
    const cases: Record<string, "pending" | "started" | "done" | "unfinished">[] = [{}, { S1: "started", S2: "done" }];
    for (const statuses of cases) {
      const root = showRail({ busy: true, executing: true, timeline: [implementation(null, statuses)], callStartedAt: CALL });
      expect(entryBar(root)).not.toBe(null);
      expect(root.querySelector(".entry > [data-elapsed]")).not.toBe(null);
      expect(root.querySelector("[data-plan-step] [role=progressbar]")).toBe(null);
    }
  });

  test("an active step while no call runs shows its static mark and no indicator", () => {
    const root = showRail({ busy: false, timeline: [gather([gatherStep("formulate", "done"), gatherStep("clarification", "active")])] });
    expect(root.querySelector("[role=progressbar]")).toBe(null);
    expect(one(root, "[data-step=active] .mark").getAttribute("aria-label")).toBe(prompts.TIMELINE_STATE_LABEL.active);
  });

  test("the running indicator is named for the step and the work; the step keeps aria-current; the mark's box stays", () => {
    const idle = showRail({ busy: false, timeline: [gather([gatherStep("formulate", "active")])] });
    const running = showRail({ busy: true, timeline: [gather([gatherStep("formulate", "active")])], callStartedAt: CALL });
    const bar = one(running, "[data-step=active] [role=progressbar]");
    expect(bar.getAttribute("aria-label")).toBe(prompts.stepWorkingLabel("phaseStep"));
    expect(one(running, "[data-step=active]").getAttribute("aria-current")).toBe("step");
    // The glyph's box: the same element, with the same class, holds the static glyph or the indicator.
    const mark = (root: HTMLElement) => one(root, "[data-step=active] > .mark");
    expect(mark(running).className).toBe(mark(idle).className);
    expect(bar.parentElement).toBe(mark(running));
    const plan = showRail({ busy: true, executing: true, timeline: [implementation("S2", { S2: "started" })], callStartedAt: CALL });
    expect(one(plan, "[data-plan-step=current] [role=progressbar]").getAttribute("aria-label")).toBe(prompts.stepWorkingLabel("planStep"));
    expect(one(plan, "[data-plan-step=current]").getAttribute("aria-current")).toBe("step");
    expect(one(plan, "[data-plan-step=current] [role=progressbar]").parentElement?.classList.contains("mark")).toBe(true);
  });

  test("the active phase shows how long it has run, advancing while no call runs; an ended phase how long it took; others nothing", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-29T10:11:00.000Z"));
    const at = (iso: string) => `2026-09-29T${iso}.000Z`;
    const root = showRail({
      busy: false,
      timeline: [
        { ...fresh, phase: { kind: "planning", n: 1 }, label: "Planning", state: "done", groups: [], steps: [], plan: null, began: at("09:00:00"), ended: at("09:11:02") },
        { ...fresh, phase: { kind: "execution", n: 1 }, label: "Implementation", state: "stopped", groups: [], steps: [], plan: null, began: at("09:11:02"), ended: at("09:12:05") },
        { ...fresh, phase: { kind: "planning", n: 2 }, label: "Planning 2", state: "active", groups: [], steps: [], plan: null, began: at("10:00:00") },
        { ...fresh, phase: { kind: "execution", n: 2 }, label: "Implementation 2", state: "ahead", groups: [], steps: [], plan: null },
      ],
    });
    const times = () => [...root.querySelectorAll(".entry")].map((e) => e.querySelector(":scope > [data-phase-time]")?.textContent?.trim() ?? null);
    expect(times()).toEqual([prompts.phaseTook(662_000), prompts.phaseTook(63_000), prompts.phaseElapsed(660_000), null]);
    vi.advanceTimersByTime(5_000);
    flushSync();
    expect(times()[2]).toBe(prompts.phaseElapsed(665_000));
  });

  test("issue #89: the clock's tick reaches the running phase's time and never an ended phase's", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-29T10:11:00.000Z"));
    let reads = 0;
    const ended = { ...fresh, phase: { kind: "planning", n: 1 }, label: "Planning", state: "done", groups: [], steps: [], plan: null } as const;
    const counted = Object.defineProperties({ ...ended }, {
      began: { get: () => (reads++, "2026-09-29T09:00:00.000Z"), enumerable: true },
      ended: { get: () => (reads++, "2026-09-29T09:11:02.000Z"), enumerable: true },
    }) as TimelineEntry;
    const root = showRail({ busy: false, timeline: [counted, { ...fresh, phase: { kind: "execution", n: 1 }, label: "Implementation", state: "active", groups: [], steps: [], plan: null, began: "2026-09-29T10:00:00.000Z" }] });
    const times = () => [...root.querySelectorAll(".entry")].map((e) => e.querySelector(":scope > [data-phase-time]")?.textContent?.trim() ?? null);
    expect(times()).toEqual([prompts.phaseTook(662_000), prompts.phaseElapsed(660_000)]);
    reads = 0;
    vi.advanceTimersByTime(3_000);
    flushSync();
    expect(times()).toEqual([prompts.phaseTook(662_000), prompts.phaseElapsed(663_000)]);
    expect(reads).toBe(0);
  });

  test("a step shown under two Implementations: each tooltip has its own id, and each step is described by its own", () => {
    const ended: TimelineEntry = { ...implementation(null, { S1: "unfinished" }), state: "done", label: "Implementation 1" };
    const later: TimelineEntry = { ...implementation(null, { S1: "done" }), phase: { kind: "execution", n: 2 }, label: "Implementation 2" };
    const root = showRail({ busy: false, timeline: [ended, later] });
    const buttons = [...root.querySelectorAll<HTMLElement>("[data-plan-step] button")].filter((b) => b.textContent?.includes("step S1"));
    expect(buttons.length).toBe(2);
    buttons[0].dispatchEvent(new FocusEvent("focus"));
    buttons[1].dispatchEvent(new MouseEvent("mouseenter"));
    flushSync();
    const tips = [...root.querySelectorAll("[role=tooltip]")].map((t) => t.id);
    expect(tips.length).toBe(2);
    expect(new Set(tips).size).toBe(2);
    expect(buttons.map((b) => b.getAttribute("aria-describedby"))).toEqual(tips);
  });

  test("a stage of the current plan and a stage of removed steps with the same number both render", () => {
    const entry: TimelineEntry = {
      ...implementation(null, {}),
      state: "done",
      plan: { stages: [{ key: "current-2", number: 2, title: "now", steps: [planStep("S3", 1, "done")] }, { key: "record-2", number: 2, title: "then", steps: [planStep("S1", 1, "unfinished")] }] },
    };
    const root = showRail({ busy: false, timeline: [entry] });
    expect([...root.querySelectorAll("[data-stage]")].map((e) => e.textContent?.trim())).toEqual([prompts.stageHeading(2, "now"), prompts.stageHeading(2, "then")]);
  });

  // The seam of the prompt, the reducer and the rail (P1-R1-5): what executePrompt tells Claude Code to report when it
  // resumes a step is the report that puts the indicator back on that step.
  test("the resume sentence of executePrompt, folded as reports, moves the indicator from S2 to the phase and back to S1", () => {
    expect(prompts.executePrompt(runRootOf("implementation", "1", "2026-01-01T00:00:00.000Z"), "t", true, { commands: [], suite: null, endToEnd: null }).includes(prompts.resumeStepSentence)).toBe(true);
    expect(prompts.resumeStepSentence.includes(`'${prompts.REPORT_STEP_STATUSES[0]}'`)).toBe(true);
    const plan = (s1: "started" | "unfinished", s2: "pending" | "started" | "done") => ({ stages: [{ number: 1, title: "t", steps: [planStep("S1", 1, s1), planStep("S2", 2, s2)] }] });
    const report = (id: string, status: (typeof prompts.REPORT_STEP_STATUSES)[number], p: ReturnType<typeof plan>): UiEvent => ({ _tag: "PlanChanged", phase: 1, plan: p, step: { id, status } });
    const events: UiEvent[] = [
      { _tag: "PhaseBegan", phase: { kind: "execution", n: 1 } },
      { _tag: "AgentCallStarted", agent: "claude", purpose: "execution", callId: "claude-1" },
      report("S1", "started", plan("started", "pending")),
      report("S2", "started", plan("started", "started")),
    ];
    const done = report("S2", "done", plan("started", "done"));
    const resumed = report("S1", prompts.REPORT_STEP_STATUSES[0], plan("started", "done"));
    const rail = (list: UiEvent[]) => {
      const messages: ServerMessage[] = [
        { type: "hello", preparation: PREPARATION_VIEW_OFF, chain: helloChain, location: "/p", current: { refinement: [1], implementation: null }, incarnation: "a" },
        { type: "replay", ui: [], runs: [] },
        { type: "event", run: 1, seq: 0, time: CALL, event: { _tag: "Started", project: "/p", location: "/p", task: "t", mode: "refinement", item: { id: "11", title: "t" } } },
        ...list.map((event, i): ServerMessage => ({ type: "event", run: 1, seq: i + 1, time: CALL, event: { _tag: "Notified", event } })),
      ];
      const run = runOf(messages.reduce(reduce, initialState), "refinement")!;
      return showRail({ timeline: run.timeline, busy: run.busy, executing: executing(run), callStartedAt: callStartedAt(run) });
    };
    const where = (root: HTMLElement) => one(root, "[role=progressbar]").closest("[data-plan-step], .entry")?.querySelector("[data-plan-step-label], [data-label]")?.textContent?.trim();
    expect(where(rail(events))).toBe(prompts.planStepLabel(2, "step S2"));
    expect(where(rail([...events, done]))).toBe("Implementation");
    expect(where(rail([...events, done, resumed]))).toBe(prompts.planStepLabel(1, "step S1"));
  });
});

// Issue #137 (the developer's instruction of 11 Oct 2026, which superseded S27): the question pane shows the question as
// its heading, the origin under it, the choices, the field and Send, and then the context and the attached material as
// collapsed sections that expand; no region of the pane scrolls on its own.
describe("QuestionPane's order", () => {
  const question: PresentedQuestion = {
    number: 4,
    origin: { kind: "relayed" },
    context: { blocks: [{ kind: "paragraph", pieces: [...plainPieces("The "), ref("service", "s"), ...plainPieces(" keeps its data in a database.")] }], by: "agent" },
    history: [],
    explanations: [shownOf({ id: "s", term: "service", senses: ["The program this task builds."] })],
    question: [...plainPieces("Which database should the "), ref("service", "s"), ...plainPieces(" use?")],
    options: [
      { label: plainPieces("SQLite"), description: plainPieces("a file"), figure: null, answer: { token: "1" } },
      { label: plainPieces("More cycles"), description: plainPieces("go on"), figure: null, answer: { numeric: true } },
    ],
    attached: { kind: "reviewFacts", blocks: plainBlocks("**The facts** of the case.") as [Block] },
    decision: null,
  };
  const withQuestion = (q: PresentedQuestion = question, text = prompts.optionOrTextPrompt): Widget => ({ ...widget(text), question: q, presentedAt: null });

  test("the heading is the question's number and its text, not the origin line", () => {
    const root = show(QuestionPane, { widget: withQuestion(), onAnswer: () => undefined });
    const heading = one(root, "h2");
    expect(heading.classList.contains("m3-font-title-medium")).toBe(true);
    expect(one(heading, ".number").textContent?.trim()).toBe(prompts.questionTitle(4));
    expect(one(heading, ".question-text").textContent?.trim()).toBe("Which database should the service use?");
    expect(heading.textContent).not.toContain(prompts.originLine(question.origin, null));
    const origin = one(root, ".origin");
    expect(origin.classList.contains("m3-font-body-small")).toBe(true);
    expect(origin.textContent?.trim()).toBe(prompts.originLine(question.origin, null));
  });

  test("top to bottom: heading, origin, options, the hint, the choices, the field and Send, then the sections", () => {
    const root = show(QuestionPane, { widget: withQuestion(), onAnswer: () => undefined });
    const order = [one(root, "h2"), one(root, ".origin"), one(root, "[role=group]"), one(root, ".asks"), one(root, ".choices"), one(root, "input[name=answer]"), one(root, "button[name=send]"), sectionToggle(root, prompts.CONTEXT_HEADING)!, sectionToggle(root, prompts.attachedHeading("reviewFacts"))!];
    expect(one(root, "[role=group]").getAttribute("aria-label")).toBe(prompts.PROPOSED_ANSWERS_LABEL);
    for (let k = 1; k < order.length; k++) expect(order[k - 1].compareDocumentPosition(order[k]) & Node.DOCUMENT_POSITION_FOLLOWING, `element ${k}`).toBeTruthy();
    const cards = [...root.querySelectorAll<HTMLButtonElement>(".options button")];
    expect(cards[0].textContent).toContain("1.");
    expect(cards[0].textContent).toContain("SQLite");
    expect(one(root, ".numeric").textContent).toContain(prompts.NUMERIC_OPTION_NOTE);
  });

  // Issue #166 (requirements Q1): Technical Context is open when the question first appears; the others start closed.
  test("Technical Context starts open with its text, the attached material closed, and each toggles", () => {
    const root = show(QuestionPane, { widget: withQuestion(), onAnswer: () => undefined });
    const context = sectionToggle(root, prompts.CONTEXT_HEADING)!;
    const attached = sectionToggle(root, prompts.attachedHeading("reviewFacts"))!;
    expect(context.getAttribute("aria-expanded")).toBe("true");
    expect(document.getElementById(context.getAttribute("aria-controls")!)?.textContent).toContain("The service keeps its data in a database.");
    expect(attached.getAttribute("aria-expanded")).toBe("false");
    expect(document.getElementById(attached.getAttribute("aria-controls")!)).toBe(null);
    context.click();
    flushSync();
    expect(context.getAttribute("aria-expanded")).toBe("false");
    expect(root.textContent).not.toContain("keeps its data in a database");
    attached.click();
    flushSync();
    expect(document.getElementById(attached.getAttribute("aria-controls")!)?.innerHTML).toContain("<strong>The facts</strong>");
    // The explanation costs no space until it is asked for: no list of terms (task of issue #36).
    expect(root.querySelector(".terms, dl")).toBe(null);
    expect(root.textContent).not.toContain("The program this task builds.");
  });

  test("an agreed question's reason is under Why You're Being Asked This; a permission's input under its own heading; none without material", () => {
    const reason = show(QuestionPane, { widget: withQuestion({ ...question, origin: { kind: "clarification", id: "Q1" }, attached: { kind: "reason", blocks: plainBlocks("the plan needs it") as [Block] } }), onAnswer: () => undefined });
    expect(prompts.attachedHeading("reason")).toBe("Why You're Being Asked This");
    expect(sectionToggle(reason, prompts.attachedHeading("reason"))?.getAttribute("aria-expanded")).toBe("false");
    const request = show(QuestionPane, { widget: withQuestion({ ...question, attached: { kind: "request", blocks: prompts.toolInputBlocks({ command: "ls" }) as [Block] } }), onAnswer: () => undefined });
    expect(sectionToggle(request, prompts.attachedHeading("request"))?.getAttribute("aria-expanded")).toBe("false");
    const none = show(QuestionPane, { widget: withQuestion({ ...question, attached: null }), onAnswer: () => undefined });
    expect(none.querySelectorAll(".pane button.toggle").length).toBe(1);
  });

  test("no region below the heading scrolls on its own", async () => {
    const root = show(QuestionPane, { widget: withQuestion(), onAnswer: () => undefined });
    openSections(root);
    expect(root.querySelector(".top, .bottom")).toBe(null);
    // jsdom applies no component styles, so the rules are read from the component's source.
    const source = (await import("./components/QuestionPane.svelte?raw")).default;
    const css = source.slice(source.indexOf("<style>"));
    const scrolling = [...css.matchAll(/\n\s*([^{}\n]+)\{([^}]*)\}/g)].filter((m) => /overflow-y: auto|max-height/.test(m[2])).map((m) => m[1].trim());
    expect(scrolling).toEqual([".pane"]);
  });

  test("a card sends its answer; a numeric option is no button", () => {
    const sent: string[] = [];
    const root = show(QuestionPane, { widget: withQuestion(), onAnswer: (_p: number, t: string) => void sent.push(t) });
    const cards = [...root.querySelectorAll<HTMLButtonElement>(".options button")];
    expect(cards.length).toBe(1);
    cards[0].click();
    expect(sent).toEqual(["1"]);
  });

  test("a context the program wrote carries the note; the attached material is inside the pane", () => {
    const agreed: PresentedQuestion = { ...question, origin: { kind: "clarification", id: "Q1" }, context: { blocks: plainBlocks("Interloq asks."), by: "program" }, options: [], explanations: [], attached: { kind: "reason", blocks: [{ kind: "document", markdown: "The plan needs a database." }] }, question: plainPieces("Which database?") };
    const root = show(QuestionPane, { widget: withQuestion(agreed, prompts.clarificationMessagePrompt), onAnswer: () => undefined });
    openSections(root);
    expect(one(root, ".context").textContent).toContain(prompts.PROGRAM_CONTEXT_NOTE);
    expect(one(root, ".details").textContent).toContain("The plan needs a database.");
    expect(sectionToggle(root, prompts.attachedHeading("reason"))).not.toBe(undefined);
  });

  // S28: every occurrence of a term in the context, the details, the question and the options carries its explanation,
  // reachable by hover and by keyboard; Escape closes it.
  test("a term's occurrences open its tooltip on focus and on hover; Escape closes it", () => {
    const root = show(QuestionPane, { widget: withQuestion(), onAnswer: () => undefined });
    // Issue #137: the question is the heading, and the context is read once its section is opened.
    openSections(root);
    const marks = [...root.querySelectorAll<HTMLElement>(".term")];
    expect(marks.map((m) => (m.closest(".context") !== null ? "context" : m.closest("h2 .question-text") !== null ? "question" : "?"))).toEqual(["question", "context"]);
    marks[0].focus();
    marks[0].dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    flushSync();
    expect(one(document.body, "[role=tooltip]").textContent).toContain("The program this task builds.");
    expect(marks[0].getAttribute("aria-describedby")).toBe(one(document.body, "[role=tooltip]").id);
    marks[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    flushSync();
    expect(document.querySelector("[role=tooltip]")).toBe(null);
    marks[0].dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    flushSync();
    expect(document.querySelector("[role=tooltip]")).not.toBe(null);
  });

  // S41 (W2-R1-4): the numeric option (More cycles) carries its terms like every other option.
  test("a term in the numeric option's label and description is marked and opens its explanation", () => {
    const limit: PresentedQuestion = {
      ...question,
      explanations: [shownOf({ id: "c", term: "cycles", senses: ["Rounds of review and response."] }), shownOf({ id: "r", term: "reviewer", senses: ["Codex, which checks the plan."] })],
      question: plainPieces("Should the review stop?"),
      context: { blocks: plainBlocks("The review has reached its limit."), by: "agent" },
      history: [],
      attached: null,
      options: [{ label: [...plainPieces("More "), ref("cycles", "c")], description: [...plainPieces("let the "), ref("reviewer", "r"), ...plainPieces(" go on")], figure: null, answer: { numeric: true } }],
    };
    const root = show(QuestionPane, { widget: withQuestion(limit), onAnswer: () => undefined });
    const numeric = one(root, ".numeric");
    const marks = [...numeric.querySelectorAll<HTMLElement>(".term")];
    expect(marks.map((m) => m.textContent)).toEqual(["cycles", "reviewer"]);
    expect(numeric.textContent).toContain(prompts.NUMERIC_OPTION_NOTE);
    marks[1].dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    flushSync();
    expect(one(document.body, "[role=tooltip]").textContent).toContain("Codex, which checks the plan.");
    marks[0].focus();
    marks[0].dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    flushSync();
    expect(document.getElementById(marks[0].getAttribute("aria-describedby") ?? "")!.textContent).toContain("Rounds of review and response.");
  });

  // S44 (W3-R1-1): a term's tooltip is never inside the card it explains, so a click in it answers nothing.
  test("a click in the tooltip of a term in an option card sends nothing; the tooltip is in no button", () => {
    const sent: string[] = [];
    const q: PresentedQuestion = { ...question, explanations: [shownOf({ id: "f", term: "file", senses: ["A file on the disk."] })], options: [{ label: plainPieces("SQLite"), description: [...plainPieces("one "), ref("file", "f")], figure: null, answer: { token: "1" } }] };
    const root = show(QuestionPane, { widget: withQuestion(q), onAnswer: (_p: number, t: string) => void sent.push(t) });
    const mark = one(root, ".options .term");
    mark.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    flushSync();
    const tip = one(document.body, "[role=tooltip]");
    expect(tip.closest("button")).toBe(null);
    tip.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    tip.querySelector("p")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    flushSync();
    expect(sent).toEqual([]);
  });

  test("Show the conversation calls its handler", () => {
    let shown = 0;
    const root = show(QuestionPane, { widget: withQuestion(), onAnswer: () => undefined, onShowConversation: () => void shown++ });
    one(root, "button[name=conversation]").click();
    expect(shown).toBe(1);
  });
});

// S25 (issue #25): every submission that ends the run, clicked or typed, and Stop task are confirmed in an M3 dialog;
// only confirming sends it; Cancel keeps the typed text and returns focus. The run-ending buttons use the error role.
describe("the confirmation before a run ends, in the page", () => {
  const openDialog = (root: ParentNode) => root.querySelector<HTMLDialogElement>("dialog[open]");
  const pane = (text: string) => {
    const sent: string[] = [];
    const root = show(QuestionPane, { widget: widget(text), onAnswer: (_p: number, t: string) => void sent.push(t) });
    return { root, sent };
  };
  const enter = (el: HTMLElement) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));

  test("a click on End the run opens the dialog; confirming sends q", () => {
    const { root, sent } = pane(prompts.decisionPrompt);
    const end = [...root.querySelectorAll<HTMLButtonElement>(".choices button")].find((b) => b.textContent?.trim() === prompts.END_RUN_LABEL)!;
    expect(end.closest(".ends-run")).not.toBe(null);
    end.click();
    flushSync();
    expect(sent).toEqual([]);
    expect(openDialog(root)?.textContent).toContain(prompts.confirmEndText("endRun"));
    one(root, "dialog button[name=confirm-end]").click();
    flushSync();
    expect(sent).toEqual(["q"]);
  });

  test("typed q with Enter opens the dialog; Cancel sends nothing and keeps the text in the field", () => {
    const { root, sent } = pane(prompts.decisionPrompt);
    const input = one(root, "input[name=answer]") as HTMLInputElement;
    type(input, "q");
    enter(input);
    flushSync();
    expect(openDialog(root)).not.toBe(null);
    one(root, "dialog button[name=cancel-end]").click();
    flushSync();
    expect(sent).toEqual([]);
    expect(input.value).toBe("q");
    expect(openDialog(root)).toBe(null);
  });

  test("typed /quit in a message opens the dialog", () => {
    const { root, sent } = pane(prompts.clarificationMessagePrompt);
    const field = one(root, "textarea[name=answer]") as HTMLTextAreaElement;
    type(field, "/quit");
    enter(field);
    flushSync();
    expect(openDialog(root)?.textContent).toContain(prompts.confirmEndText("endRun"));
    expect(sent).toEqual([]);
  });

  test("at the cycle limit, 0, an empty submission and an invalid number open the dialog of the halt; a count does not", () => {
    for (const text of ["0", "", "x"]) {
      const { root, sent } = pane(prompts.limitPrompt);
      const input = one(root, "input[name=answer]") as HTMLInputElement;
      type(input, text);
      enter(input);
      flushSync();
      expect(openDialog(root)?.textContent, text).toContain(prompts.confirmEndText("limitStop"));
      one(root, "dialog button[name=confirm-end]").click();
      flushSync();
      expect(sent).toEqual([text]);
    }
    const { root, sent } = pane(prompts.limitPrompt);
    const input = one(root, "input[name=answer]") as HTMLInputElement;
    type(input, "3");
    enter(input);
    flushSync();
    expect(openDialog(root)).toBe(null);
    expect(sent).toEqual(["3"]);
  });

  test("Stop task opens the dialog; only confirming stops the run", () => {
    const stopped: number[] = [];
    const run = { ...emptyRun(3), project: "/p", task: "t" };
    const root = show(TopBar, { run, location: null, connection: "open", onStop: (_i: string, r: number) => void stopped.push(r) });
    openSettings(root);
    one(root, "button[name=stop]").click();
    flushSync();
    expect(stopped).toEqual([]);
    expect(openDialog(root)?.textContent).toContain(prompts.confirmEndText("stopTask"));
    one(root, "dialog button[name=confirm-end]").click();
    flushSync();
    expect(stopped).toEqual([3]);
  });
});

// S25, the seam: the page confirms by the one predicate, endingOf of src/input.ts, which the scripted Ui of the tests uses too.
test("the question pane and the scripted Ui both take endingOf from src/input.ts", async () => {
  const pane = (await import("./components/QuestionPane.svelte?raw")).default;
  const scripted = (await import("../../test/helpers.ts?raw")).default;
  for (const source of [pane, scripted]) expect(source).toMatch(/import \{[^}]*\bendingOf\b[^}]*\} from "(\.\.\/\.\.\/\.\.\/src|\.\.\/src)\/input\.ts"/);
});

// S28: the words of an answered question on the dashboard, and of the question beside its analysis, carry their
// explanations; the dashboard shows the question whole, its options' labels on their own lines (S14; issue #22).
test("an answered question on the dashboard marks its words; the question beside an analysis marks its words", async () => {
  const zod = [shownOf({ id: "z", term: "zod", senses: ["A library."] })];
  const asked: PresentedQuestion = { number: 2, origin: { kind: "relayed" }, context: { blocks: [{ kind: "paragraph", pieces: [ref("Zod", "z"), ...plainPieces(" checks data.")] }], by: "agent" }, history: [], explanations: zod, question: [...plainPieces("Use "), ref("zod", "z"), ...plainPieces("?")], options: [{ label: plainPieces("Yes"), description: plainPieces("declare it"), figure: null, answer: { token: "1" } }], attached: null, decision: null };
  const root = show(AnsweredQuestion, { question: asked });
  expect([...root.querySelectorAll(".term")].map((m) => m.textContent)).toEqual(["Zod", "zod"]);
  expect(one(root, ".option-label").textContent).toContain("Yes");
  expect(one(root, ".option-description").textContent).toBe("declare it");
  const { default: DecisionView } = await import("./components/DecisionView.svelte");
  const presented = asked;
  const analyzed = { _tag: "DecisionAnalyzed", decision: 1, question: "Use zod?", presented, options: [], analysis: { decision: "d", columns: [], recommendation: { option: "", reason: "" } } } as never;
  // Issue #133: the question is the heading; its context is under Technical Context, opened here.
  const view = show(DecisionView, { event: analyzed, narrow: false, open: () => true, onToggle: () => undefined, onShowConversation: () => undefined, openSection: "context", onSection: () => undefined, answers: noAnswers });
  expect([...view.querySelectorAll(".head .term, .body .term")].length).toBe(2);
});

// S51 (W3-R1-2 of work review 5): code in rendered Markdown keeps its whitespace in the pane, beside an analysis and in
// the transcript, by one shared rule. jsdom has no layout (the widths are measured by e2e L22), so this reads the rule
// from its stylesheet and asserts that each of the three components renders its code inside the class the rule targets.
describe("the shared rule for code in rendered Markdown", () => {
  const ruleOf = (css: string, selector: string) => {
    const at = css.replace(/\/\*[\s\S]*?\*\//g, "").split("}").find((block) => block.split("{")[0].split(",").map((s) => s.trim()).includes(selector));
    return at === undefined ? "" : at.split("{")[1];
  };
  test("theme.css imports no scheme; main.ts imports every scheme through virtual:color-schemes.css", async () => {
    // Issue #290 (issue #256 before it). Read from disk: Vitest's CSS handling gives a `?raw` stylesheet as empty text.
    const { readFileSync } = await import("node:fs");
    const css = readFileSync("web/src/theme.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(css).not.toMatch(/m3-svelte\/etc\/livetheme\//);
    expect(readFileSync("web/src/main.ts", "utf8")).toMatch(/import "virtual:color-schemes\.css";/);
  });
  test("theme.css keeps the whitespace of inline code and of code blocks, a tab wider than a space", async () => {
    // Read from disk: Vitest's CSS handling gives a `?raw` stylesheet as empty text.
    const { readFileSync } = await import("node:fs");
    const css = readFileSync("web/src/theme.css", "utf8");
    const inline = ruleOf(css, ".markdown code");
    expect(inline).toMatch(/white-space:\s*break-spaces/);
    expect(inline).toMatch(/tab-size:\s*4/);
    const block = ruleOf(css, ".markdown pre code");
    expect(block).toMatch(/white-space:\s*pre\b/);
    expect(ruleOf(css, ".markdown pre")).toMatch(/overflow-x:\s*auto/);
    // Inline code measures its tab stops from its own start, so a tab never looks like one space.
    expect(ruleOf(css, ".markdown :not(pre) > code")).toMatch(/display:\s*inline-block/);
  });
  test("no component copies the rule", async () => {
    for (const source of [await import("./components/QuestionPane.svelte?raw"), await import("./components/DecisionView.svelte?raw"), await import("./components/Message.svelte?raw")]) {
      expect(source.default).not.toMatch(/break-spaces/);
    }
  });
  test("QuestionPane, DecisionView and Message render their code inside .markdown", async () => {
    const details = prompts.toolInputBlocks({ command: " a " });
    const presented: PresentedQuestion = { number: 1, origin: { kind: "relayed" }, context: { blocks: plainBlocks("Run `x`."), by: "agent" }, history: [], explanations: [], question: plainPieces("Q?"), options: [], attached: { kind: "request", blocks: details as [Block] }, decision: null };
    const pane = show(QuestionPane, { widget: { ...widget(prompts.optionOrTextPrompt), question: presented, presentedAt: null }, onAnswer: () => undefined });
    // Issue #137: the pane's attached material is read once its section is opened.
    openSections(pane);
    const { default: DecisionView } = await import("./components/DecisionView.svelte");
    const event = { _tag: "DecisionAnalyzed", decision: 1, question: "Q?", presented, options: [], analysis: { decision: "Q?", columns: [], recommendation: { option: "", reason: "" } } } as never;
    // Issue #133: beside an analysis the attached material is read once its heading is opened.
    const beside = one(show(DecisionView, { event, narrow: false, open: () => true, onToggle: () => undefined, onShowConversation: () => undefined, openSection: "attached", onSection: () => undefined, answers: noAnswers }), ".body");
    const answered = show(AnsweredQuestion, { question: presented });
    for (const [what, root] of [["the pane", pane], ["beside an analysis", beside], ["the dashboard's answer", answered]] as const) {
      const codes = [...root.querySelectorAll("code")].filter((c) => c.textContent === " a ");
      expect(codes.length, what).toBe(1);
      expect(codes[0].closest(".markdown"), what).not.toBe(null);
    }
  });
});

// Issue #36 (replacing S59's marking of a split term): a piece that refers to an explanation sits beside inline
// formatting in the question pane and beside an analysis; the formatting is rendered and the word carries its explanation.
describe("a word that refers to an explanation beside inline formatting in the context", () => {
  const presented: PresentedQuestion = { number: 3, origin: { kind: "relayed" }, context: { blocks: [{ kind: "paragraph", pieces: [...plainPieces("The **saved** "), ref("cache key", "k"), ...plainPieces(" identifies the result.")] }], by: "agent" }, history: [], explanations: [shownOf({ id: "k", term: "cache key", senses: ["The name of a saved result."] })], question: plainPieces("Should we keep it?"), options: [], attached: null, decision: null };
  const check = (region: Element) => {
    expect(region.querySelector("strong")?.textContent).toBe("saved");
    expect(region.textContent).not.toContain("*");
    const words = [...region.querySelectorAll<HTMLElement>(".term")];
    expect(words.map((m) => m.textContent)).toEqual(["cache key"]);
    words[0].dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    flushSync();
    expect(one(document.body, "[role=tooltip]").textContent).toContain("The name of a saved result.");
  };
  test("in the question pane", () => {
    const root = show(QuestionPane, { widget: { ...widget(prompts.optionOrTextPrompt), question: presented, presentedAt: null }, onAnswer: () => undefined });
    // Issue #137: the context is read once its section is opened.
    openSections(root);
    check(one(root, ".context"));
  });
  test("beside an analysis", async () => {
    const { default: DecisionView } = await import("./components/DecisionView.svelte");
    const event = { _tag: "DecisionAnalyzed", decision: 1, question: "Q?", presented, options: [], analysis: { decision: "Q?", columns: [], recommendation: { option: "", reason: "" } } } as never;
    // Issue #133: the context is under Technical Context, opened here.
    const root = show(DecisionView, { event, narrow: false, open: () => true, onToggle: () => undefined, onShowConversation: () => undefined, openSection: "context", onSection: () => undefined, answers: noAnswers });
    check(one(root, ".body"));
  });
});

// S14 (issue #59): an option's label is set apart from its text: in bold, on its own line, a separate element.
test("each option card shows its label in bold as its own element and its description as another", () => {
  const presented: PresentedQuestion = { number: 1, origin: { kind: "relayed" }, context: { blocks: plainBlocks("c"), by: "agent" }, history: [], explanations: [], question: plainPieces("Which?"), options: [{ label: plainPieces("SQLite"), description: plainPieces("one file, no server"), figure: null, answer: { token: "1" } }, { label: plainPieces("More cycles"), description: plainPieces("go on"), figure: null, answer: { numeric: true } }], attached: null, decision: null };
  const root = show(QuestionPane, { widget: { ...widget(prompts.optionOrTextPrompt), question: presented, presentedAt: null }, onAnswer: () => undefined });
  for (const option of [one(root, ".options button"), one(root, ".numeric")]) {
    const label = one(option, ".option-label");
    const description = one(option, ".option-description");
    expect(label.querySelector("strong")).not.toBe(null);
    expect(label.contains(description)).toBe(false);
    expect(description.contains(label)).toBe(false);
    expect(label.textContent).not.toContain("—");
  }
  expect(one(root, ".options button .option-label strong").textContent).toBe("SQLite");
  expect(one(root, ".options button .option-description").textContent).toBe("one file, no server");
});

// Issue #68: during a wait for a usage limit, the activity line shows M3's determinate linear indicator with the fraction of
// the wait elapsed and the time remaining, in place of the indeterminate one.
test("the activity line shows a determinate progressbar and the time remaining during a usage-limit wait", () => {
  const now = fixedNow();
  const wait = { agent: "claude" as const, purpose: "planning", limitType: "five_hour", basis: { kind: "reset", assumedZone: null } as const, fromMs: now - 3_600_000, untilMs: now + 3_600_000, waitId: 1, refusalUrl: null, refusals: 1, firstRefusalMs: now, latestRefusalMs: now };
  const root = show(StatusLine, { status: activityStatus("Claude — waiting"), wait });
  const bar = one(root, "[role=progressbar]");
  expect(bar.getAttribute("aria-label")).toBe(prompts.USAGE_LIMIT_WAITING_LABEL);
  const value = Number(bar.getAttribute("aria-valuenow"));
  expect(value).toBe(50);
  expect(one(root, "[data-remaining]").textContent).toBe("1:00:00 left");
  const plain = show(StatusLine, { status: activityStatus("Codex — review"), wait: null });
  expect(plain.querySelector("[role=progressbar]")).toBe(null);
  expect(plain.querySelector("[data-remaining]")).toBe(null);
});

// Issue #60: every place the page shows a phase's name derives it from phaseLabel (through phaseName). The expected
// names come from phaseName alone, so a rail entry or a band that writes a name by hand fails whatever the name is.
test("the seam of the phase names: the rail and the bands show phaseName's names", () => {
  const time = "2026-10-07T14:00:00.000Z";
  const phases = foreseenPhases("implementation", iterationsOf(2));
  const events: unknown[] = [
    { _tag: "Started", project: "/p", location: "/p", task: "t", mode: "refinement", item: { id: "11", title: "t" } },
    { _tag: "Notified", event: { _tag: "PhasesForeseen", phases } },
    ...phases.flatMap((phase, i) => [{ _tag: "Notified", event: { _tag: "PhaseBegan", phase } }, { _tag: "Notified", event: { _tag: "ReviewReceived", subject: { plan: i + 1 }, round: 1, review: { issues: [] }, counted: 0 } }]),
  ];
  const state = [{ type: "hello", preparation: PREPARATION_VIEW_OFF, chain: helloChain, location: "/p", current: { refinement: [1], implementation: null }, incarnation: "a" }, { type: "replay", ui: [], runs: [] }, ...events.map((event, seq) => ({ type: "event", run: 1, seq, time, event }))].reduce((s, m) => reduce(s, m as Parameters<typeof reduce>[1]), initialState);
  const names = phases.map((p) => phaseName(p, countOfKind(phases, p.kind)));
  const rail = showRail({ busy: false, timeline: runOf(state, "refinement")?.timeline ?? [] });
  expect([...rail.querySelectorAll("[data-label]")].map((e) => e.textContent?.trim())).toEqual(names);
  const panel = show(ChatPanel, { title: prompts.ROLES_PANEL_TITLE, messages: runOf(state, "refinement")?.right ?? [], empty: "none" });
  expect([...panel.querySelectorAll(".phase-label")].map((e) => e.textContent?.trim())).toEqual(names.map((n) => prompts.phaseBandLabel(n, clockTime(time))));
});

// Issue #63: the rail collapses. A collapsed row carries what its children would have shown: the running step's label
// with the circular indicator, its condition in one word, and a determinate bar of steps complete; it hides the cycle
// lines. Each row is a native button with aria-expanded; a row held open says why and does not close.
describe("TimelineRail: the tree that collapses", () => {
  const planStep = (id: string, number: number, status: "pending" | "started" | "done" | "unfinished") => ({ id, number, label: `step ${id}`, text: `text ${id}`, status });
  type Statuses = Record<string, "pending" | "started" | "done" | "unfinished">;
  const plan = (statuses: Statuses) => ({
    stages: [
      { key: "current-1", number: 1, title: "first", steps: ["S1", "S2"].map((id, i) => planStep(id, i + 1, statuses[id] ?? "pending")) },
      { key: "current-2", number: 2, title: "second", steps: ["S3", "S4"].map((id, i) => planStep(id, i + 1, statuses[id] ?? "pending")) },
    ],
  });
  const implementation = (currentStep: string | null, statuses: Statuses, acted: string[] = []): TimelineEntry => ({
    ...fresh,
    phase: { kind: "execution", n: 1 },
    label: "Implementation",
    state: "active",
    began: "2026-09-29T10:00:00.000Z",
    groups: [],
    steps: [],
    currentStep,
    acted,
    plan: plan(statuses),
  });
  const planning = (state: TimelineEntry["state"]): TimelineEntry => ({ ...fresh, phase: { kind: "planning", n: 1 }, label: "Planning", state, began: "2026-09-29T09:00:00.000Z", ended: state === "done" ? "2026-09-29T09:11:02.000Z" : null, groups: [{ subject: { plan: 1 }, heading: "Planning phase 1", rounds: [{ round: 1, raised: 2, counted: 2, reviewIds: [] }], corrections: 0, result: state === "done" ? "converged" : null, done: state === "done", batches: [] }], steps: [], plan: null });
  const phaseScope = (key: string): UiScope => ({ _tag: "RailPhase", phase: key });
  const stageScope = (n: number): UiScope => ({ _tag: "RailBranch", phase: "execution-1", branch: `stage:current-${n}` });
  type Shown = { timeline: TimelineEntry[]; busy?: boolean; executing?: boolean; flags?: { scope: UiScope; open: boolean }[]; pending?: boolean; onToggle?: (scope: UiScope, open: boolean) => void };
  /** The rail the component is given: the one source of what a test expects of a row and of what the component renders. */
  const railOf = ({ timeline, busy = false, executing = false, flags = [], pending = false }: Shown) =>
    railView({ ...emptyRun(1), timeline, busy, ui: flags.reduce(withFlag, emptyUiState), pending: pending ? ({ asked: { prompt: 1 } } as unknown as Widget) : null }, executing, busy);
  const render = (shown: Shown) => {
    const { timeline, busy = false, executing = false, onToggle = () => undefined } = shown;
    return show(TimelineRail, { timeline, busy, executing, callStartedAt: "2026-09-29T10:00:00.000Z", rail: railOf(shown), onToggle });
  };
  const row = (root: HTMLElement, label: string) => [...root.querySelectorAll<HTMLElement>("[data-label], [data-stage], [data-step-label]")].find((e) => e.textContent?.trim() === label)!.closest("li")!;
  const toggleOf = (li: HTMLElement) => li.querySelector<HTMLButtonElement>(":scope > button.rail-toggle")!;

  test("a collapsed phase hides its plan and carries the running step, its condition and its bar of steps", () => {
    const root = render({ timeline: [implementation("S2", { S1: "done", S2: "started" }, ["S1", "S2"])], busy: true, executing: true, flags: [{ scope: phaseScope("execution-1"), open: false }] });
    expect(root.querySelector("[data-plan-step], [data-stage]")).toBe(null);
    const li = row(root, "Implementation");
    const running = one(li, "[data-collapsed] [data-running]");
    expect(running.textContent).toContain(`${prompts.stageHeading(1, "first")} — ${prompts.planStepLabel(2, "step S2")}`);
    expect(running.querySelector(".circular-indeterminate")).not.toBe(null);
    // Issue #261 (S46): a plan's running step keeps the agent wording; only a suite's says its parts are running.
    expect(running.querySelector("[role=progressbar]")?.getAttribute("aria-label")?.startsWith(prompts.AGENT_WORKING_LABEL)).toBe(true);
    // Issue #110: the condition is no longer a line of its own; it is in the row's name.
    expect(li.querySelector("[data-condition]")).toBe(null);
    const bar = one(li, "[data-collapsed] [data-tally] [role=progressbar]");
    expect(bar.getAttribute("aria-valuenow")).toBe("25");
    expect(bar.getAttribute("aria-valuetext")).toBe(prompts.stepsCompleteLabel(1, 4));
    expect(bar.getAttribute("aria-label")).toBe(prompts.stepsCompleteLabel(1, 4));
    expect(bar.getAttribute("aria-label")).not.toMatch(/time|remaining|left/);
    const toggle = toggleOf(li);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.getAttribute("aria-label")).toBe(prompts.railToggleName("Implementation", prompts.TIMELINE_STATE_LABEL.active, prompts.RAIL_CONDITION_LABEL.partial, `${prompts.stageHeading(1, "first")} — ${prompts.planStepLabel(2, "step S2")}`));
  });

  // Issue #114: a stage's glyph gives its condition, in its steps' vocabulary; the condition is shown in one place, and
  // the bar of steps complete appears once a step is complete (at zero it would repeat the glyph).
  test("a collapsed stage's glyph gives its condition in each of its three cases; its bar only once a step is complete", () => {
    const cases: [Statuses, keyof typeof prompts.RAIL_CONDITION_LABEL, string, string | null][] = [
      [{}, "notStarted", "○", null],
      [{ S3: "unfinished" }, "partial", "◐", null],
      [{ S3: "done" }, "partial", "◐", "50"],
      [{ S3: "done", S4: "done" }, "completed", "✓", "100"],
    ];
    for (const [statuses, condition, glyph, percent] of cases) {
      const root = render({ timeline: [implementation(null, statuses)], flags: [{ scope: phaseScope("execution-1"), open: true }, { scope: stageScope(2), open: false }] });
      const stage = row(root, prompts.stageHeading(2, "second"));
      expect(stage.querySelector("[data-plan-step]")).toBe(null);
      const toggle = toggleOf(stage);
      expect(one(toggle, ".mark").textContent?.trim()).toBe(glyph);
      expect(stage.querySelector("[data-condition]")).toBe(null);
      expect(stage.textContent).not.toContain(prompts.RAIL_CONDITION_LABEL[condition]);
      expect(toggle.getAttribute("aria-label")).toBe(prompts.railToggleName(prompts.stageHeading(2, "second"), prompts.RAIL_CONDITION_LABEL[condition], null, null));
      expect(stage.querySelector("[data-tally] [role=progressbar]")?.getAttribute("aria-valuenow") ?? null).toBe(percent);
    }
  });

  // Issue #110: the leading position holds one glyph. A row with nothing beneath it is plain; a row with children has its
  // mark as its control.
  test("no row renders both a mark and a chevron; a row with no children renders neither a button nor aria-expanded", () => {
    const ahead: TimelineEntry = { ...fresh, phase: { kind: "work", n: 1 }, label: "Code review", state: "ahead", groups: [], steps: [], plan: null };
    const root = render({ timeline: [planning("done"), implementation(null, {}, ["S1"]), ahead] });
    expect(root.querySelector(".chevron")).toBe(null);
    const plain = row(root, "Code review");
    expect(plain.querySelector("button")).toBe(null);
    expect(plain.querySelector("[aria-expanded]")).toBe(null);
    expect(one(plain, ":scope > .mark").getAttribute("aria-label")).toBe(prompts.TIMELINE_STATE_LABEL.ahead);
    for (const label of ["Planning", "Implementation", prompts.stageHeading(1, "first"), prompts.stageHeading(2, "second")]) {
      const li = row(root, label);
      const toggle = toggleOf(li);
      expect(toggle.hasAttribute("aria-expanded")).toBe(true);
      expect(toggle.hasAttribute("aria-controls")).toBe(true);
      expect(li.querySelectorAll(":scope > .mark, :scope > button > .mark").length).toBe(1);
      expect(toggle.querySelector(".mark")).not.toBe(null);
    }
  });

  // Issue #115: a row that opens shows it before any interaction, and tells closed, open and held apart; a plain row shows
  // none of the three. The expected state is computed from the rail the component is given.
  test("the three states of a disclosure render differently from each other and from a plain row", () => {
    const ahead: TimelineEntry = { ...fresh, phase: { kind: "work", n: 1 }, label: "Code review", state: "ahead", groups: [], steps: [], plan: null };
    const shownA: Shown = { timeline: [implementation(null, {}, ["S1"]), ahead], flags: [{ scope: phaseScope("execution-1"), open: true }, { scope: stageScope(2), open: false }] };
    const shownB: Shown = { timeline: [planning("active")], pending: true, flags: [{ scope: phaseScope("planning-1"), open: false }] };
    const a = render(shownA);
    const b = render(shownB);
    const railA = railOf(shownA);
    const expected = (node: unknown) => disclosureStateOf(node as Disclosure);
    const cases: [HTMLElement, string, string][] = [
      [a, "Implementation", expected(railA.phases[0].node)],
      [a, prompts.stageHeading(2, "second"), expected(railA.phases[0].branches.get("stage:current-2"))],
      [b, "Planning", expected(railOf(shownB).phases[0].node)],
    ];
    const shownStates = cases.map(([root, label, state]) => {
      const toggle = toggleOf(row(root, label));
      expect(toggle.getAttribute("data-disclosure")).toBe(state);
      return state;
    });
    expect(new Set(shownStates)).toEqual(new Set(["open", "closed", "held"]));
    const plain = row(a, "Code review");
    expect(plain.querySelector("button")).toBe(null);
    expect(plain.querySelector("[data-disclosure]")).toBe(null);
  });

  // Issue #116: nesting is read from position. Where a row's content starts, from the component's own stylesheet: the
  // margins and paddings of the row and of each container up to the rail, summed in rem. A step of the plan starts right
  // of its stage, a stage right of its phase, a step of Gather Requirements right of its phase, and a collapsed stage's
  // summary right of its stage.
  test("a step of the plan starts right of its stage, a stage right of its phase; a step of Gather Requirements and a collapsed stage's summary right of their row", () => {
    const rem = (value: string) => (value.endsWith("rem") ? parseFloat(value) : value.endsWith("px") ? parseFloat(value) / 16 : 0);
    const leftOf = (el: Element): number => {
      let sum = 0;
      for (let e: Element | null = el; e !== null && e.tagName !== "NAV"; e = e.parentElement) {
        const style = getComputedStyle(e);
        sum += rem(style.marginLeft) + rem(style.paddingLeft);
      }
      return sum;
    };
    const root = render({ timeline: [implementation(null, { S3: "done" }, ["S1"])], flags: [{ scope: phaseScope("execution-1"), open: true }, { scope: stageScope(1), open: true }, { scope: stageScope(2), open: true }] });
    const phase = row(root, "Implementation");
    const stages = [...root.querySelectorAll(".stage")];
    expect(stages.length).toBe(2);
    for (const stage of stages) {
      expect(leftOf(stage), "a stage starts right of its phase").toBeGreaterThan(leftOf(phase));
      const steps = [...stage.querySelectorAll(".plan-step")];
      expect(steps.length).toBe(2);
      for (const step of steps) expect(leftOf(step), `${step.textContent?.trim()} starts right of its stage`).toBeGreaterThan(leftOf(stage));
    }
    const closed = render({ timeline: [implementation(null, { S3: "done" })], flags: [{ scope: phaseScope("execution-1"), open: true }, { scope: stageScope(2), open: false }] });
    const stage = row(closed, prompts.stageHeading(2, "second"));
    expect(leftOf(one(stage, "[data-collapsed]")), "a collapsed stage's summary starts right of the stage").toBeGreaterThan(leftOf(stage));
    const review = { subject: "questions" as const, heading: "Question review", rounds: [{ round: 1, raised: 0, counted: 0, reviewIds: [] }], corrections: 0, result: "converged" as const, done: true, batches: [] };
    const gatherStep: TimelineStep = { kind: "formulate", label: prompts.stepLabel("formulate"), state: "done", count: null, base: { answered: 0, total: 0 }, groups: [review] };
    const gather: TimelineEntry = { ...fresh, phase: { kind: "questions" }, label: "Gather Requirements", state: "active", began: "2026-09-29T09:00:00.000Z", groups: [], steps: [gatherStep], plan: null };
    const g = render({ timeline: [gather], flags: [{ scope: phaseScope("questions"), open: true }] });
    expect(leftOf(row(g, prompts.stepLabel("formulate"))), "a step of Gather Requirements starts right of its phase").toBeGreaterThan(leftOf(row(g, "Gather Requirements")));
  });

  // Issue #110: whichever glyph remains, the name says the row's state in words.
  test("the accessible name states the row's state in words, whichever glyph the row shows", () => {
    const done = render({ timeline: [planning("done")] });
    expect(toggleOf(row(done, "Planning")).getAttribute("aria-label")).toBe(prompts.railToggleName("Planning", prompts.TIMELINE_STATE_LABEL.done, null, null));
    const busy = render({ timeline: [planning("active")], busy: true });
    expect(toggleOf(row(busy, "Planning")).getAttribute("aria-label")).toBe(prompts.railToggleName("Planning", prompts.stepWorkingLabel("phaseStep"), null, null));
    const group = { subject: "questions" as const, heading: "Question review", rounds: [{ round: 1, raised: 0, counted: 0, reviewIds: [] }], corrections: 0, result: "converged" as const, done: true, batches: [] };
    const step: TimelineStep = { kind: "formulate", label: prompts.stepLabel("formulate"), state: "done", count: null, base: { answered: 0, total: 0 }, groups: [group] };
    const gather: TimelineEntry = { ...fresh, phase: { kind: "questions" }, label: "Gather Requirements", state: "active", began: "2026-09-29T09:00:00.000Z", groups: [], steps: [step], plan: null };
    const g = render({ timeline: [gather] });
    expect(toggleOf(row(g, prompts.stepLabel("formulate"))).getAttribute("aria-label")).toBe(prompts.railToggleName(prompts.stepLabel("formulate"), prompts.TIMELINE_STATE_LABEL.done, null, null));
  });

  test("a collapsed phase hides its cycle lines and keeps its own time", () => {
    const open = render({ timeline: [planning("done")], flags: [{ scope: phaseScope("planning-1"), open: true }] });
    const closed = render({ timeline: [planning("done")], flags: [{ scope: phaseScope("planning-1"), open: false }] });
    expect(open.querySelectorAll("[data-summary]").length).toBe(1);
    expect(closed.querySelectorAll("[data-cycle], [data-summary]").length).toBe(0);
    for (const root of [open, closed]) expect(one(root, ".entry > [data-phase-time]").textContent?.trim()).toBe(prompts.phaseTook(662_000));
  });

  test("a row is a native button with aria-expanded and aria-controls; a click sends the opposite of what it shows", () => {
    const toggles: [UiScope, boolean][] = [];
    const root = render({ timeline: [implementation(null, {}, ["S1"])], flags: [{ scope: phaseScope("execution-1"), open: true }], onToggle: (scope, open) => toggles.push([scope, open]) });
    const phase = toggleOf(row(root, "Implementation"));
    expect(phase.tagName).toBe("BUTTON");
    expect(phase.type).toBe("button");
    expect(phase.getAttribute("aria-expanded")).toBe("true");
    expect(root.querySelector(`#${CSS.escape(phase.getAttribute("aria-controls")!)}`)).not.toBe(null);
    phase.click();
    const stage = toggleOf(row(root, prompts.stageHeading(2, "second")));
    expect(stage.getAttribute("aria-expanded")).toBe("false");
    stage.click();
    expect(toggles).toEqual([[phaseScope("execution-1"), false], [stageScope(2), true]]);
  });

  // W1-R1-2: a row's button names its container whether the row is open or closed; the container holds the children
  // when open and the collapsed summary when closed.
  test("a collapsed row's button names a container that exists, holding the summary; open, the same id holds the children", () => {
    const controlled = (root: HTMLElement, button: HTMLButtonElement) => {
      const id = button.getAttribute("aria-controls");
      expect(id).not.toBe(null);
      return one(root, `#${CSS.escape(id!)}`);
    };
    const closed = render({ timeline: [implementation(null, { S1: "done" }, ["S1"])], flags: [{ scope: phaseScope("execution-1"), open: false }] });
    const phaseBody = controlled(closed, toggleOf(row(closed, "Implementation")));
    expect(phaseBody.querySelector("[data-collapsed]")).not.toBe(null);
    expect(phaseBody.querySelector("[data-stage], [data-plan-step]")).toBe(null);
    // A collapsed stage shows a summary once one of its steps is complete (issue #110: no bar at zero).
    const stageClosed = render({ timeline: [implementation(null, { S3: "done" })], flags: [{ scope: phaseScope("execution-1"), open: true }, { scope: stageScope(2), open: false }] });
    const stageBody = controlled(stageClosed, toggleOf(row(stageClosed, prompts.stageHeading(2, "second"))));
    expect(stageBody.querySelector("[data-collapsed]")).not.toBe(null);
    expect(stageBody.querySelector("[data-plan-step]")).toBe(null);
    const open = render({ timeline: [implementation(null, {})], flags: [{ scope: phaseScope("execution-1"), open: true }, { scope: stageScope(2), open: true }] });
    expect(controlled(open, toggleOf(row(open, "Implementation"))).querySelector("[data-stage]")).not.toBe(null);
    expect(controlled(open, toggleOf(row(open, prompts.stageHeading(2, "second")))).querySelector("[data-plan-step]")).not.toBe(null);
    const formulateReview = { subject: "questions" as const, heading: "Question review", rounds: [{ round: 1, raised: 0, counted: 0, reviewIds: [] }], corrections: 0, result: "converged" as const, done: true, batches: [] };
    const gatherStep: TimelineStep = { kind: "formulate", label: prompts.stepLabel("formulate"), state: "done", count: null, base: { answered: 0, total: 0 }, groups: [formulateReview] };
    const gather: TimelineEntry = { ...fresh, phase: { kind: "questions" }, label: "Gather Requirements", state: "active", began: "2026-09-29T09:00:00.000Z", groups: [], steps: [gatherStep], plan: null };
    const stepClosed = render({ timeline: [gather], flags: [{ scope: phaseScope("questions"), open: true }, { scope: { _tag: "RailBranch", phase: "questions", branch: "step:formulate" }, open: false }] });
    controlled(stepClosed, toggleOf(row(stepClosed, prompts.stepLabel("formulate"))));
  });

  test("a row held open says why and does not close", () => {
    const toggles: unknown[] = [];
    const root = render({ timeline: [planning("active")], pending: true, flags: [{ scope: phaseScope("planning-1"), open: false }], onToggle: (...a) => toggles.push(a) });
    const toggle = toggleOf(row(root, "Planning"));
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.getAttribute("aria-disabled")).toBe("true");
    expect(one(root, `#${CSS.escape(toggle.getAttribute("aria-describedby")!)}`).textContent?.trim()).toBe(prompts.RAIL_HELD_OPEN_LABEL);
    toggle.click();
    expect(toggles).toEqual([]);
  });

  test("an active phase with no running step carries the circular indicator on its mark, and no linear bar", () => {
    for (const open of [true, false]) {
      const root = render({ timeline: [planning("active")], busy: true, flags: [{ scope: phaseScope("planning-1"), open }] });
      expect(one(root, ".entry > button > .mark [role=progressbar]").classList.contains("circular-indeterminate")).toBe(true);
      expect(root.querySelector("[data-busy], .indeterminate")).toBe(null);
    }
  });
});

// Issue #162: a Full test suite row shows its result once it ended, a plain row with nothing beneath it.
describe("TimelineRail: the Full test suite (issue #162)", () => {
  test("each ended suite run shows its result in words, and a running one shows none", () => {
    const root = showRail({
      busy: true,
      timeline: [
        { ...fresh, phase: { kind: "suite", n: 1 }, label: "Full test suite 1", state: "done", groups: [], steps: [], plan: null, result: "failed" },
        { ...fresh, phase: { kind: "suite", n: 2 }, label: "Full test suite 2", state: "active", groups: [], steps: [], plan: null },
      ],
    });
    const results = [...root.querySelectorAll(".entry")].map((e) => e.querySelector(":scope > [data-phase-result]")?.textContent?.trim() ?? null);
    expect(results).toEqual([prompts.suiteResultText("failed"), null]);
    expect(root.querySelectorAll(".entry button.rail-toggle").length).toBe(0);
  });
});

// Issue #185: the countdown of a question, the button that holds it, typing that holds it, and the expired notices.
describe("QuestionPane: the countdown (issue #185)", () => {
  const counting = (_then: "abandon"): Widget => {
    const w = widget(prompts.optionOrTextPrompt);
    const countdown = { fromMs: fixedNow(), untilMs: FIXED_NOW + 120_000 };
    return { ...w, asked: { ...w.asked, countdown }, countdown, held: false, decision: "none" };
  };
  test("a counting prompt shows the indicator, the label of its kind and the button, which sends one hold", () => {
    for (const then of ["abandon"] as const) {
      const holds: number[] = [];
      const root = show(QuestionPane, { widget: counting(then), onAnswer: () => undefined, onHold: (p: number) => void holds.push(p) });
      expect(root.querySelector("[data-answer-countdown]")).not.toBe(null);
      // The time remaining ticks, so the label is compared after it: what the wait's end does, by its kind.
      const tail = (label: string) => label.slice(label.indexOf("; then"));
      expect(root.textContent).toContain(tail(prompts.answerCountdownLabel("x")));
      const button = root.querySelector<HTMLButtonElement>("button[name=hold]")!;
      expect(button.textContent?.trim()).toBe(prompts.WORKING_ON_IT);
      button.click();
      expect(holds).toEqual([7]);
    }
  });
  test("text in the answer field sends the hold once; a held prompt shows neither the indicator nor the button", () => {
    const holds: number[] = [];
    show(QuestionPane, { widget: counting("abandon"), text: "my draft", onAnswer: () => undefined, onHold: (p: number) => void holds.push(p) });
    flushSync();
    expect(holds).toEqual([7]);
    const held = show(QuestionPane, { widget: widget(prompts.optionOrTextPrompt), onAnswer: () => undefined, onHold: () => undefined });
    expect(held.querySelector("[data-answer-countdown]")).toBe(null);
    expect(held.querySelector("button[name=hold]")).toBe(null);
  });
  test("an expired question shows that it ended the run, and no answer field (issue #243: no expiry extends a review)", () => {
    for (const then of ["abandon"] as const) {
      const root = show(QuestionPane, { widget: null, expired: { prompt: 7, seconds: 120 }, onAnswer: () => undefined });
      void then;
      expect(root.textContent).toContain(prompts.questionExpiredText(120));
      expect(root.querySelector("[name=answer]")).toBe(null);
    }
  });
});

describe("ItemList: Add to queue (issue #196)", () => {
  const items = [
    { id: "5", title: "five", excerpt: "", url: null, sentBack: 0, preparation: null },
    { id: "3", title: "three", excerpt: "", url: null, sentBack: 0, preparation: null },
  ];
  const listed = (props: Record<string, unknown> = {}) => show(ItemList, { mode: "implementation", items: { _tag: "Listed", items }, startable: { _tag: "None" }, onStart: () => undefined, onRefresh: () => undefined, ...props });
  test("Add sends the item and its title, enabled while a run is in progress; a queued row shows its number instead", () => {
    const added: unknown[] = [];
    const root = listed({ queued: ["3"], onQueue: (item: unknown) => void added.push(item) });
    const add = root.querySelector<HTMLButtonElement>('button[name=queue-add][data-item="5"]')!;
    expect(add.textContent?.trim()).toBe(prompts.QUEUE_ADD);
    expect(add.disabled).toBe(false);
    add.click();
    expect(added).toEqual([items[0]]);
    expect(root.querySelector('button[name=queue-add][data-item="3"]')).toBeNull();
    expect(root.textContent).toContain(prompts.queuedMarkText(1));
  });
  test("the button exists only in the Implementation tab", () => {
    expect(listed({ mode: "refinement", startable: { _tag: "Except", items: [] }, queued: [], onQueue: () => undefined }).querySelector("button[name=queue-add]")).toBeNull();
    expect(listed().querySelector("button[name=queue-add]")).toBeNull();
  });
});

describe("ItemList: an item abandoned in the chain (issue #185)", () => {
  test("carries the mark, and an item not abandoned does not", () => {
    const items = [{ id: "1", title: "one", excerpt: "", url: null, sentBack: 0, preparation: null }, { id: "2", title: "two", excerpt: "", url: null, sentBack: 0, preparation: null }];
    const root = show(ItemList, { mode: "implementation", items: { _tag: "Listed", items }, startable: { _tag: "Except", items: [] }, abandoned: new Set(["1"]), onStart: () => undefined, onRefresh: () => undefined });
    const marks = [...root.querySelectorAll("[data-abandoned]")];
    expect(marks.length).toBe(1);
    expect(marks[0]!.textContent).toBe(prompts.ABANDONED_IN_CHAIN);
  });
});

// Issue #144: the Implementation tab's list is reachable while its run is in progress, through the same second row.
describe("App: the Implementation tab's list during a run (issue #144)", () => {
  class FakeWebSocket {
    static last: FakeWebSocket | null = null;
    sent: string[] = [];
    onopen: ((e: unknown) => void) | null = null;
    onmessage: ((e: { data: unknown }) => void) | null = null;
    onclose: ((e: unknown) => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    constructor(_url: string) {
      FakeWebSocket.last = this;
    }
    send(data: string) {
      this.sent.push(data);
    }
    close() {
      this.onclose?.({});
    }
    receive(m: unknown) {
      this.onmessage?.({ data: JSON.stringify(m) });
      flushSync();
    }
  }
  const TIME = "2026-09-27T14:00:00.000Z";
  const stamp = (events: readonly unknown[]) => events.map((event) => ({ time: TIME, event }));
  const sentOf = (ws: FakeWebSocket) => ws.sent.map((m) => JSON.parse(m) as ClientMessage);
  const startedOf = (id: string) => ({ _tag: "Started", project: "/p", location: "/p", task: "t", mode: "implementation", item: { id, title: `title ${id}` } });
  const question = (text: string) => ({ _tag: "Notified", event: { _tag: "QuestionPresented", question: { number: 1, origin: { kind: "clarification", id: "Q1" }, context: { blocks: [], by: "agent" }, history: [], explanations: [], question: plainPieces(text), options: [], attached: null, decision: null } } });
  const askedOf = (prompt: number) => ({ _tag: "Asked", prompt, ...promptOf(prompts.clarificationMessagePrompt), countdown: null, deciding: null, beside: null });
  const secondRow = (root: HTMLElement) => root.querySelector<HTMLElement>(`nav[aria-label="${prompts.IMPLEMENTATION_RUN_TABS_LABEL}"]`);
  /** Issue #44: each tab's visible text, without the words a tab says to assistive technology alone. */
  const runTabNames = (root: HTMLElement) =>
    [...(secondRow(root)?.querySelectorAll("label") ?? [])].map((l) => {
      const shown = l.cloneNode(true) as HTMLElement;
      for (const hidden of shown.querySelectorAll(".visually-hidden")) hidden.remove();
      return shown.textContent?.trim();
    });
  const clickRunTab = (root: HTMLElement, value: string) => {
    (one(secondRow(root)!, `input[type=radio][value="${value}"]`) as HTMLInputElement).click();
    flushSync();
  };
  const select = (root: HTMLElement, mode: RunMode) => {
    (one(root, `nav.tabs input[type=radio][value=${mode}]`) as HTMLInputElement).click();
    flushSync();
  };
  const headline = (root: HTMLElement) => root.querySelector("h2.header")?.textContent?.trim();
  const field = (root: HTMLElement) => one(root, "[name=answer]") as HTMLTextAreaElement;
  const runName = prompts.runTabName({ id: "21", title: "title 21" });
  const listed = { _tag: "Listed", items: [{ id: "22", title: "the next refined item", excerpt: "", url: null, sentBack: 0, preparation: null }] };
  const open = async (events: readonly unknown[], current: number | null = 1) => {
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const { default: App } = await import("./components/App.svelte");
    const root = show(App, {});
    const ws = FakeWebSocket.last!;
    ws.onopen?.({});
    ws.receive({ type: "hello", preparation: PREPARATION_VIEW_OFF, chain: helloChain, location: "/p", current: { refinement: [], implementation: current }, incarnation: "a" });
    ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp(events) }] });
    return { root, ws };
  };

  test("a run in progress shows the second row, the items then the run; the items' tab shows the list and the run's tab the run", async () => {
    const { root } = await open([startedOf("21")]);
    expect(runTabNames(root)).toEqual([prompts.LIST_TAB, runName]);
    expect(headline(root)).toBe(prompts.itemHeadline("21", "title 21"));
    clickRunTab(root, "list");
    expect(root.querySelector("section.items")).not.toBe(null);
    clickRunTab(root, "run-1");
    expect(root.querySelector("section.items")).toBe(null);
    expect(headline(root)).toBe(prompts.itemHeadline("21", "title 21"));
  });

  test("the list is asked for afresh when the items' tab is clicked, and again when the tab is revisited", async () => {
    const { root, ws } = await open([startedOf("21")]);
    const before = ws.sent.length;
    clickRunTab(root, "list");
    expect(sentOf(ws).slice(before)).toEqual([{ type: "items", mode: "implementation" }]);
    select(root, "refinement");
    const again = ws.sent.length;
    select(root, "implementation");
    expect(sentOf(ws).slice(again)).toEqual([{ type: "items", mode: "implementation" }]);
  });

  test("a prompt arriving while the list is shown keeps the list, marks both tabs, and the run's tab shows the question", async () => {
    const { root, ws } = await open([startedOf("21")]);
    clickRunTab(root, "list");
    ws.receive({ type: "event", run: 1, seq: 1, time: TIME, event: question("Which database?") });
    ws.receive({ type: "event", run: 1, seq: 2, time: TIME, event: askedOf(1) });
    expect(root.querySelector("section.items")).not.toBe(null);
    expect([...root.querySelectorAll("nav.tabs label")].map((l) => l.textContent?.trim())[1]).toBe(prompts.waitingTabName(prompts.TAB_TEXTS.implementation.tab));
    expect(runTabNames(root)).toEqual([prompts.LIST_TAB, prompts.waitingTabName(runName)]);
    clickRunTab(root, "run-1");
    expect(root.textContent).toContain("Which database?");
  });

  // Issue #209: the Implementation tab's run tab carries an unseen end's mark too.
  test("issue #209: a run that ends while the list is shown marks its tab; showing the run clears it", async () => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    try {
      const { root, ws } = await open([startedOf("21")]);
      clickRunTab(root, "list");
      ws.receive({ type: "event", run: 1, seq: 1, time: TIME, event: endedEvent(HALTED) });
      expect(runTabNames(root)).toEqual([prompts.LIST_TAB, prompts.endedTabName(runName, HALTED)]);
      clickRunTab(root, "run-1");
      expect(runTabNames(root)).toEqual([prompts.LIST_TAB, runName]);
    } finally {
      delete (document as { visibilityState?: unknown }).visibilityState;
    }
  });

  test("text typed in the answer field survives showing the list and coming back", async () => {
    const { root } = await open([startedOf("21"), question("Which database?"), askedOf(1)]);
    field(root).value = "half an answer";
    field(root).dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
    clickRunTab(root, "list");
    clickRunTab(root, "run-1");
    expect(field(root).value).toBe("half an answer");
  });

  test("while the run is in progress the listed items are readable and their starts disabled", async () => {
    const { root, ws } = await open([startedOf("21")]);
    clickRunTab(root, "list");
    ws.receive({ type: "items", listing: 1, mode: "implementation", result: listed });
    expect(root.querySelector("section.items")?.textContent).toContain("the next refined item");
    expect((one(root, 'button[name=start][data-item="22"]') as HTMLButtonElement).disabled).toBe(true);
  });

  test("on an ended run, Back to the list shows the list and the run's tab stays", async () => {
    const { root } = await open([startedOf("21"), endedEvent(COMPLETED)], null);
    select(root, "implementation");
    one(root, "button[name=new]").click();
    flushSync();
    expect(root.querySelector("section.items")).not.toBe(null);
    expect(runTabNames(root)).toEqual([prompts.LIST_TAB, runName]);
  });
});
