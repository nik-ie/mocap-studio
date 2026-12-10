<script lang="ts">
  import { clock, duration } from "$lib/format";
  import { gamepad } from "$lib/gamepad/gamepad.svelte";
  import { live } from "$lib/stores/live.svelte";
  import { prefs } from "$lib/stores/prefs.svelte";
  import { recorder } from "$lib/stores/recorder.svelte";
  import Button from "../ui/Button.svelte";
  import Icon from "../ui/Icon.svelte";
  import PadGlyph from "../ui/PadGlyph.svelte";

  const rec = $derived(live.recording);
  const last = $derived(recorder.lastTake);
  const canRecord = $derived(!!live.status?.camera.ok && live.connected);
</script>

<div class="bar">
  <button class="rec" class:live={!!rec} class:armed={recorder.countdown !== null} disabled={!canRecord || recorder.busy}
          onclick={() => recorder.toggle()} data-autofocus
          aria-label={rec ? "Stop recording" : recorder.countdown !== null ? "Cancel countdown" : "Start recording"}>
    <span class="disc"><Icon name={rec ? "stop" : "record"} size={rec ? 22 : 26} /></span>
  </button>
  <div class="state">
    {#if rec}
      <b class="mono time">{clock(rec.elapsed)}</b>
      <span class="muted">{rec.frames} frames captured</span>
    {:else if recorder.countdown !== null}
      <b class="time">Starting in {recorder.countdown}…</b>
      <span class="muted">Get into position</span>
    {:else}
      <b>Ready to record</b>
      <span class="muted">
        {prefs.countdown ? `${prefs.countdown} s countdown` : "No countdown"}{prefs.autoStop ? ` · stops after ${prefs.autoStop} s` : ""}
        · {#if gamepad.connected}<PadGlyph button="start" />{:else}<kbd>R</kbd>{/if}
      </span>
    {/if}
  </div>

  {#if last && !rec}
    <div class="last">
      <div class="meta">
        <span class="faint">Last take</span>
        <b>{last.name}</b>
        <span class="muted mono">{duration(last.duration)} · body {Math.round(last.coverage.body * 100)}%</span>
      </div>
      <Button icon="play" href="/library/{last.id}">Review</Button>
    </div>
  {/if}
</div>

<style>
  .bar {
    display: flex; align-items: center; gap: 1rem; padding: 0.8rem 1rem; border-radius: var(--radius);
    background: var(--panel); border: 1px solid var(--line);
  }
  .rec {
    width: 64px; height: 64px; border-radius: 50%; flex: none; display: grid; place-items: center;
    background: var(--bg-raised); border: 3px solid var(--line-strong); color: var(--rec);
    transition: transform 0.12s var(--ease), border-color 0.15s;
  }
  .rec:hover:not(:disabled) { border-color: var(--rec); transform: scale(1.04); }
  .rec:disabled { opacity: 0.4; cursor: default; }
  .rec.live { background: var(--rec); border-color: var(--rec-hover); color: white; animation: glow 1.6s ease-in-out infinite; }
  .rec.armed { border-color: var(--rec); animation: glow 1s ease-in-out infinite; }
  .disc { display: grid; place-items: center; }
  .state { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .state .time { font-size: 22px; }
  .state span { display: inline-flex; align-items: center; gap: 0.35rem; font-size: 13px; }
  kbd { font: 600 11px var(--mono); padding: 1px 6px; border-radius: 4px; border: 1px solid var(--line-strong); background: var(--panel-2); }
  .last { margin-left: auto; display: flex; align-items: center; gap: 0.9rem; padding-left: 1rem; border-left: 1px solid var(--line); }
  .meta { display: flex; flex-direction: column; font-size: 13px; }
  .meta b { font-size: 14px; }
  @keyframes glow { 50% { box-shadow: 0 0 0 8px rgba(255, 71, 87, 0.15), 0 0 30px rgba(255, 71, 87, 0.5); } }
</style>
