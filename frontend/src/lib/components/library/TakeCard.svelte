<script lang="ts">
  import { date, duration } from "$lib/format";
  import type { TakeMeta } from "$lib/types";
  import Icon from "../ui/Icon.svelte";

  let { take }: { take: TakeMeta } = $props();
  const kind = $derived(take.source.kind === "video" ? "Video" : take.source.kind === "legacy" ? "Loaded" : "Live");
  const bars = $derived([
    { label: "Body", value: take.coverage.body, color: "var(--ok)" },
    { label: "L hand", value: take.coverage.left, color: "var(--left)" },
    { label: "R hand", value: take.coverage.right, color: "var(--right)" },
  ]);
</script>

<a class="card" href="/library/{take.id}">
  <div class="top">
    <span class="kind" class:video={kind === "Video"}><Icon name={kind === "Video" ? "film" : "capture"} size={14} />{kind}</span>
    <span class="dur mono">{duration(take.duration)}</span>
  </div>
  <b class="name">{take.name}</b>
  <span class="faint when">{date(take.created)}{take.source.file ? ` · ${take.source.file}` : ""}</span>
  <div class="coverage" title="Share of frames in which each part was tracked">
    {#each bars as b}
      <div class="cov"><span>{b.label}</span><i><em style="width: {b.value * 100}%; background: {b.color}"></em></i></div>
    {/each}
  </div>
</a>

<style>
  .card {
    display: flex; flex-direction: column; gap: 0.35rem; padding: 0.9rem 1rem; border-radius: var(--radius);
    background: var(--panel); border: 1px solid var(--line); color: var(--text);
    transition: border-color 0.15s, transform 0.12s var(--ease), background 0.15s;
  }
  .card:hover { border-color: var(--line-strong); background: var(--panel-2); transform: translateY(-1px); }
  .top { display: flex; justify-content: space-between; align-items: center; }
  .kind { display: inline-flex; gap: 0.3rem; align-items: center; font-size: 11.5px; font-weight: 600; color: var(--accent); text-transform: uppercase; letter-spacing: 0.06em; }
  .kind.video { color: var(--video-tag); }
  .dur { font-size: 13px; color: var(--text-2); }
  .name { font-size: 15px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .when { font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .coverage { display: flex; flex-direction: column; gap: 4px; margin-top: 0.4rem; }
  .cov { display: grid; grid-template-columns: 52px 1fr; align-items: center; gap: 0.5rem; font-size: 11px; color: var(--text-3); }
  .cov i { height: 4px; border-radius: 99px; background: var(--line); overflow: hidden; }
  .cov em { display: block; height: 100%; border-radius: inherit; }
</style>
