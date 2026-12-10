<script lang="ts">
  import { api } from "$lib/api";
  import { attempt } from "$lib/stores/toasts.svelte";
  import type { ImportJob } from "$lib/types";
  import Button from "../ui/Button.svelte";
  import Icon from "../ui/Icon.svelte";
  import Progress from "../ui/Progress.svelte";

  let { job }: { job: ImportJob } = $props();
  const active = $derived(job.state === "queued" || job.state === "running");
  const eta = $derived(job.eta === null ? "" : job.eta > 60 ? `${Math.ceil(job.eta / 60)} min left` : `${Math.ceil(job.eta)} s left`);
</script>

<article class="job {job.state}">
  <div class="top">
    <Icon name="film" size={18} />
    <b class="name" title={job.file}>{job.kind === "retrack" ? `Tracking ${job.file} again` : job.file}</b>
    <span class="state">
      {#if job.state === "queued"}Queued
      {:else if job.state === "running"}{Math.round(job.progress * 100)}%
      {:else if job.state === "done"}<Icon name="check" size={14} /> Done
      {:else if job.state === "failed"}Failed
      {:else}Cancelled{/if}
    </span>
  </div>
  {#if active}
    <Progress value={job.state === "queued" ? null : job.progress} />
    <div class="detail muted mono">
      {#if job.state === "running"}
        {job.frames_done}/{job.frames_total || "?"} frames · {job.fps} fps{eta ? ` · ${eta}` : ""}
      {:else}Waiting for the current import{/if}
    </div>
  {:else if job.state === "done"}
    <div class="detail muted">
      Body found in {job.frames_total ? Math.round((job.detected / job.frames_total) * 100) : 0}% of frames
    </div>
  {:else if job.error}
    <div class="detail err">{job.error}</div>
  {/if}
  <div class="actions">
    {#if active}
      <Button size="sm" variant="danger" icon="x" onclick={() => attempt(() => api.cancelImport(job.id))}>Cancel</Button>
    {:else}
      {#if job.take_id && job.kind !== "retrack"}<Button size="sm" variant="primary" icon="play" href="/library/{job.take_id}">Open take</Button>{/if}
      <Button size="sm" variant="ghost" onclick={() => attempt(() => api.cancelImport(job.id))}>Dismiss</Button>
    {/if}
  </div>
</article>

<style>
  .job { display: flex; flex-direction: column; gap: 0.55rem; padding: 0.85rem 0.95rem; border-radius: var(--radius); background: var(--panel); border: 1px solid var(--line); }
  .top { display: flex; align-items: center; gap: 0.55rem; color: var(--text-2); }
  .name { color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .state { margin-left: auto; display: inline-flex; gap: 0.3rem; align-items: center; font-size: 12.5px; font-weight: 600; white-space: nowrap; }
  .done .state { color: var(--ok); }
  .failed .state, .err { color: var(--danger-text); }
  .detail { font-size: 12.5px; }
  .actions { display: flex; gap: 0.4rem; justify-content: flex-end; }
</style>
