<script lang="ts">
  // The top app bar: the title, the task, the connection, and the settings menu (issue #290) [user control and freedom].
  // The settings menu stands on the bar's first line at every width and holds the color scheme and mode choices and
  // the alert switches; Stop task appears inside its popup only while the shown run is in progress [error prevention
  // by placement away from the prompt]. Its confirmation stays here, says what ends and the exit code (S25, issue
  // #25), since the run cannot be resumed, and returns focus to the settings button when it closes, on every path.
  // Below M3's expanded width (finding 7 of docs/gui-review.md) the bar wraps: the title, the connection and the
  // settings menu stay on the first line, and the project and the task move to a secondary line [visibility of system
  // status: nothing that says what runs or whether the page is connected is dropped].
  // Issue #29 (the developer's decisions of 28 Sep and 6 Oct 2026): the bar identifies the project, conspicuously, so
  // that two windows of two servers are told apart at a glance. The headline (M3's title-large role, where a top app
  // bar names what the user is in) is the project's own name, the one text that differs between two windows [visibility
  // of system status; recognition rather than recall; error prevention: an answer or a Stop in the wrong window]. The
  // word Interloq, the same in every window, stands before it as a small label in the on-surface-variant color
  // [aesthetic and minimalist design]. The whole identification (the host directory, or the path as given) stands
  // beside it, on the secondary line below 840 px, wrapping anywhere rather than cut, since its end is what
  // distinguishes, with its whole text as its title; the task's summary stays below it. The bar shows it with no run
  // in progress too: the run's location during a run, the server's from its hello otherwise, nothing before the first
  // hello. The roles are argued from the class names, not from rendered sizes (issue #106: the classes are inert).
  // Issue #16: two switches, in the settings menu since issue #290, opt in to the alerts that reach a user who is not
  // looking at the page: desktop notifications, which need the browser's permission, asked from the switch's click alone, and a sound, off by
  // default. Turning one off stops it at once, whatever the browser's permission [user control and freedom]. Where the
  // browser blocks or lacks notifications, a note says so and how to allow them [help users recognize, diagnose and
  // recover from errors]. The tab's title and icon carry the marker whatever the switches say.
  import { tick } from "svelte";
  import SettingsMenu from "./SettingsMenu.svelte";
  import { DEFAULT_DISPLAY, type Display } from "../../../src/colorScheme.ts";
  import type { Permission, Preferences } from "../notify.ts";
  import ConfirmEndDialog from "./ConfirmEndDialog.svelte";
  import type { RunView, ViewState } from "../state.ts";
  import { ownName } from "../../../src/hostDir.ts";

  // A failed page (defect B of docs/page-question-phase-defects.md) reads "disconnected", and Stop, which can no longer
  // reach the server, is disabled [visibility of system status; error prevention].
  // S38 (W2-R1-1, P3-R1-1): the confirmation is bound to the server's incarnation and the run it was opened for (run ids
  // restart at 1 in each incarnation), stops exactly that, and closes without acting when either changes [error
  // prevention].
  type Props = {
    run: RunView | null;
    location: string | null;
    incarnation?: string | null;
    connection: ViewState["connection"];
    onStop: (incarnation: string, run: number) => void;
    preferences?: Preferences;
    permission?: Permission;
    onPreferences?: (preferences: Preferences) => void;
    onRequestPermission?: () => void;
    display?: Display;
    onDisplay?: (display: Display) => void;
  };
  let { run, location, incarnation = null, connection, onStop, preferences = { desktop: "off", sound: "off" }, permission = "unsupported", onPreferences = () => undefined, onRequestPermission = () => undefined, display = DEFAULT_DISPLAY, onDisplay = () => undefined }: Props = $props();
  const CONNECTION: Record<ViewState["connection"], string> = { connecting: "connecting…", open: "connected", reconnecting: "reconnecting…", failed: "disconnected" };
  const running = $derived(run !== null && run.ended === null);
  // The run's identification while it is in progress, the server's otherwise (W1-R1-1: an ended run gives way, as
  // above the form for a new task); nothing before the first hello.
  const shown = $derived(running && run !== null && run.location !== "" ? run.location : location);
  let confirming = $state<{ incarnation: string; run: number } | null>(null);
  const current = $derived(run === null || run.ended !== null ? null : { incarnation: incarnation ?? "", run: run.id });
  $effect(() => {
    if (confirming !== null && (current === null || current.incarnation !== confirming.incarnation || current.run !== confirming.run)) confirming = null;
  });
  // Code review 1 (W1-R1-1): however the confirmation closes (Cancel, Escape, confirming, or the view changing), focus
  // returns to the settings button, unless the developer has already moved it elsewhere. The native dialog restores
  // focus itself where it can; this covers the paths that restore nothing.
  let menu = $state<ReturnType<typeof SettingsMenu> | null>(null);
  let wasConfirming = false;
  $effect(() => {
    const now = confirming !== null;
    if (wasConfirming && !now) {
      void tick().then(() => {
        if (document.activeElement === null || document.activeElement === document.body) menu?.focusButton();
      });
    }
    wasConfirming = now;
  });
  const confirm = () => {
    const target = confirming;
    confirming = null;
    if (target !== null && current !== null && current.incarnation === target.incarnation && current.run === target.run) onStop(target.incarnation, target.run);
  };
