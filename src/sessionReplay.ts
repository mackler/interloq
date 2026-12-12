// How a Claude Code request is made again in a new session after Claude Code refused its session as too long (pure; issue #285).
import { freshSessionPrompt, type ReplayedExchange } from "./prompts.ts";

/** One request of the refused session and its reply, as recorded (`serializeReply` of `src/records.ts`). */
export type Exchange = ReplayedExchange;

/**
 * How the current request is carried by a new session: `Halts`, nothing can carry it and a refusal halts;
 * `Unchanged`, its prompt is self-contained; `After`, the context, then each earlier exchange of the chain, then the request.
 */
export type Replay =
  | Readonly<{ _tag: "Halts" }>
  | Readonly<{ _tag: "Unchanged" }>
  | Readonly<{ _tag: "After"; context: string | null; exchanges: readonly Exchange[] }>;

export const HALTS: Replay = { _tag: "Halts" };
export const UNCHANGED: Replay = { _tag: "Unchanged" };
export const after = (context: string | null): Replay => ({ _tag: "After", context, exchanges: [] });

/** The prompt a new session is given for the request, or null where nothing can carry it. */
export const freshPromptOf = (replay: Replay, prompt: string): string | null => {
  switch (replay._tag) {
    case "Halts":
      return null;
    case "Unchanged":
      return prompt;
    case "After":
      return freshSessionPrompt(replay.context, replay.exchanges, prompt);
  }
};

/** The Replay of the next request in the same session, after this request and its reply. */
export const afterReply = (replay: Replay, prompt: string, reply: string): Replay => {
  switch (replay._tag) {
    case "Halts":
      return replay;
    case "Unchanged":
      return { _tag: "After", context: null, exchanges: [{ prompt, reply }] };
    case "After":
      return { _tag: "After", context: replay.context, exchanges: [...replay.exchanges, { prompt, reply }] };
  }
};
