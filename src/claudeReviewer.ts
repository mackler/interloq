// The Claude Code reviewer (issue #276): review turns made by Claude Code with a model and an effort level of the
// developer's choosing, as Codex makes them. One Claude Code session per review loop, and per part of a code review,
// resumed by its later turns; every turn read-only (the "readProject" capability: Read, Grep, Glob and the structured
// output); its failures classified as Claude Code's, named by the agent claudeReviewer.

import { Effect, Ref } from "effect";
import { makeClaudePlannerWith } from "./claude.ts";
import { ClaudeCallFailed, ClaudeSessionTooLong, describe, ReviewSessionTooLong } from "./errors.ts";
import * as prompts from "./prompts.ts";
import type { ClaudeReviewerSetting } from "./schema.ts";
import type { SubjectId } from "./artifacts.ts";
import { Decider, type DeciderShape, type PlannerShape, type PlanningCapability, REVIEW_PURPOSE, type ReviewSession, type RunConfig, type Sdk, type Store, type Ui } from "./services.ts";

/**
 * The Decider of a reviewer's turn. The "readProject" permission callback denies every request without asking, so
 * nothing reaches it; were anything to, it fails with a typed error rather than asking the developer.
 */
export const decidesNothing: DeciderShape = {
  at: () => decidesNothing,
  withTask: () => decidesNothing,
  decide: () => Effect.fail(new ClaudeCallFailed({ message: prompts.REVIEWER_DECIDES_NOTHING, agent: "claudeReviewer" })),
  explain: () => Effect.fail(new ClaudeCallFailed({ message: prompts.REVIEWER_DECIDES_NOTHING, agent: "claudeReviewer" })),
};

/** One session over a fresh planner: the role sentence before every prompt; a refusal as too long after its first turn is ReviewSessionTooLong. */
const sessionOver = (planner: PlannerShape, setting: ClaudeReviewerSetting, capability: PlanningCapability): Effect.Effect<ReviewSession> =>
  Ref.make(0).pipe(
    Effect.map((answered): ReviewSession => ({
      agent: "claudeReviewer",
      model: setting.model,
      review: (prompt, schema) =>
        Effect.gen(function* () {
          const result = yield* planner.planning(`${prompts.CLAUDE_REVIEWER_ROLE}\n\n${prompt}`, schema, REVIEW_PURPOSE, capability).pipe(
            Effect.provideService(Decider, decidesNothing),
            Effect.catch((e) =>
              Effect.gen(function* () {
                switch (e._tag) {
                  case "TransportFault":
                  case "UsageLimited":
                  case "ClaudeCallFailed":
                  // A record that could not be written keeps its own typed error, which ReviewerError admits.
                  case "FileSystemError":
                  case "StateFileInvalid":
                  case "GitError":
                    return yield* Effect.fail(e);
                  case "ClaudeSessionTooLong":
                  case "PlannerSessionTooLong":
                    if ((yield* Ref.get(answered)) === 0) return yield* Effect.fail(new ClaudeSessionTooLong({ message: e.message, agent: "claudeReviewer" }));
                    return yield* Effect.fail(new ReviewSessionTooLong({ session: e._tag === "PlannerSessionTooLong" ? e.session : ((yield* planner.sessionId) ?? ""), message: e.message }));
                  default:
                    // Any other failure of Interloq's own during the call (a record's failures are handled above): the turn failed.
                    return yield* Effect.fail(new ClaudeCallFailed({ message: describe(e), agent: "claudeReviewer" }));
                }
              }),
            ),
          );
          yield* Ref.update(answered, (n) => n + 1);
          return { text: JSON.stringify(result.output ?? null), inputTokens: result.inputTokens };
        }),
    })),
  );

/**
 * The starter of the Claude Code reviewer's sessions by a loop's subject: each start a new Claude Code session. Issue
 * #296: a session of the amendment reads the installed Interloq directory beside the project ("readRules"), every
 * other subject's the project alone.
 */
export const makeClaudeReviewerSessionsFor = (setting: ClaudeReviewerSetting, rulesRoot: string | null = null): Effect.Effect<(subject: SubjectId | null) => Effect.Effect<ReviewSession>, never, Sdk | Ui | Store | RunConfig> =>
  makeClaudePlannerWith({ backgroundBoundMs: prompts.BACKGROUND_WAIT_BOUND_MS, agent: "claudeReviewer", model: setting.model, effort: setting.effort, rulesRoot }).pipe(
    Effect.map((planner) => (subject: SubjectId | null) => planner.fresh.pipe(Effect.flatMap((fresh) => sessionOver(fresh, setting, subject === "amendment" ? "readRules" : "readProject")))),
  );
/** The starter of the Claude Code reviewer's sessions of a subject other than the amendment. */
export const makeClaudeReviewerSessions = (setting: ClaudeReviewerSetting): Effect.Effect<Effect.Effect<ReviewSession>, never, Sdk | Ui | Store | RunConfig> => Effect.map(makeClaudeReviewerSessionsFor(setting), (startFor) => startFor(null));
