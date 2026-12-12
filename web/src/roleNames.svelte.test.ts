// Issue #280: the page names who acted by role, the implementer and the reviewer, never an agent: a message's author,
// the status line and the dashboard's label and headings over the implementer's latest message.
import { afterEach, describe, expect, test } from "vitest";
import { type Component, flushSync, mount, unmount } from "svelte";
import { AGENTS, ROLE_DISPLAY, roleName, roleOf, type Agent } from "../../src/agents.ts";
import * as prompts from "../../src/prompts.ts";
import { PREPARATION_VIEW_OFF } from "../../src/preparationSwitch.ts";
import type { RunEvent, ServerMessage } from "../../src/protocol.ts";
import type { UiEvent } from "../../src/uiEvents.ts";
import { helloChain } from "./testChain.ts";
import { initialState, reduce, shownRun, type RunView } from "./state.ts";
import MessageView from "./components/Message.svelte";
import StatusLine from "./components/StatusLine.svelte";
import Dashboard from "./components/Dashboard.svelte";

const mounted: ReturnType<typeof mount>[] = [];
afterEach(() => {
  for (const m of mounted.splice(0)) unmount(m);
  document.body.innerHTML = "";
});
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const show = <P extends Record<string, any>>(component: Component<P>, props: P): HTMLElement => {
  const target = document.createElement("div");
  document.body.appendChild(target);
  mounted.push(mount(component, { target, props }));
  flushSync();
  return target;
};

const started: RunEvent = { _tag: "Started", project: "/p", location: "/p", task: "the task", mode: "implementation", item: { id: "1", title: "the task" } };
const notified = (event: UiEvent): RunEvent => ({ _tag: "Notified", event });
const runOf = (events: readonly RunEvent[]): RunView => {
  const frames: ServerMessage[] = [
    { type: "hello", preparation: PREPARATION_VIEW_OFF, chain: helloChain, location: "/p", current: { refinement: [], implementation: 1 }, incarnation: "a" },
    { type: "replay", ui: [], runs: [] },
    ...events.map((event, seq): ServerMessage => ({ type: "event", run: 1, seq, time: new Date(Date.UTC(2026, 11, 12, 14, 0, seq)).toISOString(), event })),
  ];
  const run = shownRun(frames.reduce(reduce, initialState), "implementation").run;
  if (run === null) throw new Error("no run");
  return run;
};
const bare = /\b(codex|claude)\b/i;
const statusText = (run: RunView): string => (run.dashboard.status._tag === "Idle" ? "" : run.dashboard.status.text);

describe("the right panel's messages are by a role", () => {
  test("a review is by the reviewer and a response by the implementer", () => {
    const review = { issues: [{ id: "A", severity: "major" as const, location: "l", problem: "p", evidence: "e", concern: "c", remedy: "r" }] };
    const response = { dispositions: [{ id: "A", action: "accepted" as const, rationale: "r", duplicate_of: "", reverses: "", concern: "c", remedy: "r", resolution: null }], self_corrections: [], reviewer_feedback: "", questions_for_user: [] };
    const run = runOf([started, notified({ _tag: "ReviewReceived", subject: { plan: 1 }, round: 1, review, counted: 1 }), notified({ _tag: "ResponseReceived", subject: { plan: 1 }, round: 1, response })]);
    expect(run.right.map((m) => m.author)).toEqual(["reviewer", "implementer"]);
    for (const [message, role] of [[run.right[0], "reviewer"], [run.right[1], "implementer"]] as const) {
      const root = show(MessageView, { message });
      const header = root.querySelector("header")?.textContent ?? "";
      expect(header.startsWith(ROLE_DISPLAY[role].name)).toBe(true);
      expect(header).not.toMatch(bare);
      expect(root.querySelector("article")?.getAttribute("data-author")).toBe(role);
    }
  });
});

describe("the status line names the role of the agent that works", () => {
  const purposeOf = (agent: Agent) => (roleOf(agent) === "reviewer" ? "review" : "planning") as "review" | "planning";
  test.each(AGENTS.map((a) => [a]))("a call of %s", (agent) => {
    const purpose = purposeOf(agent);
    const run = runOf([started, notified({ _tag: "AgentCallStarted", agent, purpose, callId: `${agent}-1` })]);
    expect(statusText(run)).toBe(`${roleName(agent)} — ${prompts.purposeLabel(purpose)}`);
    for (const compact of [false, true]) {
      const text = show(StatusLine, { status: run.dashboard.status, compact }).textContent ?? "";
      expect(text).toContain(`${roleName(agent)} — `);
      expect(text).not.toMatch(bare);
    }
  });

  test.each(AGENTS.map((a) => [a]))("a usage-limit wait and a transport retry of %s", (agent) => {
    const purpose = purposeOf(agent);
    const waiting = runOf([started, notified({ _tag: "UsageLimitWaiting", wait: 1, agent, purpose, limitType: null, basis: { kind: "reset", assumedZone: null }, fromMs: 0, untilMs: 60_000, refusalUrl: null, refusals: 1, firstRefusalMs: null, latestRefusalMs: null })]);
    expect(statusText(waiting).startsWith(`${roleName(agent)} — `)).toBe(true);
    const retrying = runOf([started, notified({ _tag: "TransportRetrying", wait: 1, agent, purpose, attempt: 1, of: 3, delaySeconds: 5, fault: "stream disconnected", fromMs: 0, untilMs: 5000 })]);
    expect(statusText(retrying)).toBe(`${roleName(agent)} — connection lost, retry 1 of 3 (stream disconnected)`);
    expect(statusText(retrying)).not.toMatch(bare);
  });
});

describe("the dashboard names the implementer over its latest message", () => {
  test("its label and the plan's heading and body name the implementer", () => {
    const run = runOf([started, notified({ _tag: "PlanWritten", phase: 1, revised: false })]);
    const root = show(Dashboard, { run, answersOpen: false, compact: false, onAnswers: () => {} });
    const header = root.querySelector("[data-claude] header")?.textContent ?? "";
    expect(header.startsWith(ROLE_DISPLAY.implementer.name)).toBe(true);
    expect(header).not.toMatch(bare);
    const body = root.querySelector("[data-claude]")?.textContent ?? "";
    expect(body).toMatch(new RegExp(ROLE_DISPLAY.implementer.phrase, "i"));
    expect(body).not.toMatch(bare);
  });

  test("the summary's heading names the implementer", () => {
    expect(prompts.SUMMARY_PROPOSED_HEADING).toContain(ROLE_DISPLAY.implementer.phrase);
    expect(prompts.SUMMARY_PROPOSED_HEADING).not.toMatch(bare);
  });
});
