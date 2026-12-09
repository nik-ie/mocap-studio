<script lang="ts">
  // A switch. Controller: A toggles; left/right set off/on.
  let { checked = $bindable(false), label, hint, disabled = false, onchange }:
    { checked?: boolean; label: string; hint?: string; disabled?: boolean; onchange?: (v: boolean) => void } = $props();

  function set(v: boolean) {
    if (disabled || v === checked) return;
    checked = v;
    onchange?.(v);
  }
  function adjust(e: Event) {
    const d = (e as CustomEvent<number>).detail;
    if ((d > 0) !== checked) { e.preventDefault(); set(d > 0); }
  }
</script>

<button type="button" class="toggle" role="switch" aria-checked={checked} {disabled}
        onclick={() => set(!checked)} onnavadjust={adjust}>
  <span class="text">
    <span class="label">{label}</span>
    {#if hint}<span class="hint">{hint}</span>{/if}
  </span>
  <span class="track" class:on={checked}><span class="thumb"></span></span>
</button>

<style>
  .toggle {
    display: flex; align-items: center; justify-content: space-between; gap: 1rem; width: 100%;
    background: none; border: 0; padding: 0.45rem 0.5rem; margin: 0 -0.5rem; width: calc(100% + 1rem);
    border-radius: var(--radius-sm); text-align: left;
  }
  .toggle:hover:not(:disabled) { background: rgba(255, 255, 255, 0.03); }
  .toggle:disabled { opacity: 0.45; cursor: default; }
  .text { display: flex; flex-direction: column; min-width: 0; }
  .label { font-weight: 500; }
  .hint { color: var(--text-3); font-size: 12px; }
  .track {
    flex: none; width: 36px; height: 20px; border-radius: 99px; background: var(--line-strong);
    position: relative; transition: background 0.18s var(--ease);
  }
  .track.on { background: var(--accent); }
  .thumb {
    position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%;
    background: white; transition: transform 0.18s var(--ease); box-shadow: 0 1px 3px rgba(0,0,0,.4);
  }
  .on .thumb { transform: translateX(16px); }
</style>
