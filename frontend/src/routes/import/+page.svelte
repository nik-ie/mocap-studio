<script lang="ts">
  // Import: turn your own video into a take. Tracking runs on the server, frame by frame, with
  // the most accurate model by default since it needn't keep up with real time.
  import DropZone from "$components/import/DropZone.svelte";
  import JobCard from "$components/import/JobCard.svelte";
  import Button from "$components/ui/Button.svelte";
  import Icon from "$components/ui/Icon.svelte";
  import Panel from "$components/ui/Panel.svelte";
  import Progress from "$components/ui/Progress.svelte";
  import Segmented from "$components/ui/Segmented.svelte";
  import Slider from "$components/ui/Slider.svelte";
  import Toggle from "$components/ui/Toggle.svelte";
  import { api } from "$lib/api";
  import { live } from "$lib/stores/live.svelte";
  import { toast } from "$lib/stores/toasts.svelte";
  import type { ImportOptions, Quality, Rotation } from "$lib/types";

  let files: File[] = $state([]);
  let uploading: { name: string; progress: number } | null = $state(null);
  const options: ImportOptions = $state({ quality: "heavy", hands: true, fov: 65, rotate: 0, stride: 1 });

  const jobs = $derived([...(live.status?.jobs ?? [])].reverse());

  function pick(list: File[]) {
    const videos = list.filter(f => f.type.startsWith("video/") || /\.(mp4|mov|m4v|webm|avi|mkv)$/i.test(f.name));
    if (videos.length < list.length) toast("error", "Only video files can be imported", "MP4, MOV, WebM, AVI or MKV.");
    files = [...files, ...videos];
  }

  async function start() {
    for (const file of files) {
      uploading = { name: file.name, progress: 0 };
      try {
        await api.startImport(file, { ...options }, p => { if (uploading) uploading.progress = p; });
      } catch (err) {
        toast("error", `Couldn't import ${file.name}`, (err as Error).message);
      }
    }
    uploading = null;
    files = [];
  }

  const size = (b: number) => (b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${(b / 1e6).toFixed(1)} MB`);
</script>

<div class="import">
  <div class="main">
    <DropZone accept="video/*,.mp4,.mov,.m4v,.webm,.avi,.mkv" onfiles={pick}
              title="Drop videos here, or click to choose"
              detail="MP4, MOV, WebM… One performer, whole body in view and a steady camera work best." />

    {#if files.length}
      <Panel title="Ready to import" icon="film">
        <ul class="files">
          {#each files as f, i}
            <li>
              <Icon name="film" size={16} /><span class="fname">{f.name}</span><span class="faint mono">{size(f.size)}</span>
              <button class="remove" aria-label="Remove {f.name}" onclick={() => files.splice(i, 1)} disabled={!!uploading}>
                <Icon name="x" size={14} />
              </button>
            </li>
          {/each}
        </ul>
        {#if uploading}
          <div class="upload">
            <span class="muted">Uploading {uploading.name}… {Math.round(uploading.progress * 100)}%</span>
            <Progress value={uploading.progress} />
          </div>
        {:else}
          <Button variant="primary" size="lg" icon="import" onclick={start} data-autofocus>
            Import {files.length > 1 ? `${files.length} videos` : "video"}
          </Button>
        {/if}
      </Panel>
    {/if}

    <section class="jobs">
      <h2>Imports</h2>
      {#each jobs as job (job.id)}
        <JobCard {job} />
      {:else}
        <p class="faint empty">Nothing imported yet. Each video becomes a take in the Library, with the video kept alongside it for review.</p>
      {/each}
    </section>
  </div>

  <aside class="inspector">
    <Panel title="Analysis" icon="sliders">
      <Segmented label="Body model" hint="Heavy: best, slowest" bind:value={options.quality}
                 options={[{ value: "lite" as Quality, label: "Lite" }, { value: "full" as Quality, label: "Full" }, { value: "heavy" as Quality, label: "Heavy" }]} />
      <Toggle label="Track fingers" bind:checked={options.hands} />
      <Segmented label="Frames" hint="Skip frames for speed" bind:value={options.stride}
                 options={[{ value: 1, label: "Every" }, { value: 2, label: "Every 2nd" }, { value: 3, label: "Every 3rd" }]} />
    </Panel>
    <Panel title="Camera" icon="camera">
      <Segmented label="Rotate video" hint="If it's sideways" bind:value={options.rotate}
                 options={[0, 90, 180, 270].map(r => ({ value: r as Rotation, label: `${r}°` }))} />
      <Slider label="Field of view" min={30} max={120} bind:value={options.fov} format={v => `${v}°`}
              hint="Phone main cameras are about 65–75°, ultra-wide 100°+. Sets how travel and depth are measured." />
    </Panel>
    <p class="note faint">Live tracking pauses while an import runs, so the import gets the whole CPU.</p>
  </aside>
</div>

<style>
  .import { height: 100%; display: grid; grid-template-columns: 1fr 340px; gap: 14px; padding: 14px; }
  .main { min-width: 0; overflow: auto; display: flex; flex-direction: column; gap: 14px; }
  .inspector { overflow: auto; display: flex; flex-direction: column; gap: 12px; }
  .files { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
  .files li { display: flex; align-items: center; gap: 0.55rem; padding: 0.5rem 0.65rem; background: var(--bg-raised); border-radius: var(--radius-sm); color: var(--text-2); }
  .fname { color: var(--text); flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .remove { background: none; border: 0; color: var(--text-3); padding: 3px; border-radius: 4px; }
  .remove:hover { color: var(--text); background: var(--panel-2); }
  .upload { display: flex; flex-direction: column; gap: 0.4rem; font-size: 13px; }
  .jobs { display: flex; flex-direction: column; gap: 10px; }
  .jobs h2 { font-size: 13px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--text-3); margin-top: 6px; }
  .empty { padding: 0.5rem 0; }
  .note { font-size: 12.5px; padding: 0 0.3rem; }
  @media (max-width: 1100px) { .import { grid-template-columns: 1fr; height: auto; } }
</style>
