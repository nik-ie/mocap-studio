<script lang="ts">
  import { api } from "$lib/api";
  import { prefs } from "$lib/stores/prefs.svelte";
  import type { CleanupOptions, ExportFormat, TakeMeta, Units } from "$lib/types";
  import Button from "../ui/Button.svelte";
  import Segmented from "../ui/Segmented.svelte";

  let { take, options }: { take: TakeMeta; options: CleanupOptions } = $props();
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
  const href = $derived(api.exportUrl(take.id, format, { ...options, units: prefs.units }));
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
<Button variant="primary" size="lg" icon="download" {href} download>Download .{format}</Button>

<style>
  .about { display: flex; flex-direction: column; gap: 0.2rem; padding: 0.7rem 0.8rem; border-radius: var(--radius-sm); background: var(--bg-raised); border: 1px solid var(--line); }
  .about p { font-size: 13px; }
  .apps { font-size: 12px !important; }
</style>
