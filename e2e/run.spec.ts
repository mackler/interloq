import type { Ending } from "../src/ending.ts";
import type { Locator, Page, WebSocketRoute } from "@playwright/test";
import { dashboard, expect, listOf, listTabOf, runTabOf, startFromTab, tabOf, test, toHaveEnded, toTheList, openSettings, stopTask, LONG_FIRST_PROMPT_MS, LONG_TEST_TIMEOUT_MS, WHOLE_RUN_END_MS } from "./fixtures.ts";
import { phaseName } from "../src/uiEvents.ts";
import { modeOf, type RunScenario, runUrl } from "./ports.ts";
import { ownName } from "../src/hostDir.ts";
import { tabTitle } from "../web/src/title.ts";
import { markedTabName } from "../web/src/notify.ts";
import { ROLE_DISPLAY, roleName } from "../src/agents.ts";
import type { LimitWaitBasis } from "../src/limitReset.ts";
import { limitWaitStatus } from "../web/src/state.ts";
import { limitRefusalsLine } from "../src/prompts.ts";
import { longWaitEndText, purposeLabel, FULL_SUITE_PHASE, partCountsText, CHAIN_SOURCE_LABEL, CHAIN_SOURCE_TEXTS, QUEUE_HEADING, queueMoveUpName, EXPLAIN_TERMS, TERMS_CHOICE_LABEL, TERMS_CHOICE_TEXTS, documentLabel, PREPARATION_SWITCH_LABEL, preparedMarkText, analysisProgressLine, CLOSE_RUN_TAB, ITEM_IN_PROGRESS, allAnswersHeading, CHAIN_SWITCH_LABEL, TAB_TEXTS, waitingTabName, endedTabName, endNotificationTitle, pauseNotificationTitle, clarificationHeading, clarificationHelp, ENTRY_DISPUTED_LABEL, attachedHeading, CONTEXT_HEADING, RECOMMENDATION_HEADING, YOUR_CHOICE, confirmEndText, questionTitle, CONTINUE_WITHOUT_DECIDING, END_CLARIFICATION, HELP_ME_DECIDE, loopSummary, SHOW_CONVERSATION, SHOW_QUESTION, UNCHANGED_PROCEED, PLAN_STEP_STATE_LABEL, planStepLabel, RAIL_CONDITION_LABEL, railToggleName, stageHeading, stepLabel, NO_UNANSWERED_QUESTIONS } from "../src/prompts.ts";
import { BRIEF_ASSERT_MS, EXPECT_WAIT_MS, FAST_PAGE_POLL_MS, PAGE_POLL_MS, QUICK_WAIT_MS, RUN_SPEC_WHOLE_RUN_TEST_TIMEOUT_MS, SETTLE_PAUSE_MS, SHORT_WAIT_MS } from "./timing.ts";

// Plan step 5.2: the page against the server over scripted agents (e2e/server.ts), one server per scenario. Every test
// fails on an uncaught error or a console error in any of its pages (e2e/fixtures.ts, finding 10 of docs/gui-review.md).
type Scenario = RunScenario;
const url = runUrl;
// Issue #280: the right panel is titled by the roles, the implementer and the reviewer.
const ROLES_TITLE = `${ROLE_DISPLAY.implementer.name} and ${ROLE_DISPLAY.reviewer.name}`;
const right = (page: Page) => page.locator('[data-panel="right"]');
const rail = (page: Page) => page.getByRole("navigation", { name: "Progress of the run" });
/** The question the run waits on, which takes the left column while it is pending (S27). */
const pane = (page: Page) => page.locator("section.pane");
const asking = (page: Page, text: string) => pane(page).locator(".question-text", { hasText: text });
const DATABASE = "Which database should the service use?";
const CACHE = "Which cache should the service use?";
const option = (page: Page, name: string | RegExp) => pane(page).getByRole("group", { name: "Proposed answers" }).getByRole("button", { name });
const continueWithoutDeciding = (page: Page) => pane(page).getByRole("button", { name: CONTINUE_WITHOUT_DECIDING, exact: true });
/**
 * Issue #137 (the developer's instruction of 11 Oct 2026): the question pane's context and attached material are
 * sections that start closed; a test that reads one opens it first, by its heading.
 */
const openSection = async (page: Page, heading: string) => {
  const toggle = pane(page).getByRole("button", { name: heading, exact: true });
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
};
/** Confirms the ending of the run in the page's dialog (S25). */
const confirmEnd = (page: Page) => page.locator("dialog[open] button[name=confirm-end]").click();

type Edges = { left: number; right: number };
/** The horizontal edges of an element's content box: less its padding and, on the right, any scrollbar (P1-R2-2). */
const contentEdges = (el: Locator): Promise<Edges> =>
  el.evaluate((e) => {
    const r = e.getBoundingClientRect();
    const cs = getComputedStyle(e);
    const left = r.left + e.clientLeft;
    return { left: left + parseFloat(cs.paddingLeft), right: left + e.clientWidth - parseFloat(cs.paddingRight) };
  });
const edges = (el: Locator): Promise<Edges> => el.evaluate((e) => ({ left: e.getBoundingClientRect().left, right: e.getBoundingClientRect().right }));
/**
 * Issue #2: a message lies on the named side of the content box of the element it is laid out in (its phase's band, or
 * the panel's list before any phase, issue #15), within 2 px; `container` is the region it is looked up in.
 */
const onSide = async (message: Locator, container: Locator, side: "left" | "right") => {
  await expect(container.locator("xpath=.").first()).toBeVisible();
  const [m, c] = [await edges(message), await contentEdges(message.locator("xpath=.."))];
  expect(Math.abs(m[side] - c[side]), `${side} edge ${m[side]} against ${c[side]}`).toBeLessThanOrEqual(2);
};

/** Opens the page and starts the scenario's run from the first item of its mode's list (issue #120: there is no form). */
const startTask = (page: Page, scenario: Scenario) => startFromTab(page, url(scenario), modeOf(scenario));

// ---- Finding 10 of docs/gui-review.md ------------------------------------------------------------------------

