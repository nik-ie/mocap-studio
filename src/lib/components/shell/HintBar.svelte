<script lang="ts">
  import { gamepad, type Button } from "$lib/gamepad/gamepad.svelte";
  import { pageHints } from "$lib/gamepad/hints.svelte";
  import { recorder } from "$lib/stores/recorder.svelte";
  import PadGlyph from "../ui/PadGlyph.svelte";

  const global = $derived<{ button: Button; label: string }[]>([
    { button: "start", label: recorder.countdown !== null ? "Cancel" : recorder.recording ? "Stop" : "Record" },
    { button: "select", label: "Quick settings" },
    { button: "a", label: "Select" },
    { button: "b", label: "Back" },
  ]);
</script>

{#if gamepad.connected}
  <footer aria-label="Controller buttons">
    {#each [...global, ...pageHints.current] as h (h.button + h.label)}
      <span class="hint"><PadGlyph button={h.button} />{h.label}</span>
    {/each}
    <span class="hint lb"><PadGlyph button="lb" /><PadGlyph button="rb" />Sections</span>
  </footer>
{/if}

<style>
  @media (max-width: 700px) { footer { display: none !important; } }
  footer {
    flex: none; height: 44px; display: flex; align-items: center; gap: 1.4rem; padding: 0 1.1rem;
    border-top: 1px solid var(--line); background: var(--bg-raised); color: var(--text-2);
    font-size: 13px; overflow: hidden;
  }
  .hint { display: inline-flex; align-items: center; gap: 0.45rem; white-space: nowrap; }
  .lb { margin-left: auto; }
</style>
