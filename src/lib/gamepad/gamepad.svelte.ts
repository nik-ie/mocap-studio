// Controller input through the browser's Gamepad API (Xbox One/Series, PS4/PS5 and most
// others, over USB or Bluetooth). Browsers only reveal a controller after a button is pressed
// while the page is open.
//
// Buttons follow the "standard" mapping (https://w3c.github.io/gamepad/#remapping). Presses are
// delivered to handlers registered with `on`, highest layer first (an open dialog or menu, then
// the page, then the app-wide bindings), the newest first within a layer. A handler returns
// false to pass the press on, so e.g. a dialog's B closes it only while it is open. The d-pad (and the left stick, as a d-pad)
// auto-repeats when held. The analog sticks and triggers are read every frame from `axes`.

export type Button =
  | "a" | "b" | "x" | "y" | "lb" | "rb" | "lt" | "rt" | "select" | "start"
  | "l3" | "r3" | "up" | "down" | "left" | "right" | "home";

export type PadKind = "xbox" | "playstation" | "generic";

const STANDARD: Button[] = ["a", "b", "x", "y", "lb", "rb", "lt", "rt", "select", "start",
  "l3", "r3", "up", "down", "left", "right", "home"];
const REPEATS = new Set<Button>(["up", "down", "left", "right"]);
const REPEAT_DELAY = 380, REPEAT_EVERY = 110; // ms
const STICK_ON = 0.6, STICK_OFF = 0.4;        // left stick as d-pad, with hysteresis
export const DEADZONE = 0.15;

type Handler = (button: Button) => boolean | void;

/** Who gets a button first: overlays, then pages, then the app-wide bindings. */
export const Layer = { app: 0, page: 1, overlay: 2 } as const;
type Entry = { handler: Handler; layer: number; order: number };
let registrations = 0;

function kindOf(id: string): PadKind {
  const s = id.toLowerCase();
  // Xbox first: "Xbox Wireless Controller" also contains the PS4's name, "Wireless Controller".
  if (/045e|xbox|xinput/.test(s)) return "xbox";
  if (/054c|playstation|dualshock|dualsense|wireless controller/.test(s)) return "playstation";
  return "generic";
}

/** Analog values with the deadzone removed and rescaled to -1..1 (triggers 0..1). */
export interface Axes { lx: number; ly: number; rx: number; ry: number; lt: number; rt: number }

function dead(v: number) {
  const a = Math.abs(v);
  return a < DEADZONE ? 0 : Math.sign(v) * (a - DEADZONE) / (1 - DEADZONE);
}

class GamepadManager {
  connected = $state(false);
  kind = $state<PadKind>("xbox");
  name = $state("");
  /** Buttons held right now (for the controller test panel). */
  held = $state<Partial<Record<Button, boolean>>>({});
  /** True after the last input came from a controller, false after mouse/keyboard. */
  active = $state(false);
  axes: Axes = { lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0 };

  private handlers = new Map<Button, Entry[]>();
  private down = new Map<Button, number>(); // button → time of next repeat
  private stickDir: Button | null = null;
  private index: number | null = null;
  private started = false;

