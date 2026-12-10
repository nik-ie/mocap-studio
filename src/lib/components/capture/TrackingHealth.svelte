<script lang="ts">
  // At-a-glance tracking quality: is the body in full view, and are both hands tracked?
  import { live } from "$lib/stores/live.svelte";

  const frame = $derived(live.frame);
  const vis = (idx: number[]) => frame?.pose ? idx.filter(i => frame.pose!.image[i][2] > 0.5).length / idx.length : 0;
  const parts = $derived([
    { label: "Head", value: vis([0, 7, 8]) },
    { label: "Arms", value: vis([11, 12, 13, 14, 15, 16]) },
    { label: "Legs", value: vis([23, 24, 25, 26]) },
    { label: "Feet", value: vis([27, 28, 29, 30, 31, 32]) },
    { label: "Left hand", value: frame?.hands.left ? 1 : 0, side: "left" },
    { label: "Right hand", value: frame?.hands.right ? 1 : 0, side: "right" },
  ]);
  const distance = $derived(frame?.root ? frame.root[2] : null);
</script>

<div class="health">
  {#each parts as p}
    <div class="part" class:on={p.value > 0.8} class:partial={p.value > 0 && p.value <= 0.8} data-side={p.side}>
      <i></i>{p.label}
    </div>
  {/each}
</div>
{#if distance !== null}
  <p class="distance">About <b class="mono">{distance.toFixed(1)} m</b> from the camera</p>
{:else if live.settings.tracking && live.status === "tracking"}
  <p class="distance faint">No one in view</p>
{/if}

<style>
  .health { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
  .part {
    display: flex; align-items: center; gap: 0.5rem; padding: 0.4rem 0.6rem; border-radius: var(--radius-sm);
    background: var(--bg-raised); border: 1px solid var(--line); color: var(--text-3); font-size: 13px;
  }
  .part i { width: 8px; height: 8px; border-radius: 50%; background: var(--line-strong); }
  .part.on { color: var(--text); }
  .part.on i { background: var(--ok); box-shadow: 0 0 8px var(--ok); }
  .part.partial i { background: var(--warn); }
  .part.on[data-side="left"] i { background: var(--left); box-shadow: 0 0 8px var(--left); }
  .part.on[data-side="right"] i { background: var(--right); box-shadow: 0 0 8px var(--right); }
  .distance { font-size: 13px; color: var(--text-2); }
</style>
