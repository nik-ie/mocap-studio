<script lang="ts">
  import { prefs, type Layout } from "$lib/stores/prefs.svelte";
  import Segmented from "../ui/Segmented.svelte";
  import Toggle from "../ui/Toggle.svelte";
</script>

<Segmented label="Layout" bind:value={prefs.layout}
           options={[{ value: "split" as Layout, label: "Split" }, { value: "camera" as Layout, label: "Camera" }, { value: "3d" as Layout, label: "3D" }]} />
<Toggle label="Mirror view" hint="Move like your reflection" bind:checked={prefs.mirror} />
<Toggle label="Skeleton over camera" bind:checked={prefs.overlay} />
