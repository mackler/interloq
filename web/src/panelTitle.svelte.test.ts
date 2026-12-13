// Issue #280 (S3, S17, W1-R1-2-3): the right panel is titled by the roles, and the panels' separator names them, each
// derived from ROLE_DISPLAY.
import { type Component, flushSync, mount, unmount } from "svelte";
import { afterEach, expect, test } from "vitest";
import { ROLE_DISPLAY } from "../../src/agents.ts";
import { openApp, STARTED, stamp } from "./appHarness.ts";

let mounted: ReturnType<typeof mount>[] = [];
const show = <P extends Record<string, any>>(component: Component<P>, props: P): HTMLElement => {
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
});
const roles = `${ROLE_DISPLAY.implementer.name} and ${ROLE_DISPLAY.reviewer.name}`;
const atWidth = async <A>(innerWidth: number, body: () => Promise<A>): Promise<A> => {
  const width = window.innerWidth;
  Object.defineProperty(window, "innerWidth", { configurable: true, value: innerWidth });
  try {
    return await body();
  } finally {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  }
};

test("the right panel's title names the implementer and the reviewer", async () => {
  const { root, ws } = await openApp(show);
  ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([STARTED]) }] });
  expect(root.querySelector('[data-panel="right"]')?.getAttribute("aria-label")).toBe(roles);
});

test("the panels' separator names the roles in its name and value", async () => {
  await atWidth(1280, async () => {
    const { root, ws } = await openApp(show);
    ws.receive({ type: "replay", ui: [], runs: [{ id: 1, events: stamp([STARTED]) }] });
    const panels = root.querySelector('[data-column-resize="panels"]');
    expect(panels?.getAttribute("aria-label")).toBe(`Width of “You and Interloq” beside “${roles}”`);
    expect(panels?.getAttribute("aria-valuetext")).toBe(`You and Interloq 50 %, ${roles} 50 %`);
  });
});
