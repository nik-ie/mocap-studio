<script lang="ts">
  // Live tracking settings: applied on the server, so every open page and the next take use them.
  import { live } from "$lib/stores/live.svelte";
  import { attempt } from "$lib/stores/toasts.svelte";
  import type { Quality, Rotation, Settings } from "$lib/types";
  import Segmented from "../ui/Segmented.svelte";
  import Slider from "../ui/Slider.svelte";
  import Toggle from "../ui/Toggle.svelte";

  let { camera = true }: { camera?: boolean } = $props();
  const s = $derived(live.settings);
  const set = (changes: Partial<Settings>) => attempt(() => live.update(changes), "Couldn't change setting");
</script>

{#if s}
  <Toggle label="Track the camera" hint="Off saves power between takes" checked={s.tracking}
          onchange={v => set({ tracking: v })} />
  <Segmented label="Body model" hint="Heavy is most accurate, Lite fastest" value={s.quality}
             options={[{ value: "lite" as Quality, label: "Lite" }, { value: "full" as Quality, label: "Full" }, { value: "heavy" as Quality, label: "Heavy" }]}
             onchange={v => set({ quality: v })} />
  <Toggle label="Track fingers" hint="21 points per hand" checked={s.hands} onchange={v => set({ hands: v })} />
  {#if camera}
    <Segmented label="Camera rotation" value={s.rotate}
               options={[0, 90, 180, 270].map(r => ({ value: r as Rotation, label: `${r}°` }))}
               onchange={v => set({ rotate: v })} />
    <Slider label="Camera field of view" hint="Horizontal; sets how travel and depth are measured" min={40} max={120}
            value={s.fov} format={v => `${v}°`} onchange={v => set({ fov: v })} />
  {/if}
{/if}
