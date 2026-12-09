<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon, { type IconName } from "./Icon.svelte";
  let { title, icon, actions, children, class: cls = "" }:
    { title?: string; icon?: IconName; actions?: Snippet; children: Snippet; class?: string } = $props();
</script>

<section class="panel {cls}">
  {#if title}
    <header>
      {#if icon}<Icon name={icon} size={16} />{/if}
      <h3>{title}</h3>
      {#if actions}<div class="actions">{@render actions()}</div>{/if}
    </header>
  {/if}
  <div class="body">{@render children()}</div>
</section>

<style>
  .panel { background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius); }
  header {
    display: flex; align-items: center; gap: 0.5rem; padding: 0.7rem 0.95rem;
    border-bottom: 1px solid var(--line); color: var(--text-2);
  }
  h3 { font-size: 12px; text-transform: uppercase; letter-spacing: 0.08em; font-weight: 600; }
  .actions { margin-left: auto; display: flex; gap: 0.35rem; }
  .body { padding: 0.9rem 0.95rem; display: flex; flex-direction: column; gap: 0.9rem; }
</style>
