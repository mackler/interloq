import { flushSync, mount, tick, unmount } from "svelte";
import { afterEach, describe, expect, test, vi } from "vitest";
import * as prompts from "../../src/prompts.ts";
import { promptOf } from "../../src/userPrompts.ts";
import QuestionPane from "./components/QuestionPane.svelte";
import TopBar from "./components/TopBar.svelte";
import { emptyRun, type RunView, type Widget } from "./state.ts";
import type { DraftKey } from "./draft.ts";
import { FIXED_NOW, fixedNow } from "./fixedNow.ts";

// S38 (W2-R1-1, P3-R1-1): a confirmation acts only on the incarnation, run or prompt it was opened for, and closes
// without acting when that changes.
let mounted: ReturnType<typeof mount>[] = [];
afterEach(() => {
  for (const m of mounted) unmount(m);
  mounted = [];
  document.body.innerHTML = "";
  vi.useRealTimers();
});
const target = () => {
  const el = document.createElement("div");
  document.body.appendChild(el);
  return el;
};
const openDialog = (root: ParentNode) => root.querySelector<HTMLDialogElement>("dialog[open]");
const confirmButton = (root: ParentNode) => root.querySelector<HTMLButtonElement>("dialog button[name=confirm-end]")!;
const runOf = (id: number): RunView => ({ ...emptyRun(id), project: "/p", task: "t" });

/** Issue #290: opens the settings menu, where Stop task now stands. */
const openSettings = (root: ParentNode) => {
  const button = root.querySelector<HTMLButtonElement>("button[name=settings]")!;
  if (button.getAttribute("aria-expanded") !== "true") button.click();
  flushSync();
  expect(button.getAttribute("aria-expanded")).toBe("true");
};

describe("TopBar's confirmation of Stop task", () => {
  const bar = () => {
    const stopped: [string, number][] = [];
    const props: { run: RunView | null; location: string | null; incarnation: string | null; connection: "open"; onStop: (incarnation: string, run: number) => void } = $state({
      run: runOf(3),
      location: null,
      incarnation: "A",
      connection: "open",
      onStop: (incarnation, run) => void stopped.push([incarnation, run]),
    });
    const root = target();
    mounted.push(mount(TopBar, { target: root, props }));
    flushSync();
    openSettings(root);
    root.querySelector<HTMLButtonElement>("button[name=stop]")!.click();
    flushSync();
    expect(openDialog(root)).not.toBe(null);
    return { root, props, stopped };
  };

  test("confirmed while its run is current, it stops that incarnation's run", () => {
    const { root, stopped } = bar();
    confirmButton(root).click();
    flushSync();
    expect(stopped).toEqual([["A", 3]]);
  });

  for (const [name, change] of [
    ["another run of the same incarnation", (p: { run: RunView | null; incarnation: string | null }) => { p.run = runOf(4); }],
    ["no run", (p: { run: RunView | null; incarnation: string | null }) => { p.run = null; }],
    ["the same run id in another incarnation", (p: { run: RunView | null; incarnation: string | null }) => { p.incarnation = "B"; p.run = runOf(3); }],
  ] as const) {
    test(`it closes and stops nothing when the view changes to ${name}`, () => {
      const { root, props, stopped } = bar();
      change(props);
      flushSync();
      expect(openDialog(root)).toBe(null);
      confirmButton(root).click();
      flushSync();
      expect(stopped).toEqual([]);
    });
  }

  // Code review 1 of issue #290 (W1-R1-1): the Stop button stood in the popup, which is gone, so focus returns to the
  // settings button however the confirmation closes. jsdom's dialog never takes focus, so each case first moves focus
  // to the body, as the browser's dialog would take it from the bar.
  const settingsButton = (root: ParentNode) => root.querySelector<HTMLButtonElement>("button[name=settings]")!;
  const toBody = () => (document.activeElement as HTMLElement | null)?.blur();
  for (const [name, dismiss] of [
    ["Cancel", (root: ParentNode) => root.querySelector<HTMLButtonElement>("dialog button[name=cancel-end]")!.click()],
    ["Escape", (root: ParentNode) => {
      const dialog = openDialog(root)!;
      dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
      dialog.close();
    }],
    ["confirming", (root: ParentNode) => confirmButton(root).click()],
  ] as const) {
    test(`focus returns to the settings button after ${name}`, async () => {
      const { root, stopped } = bar();
      toBody();
      dismiss(root);
      flushSync();
      expect(openDialog(root)).toBe(null);
      await tick();
      expect(document.activeElement).toBe(settingsButton(root));
      if (name === "confirming") expect(stopped).toEqual([["A", 3]]);
    });
  }
  for (const [name, change] of [
    ["a change of run", (p: { run: RunView | null; incarnation: string | null }) => { p.run = runOf(4); }],
    ["a change of incarnation", (p: { run: RunView | null; incarnation: string | null }) => { p.incarnation = "B"; p.run = runOf(3); }],
  ] as const) {
    test(`focus returns to the settings button after ${name} dismisses it`, async () => {
      const { root, props } = bar();
      toBody();
      change(props);
      flushSync();
      expect(openDialog(root)).toBe(null);
      await tick();
      expect(document.activeElement).toBe(settingsButton(root));
    });
  }

  test("a dismissal leaves focus where the developer moved it", async () => {
    const { root, props } = bar();
    const elsewhere = document.createElement("button");
    document.body.append(elsewhere);
    elsewhere.focus();
    props.run = runOf(4);
    flushSync();
    await tick();
    expect(document.activeElement).toBe(elsewhere);
  });
});