  start() {
    if (this.started || typeof navigator === "undefined" || !navigator.getGamepads) return;
    this.started = true;
    window.addEventListener("gamepadconnected", e => {
      this.index = (e as GamepadEvent).gamepad.index;
    });
    window.addEventListener("gamepaddisconnected", e => {
      if ((e as GamepadEvent).gamepad.index === this.index) this.index = null;
    });
    // Mouse or keyboard use hands the focus styling back to the pointer.
    const pointer = () => { if (this.active) this.active = false; };
    window.addEventListener("pointermove", pointer, { passive: true });
    window.addEventListener("pointerdown", pointer, { passive: true });
    window.addEventListener("keydown", pointer);
    const loop = () => {
      this.poll(performance.now());
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  /** Register a handler for a button; returns a function that removes it. */
  on(buttons: Button | Button[], handler: Handler, layer: number = Layer.page): () => void {
    const list = Array.isArray(buttons) ? buttons : [buttons];
    const entry = { handler, layer, order: registrations++ };
    for (const b of list) {
      const entries = [...(this.handlers.get(b) ?? []), entry];
      entries.sort((x, y) => y.layer - x.layer || y.order - x.order);
      this.handlers.set(b, entries);
    }
    return () => {
      for (const b of list) this.handlers.set(b, (this.handlers.get(b) ?? []).filter(e => e !== entry));
    };
  }

  /** Deliver a press as if it came from the controller. */
  press(button: Button) {
    for (const { handler } of this.handlers.get(button) ?? []) if (handler(button) !== false) return;
  }

  rumble(strong = 0.6, weak = 0.6, duration = 120) {
    const pad = this.pad();
    (pad as any)?.vibrationActuator?.playEffect?.("dual-rumble", {
      duration, strongMagnitude: strong, weakMagnitude: weak,
    }).catch?.(() => {});
  }

  private pad(): Gamepad | null {
    const pads = navigator.getGamepads?.() ?? [];
    if (this.index !== null && pads[this.index]) return pads[this.index];
    const any = pads.find(p => p && p.connected) ?? null;
    this.index = any?.index ?? null;
    return any;
  }

  private poll(now: number) {
    const pad = this.pad();
    if (!pad) {
      if (this.connected) {
        this.connected = false;
        this.down.clear();
        this.held = {};
      }
      this.axes = { lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0 };
      return;
    }
    if (!this.connected || this.name !== pad.id) {
      this.connected = true;
      this.name = pad.id;
      this.kind = kindOf(pad.id);
    }
    const value = (i: number) => pad.buttons[i]?.value ?? 0;
    const isDown = (i: number) => !!pad.buttons[i]?.pressed || value(i) > 0.5;
    this.axes = {
      lx: dead(pad.axes[0] ?? 0), ly: dead(pad.axes[1] ?? 0),
      rx: dead(pad.axes[2] ?? 0), ry: dead(pad.axes[3] ?? 0),
      lt: value(6), rt: value(7),
    };
    if (this.axes.lx || this.axes.ly || this.axes.rx || this.axes.ry) this.active = true;

    // The left stick acts as a d-pad: its dominant direction, once pushed far enough.
    const { lx, ly } = { lx: pad.axes[0] ?? 0, ly: pad.axes[1] ?? 0 };
    const mag = Math.max(Math.abs(lx), Math.abs(ly));
    if (mag < STICK_OFF) this.stickDir = null;
    else if (mag > STICK_ON || this.stickDir) {
      const dir: Button = Math.abs(lx) > Math.abs(ly) ? (lx > 0 ? "right" : "left") : (ly > 0 ? "down" : "up");
      if (mag > STICK_ON) this.stickDir = dir;
    }

    const held: Partial<Record<Button, boolean>> = {};
    STANDARD.forEach((button, i) => {
      const pressed = isDown(i) || this.stickDir === button;
      if (pressed) held[button] = true;
      const next = this.down.get(button);
      if (pressed && next === undefined) {
        this.down.set(button, now + REPEAT_DELAY);
        this.active = true;
        this.press(button);
      } else if (pressed && next !== undefined && REPEATS.has(button) && now >= next) {
        this.down.set(button, now + REPEAT_EVERY);
        this.press(button);
      } else if (!pressed && next !== undefined) {
        this.down.delete(button);
      }
    });
    const changed = Object.keys(held).length !== Object.keys(this.held).length
      || Object.keys(held).some(k => !this.held[k as Button]);
    if (changed) this.held = held;
  }
}

export const gamepad = new GamepadManager();

/** In a component: handle a button while the component is mounted. */
export function useButton(buttons: Button | Button[], handler: Handler, layer: number = Layer.page) {
  $effect(() => gamepad.on(buttons, handler, layer));
}
