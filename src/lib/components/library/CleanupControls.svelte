<script lang="ts">
  // How the raw tracking is turned into the exported motion. Changes re-solve the preview, so
  // what you see is what you'll export.
  import type { CleanupOptions, RootMode } from "$lib/types";
  import Segmented from "../ui/Segmented.svelte";
  import Slider from "../ui/Slider.svelte";

  let { options = $bindable(), defaultFov }: { options: CleanupOptions; defaultFov: number } = $props();
  const fov = $derived(options.fov ?? defaultFov);
</script>

<Segmented label="Frame rate" bind:value={options.fps}
           options={[{ value: 24, label: "24" }, { value: 25, label: "25" }, { value: 30, label: "30" }, { value: 60, label: "60" }]} />
<Slider label="Smoothing" min={0} max={0.15} step={0.01} bind:value={options.smoothing}
        format={v => (v === 0 ? "Off" : `${Math.round(v * 1000)} ms`)}
        hint="Removes jitter; too much softens fast moves" />
<Segmented label="Root motion" bind:value={options.root_mode}
           options={[{ value: "grounded" as RootMode, label: "Grounded", title: "Travel across the floor, feet kept on it" },
                     { value: "full" as RootMode, label: "Full", title: "Travel and height as measured (keeps jumps)" },
                     { value: "in_place" as RootMode, label: "In place", title: "No travel" }]}
           hint={options.root_mode === "grounded" ? "Feet stay on the floor" : options.root_mode === "full" ? "Keeps jumps; may float" : "Stays on the spot"} />
<Slider label="Camera field of view" min={30} max={120} value={fov} format={v => `${v}°`}
        hint="Scales travel and depth" onchange={v => (options.fov = v)} />
