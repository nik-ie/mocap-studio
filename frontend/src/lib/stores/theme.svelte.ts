// Light or dark: the user's choice, or the system's when set to follow it. The page's colours
// come from CSS tokens keyed on <html data-theme>; the 3D views, which can't read CSS, listen
// here for the palette to draw with.
import { prefs } from "./prefs.svelte";

export type ThemeName = "light" | "dark";
export type ThemeChoice = ThemeName | "system";

class Theme {
  system = $state<ThemeName>("dark");
  private listeners = new Set<(t: ThemeName) => void>();

  get current(): ThemeName {
    return prefs.theme === "system" ? this.system : prefs.theme;
  }

  /** Call once from the root layout. */
  start() {
    const query = matchMedia("(prefers-color-scheme: light)");
    const read = () => (this.system = query.matches ? "light" : "dark");
    read();
    query.addEventListener("change", read);
    $effect(() => {
      const t = this.current;
      document.documentElement.dataset.theme = t;
      for (const fn of this.listeners) fn(t);
    });
  }

  /** Calls `fn` now and whenever the theme changes; returns an unsubscribe function. */
  watch(fn: (t: ThemeName) => void) {
    this.listeners.add(fn);
    fn(this.current);
    return () => this.listeners.delete(fn);
  }
}

export const theme = new Theme();
