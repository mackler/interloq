// The Reviewer a run's configuration chooses (issue #276): Codex, as before, or the Claude Code reviewer, and the
// fallback reviewer that finishes a check or review Codex declines for a limit (requirements Q1).

import { Effect, Layer } from "effect";
import { makeClaudeReviewerSessions } from "./claudeReviewer.ts";
import { makeCodexReviewer } from "./codex.ts";
import { Reviewer, type ReviewerShape, RunConfig, type Sdk, type Store, type Ui } from "./services.ts";

export const makeReviewer: Effect.Effect<ReviewerShape, never, Sdk | Store | Ui | RunConfig> = Effect.gen(function* () {
  const config = yield* RunConfig;
  const fallback = config.fallbackReviewer === null ? null : yield* makeClaudeReviewerSessions(config.fallbackReviewer);
  if (config.reviewer.agent === "claude") return { startPhase: yield* makeClaudeReviewerSessions(config.reviewer), fallback: null };
  const codex = yield* makeCodexReviewer;
  return { startPhase: codex.startPhase, fallback };
});

export const reviewerLayer: Layer.Layer<Reviewer, never, Sdk | Store | Ui | RunConfig> = Layer.effect(Reviewer, makeReviewer);
