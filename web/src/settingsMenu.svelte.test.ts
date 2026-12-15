// Issue #290: the settings menu of the top app bar: a disclosure holding the scheme and mode choices, the two alert
// switches and, during a run, Stop task.
import { flushSync, mount, unmount } from "svelte";
import { afterEach, describe, expect, test } from "vitest";
import * as prompts from "../../src/prompts.ts";
import { COLOR_MODES, COLOR_SCHEMES, type Display } from "../../src/colorScheme.ts";
import SettingsMenu from "./components/SettingsMenu.svelte";
import type { Permission, Preferences } from "./notify.ts";

let mounted: ReturnType<typeof mount>[] = [];
afterEach(() => {
  for (const m of mounted) unmount(m);
  mounted = [];
  document.body.innerHTML = "";
});

type Calls = { display: Display[]; preferences: Preferences[]; permission: number; stop: number };
const menu = (over: Partial<{ display: Display; preferences: Preferences; permission: Permission; stoppable: boolean; stopDisabled: boolean }> = {}) => {
  const calls: Calls = { display: [], preferences: [], permission: 0, stop: 0 };
  const root = document.createElement("div");
  const outside = document.createElement("p");
  document.body.append(root, outside);
  mounted.push(mount(SettingsMenu, {
    target: root,
    props: {
      display: over.display ?? { scheme: "neutral2025", mode: "light" },
      onDisplay: (d: Display) => void calls.display.push(d),
      preferences: over.preferences ?? { desktop: "off", sound: "off" },
      permission: over.permission ?? "default",
      onPreferences: (p: Preferences) => void calls.preferences.push(p),
      onRequestPermission: () => void calls.permission++,
      stoppable: over.stoppable ?? true,
      stopDisabled: over.stopDisabled ?? false,
      onStopTask: () => void calls.stop++,
    },
  }));
  flushSync();
  return { root, outside, calls };
};
const button = (root: ParentNode) => root.querySelector<HTMLButtonElement>("button[name=settings]")!;
const popup = (root: ParentNode) => root.querySelector<HTMLElement>("[data-settings-popup]");
const openSettings = (root: ParentNode) => {
  if (button(root).getAttribute("aria-expanded") !== "true") button(root).click();
  flushSync();
  expect(button(root).getAttribute("aria-expanded")).toBe("true");
};
const key = (el: Element, name: string) => {
  el.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));
  flushSync();
};

describe("the settings menu", () => {
  test("its button is labeled and controls the popup, closed at first", () => {
    const { root } = menu();
    expect(button(root).getAttribute("aria-label")).toBe(prompts.SETTINGS_MENU_LABEL);
    expect(button(root).getAttribute("aria-expanded")).toBe("false");
    expect(popup(root)).toBe(null);
  });

  test("a click opens it, with focus on the checked scheme", () => {
    const { root } = menu();
    button(root).click();
    flushSync();
    expect(button(root).getAttribute("aria-expanded")).toBe("true");
    expect(popup(root)?.id).toBe(button(root).getAttribute("aria-controls"));
    expect(popup(root)?.getAttribute("aria-label")).toBe(prompts.SETTINGS_MENU_LABEL);
    expect(document.activeElement).toBe(root.querySelector("input[name=color-scheme][value=neutral2025]"));
  });

  test("Escape closes it and returns focus to the button; a second click closes it too", () => {
    const { root } = menu();
    openSettings(root);
    key(root.querySelector("input[name=color-mode]")!, "Escape");
    expect(popup(root)).toBe(null);
    expect(document.activeElement).toBe(button(root));
    openSettings(root);
    button(root).click();
    flushSync();
    expect(popup(root)).toBe(null);
  });

  test("a press outside closes it; a press inside does not", () => {
    const { root, outside } = menu();
    openSettings(root);
    popup(root)!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    flushSync();
    expect(popup(root)).not.toBe(null);
    outside.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    flushSync();
    expect(popup(root)).toBe(null);
  });

  test("every scheme and mode is named, the current ones checked; a choice is passed on at once and the menu stays open", () => {
    const { root, calls } = menu();
    openSettings(root);
    const schemes = [...root.querySelectorAll<HTMLInputElement>("input[name=color-scheme]")];
    expect(schemes.map((r) => r.value)).toEqual([...COLOR_SCHEMES]);
    expect(schemes.map((r) => r.closest("label")?.textContent?.trim())).toEqual(COLOR_SCHEMES.map((s) => prompts.COLOR_SCHEME_NAMES[s]));
    expect(schemes.filter((r) => r.checked).map((r) => r.value)).toEqual(["neutral2025"]);
    const modes = [...root.querySelectorAll<HTMLInputElement>("input[name=color-mode]")];
    expect(modes.map((r) => r.value)).toEqual([...COLOR_MODES]);
    expect(modes.filter((r) => r.checked).map((r) => r.value)).toEqual(["light"]);
    schemes[3].click();
    flushSync();
    modes[2].click();
    flushSync();
    expect(calls.display).toEqual([{ scheme: COLOR_SCHEMES[3], mode: "light" }, { scheme: "neutral2025", mode: "dark" }]);
    expect(popup(root)).not.toBe(null);
  });

  test("the alert switches behave as on the bar: the permission asked from the desktop switch's click alone", () => {
    const { root, calls } = menu();
    openSettings(root);
    expect(calls.permission).toBe(0);
    root.querySelector<HTMLInputElement>("input[role=switch][name=desktop-alerts]")!.click();
    flushSync();
    expect(calls.permission).toBe(1);
    expect(calls.preferences).toEqual([{ desktop: "on", sound: "off" }]);
    root.querySelector<HTMLInputElement>("input[role=switch][name=sound-alerts]")!.click();
    flushSync();
    expect(calls.preferences.at(-1)).toEqual({ desktop: "off", sound: "on" });
  });

  test("a browser without notifications: the desktop switch disabled with its note; a denial noted", () => {
    const unsupported = menu({ permission: "unsupported" });
    openSettings(unsupported.root);
    expect(unsupported.root.querySelector<HTMLInputElement>("input[name=desktop-alerts]")!.disabled).toBe(true);
    expect(unsupported.root.textContent).toContain(prompts.desktopBlockedNote("unsupported"));
    const denied = menu({ permission: "denied", preferences: { desktop: "on", sound: "off" } });
    openSettings(denied.root);
    expect(denied.root.textContent).toContain(prompts.desktopBlockedNote("denied"));
  });

  test("Stop task: only while a run is in progress, disabled on a failed page, closing the menu when pressed", () => {
    const idle = menu({ stoppable: false });
    openSettings(idle.root);
    expect(idle.root.querySelector("button[name=stop]")).toBe(null);
    const failed = menu({ stopDisabled: true });
    openSettings(failed.root);
    expect(failed.root.querySelector<HTMLButtonElement>("button[name=stop]")!.disabled).toBe(true);
    const running = menu();
    openSettings(running.root);
    running.root.querySelector<HTMLButtonElement>("button[name=stop]")!.click();
    flushSync();
    expect(running.calls.stop).toBe(1);
    expect(popup(running.root)).toBe(null);
  });

  test("Stop task closes the menu with focus on the settings button", () => {
    const { root } = menu();
    openSettings(root);
    root.querySelector<HTMLButtonElement>("button[name=stop]")!.click();
    flushSync();
    expect(document.activeElement).toBe(button(root));
  });
});
