<script lang="ts">
  // A controller button as printed on the connected controller (Xbox letters or PlayStation shapes).
  import { gamepad, type Button } from "$lib/gamepad/gamepad.svelte";
  import { glyph, glyphColor } from "$lib/gamepad/glyphs";
  let { button, size = "md" }: { button: Button; size?: "md" | "lg" } = $props();
  const text = $derived(glyph(button, gamepad.kind));
  const color = $derived(glyphColor(button, gamepad.kind));
  const round = $derived(["a", "b", "x", "y", "l3", "r3", "up", "down", "left", "right"].includes(button));
</script>

<span class="glyph {size}" class:round class:pressed={gamepad.held[button]} style:color={color}>{text}</span>

<style>
  .glyph {
    display: inline-grid; place-items: center; min-width: 22px; height: 22px; padding: 0 6px;
    border-radius: 6px; background: var(--key-bg); border: 1px solid var(--key-line); color: var(--text);
    font: 600 11px/1 var(--font); letter-spacing: 0.02em; box-shadow: 0 2px 0 var(--key-shadow);
    transition: transform 0.06s, box-shadow 0.06s;
  }
  .glyph.round { border-radius: 50%; width: 22px; padding: 0; }
  .glyph.lg { min-width: 32px; height: 32px; font-size: 14px; }
  .glyph.lg.round { width: 32px; }
  .pressed { transform: translateY(2px); box-shadow: 0 0 0 var(--key-shadow); background: var(--key-pressed); }
</style>
