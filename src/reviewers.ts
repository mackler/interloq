// The Reviewer a run's configuration chooses (issue #276): Codex, as before, or the Claude Code reviewer, and the
// fallback reviewer that finishes a check or review Codex declines for a limit (requirements Q1).

import { Effect, Layer } from "effect";
import { makeClaudeReviewerSessionsFor } from "./claudeReviewer.ts";
import { makeCodexReviewer } from "./codex.ts";
import { Reviewer, type ReviewerShape, RunConfig, type Sdk, type Store, type Ui } from "./services.ts";

/** Issue #296: `rulesRoot`, the installed Interloq directory a Claude Code reviewer's sessions of the amendment read. */
export const makeReviewerWith = (rulesRoot: string | null): Effect.Effect<ReviewerShape, never, Sdk | Store | Ui | RunConfig> =>
  Effect.gen(function* () {
    const config = yield* RunConfig;
    const fallbackFor = config.fallbackReviewer === null ? null : yield* makeClaudeReviewerSessionsFor(config.fallbackReviewer, rulesRoot);
    const fallback = fallbackFor === null ? null : fallbackFor(null);
    if (config.reviewer.agent === "claude") {
      const startFor = yield* makeClaudeReviewerSessionsFor(config.reviewer, rulesRoot);
      return { startPhase: startFor(null), startFor, fallback: null, fallbackFor: null };
    }
    const codex = yield* makeCodexReviewer;
    return { startPhase: codex.startPhase, fallback, fallbackFor };
  });
export const makeReviewer: Effect.Effect<ReviewerShape, never, Sdk | Store | Ui | RunConfig> = makeReviewerWith(null);

export const reviewerLayer: Layer.Layer<Reviewer, never, Sdk | Store | Ui | RunConfig> = Layer.effect(Reviewer, makeReviewer);
export const reviewerLayerWith = (rulesRoot: string | null): Layer.Layer<Reviewer, never, Sdk | Store | Ui | RunConfig> => Layer.effect(Reviewer, makeReviewerWith(rulesRoot));
