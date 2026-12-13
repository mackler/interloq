// Issue #270: the halt of the implementation run of #261 (plan-review/runs/2026-11-26T15-59-18-643Z-implementation-261,
// conversation.md lines 2018–2026), verbatim: a Codex turn refused for its rate limit whose CLI logged websocket 403s.
import { type CodexFailureText, exitText } from "../src/codexArgs.ts";

export const HALT_CAUSE = "exceeded retry limit, last status: 429 Too Many Requests, request id: f30f5ad6-f43a-42a7-beb0-bdcff6eb7ccc";

const websocket403 = (time: string): string =>
  `2026-11-27T${time}Z ERROR codex_api::endpoint::responses_websocket: failed to connect to websocket: HTTP error: 403 Forbidden, url: wss://chatgpt.com/backend-api/codex/responses\n`;

export const HALT_STDERR =
  "Reading prompt from stdin...\n" +
  "2026-11-27T00:13:41.481066Z ERROR codex_models_manager::manager: failed to load models cache: EOF while parsing a value at line 1 column 0\n" +
  ["00:14:01.614911", "00:14:03.908152", "00:14:04.917639", "00:14:06.144247", "00:14:07.825845", "00:14:10.266507", "00:14:14.138563"].map(websocket403).join("");

export const HALT_EXIT: string = exitText({ code: 1, signal: null }, HALT_STDERR) ?? "";

export const HALT: CodexFailureText = { kind: "recorded", cause: HALT_CAUSE, exit: HALT_EXIT };

/** The record's text after `**Halted (exit code 1):** Codex review failed: `, copied from the run's conversation.md. */
export const RECORDED_HALTED_TEXT = `exceeded retry limit, last status: 429 Too Many Requests, request id: f30f5ad6-f43a-42a7-beb0-bdcff6eb7ccc (Codex Exec exited with code 1: Reading prompt from stdin...
2026-11-27T00:13:41.481066Z ERROR codex_models_manager::manager: failed to load models cache: EOF while parsing a value at line 1 column 0
2026-11-27T00:14:01.614911Z ERROR codex_api::endpoint::responses_websocket: failed to connect to websocket: HTTP error: 403 Forbidden, url: wss://chatgpt.com/backend-api/codex/responses
2026-11-27T00:14:03.908152Z ERROR codex_api::endpoint::responses_websocket: failed to connect to websocket: HTTP error: 403 Forbidden, url: wss://chatgpt.com/backend-api/codex/responses
2026-11-27T00:14:04.917639Z ERROR codex_api::endpoint::responses_websocket: failed to connect to websocket: HTTP error: 403 Forbidden, url: wss://chatgpt.com/backend-api/codex/responses
2026-11-27T00:14:06.144247Z ERROR codex_api::endpoint::responses_websocket: failed to connect to websocket: HTTP error: 403 Forbidden, url: wss://chatgpt.com/backend-api/codex/responses
2026-11-27T00:14:07.825845Z ERROR codex_api::endpoint::responses_websocket: failed to connect to websocket: HTTP error: 403 Forbidden, url: wss://chatgpt.com/backend-api/codex/responses
2026-11-27T00:14:10.266507Z ERROR codex_api::endpoint::responses_websocket: failed to connect to websocket: HTTP error: 403 Forbidden, url: wss://chatgpt.com/backend-api/codex/responses
2026-11-27T00:14:14.138563Z ERROR codex_api::endpoint::responses_websocket: failed to connect to websocket: HTTP error: 403 Forbidden, url: wss://chatgpt.com/backend-api/codex/responses)`;

/**
 * The same text as Interloq renders it since issue #280, which changed the Codex CLI's exit text from `Codex Exec exited`
 * to `the Codex CLI exited` (`exitText` of `src/codexArgs.ts`); nothing else differs.
 */
export const HALTED_TEXT = RECORDED_HALTED_TEXT.replace("(Codex Exec exited with code 1:", "(the Codex CLI exited with code 1:");