test.describe("the tests of the converge server, in order", () => {
  test.describe.configure({ mode: "default" });

  test("(1) a run from the form: the timeline shows its phases and the right panel the agents' exchange", async ({ page }) => {
    await startTask(page, "converge");
    await expect(right(page)).toHaveAttribute("aria-label", ROLES_TITLE);
    // Issue #6: one iteration, so the phases carry no number.
    await expect(rail(page).getByText("Planning", { exact: true })).toBeVisible();
    await expect(rail(page).getByText("Implementation", { exact: true })).toBeVisible();
    await expect(rail(page).getByText("Code review", { exact: true })).toBeVisible();
    await expect(right(page).getByText("The step names no file.")).toBeVisible();
    await expect(right(page).getByText(/accepted: rationale P1-R1-1/)).toBeVisible();
    await toHaveEnded(page, "Completed");
    // Issue #18: the ended line gives the run's time from its start to its end.
    await expect(page.locator("[role=status][data-ending=Completed] [data-run-time]")).toHaveText(/^Run time: \d+:\d\d(:\d\d)?$/);
    // Issues #14 and #28: a finished loop is one line with what its cycles resolved, and no limit is shown.
    await expect(rail(page).getByText(loopSummary(2, 1, "converged"), { exact: true })).toBeVisible();
    await expect(rail(page).getByText(loopSummary(1, 0, "converged"), { exact: true })).toBeVisible();
    await expect(rail(page).getByText(/ of \d/)).toHaveCount(0);
    await expect(page.locator("button[name=new]")).toBeVisible();
    // Issue #2: in the right panel the implementer speaks from the left and the reviewer from the right; issue #280: the
    // authors are the roles.
    const list = right(page).locator(".list");
    await expect.poll(() => list.locator("article[data-author]").evaluateAll((els) => [...new Set(els.map((e) => e.getAttribute("data-author")))].sort())).toEqual(["implementer", "reviewer"]);
    await onSide(list.locator("article[data-author=implementer]").first(), list, "left");
    await onSide(list.locator("article[data-author=reviewer]").first(), list, "right");
    // Code review 3 of issue #280 (S28): a message's header keeps the space before its separator.
    const headers = await list.locator("article[data-author] header").allTextContents();
    expect(headers.some((h) => h.includes(" · "))).toBe(true);
    for (const h of headers) expect(h, "a message's header").not.toMatch(/\S·/);
    // Issue #15: each phase is a band opened by its label with the time it began; each kind of phase has its own tone.
    // Issue #22: the bands are the right panel's, where an execution phase writes nothing: the plan review (planning)
    // and the work review (work) are its bands.
    await expect(right(page).locator(".phase-label", { hasText: /^Begin Planning · \S/ })).toBeVisible();
    await expect(right(page).locator(".phase-label", { hasText: /^Begin Code review · \S/ })).toBeVisible();
    const tone = (band: Locator) => band.evaluate((e) => getComputedStyle(e).backgroundColor);
    const [planningTone, workTone] = [await tone(right(page).locator(".band-planning").first()), await tone(right(page).locator(".band-work").first())];
    expect(planningTone).not.toBe(workTone);
    const listTone = await right(page).locator(".list").evaluate((e) => getComputedStyle(e).backgroundColor);
    expect(planningTone).not.toBe(listTone);
    expect(workTone).not.toBe(listTone);
    // Issue #23: each band's background and its label's color are its kind's variables of web/src/theme.css.
    const read = await right(page).locator(".band").evaluateAll((els) => els.map((e) => {
      const kind = [...e.classList].find((c) => c.startsWith("band-"))!.slice("band-".length);
      const probe = document.createElement("span");
      probe.style.backgroundColor = `var(--band-${kind})`;
      probe.style.color = `var(--on-band-${kind})`;
      document.body.appendChild(probe);
      const expected = { background: getComputedStyle(probe).backgroundColor, label: getComputedStyle(probe).color };
      probe.remove();
      return { kind, background: getComputedStyle(e).backgroundColor, label: getComputedStyle(e.querySelector(".phase-label")!).color, expected };
    }));
    expect(read.length).toBeGreaterThan(1);
    for (const band of read) {
      expect(band.background, `the ${band.kind} band's background`).toBe(band.expected.background);
      expect(band.label, `the ${band.kind} band's label`).toBe(band.expected.label);
    }
  });

  test("the fixture records an uncaught error in a second page of the context", async ({ context, pageErrors }) => {
    const second = await context.newPage();
    await second.goto(url("converge"));
    await second.evaluate(() => void setTimeout(() => { throw new Error("an uncaught error in the second tab"); }));
    await expect.poll(() => pageErrors.length).toBe(1);
    expect(pageErrors[0]).toMatch(/an uncaught error in the second tab/);
    pageErrors.length = 0;
  });

  // Issue #120 removed the remembered project directory; the page still works when the browser refuses all storage.
  test("(10) a run still starts when the browser refuses to store anything", async ({ page }) => {
    await page.addInitScript(() => {
      Storage.prototype.setItem = () => {
        throw new DOMException("access denied", "SecurityError");
      };
    });
    await startTask(page, "converge");
    await expect(rail(page).getByText("Planning", { exact: true })).toBeVisible();
  });

  // Issue #29: the e2e servers run in a temporary repository that is no bind mount, so the page identifies the project
  // by its path, with no run in progress and during one, and the tab's title is the path's own name.
  test("(26) the page identifies the project by its path when no mount record names it, with no run and during one", async ({ page }) => {
    await page.goto(url("converge"));
    await expect(page.getByText("connected", { exact: true })).toBeVisible();
    await toTheList(page, "implementation");
    const location = page.locator("header .location");
    const repo = (await location.textContent())?.trim() ?? "";
    expect(repo).toMatch(/^\/tmp\//);
    await expect(page).toHaveTitle(`${repo.split("/").at(-1)} — Interloq`);
    await startTask(page, "converge");
    await expect(rail(page).getByText("Planning", { exact: true })).toBeVisible();
    await expect(location).toHaveText(repo);
  });
});

test.describe("the tests of the decision server, in order", () => {
  test.describe.configure({ mode: "default" });

  test("(2) a decision prompt with its buttons: Continue without deciding continues, and the answer is the dashboard's last answer", async ({ page }) => {
    await startTask(page, "decision");
    await expect(asking(page, DATABASE)).toBeVisible();
    // S27: while the question waits, it takes the left column; S6: it is the run's first question. Issue #137: the
    // heading is the question's number and its text.
    await expect(dashboard(page)).toBeHidden();
    await expect(pane(page).locator("h2 .number")).toHaveText(questionTitle(1));
    await expect(pane(page).locator("h2 .question-text")).toHaveText(DATABASE);
    await continueWithoutDeciding(page).click();
    await expect(dashboard(page).locator("[data-last-answer] [data-your-answer]").getByText(CONTINUE_WITHOUT_DECIDING)).toBeVisible();
    await toHaveEnded(page, "Completed");
  });

  test("(3) a reload during a run shows the same dashboard and the pending prompt", async ({ page }) => {
    await startTask(page, "decision");
    await expect(asking(page, DATABASE)).toBeVisible();
    const before = await dashboard(page).textContent();
    await page.reload();
    await expect(asking(page, DATABASE)).toBeVisible();
    expect(await dashboard(page).textContent()).toEqual(before);
    await expect(continueWithoutDeciding(page)).toBeVisible();
    await continueWithoutDeciding(page).click();
    await toHaveEnded(page, "Completed");
  });

  test("(11) Enter while an input method is composing does not answer", async ({ page }) => {
    await startTask(page, "decision");
    await expect(asking(page, DATABASE)).toBeVisible();
    const field = page.locator("[name=answer]");
    await field.fill("unfinished composition");
    await field.evaluate((el) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true })));
    await page.waitForTimeout(SETTLE_PAUSE_MS);
    await expect(page.locator("[data-last-answer]")).toHaveCount(0);
    await expect(field).toHaveValue("unfinished composition");
    await continueWithoutDeciding(page).click();
    await toHaveEnded(page, "Completed");
  });

  // S24, S25: q typed at a question asks for confirmation; confirmed, the run ends as interrupted, with exit code 130.
  test("(20) q typed and confirmed ends the run as an interruption", async ({ page }) => {
    await startTask(page, "decision");
    await expect(asking(page, DATABASE)).toBeVisible();
    await page.locator("[name=answer]").fill("q");
    await page.locator("[name=answer]").press("Enter");
    await expect(page.locator("dialog[open]")).toContainText(confirmEndText("endRun"));
    await confirmEnd(page);
    await toHaveEnded(page, "Interrupted");
    await toHaveEnded(page, "Interrupted");
  });
  // Issue #16: a pause at a hidden tab marks the title, keeping the project, and raises one desktop notification; the
  // run's end there marks it again and notifies, and the tab seen clears the marker. The stub records and logs nothing.
  test("(27) a pause and the run's end at a hidden tab: the title's marker beside the project, and one notification each", async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { visibility: string; shown: string[] };
      w.visibility = "hidden";
      w.shown = [];
      Object.defineProperty(Document.prototype, "visibilityState", { configurable: true, get: () => w.visibility });
      class RecordingNotification {
        static permission = "granted";
        static requestPermission = () => Promise.resolve("granted");
        onclick: unknown = null;
        constructor(title: string) {
          w.shown.push(title);
        }
        close() {}
      }
      Object.defineProperty(window, "Notification", { configurable: true, writable: true, value: RecordingNotification });
      localStorage.setItem("interloq.alerts", JSON.stringify({ desktop: "on", sound: "off" }));
    });
    await startTask(page, "decision");
    await expect(asking(page, DATABASE)).toBeVisible();
    const repo = (await page.locator("header .location").textContent())!.trim();
    const name = ownName(repo);
    const shown = () => page.evaluate(() => (window as unknown as { shown: string[] }).shown);
    await expect(page).toHaveTitle(tabTitle(repo, { _tag: "Waiting" }));
    expect(await shown()).toEqual([pauseNotificationTitle(name)]);
    await continueWithoutDeciding(page).click();
    await toHaveEnded(page, "Completed");
    // Issue #44: the scenario's run completes with no suite command configured.
    const completed: Ending = { _tag: "Completed", work: { _tag: "Implemented", finalCommands: [] } };
    await expect(page).toHaveTitle(tabTitle(repo, { _tag: "Ended", ending: completed }));
    expect(await shown()).toEqual([pauseNotificationTitle(name), endNotificationTitle(name, completed)]);
    await page.evaluate(() => {
      (window as unknown as { visibility: string }).visibility = "visible";
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect(page).toHaveTitle(tabTitle(repo));
  });

  // W1-R1-1 of issue #16: the icon's waiting badge is the error color of the scheme the page is shown in, dark or light.
  test("(28) the icon's badge has the page's error color in the dark scheme and in the light one", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await startTask(page, "decision");
    await expect(asking(page, DATABASE)).toBeVisible();
    const colors = () =>
      page.evaluate(() => {
        const href = document.head.querySelector("link[rel=icon]")?.getAttribute("href") ?? "";
        const svg = decodeURIComponent(href.slice(href.indexOf(",") + 1));
        const badge = /<circle class="badge"[^>]* fill="([^"]*)"/.exec(svg)?.[1] ?? null;
        const probe = document.createElement("span");
        probe.style.color = "var(--m3c-error)";
        document.body.append(probe);
        const error = getComputedStyle(probe).color;
        probe.remove();
        return { badge, error };
      });
    const dark = await colors();
    expect(dark.badge).toBe(dark.error);
    await page.emulateMedia({ colorScheme: "light" });
    await expect.poll(async () => (await colors()).badge).not.toBe(dark.badge);
    const light = await colors();
    expect(light.badge).toBe(light.error);
    await continueWithoutDeciding(page).click();
    await toHaveEnded(page, "Completed");
  });
});

