<script lang="ts">
  // Import: turn your own video into a take. A video is opened first and checked here: a still
  // from any moment, which way up it goes (suggested automatically) and whether the performer is
  // found. Then it's tracked in this browser, frame by frame, with the most accurate model by
  // default since it needn't keep up with real time. Nothing is uploaded anywhere.
  import DropZone from "$components/import/DropZone.svelte";
  import JobCard from "$components/import/JobCard.svelte";
  import UploadCard from "$components/import/UploadCard.svelte";
  import Button from "$components/ui/Button.svelte";
  import Panel from "$components/ui/Panel.svelte";
  import Progress from "$components/ui/Progress.svelte";
  import Segmented from "$components/ui/Segmented.svelte";
  import Slider from "$components/ui/Slider.svelte";
  import Toggle from "$components/ui/Toggle.svelte";
  import { importer } from "$lib/stores/importer.svelte";
  import { attempt, toast } from "$lib/stores/toasts.svelte";
  import type { ImportOptions, Quality, Rotation } from "$lib/types";

  type Choice = { rotate: Rotation; name: string };

  let queue: File[] = $state([]);
  let opening: string | null = $state(null);
  let starting = $state(false);
  // The rotation and name picked for each staged upload (kept while you stay on the page).
  let choices: Record<string, Choice> = $state({});
  const options: Omit<ImportOptions, "rotate" | "name"> = $state({ quality: "heavy", hands: true, fov: 65, stride: 1 });

  const staged = $derived(importer.uploads);
  const jobs = $derived([...importer.jobs].filter(j => j.kind !== "retrack").reverse());

  $effect(() => {
    for (const u of staged) if (!choices[u.id]) choices[u.id] = { rotate: 0, name: "" };
  });

  function pick(list: File[]) {
    const videos = list.filter(f => f.type.startsWith("video/") || /\.(mp4|mov|m4v|webm|avi|mkv)$/i.test(f.name));
    if (videos.length < list.length) toast("error", "Only video files can be imported", "MP4, MOV, WebM, AVI or MKV.");
    queue.push(...videos);
    if (!opening) openQueue();
  }

  // Videos are opened one at a time; each becomes a card to check as soon as it's ready.
  async function openQueue() {
    while (queue.length) {
      const file = queue.shift()!;
      opening = file.name;
      try {
        await importer.stage(file);
      } catch (err) {
        toast("error", `Couldn't open ${file.name}`, (err as Error).message);
      }
    }
    opening = null;
  }

  async function start(ids: string[]) {
    starting = true;
    for (const id of ids) {
      const c = choices[id] ?? { rotate: 0, name: "" };
      await attempt(async () => importer.submit(id, { ...options, rotate: c.rotate, name: c.name.trim() || undefined }), "Couldn't start the import");
      delete choices[id];
    }
    starting = false;
  }

  const remove = (id: string) => importer.discard(id);
</script>

<div class="import">
  <div class="main">
    <DropZone accept="video/*,.mp4,.mov,.m4v,.webm,.avi,.mkv" onfiles={pick}
              compact={staged.length > 0}
              title="Drop videos here, or click to choose"
              detail="MP4, MOV, WebM… One performer, whole body in view and a steady camera work best. You'll check each video before it's tracked." />

    {#if opening}
      <div class="uploading">
        <span class="muted">Opening {opening}…{queue.length ? ` · ${queue.length} more waiting` : ""}</span>
        <Progress value={null} />
      </div>
    {/if}

    {#if staged.length}
      <section class="staged">
        <div class="section-head">
          <h2>Check before importing</h2>
          {#if staged.length > 1}
            <Button size="sm" variant="primary" icon="import" disabled={starting} onclick={() => start(staged.map(u => u.id))}>
              Import all {staged.length}
            </Button>
          {/if}
        </div>
        {#each staged as u (u.id)}
          {#if choices[u.id]}
            <UploadCard upload={u} bind:rotate={choices[u.id].rotate} bind:name={choices[u.id].name} busy={starting}
                        onimport={() => start([u.id])} onremove={() => remove(u.id)} />
          {/if}
        {/each}
      </section>
    {/if}

    <section class="jobs">
      <h2>Imports</h2>
      {#each jobs as job (job.id)}
        <JobCard {job} />
      {:else}
        <p class="faint empty">Nothing imported yet. Each video becomes a take in the Library, with the video kept alongside it for review, and for tracking again if anything needs changing.</p>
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
      <Slider label="Field of view" min={30} max={120} bind:value={options.fov} format={v => `${v}°`}
              hint="Phone main cameras are about 65–75°, ultra-wide 100°+. Sets how travel and depth are measured." />
    </Panel>
    <p class="note faint">These apply to every video imported from here; rotation is set per video. Videos are tracked in this browser and stay on this device. Keep this tab open while an import runs; live tracking pauses meanwhile so the import gets the GPU.</p>
  </aside>
</div>

<style>
  .import { height: 100%; display: grid; grid-template-columns: 1fr 340px; gap: 14px; padding: 14px; }
  .main { min-width: 0; overflow: auto; display: flex; flex-direction: column; gap: 14px; }
  .inspector { overflow: auto; display: flex; flex-direction: column; gap: 12px; }
  .uploading { display: flex; flex-direction: column; gap: 0.4rem; font-size: 13px; padding: 0.8rem 0.95rem; border-radius: var(--radius); background: var(--panel); border: 1px solid var(--line); }
  .staged, .jobs { display: flex; flex-direction: column; gap: 10px; }
  .section-head { display: flex; align-items: center; justify-content: space-between; margin-top: 6px; }
  h2 { font-size: 13px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--text-3); }
  .jobs h2 { margin-top: 6px; }
  .empty { padding: 0.5rem 0; }
  .note { font-size: 12.5px; padding: 0 0.3rem; }
  @media (max-width: 1100px) { .import { grid-template-columns: 1fr; height: auto; } }
</style>
