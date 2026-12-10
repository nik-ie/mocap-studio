<script lang="ts">
  // Check a video before it's tracked: a still at any moment, rotated as tracking will see it,
  // with the pose found in it drawn on top; the four orientations side by side to pick from;
  // and a guess at which way up it goes. Used for new imports and for re-tracking an imported
  // take. Everything runs in the browser, on the video file itself.
  import { onDestroy, untrack } from "svelte";
  import { clock } from "$lib/format";
  import { drawRotated, VideoFile } from "$lib/media/video";
  import { bodyEdges, KEY_JOINTS } from "$lib/skeleton2d";
  import { importer } from "$lib/stores/importer.svelte";
  import { live } from "$lib/stores/live.svelte";
  import { stillTracker } from "$lib/tracking/inspector";
  import { uprightness, type RotationSuggestion } from "$lib/tracking/orientation";
  import type { Rotation, Vec3 } from "$lib/types";
  import Icon from "../ui/Icon.svelte";
  import Slider from "../ui/Slider.svelte";

  let { blob, cacheKey, duration, width, height, rotate = $bindable(0), auto = false, compact = false }: {
    blob: Blob;
    cacheKey: string; // identifies the video, so its rotation is only worked out once
    duration: number;
    width: number;   // the video's frame size, before rotation
    height: number;
    rotate?: Rotation;
    /** Take the suggested rotation automatically when the guess is confident. */
    auto?: boolean;
    compact?: boolean;
  } = $props();

  const ROTATIONS: Rotation[] = [0, 90, 180, 270];
  let t = $state(untrack(() => duration) / 2);
  let shownT = $state(untrack(() => duration) / 2); // the moment the stills show (debounced)
  let look: { pose: Vec3[] | null; upright: number | null } | null = $state(null);
  let lookFor = $state("");
  let suggestion: RotationSuggestion | null = $state(null);
  let checking = $state(true);
  let failed = $state<string | null>(null);
  let chosen = false; // the user picked a rotation themselves
  let video: VideoFile | null = $state(null);
  let still: HTMLCanvasElement | undefined = $state();
  const thumbs: HTMLCanvasElement[] = $state([]);

  const sideways = (r: Rotation) => r === 90 || r === 270;
  const aspect = $derived(sideways(rotate) ? height / width : width / height);
  const key = $derived(`${shownT.toFixed(2)}:${rotate}`);
  const edges = $derived(bodyEdges(live.edges.pose));

  // Open the video for stills.
  $effect(() => {
    const b = blob;
    let opened: VideoFile | null = null, gone = false;
    VideoFile.open(b).then(v => { if (gone) v.close(); else video = opened = v; })
      .catch(err => (failed = (err as Error).message));
    return () => { gone = true; opened?.close(); video = null; };
  });

  // The guess at which way up the video is (worked out once per video).
  $effect(() => {
    const b = blob, k = cacheKey;
    checking = true;
    importer.suggest(k, b).then(s => {
      suggestion = s;
      if (untrack(() => auto && !chosen) && s.rotate !== null && s.confident) rotate = s.rotate;
    }).catch(() => (suggestion = null)).finally(() => (checking = false));
  });

  // Follow the time slider without drawing a still on every step of a drag.
  $effect(() => {
    const target = t;
    const timer = setTimeout(() => (shownT = target), 140);
    return () => clearTimeout(timer);
  });

  // Draw the stills and look for the performer. One render at a time; a change while one runs
  // queues another.
  let rendering = false, again = false, destroyed = false;
  async function render() {
    if (rendering) { again = true; return; }
    rendering = true;
    try {
      do {
        again = false;
        const v = video, at = shownT, r = rotate, k = key;
        if (!v || !still) break;
        await v.seek(at);
        if (destroyed) return;
        drawRotated(still, v.el, v.width, v.height, r, 960);
        ROTATIONS.forEach((r2, i) => thumbs[i] && drawRotated(thumbs[i], v.el, v.width, v.height, r2, 240));
        const tracker = await stillTracker();
        const { pose } = tracker.detect(still, still.width, still.height);
        look = { pose: pose?.image ?? null, upright: pose ? uprightness(pose, still.width, still.height) : null };
        lookFor = k;
      } while (again);
    } catch (err) {
      failed = (err as Error).message;
    } finally {
      rendering = false;
    }
  }
  $effect(() => {
    void key; void video; void still;
    render();
  });
  onDestroy(() => (destroyed = true));

  // Rotations are clockwise; 270° reads better as a quarter turn left.
  const turn = (r: Rotation) => ({ 0: "", 90: "a quarter turn right", 180: "turning upside down", 270: "a quarter turn left" })[r];
  const caption = (r: Rotation) => ({ 0: "As filmed", 90: "90° right", 180: "180°", 270: "90° left" })[r];

  function choose(r: Rotation) {
    chosen = true;
    rotate = r;
  }

  const verdict = $derived.by(() => {
    if (failed) return { tone: "warn", text: failed };
    if (lookFor !== key || !look) return { tone: "", text: "Looking…" };
    if (!look.pose) return { tone: "warn", text: "No one found in this frame" };
    if ((look.upright ?? 0) < 0.5) return { tone: "warn", text: "Found someone, but they're not upright: try another rotation" };
    return { tone: "ok", text: "Performer found, standing upright" };
  });

  const advice = $derived.by(() => {
    if (checking) return "Checking which way up the video is…";
    if (!suggestion) return "Pick the orientation where the performer stands upright.";
    if (suggestion.rotate === null) return "Couldn't tell which way up this is. Pick the orientation where the performer stands upright.";
    const what = suggestion.rotate === 0 ? "is the right way up" : `needs ${turn(suggestion.rotate)}`;
    return `This video ${what}${suggestion.confident ? "" : " (probably)"}.`;
  });
