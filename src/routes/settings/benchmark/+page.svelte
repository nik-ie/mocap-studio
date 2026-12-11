<script lang="ts">
  // Benchmark this device: how fast pages, models and tracking load, how long each model takes
  // per frame on the GPU and CPU, live tracking end to end, and the solver on a 60 s take.
  // Results can be copied as JSON. `?auto` starts a run straight away (for automated tests).
  import { onDestroy, onMount } from "svelte";
  import { page } from "$app/state";
  import Button from "$components/ui/Button.svelte";
  import DropZone from "$components/import/DropZone.svelte";
  import Panel from "$components/ui/Panel.svelte";
  import Segmented from "$components/ui/Segmented.svelte";
  import Toggle from "$components/ui/Toggle.svelte";
  import {
    benchLive, benchModel, benchSolver, cameraFrames, device, loadResult, videoFrames,
    type Frames, type LiveResult, type LoadResult, type ModelResult, type SolverResult,
  } from "$lib/bench/bench";
  import { toast } from "$lib/stores/toasts.svelte";
  import type { Delegate } from "$lib/tracking/tracker";
  import type { Quality, TakeFrame } from "$lib/types";

  type Source = "camera" | "video";
  let source = $state<Source>("camera");
  let file: File | null = $state(null);
  let cpu = $state(true);
  let running = $state(false);
  let step = $state("");
  let error = $state<string | null>(null);
  let results = $state<{
    device: ReturnType<typeof device>; frames?: { source: string; width: number; height: number; fps: number; count: number };
    load?: LoadResult; models: ModelResult[]; live?: LiveResult; solver?: SolverResult; finished?: string;
  } | null>(null);
  let stream: MediaStream | null = null;

  const QUALITIES: Quality[] = ["lite", "full", "heavy"];
  const FRAMES = 30;

  async function openCamera(): Promise<HTMLVideoElement> {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false, video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
    });
    const video = Object.assign(document.createElement("video"), { muted: true, playsInline: true, srcObject: stream });
    await video.play();
    return video;
  }

  function closeCamera() {
    stream?.getTracks().forEach(t => t.stop());
    stream = null;
  }

  async function run() {
    running = true; error = null;
    results = { device: device(), models: [] };
    let video: HTMLVideoElement | null = null;
    try {
      let frames: Frames;
      if (source === "camera") {
        step = "Opening the camera…";
        video = await openCamera();
        step = `Capturing ${FRAMES} frames (stand in view)…`;
        await new Promise(r => setTimeout(r, 1000)); // let exposure settle
        frames = await cameraFrames(video, FRAMES);
      } else {
        if (!file) throw new Error("Choose a video first");
        step = `Reading ${FRAMES} frames from the video…`;
        frames = await videoFrames(file, FRAMES);
      }
      results.frames = { source: frames.source, width: frames.width, height: frames.height, fps: frames.fps, count: frames.bitmaps.length };

      let sample: TakeFrame[] = [];
      const delegates: Delegate[] = cpu ? ["GPU", "CPU"] : ["GPU"];
      for (const delegate of delegates)
        for (const quality of QUALITIES)
          for (const hands of [false, true]) {
            step = `Tracking with ${quality}${hands ? " + hands" : ""} on the ${delegate}…`;
            const { result, detections } = await benchModel(frames, quality, hands, delegate);
            results.models.push(result);
            if (quality === "full" && hands && delegate === "GPU") sample = detections;
          }
      results.load = loadResult();
      frames.bitmaps.forEach(b => b.close());

      if (video) {
        step = "Live tracking for 10 s (Full + hands, as the Capture page runs)…";
        results.live = await benchLive(video, "full", true, 10);
      }
      step = "Solving and exporting a 60 s take…";
      results.solver = await benchSolver(sample, frames.width, frames.height);
      results.finished = new Date().toISOString();
      step = "Done";
    } catch (err) {
      error = (err as Error).message;
      step = "";
    } finally {
      closeCamera();
      running = false;
      (window as unknown as { __bench: unknown }).__bench = $state.snapshot(results);
    }
  }

  async function copy() {
    await navigator.clipboard.writeText(JSON.stringify($state.snapshot(results), null, 2));
    toast("success", "Results copied", "Paste them anywhere to share.");
  }

  function download() {
    const blob = new Blob([JSON.stringify($state.snapshot(results), null, 2)], { type: "application/json" });
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: "mocap-benchmark.json" });
    a.click();
  }

  onMount(() => { if (page.url.searchParams.has("auto")) run(); });
  onDestroy(closeCamera);

  const ms = (x: number | null | undefined) => (x === null || x === undefined || Number.isNaN(x) ? "–" : `${x} ms`);
</script>

