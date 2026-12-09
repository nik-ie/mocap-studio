<script lang="ts">
  // The camera's MJPEG stream with the tracked skeleton drawn over it. The stream is the raw
  // camera image; tracking runs on the rotated image, so the picture is rotated with CSS to
  // match and the overlay is drawn in the rotated frame.
  import { live } from "$lib/stores/live.svelte";
  import { prefs } from "$lib/stores/prefs.svelte";
  import Button from "../ui/Button.svelte";
  import Icon from "../ui/Icon.svelte";

  let box: HTMLDivElement | undefined = $state();
  let canvas: HTMLCanvasElement | undefined = $state();
  let size = $state({ w: 0, h: 0 });

  const camera = $derived(live.status?.camera);
  const rotate = $derived(live.settings?.rotate ?? 0);
  const sideways = $derived(rotate === 90 || rotate === 270);
  // Bust the image cache when the camera changes so the stream reconnects.
  const src = $derived(`/stream.mjpg?source=${encodeURIComponent(camera?.source ?? "")}`);
  const fw = $derived(camera?.width ? (sideways ? camera.height! : camera.width) : 16);
  const fh = $derived(camera?.height ? (sideways ? camera.width! : camera.height) : 9);

  $effect(() => {
    if (!box) return;
    const ro = new ResizeObserver(() => {
      const s = Math.min(box!.clientWidth / fw, box!.clientHeight / fh);
      size = { w: Math.floor(fw * s), h: Math.floor(fh * s) };
    });
    ro.observe(box);
    return () => ro.disconnect();
  });

  // Overlay: redrawn whenever a frame arrives.
  $effect(() => {
    const frame = live.frame, { w, h } = size;
    if (!canvas || !w) return;
    const dpr = devicePixelRatio;
    canvas.width = w * dpr; canvas.height = h * dpr;
    const ctx = canvas.getContext("2d")!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!frame?.pose || !prefs.overlay) return;
    ctx.lineCap = "round";
    const W = canvas.width, H = canvas.height;
    const line = (pts: number[][], edges: [number, number][], color: string, width: number, vis = 0.4) => {
      ctx.strokeStyle = color; ctx.lineWidth = width * dpr;
      ctx.beginPath();
      for (const [a, b] of edges) {
        const p = pts[a], q = pts[b];
        if ((p[2] ?? 1) < vis || (q[2] ?? 1) < vis) continue;
        ctx.moveTo(p[0] * W, p[1] * H); ctx.lineTo(q[0] * W, q[1] * H);
      }
      ctx.stroke();
    };
    const LEFT = new Set([11, 13, 15, 23, 25, 27, 29, 31]);
    const pose = frame.pose.image;
    const body = live.edges.pose.filter(([a, b]) => a >= 11 && b >= 11 && !(a >= 17 && a <= 22) && !(b >= 17 && b <= 22));
    line(pose, body.filter(([a, b]) => LEFT.has(a) && LEFT.has(b)), "#35c9e8", 3);
    line(pose, body.filter(([a, b]) => !LEFT.has(a) && !LEFT.has(b)), "#ff9a3c", 3);
    line(pose, body.filter(([a, b]) => LEFT.has(a) !== LEFT.has(b)), "#d9dee7", 3);
    if (frame.hands.left) line(frame.hands.left.image, live.edges.hand, "#35c9e8", 1.6);
    if (frame.hands.right) line(frame.hands.right.image, live.edges.hand, "#ff9a3c", 1.6);
    ctx.fillStyle = "#fff";
    for (const i of [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]) {
      const p = pose[i];
      if (p[2] < 0.4) continue;
      ctx.beginPath(); ctx.arc(p[0] * W, p[1] * H, 3.2 * dpr, 0, Math.PI * 2); ctx.fill();
    }
  });
</script>

<div class="feed" bind:this={box}>
  {#if camera?.ok}
    <div class="frame" class:mirror={prefs.mirror} style="width: {size.w}px; height: {size.h}px">
      <img {src} alt="Camera" style="--rot: {rotate}deg; width: {sideways ? size.h : size.w}px; height: {sideways ? size.w : size.h}px" />
      <canvas bind:this={canvas} style="width: {size.w}px; height: {size.h}px"></canvas>
    </div>
  {:else}
    <div class="empty">
      <Icon name="camera" size={36} />
      <h3>{camera?.source === "none" ? "Camera turned off" : "No camera"}</h3>
      {#if camera?.error}<p class="muted">{camera.error}</p>{/if}
      <div class="row">
        <Button href="/settings" icon="settings">Choose camera</Button>
        <Button href="/import" icon="import" variant="ghost">Import a video instead</Button>
      </div>
    </div>
  {/if}
</div>

<style>
  .feed { position: relative; width: 100%; height: 100%; display: grid; place-items: center; overflow: hidden; background: #050608; }
  .frame { position: relative; overflow: hidden; }
  .frame.mirror { transform: scaleX(-1); }
  img, canvas { position: absolute; left: 50%; top: 50%; }
  img { transform: translate(-50%, -50%) rotate(var(--rot)); }
  canvas { transform: translate(-50%, -50%); pointer-events: none; }
  .empty { display: flex; flex-direction: column; align-items: center; gap: 0.6rem; text-align: center; color: var(--text-2); padding: 2rem; max-width: 420px; }
  .empty h3 { color: var(--text); font-size: 16px; }
  .row { display: flex; gap: 0.5rem; margin-top: 0.5rem; }
</style>
