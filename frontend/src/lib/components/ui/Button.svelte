<script lang="ts">
  import type { Snippet } from "svelte";
  import type { HTMLButtonAttributes } from "svelte/elements";
  import Icon, { type IconName } from "./Icon.svelte";

  interface Props extends HTMLButtonAttributes {
    variant?: "default" | "primary" | "ghost" | "danger" | "record";
    size?: "sm" | "md" | "lg";
    icon?: IconName;
    href?: string;
    download?: string | boolean;
    children?: Snippet;
  }
  let { variant = "default", size = "md", icon, href, download, children, class: cls = "", ...rest }: Props = $props();
</script>

{#if href}
  <a class="btn {variant} {size} {cls}" {href} download={download === true ? "" : download || undefined}>
    {#if icon}<Icon name={icon} size={size === "lg" ? 20 : 16} />{/if}
    {@render children?.()}
  </a>
{:else}
  <button class="btn {variant} {size} {cls}" {...rest}>
    {#if icon}<Icon name={icon} size={size === "lg" ? 20 : 16} />{/if}
    {@render children?.()}
  </button>
{/if}

<style>
  .btn {
    display: inline-flex; align-items: center; justify-content: center; gap: 0.45rem;
    border: 1px solid var(--line-strong); background: var(--panel-2); color: var(--text);
    border-radius: var(--radius-sm); font-weight: 500; white-space: nowrap; user-select: none;
    transition: background 0.15s var(--ease), border-color 0.15s, transform 0.08s, opacity 0.15s;
  }
  .btn:hover:not(:disabled) { background: var(--hover-bg); border-color: var(--hover-line); }
  .btn:active:not(:disabled) { transform: translateY(1px); }
  .btn:disabled { opacity: 0.4; cursor: default; }
  .sm { height: 28px; padding: 0 0.65rem; font-size: 12.5px; }
  .md { height: 34px; padding: 0 0.85rem; }
  .lg { height: 44px; padding: 0 1.2rem; font-size: 15px; border-radius: var(--radius); }
  .primary { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); font-weight: 600; }
  .primary:hover:not(:disabled) { background: var(--accent-hover); border-color: var(--accent-hover); }
  .ghost { background: transparent; border-color: transparent; color: var(--text-2); }
  .ghost:hover:not(:disabled) { background: var(--panel-2); color: var(--text); border-color: transparent; }
  .danger { color: var(--danger-text); }
  .danger:hover:not(:disabled) { background: var(--rec-soft); border-color: var(--rec-line); }
  .record { background: var(--rec); border-color: var(--rec); color: white; font-weight: 600; }
  .record:hover:not(:disabled) { background: var(--rec-hover); border-color: var(--rec-hover); }
</style>
