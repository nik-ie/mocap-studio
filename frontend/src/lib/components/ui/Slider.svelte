<script lang="ts">
  // A labelled range with its value shown. Controller: left/right step it.
  let { value = $bindable(), min, max, step = 1, label, hint, format = (v: number) => String(v),
        disabled = false, onchange }: {
    value: number; min: number; max: number; step?: number; label: string; hint?: string;
    format?: (v: number) => string; disabled?: boolean; onchange?: (v: number) => void;
  } = $props();

  const pct = $derived(((value - min) / (max - min)) * 100);
</script>

<label class="slider" class:disabled>
  <span class="head">
    <span class="label">{label}</span>
    <span class="value mono">{format(value)}</span>
  </span>
  <input type="range" {min} {max} {step} {disabled} bind:value style="--pct: {pct}%"
         onchange={() => onchange?.(value)} />
  {#if hint}<span class="hint">{hint}</span>{/if}
</label>

<style>
  .slider { display: flex; flex-direction: column; gap: 0.35rem; }
  .slider.disabled { opacity: 0.45; }
  .head { display: flex; justify-content: space-between; align-items: baseline; }
  .label { font-weight: 500; }
  .value { color: var(--accent); font-size: 13px; }
  .hint { color: var(--text-3); font-size: 12px; }
  input {
    -webkit-appearance: none; appearance: none; width: 100%; height: 22px; background: transparent;
    margin: 0; border-radius: 99px; cursor: pointer;
  }
  input::-webkit-slider-runnable-track {
    height: 4px; border-radius: 99px;
    background: linear-gradient(to right, var(--accent) var(--pct), var(--line-strong) var(--pct));
  }
  input::-moz-range-track { height: 4px; border-radius: 99px; background: var(--line-strong); }
  input::-moz-range-progress { height: 4px; border-radius: 99px; background: var(--accent); }
  input::-webkit-slider-thumb {
    -webkit-appearance: none; width: 16px; height: 16px; border-radius: 50%; background: white;
    margin-top: -6px; box-shadow: 0 1px 4px rgba(0, 0, 0, 0.5);
  }
  input::-moz-range-thumb { width: 16px; height: 16px; border: 0; border-radius: 50%; background: white; }
</style>
