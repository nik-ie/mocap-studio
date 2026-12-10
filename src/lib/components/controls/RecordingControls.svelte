<script lang="ts">
  import { prefs } from "$lib/stores/prefs.svelte";
  import Segmented from "../ui/Segmented.svelte";
  import Toggle from "../ui/Toggle.svelte";
</script>

<Segmented label="Countdown" bind:value={prefs.countdown}
           options={[{ value: 0, label: "Off" }, { value: 3, label: "3 s" }, { value: 5, label: "5 s" }, { value: 10, label: "10 s" }]} />
<Segmented label="Stop after" hint="for solo takes" bind:value={prefs.autoStop}
           options={[{ value: 0, label: "Manual" }, { value: 10, label: "10 s" }, { value: 30, label: "30 s" }, { value: 60, label: "60 s" }]} />
<Toggle label="Countdown beeps" bind:checked={prefs.sounds} />
