// The fixture of every end-to-end test (finding 10 of docs/gui-review.md): an uncaught page error or a console error
// in any page of the test's context fails the test, the second tab of a scenario included.

import { test as base, expect, type Page } from "@playwright/test";
import type { Ending } from "../src/ending.ts";
import { LIST_TAB, runTabsLabel, TAB_TEXTS } from "../src/prompts.ts";
import type { RunMode } from "../src/runMode.ts";
import { BRIEF_ASSERT_MS, EXPECT_WAIT_MS, INSTANT_CHECK_MS, SETTINGS_WAIT_MS } from "./timing.ts";

export { LONG_FIRST_PROMPT_MS, LONG_TEST_TIMEOUT_MS, WHOLE_RUN_END_MS } from "./timing.ts";

export const test = base.extend<{ pageErrors: string[] }>({
  pageErrors: async ({}, use) => {
    await use([]);
  },
  context: async ({ context, pageErrors }, use) => {
    const watch = (page: Page) => {
      page.on("pageerror", (error) => void pageErrors.push(`uncaught: ${error.message}`));
      page.on("console", (message) => {
        if (message.type() === "error") pageErrors.push(`console: ${message.text()}`);
      });
    };
    context.pages().forEach(watch);
    context.on("page", watch);
    await use(context);
    expect(pageErrors, "errors in the pages of this test").toEqual([]);
  },
});
export { expect };

// Issue #22: the "You and Interloq" panel is a dashboard, and a run's end is its ended line.
/** The dashboard, the region named "You and Interloq"; its compact form under a question has a name of its own. */
export const dashboard = (page: Page) => page.locator(`section[aria-label="You and Interloq"]`);
/** Issue #44: waits for the run's ended line, the status region of its ending, by the ending's kind (never an exit code). */
export const toHaveEnded = (page: Page, tag: Ending["_tag"], timeout?: number) =>
  expect(page.locator(`[role=status][data-ending="${tag}"]`)).toBeVisible(timeout === undefined ? undefined : { timeout });

// Issue #120: a run is started from an item of a tab's list; there is no form.
/** The label of a mode's tab, whose radio input m3-svelte's Tabs hides. */
export const tabOf = (page: Page, mode: RunMode) => page.locator("nav.tabs label", { hasText: TAB_TEXTS[mode].tab });
/** Issue #191: a tab's second row (issue #144: the Implementation tab's too), its runs' tabs after the items' tab. */
export const runTabsOf = (page: Page, mode: RunMode = "refinement") => page.locator(`nav[aria-label="${runTabsLabel(mode)}"]`);
/** The second row's tab of the run of that item, whose name begins with the item's headline (a waiting mark before it). */
export const runTabOf = (page: Page, item: string, mode: RunMode = "refinement") => runTabsOf(page, mode).locator("label", { hasText: `#${item} ` });
/** The second row's tab of a mode's items. */
export const listTabOf = (page: Page, mode: RunMode = "refinement") => runTabsOf(page, mode).locator("label", { hasText: LIST_TAB });
/** A mode's list of items, shown in its tab when it has no run to show. */
export const listOf = (page: Page) => page.locator("section.items");

/** Issue #290: opens the settings menu of the top app bar, where Stop task and the alert switches stand; an open menu
 * stays open. */
export const openSettings = async (page: Page) => {
  const button = page.locator("button[name=settings]");
  if ((await button.getAttribute("aria-expanded")) === "false") await button.click();
  await expect(button).toHaveAttribute("aria-expanded", "true");
};
/**
 * Closes the settings menu where it is open; a closed menu is left alone. It clicks the settings button, whose toggle
 * closes the menu whatever has focus: Escape is handled only while focus is inside the menu's container, and a click
 * elsewhere on the page could land on a control and act (S103 of issue #261's run of 15 Dec 2026).
 */
export const closeSettings = async (page: Page) => {
  const button = page.locator("button[name=settings]");
  if ((await button.getAttribute("aria-expanded", { timeout: SETTINGS_WAIT_MS }).catch(() => null)) !== "true") return;
  await button.click({ timeout: BRIEF_ASSERT_MS });
  await expect(button).toHaveAttribute("aria-expanded", "false", { timeout: SETTINGS_WAIT_MS });
};
/** Issue #290: Stop task, pressed in the settings menu; its confirmation opens as before. */
export const stopTask = async (page: Page) => {
  await openSettings(page);
  await page.locator("button[name=stop]").click();
};

/**
 * From the page as it is to a mode's list: the tab selected, a run of the mode left running stopped and confirmed, an
 * ended one left behind with Back to the list.
 */
export const toTheList = async (page: Page, mode: RunMode) => {
  const stop = page.locator("button[name=stop]");
  const settings = page.locator("button[name=settings]");
  const back = page.locator("button[name=new]");
  // Retried as a whole: the left run can end between the check and the click (it did on a loaded machine), after
  // which Stop stays disabled and a plain click would wait for the test's whole timeout.
  await expect(async () => {
    // S34: a confirmation an earlier attempt opened and did not confirm stays open and intercepts every click on the
    // page, the tab's and Stop's included; it is confirmed first, not reopened.
    const dialog = page.locator("dialog[open]");
    if (await dialog.isVisible()) {
      await dialog.locator("button[name=confirm-end]").click({ timeout: BRIEF_ASSERT_MS }).catch(() => undefined);
      await expect(dialog).toHaveCount(0, { timeout: BRIEF_ASSERT_MS });
    }
    // S103: a settings menu an earlier attempt opened and left open covers the tabs, and a click the popup intercepts
    // is never dispatched, so the menu would stay open for every later attempt; it is closed first.
    await closeSettings(page);
    await tabOf(page, mode).click({ timeout: BRIEF_ASSERT_MS });
    if (await listOf(page).isVisible()) return;
    if (!(await dialog.isVisible())) {
      // Issue #290: Stop task stands in the settings menu, present only while the run is in progress.
      if ((await settings.getAttribute("aria-expanded", { timeout: SETTINGS_WAIT_MS }).catch(() => null)) === "false") await settings.click({ timeout: SETTINGS_WAIT_MS }).catch(() => undefined);
      if (await stop.isEnabled({ timeout: INSTANT_CHECK_MS }).catch(() => false)) await stop.click({ timeout: SETTINGS_WAIT_MS });
      else await closeSettings(page);
    }
    if (await dialog.isVisible()) {
      // S38: the confirmation closes without acting if the run ends before it is confirmed, which the check covers.
      await dialog.locator("button[name=confirm-end]").click({ timeout: BRIEF_ASSERT_MS }).catch(() => undefined);
      await expect(dialog).toHaveCount(0, { timeout: BRIEF_ASSERT_MS });
    }
    await back.click({ timeout: BRIEF_ASSERT_MS });
    await expect(listOf(page)).toBeVisible({ timeout: SETTINGS_WAIT_MS });
  }).toPass({ timeout: EXPECT_WAIT_MS });
};

/**
 * Opens the page, goes to the mode's list and starts its run from the first item listed, or from the item with that
 * title; returns the item's id.
 */
export const startFromTab = async (page: Page, url: string, mode: RunMode, title?: string): Promise<string> => {
  await page.goto(url);
  await expect(page.getByText("connected", { exact: true })).toBeVisible();
  await toTheList(page, mode);
  const item = title === undefined ? listOf(page).locator("li").first() : listOf(page).locator("li", { hasText: title });
  const start = item.locator("button[name=start]:not([disabled])");
  await expect(start).toBeVisible();
  const id = (await start.getAttribute("data-item")) ?? "";
  await start.click();
  return id;
};
