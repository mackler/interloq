// Issue #280: the page names who acted by role, the implementer and the reviewer, never an agent: a message's author,
// the status line and the dashboard's label and headings over the implementer's latest message.
import { afterEach, describe, expect, test } from "vitest";
import { type Component, flushSync, mount, unmount } from "svelte";
import { AGENTS, ROLE_DISPLAY, roleName, roleOf, type Agent } from "../../src/agents.ts";
import * as prompts from "../../src/prompts.ts";
import { PREPARATION_VIEW_OFF } from "../../src/preparationSwitch.ts";
import type { RunEvent, ServerMessage } from "../../src/protocol.ts";
import type { UiEvent } from "../../src/uiEvents.ts";
import { subjectHeading } from "../../src/render.ts";
import { helloChain } from "./testChain.ts";
import { initialState, reduce, shownRun, type Message, type RunView } from "./state.ts";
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

const purposeOf = (agent: Agent) => (roleOf(agent) === "reviewer" ? "review" : "planning") as "review" | "planning";
const waitingRun = (agent: Agent): RunView =>
  runOf([started, notified({ _tag: "UsageLimitWaiting", wait: 1, agent, purpose: purposeOf(agent), limitType: null, basis: { kind: "reset", assumedZone: null }, fromMs: 0, untilMs: 60_000, refusalUrl: null, refusals: 1, firstRefusalMs: null, latestRefusalMs: null })]);
const retryingRun = (agent: Agent): RunView =>
  runOf([started, notified({ _tag: "TransportRetrying", wait: 1, agent, purpose: purposeOf(agent), attempt: 1, of: 3, delaySeconds: 5, fault: "stream disconnected", fromMs: 0, untilMs: 5000 })]);

describe("the status line names the role of the agent that works", () => {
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
});

describe("the rendered status line names the role of a wait's agent (S17, W1-R1-2-4)", () => {
  test.each(AGENTS.map((a) => [a]))("a usage-limit wait and a transport retry of %s, full and compact", (agent) => {
    for (const run of [waitingRun(agent), retryingRun(agent)])
      for (const compact of [false, true]) {
        const root = show(StatusLine, { status: run.dashboard.status, compact });
        const text = (root.querySelector("[data-status]")?.textContent ?? root.textContent ?? "").trim();
        expect(text.startsWith(roleName(agent))).toBe(true);
        expect(root.textContent ?? "").not.toMatch(bare);
      }
  });
});

describe("the dashboard names the implementer over its latest message", () => {
  // S17 (W1-R1-2-4): the plan's heading and its body, each element's own text, name the implementer.
  test("the plan's heading and its body each name the implementer, in their own elements", () => {
    const run = runOf([started, notified({ _tag: "PlanWritten", phase: 1, revised: false })]);
    const root = show(Dashboard, { run, answersOpen: false, compact: false, onAnswers: () => {} });
    const header = root.querySelector("[data-claude] header")?.textContent ?? "";
    const prefix = `${prompts.DASHBOARD_IMPLEMENTER_LABEL} · `;
    expect(header.startsWith(prefix)).toBe(true);
    const heading = header.slice(prefix.length);
    const phrase = ROLE_DISPLAY.implementer.phrase;
    expect(heading).not.toBe("");
    expect(heading).toBe(prompts.planWrittenHeading("Planning"));
    expect(heading.startsWith(phrase.charAt(0).toUpperCase() + phrase.slice(1))).toBe(true);
    expect(heading).not.toMatch(bare);
    const body = root.querySelector("[data-claude] .markdown")?.textContent ?? "";
    expect(body).toMatch(new RegExp(`${ROLE_DISPLAY.implementer.name}|${ROLE_DISPLAY.implementer.phrase}`, "i"));
    expect(body).not.toMatch(bare);
  });


  // S17 (W1-R1-2-4): a clarification turn with a summary, rendered through the reducer and the dashboard.
  test("a clarification turn's rendered summary heading names the implementer", () => {
    const run = runOf([started, notified({ _tag: "ClarificationTurn", heading: "You Decide", message: "Here is the summary.", summary: "Q1: A", answered: 1, total: 1 })]);
    const root = show(Dashboard, { run, answersOpen: false, compact: false, onAnswers: () => {} });
    const strong = [...root.querySelectorAll("[data-claude] .markdown strong")].map((e) => e.textContent ?? "");
    const heading = strong.find((t) => t.includes(ROLE_DISPLAY.implementer.phrase));
    expect(heading).toBeDefined();
    const region = root.querySelector("[data-claude]")?.textContent ?? "";
    expect(region).not.toMatch(bare);
  });
});

