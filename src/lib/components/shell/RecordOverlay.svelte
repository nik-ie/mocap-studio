<script lang="ts">
  // Countdown and recording indicators, sized to read from across the room.
  import { scale } from "svelte/transition";
  import { clock } from "$lib/format";
  import { gamepad } from "$lib/gamepad/gamepad.svelte";
  import { live } from "$lib/stores/live.svelte";
  import { prefs } from "$lib/stores/prefs.svelte";
  import { recorder } from "$lib/stores/recorder.svelte";
  import PadGlyph from "../ui/PadGlyph.svelte";

  const rec = $derived(live.recording);
  const remaining = $derived(rec && prefs.autoStop ? Math.max(prefs.autoStop - rec.elapsed, 0) : null);
</script>

{#if recorder.countdown !== null}
  <div class="countdown" role="timer" aria-live="assertive">
    {#key recorder.countdown}
      <div class="number" in:scale={{ start: 1.6, duration: 450 }}>{recorder.countdown}</div>
    {/key}
    <p>Get into position</p>
    <small>
      {#if gamepad.connected}<PadGlyph button="start" size="lg" /> to cancel{:else}Click the record button to cancel{/if}
    </small>
  </div>
{/if}

{#if rec}
  <div class="frame" aria-hidden="true"></div>
  <div class="rec-pill" role="status">
    <i></i>REC <span class="mono">{clock(rec.elapsed)}</span>
    {#if remaining !== null}<span class="left mono">−{clock(remaining)}</span>{/if}
  </div>
{/if}

<style>
  .countdown {
    position: fixed; inset: 0; z-index: 90; display: flex; flex-direction: column; align-items: center;
    justify-content: center; gap: 1rem; background: rgba(6, 8, 10, 0.72); backdrop-filter: blur(4px);
    pointer-events: none;
  }
  .number {
    font: 700 min(46vh, 40vw)/1 var(--font); color: white; font-variant-numeric: tabular-nums;
    text-shadow: 0 0 60px rgba(255, 71, 87, 0.6);
  }
  /* The countdown always sits on a dark veil, whatever the theme. */
  p { font-size: clamp(22px, 4vh, 40px); font-weight: 600; color: white; }
  small { display: flex; align-items: center; gap: 0.6rem; color: rgba(255, 255, 255, 0.72); font-size: clamp(14px, 2.2vh, 22px); }
  .frame {
    position: fixed; inset: 0; z-index: 70; pointer-events: none;
    box-shadow: inset 0 0 0 4px var(--rec), inset 0 0 60px rgba(255, 71, 87, 0.35);
    animation: pulse 2s ease-in-out infinite;
  }
  .rec-pill {
    position: fixed; top: 64px; left: 50%; transform: translateX(-50%); z-index: 71;
    display: flex; align-items: center; gap: 0.8rem; padding: 0.5rem 1.4rem; border-radius: 99px;
    background: var(--rec); color: white; font: 700 clamp(22px, 3.6vh, 36px)/1.1 var(--font);
    box-shadow: 0 10px 40px rgba(255, 71, 87, 0.45); pointer-events: none;
  }
  .rec-pill i { width: 0.55em; height: 0.55em; border-radius: 50%; background: white; animation: blink 1s steps(2) infinite; }
  .left { opacity: 0.75; font-size: 0.7em; }
  @keyframes pulse { 50% { opacity: 0.55; } }
  @keyframes blink { 50% { opacity: 0; } }
</style>
