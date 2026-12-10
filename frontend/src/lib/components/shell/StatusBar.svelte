<script lang="ts">
  import { page } from "$app/state";
  import { clock } from "$lib/format";
  import { gamepad } from "$lib/gamepad/gamepad.svelte";
  import { live } from "$lib/stores/live.svelte";
  import { SECTIONS, sectionIndex } from "$lib/sections";
  import Icon from "../ui/Icon.svelte";

  const title = $derived(SECTIONS[sectionIndex(page.url.pathname)].label);
  const tracker = $derived(live.status?.tracker);
  const camera = $derived(live.status?.camera);
  const job = $derived(live.activeJobs[0]);

  const trackerText: Record<string, string> = {
    starting: "Starting", loading: "Loading model", tracking: "Tracking", idle: "Tracking off",
    "no-camera": "No camera", paused: "Paused for import", error: "Tracking error",
  };
</script>

<header>
  <h1>{title}</h1>
  <div class="chips">
    {#if live.recording}
      <span class="chip rec"><i class="dot"></i>REC <b class="mono">{clock(live.recording.elapsed)}</b></span>
    {/if}
    {#if job}
      <a class="chip" href="/import">
        <Icon name="import" size={14} />Importing <b class="mono">{Math.round(job.progress * 100)}%</b>
      </a>
    {/if}
    {#if !live.connected}
      <span class="chip bad"><i class="dot"></i>Server offline</span>
    {:else}
      <span class="chip" class:bad={camera && !camera.ok} title={camera?.error ?? ""}>
        <Icon name="camera" size={14} />{camera?.ok ? `${camera.width}×${camera.height}` : "No camera"}
      </span>
      {#if tracker}
        <span class="chip" class:good={tracker.status === "tracking"} class:bad={tracker.status === "error"}>
          <i class="dot"></i>{trackerText[tracker.status]}
          {#if tracker.status === "tracking"}<b class="mono">{tracker.fps.toFixed(0)} fps</b>{/if}
        </span>
      {/if}
    {/if}
    <span class="chip" class:good={gamepad.connected} title={gamepad.name || "Press any button on a controller to connect it"}>
      <Icon name="gamepad" size={15} />
      {gamepad.connected ? (gamepad.kind === "playstation" ? "PlayStation" : gamepad.kind === "xbox" ? "Xbox" : "Controller") : "No controller"}
    </span>
  </div>
</header>

<style>
  header {
    height: 52px; flex: none; display: flex; align-items: center; gap: 1rem; padding: 0 1.1rem;
    border-bottom: 1px solid var(--line); background: var(--bg);
  }
  h1 { font-size: 15px; }
  .chips { margin-left: auto; display: flex; gap: 0.45rem; align-items: center; }
  .chip {
    display: inline-flex; align-items: center; gap: 0.4rem; height: 28px; padding: 0 0.65rem;
    border-radius: 99px; background: var(--panel); border: 1px solid var(--line); color: var(--text-2);
    font-size: 12.5px; white-space: nowrap;
  }
  .chip b { color: var(--text); font-weight: 600; }
  .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--text-3); }
  .good .dot { background: var(--ok); }
  .good :global(svg) { color: var(--ok); }
  .bad { color: var(--danger-text); border-color: var(--rec-line); }
  .bad .dot { background: var(--rec); }
  .rec { background: var(--rec); border-color: var(--rec); color: white; font-weight: 600; }
  .rec b { color: white; }
  .rec .dot { background: white; animation: blink 1s steps(2) infinite; }
  @keyframes blink { 50% { opacity: 0; } }
</style>
