<script lang="ts">
  let { value, tone = "accent" }: { value: number | null; tone?: "accent" | "ok" | "rec" } = $props();
</script>

<div class="bar" class:indeterminate={value === null} role="progressbar"
     aria-valuenow={value === null ? undefined : Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100}>
  <div class="fill {tone}" style="width: {value === null ? 35 : Math.round(value * 1000) / 10}%"></div>
</div>

<style>
  .bar { height: 6px; border-radius: 99px; background: var(--line); overflow: hidden; }
  .fill { height: 100%; border-radius: inherit; background: var(--accent); transition: width 0.3s var(--ease); }
  .fill.ok { background: var(--ok); }
  .fill.rec { background: var(--rec); }
  .indeterminate .fill { animation: slide 1.2s infinite var(--ease); }
  @keyframes slide { from { transform: translateX(-100%); } to { transform: translateX(300%); } }
</style>
