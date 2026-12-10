<script lang="ts">
  // One take: play it back as it will export, tune the clean-up, export, rename or delete;
  // for an imported take, check its video's rotation and track it again.
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import CleanupControls from "$components/library/CleanupControls.svelte";
  import ExportPanel from "$components/library/ExportPanel.svelte";
  import JobCard from "$components/import/JobCard.svelte";
  import VideoCheck from "$components/import/VideoCheck.svelte";
  import Segmented from "$components/ui/Segmented.svelte";
  import Toggle from "$components/ui/Toggle.svelte";
  import Playback from "$components/library/Playback.svelte";
  import Button from "$components/ui/Button.svelte";
  import Dialog from "$components/ui/Dialog.svelte";
  import Icon from "$components/ui/Icon.svelte";
  import Panel from "$components/ui/Panel.svelte";
  import { date, duration, percent } from "$lib/format";
  import { useButton } from "$lib/gamepad/gamepad.svelte";
  import { pageHasFocus } from "$lib/gamepad/nav";
  import { library } from "$lib/stores/library.svelte";
  import { importer } from "$lib/stores/importer.svelte";
  import { solvePreview } from "$lib/mocap/client";
  import { prefs } from "$lib/stores/prefs.svelte";
  import { attempt, toast } from "$lib/stores/toasts.svelte";
  import type { CleanupOptions, Preview, Quality, Rotation, TakeDocument, TakeMeta } from "$lib/types";

  const id = $derived(page.params.id!);
  let take: TakeMeta | null = $state(null);
  let doc: TakeDocument | null = $state.raw(null); // every frame; raw, so it can go to the solver worker
  let videoUrl: string | null = $state(null);
  let videoBlob: Blob | null = $state.raw(null);
  let preview: Preview | null = $state(null);
  let error: string | null = $state(null);
  let loading = $state(false);
  let options: CleanupOptions = $state({ ...prefs.cleanup });
  let renaming = $state(false);
  let newName = $state("");
  let confirmDelete = $state(false);

  $effect(() => {
    const takeId = id;
    take = null; doc = null; preview = null; error = null; videoUrl = null; videoBlob = null;
    load(takeId);
  });

  async function load(takeId: string) {
    try {
      const [t, d] = await Promise.all([library.meta(takeId), library.document(takeId)]);
      if (takeId !== id) return;
      take = t; doc = d;
      if (t.video) {
        videoUrl = await library.videoUrl(takeId);
        videoBlob = await library.video(takeId);
      }
    } catch (e) {
      error = (e as Error).message;
    }
  }

  // Tracking the video again: the latest such job for this take, and the dialog to start one.
  const job = $derived(importer.jobs.findLast(j => j.kind === "retrack" && j.take_id === id) ?? null);
  const retrackActive = $derived(job?.state === "queued" || job?.state === "running");
  let retrackOpen = $state(false);
  let retrack = $state<{ rotate: Rotation; quality: Quality; hands: boolean }>({ rotate: 0, quality: "heavy", hands: true });
  let watching: string | null = null; // a re-track seen running while this page is open

  function openRetrack() {
    if (!take) return;
    retrack = { rotate: take.source.rotate ?? 0, quality: take.source.quality ?? "heavy", hands: take.source.hands ?? true };
    retrackOpen = true;
  }

  async function startRetrack() {
    const started = await attempt(() => importer.retrack(id, { ...retrack }), "Couldn't start tracking");
    if (started) retrackOpen = false;
  }

  // When a re-track finishes while you watch, load the new motion.
  $effect(() => {
    if (!job) return;
    if (job.state === "queued" || job.state === "running") { watching = job.id; return; }
    if (job.state !== "done" || job.id !== watching) return;
    watching = null;
    const takeId = id;
    Promise.all([library.meta(takeId), library.document(takeId)]).then(([t, d]) => {
      take = t; doc = d;
      toast("success", "Tracked again", `${t.name} now uses the new motion.`);
    }).catch(() => {});
  });

  // Re-solve the preview when the clean-up changes (debounced while dragging sliders).
  let timer: ReturnType<typeof setTimeout>;
  let requestId = 0;
  $effect(() => {
    const d = doc, opts = $state.snapshot(options);
    if (!d) return;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const mine = ++requestId;
      loading = true;
      try {
        const p = await solvePreview(d, opts);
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
    const t = await attempt(() => library.rename(take!.id, newName), "Couldn't rename");
    if (t) take = t;
    renaming = false;
  }

  async function remove() {
    if (!take) return;
    await attempt(() => library.remove(take!.id), "Couldn't delete");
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
        <Playback {preview} {loading} video={videoUrl} rotate={take?.source.rotate ?? 0} />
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
      {#if take.video}
        <Panel title="Source video" icon="film">
          <dl class="facts">
            <dt>Rotation</dt><dd>{({ 0: "As filmed", 90: "90° right", 180: "180°", 270: "90° left" })[take.source.rotate ?? 0]}</dd>
            <dt>Body model</dt><dd class="cap">{take.source.quality ?? "—"}</dd>
            <dt>Fingers</dt><dd>{take.source.hands === false ? "Not tracked" : "Tracked"}</dd>
          </dl>
          {#if job && (retrackActive || job.state === "failed")}
            <JobCard {job} />
          {/if}
          <Button icon="rotate" onclick={openRetrack} disabled={retrackActive}>Check rotation & track again</Button>
        </Panel>
      {/if}
      <Panel title="Clean-up" icon="sliders">
        <CleanupControls bind:options defaultFov={take.source.fov ?? 65} />
      </Panel>
      <Panel title="Export" icon="download">
        {#if doc}<ExportPanel {doc} {options} />{/if}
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

<Dialog bind:open={retrackOpen} title="Track {take?.name} again" width={680}>
  {#if take && retrackOpen && videoBlob}
    <VideoCheck blob={videoBlob} cacheKey="take:{take.id}" duration={take.duration}
                width={take.source.rotate === 90 || take.source.rotate === 270 ? take.source.height ?? 16 : take.source.width ?? 16}
                height={take.source.rotate === 90 || take.source.rotate === 270 ? take.source.width ?? 9 : take.source.height ?? 9}
                bind:rotate={retrack.rotate} compact />
    <div class="retrack-opts">
      <Segmented label="Body model" bind:value={retrack.quality}
                 options={[{ value: "lite" as Quality, label: "Lite" }, { value: "full" as Quality, label: "Full" }, { value: "heavy" as Quality, label: "Heavy" }]} />
      <Toggle label="Track fingers" bind:checked={retrack.hands} />
    </div>
    <p class="faint small">The take's motion is replaced with the new tracking; its name and video stay. Files you've already exported aren't affected.</p>
  {/if}
  {#snippet footer()}
    <Button variant="ghost" onclick={() => (retrackOpen = false)}>Cancel</Button>
    <Button variant="primary" icon="rotate" onclick={startRetrack} data-autofocus>Track again</Button>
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
  .error { height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 0.4rem; border: 1px solid var(--line); border-radius: var(--radius); color: var(--danger-text); }
  .error b { color: var(--text); }
  .inspector { min-height: 0; overflow: auto; display: flex; flex-direction: column; gap: 12px; }
  .coverage { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0.5rem; text-align: center; }
  .coverage div { display: flex; flex-direction: column; gap: 2px; font-size: 12px; }
  .coverage b { font-size: 18px; }
  .left { color: var(--left); }
  .right { color: var(--right); }
  .facts { display: grid; grid-template-columns: auto 1fr; gap: 0.35rem 1rem; margin: 0; font-size: 13px; }
  .facts dt { color: var(--text-3); }
  .facts dd { margin: 0; text-align: right; }
  .cap { text-transform: capitalize; }
  .retrack-opts { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; align-items: end; }
  .small { font-size: 12.5px; }
  .text { width: 100%; height: 38px; padding: 0 0.7rem; border-radius: var(--radius-sm); border: 1px solid var(--line-strong); background: var(--bg-raised); outline: none; }
  .text:focus { border-color: var(--accent); }
  @media (max-width: 1100px) { .take { grid-template-columns: 1fr; height: auto; } .player { height: 70vh; } }
</style>
