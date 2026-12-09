<script lang="ts">
  // A modal dialog. It is its own controller navigation scope: the d-pad stays inside it and B
  // (or Esc, or clicking outside) closes it.
  import type { Snippet } from "svelte";
  import { tick } from "svelte";
  import { Layer, useButton } from "$lib/gamepad/gamepad.svelte";
  import { focusFirst } from "$lib/gamepad/nav";
  import Icon from "./Icon.svelte";

  let { open = $bindable(false), title, width = 460, children, footer }:
    { open?: boolean; title: string; width?: number; children: Snippet; footer?: Snippet } = $props();
  let el: HTMLElement | undefined = $state();
  let returnTo: HTMLElement | null = null;

  $effect(() => {
    if (open) {
      returnTo = document.activeElement as HTMLElement;
      tick().then(() => el && focusFirst(el));
    } else if (returnTo) {
      returnTo.focus?.();
      returnTo = null;
    }
  });
  useButton("b", () => {
    if (!open) return false;
    open = false;
  }, Layer.overlay);
</script>

<svelte:window onkeydown={e => open && e.key === "Escape" && (open = false)} />

{#if open}
  <div class="backdrop" role="presentation" onclick={e => e.target === e.currentTarget && (open = false)}>
    <div class="dialog" role="dialog" aria-modal="true" aria-label={title} data-nav-scope bind:this={el}
         style="width: min({width}px, calc(100vw - 32px))">
      <header>
        <h2>{title}</h2>
        <button class="close" tabindex="-1" onclick={() => (open = false)} aria-label="Close"><Icon name="x" /></button>
      </header>
      <div class="body">{@render children()}</div>
      {#if footer}<footer>{@render footer()}</footer>{/if}
    </div>
  </div>
{/if}

<style>
  .backdrop {
    position: fixed; inset: 0; z-index: 50; background: rgba(5, 6, 8, 0.6); backdrop-filter: blur(3px);
    display: grid; place-items: center; animation: fade 0.15s var(--ease);
  }
  .dialog {
    background: var(--panel); border: 1px solid var(--line-strong); border-radius: 14px;
    box-shadow: var(--shadow); max-height: calc(100vh - 48px); display: flex; flex-direction: column;
    animation: pop 0.18s var(--ease);
  }
  header { display: flex; align-items: center; padding: 1rem 1.1rem 0.4rem; }
  h2 { font-size: 16px; }
  .close { margin-left: auto; background: none; border: 0; color: var(--text-3); padding: 4px; border-radius: 6px; }
  .close:hover { color: var(--text); background: var(--panel-2); }
  .body { padding: 0.6rem 1.1rem 1.1rem; overflow: auto; display: flex; flex-direction: column; gap: 1rem; }
  footer { display: flex; justify-content: flex-end; gap: 0.5rem; padding: 0.85rem 1.1rem; border-top: 1px solid var(--line); }
  @keyframes fade { from { opacity: 0; } }
  @keyframes pop { from { opacity: 0; transform: translateY(6px) scale(0.98); } }
</style>
