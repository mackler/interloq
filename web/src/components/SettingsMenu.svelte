<script lang="ts">
  // The settings menu of the top app bar (issue #290): a 48 px M3 standard icon button whose touch target contributes
  // 24 px to the bar's row (its item's negative margins), so it adds no height to the bar, and that opens, below it and
  // aligned to its end, the page's display and alert settings in M3's menu container: the color scheme (every scheme
  // m3-svelte provides, named in words, the current one checked), light or dark, the two alert switches of issue #16
  // and, only while the run shown is in progress, Stop task [recognition rather than recall; aesthetic and minimalist
  // design: the bar keeps what says what runs]. A choice applies at once and leaves the menu open [user control and
  // freedom]; Escape and a press outside close it, Escape returning focus to the button [consistency and standards].
  // It is an ARIA disclosure, not role="menu": a menu admits only menu items, and the switches and radio groups would
  // lose their roles (the deviation recorded in docs/ui-review.md). The icon is drawn inline (Material Symbols'
  // settings glyph), since no icon package is a dependency. Stop task closes the menu with focus on its button and asks
  // TopBar to open its confirmation (S25, S38), which is unchanged.
  import { Button, Menu, Switch } from "m3-svelte";
  import { flushSync } from "svelte";
  import { COLOR_MODES, COLOR_SCHEMES, type Display } from "../../../src/colorScheme.ts";
  import { COLOR_MODE_LABEL, COLOR_MODE_NAMES, COLOR_SCHEME_LABEL, COLOR_SCHEME_NAMES, DESKTOP_ALERTS_LABEL, desktopBlockedNote, SETTINGS_MENU_LABEL, SOUND_ALERTS_LABEL } from "../../../src/prompts.ts";
  import type { Permission, Preferences } from "../notify.ts";

  type Props = {
    display: Display;
    onDisplay: (display: Display) => void;
    preferences: Preferences;
    permission: Permission;
    onPreferences: (preferences: Preferences) => void;
    onRequestPermission: () => void;
    stoppable: boolean;
    stopDisabled: boolean;
    onStopTask: () => void;
  };
  let { display, onDisplay, preferences, permission, onPreferences, onRequestPermission, stoppable, stopDisabled, onStopTask }: Props = $props();
  const id = $props.id();
  const popupId = `${id}-popup`;
  let open = $state(false);
  let button = $state<HTMLButtonElement | null>(null);
  let container = $state<HTMLDivElement | null>(null);
  let popup = $state<HTMLDivElement | null>(null);

  // Issue #16, unchanged: the permission is asked from the desktop switch's click alone.
  const blocked = $derived(permission === "unsupported" ? "unsupported" : permission === "denied" && preferences.desktop === "on" ? "denied" : null);
  const setDesktop = (on: boolean) => {
    onPreferences({ ...preferences, desktop: on ? "on" : "off" });
    if (on && permission !== "granted" && permission !== "unsupported") onRequestPermission();
  };

  const show = () => {
    flushSync(() => (open = true));
    popup?.querySelector<HTMLInputElement>("input[name=color-scheme]:checked")?.focus();
  };
  const close = (refocus: boolean) => {
    open = false;
    if (refocus) button?.focus();
  };
  const onKeydown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !open) return;
    event.stopPropagation();
    close(true);
  };
  // A press anywhere outside the button and the popup closes the menu.
  $effect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (container !== null && event.target instanceof Node && !container.contains(event.target)) close(false);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  });
  // Room below the button, so a short window scrolls the popup inside itself.
  let room = $state<number | null>(null);
  $effect(() => {
    if (!open || popup === null) return;
    const measure = () => {
      if (popup !== null) room = Math.max(0, window.innerHeight - popup.getBoundingClientRect().top - 8);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  });
  // Code review 1 (W1-R1-1): the Stop button leaves with the popup, so focus goes to the settings button first, where
  // the confirmation's dialog returns it when it closes.
  const stop = () => {
    close(true);
    onStopTask();
  };
  /** Focus on the settings button, for TopBar once its confirmation has closed. */
  export function focusButton(): void {
    button?.focus();
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="settings" bind:this={container} onkeydown={onKeydown}>
  <button bind:this={button} type="button" name="settings" class="icon" aria-label={SETTINGS_MENU_LABEL} aria-expanded={open ? "true" : "false"} aria-controls={popupId} onclick={() => (open ? close(false) : show())}>
    <svg viewBox="0 -960 960 960" width="24" height="24" aria-hidden="true"><path fill="currentColor" d="m370-80-16-128q-13-5-24.5-12T307-235l-119 50L78-375l103-78q-1-7-1-13.5v-27q0-6.5 1-13.5L78-585l110-190 119 50q11-8 23-15t24-12l16-128h220l16 128q13 5 24.5 12t22.5 15l119-50 110 190-103 78q1 7 1 13.5v27q0 6.5-2 13.5l103 78-110 190-118-50q-11 8-23 15t-24 12L590-80H370Zm112-260q58 0 99-41t41-99q0-58-41-99t-99-41q-59 0-99.5 41T342-480q0 58 40.5 99t99.5 41Z" /></svg>
  </button>
  {#if open}
    <div class="popup" bind:this={popup} id={popupId} role="group" aria-label={SETTINGS_MENU_LABEL} data-settings-popup style:max-height={room === null ? undefined : `${room}px`}>
      <Menu>
        <div class="content" data-settings-scroll>
          <fieldset>
            <legend class="m3-font-title-small">{COLOR_SCHEME_LABEL}</legend>
            {#each COLOR_SCHEMES as scheme (scheme)}
              <label class="choice m3-font-body-large"><input type="radio" name="color-scheme" value={scheme} checked={display.scheme === scheme} onchange={() => onDisplay({ ...display, scheme })} />{COLOR_SCHEME_NAMES[scheme]}</label>
            {/each}
          </fieldset>
          <hr />
          <fieldset>
            <legend class="m3-font-title-small">{COLOR_MODE_LABEL}</legend>
            {#each COLOR_MODES as mode (mode)}
              <label class="choice m3-font-body-large"><input type="radio" name="color-mode" value={mode} checked={display.mode === mode} onchange={() => onDisplay({ ...display, mode })} />{COLOR_MODE_NAMES[mode]}</label>
            {/each}
          </fieldset>
          <hr />
          <div class="alerts">
            <label class="m3-font-label-large"><Switch name="desktop-alerts" checked={preferences.desktop === "on" && permission !== "unsupported"} disabled={permission === "unsupported"} onchange={(e: Event) => setDesktop((e.currentTarget as HTMLInputElement).checked)} />{DESKTOP_ALERTS_LABEL}</label>
            <label class="m3-font-label-large"><Switch name="sound-alerts" checked={preferences.sound === "on"} onchange={(e: Event) => onPreferences({ ...preferences, sound: (e.currentTarget as HTMLInputElement).checked ? "on" : "off" })} />{SOUND_ALERTS_LABEL}</label>
            {#if blocked !== null}<span class="blocked m3-font-body-small" role="note">{desktopBlockedNote(blocked)}</span>{/if}
          </div>
          {#if stoppable}
            <hr />
            <span class="stop"><Button variant="outlined" type="button" name="stop" disabled={stopDisabled} onclick={stop}>Stop task</Button></span>
          {/if}
        </div>
      </Menu>
    </div>
  {/if}
</div>

<style>
  .settings { position: relative; flex: none; margin-top: -0.5rem; margin-bottom: -1rem; }
  .icon { position: relative; display: inline-flex; align-items: center; justify-content: center; width: 3rem; height: 3rem; padding: 0; border: none; border-radius: var(--m3-shape-full); background: transparent; color: var(--m3c-on-surface-variant); cursor: pointer; }
  .icon::before { content: ""; position: absolute; inset: 0.25rem; border-radius: inherit; background: currentColor; opacity: 0; transition: opacity 100ms; }
  .icon:hover::before { opacity: 0.08; }
  .icon:focus-visible::before, .icon:active::before, .icon[aria-expanded="true"]::before { opacity: 0.12; }
  .icon:focus-visible { outline: 2px solid var(--m3c-secondary); outline-offset: -2px; }
  .popup { position: absolute; top: 100%; right: 0; z-index: 3; display: flex; max-width: calc(100vw - 1rem); }
  .popup > :global(.m3-container) { min-width: 15rem; max-width: min(17.5rem, calc(100vw - 1rem)); min-height: 0; }
  .content { display: flex; flex-direction: column; overflow-y: auto; min-height: 0; padding: 0 0.75rem; }
  fieldset { border: none; margin: 0; padding: 0.25rem 0; display: flex; flex-direction: column; }
  legend { padding: 0.5rem 0.25rem 0.25rem; color: var(--m3c-on-surface-variant); }
  .choice { display: flex; align-items: center; gap: 0.75rem; min-height: 2.5rem; padding: 0 0.25rem; color: var(--m3c-on-surface); cursor: pointer; }
  .choice input { accent-color: var(--m3c-primary); width: 1.125rem; height: 1.125rem; margin: 0; }
  hr { border: none; border-top: 1px solid var(--m3c-outline-variant); margin: 0.5rem 0; width: 100%; }
  .alerts { display: flex; flex-direction: column; gap: 0.5rem; padding: 0.25rem; }
  .alerts label { display: inline-flex; align-items: center; gap: 0.75rem; }
  .blocked { color: var(--m3c-on-surface-variant); }
  .stop { display: flex; padding: 0.25rem; --m3c-primary: var(--m3c-error); --m3c-outline: var(--m3c-error); }
</style>
