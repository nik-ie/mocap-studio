<script lang="ts">
  // One take: play it back as it will export, tune the clean-up, export, rename or delete.
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import CleanupControls from "$components/library/CleanupControls.svelte";
  import ExportPanel from "$components/library/ExportPanel.svelte";
  import Playback from "$components/library/Playback.svelte";
  import Button from "$components/ui/Button.svelte";
  import Dialog from "$components/ui/Dialog.svelte";
  import Icon from "$components/ui/Icon.svelte";
  import Panel from "$components/ui/Panel.svelte";
  import { api } from "$lib/api";
  import { date, duration, percent } from "$lib/format";
  import { useButton } from "$lib/gamepad/gamepad.svelte";
  import { pageHasFocus } from "$lib/gamepad/nav";
  import { library } from "$lib/stores/library.svelte";
  import { prefs } from "$lib/stores/prefs.svelte";
  import { attempt, toast } from "$lib/stores/toasts.svelte";
  import type { CleanupOptions, Preview, TakeMeta } from "$lib/types";

  const id = $derived(page.params.id!);
  let take: TakeMeta | null = $state(null);
  let preview: Preview | null = $state(null);
  let error: string | null = $state(null);
  let loading = $state(false);
  let options: CleanupOptions = $state({ ...prefs.cleanup });
  let renaming = $state(false);
  let newName = $state("");
  let confirmDelete = $state(false);

  $effect(() => {
    const takeId = id;
    take = null; preview = null; error = null;
    api.take(takeId).then(t => (take = t)).catch(e => (error = e.message));
  });

  // Re-solve the preview when the clean-up changes (debounced while dragging sliders).
  let timer: ReturnType<typeof setTimeout>;
  let requestId = 0;
  $effect(() => {
    const takeId = id, opts = $state.snapshot(options);
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const mine = ++requestId;
      loading = true;
      try {
        const p = await api.preview(takeId, opts);
        if (mine === requestId) { preview = p; error = null; }
      } catch (e) {
        if (mine === requestId) error = (e as Error).message;
      } finally {
        if (mine === requestId) loading = false;
      }
    }, preview ? 250 : 0);
    // Remember the clean-up as the default for the next take.
    prefs.cleanup = { fps: opts.fps, smoothing: opts.smoothing, root_mode: opts.root_mode };
  });

  async function rename() {
    if (!take) return;
    const t = await attempt(() => api.renameTake(take!.id, newName), "Couldn't rename");
    if (t) { take = t; library.upsert(t); }
    renaming = false;
  }

  async function remove() {
    if (!take) return;
    await attempt(() => api.deleteTake(take!.id), "Couldn't delete");
    library.remove(take.id);
    toast("info", `Deleted ${take.name}`);
    confirmDelete = false;
    goto("/library");
  }

  useButton("b", () => {
    if (!pageHasFocus()) return false;
    goto("/library");
  });
</script>

<div class="take">
  <div class="main">
    <div class="head">
      <a class="back" href="/library" aria-label="Back to library"><Icon name="chevronLeft" /></a>
      <div class="title">
        <h2>{take?.name ?? "…"}</h2>
        {#if take}
          <span class="faint meta">
            {date(take.created)} · {duration(take.duration)} · {take.frame_count} frames
            {#if take.source.file}· {take.source.file}{/if}
          </span>
        {/if}
      </div>
      {#if take}
        <Button size="sm" variant="ghost" icon="edit" onclick={() => { newName = take!.name; renaming = true; }}>Rename</Button>
        <Button size="sm" variant="danger" icon="trash" onclick={() => (confirmDelete = true)}>Delete</Button>
      {/if}
    </div>
    <div class="player">
      {#if error && !preview}
        <div class="error"><Icon name="alert" size={28} /><b>Can't play this take</b><span class="muted">{error}</span></div>
      {:else}
        <Playback {preview} {loading} video={take?.video ? api.videoUrl(take.id) : null} />
      {/if}
    </div>
  </div>

  <aside class="inspector">
    {#if take}
      <Panel title="Tracking coverage" icon="capture">
        <div class="coverage">
          <div><b class="mono">{percent(take.coverage.body)}</b><span class="faint">Body</span></div>
          <div><b class="mono left">{percent(take.coverage.left)}</b><span class="faint">Left hand</span></div>
          <div><b class="mono right">{percent(take.coverage.right)}</b><span class="faint">Right hand</span></div>
        </div>
      </Panel>
      <Panel title="Clean-up" icon="sliders">
        <CleanupControls bind:options defaultFov={take.source.fov ?? 65} />
      </Panel>
      <Panel title="Export" icon="download">
        <ExportPanel {take} {options} />
      </Panel>
    {/if}
  </aside>
</div>

<Dialog bind:open={renaming} title="Rename take" width={400}>
  <form onsubmit={e => { e.preventDefault(); rename(); }}>
    <!-- svelte-ignore a11y_autofocus -->
    <input class="text" bind:value={newName} autofocus data-autofocus />
  </form>
  {#snippet footer()}
    <Button variant="ghost" onclick={() => (renaming = false)}>Cancel</Button>
    <Button variant="primary" onclick={rename} disabled={!newName.trim()}>Rename</Button>
  {/snippet}
</Dialog>

<Dialog bind:open={confirmDelete} title="Delete {take?.name}?" width={400}>
  <p class="muted">The take{take?.video ? " and its video" : ""} will be removed from the library. This can't be undone.</p>
  {#snippet footer()}
    <Button variant="ghost" onclick={() => (confirmDelete = false)} data-autofocus>Keep it</Button>
    <Button variant="danger" icon="trash" onclick={remove}>Delete</Button>
  {/snippet}
</Dialog>

<style>
  .take { height: 100%; display: grid; grid-template-columns: 1fr 340px; gap: 14px; padding: 14px; }
  .main { min-width: 0; min-height: 0; display: flex; flex-direction: column; gap: 12px; }
  .head { display: flex; align-items: center; gap: 0.6rem; }
  .back { width: 34px; height: 34px; display: grid; place-items: center; border-radius: var(--radius-sm); color: var(--text-2); border: 1px solid var(--line); }
  .back:hover { color: var(--text); background: var(--panel); }
  .title { display: flex; flex-direction: column; min-width: 0; margin-right: auto; }
  h2 { font-size: 18px; }
  .meta { font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .player { flex: 1; min-height: 0; }
  .error { height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 0.4rem; border: 1px solid var(--line); border-radius: var(--radius); color: #ff8a95; }
  .error b { color: var(--text); }
  .inspector { min-height: 0; overflow: auto; display: flex; flex-direction: column; gap: 12px; }
  .coverage { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0.5rem; text-align: center; }
  .coverage div { display: flex; flex-direction: column; gap: 2px; font-size: 12px; }
  .coverage b { font-size: 18px; }
  .left { color: var(--left); }
  .right { color: var(--right); }
  .text { width: 100%; height: 38px; padding: 0 0.7rem; border-radius: var(--radius-sm); border: 1px solid var(--line-strong); background: var(--bg-raised); outline: none; }
  .text:focus { border-color: var(--accent); }
  @media (max-width: 1100px) { .take { grid-template-columns: 1fr; height: auto; } .player { height: 70vh; } }
</style>
