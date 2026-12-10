import type { IconName } from "$components/ui/Icon.svelte";

/** The app's sections, in the order LB/RB step through them. */
export const SECTIONS: { href: string; label: string; icon: IconName }[] = [
  { href: "/", label: "Capture", icon: "capture" },
  { href: "/import", label: "Import", icon: "import" },
  { href: "/library", label: "Library", icon: "library" },
  { href: "/settings", label: "Settings", icon: "settings" },
];

export function sectionIndex(path: string) {
  const i = SECTIONS.findIndex(s => s.href !== "/" && path.startsWith(s.href));
  return i < 0 ? 0 : i;
}
