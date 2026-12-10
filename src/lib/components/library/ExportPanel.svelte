<script lang="ts">
  // Export a take: the files are made here in the browser (by the solver worker) and downloaded.
  import { FORMATS as FILE_TYPES } from "$lib/mocap";
  import { solveExport } from "$lib/mocap/client";
  import { prefs } from "$lib/stores/prefs.svelte";
  import { attempt } from "$lib/stores/toasts.svelte";
  import type { CleanupOptions, ExportFormat, TakeDocument, Units } from "$lib/types";
  import Button from "../ui/Button.svelte";
  import Segmented from "../ui/Segmented.svelte";

  let { doc, options }: { doc: TakeDocument; options: CleanupOptions } = $props();
  let busy = $state(false);
  let format: ExportFormat = $state("bvh");

  const FORMATS: { value: ExportFormat; label: string; title: string; body: string; apps: string }[] = [
    { value: "bvh", label: "BVH", title: "Skeleton animation",
      body: "A humanoid rig (Mixamo bone names) with joint rotations, at your size.",
      apps: "Blender, Maya, MotionBuilder, Unity, Unreal, Cascadeur" },
    { value: "c3d", label: "C3D", title: "Marker trajectories",
      body: "Every tracked point (33 body, 21 per hand) in millimetres, Z up.",
      apps: "Mokka, Visual3D, OpenSim, Vicon/Qualisys tools, MotionBuilder" },
    { value: "json", label: "JSON", title: "Raw take",
      body: "The take exactly as tracked, to load back into Mocap Studio.",
      apps: "Mocap Studio, your own scripts" },
  ];
  const current = $derived(FORMATS.find(f => f.value === format)!);

  async function download() {
    busy = true;
    await attempt(async () => {
      const data = await solveExport(doc, format, { ...$state.snapshot(options), units: prefs.units });
      const blob = new Blob([data as BlobPart], { type: FILE_TYPES[format].mime });
      const url = URL.createObjectURL(blob);
      const a = Object.assign(document.createElement("a"), {
        href: url,
        download: `${doc.name.replace(/[^\w\- ]+/g, "").trim().replace(/ /g, "_") || "take"}.${FILE_TYPES[format].ext}`,
      });
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    }, "Couldn't export the take");
    busy = false;
  }
</script>

<Segmented bind:value={format} options={FORMATS.map(f => ({ value: f.value, label: f.label }))} />
<div class="about">
  <b>{current.title}</b>
  <p class="muted">{current.body}</p>
  <p class="apps faint">Opens in {current.apps}</p>
</div>
{#if format === "bvh"}
  <Segmented label="Units" bind:value={prefs.units}
             options={(["cm", "m", "mm", "in"] as Units[]).map(u => ({ value: u, label: u }))}
             hint={prefs.units === "cm" ? "In Blender, import with Scale 0.01" : prefs.units === "m" ? "Blender-ready at scale 1" : ""} />
{/if}
<Button variant="primary" size="lg" icon="download" onclick={download} disabled={busy}>{busy ? "Preparing…" : `Download .${format}`}</Button>

<style>
  .about { display: flex; flex-direction: column; gap: 0.2rem; padding: 0.7rem 0.8rem; border-radius: var(--radius-sm); background: var(--bg-raised); border: 1px solid var(--line); }
  .about p { font-size: 13px; }
  .apps { font-size: 12px !important; }
</style>
