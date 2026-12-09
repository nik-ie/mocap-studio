// What each button is called on the connected controller, so hints match what's in your hands.
import type { Button, PadKind } from "./gamepad.svelte";

const XBOX: Record<Button, string> = {
  a: "A", b: "B", x: "X", y: "Y", lb: "LB", rb: "RB", lt: "LT", rt: "RT",
  select: "View", start: "Menu", l3: "LS", r3: "RS", up: "↑", down: "↓", left: "←", right: "→", home: "Xbox",
};
const PLAYSTATION: Record<Button, string> = {
  a: "✕", b: "○", x: "□", y: "△", lb: "L1", rb: "R1", lt: "L2", rt: "R2",
  select: "Share", start: "Options", l3: "L3", r3: "R3", up: "↑", down: "↓", left: "←", right: "→", home: "PS",
};

export function glyph(button: Button, kind: PadKind) {
  return (kind === "playstation" ? PLAYSTATION : XBOX)[button];
}

/** Face-button colours, as printed on the controllers. */
export function glyphColor(button: Button, kind: PadKind): string | undefined {
  if (kind === "playstation") {
    return { a: "#7aa7ff", b: "#ff6b7a", x: "#f08bd6", y: "#3fd3b0" }[button as "a"];
  }
  return { a: "#5fd068", b: "#ff5f5f", x: "#4fa3ff", y: "#ffc93c" }[button as "a"];
}

/** The full map, shown in Settings › Controller. */
export const BINDINGS: { button: Button; action: string; where?: string }[] = [
  { button: "start", action: "Start / stop recording (with countdown)" },
  { button: "select", action: "Quick settings" },
  { button: "up", action: "Move focus (d-pad or left stick)" },
  { button: "a", action: "Select / toggle" },
  { button: "b", action: "Back / close" },
  { button: "lb", action: "Previous section" },
  { button: "rb", action: "Next section" },
  { button: "x", action: "Cycle layout: split, camera, 3D", where: "Capture" },
  { button: "y", action: "Play / pause", where: "Take" },
  { button: "lt", action: "Zoom out · step back", where: "3D view · Take" },
  { button: "rt", action: "Zoom in · step forward", where: "3D view · Take" },
  { button: "r3", action: "Reset 3D camera (right stick orbits)" },
];
