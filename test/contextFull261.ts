/** Issue #268: Codex's refusal of a turn whose thread's context window is full, the halt of the run of #261 verbatim. */
export const CONTEXT_FULL_261 =
  "Error running remote compact task: Codex ran out of room in the model's context window. Start a new thread or clear earlier history before retrying. (Codex Exec exited with code 1: Reading prompt from stdin...\n2026-11-12T18:11:15.574746Z ERROR codex_core::session::turn: Failed to run pre-sampling compact)";
