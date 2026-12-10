<script lang="ts">
  // Issue #264: the notice of a wait for a usage limit whose stated end is more than an hour away, directly under the
  // status line of the full dashboard [visibility of system status; help users recognize, diagnose, and recover from
  // errors]. It names the end and how far off it is, what ends the wait at once (credits bought at the refusal's address,
  // then the status line's Try again now, the one control, issue #215), and what Stop task does. It asks nothing and holds
  // no control of its own, since the run keeps waiting by itself (behavior 1); it asserts only those three things. An
  // outlined M3 surface, `role="note"`, the address a link opening a new tab. The element the region above the live
  // panel must reach while the notice is shown, the link or else the credits paragraph, carries `data-long-wait-reserve`;
  // that paragraph comes first, so the region reaches it soonest (the developer's answer of planning phase 5).
  import { LONG_WAIT_NOTICE_LABEL, longWaitCreditsText, longWaitEndText, longWaitStopText } from "../../../src/prompts.ts";
  import type { LongWaitNotice } from "../longWait.ts";
  type Props = { notice: LongWaitNotice };
  let { notice }: Props = $props();
  const credits = $derived(longWaitCreditsText(notice.url));
  /** The credits sentence around its address, so that the address alone is the link. */
  const parts = $derived.by((): readonly [string, string] | null => {
    if (notice.url === null) return null;
    const at = credits.indexOf(notice.url);
    return at < 0 ? null : [credits.slice(0, at), credits.slice(at + notice.url.length)];
  });
</script>

<div class="notice m3-font-body-medium" role="note" aria-label={LONG_WAIT_NOTICE_LABEL} data-long-wait-notice>
  {#if parts !== null && notice.url !== null}
    <p>{parts[0]}<a href={notice.url} target="_blank" rel="noopener noreferrer" data-long-wait-reserve>{notice.url}</a>{parts[1]}</p>
  {:else}
    <p data-long-wait-reserve>{credits}</p>
  {/if}
  <p>{longWaitEndText(notice.agent, notice.limitType, notice.fromMs, notice.untilMs)}</p>
  <p>{longWaitStopText(notice.mode)}</p>
</div>

<style>
  .notice {
    border: 1px solid var(--m3c-outline-variant);
    border-radius: 0.75rem;
    background: var(--m3c-surface-container-low);
    color: var(--m3c-on-surface);
    padding: 0.375rem 0.75rem;
    display: flex;
    flex-direction: column;
    gap: 0.125rem;
    font-size: 0.875rem;
    line-height: 1.25rem;
    letter-spacing: 0.015625rem;
    overflow-wrap: anywhere;
  }
  .notice p { margin: 0; }
  .notice a { color: var(--m3c-primary); }
</style>
