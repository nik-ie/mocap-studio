<script lang="ts">
  import { flip } from "svelte/animate";
  import { fly } from "svelte/transition";
  import { dismiss, toasts } from "$lib/stores/toasts.svelte";
  import Icon from "../ui/Icon.svelte";
  const ICON = { info: "info", success: "check", error: "alert", record: "check" } as const;
</script>

<div class="toaster" aria-live="polite">
  {#each toasts as t (t.id)}
    <button class="toast {t.kind}" animate:flip={{ duration: 200 }} in:fly={{ x: 40, duration: 200 }}
            out:fly={{ x: 40, duration: 160 }} onclick={() => dismiss(t.id)} tabindex="-1">
      <Icon name={ICON[t.kind]} size={20} />
      <span><b>{t.title}</b>{#if t.detail}<small>{t.detail}</small>{/if}</span>
    </button>
  {/each}
</div>

<style>
  .toaster {
    position: fixed; right: 18px; bottom: 60px; z-index: 80; display: flex; flex-direction: column;
    gap: 8px; align-items: flex-end; pointer-events: none;
  }
  .toast {
    pointer-events: auto; display: flex; gap: 0.7rem; align-items: flex-start; text-align: left;
    max-width: 420px; padding: 0.8rem 1rem; border-radius: 12px; border: 1px solid var(--line-strong);
    background: rgba(28, 33, 41, 0.96); backdrop-filter: blur(8px); box-shadow: var(--shadow);
    font-size: 15px;
  }
  .toast span { display: flex; flex-direction: column; gap: 2px; }
  small { color: var(--text-2); font-size: 13px; }
  .success :global(svg), .record :global(svg) { color: var(--ok); }
  .error { border-color: rgba(255, 71, 87, 0.45); }
  .error :global(svg) { color: var(--rec); }
  .info :global(svg) { color: var(--accent); }
</style>
