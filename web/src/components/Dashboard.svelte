<script lang="ts">
  // The "You and Interloq" panel as a dashboard (issue #22, the developer's decision of 11 Oct 2026): every piece of
  // information has a fixed place and is replaced in place, rather than arriving as another message at the bottom
  // [visibility of system status; aesthetic and minimalist design]. Top to bottom: the header, the run's item; the
  // agents' models in small type; the status line, prominent; the clarification's help while it lasts, since it says how to
  // answer; Claude Code's latest message and the last answered question, each on a surface of its own and labeled, so
  // that Claude Code's information and the developer's are separated rather than interleaved [match between the system
  // and the real world]; and the heading of every answer, closed until opened, its open state the run's shared state, so
  // that every earlier answer stays reachable [recognition rather than recall; user control and freedom]. A region
  // without content is absent. `compact` renders the compact status line and the heading of every answer alone, for
  // the column under a question, under a name of its own, since it is not the whole panel. The live panel (issue #49)
  // stands at the bottom of the full form always, and in the compact form only while a process runs, taking no room
  // otherwise (issue #200, requirements Q2). Issue #86 (requirements Q1 and G-R1-1): in the full form, the closed heading
  // of the document under review, named by its document, after the last answer and before the heading of every answer,
  // showing only its latest version; in the compact form, the same heading with a decision's draft analysis, only while
  // that decision is being prepared. Its open state is the run's shared state, as the answers' heading is.
  import { render } from "../markdown.ts";
  import { allAnswersHeading, documentLabel, DASHBOARD_IMPLEMENTER_LABEL, DASHBOARD_COMPACT_NAME, itemHeadline, LAST_ANSWER_LABEL, runningNoteLead, YOU_LABEL } from "../../../src/prompts.ts";
  import { type AnsweredEntry, lastAnswer, type RunView, shownDraft, shownLimitWait } from "../state.ts";
  import ReviewedDocument from "./ReviewedDocument.svelte";
  import type { SubjectId } from "../../../src/artifacts.ts";
  import type { ShownDocument } from "../../../src/reviewedDocument.ts";
  import AnsweredQuestion from "./AnsweredQuestion.svelte";
  import Disclosure from "./Disclosure.svelte";
  import StatusLine from "./StatusLine.svelte";
  import LongWaitNotice from "./LongWaitNotice.svelte";
  import { longWaitNoticeOf, longWaitScrollKey, scrollsToDashboard } from "../longWait.ts";
  import LiveOutput from "./LiveOutput.svelte";
  import { panelHiddenForWait } from "../panelHeight.ts";
  import { COMPACT_PANEL_LINES, EMPTY_PANEL, hasRunning, type LivePanel, PANEL_LINES } from "../livePanel.ts";

  const NAME = "You and Interloq";
  // Issue #49: `output`, the run's live panel as this tab received it; shown in the full form always and in the compact
  // form only while `hasRunning` (issue #200, requirements Q2). Issue #221: the panel is the section's last child, its
  // bottom edge the column's bottom, and everything above it is one region that scrolls where it does not fit, so the
  // panel never moves with that content; `panelLines` and `onPanelLines` are the full panel's height, which App remembers.
  type Props = { run: RunView; answersOpen: boolean; onAnswers: (open: boolean) => void; documentOpen?: boolean; onDocument?: (open: boolean) => void; compact?: boolean; output?: LivePanel; onEndWait?: (wait: number) => void; endWaitSent?: (wait: number) => boolean; panelLines?: number; onPanelLines?: (lines: number) => void };
  let { run, answersOpen, onAnswers, documentOpen = false, onDocument = () => {}, compact = false, output = EMPTY_PANEL, onEndWait = () => {}, endWaitSent = () => false, panelLines = PANEL_LINES, onPanelLines = () => {} }: Props = $props();
  // The section's content height, from which the panel's handle takes its maximum; measured where the browser can observe it.
  let section = $state<HTMLElement | undefined>(undefined);
  let available = $state<number | null>(null);
  $effect(() => {
    const el = section;
    if (el === undefined || typeof ResizeObserver === "undefined") return;
    const measure = (): void => {
      const style = getComputedStyle(el);
      // The content height less the row gap between the content above and the panel, which the panel's budget leaves.
      available = el.clientHeight - (Number.parseFloat(style.paddingTop) || 0) - (Number.parseFloat(style.paddingBottom) || 0) - (Number.parseFloat(style.rowGap) || 0);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  });
  const d = $derived(run.dashboard);
  // Issue #264: the notice of a wait for a usage limit whose stated end is more than an hour away, in the full form only.
  const longWait = $derived(compact ? null : longWaitNoticeOf(run));
  // Issue #264 (the developer's decision on W1-R1-S5-3 and W2-R1-S12-1): while the notice is shown the live panel gives
  // way, down to its floor, so that the region above it holds the dashboard's top through the notice's link (or its
  // credits paragraph): `reserve`, that element's bottom measured from the region's top within its content. When a long
  // wait begins, a page loaded during one included, the region returns to its top once; the developer's own scrolling
  // during the same wait is left alone.
  let above = $state<HTMLElement | undefined>(undefined);
  let reserve = $state<number | null>(null);
  $effect(() => {
    const region = above;
    const shownNotice = longWait;
    if (region === undefined || shownNotice === null || typeof ResizeObserver === "undefined") {
      reserve = null;
      return;
    }
    const measure = (): void => {
      const target = region.querySelector("[data-long-wait-reserve]");
      reserve = target === null ? null : Math.ceil(target.getBoundingClientRect().bottom - region.getBoundingClientRect().top + region.scrollTop);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(region);
    const notice = region.querySelector("[data-long-wait-notice]");
    if (notice !== null) observer.observe(notice);
    measure();
    return () => observer.disconnect();
  });
  let scrolledFor: number | null = null;
  $effect(() => {
    const key = compact ? null : longWaitScrollKey(run);
    if (above !== undefined && scrollsToDashboard(scrolledFor, key)) above.scrollTop = 0;
    scrolledFor = key;
  });
  // Issue #264 (the developer's answer of planning phase 5): in a window lower than 450 pixels the full live panel is
  // hidden while the notice is shown.
  let windowHeight = $state(typeof window === "undefined" ? 800 : window.innerHeight);
  const panelHidden = $derived(panelHiddenForWait(longWait !== null, windowHeight));
  const last = $derived(lastAnswer(d));
  const listId = $derived(`dashboard-answers-${run.id}-${compact ? "compact" : "full"}`);
  const documentId = $derived(`dashboard-document-${run.id}-${compact ? "compact" : "full"}`);
  /** What the heading shows: the latest document in the full form, a decision's draft in the compact one, or nothing. */
  const shown = $derived.by((): Readonly<{ subject: SubjectId; document: ShownDocument }> | null => {
    if (!compact) return d.document;
    const draft = shownDraft(run);
    return draft === null || d.draft === null ? null : { subject: { decision: d.draft.decision }, document: { _tag: "Analysis", analysis: draft } };
  });
</script>

{#snippet answered(entry: AnsweredEntry)}
  {#if entry.asked._tag === "Question"}<AnsweredQuestion question={entry.asked.question} />{:else if entry.asked._tag === "Hint"}<p class="hint m3-font-body-medium">{entry.asked.hint}</p>{/if}
  <div class="you m3-font-body-medium"><span class="who m3-font-label-medium">{YOU_LABEL}</span><div class="markdown" data-your-answer>{@html render(entry.answer)}</div></div>
{/snippet}

<svelte:window bind:innerHeight={windowHeight} />

<section class="dashboard" class:compact aria-label={compact ? DASHBOARD_COMPACT_NAME : NAME} data-limit-waits={compact ? undefined : run.limitWaits.length} bind:this={section}>
  <div class="above" data-dashboard-above bind:this={above}>
  {#if !compact}
    <h2 class="header">{run.item === null ? NAME : itemHeadline(run.item.id, run.item.title)}</h2>
    {#if d.models.claude !== null || d.models.codex !== null || d.models.claudeReviewer !== null}
      <p class="models" data-models>{#if d.models.claude !== null}<span>{d.models.claude}</span>{/if}{#if d.models.codex !== null}<span>{d.models.codex}</span>{/if}{#if d.models.claudeReviewer !== null}<span>{d.models.claudeReviewer}</span>{/if}</p>
    {/if}
  {/if}
  <StatusLine status={d.status} retry={run.retry?.wait ?? null} wait={shownLimitWait(run)} {compact} {onEndWait} {endWaitSent} />
  {#if longWait !== null}<LongWaitNotice notice={longWait} />{/if}
  <div class="regions">
    {#if !compact}
      {#if d.clarificationHelp !== null}<p class="help m3-font-body-small" data-clarification-help>{d.clarificationHelp}</p>{/if}
      {#if d.claude !== null}
        <article class="surface claude" data-claude>
          <header class="m3-font-label-medium">{DASHBOARD_IMPLEMENTER_LABEL}{d.claude.heading !== null ? ` · ${d.claude.heading}` : ""}</header>
          <div class="markdown m3-font-body-medium">{@html render(d.claude.body)}</div>
          {#if d.claude.running.length > 0}
            <div class="running m3-font-body-small" data-claude-running>
              <p>{runningNoteLead(d.claude.running.length)}</p>
              <ul>{#each d.claude.running as name, i (i)}<li><code>{name}</code></li>{/each}</ul>
            </div>
          {/if}
        </article>
      {/if}
      {#if last !== null}
        <article class="surface answer" data-last-answer>
          <header class="m3-font-label-medium">{LAST_ANSWER_LABEL}</header>
          {@render answered(last)}
        </article>
      {/if}
    {/if}
    {#if shown !== null}
      <div class="document-heading" data-document-heading>
        <Disclosure expanded={documentOpen} controls={documentId} onToggle={onDocument}>
          {#snippet title()}<span class="m3-font-label-large">{documentLabel(shown.subject)}</span>{/snippet}
          <ReviewedDocument document={shown.document} id={documentId} />
        </Disclosure>
      </div>
    {/if}
    {#if d.answers.length > 0}
      <div class="all" data-answers-heading>
        <Disclosure expanded={answersOpen} controls={listId} onToggle={onAnswers}>
          {#snippet title()}<span class="m3-font-label-large">{allAnswersHeading(d.answers.length)}</span>{/snippet}
          <ol class="answers" id={listId} data-answers>
            {#each d.answers as entry (entry.key)}<li class="surface answer" data-answer>{@render answered(entry)}</li>{/each}
          </ol>
        </Disclosure>
      </div>
    {/if}
  </div>
  </div>
  {#if compact}
    {#if hasRunning(output)}<LiveOutput panel={output} lines={COMPACT_PANEL_LINES} compact />{/if}
  {:else if !panelHidden}
    <LiveOutput panel={output} lines={panelLines} resize={{ available, onLines: onPanelLines, reserve }} />
  {/if}
</section>

<style>
  .dashboard { display: flex; flex-direction: column; gap: 0.75rem; min-height: 0; flex: 1; padding: 0.75rem 1rem; border-radius: var(--m3-shape-large); background: var(--m3c-surface-container-low); overflow-wrap: anywhere; }
  .dashboard.compact { flex: none; gap: 0.25rem; padding: 0.25rem 0 0; background: transparent; }
  /* M3's title-large for the header, small type for the models, set here since the m3-font-* classes are absent. */
  .header { margin: 0; font-size: 1.375rem; line-height: 1.75rem; font-weight: 400; }
  .models { margin: 0; display: flex; flex-wrap: wrap; gap: 0 1rem; font-size: 0.75rem; line-height: 1rem; color: var(--m3c-on-surface-variant); }
  /* Issue #221: everything above the live panel scrolls as one region, so the panel's bottom stays the column's bottom. */
  /* The full section never scrolls: the content above keeps 2rem at the least and scrolls inside itself, and the full
     panel, flex: none and bounded by its budget, gives way below that (LiveOutput); so the panel's bottom stays the
     column's bottom at every height (W3-R2-1, P5-R1-1). The compact panel shares the compact dashboard's limit with it
     as before (issue #200). */
  /* Issue #264 (W2-R1-S12-1): 0.5rem between the items above the panel, so a long wait's notice and its link stay in view at 1280 × 800. */
  .above { display: flex; flex-direction: column; gap: 0.5rem; flex: 1 1 auto; min-height: 0; overflow-y: auto; }
  .dashboard:not(.compact) { overflow: hidden; }
  .dashboard:not(.compact) .above { min-height: 2rem; }
  .compact .above { gap: 0.25rem; }
  .regions { display: flex; flex-direction: column; gap: 0.75rem; }
  .help { margin: 0; white-space: pre-wrap; color: var(--m3c-on-surface-variant); }
  .surface { padding: 0.5rem 0.875rem; border-radius: var(--m3-shape-large); margin: 0; }
  .claude { background: var(--m3c-secondary-container); color: var(--m3c-on-secondary-container); }
  /* Issue #40: a statement of what the program observed, not an error; it wraps on its own, whatever its ancestors set.
     Its reduced emphasis is a color role, never an opacity (issue #109; W1-R1-3).
     Issue #256: its color is 90 % of the message's text color mixed with 10 % of the message's surface color, since
     --m3c-on-surface-variant fell to a contrast of 4.45 on the vibrant scheme's secondary container. */
  .running { margin-top: 0.375rem; font-size: 0.75rem; line-height: 1rem; overflow-wrap: anywhere; color: color-mix(in oklab, var(--m3c-on-secondary-container) 90%, var(--m3c-secondary-container)); }
  .running p { margin: 0; }
  .running ul { margin: 0.125rem 0 0; padding-left: 1.25rem; }
  .answer { background: var(--m3c-surface-container-high); color: var(--m3c-on-surface); }
  .surface header { opacity: 0.8; margin-bottom: 0.25rem; }
  .hint { margin: 0 0 0.5rem; white-space: pre-wrap; }
  .you { display: flex; flex-direction: column; gap: 0.125rem; margin-top: 0.5rem; padding: 0.375rem 0.625rem; border-radius: var(--m3-shape-medium); background: var(--m3c-primary-container); color: var(--m3c-on-primary-container); }
  .who { opacity: 0.8; }
  .markdown :global(pre) { overflow-x: auto; }
  .markdown :global(:first-child) { margin-top: 0; }
  .markdown :global(:last-child) { margin-bottom: 0; }
  .answers { list-style: none; margin: 0.25rem 0 0; padding: 0; display: flex; flex-direction: column; gap: 0.5rem; max-height: 24rem; overflow-y: auto; }
</style>