test.describe("the tests of the stop server, in order", () => {
  test.describe.configure({ mode: "default" });

  test("(4) Stop, confirmed, interrupts the task, and the page offers a new one", async ({ page }) => {
    await startTask(page, "stop");
    // Issue #14: while the loop runs, each cycle says what its review found.
    await expect(rail(page).getByText("cycle 1: 1 issue", { exact: true })).toBeVisible();
    await stopTask(page);
    // S25: the dialog says what ends and the exit code; Cancel keeps the run, confirming stops it.
    await expect(page.locator("dialog[open]")).toContainText("exit code 130");
    await page.locator("dialog[open] button[name=cancel-end]").click();
    await openSettings(page);
    await expect(page.locator("button[name=stop]")).toBeVisible();
    await expect(page.locator("button[name=stop]")).toBeEnabled();
    await stopTask(page);
    await confirmEnd(page);
    await toHaveEnded(page, "Interrupted");
    // Code review 1 of issue #290 (W1-R1-1): focus returns to the settings button, where Stop task was reached.
    await expect(page.locator("button[name=settings]")).toBeFocused();
    await openSettings(page);
    await expect(page.locator("button[name=stop]")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.locator("button[name=new]").click();
    await expect(listOf(page)).toBeVisible();
  });
});

test.describe("the tests of the clarification server, in order", () => {
  test.describe.configure({ mode: "default" });

  test("(5) a clarification through to the requirements: the page's help, a numbered answer, /done, the summary written with no confirmation", async ({ page }) => {
    await startTask(page, "clarification");
    await expect(asking(page, DATABASE)).toBeVisible();
    // S27: the conversation is one click away while the question waits.
    await pane(page).getByRole("button", { name: SHOW_CONVERSATION }).click();
    await expect(dashboard(page).locator("[data-clarification-help]")).toHaveText(clarificationHelp(clarificationHeading("first")));
    await page.getByRole("button", { name: SHOW_QUESTION }).click();
    await expect(dashboard(page).getByText('"""')).toHaveCount(0);
    // Issue #21: Gather Requirements shows its steps; the clarification counts the agreed question, answered or not.
    const step = (label: string) => rail(page).locator("[data-step]", { has: page.locator("[data-step-label]", { hasText: label }) });
    await expect(step(stepLabel("formulate"))).toHaveAttribute("data-step", "done");
    await expect(step(stepLabel("clarification"))).toHaveAttribute("data-step", "active");
    await expect(step(stepLabel("clarification")).locator("[data-count]")).toHaveText("0 of 1 answered");
    await option(page, /PostgreSQL/).click();
    await openSection(page, CONTEXT_HEADING);
    await expect(pane(page).getByText("Anything else?")).toBeVisible();
    await expect(step(stepLabel("clarification")).locator("[data-count]")).toHaveText("1 of 1 answered");
    await pane(page).getByRole("button", { name: SHOW_CONVERSATION }).click();
    // Issue #22 (the developer's decision of 11 Oct 2026): Claude Code's latest message and the developer's last answer
    // are separate regions of the dashboard, visually distinct, never interleaved.
    const claude = dashboard(page).locator("[data-claude]");
    const answer = dashboard(page).locator("[data-last-answer]");
    await expect(claude).toBeVisible();
    await expect(answer).toContainText("PostgreSQL");
    const [cb, ab] = [await claude.boundingBox(), await answer.boundingBox()];
    expect(cb !== null && ab !== null && (cb.y + cb.height <= ab.y || ab.y + ab.height <= cb.y), "the two regions do not overlap").toBe(true);
    const background = (l: Locator) => l.evaluate((e) => getComputedStyle(e).backgroundColor);
    expect(await background(claude)).not.toBe(await background(answer));
    await page.getByRole("button", { name: SHOW_QUESTION }).click();
    await pane(page).getByRole("button", { name: END_CLARIFICATION }).click();
    // Issue #138: the summary is written to requirements.md as it arrives, with no question; Claude Code's closing
    // message is its latest. Issue #120: a refinement run ends after the requirements review, its requirements
    // written back to its item.
    await toHaveEnded(page, "Completed");
    await expect(dashboard(page).locator("[data-claude]")).toContainText("That is all I need.");
    // Bring Up to Date then Gather Requirements (issue #216), as test (23) asserts.
    await expect(rail(page).locator("li.entry")).toHaveCount(2);
    await expect(rail(page).locator("li.entry", { has: page.getByText("Gather Requirements", { exact: true }) })).toHaveAttribute("data-state", "done");
    await expect(step(stepLabel("clarification"))).toHaveAttribute("data-step", "done");
    await expect(step(stepLabel("clarification")).getByText(loopSummary(1, 0, "converged"), { exact: true })).toBeVisible();
  });
});

test.describe("the tests of the emptyQuestions server, in order", () => {
  test.describe.configure({ mode: "default" });

  // Issue #120: a refinement run started from a listed item and carried to its end; issue #83: an empty agreed list.
  test("(23) a refinement run from a listed item with an empty agreed list ends successfully, and the item moves to the Implementation tab", async ({ page }) => {
    await page.goto(url("emptyQuestions"));
    await expect(page.getByText("connected", { exact: true })).toBeVisible();
    // S15: the Implementation tab's list is loaded once before the run, so that its later visit must ask again.
    await toTheList(page, "implementation");
    await expect(listOf(page).locator("li").first()).toBeVisible();
    await toTheList(page, "refinement");
    const item = listOf(page).locator("li").first();
    const id = (await item.locator("button[name=start]").getAttribute("data-item")) ?? "";
    await tabOf(page, "implementation").click();
    await expect(listOf(page).locator(`button[name=start][data-item="${id}"]`)).toHaveCount(0);
    await tabOf(page, "refinement").click();
    await item.locator("button[name=start]").click();
    await toHaveEnded(page, "Completed");
    await expect(pane(page)).toHaveCount(0);
    // The rail holds Bring Up to Date then Gather Requirements (issue #216), both done, and no entry not reached, which would mean a halt.
    await expect(rail(page).locator("li.entry")).toHaveCount(2);
    await expect(rail(page).locator("li.entry").nth(0).locator("[data-label]")).toHaveText("Bring Up to Date");
    await expect(rail(page).locator("li.entry").nth(1).locator("[data-label]")).toHaveText("Gather Requirements");
    for (const n of [0, 1]) await expect(rail(page).locator("li.entry").nth(n)).toHaveAttribute("data-state", "done");
    await expect(rail(page).locator("li.entry[data-state=notReached]")).toHaveCount(0);
    // Issue #205: the search says it found no question, and You Decide never appears.
    const step = (label: string) => rail(page).locator("[data-step]", { has: page.locator("[data-step-label]", { hasText: label }) });
    await expect(step(NO_UNANSWERED_QUESTIONS)).toHaveAttribute("data-step", "done");
    await expect(rail(page)).not.toContainText(stepLabel("clarification"));
    await expect(rail(page)).not.toContainText(stepLabel("formulate"));
    // The item is refined: it has left the Refinement tab's list and is in the Implementation tab's.
    await page.locator("button[name=new]").click();
    await expect(listOf(page)).toBeVisible();
    await expect(listOf(page).locator(`button[name=start][data-item="${id}"]`)).toHaveCount(0);
    // S15: selected again, the tab asks for its items again and lists the refined item without Refresh.
    await tabOf(page, "implementation").click();
    await expect(listOf(page).locator(`button[name=start][data-item="${id}"]`)).toBeVisible();
  });
});

test.describe("the tests of the workCorrection server, in order", () => {
  test.describe.configure({ mode: "default" });

  test("(6) a work correction runs planning, execution and the work review a second time", async ({ page }) => {
    await startTask(page, "workCorrection");
    await toHaveEnded(page, "Completed", WHOLE_RUN_END_MS);
    for (const phase of ["Planning 1", "Implementation 1", "Code review 1", "Planning 2", "Implementation 2", "Code review 2"]) await expect(rail(page).getByText(phase, { exact: true })).toBeVisible();
    // Issue #14 (G-R1-1): the work review that led to the second planning phase names its corrections due.
    // Issue #252: two cycles, the second raising nothing before the review leaves.
    await expect(rail(page).getByText(loopSummary(2, 1, "revise"), { exact: true })).toBeVisible();
    await expect(right(page).getByText("The step misses its test.")).toBeVisible();
    // Issue #15: every planning phase has the same tone, and so has every work review, apart from the other's. Issue #22:
    // the bands are the right panel's, where an execution phase writes nothing.
    const tones = (kind: string) => right(page).locator(`.band-${kind}`).evaluateAll((els) => els.map((e) => getComputedStyle(e).backgroundColor));
    const [planning, work] = [await tones("planning"), await tones("work")];
    expect(planning.length).toBe(2);
    expect(work.length).toBe(2);
    expect(new Set(planning).size).toBe(1);
    expect(new Set(work).size).toBe(1);
    expect(planning[0]).not.toBe(work[0]);
  });
});

test.describe("the tests of the tabs server, in order", () => {
  test.describe.configure({ mode: "default" });

  test("(7) two tabs: another tab's answer withdraws the unsent draft with a notice, and the run continues", async ({ context, page }) => {
    await startTask(page, "tabs");
    const other = await context.newPage();
    await other.goto(url("tabs"));
    await expect(asking(other, DATABASE)).toBeVisible();
    await other.locator("[name=answer]").fill("an unsent answer");
    await continueWithoutDeciding(page).click();
    await expect(asking(other, CACHE)).toBeVisible();
    await expect(other.locator("[name=answer]")).toHaveValue("");
    await expect(other.getByText(/answered in another tab; your unsent text was discarded: «an unsent answer»/)).toBeVisible();
    await continueWithoutDeciding(other).click();
    await toHaveEnded(page, "Completed");
  });

  // S34 (the stop of execution phase 5): test 7 once failed because startTask found a run left on the shared "tabs" server,
  // clicked Stop, and its confirmation stayed open when the confirm click missed its window; every retry then clicked Stop
  // again, and the open dialog intercepted that click until the helper's deadline. A confirmation left open is the state
  // this reproduces deterministically: toTheList must confirm it and go on.
  test("(7a) a Stop confirmation left open by an earlier attempt: toTheList confirms it and shows the list", async ({ page }) => {
    await startTask(page, "tabs");
    await expect(asking(page, DATABASE)).toBeVisible();
    await stopTask(page);
    await expect(page.locator("dialog[open]")).toBeVisible();
    await toTheList(page, "implementation");
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await expect(listOf(page)).toBeVisible();
  });
});

test.describe("the tests of the drop server, in order", () => {
  test.describe.configure({ mode: "default" });

  test("(8) a dropped connection: an answer made meanwhile is sent once after the hello, and the replay duplicates nothing", async ({ page }) => {
    let hold = false;
    let current: WebSocketRoute | null = null;
    await page.routeWebSocket(/\/ws$/, (ws) => {
      if (hold) {
        ws.close();
        return;
      }
      current = ws;
      ws.connectToServer();
    });
    await startTask(page, "drop");
    await expect(asking(page, DATABASE)).toBeVisible();
    hold = true;
    await current!.close();
    await expect(page.getByText("reconnecting…", { exact: true })).toBeVisible();
    await continueWithoutDeciding(page).click();
    hold = false;
    await toHaveEnded(page, "Completed");
    await expect(dashboard(page).locator("[data-answers-heading]")).toContainText(allAnswersHeading(1));
    await expect(dashboard(page).locator("[data-last-answer]").filter({ hasText: DATABASE })).toHaveCount(1);
    await expect(dashboard(page).locator("[data-last-answer] [data-your-answer]")).toHaveText(CONTINUE_WITHOUT_DECIDING);
  });
});

test.describe("the tests of the long server, in order", () => {
  test.describe.configure({ mode: "default", timeout: LONG_TEST_TIMEOUT_MS });

  test("(9) a long transcript: scrolled up, the position stays while messages arrive, and the chip leads to the end", async ({ page }) => {
    await startTask(page, "long");
    await expect(continueWithoutDeciding(page)).toBeVisible({ timeout: LONG_FIRST_PROMPT_MS });
    // Issue #22: the dashboard has no list, so the long transcript is the right panel's, the agents' exchange.
    const list = right(page).locator(".list");
    expect(await right(page).locator("article").count()).toBeGreaterThan(100);
    await list.evaluate((el) => {
      el.scrollTop = 0;
      el.dispatchEvent(new Event("scroll"));
    });
    await continueWithoutDeciding(page).click();
    await expect(right(page).getByRole("button", { name: /new message/ })).toBeVisible();
    expect(await list.evaluate((el) => el.scrollTop)).toBe(0);
    await right(page).getByRole("button", { name: /new message/ }).click();
    await expect.poll(() => list.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThan(32);
  });
});

test.describe("the tests of the questionReview server, in order", () => {
  test.describe.configure({ mode: "default" });

  // Defect A of docs/page-question-phase-defects.md: the page had never carried a question phase whose review raised an
  // issue; the response with the amended list stopped the page, live and in every replay.
  test("(12) a question phase through the page: the list's review and response, one clarification turn, an answer, the requirements review", async ({ context, page }) => {
    await startTask(page, "questionReview");
    await expect(right(page).getByText("The list does not ask for the port.")).toBeVisible();
    await expect(right(page).getByText(/accepted: rationale Q-R1-1/)).toBeVisible();
    await expect(asking(page, DATABASE)).toBeVisible();
    // A second tab receives the same run by replay, and the pending clarification prompt with it.
    const other = await context.newPage();
    await other.goto(url("questionReview"));
    await expect(right(other).getByText(/accepted: rationale Q-R1-1/)).toBeVisible();
    await expect(option(other, /1\. PostgreSQL/)).toBeVisible();
    await other.close();
    await option(page, /1\. PostgreSQL/).click();
    // Issue #184: Interloq presents the second agreed question, the port, itself.
    await expect(asking(page, "Which port?")).toBeVisible();
    await option(page, /1\. 8080/).click();
    // Issue #138: the summary is written with no confirmation, and the requirements review follows.
    await expect(right(page).getByText(/Requirements review, cycle 1/)).toBeVisible();
    // Issue #120: a refinement run ends after the requirements review.
    await toHaveEnded(page, "Completed");
  });
});

/** Issue #133: the decision page is the region named by its heading, "Your Choice:" and the question. */
const DECISION_REGION = new RegExp(`^${YOUR_CHOICE} `);
/** A heading of the decision page (issue #133), a Disclosure named by its text. */
const decisionSection = (analysis: Locator, heading: string) => analysis.locator(".sections button.toggle", { hasText: heading });

test.describe("the tests of the decide server, in order", () => {
  test.describe.configure({ mode: "default" });

  // Decision support: "Help me decide" on a question with options, the analysis over both chat columns, then the answer.
  test("(13) Help me decide: the analysis covers the chat columns until the question is answered", async ({ page }) => {
    await startTask(page, "decide");
    await expect(asking(page, DATABASE)).toBeVisible();
    await page.getByRole("button", { name: HELP_ME_DECIDE }).click();
    const analysis = page.getByRole("region", { name: DECISION_REGION });
    await expect(analysis).toBeVisible();
    await expect(analysis.locator(".column h3")).toHaveText(["SQLite", "PostgreSQL"]);
    await expect(analysis.getByText("Disadvantages:").first()).toBeVisible();
    // Issue #87: the entries start collapsed; the counterargument is read after its entry is opened.
    await analysis.getByRole("button", { name: /^Show the reasoning of Advantage 1:/ }).click();
    await expect(analysis.getByText("On the other hand, the server needs its own configuration. *")).toBeVisible();
    await expect(dashboard(page)).toBeHidden();
    // The conversation is one click away, and the analysis one click back.
    await page.getByRole("button", { name: SHOW_CONVERSATION }).click();
    await expect(dashboard(page)).toBeVisible();
    await page.getByRole("button", { name: "Show the analysis" }).click();
    await expect(analysis).toBeVisible();
    await option(page, /PostgreSQL/).click();
    await expect(analysis).toBeHidden();
    await expect(dashboard(page).locator("[data-last-answer] [data-your-answer]").getByText("PostgreSQL — a database server")).toBeVisible();
    await toHaveEnded(page, "Completed");
  });

  // Issue #87 (decision G-R1-1): two tabs of one run show the same entries open; the state survives a reload, and the
  // mark is on the entry that hides a contradicting position in both.
  test("(24) two tabs agree on which entries of an analysis are open, and a reload keeps them", async ({ context, page }) => {
    await startTask(page, "decide");
    await expect(asking(page, DATABASE)).toBeVisible();
    await page.getByRole("button", { name: HELP_ME_DECIDE }).click();
    const analysisOf = (p: Page) => p.getByRole("region", { name: DECISION_REGION });
    await expect(analysisOf(page)).toBeVisible();
    const other = await context.newPage();
    await other.goto(url("decide"));
    await expect(analysisOf(other)).toBeVisible();
    const advantage = (p: Page) => analysisOf(p).getByRole("button", { name: /^(Show|Hide) the reasoning of Advantage 1:/ });
    const body = (p: Page) => analysisOf(p).getByText("The comparative condition of E1.");
    for (const p of [page, other]) {
      await expect(advantage(p)).toHaveAttribute("aria-expanded", "false");
      await expect(body(p)).toHaveCount(0);
      await expect(analysisOf(p).locator(".entry").nth(0).getByRole("img", { name: ENTRY_DISPUTED_LABEL })).toBeVisible();
      await expect(analysisOf(p).locator(".entry").nth(1).getByRole("img", { name: ENTRY_DISPUTED_LABEL })).toHaveCount(0);
    }
    await advantage(page).click();
    await expect(advantage(other)).toHaveAttribute("aria-expanded", "true");
    await expect(body(other)).toBeVisible();
    await advantage(other).click();
    await expect(advantage(page)).toHaveAttribute("aria-expanded", "false");
    await expect(body(page)).toHaveCount(0);
    await advantage(page).click();
    await other.reload();
    await expect(advantage(other)).toHaveAttribute("aria-expanded", "true");
    await expect(body(other)).toBeVisible();
    // Issue #133: which heading of the page is open is the run's shared state too, one at a time: a heading opened in one
    // tab is open in the other and after a reload, and opening a second closes the first in both.
    const contextOf = (p: Page) => decisionSection(analysisOf(p), CONTEXT_HEADING);
    const recommendation = (p: Page) => decisionSection(analysisOf(p), RECOMMENDATION_HEADING);
    // Issue #166 (requirements Q1): both tabs show Technical Context open when the page first appears.
    for (const p of [page, other]) await expect(contextOf(p)).toHaveAttribute("aria-expanded", "true");
    await recommendation(page).click();
    for (const p of [page, other]) {
      await expect(recommendation(p)).toHaveAttribute("aria-expanded", "true");
      await expect(contextOf(p)).toHaveAttribute("aria-expanded", "false");
    }
    await other.reload();
    await expect(recommendation(other)).toHaveAttribute("aria-expanded", "true");
    await contextOf(other).click();
    for (const p of [page, other]) {
      await expect(contextOf(p)).toHaveAttribute("aria-expanded", "true");
      await expect(recommendation(p)).toHaveAttribute("aria-expanded", "false");
    }
    await other.close();
    await option(page, /PostgreSQL/).click();
    await toHaveEnded(page, "Completed");
  });
});

// Issue #153 (requirements Q1): the question stays on the page while its analysis is prepared, and an answer given
// then ends the wait without the analysis.
test.describe("the tests of the decideWait server, in order", () => {
  test.describe.configure({ mode: "default" });

  test("(33) the question stays while its analysis is prepared, and an answer during it ends the wait", async ({ page }) => {
    await startTask(page, "decideWait");
    await expect(asking(page, DATABASE)).toBeVisible();
    await openSection(page, CONTEXT_HEADING);
    await page.getByRole("button", { name: HELP_ME_DECIDE }).click();
    await expect(dashboard(page)).toContainText(analysisProgressLine(1, 1, 0));
    await expect(asking(page, DATABASE)).toBeVisible();
    await expect(pane(page).getByRole("button", { name: CONTEXT_HEADING, exact: true })).toHaveAttribute("aria-expanded", "true");
    await expect(option(page, /SQLite/)).toBeVisible();
    await expect(option(page, /PostgreSQL/)).toBeEnabled();
    await expect(page.getByRole("button", { name: HELP_ME_DECIDE })).toHaveCount(0);
    await expect(page.getByRole("region", { name: DECISION_REGION })).toHaveCount(0);
    await pane(page).locator(".question-text .term", { hasText: "service" }).hover();
    await expect(page.getByRole("tooltip")).toContainText("The program this task makes.");
    await option(page, /PostgreSQL/).click();
    await expect(dashboard(page).locator("[data-last-answer] [data-your-answer]").getByText("PostgreSQL — a database server")).toBeVisible();
    await toHaveEnded(page, "Completed");
    await expect(page.getByRole("region", { name: DECISION_REGION })).toHaveCount(0);
  });
});

test.describe("the tests of the decideRevise server, in order", () => {
  test.describe.configure({ mode: "default" });

  // W2-R1-1: a decision whose analysis is revised in its review: the response reaches the page, which stays connected.
  test("(14) a revised analysis: the decision's response reaches the page, which stays connected and shows the amended analysis", async ({ page }) => {
    await startTask(page, "decideRevise");
    await page.getByRole("button", { name: HELP_ME_DECIDE }).click();
    const analysis = page.getByRole("region", { name: DECISION_REGION });
    await expect(analysis).toBeVisible();
    await expect(analysis.getByText("The amended advantage: developers set up the service sooner.")).toBeVisible();
    await expect(page.getByText("connected", { exact: true })).toBeVisible();
    await expect(page.getByText(/could not read a message|stopped reconnecting/)).toHaveCount(0);
    await page.getByRole("button", { name: SHOW_CONVERSATION }).click();
    await expect(right(page).getByText(/D1-R1-1/).first()).toBeVisible();
    await page.getByRole("button", { name: SHOW_QUESTION }).click();
    await option(page, /SQLite/).click();
    await toHaveEnded(page, "Completed");
  });
});

test.describe("the tests of the decideBlank server, in order", () => {
  test.describe.configure({ mode: "default" });

  // W3-R1-1: an empty message after the analysis is rejected and asked again; the analysis stays until the answer.
  test("(15) a rejected empty reply keeps the analysis shown; the answer that follows dismisses it", async ({ page }) => {
    await startTask(page, "decideBlank");
    await page.getByRole("button", { name: HELP_ME_DECIDE }).click();
    const analysis = page.getByRole("region", { name: DECISION_REGION });
    await expect(analysis).toBeVisible();
    // S46 (W3-R1-3); issue #133: the agreed question's reason is under its own heading on the decision page, opened to be read.
    const reason = decisionSection(analysis, attachedHeading("reason"));
    await reason.click();
    await expect(page.locator(`#${await reason.getAttribute("aria-controls")}`)).toContainText("r");
    await page.locator("textarea[name=answer]").press("Enter");
    // The Help me decide answer and the empty one: the empty reply is recorded as an answer. The full dashboard,
    // hidden while the decision page is shown, is read, so the wait does not depend on what the decision page shows.
    await expect(dashboard(page).locator("[data-answers-heading]")).toContainText(allAnswersHeading(2));
    await expect(analysis).toBeVisible();
    await expect(option(page, /1\. PostgreSQL/)).toBeVisible();
    // Issue #200 (requirements Q1, the developer's decision of 30 Oct 2026): nothing stands below the decision page.
    await expect(page.locator("[data-answers-heading]:visible")).toHaveCount(0);
    // Issue #133: the question asked again beside its own analysis carries no offer.
    await expect(page.getByRole("button", { name: HELP_ME_DECIDE })).toHaveCount(0);
    await expect(analysis.locator(".column h3")).toHaveText(["PostgreSQL", "SQLite"]);
    await option(page, /1\. PostgreSQL/).click();
    await expect(analysis).toBeHidden();
    // Issue #120: a refinement run ends after the requirements review.
    await toHaveEnded(page, "Completed");
    // Once the run has ended the full dashboard is shown, and its count includes the refused empty reply
    // (Help me decide, the empty reply, PostgreSQL).
    await expect(page.locator("[data-answers-heading]:visible")).toContainText(allAnswersHeading(3));
  });
});

test.describe("the tests of the planSteps server, in order", () => {
  test.describe.configure({ mode: "default" });

  test("(16) the plan in the rail: its stages and steps under the Implementation that carries it out, the current step, the revision", async ({ page }) => {
    await startTask(page, "planSteps");
    const entry = (label: string) => rail(page).locator("[data-state]", { has: page.locator("[data-label]", { hasText: new RegExp(`^${label}$`) }) });
    const step = (label: string, within = entry("Implementation 2")) => within.locator("[data-plan-step]", { has: page.locator("[data-plan-step-label]", { hasText: label }) });
    const implementation1 = entry("Implementation 1");
    const implementation2 = entry("Implementation 2");
    // The run waits in its second execution: the stop of the first foresaw the second iteration, so every phase is numbered.
    await expect(step(planStepLabel(2, "The store"))).toHaveAttribute("data-plan-step", "current");
    // Issue #50: the indicator is on the step that runs, not under the phase.
    await expect(step(planStepLabel(2, "The store")).getByRole("progressbar")).toBeVisible();
    await expect(implementation2.locator(".entry > .mark [role=progressbar], .entry > button > .mark [role=progressbar]")).toHaveCount(0);
    await expect(rail(page).locator("[data-plan-step] [role=progressbar]")).toHaveCount(1);
    // Issue #63: the stage no step of this phase has reached is collapsed; it is opened here.
    await implementation2.getByRole("button", { name: railToggleName(stageHeading(2, "the page"), RAIL_CONDITION_LABEL.notStarted, null, null), exact: true }).click();
    for (const phase of ["Planning 1", "Implementation 1", "Code review 1", "Planning 2", "Implementation 2", "Code review 2"]) await expect(rail(page).getByText(phase, { exact: true })).toBeVisible();
    // The revised plan hangs under Implementation 2 (Q5, Q9), with its new stage and step, without the step done before it.
    await expect(implementation2.getByText(stageHeading(2, "the page"), { exact: true })).toBeVisible();
    await expect(implementation2.locator("[data-plan-step]")).toHaveCount(2);
    await expect(step(planStepLabel(1, "The long step"))).toHaveAttribute("data-plan-step", "pending");
    // Issue #54: Implementation 1 keeps the steps it acted on after the revision: the one it finished and the one it left.
    await expect(implementation1.locator("[data-plan-step]")).toHaveCount(2);
    await expect(step(planStepLabel(1, "Structured user questions (Q1)"), implementation1).locator(".mark")).toHaveAttribute("aria-label", PLAN_STEP_STATE_LABEL.done);
    await expect(step(planStepLabel(2, "The store"), implementation1)).toHaveAttribute("data-plan-step", "unfinished");
    // The step's full text by keyboard. The click that opened the stage above leaves the pointer resting in the rail,
    // and a tooltip the pointer opens is closed by leaving it, not by Escape, so it would survive the key and be
    // counted below: the pointer goes out of the rail first, and what follows is about the keyboard alone.
    await page.mouse.move(0, 0);
    await step(planStepLabel(1, "Structured user questions (Q1)"), implementation1).locator("button").focus();
    await expect(rail(page).getByRole("tooltip")).toContainText("Add the schema of a question.");
    await page.keyboard.press("Escape");
    await expect(rail(page).getByRole("tooltip")).toHaveCount(0);
    await stopTask(page);
    await confirmEnd(page);
    await expect(page.locator("button[name=new]")).toBeVisible();
    // After the stop no execution runs: the started step is unfinished.
    await expect(step(planStepLabel(2, "The store"))).toHaveAttribute("data-plan-step", "unfinished");
  });

  // Issue #63: the rail's nodes are the run's shared state, as a decision's entries are (issue #87): opened and closed in
  // one tab, they open and close in the other, and a reload keeps them. A collapsed phase carries its condition and its bar.
  test("(25) two tabs agree on which nodes of the rail are open, and a reload keeps them", async ({ context, page }) => {
    await startTask(page, "planSteps");
    const other = await context.newPage();
    await other.goto(url("planSteps"));
    const phase = (p: Page) => rail(p).getByRole("button", { name: /^Implementation 2, / });
    const stage = (p: Page) => rail(p).getByRole("button", { name: /^Stage 2: the page, / });
    const implementation2 = (p: Page) => rail(p).locator("li.entry", { has: p.locator("[data-label]", { hasText: /^Implementation 2$/ }) });
    for (const p of [page, other]) {
      await expect(phase(p)).toHaveAttribute("aria-expanded", "true");
      await expect(stage(p)).toHaveAttribute("aria-expanded", "false");
    }
    // The stage is opened before its phase is closed: a collapsed phase shows none of its stages.
    await stage(page).click();
    await expect(stage(other)).toHaveAttribute("aria-expanded", "true");
    await phase(page).click();
    await expect(phase(other)).toHaveAttribute("aria-expanded", "false");
    await expect(stage(other)).toHaveCount(0);
    // Issue #110: the collapsed phase's condition is in its name; its bar appears only once a step is complete (0 of 2 here).
    await expect(phase(other)).toHaveAccessibleName(new RegExp(`, ${RAIL_CONDITION_LABEL.partial}(,|$)`));
    await expect(implementation2(other).locator("[data-condition]")).toHaveCount(0);
    await expect(implementation2(other).locator("[data-collapsed] [data-tally]")).toHaveCount(0);
    await phase(other).click();
    await expect(phase(page)).toHaveAttribute("aria-expanded", "true");
    await expect(stage(other)).toHaveAttribute("aria-expanded", "true");
    await phase(page).click();
    await expect(phase(other)).toHaveAttribute("aria-expanded", "false");
    await other.reload();
    await expect(phase(other)).toHaveAttribute("aria-expanded", "false");
    await phase(other).click();
    await expect(stage(other)).toHaveAttribute("aria-expanded", "true");
    await stopTask(page);
    await confirmEnd(page);
    await expect(page.locator("button[name=new]")).toBeVisible();
  });
  // Issue #86 (requirements Q1): the dashboard's closed heading of the document under review shows the latest version,
  // here the plan of planning phase 2, while the second execution waits; its open state is the run's shared state.
  test("(36) the plan under review under its dashboard heading, closed until opened, kept open by a reload", async ({ page }) => {
    await startTask(page, "planSteps");
    const step = rail(page).locator("[data-plan-step]", { has: page.locator("[data-plan-step-label]", { hasText: planStepLabel(2, "The store") }) }).last();
    await expect(step).toHaveAttribute("data-plan-step", "current");
    const heading = dashboard(page).locator("[data-document-heading] button");
    await expect(heading).toHaveText(new RegExp(documentLabel({ plan: 2 })));
    await expect(heading).toHaveAttribute("aria-expanded", "false");
    await heading.click();
    await expect(heading).toHaveAttribute("aria-expanded", "true");
    await expect(dashboard(page).locator("[data-document]")).toContainText("The long step");
    await page.reload();
    await expect(dashboard(page).locator("[data-document-heading] button")).toHaveAttribute("aria-expanded", "true");
    await expect(dashboard(page).locator("[data-document]")).toContainText("The long step");
    await stopTask(page);
    await confirmEnd(page);
    await expect(page.locator("button[name=new]")).toBeVisible();
  });
});

test.describe("the tests of the transportRetry server, in order", () => {
  test.describe.configure({ mode: "default" });

  test("(17) a Codex turn that loses its connection: the page shows the retry, and the run converges (issue #26)", async ({ page }) => {
    await startTask(page, "transportRetry");
    await expect(dashboard(page).locator("[data-status]")).toContainText("retry 1 of 3");
    // Issue #63: while the program waits to retry, the determinate indicator counts the known wait down.
    await expect(page.locator("[data-retry-wait] [role=progressbar]")).toHaveAttribute("aria-valuenow", /^\d+$/);
    await toHaveEnded(page, "Completed");
  });
});

test.describe("the tests of the unchangedPause server, in order", () => {
  test.describe.configure({ mode: "default" });

  test("(18) the question of an accepted issue with the file unchanged is open beside the running review; Proceed is taken and the run ends (issues #30, #243)", async ({ page }) => {
    await startTask(page, "unchangedPause");
    await option(page, new RegExp(`^p\\. ${UNCHANGED_PROCEED}`)).click();
    await expect(dashboard(page).locator("[data-last-answer] [data-your-answer]").getByText(UNCHANGED_PROCEED)).toBeVisible();
    // Issue #19: the pause reached the user as prose; the dashboard's answer holds no JSON of the records.
    await expect(dashboard(page).getByText(/"duplicate_of"|\{\s*"/)).toHaveCount(0);
    await toHaveEnded(page, "Completed");
  });
});

test.describe("the tests of the longQuestion server, in order", () => {
  test.describe.configure({ mode: "default" });

  // S28: a term of the question carries its explanation, reached by keyboard; Escape closes it.
  test("(19) a term's explanation is reached by keyboard in the question pane", async ({ page }) => {
    await startTask(page, "longQuestion");
    await expect(asking(page, DATABASE)).toBeVisible();
    const term = pane(page).locator(".question-text .term", { hasText: "service" });
    await term.focus();
    await expect(page.getByRole("tooltip")).toContainText("The service of this task, explained in ordinary words");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    // Shift+Tab reaches the term before it, "database", whose explanation opens in turn.
    await page.keyboard.press("Shift+Tab");
    await expect(page.getByRole("tooltip")).toContainText("The database of this task");
    // Issue #36: a plural with a capital, "Databases", refers to the same explanation; exact words never explained it.
    await page.keyboard.press("Escape");
    // Issue #137: the context starts closed, so the test opens it by its heading before it reads it.
    await openSection(page, CONTEXT_HEADING);
    const plural = pane(page).locator(".context .term", { hasText: "Databases" });
    await plural.hover();
    await expect(page.getByRole("tooltip")).toContainText("The database of this task");
    await continueWithoutDeciding(page).click();
    await toHaveEnded(page, "Completed");
  });

  // S42 (W2-R1-5, P3-R1-3): Tab enters a term's tooltip, the keyboard scrolls it, the next Tab reaches the next term, and
  // Escape in the tooltip returns to its term.
  test("(21) a long explanation is entered, scrolled and left by keyboard", async ({ page }) => {
    await startTask(page, "longQuestion");
    await expect(asking(page, DATABASE)).toBeVisible();
    const database = pane(page).locator(".question-text .term", { hasText: "database" });
    const service = pane(page).locator(".question-text .term", { hasText: "service" });
    const tooltip = page.getByRole("tooltip");
    await database.focus();
    await expect(tooltip).toContainText("The database of this task");
    await page.keyboard.press("Tab");
    await expect(tooltip).toBeFocused();
    expect(await tooltip.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    await page.keyboard.press("PageDown");
    await expect.poll(() => tooltip.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    await page.keyboard.press("Tab");
    await expect(service).toBeFocused();
    await expect(tooltip).toContainText("The service of this task");
    await expect(tooltip).not.toContainText("The database of this task");
    await page.keyboard.press("Shift+Tab");
    await expect(database).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(tooltip).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(database).toBeFocused();
    await expect(tooltip).toHaveCount(0);
  });

  // S44 (W3-R1-1): a click in the explanation of a term in an option card answers nothing.
  test("(22) a click in a term's explanation inside an option card leaves the question pending", async ({ page }) => {
    await startTask(page, "longQuestion");
    await expect(asking(page, DATABASE)).toBeVisible();
    const term = option(page, /^1\. SQLite/).locator(".term").first();
    await term.hover();
    const tooltip = page.getByRole("tooltip");
    await expect(tooltip).toBeVisible();
    await tooltip.click();
    await expect(asking(page, DATABASE)).toBeVisible();
    await expect(page.locator("[data-last-answer]")).toHaveCount(0);
    await continueWithoutDeciding(page).click();
    await toHaveEnded(page, "Completed");
  });
});

// Issue #120: the two tabs hold two runs at once, each answered in its own tab.
test.describe("the tests of the twoModes server, in order", () => {
  test.describe.configure({ mode: "default" });

  test("(29) two runs at once: a refinement waits on its question while an implementation waits on its own, each answered in its tab", async ({ page }) => {
    await startFromTab(page, url("twoModes"), "refinement");
    await expect(asking(page, DATABASE)).toBeVisible();
    await toTheList(page, "implementation");
    const start = listOf(page).locator("button[name=start]:not([disabled])").first();
    await start.click();
    await expect(asking(page, DATABASE)).toBeVisible();
    // Both tabs' runs wait: each tab carries the waiting mark.
    await expect(tabOf(page, "refinement")).toHaveText(waitingTabName(TAB_TEXTS.refinement.tab));
    await expect(tabOf(page, "implementation")).toHaveText(waitingTabName(TAB_TEXTS.implementation.tab));
    // W1-R1-1 of work review 1 of issue #137: the pane is one scrolling region and App reuses it across the tabs, so a
    // pane scrolled in one tab must show the other tab's question and first answer in view (the developer's decision
    // of 9 Oct 2026: the question and its first answer in view in windows 450 px high and taller). At 390 × 844 the
    // pane holds this question with its context open without scrolling (396 px of content in a 540 px pane), so the
    // test runs at 390 × 600, where the pane is 296 px high and scrolls.
    await page.setViewportSize({ width: 390, height: 600 });
    await openSection(page, CONTEXT_HEADING);
    await pane(page).evaluate((e) => { e.scrollTop = e.scrollHeight; });
    expect(await pane(page).evaluate((e) => e.scrollTop)).toBeGreaterThan(0);
    await tabOf(page, "refinement").click();
    await expect(asking(page, DATABASE)).toBeVisible();
    await expect(pane(page).locator("h2")).toBeInViewport();
    await expect(option(page, /PostgreSQL/)).toBeInViewport();
    expect(await pane(page).evaluate((e) => e.scrollTop)).toBe(0);
    await tabOf(page, "implementation").click();
    await expect(asking(page, DATABASE)).toBeVisible();
    // The implementation's question is answered in its tab; the refinement's still waits.
    await pane(page).locator("input[name=answer], textarea[name=answer]").fill("PostgreSQL");
    await pane(page).locator("input[name=answer], textarea[name=answer]").press("Enter");
    await toHaveEnded(page, "Completed");
    await expect(tabOf(page, "refinement")).toHaveText(waitingTabName(TAB_TEXTS.refinement.tab));
    await expect(tabOf(page, "implementation")).toHaveText(TAB_TEXTS.implementation.tab);
    await tabOf(page, "refinement").click();
    await expect(asking(page, DATABASE)).toBeVisible();
    await option(page, /PostgreSQL/).click();
    await openSection(page, CONTEXT_HEADING);
    await expect(pane(page).getByText("Anything else?")).toBeVisible();
    await stopTask(page);
    await confirmEnd(page);
    await toHaveEnded(page, "Interrupted");
  });

  // Issue #191 (requirements Q1 and Q2): two refinements at once, each waiting in its own tab of the second row.
  test("(32) two refinements at once: each waits on its question in its own tab, each answered there", async ({ page }) => {
    await page.goto(url("twoModes"));
    await expect(page.getByText("connected", { exact: true })).toBeVisible();
    await toTheList(page, "refinement");
    const startNext = async (): Promise<string> => {
      const start = listOf(page).locator("button[name=start]:not([disabled])").first();
      await expect(start).toBeVisible();
      const id = (await start.getAttribute("data-item")) ?? "";
      await start.click();
      return id;
    };
    const first = await startNext();
    await expect(asking(page, DATABASE)).toBeVisible();
    await listTabOf(page).click();
    const firstRow = listOf(page).locator("li", { has: page.locator(`button[name=start][data-item="${first}"]`) });
    await expect(firstRow).toContainText(ITEM_IN_PROGRESS);
    await expect(firstRow.locator("button[name=start]")).toBeDisabled();
    const second = await startNext();
    await expect(asking(page, DATABASE)).toBeVisible();
    await expect(runTabOf(page, first)).toHaveText(new RegExp(`^\\s*${waitingTabName("")}`));
    await expect(runTabOf(page, second)).toHaveText(new RegExp(`^\\s*${waitingTabName("")}`));
    await expect(tabOf(page, "refinement")).toHaveText(waitingTabName(TAB_TEXTS.refinement.tab));
    // The second run, shown, is answered; the first still waits.
    await option(page, /PostgreSQL/).click();
    await openSection(page, CONTEXT_HEADING);
    await expect(pane(page).getByText("Anything else?")).toBeVisible();
    await expect(runTabOf(page, first)).toHaveText(new RegExp(`^\\s*${waitingTabName("")}`));
    await runTabOf(page, first).click();
    await expect(asking(page, DATABASE)).toBeVisible();
    await option(page, /PostgreSQL/).click();
    await openSection(page, CONTEXT_HEADING);
    await expect(pane(page).getByText("Anything else?")).toBeVisible();
    for (const item of [first, second]) {
      await runTabOf(page, item).click();
      await stopTask(page);
      await confirmEnd(page);
      await toHaveEnded(page, "Interrupted");
    }
    await page.getByRole("button", { name: CLOSE_RUN_TAB }).click();
    await expect(listOf(page)).toBeVisible();
    await expect(runTabOf(page, second)).toHaveCount(0);
    await expect(runTabOf(page, first)).toHaveCount(1);
  });

  // Issue #209: a refinement that ends while another is shown in a visible page notifies once, and its tab carries the
  // end's mark until it is shown. A second page of the same server stops the first run, since a run is stopped from the
  // page that shows it.
  test("(37) a refinement ends while another is shown in a visible page: one notification, and its tab marked until shown", async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { shown: string[] };
      w.shown = [];
      class RecordingNotification {
        static permission = "granted";
        static requestPermission = () => Promise.resolve("granted");
        onclick: unknown = null;
        constructor(title: string) {
          w.shown.push(title);
        }
        close() {}
      }
      Object.defineProperty(window, "Notification", { configurable: true, writable: true, value: RecordingNotification });
      localStorage.setItem("interloq.alerts", JSON.stringify({ desktop: "on", sound: "off" }));
    });
    await page.goto(url("twoModes"));
    await expect(page.getByText("connected", { exact: true })).toBeVisible();
    await toTheList(page, "refinement");
    const startNext = async (): Promise<string> => {
      const start = listOf(page).locator("button[name=start]:not([disabled])").first();
      await expect(start).toBeVisible();
      const id = (await start.getAttribute("data-item")) ?? "";
      await start.click();
      return id;
    };
    const first = await startNext();
    await expect(asking(page, DATABASE)).toBeVisible();
    await listTabOf(page).click();
    const second = await startNext();
    await expect(asking(page, DATABASE)).toBeVisible();
    const repo = (await page.locator("header .location").textContent())!.trim();
    // Issue #44: a stopped refinement concludes Interrupted, with no parking and no item return.
    const interrupted: Ending = { _tag: "Interrupted", park: null, item: null };
    const ended = endNotificationTitle(ownName(repo), interrupted);
    const other = await page.context().newPage();
    await other.goto(url("twoModes"));
    await expect(other.getByText("connected", { exact: true })).toBeVisible();
    await tabOf(other, "refinement").click();
    await runTabOf(other, first).click();
    await expect(asking(other, DATABASE)).toBeVisible();
    await stopTask(other);
    await confirmEnd(other);
    await toHaveEnded(other, "Interrupted");
    await other.close();
    const shown = () => page.evaluate(() => (window as unknown as { shown: string[] }).shown);
    await expect.poll(async () => (await shown()).filter((t) => t === ended)).toHaveLength(1);
    await expect(runTabOf(page, first)).toHaveText(new RegExp(`^\\s*${endedTabName("", interrupted)}`));
    await expect(page).toHaveTitle(tabTitle(repo, { _tag: "Waiting" }));
    await runTabOf(page, first).click();
    await expect(runTabOf(page, first)).not.toHaveText(new RegExp(`^\\s*${endedTabName("", interrupted)}`));
    expect((await shown()).filter((t) => t === ended)).toHaveLength(1);
    await runTabOf(page, second).click();
    await stopTask(page);
    await confirmEnd(page);
    await toHaveEnded(page, "Interrupted");
  });

  // Issue #144: the Implementation tab's list is reachable while its run is in progress, and the run's tab returns to it.
  test("(34) with an implementation run waiting, its list is reachable and readable, and the run's tab returns to the question", async ({ page }) => {
    const id = await startFromTab(page, url("twoModes"), "implementation");
    await expect(asking(page, DATABASE)).toBeVisible();
    await listTabOf(page, "implementation").click();
    await expect(listOf(page)).toBeVisible();
    const row = listOf(page).locator("li", { hasText: "Refined item" }).first();
    await expect(row).toBeVisible();
    await expect(row.locator("button[name=start]")).toBeDisabled();
    await expect(tabOf(page, "implementation")).toHaveText(waitingTabName(TAB_TEXTS.implementation.tab));
    await runTabOf(page, id, "implementation").click();
    await expect(asking(page, DATABASE)).toBeVisible();
    await stopTask(page);
    await confirmEnd(page);
    await toHaveEnded(page, "Interrupted");
  });
});

// Issue #120: a tracker that cannot be reached is a notice in the tab, not a failure of the page.
test.describe("the tests of the noTracker server, in order", () => {
  test.describe.configure({ mode: "default" });

  test("(30) a project without a tracker: each tab says so with Try again, and the page stays usable", async ({ page }) => {
    await page.goto(url("noTracker"));
    await expect(page.getByText("connected", { exact: true })).toBeVisible();
    for (const mode of ["refinement", "implementation"] as const) {
      await tabOf(page, mode).click();
      await expect(listOf(page).getByRole("alert")).toContainText("no issue tracker is configured");
      await listOf(page).locator("button[name=retry]").click();
      await expect(listOf(page).getByRole("alert")).toContainText("no issue tracker is configured");
    }
    await expect(page.locator("header .location")).toHaveText(/^\/tmp\//);
  });
});

// Issue #147: the chain over the real server. The developer starts the first item; when its run finishes, the next
// refined item's run starts by itself in the tab, and turning the mode off during it keeps it going.
test.describe("the tests of the chain server, in order", () => {
  test.describe.configure({ mode: "default" });

  test("(31) a finished run starts the next refined item, and turning the mode off during it keeps it going", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const first = await startFromTab(page, url("chain"), "implementation");
    const control = page.getByRole("region", { name: CHAIN_SWITCH_LABEL });
    await expect(control.getByRole("status")).toContainText(/Run 2 of the chain: item #(\d+)/, { timeout: EXPECT_WAIT_MS });
    const second = /item #(\d+)/.exec((await control.getByRole("status").textContent()) ?? "")?.[1];
    expect(second).not.toBe(first);
    // Issue #229: the rail's column shows the chain's runs as one closed line, not the list, inside the column.
    const inRail = page.locator("div.rail-column").getByRole("region", { name: CHAIN_SWITCH_LABEL });
    const runsLine = inRail.locator("[data-chain-runs] button");
    await expect(runsLine).toBeVisible();
    await expect(runsLine).toHaveText("1 run ended in this chain");
    await expect(runsLine).toHaveAttribute("aria-expanded", "false");
    await expect(inRail.locator("ol.runs li")).toHaveCount(0);
    await chainWithinRail(page);
    await runsLine.click();
    await expect(inRail.locator("ol.runs li")).toHaveCount(1);
    await expect(inRail.locator("ol.runs li").first()).toContainText("Item #");
    await chainWithinRail(page);
    await expect(rail(page).getByText("Planning", { exact: true })).toBeVisible();
    await openSettings(page);
    await expect(page.locator("button[name=stop]")).toBeEnabled();
    await page.keyboard.press("Escape");
    await control.locator("label.switch").click();
    await expect(control.getByRole("status")).toContainText(`Turned off. The run of item #${second} goes on to its end`);
    await openSettings(page);
    await expect(page.locator("button[name=stop]")).toBeEnabled();
    await page.keyboard.press("Escape");
  });
});

/** Issue #229: every part of the chain's control with a box lies within the rail's column, and the control does not overflow. */
const chainWithinRail = async (page: Page) => {
  const m = await page.locator("div.rail-column").evaluate((column) => {
    const chain = column.querySelector(".chain");
    if (chain === null) return null;
    const c = column.getBoundingClientRect();
    const outside: string[] = [];
    for (const el of chain.querySelectorAll("*")) {
      const r = el.getBoundingClientRect();
      if (r.width <= 0) continue;
      if (r.left < c.left - 0.5 || r.right > c.right + 0.5) outside.push(`${el.tagName.toLowerCase()}.${[...el.classList].join(".")}: ${r.left}–${r.right} outside ${c.left}–${c.right}`);
    }
    return { scroll: chain.scrollWidth, client: chain.clientWidth, outside };
  });
  expect(m, "the chain's control is in the rail's column").not.toBe(null);
  if (m === null) return;
  expect(m.scroll, `the chain's control overflows: ${JSON.stringify(m)}`).toBeLessThanOrEqual(m.client + 0.5);
  expect(m.outside, m.outside.join("\n")).toEqual([]);
};

// Issue #196: the chain's queue over the real server. While the first run waits on its question, the developer chooses
// the queue, adds two refined items and reorders them from the list; when the run ends, the chain starts the queue's
// head, not the tracker's next refined item.
test.describe("the tests of the chainQueue server, in order", () => {
  test.describe.configure({ mode: "default" });

  test("(39) the chain starts the head of the queue composed during a run, not the tracker's next item", async ({ page }) => {
    const first = await startFromTab(page, url("chainQueue"), "implementation");
    await expect(asking(page, DATABASE)).toBeVisible();
    await listTabOf(page, "implementation").click();
    const control = page.getByRole("region", { name: CHAIN_SWITCH_LABEL });
    const queueChoice = control.getByRole("radiogroup", { name: CHAIN_SOURCE_LABEL }).getByText(CHAIN_SOURCE_TEXTS.queue, { exact: true });
    await expect(queueChoice).toBeVisible({ timeout: QUICK_WAIT_MS });
    await queueChoice.click();
    const queued = ["5", "3"];
    for (const item of queued) await listOf(page).locator(`button[name=queue-add][data-item="${item}"]`).click();
    const editor = page.getByRole("region", { name: QUEUE_HEADING });
    await expect(editor.locator("li[data-queued]")).toHaveCount(2);
    await editor.getByRole("button", { name: queueMoveUpName(`#3 Refined item 3`) }).click();
    const order = [queued[1]!, queued[0]!];
    await expect(editor.locator("li[data-queued]").first()).toHaveAttribute("data-queued", order[0]!);
    await runTabOf(page, first, "implementation").click();
    await expect(asking(page, DATABASE)).toBeVisible();
    await pane(page).locator("input[name=answer], textarea[name=answer]").fill("PostgreSQL");
    await pane(page).locator("input[name=answer], textarea[name=answer]").press("Enter");
    await expect(control.getByRole("status")).toContainText(`Run 2 of the chain: item #${order[0]}`, { timeout: EXPECT_WAIT_MS });
    await expect(control.locator("li[data-queued]")).toHaveCount(1);
    await expect(control.locator("li[data-queued]").first()).toHaveAttribute("data-queued", order[1]!);
  });
});

// Issue #249: the chain adopts a run in progress. The developer starts the first item with the switch off and turns it
// on while the run waits on its question; when the run ends, the next refined item starts by itself.
test.describe("the tests of the chainAdopt server, in order", () => {
  test.describe.configure({ mode: "default" });

  test("(41) turning the switch on during a run adopts it, and the next refined item starts after it", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const first = await startFromTab(page, url("chainAdopt"), "implementation");
    await expect(asking(page, DATABASE)).toBeVisible();
    const control = page.getByRole("region", { name: CHAIN_SWITCH_LABEL });
    // Issue #253: with the switch off and no chain the control shows the switch alone.
    await expect(control.getByRole("status")).toHaveCount(0);
    await expect(control.locator("input[name=chain-runs]")).toHaveCount(0);
    await control.locator("label.switch").click();
    await expect(control.getByRole("status")).toContainText(`Run 1 of the chain: item #${first}`);
    await pane(page).locator("input[name=answer], textarea[name=answer]").fill("PostgreSQL");
    await pane(page).locator("input[name=answer], textarea[name=answer]").press("Enter");
    await expect(control.getByRole("status")).toContainText(/Run 2 of the chain: item #(\d+)/, { timeout: EXPECT_WAIT_MS });
    const second = /Run 2 of the chain: item #(\d+)/.exec((await control.getByRole("status").textContent()) ?? "")?.[1];
    expect(second).not.toBe(first);
  });
});

// Issue #131: the preparation over the real server. The switch on the Refinement tab prepares the marked item
// unattended; its row then says its questions are prepared, and Refine shows the first question with no list-writing step.
test.describe("the tests of the prepare server, in order", () => {
  test.describe.configure({ mode: "default" });

  test("(35) a marked item is prepared, then Refine asks its first question at once", async ({ page }) => {
    await page.goto(url("prepare"));
    await expect(page.getByText("connected", { exact: true })).toBeVisible();
    await toTheList(page, "refinement");
    const control = page.getByRole("region", { name: PREPARATION_SWITCH_LABEL });
    await control.locator("label.switch").click();
    const row = listOf(page).locator("li", { hasText: "Marked item 151" });
    await expect(row).toContainText(preparedMarkText(1), { timeout: EXPECT_WAIT_MS });
    await row.locator("button[name=start]").click();
    await expect(asking(page, DATABASE)).toBeVisible();
    // Gather Requirements lists its steps, but no review cycle ran in it before the question. Bring Up to Date (issue #216)
    // runs its own check before it, so the cycle is looked for in Gather Requirements alone.
    const gather = rail(page).locator("li.entry", { has: page.getByText("Gather Requirements", { exact: true }) });
    await expect(gather).toContainText(stepLabel("formulate"));
    await expect(gather).not.toContainText(/cycle/i);
  });
});

// Issue #217: the question stays on the page while its terms are written on request, and an answer given then is the answer.
test.describe("the tests of the termsWait server, in order", () => {
  test.describe.configure({ mode: "default" });

  test("(38) Explain the terms keeps the question pane on screen, the typed text kept, and an answer then ends the wait", async ({ page }) => {
    await page.goto(url("termsWait"));
    await expect(page.getByText("connected", { exact: true })).toBeVisible();
    await toTheList(page, "refinement");
    await page.getByRole("radiogroup", { name: TERMS_CHOICE_LABEL }).getByText(TERMS_CHOICE_TEXTS.onRequest, { exact: true }).click();
    const start = listOf(page).locator("li").first().locator("button[name=start]:not([disabled])");
    await start.click();
    await expect(asking(page, DATABASE)).toBeVisible();
    const field = pane(page).locator("textarea[name=answer]");
    await field.fill("my note");
    await pane(page).getByRole("button", { name: EXPLAIN_TERMS, exact: true }).click();
    // The request waits; the question, its cards and the field stay, without Explain the terms or Help me decide.
    await expect(pane(page).getByRole("button", { name: EXPLAIN_TERMS, exact: true })).toHaveCount(0);
    await expect(asking(page, DATABASE)).toBeVisible();
    await expect(option(page, /PostgreSQL/)).toBeEnabled();
    await expect(option(page, /SQLite/)).toBeEnabled();
    await expect(pane(page).getByRole("button", { name: HELP_ME_DECIDE, exact: true })).toHaveCount(0);
    await expect(field).toHaveValue("my note");
    await expect(page.getByRole("region", { name: new RegExp(`^${YOUR_CHOICE}`) })).toHaveCount(0);
    await field.fill("");
    await option(page, /PostgreSQL/).click();
    await expect(dashboard(page).locator("[data-last-answer]")).toContainText("PostgreSQL");
    await toHaveEnded(page, "Completed");
  });
});

// Issue #139: a run's state shows in its mode's tab, seen from the other tab.
test.describe("the tests of the tabStates server, in order", () => {
  test.describe.configure({ mode: "default" });

  test("(40) a run working in Implementation shows in its tab from the Refinement tab, and the mark changes when it stops for an answer", async ({ page }) => {
    await startFromTab(page, url("tabStates"), "implementation");
    await tabOf(page, "refinement").click();
    const implementation = tabOf(page, "implementation");
    await expect(implementation).toHaveText(markedTabName(TAB_TEXTS.implementation.tab, { _tag: "Running" }));
    await expect(implementation.locator("[role=progressbar]")).toHaveCount(1);
    await expect(implementation).toHaveText(markedTabName(TAB_TEXTS.implementation.tab, { _tag: "Waiting" }));
    await expect(implementation.locator("[role=progressbar]")).toHaveCount(0);
    await implementation.click();
    await stopTask(page);
    await confirmEnd(page);
    await toHaveEnded(page, "Interrupted");
  });
});

// Issue #261 (S6): the rail lists a suite's parts before any of them runs, and marks each as it runs and ends.
test.describe("the tests of the suiteParts server, in order", () => {
  test.describe.configure({ mode: "default" });
  test("(42) the Full test suite's three parts listed not started before the first runs, then each running before passed", async ({ page }) => {
    test.setTimeout(RUN_SPEC_WHOLE_RUN_TEST_TIMEOUT_MS);
    await page.setViewportSize({ width: 1280, height: 800 });
    // W2-R1-S49-1: one statement of the Full test suite row's toggle, which the page's record and the test body both use.
    const suiteToggle = { toggles: 'nav[aria-label="Progress of the run"] li.entry > button.rail-toggle', label: FULL_SUITE_PHASE };
    await page.addInitScript((sel: { toggles: string; label: string }) => {
      const w = window as unknown as { partStates: string[][] };
      w.partStates = [];
      const record = () => {
        const toggle = [...document.querySelectorAll(sel.toggles)].find((b) => b.querySelector("[data-label]")?.textContent?.trim() === sel.label);
        const id = toggle?.getAttribute("aria-controls");
        const region = id === null || id === undefined ? null : document.getElementById(id);
        if (region === null || region.querySelector("[data-suite-parts]") === null) return;
        const states = [...region.querySelectorAll("[data-suite-part]")].map((el) => el.getAttribute("data-suite-part") ?? "");
        const last = w.partStates.at(-1);
        if (last === undefined || last.join(",") !== states.join(",")) w.partStates.push(states);
      };
      const start = () => new MutationObserver(record).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-suite-part", "aria-controls"] });
      if (document.body !== null) start();
      else document.addEventListener("DOMContentLoaded", start);
    }, suiteToggle);
    await startFromTab(page, url("suiteParts"), "implementation");
    // P3-R1-3: the run reaching its suite phase renders the rows; only then are they required inside the region.
    await expect(page.locator("[data-suite-part]")).toHaveCount(3, { timeout: WHOLE_RUN_END_MS });
    // S49: the parts are found inside the region the open Full test suite disclosure controls.
    const toggle = page.locator(suiteToggle.toggles).filter({ has: page.locator("[data-label]", { hasText: new RegExp(`^${suiteToggle.label}$`) }) });
    await expect(toggle).toHaveAttribute("aria-expanded", "true", { timeout: BRIEF_ASSERT_MS });
    const region = page.locator(`[id="${await toggle.getAttribute("aria-controls")}"]`);
    await expect(region.locator("[data-suite-part]")).toHaveCount(3, { timeout: BRIEF_ASSERT_MS });
    const seen = () => page.evaluate(() => (window as unknown as { partStates: string[][] }).partStates);
    expect((await seen())[0]).toEqual(["notStarted", "notStarted", "notStarted"]);
    for (const i of [0, 1, 2]) {
      await expect.poll(async () => (await seen()).some((states) => states[i] === "running"), { timeout: SHORT_WAIT_MS, message: `part ${i + 1} shown running` }).toBe(true);
      await expect.poll(async () => (await seen()).some((states) => states[i] === "passed"), { timeout: SHORT_WAIT_MS, message: `part ${i + 1} shown passed` }).toBe(true);
    }
    const states = await seen();
    for (const i of [0, 1, 2]) expect(states.findIndex((s) => s[i] === "running"), `part ${i + 1} running before passed`).toBeLessThan(states.findIndex((s) => s[i] === "passed"));
    expect(states.findIndex((s) => s.includes("running")), "no part running in the first list").toBeGreaterThan(0);
    await expect(region.locator("[data-suite-part]").first().locator("[data-part-counts]")).toHaveText("12 passed, 0 failed, 3 skipped");
    await expect(region.locator("[data-suite-part]").first().locator("[data-part-counts]")).toHaveText(partCountsText({ passed: 12, failed: 0, skipped: 3 }, "whole"));
    await toHaveEnded(page, "Completed", EXPECT_WAIT_MS);
  });
});

test.describe("the tests of the concurrentLimitWaits server, in order", () => {
  test.describe.configure({ mode: "default" });
  // Issue #264 (W2-R3-1): two waits of one code review overlap; the short one ends and the long one's notice and its
  // Try again now stay; the control then ends the long one, and the run completes.
  test("(43) a long wait's notice and Try again now stay through a short wait's end, and the control ends the long wait", async ({ page }) => {
    test.setTimeout(RUN_SPEC_WHOLE_RUN_TEST_TIMEOUT_MS);
    await page.setViewportSize({ width: 1280, height: 800 });
    await startFromTab(page, url("concurrentLimitWaits"), "implementation");
    const notice = page.locator("[data-long-wait-notice]");
    const endWait = page.locator('button[name="end-wait"]').first();
    await expect(notice).toBeVisible({ timeout: WHOLE_RUN_END_MS });
    await expect(endWait).toBeVisible();
    // The test's own socket to the server, opened in the page: the hello names the incarnation and the run, the replay
    // the waits announced. It returns the long wait's fields, from which the test computes its activity line.
    type Wait = { wait: number; agent: "codex"; purpose: string; fromMs: number; untilMs: number; limitType: string | null; basis: LimitWaitBasis; refusalUrl: string | null; refusals: number; firstRefusalMs: number | null; latestRefusalMs: number | null };
    type Frame = { type: string; incarnation?: string; current?: { implementation: number | null }; runs?: { id: number; events: { event: { _tag: string; event?: { _tag: string } & Partial<Wait> } }[] }[]; event?: { _tag: string; event?: { _tag: string; wait?: number } } };
    const announced = await page.evaluate(async ({ waitMs, pollMs }) => {
      const deadline = Date.now() + waitMs;
      for (;;) {
        const frames = await new Promise<Frame[]>((resolve) => {
          const ws = new WebSocket(location.origin.replace(/^http/, "ws") + "/ws");
          const got: Frame[] = [];
          ws.onmessage = (m) => {
            got.push(JSON.parse(String(m.data)) as Frame);
            if (got.some((f) => f.type === "replay")) {
              ws.close();
              resolve(got);
            }
          };
        });
        const hello = frames.find((f) => f.type === "hello")!;
        const run = hello.current!.implementation!;
        const events = frames.find((f) => f.type === "replay")!.runs!.find((r) => r.id === run)?.events ?? [];
        const waits = events.flatMap((e) => (e.event._tag === "Notified" && e.event.event?._tag === "UsageLimitWaiting" ? [e.event.event as unknown as Wait] : []));
        if (waits.length >= 2) {
          const [short, long] = [...waits].sort((a, b) => a.untilMs - b.untilMs);
          return { incarnation: hello.incarnation!, run, short: short!, long: long! };
        }
        if (Date.now() > deadline) return null;
        await new Promise((r) => setTimeout(r, pollMs));
      }
    }, { waitMs: SHORT_WAIT_MS, pollMs: PAGE_POLL_MS });
    expect(announced).not.toBe(null);
    const { incarnation, run, short, long } = announced!;
    // W3-R1-1, W3-R1-S26-1: the full dashboard's status line shows the long wait's activity line, the wait the
    // countdown, the notice and Try again now concern, whichever part announced last.
    const status = page.locator("[data-dashboard-above] [data-status]").first();
    // S51: the status computed as the page's reducer computes it for A's wait, folded from its replayed event.
    const longLine = limitWaitStatus({ ...long, waitId: long.wait, firstRefusalMs: long.firstRefusalMs ?? long.fromMs, latestRefusalMs: long.latestRefusalMs ?? long.fromMs });
    await expect(status).toHaveText(longLine);
    // The short wait is ended by the server's endWait frame (issue #215); the test keeps its socket open past the wait's
    // end event and reads the step part's next call, Codex's review, which the server holds 5 s (W4-R1-S35-1).
    const call = await page.evaluate(
      async ({ incarnation, run, wait, waitMs }) =>
        new Promise<{ callId: string; purpose: string } | string>((resolve) => {
          const ws = new WebSocket(location.origin.replace(/^http/, "ws") + "/ws");
          const deadline = setTimeout(() => (ws.close(), resolve("the step part's next call never started")), waitMs);
          let ended = false;
          ws.onmessage = (m) => {
            const f = JSON.parse(String(m.data)) as { type: string; event?: { _tag: string; event?: { _tag: string; wait?: number; agent?: string; purpose?: string; callId?: string } } };
            if (f.type === "replay") ws.send(JSON.stringify({ type: "endWait", incarnation, run, wait }));
            const e = f.type === "event" && f.event?._tag === "Notified" ? f.event.event : undefined;
            if (e?._tag === "UsageLimitWaitEnded" && e.wait === wait) ended = true;
            if (ended && e?._tag === "AgentCallStarted" && e.agent === "codex" && e.purpose === "review") {
              clearTimeout(deadline);
              ws.close();
              resolve({ callId: e.callId!, purpose: e.purpose });
            }
          };
        }),
      { incarnation, run, wait: short.wait, waitMs: SHORT_WAIT_MS },
    );
    expect(typeof call).not.toBe("string");
    const { callId, purpose } = call as { callId: string; purpose: string };
    // While that call runs, the status line is its label, as the reducer labels a call.
    await expect(status).toHaveText(`${roleName("codex")} — ${purposeLabel(purpose)}`, { timeout: BRIEF_ASSERT_MS });
    // W3-R1-S26-3: the page has shown the short wait's end once the full dashboard counts one wait still running.
    await expect(page.locator("section.dashboard[data-limit-waits]").first()).toHaveAttribute("data-limit-waits", "1");
    await expect(notice).toBeVisible();
    await expect(notice).toContainText(longWaitEndText("codex", long.limitType, long.fromMs, long.untilMs));
    await expect(endWait).toBeEnabled();
    // Only once the call's end is read does the status line return to A's status.
    const callEnded = await page.evaluate(
      async ({ callId, waitMs, pollMs }) => {
        const deadline = Date.now() + waitMs;
        for (;;) {
          const frames = await new Promise<{ type: string; runs?: { events: { event: { _tag: string; event?: { _tag: string; callId?: string } } }[] }[] }[]>((resolve) => {
            const ws = new WebSocket(location.origin.replace(/^http/, "ws") + "/ws");
            const got: { type: string }[] = [];
            ws.onmessage = (m) => {
              got.push(JSON.parse(String(m.data)) as { type: string });
              if (got.some((f) => f.type === "replay")) {
                ws.close();
                resolve(got as never);
              }
            };
          });
          const events = frames.find((f) => f.type === "replay")?.runs?.flatMap((r) => r.events) ?? [];
          if (events.some((e) => e.event._tag === "Notified" && e.event.event?._tag === "AgentCallEnded" && e.event.event.callId === callId)) return true;
          if (Date.now() > deadline) return false;
          await new Promise((r) => setTimeout(r, pollMs));
        }
      },
      { callId, waitMs: SHORT_WAIT_MS, pollMs: FAST_PAGE_POLL_MS },
    );
    expect(callEnded, "the step part's call ended").toBe(true);
    await expect(status).toHaveText(longLine);
    await endWait.click();
    await expect(notice).toHaveCount(0, { timeout: SHORT_WAIT_MS });
    await toHaveEnded(page, "Completed", WHOLE_RUN_END_MS);
  });
});

test.describe("the tests of the repeatedLimitWait server, in order", () => {
  test.describe.configure({ mode: "default" });
  // Issue #264 (W3-R1-1, S51): the plan review refused twice with the same text: after the second refusal the full
  // dashboard's status line shows the run's aggregate line, with the count and the latest try, as conversation.md does.
  test("(44) a repeated refusal's status line is the run's aggregate line, and Try again now then completes the run", async ({ page }) => {
    test.setTimeout(RUN_SPEC_WHOLE_RUN_TEST_TIMEOUT_MS);
    await page.setViewportSize({ width: 1280, height: 800 });
    await startFromTab(page, url("repeatedLimitWait"), "implementation");
    const endWait = page.locator('button[name="end-wait"]').first();
    await expect(endWait).toBeVisible({ timeout: WHOLE_RUN_END_MS });
    await endWait.click();
    type Wait = { wait: number; agent: string; limitType: string | null; untilMs: number; fromMs: number; refusals: number; firstRefusalMs: number | null; latestRefusalMs: number | null };
    const second = await page.evaluate(async ({ waitMs, pollMs }) => {
      const deadline = Date.now() + waitMs;
      for (;;) {
        const frames = await new Promise<{ type: string; current?: { implementation: number | null }; runs?: { id: number; events: { event: { _tag: string; event?: { _tag: string } } }[] }[] }[]>((resolve) => {
          const ws = new WebSocket(location.origin.replace(/^http/, "ws") + "/ws");
          const got: { type: string }[] = [];
          ws.onmessage = (m) => {
            got.push(JSON.parse(String(m.data)) as { type: string });
            if (got.some((f) => f.type === "replay")) {
              ws.close();
              resolve(got as never);
            }
          };
        });
        const run = frames.find((f) => f.type === "hello")?.current?.implementation;
        const events = frames.find((f) => f.type === "replay")?.runs?.find((r) => r.id === run)?.events ?? [];
        const waits = events.flatMap((e) => (e.event._tag === "Notified" && e.event.event?._tag === "UsageLimitWaiting" ? [e.event.event as unknown as Wait] : []));
        if (waits.length >= 2) return waits[1]!;
        if (Date.now() > deadline) return null;
        await new Promise((r) => setTimeout(r, pollMs));
      }
    }, { waitMs: EXPECT_WAIT_MS, pollMs: PAGE_POLL_MS });
    expect(second).not.toBe(null);
    const w = second!;
    expect(w.refusals).toBe(2);
    const status = page.locator("[data-dashboard-above] [data-status]").first();
    await expect(status).toHaveText(limitRefusalsLine("codex", w.limitType, w.refusals, w.firstRefusalMs!, w.latestRefusalMs!, w.untilMs), { timeout: SHORT_WAIT_MS });
    await endWait.click();
    await toHaveEnded(page, "Completed", WHOLE_RUN_END_MS);
  });
});

test.describe("the tests of the amendment server, in order", () => {
  test.describe.configure({ mode: "default" });
  // Issue #296: a run sent back with recurring corrections drafts, reviews and files an amendment of the rule that
  // failed before its ending is recorded; the page reads every event of the amendment's loop and shows its cycle.
  test("(45) a send-back's amendment is reviewed on the rail and the run ends sent back, every frame read", async ({ page }) => {
    test.setTimeout(RUN_SPEC_WHOLE_RUN_TEST_TIMEOUT_MS);
    await page.setViewportSize({ width: 1280, height: 800 });
    await startFromTab(page, url("amendment"), "implementation");
    await toHaveEnded(page, "SentBack", WHOLE_RUN_END_MS);
    // The verdict's review and the amendment's review, each converged in one cycle with no correction.
    await expect(rail(page).getByText(loopSummary(1, 0, "converged"), { exact: true })).toHaveCount(2);
    await expect(page.getByText(/could not be read|unreadable/i)).toHaveCount(0);
  });
});