describe("QuestionPane's confirmation of End the run", () => {
  const widgetOf = (prompt: number): Widget => {
    const asked = { _tag: "Asked" as const, prompt, ...promptOf(prompts.decisionPrompt), countdown: null, deciding: null, beside: null };
    return { asked, options: [], choices: asked.choices, question: null, presentedAt: null, hint: prompts.pagePromptText(asked.kind, prompts.decisionPrompt), countdown: null, held: true, decision: "none" };
  };
  const pane = (how: "click" | "typed") => {
    const sent: [number, string][] = [];
    const props: { widget: Widget | null; identity: DraftKey | null; text: string; onAnswer: (prompt: number, text: string) => void } = $state({
      widget: widgetOf(1),
      identity: { incarnation: "A", run: 3, prompt: 1 },
      text: "",
      onAnswer: (prompt, text) => void sent.push([prompt, text]),
    });
    const root = target();
    mounted.push(mount(QuestionPane, { target: root, props }));
    flushSync();
    if (how === "click") {
      [...root.querySelectorAll<HTMLButtonElement>(".choices button")].find((b) => b.textContent?.trim() === prompts.END_RUN_LABEL)!.click();
    } else {
      const input = root.querySelector<HTMLInputElement>("input[name=answer]")!;
      input.value = "q";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      flushSync();
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    }
    flushSync();
    expect(openDialog(root)).not.toBe(null);
    return { root, props, sent };
  };

  for (const how of ["click", "typed"] as const) {
    test(`${how}: confirmed while its prompt is pending, it delivers q to that prompt`, () => {
      const { root, sent } = pane(how);
      confirmButton(root).click();
      flushSync();
      expect(sent).toEqual([[1, "q"]]);
    });

    for (const [name, change] of [
      ["prompt 2 of the same run", (p: { widget: Widget | null; identity: DraftKey | null }) => { p.widget = widgetOf(2); p.identity = { incarnation: "A", run: 3, prompt: 2 }; }],
      ["a prompt of another run", (p: { widget: Widget | null; identity: DraftKey | null }) => { p.identity = { incarnation: "A", run: 4, prompt: 1 }; }],
      ["a prompt of another incarnation", (p: { widget: Widget | null; identity: DraftKey | null }) => { p.identity = { incarnation: "B", run: 3, prompt: 1 }; }],
      ["no prompt", (p: { widget: Widget | null; identity: DraftKey | null }) => { p.widget = null; p.identity = null; }],
    ] as const) {
      test(`${how}: it closes and delivers nothing when the pending prompt becomes ${name}`, () => {
        const { root, props, sent } = pane(how);
        change(props);
        flushSync();
        expect(openDialog(root)).toBe(null);
        confirmButton(root)?.click();
        flushSync();
        expect(sent).toEqual([]);
      });
    }
  }

  test("the typed text stays in the field while the same prompt is pending and the dialog is canceled", () => {
    const { root, props } = pane("typed");
    root.querySelector<HTMLButtonElement>("dialog button[name=cancel-end]")!.click();
    flushSync();
    expect(props.text).toBe("q");
  });
});

// Work review 1 of issue #185 (W1-R1-1): the hold is keyed by the prompt's full key, so prompt 1 of the next run is held
// as prompt 1 of the run before it was.
describe("QuestionPane's hold across runs", () => {
  const counting = (prompt: number): Widget => {
    const asked = { _tag: "Asked" as const, prompt, ...promptOf(prompts.optionOrTextPrompt), countdown: null, deciding: null, beside: null };
    const countdown = { fromMs: fixedNow(), untilMs: FIXED_NOW + 120_000 };
    return { asked: { ...asked, countdown }, options: [], choices: asked.choices, question: null, presentedAt: null, hint: prompts.pagePromptText(asked.kind, prompts.optionOrTextPrompt), countdown, held: false, decision: "none" };
  };
  const pane = () => {
    const holds: number[] = [];
    const props: { widget: Widget | null; identity: DraftKey | null; text: string; onAnswer: () => void; onHold: (prompt: number) => void } = $state({
      widget: counting(1),
      identity: { incarnation: "A", run: 3, prompt: 1 },
      text: "",
      onAnswer: () => undefined,
      onHold: (prompt) => void holds.push(prompt),
    });
    const root = target();
    mounted.push(mount(QuestionPane, { target: root, props }));
    flushSync();
    return { root, props, holds };
  };
  const nextRun = (props: { widget: Widget | null; identity: DraftKey | null; text: string }) => {
    props.widget = counting(1);
    props.identity = { incarnation: "A", run: 4, prompt: 1 };
    props.text = "";
    flushSync();
  };
  test("the button holds prompt 1 of each run", () => {
    const { root, props, holds } = pane();
    root.querySelector<HTMLButtonElement>("button[name=hold]")!.click();
    flushSync();
    expect(holds).toEqual([1]);
    nextRun(props);
    root.querySelector<HTMLButtonElement>("button[name=hold]")!.click();
    flushSync();
    expect(holds).toEqual([1, 1]);
  });
  test("typing holds prompt 1 of each run", () => {
    const { props, holds } = pane();
    props.text = "a";
    flushSync();
    expect(holds).toEqual([1]);
    nextRun(props);
    props.text = "b";
    flushSync();
    expect(holds).toEqual([1, 1]);
  });
});