// Code review 3 (S28): a message's header keeps the space before its separator. Svelte drops the whitespace that opens
// an `{#if}` block, so the separator is written inside a text expression.
describe("header separator", () => {
  const heading = "Plan review, cycle 1";
  test.each(["implementer", "reviewer"] as const)("a message of the %s keeps its space before the separator", (role) => {
    const message: Message = { key: "m1", author: role, heading, body: "b", format: "markdown", time: "2026-12-12T14:00:00.000Z", showTime: true, band: null };
    const header = show(MessageView, { message }).querySelector("header")?.textContent ?? "";
    const want = `${ROLE_DISPLAY[role].name} · ${heading}`;
    expect(header.slice(0, want.length)).toBe(want);
  });

  const review = { issues: [{ id: "A", severity: "major" as const, location: "l", problem: "p", evidence: "e", concern: "c", remedy: "r" }] };
  const response = { dispositions: [{ id: "A", action: "accepted" as const, rationale: "r", duplicate_of: "", reverses: "", concern: "c", remedy: "r", resolution: null }], self_corrections: [], reviewer_feedback: "", questions_for_user: [] };
  const events: readonly RunEvent[] = [started, notified({ _tag: "ReviewReceived", subject: { plan: 1 }, round: 1, review, counted: 1 }), notified({ _tag: "ResponseReceived", subject: { plan: 1 }, round: 1, response })];
  const replayedRun = (): RunView => {
    const frames: ServerMessage[] = [
      { type: "hello", preparation: PREPARATION_VIEW_OFF, chain: helloChain, location: "/p", current: { refinement: [], implementation: 1 }, incarnation: "a" },
      { type: "replay", ui: [], runs: [{ id: 1, events: events.map((event, seq) => ({ time: new Date(Date.UTC(2026, 11, 12, 14, 0, seq)).toISOString(), event })) }] },
    ];
    const run = shownRun(frames.reduce(reduce, initialState), "implementation").run;
    if (run === null) throw new Error("no run");
    return run;
  };
  test.each([["live", () => runOf(events)], ["replayed", replayedRun]] as const)("a review and its response, %s", (_, build) => {
    const expected = prompts.cycleHeading(subjectHeading({ plan: 1 }), 1);
    const run = build();
    const headers = run.right.map((message) => show(MessageView, { message }).querySelector("header")?.textContent ?? "");
    const reviewer = `${ROLE_DISPLAY.reviewer.name} · ${expected}`;
    const implementer = `${ROLE_DISPLAY.implementer.name} · ${expected}`;
    expect(headers[0]?.slice(0, reviewer.length)).toBe(reviewer);
    expect(headers[1]?.slice(0, implementer.length)).toBe(implementer);
  });

  // A regression test of the dashboard's header, whose separator was already written inside an expression.
  test("the dashboard's clarification turn keeps its space before the separator", () => {
    const run = runOf([started, notified({ _tag: "ClarificationTurn", heading: "You Decide", message: "Hello.", summary: null, answered: 0, total: 1 })]);
    const root = show(Dashboard, { run, answersOpen: false, compact: false, onAnswers: () => {} });
    const want = `${prompts.DASHBOARD_IMPLEMENTER_LABEL} · You Decide`;
    expect((root.querySelector("[data-claude] header")?.textContent ?? "").slice(0, want.length)).toBe(want);
  });
});
