<script lang="ts">
  // Capture: watch the live tracking and record takes. The camera runs while this page is open.
  import { onMount } from "svelte";
  import { live } from "$lib/stores/live.svelte";
  import CameraFeed from "$components/capture/CameraFeed.svelte";
  import LiveViewport from "$components/capture/LiveViewport.svelte";
  import RecordBar from "$components/capture/RecordBar.svelte";
  import TrackingHealth from "$components/capture/TrackingHealth.svelte";
  import RecordingControls from "$components/controls/RecordingControls.svelte";
  import TrackingControls from "$components/controls/TrackingControls.svelte";
  import ViewControls from "$components/controls/ViewControls.svelte";
  import Button from "$components/ui/Button.svelte";
  import Panel from "$components/ui/Panel.svelte";
  import { useButton } from "$lib/gamepad/gamepad.svelte";
  import { useHints } from "$lib/gamepad/hints.svelte";
  import { prefs, type Layout } from "$lib/stores/prefs.svelte";
  import type { Stage } from "$lib/three/stage";

  let stage: Stage | undefined = $state();
  onMount(() => live.acquire());
  const LAYOUTS: Layout[] = ["split", "camera", "3d"];

  useButton("x", () => { prefs.layout = LAYOUTS[(LAYOUTS.indexOf(prefs.layout) + 1) % LAYOUTS.length]; });
  useButton("r3", () => stage?.resetView());
  useHints(() => [
    { button: "x", label: "Layout" },
    ...(prefs.layout !== "camera" ? [{ button: "r3" as const, label: "Reset view" }] : []),
  ]);
</script>

<div class="capture">
  <div class="stage-col">
    <div class="views {prefs.layout}">
      {#if prefs.layout !== "3d"}
        <div class="view"><CameraFeed /><span class="tag">Camera</span></div>
      {/if}
      {#if prefs.layout !== "camera"}
        <div class="view">
          <LiveViewport bind:stage />
          <span class="tag">3D · drag to orbit · double-click to re-frame</span>
        </div>
      {/if}
    </div>
    <RecordBar />
  </div>

  <aside class="inspector">
    <Panel title="Tracking" icon="capture"><TrackingHealth /></Panel>
    <Panel title="Recording" icon="record"><RecordingControls /></Panel>
    <Panel title="Model & camera" icon="sliders"><TrackingControls /></Panel>
    <Panel title="View" icon="split">
      <ViewControls />
      <Button size="sm" variant="ghost" icon="reset" onclick={() => stage?.resetView()} disabled={prefs.layout === "camera"}>Re-frame 3D view</Button>
    </Panel>
  </aside>
</div>

<style>
  .capture { height: 100%; display: grid; grid-template-columns: 1fr 340px; gap: 14px; padding: 14px; }
  .stage-col { min-width: 0; min-height: 0; display: flex; flex-direction: column; gap: 14px; }
  .views { flex: 1; min-height: 0; display: grid; gap: 14px; }
  .views.split { grid-template-columns: 1fr 1fr; }
  .view {
    position: relative; min-width: 0; min-height: 0; border-radius: var(--radius); overflow: hidden;
    border: 1px solid var(--line); background: var(--viewport);
  }
  .tag {
    position: absolute; left: 10px; top: 10px; padding: 3px 9px; border-radius: 99px; font-size: 11.5px;
    background: var(--glass); color: var(--text-2); pointer-events: none; backdrop-filter: blur(4px);
  }
  .inspector { min-height: 0; overflow: auto; display: flex; flex-direction: column; gap: 12px; padding-right: 2px; }
  @media (max-width: 1100px) {
    .capture { grid-template-columns: 1fr; overflow: auto; height: auto; }
    .views { min-height: 60vh; }
    .views.split { grid-template-columns: 1fr; grid-template-rows: 1fr 1fr; min-height: 90vh; }
  }
  /* Phones: the views and the record button fill the first screen; settings follow below. */
  @media (max-width: 700px) {
    .capture { padding: 10px; gap: 10px; }
    .stage-col { height: calc(100svh - 130px - env(safe-area-inset-top) - env(safe-area-inset-bottom)); gap: 10px; }
    .views, .views.split { min-height: 0; gap: 10px; }
  }
</style>
