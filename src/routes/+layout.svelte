<script lang="ts">
  import "$lib/styles/app.css";
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { onMount, type Snippet } from "svelte";
  import HintBar from "$components/shell/HintBar.svelte";
  import NavRail from "$components/shell/NavRail.svelte";
  import QuickMenu from "$components/shell/QuickMenu.svelte";
  import RecordOverlay from "$components/shell/RecordOverlay.svelte";
  import StatusBar from "$components/shell/StatusBar.svelte";
  import Toaster from "$components/shell/Toaster.svelte";
  import { gamepad, Layer, useButton } from "$lib/gamepad/gamepad.svelte";
  import { activate, move } from "$lib/gamepad/nav";
  import { recorder } from "$lib/stores/recorder.svelte";
  import { theme } from "$lib/stores/theme.svelte";
  import { toast } from "$lib/stores/toasts.svelte";
  import { SECTIONS, sectionIndex } from "$lib/sections";

  let { children }: { children: Snippet } = $props();
  let quickMenu = $state(false);

  theme.start();

  onMount(() => {
    gamepad.start();
  });

  // Global controller bindings; pages and dialogs register their own on top.
  useButton(["up", "down", "left", "right"], b => move(b as "up"), Layer.app);
  useButton("a", () => activate(), Layer.app);
  useButton("start", () => recorder.toggle(), Layer.app);
  useButton(["lb", "rb"], b => {
    const i = sectionIndex(page.url.pathname);
    const next = SECTIONS[(i + (b === "rb" ? 1 : -1) + SECTIONS.length) % SECTIONS.length];
    goto(next.href);
  }, Layer.app);
  useButton("b", () => (document.activeElement as HTMLElement | null)?.blur(), Layer.app);

  // Big focus rings while driving with a controller (styles in app.css).
  $effect(() => {
    document.documentElement.dataset.input = gamepad.active ? "gamepad" : "pointer";
  });

  let wasConnected = false;
  $effect(() => {
    if (gamepad.connected && !wasConnected) toast("success", "Controller connected", "Press Start to record, Select for quick settings.");
    else if (!gamepad.connected && wasConnected) toast("info", "Controller disconnected");
    wasConnected = gamepad.connected;
  });

  function keydown(e: KeyboardEvent) {
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    // R records from the keyboard too (a presentation clicker can send it).
    if (e.key === "r" || e.key === "R") { e.preventDefault(); recorder.toggle(); }
    if (e.key === "q" || e.key === "Q") { e.preventDefault(); quickMenu = !quickMenu; }
  }
</script>

<svelte:window onkeydown={keydown} />
<svelte:head><title>Mocap Studio</title></svelte:head>

<div class="app">
  <NavRail />
  <div class="main">
    <StatusBar />
    <main>{@render children()}</main>
    <HintBar />
  </div>
</div>
<QuickMenu bind:open={quickMenu} />
<RecordOverlay />
<Toaster />

<style>
  .app { display: flex; height: 100vh; height: 100dvh; }
  /* Phones: the sections move to a tab bar along the bottom (see NavRail). */
  @media (max-width: 700px) { .app { flex-direction: column; } }
  .main { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; }
  main { flex: 1; min-height: 0; overflow: auto; }
</style>
