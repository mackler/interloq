// Issue #266: the texts of the Codex CLI in the DNS outage of 10 Nov 2026, verbatim from the conversation.md of the
// implementation run of #261 (plan-review/runs/2026-11-09T20-48-42-223Z-implementation-261, line 24001 onward).

/** The recorded cause of every failed Codex turn of the DNS outage of 10 Nov 2026 (run of #261). */
export const OBSERVED_CAUSE = "Error running remote compact task: Connection failed: error sending request";
/** The CLI's stderr line of that outage. */
export const OBSERVED_STDERR = "2026-11-10T14:04:34.939959Z ERROR codex_api::endpoint::responses_websocket: failed to connect to websocket: IO error: failed to lookup address information: Try again, url: wss://chatgpt.com/backend-api/codex/responses";
