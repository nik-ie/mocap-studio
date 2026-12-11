<script lang="ts">
  import { page } from "$app/state";
  import { gamepad } from "$lib/gamepad/gamepad.svelte";
  import { importer } from "$lib/stores/importer.svelte";
  import { SECTIONS, sectionIndex } from "$lib/sections";
  import Icon from "../ui/Icon.svelte";
  import PadGlyph from "../ui/PadGlyph.svelte";

  const active = $derived(sectionIndex(page.url.pathname));
  const jobs = $derived(importer.active.length);
</script>

<nav aria-label="Sections">
  <a class="logo" href="/" aria-label="Mocap Studio" tabindex="-1">
    <img src="/favicon.svg" alt="" width="30" height="30" />
  </a>
  {#if gamepad.connected}<div class="bumper"><PadGlyph button="lb" /></div>{/if}
  {#each SECTIONS as s, i}
    <a href={s.href} class:active={i === active} aria-current={i === active ? "page" : undefined}>
      <Icon name={s.icon} size={20} />
      <span>{s.label}</span>
      {#if s.href === "/import" && jobs}<i class="badge">{jobs}</i>{/if}
    </a>
  {/each}
  {#if gamepad.connected}<div class="bumper"><PadGlyph button="rb" /></div>{/if}
</nav>

<style>
  nav {
    width: 76px; flex: none; display: flex; flex-direction: column; align-items: center; gap: 4px;
    padding: 12px 0; background: var(--bg-raised); border-right: 1px solid var(--line);
  }
  .logo { margin-bottom: 10px; }
  .logo img { display: block; }
  a:not(.logo) {
    position: relative; width: 62px; padding: 9px 0 7px; border-radius: 10px; display: flex;
    flex-direction: column; align-items: center; gap: 4px; color: var(--text-3);
    font-size: 11px; font-weight: 500; transition: color 0.15s, background 0.15s;
  }
  a:not(.logo):hover { color: var(--text); background: var(--panel); }
  a.active { color: var(--accent); background: var(--accent-soft); }
  a.active::before {
    content: ""; position: absolute; left: -7px; top: 12px; bottom: 12px; width: 3px;
    border-radius: 0 3px 3px 0; background: var(--accent);
  }
  .badge {
    position: absolute; top: 4px; right: 10px; min-width: 16px; height: 16px; border-radius: 99px;
    background: var(--accent); color: var(--accent-ink); font: 700 10px/16px var(--font); font-style: normal;
  }
  .bumper { opacity: 0.8; margin: 4px 0; }

  /* Phones: a tab bar along the bottom, clear of the home indicator. */
  @media (max-width: 700px) {
    nav {
      order: 2; width: 100%; flex-direction: row; justify-content: space-around; gap: 0;
      padding: 4px 4px calc(4px + env(safe-area-inset-bottom)); border-right: none; border-top: 1px solid var(--line);
    }
    .logo, .bumper { display: none; }
    a:not(.logo) { flex: 1; width: auto; max-width: 90px; }
    a.active::before { left: 25%; right: 25%; top: -5px; bottom: auto; width: auto; height: 3px; border-radius: 0 0 3px 3px; }
  }
</style>
