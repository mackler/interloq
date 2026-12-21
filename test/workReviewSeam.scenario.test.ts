// Issue #269: the seam between the procedure and the page. A code review that raises an issue notifies ReviewReceived
// with its review as S.WorkReview decoded it (issue #267), each issue carrying work_effect and correction_scope; every
// such event, wrapped as the server's frame and serialized as the server sends it, decodes in the page, live and in a
// replay, keeping its issue's id and correction_scope.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Result } from "effect";
import { program } from "../src/program.ts";
import { decodeServer } from "../src/protocol.ts";
import * as S from "../src/schema.ts";
import type { SuiteResult } from "../src/suite.ts";
import type { UiEvent } from "../src/uiEvents.ts";
import { fakeTrackerOf, finished, issue, respond, scriptedItem, scriptedStart, tempRepo, testWiring } from "./helpers.ts";

const passed: SuiteResult = { _tag: "Passed", output: "all passed\n", ms: 1 };
const T = "2026-11-28T09:00:00.000Z";
const empty = () => ({ issues: [] });

test("every ReviewReceived a code review notifies decodes in the page, live and in a replay", async () => {
  const id = "W1-R1-1-1";
  const { wiring, probe } = testWiring(tempRepo(), {
    tracker: fakeTrackerOf([scriptedItem]),
    config: { suiteCommand: "script/test --all" },
    suite: [passed, passed],
    execs: [finished, finished],
    execScripts: [{ reports: [["S1", "started"], ["S1", "done"]] }, {}],
    steps: [
      { output: { questions_for_user: [] }, plan: "v1" },
      { output: respond([], { dispositions: [{ id, action: "accepted", rationale: "right", duplicate_of: "", reverses: "" }] as never }) },
      { output: { questions_for_user: [] } },
    ],
    reviews: Array.from({ length: 5 }, empty),
    partReviews: { "stage-1": [{ issues: [{ ...issue(id), location: "S1" }] }, empty(), empty()] },
  });
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project, "implementation"), wiring)));
  assert.equal(code, 0);
  const received = probe.ui.notified.filter((e): e is Extract<UiEvent, { _tag: "ReviewReceived" }> => e._tag === "ReviewReceived" && typeof e.subject === "object" && "work" in e.subject);
  assert.ok(received.some((e) => e.review.issues.length > 0), "a code review raised an issue");
  const frames = received.map((event, seq) => ({ type: "event", run: 1, seq, time: T, event: { _tag: "Notified", event } }));
  for (const frame of frames) {
    const decoded = decodeServer(JSON.stringify(frame));
    assert.ok(Result.isSuccess(decoded), Result.isFailure(decoded) ? decoded.failure : "");
    const message = decoded.success;
    assert.ok(message.type === "event" && message.event._tag === "Notified" && message.event.event._tag === "ReviewReceived");
    const decodedIssues = message.event.event.review.issues as readonly Record<string, unknown>[];
    frame.event.event.review.issues.forEach((sent, k) => {
      const got = decodedIssues[k] ?? {};
      assert.equal(got.id, sent.id);
      assert.equal(got[S.CORRECTION_SCOPE_FIELD], (sent as Record<string, unknown>)[S.CORRECTION_SCOPE_FIELD]);
    });
  }
  const replay = { type: "replay", runs: [{ id: 1, events: frames.map((f) => ({ time: T, event: f.event })) }], ui: [] };
  const decodedReplay = decodeServer(JSON.stringify(replay));
  assert.ok(Result.isSuccess(decodedReplay), Result.isFailure(decodedReplay) ? decodedReplay.failure : "");
});

// Issue #273 (Q3): the batch a code review makes without review reaches the page's rail: its CorrectionsBatched, with
// every event of the run, crosses the server's frame, decodes in the page, folds into the code review's group, and the
// rail's line built from it is the line of the batch the state machine computed.
import { batchOf, batchRailLine } from "../src/prompts.ts";
import { emptyRun, foldEvent } from "../web/src/state.ts";
import type { IssueId } from "../src/round.ts";

test("a batch made without review crosses the protocol and the page's reducer to the rail's line", async () => {
  const id = "W1-R1-1-1";
  const { wiring, probe } = testWiring(tempRepo(), {
    tracker: fakeTrackerOf([scriptedItem]),
    config: { suiteCommand: "script/test --all" },
    suite: [passed, passed],
    execs: [finished, finished],
    execScripts: [{ reports: [["S1", "started"], ["S1", "done"]] }, {}],
    steps: [
      { output: { questions_for_user: [] }, plan: "v1" },
      { output: respond([], { dispositions: [{ id, action: "accepted", rationale: "right", duplicate_of: "", reverses: "", [S.CORRECTION_SCOPE_FIELD]: "records" }] as never }) },
      { output: { amendments: [{ id, text: "listed" }] } },
    ],
    reviews: Array.from({ length: 4 }, empty),
    partReviews: { "stage-1": [{ issues: [{ ...issue(id), location: "S1", [S.CORRECTION_SCOPE_FIELD]: "records", [S.WORK_EFFECT_FIELD]: { kind: "none" } } as never] }] },
  });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project, "implementation"), wiring))), 0);
  const expected = batchOf(1, [{ id: id as IssueId, round: 1, scope: "records", made: null, withoutReview: true }]);
  const emitted = probe.ui.notified.filter((e) => e._tag === "CorrectionsBatched");
  assert.deepEqual(emitted, [{ _tag: "CorrectionsBatched", subject: { work: 1 }, ...expected, outcomeFollows: true }]);
  const started = { _tag: "Started", task: "t", project: "/p", location: "/p", mode: "implementation", item: { id: "1", title: "t" } };
  const replay = { type: "replay", runs: [{ id: 1, events: [{ time: T, event: started }, ...probe.ui.notified.map((event) => ({ time: T, event: { _tag: "Notified", event } }))] }], ui: [] };
  const decoded = decodeServer(JSON.stringify(replay));
  assert.ok(Result.isSuccess(decoded), Result.isFailure(decoded) ? decoded.failure : "");
  assert.ok(decoded.success.type === "replay");
  const run = decoded.success.runs[0]!.events.reduce(foldEvent, emptyRun(1));
  const batches = run.timeline.flatMap((e) => e.groups).flatMap((g) => g.batches);
  assert.equal(batches.length, 1);
  // W2-R2-1: the batch, made wholly without review, needs no review and is shown so.
  assert.equal(batchRailLine(batches[0]!), batchRailLine({ _tag: "Made", batch: expected, outcome: { round: 1, made: [id], notMade: [] }, review: "none" }));
});
