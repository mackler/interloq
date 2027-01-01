// Code review 1 of issue #309: a reference of withDecisions of src/reviewState.ts, written from the rule appendUserDecision
// of src/issueLog.ts states: each decision that names an issue supersedes every earlier entry of that id, whatever its
// phase, and appends a user entry with the decision's own phase and round, its problem the id's latest earlier entry's.
import type { DecisionEvent } from "../src/reviewState.ts";
import type { LogEntry } from "../src/schema.ts";

export const decisionsReference = (entries: readonly LogEntry[], decisions: readonly DecisionEvent[]): readonly LogEntry[] => {
  let out: LogEntry[] = [...entries];
  for (const d of decisions) {
    if (d.id === null) continue;
    const id = d.id;
    const earlier = [...out].reverse().find((e) => e.id === id);
    out = out.map((e) => (e.id === id ? { ...e, superseded: true } : e));
    out.push({ id, phase: d.phase, round: d.round, source: "user", problem: earlier?.problem ?? "", action: "decided_by_user", rationale: d.decision, superseded: false });
  }
  return out;
};
