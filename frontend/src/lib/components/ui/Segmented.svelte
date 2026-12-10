<script lang="ts" generics="T extends string | number">
  // One-of-several choice. Controller: left/right step through the options.
  let { value = $bindable(), options, label, hint, disabled = false, onchange }: {
    value: T;
    options: { value: T; label: string; title?: string }[];
    label?: string;
    hint?: string;
    disabled?: boolean;
    onchange?: (v: T) => void;
  } = $props();

  const index = $derived(options.findIndex(o => o.value === value));

  function set(v: T) {
    if (disabled || v === value) return;
    value = v;
    onchange?.(v);
  }
  function step(d: number) {
    const next = index + d;
    if (next < 0 || next >= options.length) return false;
    set(options[next].value);
    return true;
  }
  function adjust(e: CustomEvent<number>) {
    if (step(e.detail)) e.preventDefault();
  }
  function keydown(e: KeyboardEvent) {
    if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && step(e.key === "ArrowLeft" ? -1 : 1)) e.preventDefault();
  }
  /** Pressing the control itself (controller A, or Space) moves to the next option, wrapping. */
  function cycle(e: MouseEvent) {
    if (e.target === e.currentTarget && !disabled) set(options[(index + 1) % options.length].value);
  }
</script>

<div class="field">
  {#if label}
    <div class="head"><span class="label">{label}</span>{#if hint}<span class="hint">{hint}</span>{/if}</div>
  {/if}
  <!-- One focus stop for the whole control; left/right (or clicks) pick an option. -->
  <div class="seg" role="radiogroup" aria-label={label} tabindex={disabled ? -1 : 0} onnavadjust={adjust}
       onkeydown={keydown} onclick={cycle}
       class:disabled style="--n: {options.length}; --i: {Math.max(index, 0)}">
    <span class="pill" class:hidden={index < 0}></span>
    {#each options as o}
      <button type="button" role="radio" aria-checked={o.value === value} tabindex="-1" title={o.title}
              class:active={o.value === value} onclick={() => set(o.value)} {disabled}>{o.label}</button>
    {/each}
  </div>
</div>

<style>
  .field { display: flex; flex-direction: column; gap: 0.4rem; }
  .head { display: flex; justify-content: space-between; gap: 0.5rem; align-items: baseline; }
  .label { font-weight: 500; }
  .hint { color: var(--text-3); font-size: 12px; }
  .seg {
    position: relative; display: grid; grid-template-columns: repeat(var(--n), 1fr);
    background: var(--bg-raised); border: 1px solid var(--line); border-radius: var(--radius-sm); padding: 3px;
  }
  .seg.disabled { opacity: 0.45; }
  .pill {
    position: absolute; top: 3px; bottom: 3px; left: 3px; width: calc((100% - 6px) / var(--n));
    transform: translateX(calc(100% * var(--i))); background: var(--pill);
    border: 1px solid var(--line-strong); border-radius: 5px; box-shadow: var(--pill-shadow); transition: transform 0.2s var(--ease);
  }
  .pill.hidden { display: none; }
  button {
    position: relative; z-index: 1; background: none; border: 0; height: 28px; padding: 0 0.4rem;
    color: var(--text-2); font-size: 13px; font-weight: 500; border-radius: 5px; white-space: nowrap;
  }
  button.active { color: var(--text); }
  button:focus { box-shadow: none !important; }
</style>