<div class="bench">
  <Panel title="Benchmark this device" icon="sliders">
    <p class="muted">Measures loading, tracking speed for every body model on the GPU and CPU, live tracking as the Capture page runs it, and solving a 60-second take. Takes one to three minutes. Stand in view of the camera, or use a video with one person in it.</p>
    <Segmented label="Frames from" bind:value={source}
               options={[{ value: "camera" as Source, label: "Camera" }, { value: "video" as Source, label: "A video" }]} />
    {#if source === "video"}
      <DropZone accept="video/*" onfiles={fs => (file = fs[0])} title={file ? file.name : "Choose a video"} detail="Only read here; nothing is uploaded." />
    {/if}
    <Toggle label="Include the CPU" hint="Slower; shows what devices without WebGL get" bind:checked={cpu} />
    <div class="row">
      <Button variant="primary" icon="capture" onclick={run} disabled={running || (source === "video" && !file)}>{running ? "Running…" : "Run benchmark"}</Button>
      {#if results?.finished}
        <Button icon="download" onclick={copy}>Copy results</Button>
        <Button variant="ghost" icon="download" onclick={download}>Save .json</Button>
      {/if}
    </div>
    {#if step}<p class="step">{step}</p>{/if}
    {#if error}<p class="error">{error}</p>{/if}
  </Panel>

  {#if results}
    <Panel title="Device" icon="settings">
      <dl>
        <dt>GPU</dt><dd>{results.device.gpu}</dd>
        <dt>CPU cores</dt><dd>{results.device.cores ?? "–"}</dd>
        <dt>Memory</dt><dd>{results.device.memoryGB ? `${results.device.memoryGB} GB or more` : "–"}</dd>
        <dt>Screen</dt><dd>{results.device.screen}</dd>
        {#if results.frames}<dt>Frames</dt><dd>{results.frames.count} from the {results.frames.source}, {results.frames.width}×{results.frames.height}, {results.frames.fps} fps</dd>{/if}
        <dt>Browser</dt><dd class="small">{results.device.userAgent}</dd>
      </dl>
    </Panel>

    {#if results.models.length}
      <Panel title="Tracking cost per frame" icon="capture">
        <div class="scroll"><table>
          <thead><tr><th>Model</th><th>Hands</th><th>Delegate</th><th title="Model download or cache, and compile; the first also compiles the WebAssembly runtime">Setup</th><th>First</th><th>Median</th><th>95th pct</th><th>Max fps</th><th>Body found</th></tr></thead>
          <tbody>
            {#each results.models as m}
              <tr><td>{m.quality}</td><td>{m.hands ? "yes" : "no"}</td><td>{m.delegate}</td><td>{ms(m.initMs)}</td><td>{ms(m.firstMs)}</td>
                  <td><b>{ms(m.medianMs)}</b></td><td>{ms(m.p95Ms)}</td><td>{m.fps}</td><td>{Math.round(m.bodyFound * 100)}%</td></tr>
            {/each}
          </tbody>
        </table></div>
      </Panel>
    {/if}

    {#if results.live}
      {@const l = results.live}
      <Panel title="Live tracking (Full + hands)" icon="record">
        <dl>
          <dt>Camera</dt><dd>{l.width}×{l.height}, delivering {l.cameraFps} fps</dd>
          <dt>Tracked</dt><dd><b>{l.trackedFps} fps</b></dd>
          <dt>Per frame</dt><dd>{ms(l.detectMedianMs)} median, {ms(l.detectP95Ms)} 95th percentile</dd>
          <dt>Main thread</dt><dd>{Math.round(l.mainThreadShare * 100)}% busy tracking</dd>
          <dt>Repaints</dt><dd>95th-percentile gap {ms(l.paintP95Ms)}{l.longTasks !== null ? `, ${l.longTasks} tasks over 50 ms` : ""}</dd>
        </dl>
      </Panel>
    {/if}

    {#if results.load}
      <Panel title="Loading" icon="download">
        <dl>
          <dt>This page</dt><dd>{ms(results.load.pageLoadMs)}</dd>
          {#each results.load.assets as a}<dt>{a.file}</dt><dd>{a.kB} kB, {ms(a.ms)}{a.cached ? " (cached)" : ""}</dd>{/each}
        </dl>
      </Panel>
    {/if}

    {#if results.solver}
      {@const s = results.solver}
      <Panel title="Solver (60 s take, 1800 frames)" icon="library">
        <dl>
          <dt>Preview</dt><dd>{ms(s.previewMs)} (includes sending the take to the worker)</dd>
          <dt>BVH export</dt><dd>{ms(s.bvhMs)}, {s.bvhKB} kB</dd>
          <dt>C3D export</dt><dd>{ms(s.c3dMs)}, {s.c3dKB} kB</dd>
        </dl>
      </Panel>
    {/if}
  {/if}
</div>

<style>
  .bench { max-width: 980px; margin: 0 auto; padding: 14px; display: flex; flex-direction: column; gap: 12px; }
  .row { display: flex; gap: 8px; flex-wrap: wrap; }
  .step { color: var(--accent); }
  .error { color: var(--danger-text); }
  dl { display: grid; grid-template-columns: max-content 1fr; gap: 6px 16px; margin: 0; font-size: 13px; }
  dt { color: var(--text-3); }
  dd { margin: 0; overflow-wrap: anywhere; }
  .small { font-size: 11.5px; color: var(--text-2); }
  .scroll { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; font-variant-numeric: tabular-nums; }
  th, td { text-align: left; padding: 5px 8px; border-bottom: 1px solid var(--line); white-space: nowrap; }
  th { color: var(--text-3); font-weight: 500; }
</style>
