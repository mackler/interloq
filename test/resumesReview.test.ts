// Issue #267, W2-R2-S9-1: after a final boundary the review loop reopens its own questions to answers only where a next
// command leads to another review or response of the loop; a finish and a halt do not. Since issue #269 an amendment of
// the records, like every batch made in place, resumes review, since the next cycle reviews it.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { Brand, Schema } from "effect";
import { RoundLimitStop } from "../src/errors.ts";
import { type BesideKey, resumesReview, type ReviewCommand } from "../src/reviewState.ts";
import * as S from "../src/schema.ts";
import { questionOf, respond } from "./helpers.ts";

type Kind = ReviewCommand["kind"];
type Payload = Readonly<{ round: number; attempt: number; text: string; ids: readonly string[] }>;

/** The reference table: every kind of command, decided by whether it leads to another review or response of this loop. */
const RESUMES = {
  Say: false,
  Notify: false,
  Converse: false,
  RecordDecision: false,
  RecordFeedback: false,
  SaveReview: false,
  SaveResponse: false,
  SaveLog: false,
  SaveRound: false,
  Checkpoint: false,
  AskDecision: true,
  OpenBeside: false,
  CloseBeside: false,
  AcknowledgeDisputes: false,
  AwaitBoundary: false,
  CallReviewer: true,
  CallPlanner: true,
  CallInvestigation: true,
  CallCorrective: true,
  ApplyDecisions: true,
  Amend: true,
  // Issue #300: a batch of records alone is made without review and ends the loop.
  AmendRecords: false,
  CorrectInPlace: true,
  ObserveFile: true,
  Halt: false,
  Finish: false,
} as const satisfies Record<Kind, boolean>;

const issueIdOf = Schema.decodeUnknownSync(S.IssueId);
const besideKeyOf = Brand.nominal<BesideKey>();

/** A command of each kind, its payload complete to the extent the state machine's types admit, the generated values in the fields that vary. */
const build = (kind: Kind, p: Payload): ReviewCommand => {
  const ids = p.ids.map((id) => issueIdOf(id));
  const key = besideKeyOf(`work-review-1/1/R${p.round}/${p.text}`);
  switch (kind) {
    case "Say": return { kind, text: p.text };
    case "Notify": return { kind, event: { _tag: "LoopFinished", subject: { work: p.round }, result: "converged" } };
    case "Converse": return { kind, markdown: p.text };
    case "RecordDecision": return { kind, decision: { subject: "Work review 1", id: ids[0] ?? null, decision: p.text, phase: 1, round: p.round } };
    case "RecordFeedback": return { kind, round: p.round, text: p.text };
    case "SaveReview": return { kind, round: p.round, review: { issues: [] } };
    case "SaveResponse": return { kind, round: p.round, response: respond([], { reviewer_feedback: p.text }) };
    case "SaveLog": return { kind, log: [] };
    case "SaveRound": return { kind, record: { kind: "no_response", subject: "work-review-1", phase: 1, round: p.round, reconstructed: false, review: { issues: [] } } };
    case "Checkpoint": return { kind, point: { subject: "work-review-1", phase: 1, round: p.round, stage: "reviewed" } };
    case "AskDecision": return { kind, asks: { kind: "planner", question: questionOf({ context: "", question: p.text, options: [] }) }, id: ids[0] ?? null, options: [] };
    case "OpenBeside": return { kind, beside: { key, question: { kind: "limit", limit: p.round } } };
    case "CloseBeside": return { kind, key };
    case "AcknowledgeDisputes": return { kind, keys: [key] };
    case "AwaitBoundary": return { kind };
    case "CallReviewer": return { kind, round: p.round, unexplained: null, unverified: null, exempt: [], parts: "all", withoutReview: [] };
    case "CallPlanner": return { kind, round: p.round, investigating: ids };
    case "CallInvestigation": return { kind, round: p.round, ids, attempt: p.attempt };
    case "CallCorrective": return { kind, round: p.round, attempt: p.attempt };
    case "ApplyDecisions": return { kind };
    case "Amend": return { kind, round: p.round };
    case "AmendRecords": return { kind, round: p.round, issues: ids.map((id) => ({ id, round: p.round, scope: "records", made: null, withoutReview: false })) };
    case "CorrectInPlace": return { kind, round: p.round, issues: ids.map((id) => ({ id, round: p.round, scope: "trivial", made: null, withoutReview: false })) };
    case "ObserveFile": return { kind, stage: "response" };
    case "Halt": return { kind, error: new RoundLimitStop({ heading: p.text }) };
    case "Finish": return { kind, result: "revise" };
  }
};
const payload: fc.Arbitrary<Payload> = fc.record({ round: fc.integer({ min: 1, max: 20 }), attempt: fc.integer({ min: 1, max: 3 }), text: fc.string(), ids: fc.array(fc.string({ minLength: 1 }), { maxLength: 3 }) });
const isKind = (key: string): key is Kind => Object.hasOwn(RESUMES, key);
const kinds = Object.keys(RESUMES).filter(isKind);

test("resumesReview: a finish, a halt and a batch of records alone (issue #300) end the loop; a review, a response, an application of decisions and a batch with a trivial edit (issue #269) resume it", () => {
  const p: Payload = { round: 3, attempt: 1, text: "t", ids: ["W1-R1-S1-1"] };
  for (const kind of ["Finish", "Halt", "AmendRecords"] as const) assert.equal(resumesReview(build(kind, p)), false, kind);
  for (const kind of ["CallReviewer", "CallPlanner", "ApplyDecisions", "CorrectInPlace"] as const) assert.equal(resumesReview(build(kind, p)), true, kind);
});

test("resumesReview (property): its value is the reference table's for the command's kind, whatever its payload", () => {
  fc.assert(fc.property(fc.constantFrom(...kinds), payload, (kind, p) => resumesReview(build(kind, p)) === RESUMES[kind]), { numRuns: 500 });
});