</script>

<header class="bar">
  <h1 class="m3-font-title-large">
    <span class="brand m3-font-label-large">Interloq</span>
    {#if shown !== null}<span class="project-name">{ownName(shown)}</span>{/if}
  </h1>
  <span class="break" aria-hidden="true"></span>
  <div class="task">
    {#if shown !== null}<span class="m3-font-body-medium location" title={shown}>{shown}</span>{/if}
    {#if run !== null}
      <span class="m3-font-body-small summary" title={run.task}>{run.task}</span>
    {/if}
  </div>
  <span class="connection m3-font-label-medium {connection}" role="status">{CONNECTION[connection]}</span>
  <SettingsMenu bind:this={menu} {display} {onDisplay} {preferences} {permission} {onPreferences} {onRequestPermission} stoppable={running} stopDisabled={!running || connection === "failed"} onStopTask={() => (confirming = current)} />
</header>
<ConfirmEndDialog ending={confirming !== null ? "stopTask" : null} onConfirm={confirm} onCancel={() => (confirming = null)} />

<style>
  .bar { display: flex; align-items: center; gap: 1rem; padding: 0.5rem 1rem; background: var(--m3c-surface-container); box-shadow: var(--m3-elevation-2); position: relative; z-index: 1; }
  h1 { margin: 0; white-space: nowrap; display: flex; align-items: baseline; gap: 0.5rem; min-width: 0; }
  .brand { color: var(--m3c-on-surface-variant); }
  .project-name { overflow: hidden; text-overflow: ellipsis; }
  .location { overflow-wrap: anywhere; }
  .task { flex: 1; display: flex; flex-direction: column; min-width: 0; }
  .summary { color: var(--m3c-on-surface-variant); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .break { display: none; }
  .connection { padding: 0.25rem 0.75rem; border-radius: var(--m3-shape-full); background: var(--m3c-surface-container-highest); }
  @media (max-width: 839px) {
    .bar { flex-wrap: wrap; gap: 0.25rem 0.75rem; }
    h1 { flex: 1; }
    /* The secondary line: the project and the task; the settings menu stays on the first line (issue #290). */
    .break { display: block; order: 2; flex-basis: 100%; height: 0; }
    .task { order: 3; flex: 1 1 12rem; }
  }
  /* A compact window: M3's title size for a small top app bar (22 px), so that the settings menu stays on the first line. */
  @media (max-width: 599px) {
    h1 { font-size: 1.375rem; line-height: 1.75rem; }
  }
  .connection.reconnecting, .connection.connecting, .connection.failed { background: var(--m3c-error-container); color: var(--m3c-on-error-container); }
</style>
