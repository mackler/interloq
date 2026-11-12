// Issue #267: a validated issue and disposition of one id with a given action and scope.
import type { IssueId, ValidatedDisposition, ValidatedIssue } from "../src/round.ts";
import type * as S from "../src/schema.ts";

export const issueWith = (scope: S.CorrectionScope | null): ValidatedIssue => ({ id: "A" as IssueId, severity: "minor", location: "S1", problem: "p", evidence: "e", workEffect: null, position: null, correctionScope: scope });
export const dispositionWith = (action: S.Disposition["action"], scope: S.CorrectionScope | null): ValidatedDisposition => ({ id: "A" as IssueId, action, rationale: "r", duplicateOf: null, reverses: null, taskDispute: false, workEffect: null, position: null, resolution: null, correctionScope: scope });
