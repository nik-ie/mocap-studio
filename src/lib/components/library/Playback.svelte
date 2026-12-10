<script lang="ts">
  // Plays back a take's solved skeleton — exactly what the BVH export will contain — on a 3D
  // stage, beside the source video for imported takes, kept in sync with it.
  import { onMount, untrack } from "svelte";
  import * as THREE from "three";
  import { clock } from "$lib/format";
  import { useButton } from "$lib/gamepad/gamepad.svelte";
  import { useHints } from "$lib/gamepad/hints.svelte";
  import { prefs } from "$lib/stores/prefs.svelte";
  import type { Figure } from "$lib/three/figure";
  import { previewFigure } from "$lib/three/rigs";
  import { Stage } from "$lib/three/stage";
  import type { Preview, Rotation } from "$lib/types";
  import Icon from "../ui/Icon.svelte";
  import Segmented from "../ui/Segmented.svelte";

  let { preview, video = null, rotate = 0, loading = false }:
    { preview: Preview | null; video?: string | null; rotate?: Rotation; loading?: boolean } = $props();

  let el: HTMLDivElement;
  let videoEl: HTMLVideoElement | undefined = $state();
  let stage: Stage | null = null;
  let figure: Figure | null = null;
  let playing = $state(true);
  let loop = $state(true);
  let speed = $state(1);
  let time = $state(0);
  let showVideo = $state(true);
  let videoError = $state(false);
  // The video is shown turned the way it was tracked, so it lines up with the skeleton.
  let videoBox: HTMLDivElement | undefined = $state();
  let natural = $state({ w: 0, h: 0 });
  let box = $state({ w: 0, h: 0 });
  const videoStyle = $derived.by(() => {
    if (!natural.w || !box.w) return `transform: rotate(${rotate}deg)`;
    const side = rotate === 90 || rotate === 270;
    const rw = side ? natural.h : natural.w, rh = side ? natural.w : natural.h;
    const s = Math.min(box.w / rw, box.h / rh);
    return `width: ${natural.w * s}px; height: ${natural.h * s}px; transform: rotate(${rotate}deg)`;
  });
  $effect(() => {
    if (!videoBox) return;
    const el = videoBox;
    const ro = new ResizeObserver(() => (box = { w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  });

  const frames = $derived(preview?.frames.length ?? 0);
  const length = $derived(preview ? Math.max(frames - 1, 0) / preview.fps : 0);
  const buffer = new Float32Array(3 * 64);
  // Joints the camera keeps in view.
  const framed = $derived(preview ? ["Hips", "Head", "LeftHand", "RightHand", "LeftFoot", "RightFoot"]
    .map(n => preview!.joints.indexOf(n)).filter(i => i >= 0) : []);

  onMount(() => {
    stage = new Stage(el);
    stage.padZoom = false; // triggers step through the take here
    const pts: THREE.Vector3[] = [];
    stage.onFrame = dt => {
      if (!preview || !figure || !frames) return;
      if (playing) {
        time += dt * speed;
        if (time > length) time = loop ? 0 : length;
        if (!loop && time >= length) playing = false;
      }
      // Interpolate between the two nearest frames for smooth slow motion.
      const f = Math.min(time * preview.fps, frames - 1);
      const i = Math.floor(f), k = f - i, a = preview.frames[i], b = preview.frames[Math.min(i + 1, frames - 1)];
      const n = a.length;
      const pos = n <= buffer.length ? buffer : new Float32Array(n);
      for (let j = 0; j < n; j++) pos[j] = a[j] + (b[j] - a[j]) * k;
      figure.group.scale.x = prefs.mirror ? -1 : 1;
      figure.update(pos);
      pts.length = 0;
      for (const j of framed) pts.push(new THREE.Vector3(pos[3 * j], pos[3 * j + 1], pos[3 * j + 2]));
      stage!.frame(pts.map(p => p.applyMatrix4(figure!.group.matrixWorld)), dt);
      syncVideo();
    };
    return () => { figure?.dispose(); stage?.dispose(); };
  });

  // Rebuild the figure when the skeleton changes (a new preview may have new bone lengths).
  $effect(() => {
    if (!preview || !stage) return;
    figure?.dispose();
    figure = previewFigure(preview);
    stage.scene.add(figure.group);
    untrack(() => { if (time > length) time = 0; });
  });

  function syncVideo() {
    const v = videoEl;
    if (!v || !showVideo || !v.duration) return;
    v.playbackRate = speed;
    if (playing && v.paused) v.play().catch(() => {});
    if (!playing && !v.paused) v.pause();
    if (Math.abs(v.currentTime - time) > (playing ? 0.15 : 0.01)) v.currentTime = Math.min(time, v.duration);
  }

  function seek(t: number) {
    time = Math.min(Math.max(t, 0), length);
  }
  function step(frames: number) {
    playing = false;
    if (preview) seek(Math.round(time * preview.fps + frames) / preview.fps);
  }

  useButton("y", () => { playing = !playing; });
  useButton("lt", () => step(-1));
  useButton("rt", () => step(1));
  useButton("r3", () => stage?.resetView());
  useHints(() => [
    { button: "y", label: playing ? "Pause" : "Play" },
    { button: "lt", label: "Step" },
    { button: "rt", label: "Step" },
  ]);
</script>

<svelte:window onkeydown={e => {
  if (e.target instanceof HTMLInputElement && e.target.type !== "range") return;
  if (e.key === " ") { e.preventDefault(); playing = !playing; }
  if (e.key === ",") step(-1);
  if (e.key === ".") step(1);
}} />

<div class="player">
  <div class="views" class:with-video={video && showVideo}>
    {#if video && showVideo}
      <div class="video" class:mirror={prefs.mirror} bind:this={videoBox}>
        <!-- svelte-ignore a11y_media_has_caption -->
        {#if videoError}
          <p class="no-video faint">This video's format can't be played in the browser, but the motion was extracted from it as normal.</p>
        {:else}
          <video bind:this={videoEl} src={video} muted playsinline preload="auto" style={videoStyle}
                 onloadedmetadata={e => (natural = { w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight })}
                 onerror={() => (videoError = true)}></video>
        {/if}
      </div>
    {/if}
    <div class="stage" bind:this={el}>
      {#if loading}<div class="loading">Solving skeleton…</div>{/if}
    </div>
  </div>

  <div class="transport">
    <button class="play" onclick={() => (playing = !playing)} aria-label={playing ? "Pause" : "Play"}>
      <Icon name={playing ? "pause" : "play"} size={18} />
    </button>
    <span class="mono t">{clock(time)}<span class="faint">.{String(Math.floor((time % 1) * 100)).padStart(2, "0")}</span></span>
    <input class="scrub" type="range" min="0" max={length || 1} step={preview ? 1 / preview.fps : 0.01}
           value={time} oninput={e => { playing = false; seek(+e.currentTarget.value); }}
           style="--pct: {length ? (time / length) * 100 : 0}%" aria-label="Position" />
    <span class="mono faint t">{clock(length)}</span>
    <div class="speed">
      <Segmented bind:value={speed} options={[{ value: 0.25, label: "¼×" }, { value: 0.5, label: "½×" }, { value: 1, label: "1×" }, { value: 2, label: "2×" }]} />
    </div>
    <button class="icon-btn" class:on={loop} onclick={() => (loop = !loop)} title="Loop" aria-pressed={loop}><Icon name="loop" size={17} /></button>
    {#if video}
      <button class="icon-btn" class:on={showVideo} onclick={() => (showVideo = !showVideo)} title="Show video" aria-pressed={showVideo}><Icon name="film" size={17} /></button>
    {/if}
  </div>
</div>

<style>
  .player { height: 100%; display: flex; flex-direction: column; border-radius: var(--radius); overflow: hidden; border: 1px solid var(--line); background: var(--viewport); }
  .views { flex: 1; min-height: 0; display: grid; }
  .views.with-video { grid-template-columns: 1fr 1fr; }
  .video { display: grid; place-items: center; background: #000; min-width: 0; min-height: 0; border-right: 1px solid var(--line); overflow: hidden; }
  .video.mirror { transform: scaleX(-1); }
  .video.mirror .no-video { transform: scaleX(-1); }
  video { max-width: none; max-height: none; flex: none; }
  .no-video { max-width: 280px; text-align: center; font-size: 13px; padding: 1rem; }
  .stage { position: relative; min-width: 0; min-height: 0; }
  .loading { position: absolute; top: 12px; left: 50%; transform: translateX(-50%); padding: 0.35rem 0.8rem; border-radius: 99px; background: var(--glass); color: var(--text-2); font-size: 12.5px; }
  .transport { display: flex; align-items: center; gap: 0.75rem; padding: 0.6rem 0.8rem; background: var(--panel); border-top: 1px solid var(--line); }
  .play { width: 38px; height: 38px; border-radius: 50%; border: 0; background: var(--accent); color: var(--accent-ink); display: grid; place-items: center; flex: none; }
  .t { font-size: 13px; min-width: 64px; }
  .scrub { flex: 1; -webkit-appearance: none; appearance: none; height: 22px; background: transparent; cursor: pointer; }
  .scrub::-webkit-slider-runnable-track { height: 5px; border-radius: 99px; background: linear-gradient(to right, var(--accent) var(--pct), var(--line-strong) var(--pct)); }
  .scrub::-webkit-slider-thumb { -webkit-appearance: none; width: 14px; height: 14px; border-radius: 50%; background: white; margin-top: -4.5px; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.35); }
  .scrub::-moz-range-track { height: 5px; border-radius: 99px; background: var(--line-strong); }
  .scrub::-moz-range-progress { height: 5px; border-radius: 99px; background: var(--accent); }
  .speed { width: 190px; }
  .icon-btn { width: 34px; height: 34px; border-radius: var(--radius-sm); border: 1px solid var(--line); background: var(--bg-raised); color: var(--text-3); display: grid; place-items: center; }
  .icon-btn.on { color: var(--accent); border-color: var(--accent-line); }
</style>
