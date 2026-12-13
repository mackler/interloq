// Issue #280 (S17, W1-R1-2-3): the harness that mounts the page's App over a run in jsdom, shared by the component tests.
// Not a test file: Vitest does not run it, and check:web type-checks it.
import { flushSync } from "svelte";
import { vi } from "vitest";
import { PREPARATION_VIEW_OFF } from "../../src/preparationSwitch.ts";
import { helloChain } from "./testChain.ts";

/** A WebSocket the page opens in jsdom: it records what the page sends, and a test delivers the server's frames. */
export class FakeWebSocket {
  static last: FakeWebSocket | null = null;
  static all: FakeWebSocket[] = [];
  sent: string[] = [];
  onopen: ((e: unknown) => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: ((e: unknown) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  constructor(_url: string) {
    FakeWebSocket.last = this;
    FakeWebSocket.all.push(this);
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
  receiveRaw(text: string) {
    this.onmessage?.({ data: text });
    flushSync();
  }
}

/** A refinement run's Started event, and every event of a run stamped with one publication time. */
export const STARTED = { _tag: "Started", project: "/p", location: "/p", task: "t", mode: "refinement", item: { id: "11", title: "t" } };
export const TIME = "2026-09-27T14:00:00.000Z";
export const stamp = (events: readonly unknown[]) => events.map((event) => ({ time: TIME, event }));

/** The mount function a test file gives, which tracks the component for its own cleanup. */
export type Show = (component: any, props: Record<string, any>) => HTMLElement;

/** The App mounted with the fake socket, after a hello naming refinement run 1 in progress. */
export const openApp = async (show: Show): Promise<{ root: HTMLElement; ws: FakeWebSocket }> => {
  vi.stubGlobal("WebSocket", FakeWebSocket);
  const { default: App } = await import("./components/App.svelte");
  const root = show(App, {});
  const ws = FakeWebSocket.last!;
  ws.receive({ type: "hello", preparation: PREPARATION_VIEW_OFF, chain: helloChain, location: "/p", current: { refinement: [1], implementation: null }, incarnation: "a" });
  return { root, ws };
};

/**
 * Runs `body` with the window `innerWidth` wide, restoring the width and removing the stored column widths after it, so
 * a test of the run's separators starts from the defaults (issue #204).
 */
export const atWidth = async <A>(innerWidth: number, body: () => Promise<A>): Promise<A> => {
  const width = window.innerWidth;
  Object.defineProperty(window, "innerWidth", { configurable: true, value: innerWidth });
  try {
    return await body();
  } finally {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    localStorage.removeItem("interloq.columns");
  }
};
