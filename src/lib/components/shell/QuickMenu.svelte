<script lang="ts">
  // Quick settings for the controller (Select / Share): everything you'd change between takes,
  // in large type, without walking back to the laptop.
  import { tick } from "svelte";
  import { fly } from "svelte/transition";
  import { Layer, useButton } from "$lib/gamepad/gamepad.svelte";
  import { focusFirst } from "$lib/gamepad/nav";
  import RecordingControls from "../controls/RecordingControls.svelte";
  import TrackingControls from "../controls/TrackingControls.svelte";
  import ViewControls from "../controls/ViewControls.svelte";
  import PadGlyph from "../ui/PadGlyph.svelte";
  import Segmented from "../ui/Segmented.svelte";
  import { prefs } from "$lib/stores/prefs.svelte";
  import type { ThemeChoice } from "$lib/stores/theme.svelte";

  let { open = $bindable(false) }: { open?: boolean } = $props();
  let el: HTMLElement | undefined = $state();
  let returnTo: HTMLElement | null = null;

  $effect(() => {
    if (open) {
      returnTo = document.activeElement as HTMLElement;
      tick().then(() => el && focusFirst(el));
    } else {
      returnTo?.focus?.();
      returnTo = null;
    }
  });
  useButton("select", () => { open = !open; }, Layer.overlay);
  useButton("b", () => {
    if (!open) return false;
    open = false;
  }, Layer.overlay);
</script>

{#if open}
  <div class="scrim" role="presentation" onclick={() => (open = false)} transition:fly={{ duration: 150, opacity: 0 }}></div>
  <aside class="menu" data-nav-scope bind:this={el} aria-label="Quick settings" transition:fly={{ x: 420, duration: 220 }}>
    <header>
      <h2>Quick settings</h2>
      <span class="close"><PadGlyph button="b" size="lg" /> Close</span>
    </header>
    <div class="scroll">
      <section><h3>Recording</h3><RecordingControls /></section>
      <section><h3>Tracking</h3><TrackingControls /></section>
      <section><h3>View</h3><ViewControls />
        <Segmented label="Appearance" bind:value={prefs.theme}
                   options={[{ value: "system" as ThemeChoice, label: "System" }, { value: "light" as ThemeChoice, label: "Light" }, { value: "dark" as ThemeChoice, label: "Dark" }]} />
      </section>
    </div>
  </aside>
{/if}

<style>
  .scrim { position: fixed; inset: 0; z-index: 60; background: var(--scrim); }
  .menu {
    position: fixed; top: 0; right: 0; bottom: 0; z-index: 61; width: min(520px, 100vw);
    background: var(--panel); border-left: 1px solid var(--line-strong); box-shadow: var(--shadow);
    display: flex; flex-direction: column;
    /* Ten-foot UI: everything bigger. */
    font-size: 18px;
  }
  header { display: flex; align-items: center; padding: 1.4rem 1.6rem 0.8rem; }
  h2 { font-size: 26px; }
  .close { margin-left: auto; display: flex; gap: 0.5rem; align-items: center; color: var(--text-2); font-size: 15px; }
  .scroll { overflow: auto; padding: 0.4rem 1.6rem 2rem; display: flex; flex-direction: column; gap: 1.6rem; }
  section { display: flex; flex-direction: column; gap: 1.1rem; }
  h3 { font-size: 13px; letter-spacing: 0.1em; text-transform: uppercase; color: var(--text-3); }
  .menu :global(.seg button) { height: 40px; font-size: 16px; }
  .menu :global(.hint) { font-size: 14px; }
  .menu :global(.track) { transform: scale(1.25); transform-origin: right center; }
</style>
