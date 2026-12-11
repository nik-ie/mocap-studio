<script lang="ts">
  import TrackingControls from "$components/controls/TrackingControls.svelte";
  import Button from "$components/ui/Button.svelte";
  import Icon from "$components/ui/Icon.svelte";
  import PadGlyph from "$components/ui/PadGlyph.svelte";
  import Panel from "$components/ui/Panel.svelte";
  import Segmented from "$components/ui/Segmented.svelte";
  import Toggle from "$components/ui/Toggle.svelte";
  import { gamepad } from "$lib/gamepad/gamepad.svelte";
  import { BINDINGS } from "$lib/gamepad/glyphs";
  import { live } from "$lib/stores/live.svelte";
  import { prefs, resetPrefs } from "$lib/stores/prefs.svelte";
  import type { ThemeChoice } from "$lib/stores/theme.svelte";
  import { toast } from "$lib/stores/toasts.svelte";

  import { onMount } from "svelte";

  const camera = $derived(live.camera);
  // The camera runs while this page is open, so the picker can name every camera (browsers
  // only give cameras' names once one is allowed) and show whether the chosen one works.
  onMount(() => live.acquire());

  function choose(id: string) {
    live.update({ camera: id });
    setTimeout(() => {
      const c = live.camera;
      if (c.ok) toast("success", "Camera switched", `${c.label ?? "Camera"} · ${c.width}×${c.height}`);
      else if (c.error) toast("error", "Camera unavailable", c.error);
    }, 1500);
  }
</script>

<div class="settings">
  <div class="col">
    <Panel title="Camera" icon="camera">
      <label class="field"><span>Camera</span>
        <select class="text" value={live.settings.camera} onchange={e => choose(e.currentTarget.value)}>
          <option value="">Browser default</option>
          {#each live.devices as d (d.id)}<option value={d.id}>{d.label}</option>{/each}
        </select>
        <small class="faint">Cameras on this device. The camera is used only while the Capture page or this one is open, or while recording; video never leaves this browser.</small>
      </label>
      <div class="row">
        <span class="status" class:ok={camera.ok}>
          <i></i>{camera.ok ? `${camera.label ?? "Connected"} · ${camera.width}×${camera.height}` : camera.error ?? (live.status === "starting" ? "Starting…" : "Not connected")}
        </span>
      </div>
    </Panel>

    <Panel title="Tracking" icon="capture">
      <TrackingControls />
      <div><Button size="sm" variant="ghost" icon="sliders" href="/settings/benchmark">Benchmark this device</Button></div>
    </Panel>

    <Panel title="Interface" icon="sliders">
      <Segmented label="Appearance" bind:value={prefs.theme}
                 options={[{ value: "system" as ThemeChoice, label: "System" }, { value: "light" as ThemeChoice, label: "Light" }, { value: "dark" as ThemeChoice, label: "Dark" }]} />
      <Toggle label="Controller hints" hint="Button reminders along the bottom" bind:checked={prefs.hints} />
      <Toggle label="Controller rumble" hint="On countdown, start and stop" bind:checked={prefs.haptics} />
      <Toggle label="Sounds" hint="Countdown beeps" bind:checked={prefs.sounds} />
      <Segmented label="Default BVH units" bind:value={prefs.units}
                 options={[{ value: "cm", label: "cm" }, { value: "m", label: "m" }, { value: "mm", label: "mm" }, { value: "in", label: "in" }]} />
      <div><Button size="sm" variant="ghost" icon="reset" onclick={() => { resetPrefs(); toast("info", "Preferences reset"); }}>Reset preferences</Button></div>
    </Panel>
  </div>

  <div class="col">
    <Panel title="Controller" icon="gamepad">
      {#if gamepad.connected}
        <div class="pad-status ok">
          <Icon name="gamepad" size={22} />
          <div><b>{gamepad.kind === "playstation" ? "PlayStation controller" : gamepad.kind === "xbox" ? "Xbox controller" : "Controller"}</b>
            <small class="faint">{gamepad.name}</small></div>
          <Button size="sm" onclick={() => gamepad.rumble(1, 1, 300)}>Test rumble</Button>
        </div>
      {:else}
        <div class="pad-status">
          <Icon name="gamepad" size={22} />
          <div><b>No controller</b>
            <small class="faint">Connect an Xbox or PlayStation controller by USB or Bluetooth, then press any button — browsers only reveal it after a press.</small></div>
        </div>
      {/if}
      <table>
        <tbody>
          {#each BINDINGS as b}
            <tr class:held={gamepad.held[b.button]}>
              <td class="glyphs">
                {#if b.button === "up"}<PadGlyph button="up" /><PadGlyph button="down" /><PadGlyph button="left" /><PadGlyph button="right" />
                {:else}<PadGlyph button={b.button} />{/if}
              </td>
              <td>{b.action}{#if b.where}<span class="faint"> · {b.where}</span>{/if}</td>
            </tr>
          {/each}
        </tbody>
      </table>
      <p class="faint small">Press buttons to test them: their row lights up. Keyboard: <kbd>R</kbd> record, <kbd>Q</kbd> quick settings, <kbd>Space</kbd> play/pause a take.</p>
    </Panel>
  </div>
</div>

<style>
  .settings { padding: 14px; display: grid; grid-template-columns: repeat(auto-fit, minmax(360px, 1fr)); gap: 14px; align-items: start; }
  .col { display: flex; flex-direction: column; gap: 14px; }
  .field { display: flex; flex-direction: column; gap: 0.35rem; font-weight: 500; }
  .field small { font-weight: 400; font-size: 12px; }
  .text { height: 36px; padding: 0 0.7rem; border-radius: var(--radius-sm); border: 1px solid var(--line-strong); background: var(--bg-raised); outline: none; }
  .text:focus { border-color: var(--accent); }
  .small { font-size: 12.5px; }
  .row { display: flex; align-items: center; gap: 0.8rem; }
  .status { display: inline-flex; align-items: center; gap: 0.45rem; color: var(--text-2); font-size: 13px; min-width: 0; }
  .status i { width: 8px; height: 8px; border-radius: 50%; background: var(--rec); flex: none; }
  .status.ok i { background: var(--ok); }
  .pad-status { display: flex; align-items: center; gap: 0.8rem; padding: 0.75rem; border-radius: var(--radius-sm); background: var(--bg-raised); border: 1px solid var(--line); color: var(--text-3); }
  .pad-status.ok { color: var(--ok); }
  .pad-status div { display: flex; flex-direction: column; flex: 1; min-width: 0; color: var(--text); }
  .pad-status small { overflow: hidden; text-overflow: ellipsis; }
  table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
  td { padding: 0.45rem 0.4rem; border-bottom: 1px solid var(--line); }
  tr.held td { background: var(--accent-soft); }
  .glyphs { width: 120px; white-space: nowrap; }
  .glyphs :global(.glyph + .glyph) { margin-left: 3px; }
  kbd { font: 600 11px var(--mono); padding: 1px 5px; border-radius: 4px; border: 1px solid var(--line-strong); background: var(--panel-2); }
</style>