</script>

<div class="check" class:compact>
  <div class="still-box">
    <div class="still" style="--ar: {aspect}">
      <canvas bind:this={still} aria-label="Frame at {clock(shownT)}"></canvas>
      {#if look?.pose && lookFor === key}
        <svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
          {#each [["left", edges.left], ["right", edges.right], ["centre", edges.centre]] as const as [side, list]}
            {#each list as [a, b]}
              {#if look.pose[a][2] > 0.4 && look.pose[b][2] > 0.4}
                <line class={side} x1={look.pose[a][0]} y1={look.pose[a][1]} x2={look.pose[b][0]} y2={look.pose[b][1]} />
              {/if}
            {/each}
          {/each}
          {#each KEY_JOINTS as i}
            {#if look.pose[i][2] > 0.4}
              <line class="dot" x1={look.pose[i][0]} y1={look.pose[i][1]} x2={look.pose[i][0]} y2={look.pose[i][1]} />
            {/if}
          {/each}
        </svg>
      {/if}
    </div>
  </div>
  <p class="verdict {verdict.tone}">
    <Icon name={verdict.tone === "ok" ? "check" : verdict.tone === "warn" ? "alert" : "clock"} size={15} />{verdict.text}
  </p>

  <Slider label="Moment" min={0} max={Math.max(duration, 0.01)} step={0.04} bind:value={t}
          format={v => `${clock(v)} / ${clock(duration)}`} />

  <div class="orientation">
    <div class="head">
      <span class="label">Orientation</span>
      <span class="advice faint">{advice}</span>
    </div>
    <div class="thumbs" role="radiogroup" aria-label="Orientation">
      {#each ROTATIONS as r}
        <button role="radio" aria-checked={rotate === r} class:selected={rotate === r} onclick={() => choose(r)}
                title={caption(r)}>
          <span class="thumb" style="--ar: {sideways(r) ? height / width : width / height}">
            <canvas bind:this={thumbs[ROTATIONS.indexOf(r)]}></canvas>
          </span>
          <span class="cap">
            {caption(r)}
            {#if suggestion?.rotate === r}<b class="tag">Suggested</b>{/if}
          </span>
        </button>
      {/each}
    </div>
  </div>
</div>

<style>
  .check { display: flex; flex-direction: column; gap: 0.8rem; min-width: 0; }
  .still-box { display: grid; place-items: center; background: var(--viewport); border-radius: var(--radius-sm); padding: 6px; }
  .still { position: relative; aspect-ratio: var(--ar); width: min(100%, calc(var(--still-h, 340px) * var(--ar))); }
  .compact .still { --still-h: 260px; }
  .still canvas { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; border-radius: 4px; }
  svg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; overflow: visible; }
  line { stroke-width: 3; stroke-linecap: round; vector-effect: non-scaling-stroke; }
  line.left { stroke: #35c9e8; }
  line.right { stroke: #ff9a3c; }
  line.centre { stroke: #d9dee7; }
  line.dot { stroke: white; stroke-width: 7; }
  .verdict { display: flex; align-items: center; gap: 0.4rem; font-size: 13px; color: var(--text-2); margin-top: -0.3rem; }
  .verdict.ok { color: var(--ok); }
  .verdict.warn { color: var(--warn); }
  .orientation { display: flex; flex-direction: column; gap: 0.5rem; }
  .head { display: flex; flex-direction: column; gap: 2px; }
  .label { font-weight: 500; }
  .advice { font-size: 12.5px; }
  .thumbs { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
  .thumbs button {
    display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 6px 6px 7px;
    border-radius: var(--radius-sm); border: 1px solid var(--line); background: var(--bg-raised); color: var(--text-2);
  }
  .thumbs button:hover { border-color: var(--hover-line); }
  .thumbs button.selected { border-color: var(--accent); background: var(--accent-soft); color: var(--text); box-shadow: 0 0 0 1px var(--accent); }
  .thumb { position: relative; display: block; width: 100%; height: 76px; background: var(--viewport); border-radius: 4px; overflow: hidden; }
  .thumb canvas { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
  .cap { display: flex; flex-direction: column; align-items: center; gap: 3px; font-size: 12px; font-weight: 500; }
  .tag { font-size: 10.5px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em; color: var(--accent); }
</style>
