// Issue #267: a validated issue and disposition of one id with a given action and scope.
import type { IssueId, ValidatedDisposition, ValidatedIssue } from "../src/round.ts";
import type * as S from "../src/schema.ts";

export const issueWith = (scope: S.CorrectionScope | null): ValidatedIssue => ({ id: "A" as IssueId, severity: "minor", location: "S1", problem: "p", evidence: "e", workEffect: null, position: null, correctionScope: scope });
export const dispositionWith = (action: S.Disposition["action"], scope: S.CorrectionScope | null): ValidatedDisposition => ({ id: "A" as IssueId, action, rationale: "r", duplicateOf: null, reverses: null, taskDispute: false, workEffect: null, position: null, resolution: null, correctionScope: scope });

import { Result } from "effect";
import { appendRound, appendUserDecision } from "../src/issueLog.ts";
import { validateReview, validateRound } from "../src/round.ts";
import { issue, respond } from "./helpers.ts";

/** One round of a code review as a fixture: the issues it raises with their dispositions, and the self-corrections of its response. */
export type RoundSpec = Readonly<{ issues?: readonly (readonly [string, S.Disposition["action"]])[]; selfs?: readonly (readonly [string, "accepted" | "plan_error" | "rejected"])[]; user?: string }>;
/**
 * A code review's log built through appendRound and appendUserDecision from validated rounds (issue #267), every
 * issue and disposition stating `records`; `user` appends a decision of the developer on that id after the round.
 */
export const logOf = (rounds: readonly RoundSpec[], phase = 1): readonly S.LogEntry[] =>
  rounds.reduce<readonly S.LogEntry[]>((log, spec, k) => {
    const n = k + 1;
    const review = Result.getOrThrow(validateReview({ issues: (spec.issues ?? []).map(([id]) => ({ ...issue(id), [S_FIELD]: "records" })) as never }));
    const response = respond([], {
      dispositions: (spec.issues ?? []).map(([id, action]) => ({ id, action, rationale: `r ${id} ${n}`, duplicate_of: "", reverses: "", concern: "c", remedy: "m", resolution: null, task_dispute: false, [S_FIELD]: "records" })) as never,
      self_corrections: (spec.selfs ?? []).map(([id, new_action]) => ({ id, new_action, explanation: `x ${id} ${n}`, concern: "c", remedy: "m", resolution: null })) as never,
    });
    const round = Result.getOrThrow(validateRound(review, response, log, phase, n, "W"));
    const appended = appendRound(log, round, null);
    return spec.user === undefined ? appended : appendUserDecision(appended, spec.user as IssueId, "kept Claude Code's position", phase, n);
  }, []);
const S_FIELD = "correction_scope";
