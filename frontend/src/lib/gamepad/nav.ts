// Spatial focus navigation for the controller: the d-pad moves focus to the nearest control in
// that direction, A activates it, B backs out.
//
// Navigation stays inside the innermost open scope (an element marked data-nav-scope, such as a
// dialog or the quick menu), else the page. Before moving, left/right is offered to the focused
// control as a cancelable `navadjust` event (detail: -1 or 1); sliders, steppers and segmented
// controls take it to change their value, and anything else lets focus move on.

const FOCUSABLE = [
  "button:not([disabled])", "a[href]", "input:not([disabled]):not([type=hidden])",
  "select:not([disabled])", "textarea:not([disabled])", "[tabindex]",
].map(s => `${s}:not([tabindex='-1'])`).join(",");

export type Direction = "up" | "down" | "left" | "right";

export function scope(): HTMLElement {
  const scopes = [...document.querySelectorAll<HTMLElement>("[data-nav-scope]")];
  return scopes.at(-1) ?? document.body;
}

/** True when no dialog or menu is open, so page-level buttons (like B for back) may act. */
export function pageHasFocus() {
  return !document.querySelector("[data-nav-scope]");
}

function visible(el: HTMLElement) {
  if (el.closest("[inert], [aria-hidden=true]")) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
}

export function focusables(root: HTMLElement = scope()) {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(el => {
    // Inside the scope but not inside a nested scope (e.g. the page behind a dialog).
    const owner = el.closest("[data-nav-scope]");
    return (root === document.body ? !owner : owner === root) && visible(el);
  });
}

function current(): HTMLElement | null {
  const el = document.activeElement as HTMLElement | null;
  return el && el !== document.body && scope().contains(el) ? el : null;
}

/** Focus the scope's preferred control: one marked data-autofocus, else the first. */
export function focusFirst(root: HTMLElement = scope()) {
  const list = focusables(root);
  const el = list.find(e => e.hasAttribute("data-autofocus")) ?? list[0];
  if (el) focus(el);
}

export function focus(el: HTMLElement) {
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
}

export function move(dir: Direction) {
  const from = current();
  if (!from) return focusFirst();

  if (dir === "left" || dir === "right") {
    const delta = dir === "left" ? -1 : 1;
    const event = new CustomEvent("navadjust", { detail: delta, cancelable: true, bubbles: true });
    if (!from.dispatchEvent(event)) return;
    if (from instanceof HTMLInputElement && from.type === "range") {
      delta < 0 ? from.stepDown() : from.stepUp();
      from.dispatchEvent(new Event("input", { bubbles: true }));
      from.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }
  }

  const a = from.getBoundingClientRect();
  const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
  const [dx, dy] = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[dir];
  let best: HTMLElement | null = null, bestScore = Infinity;
  for (const el of focusables()) {
    if (el === from) continue;
    const b = el.getBoundingClientRect();
    // Distance between the closest edges along the direction, and offset across it.
    const along = dx ? (dx > 0 ? b.left - a.right : a.left - b.right) : (dy > 0 ? b.top - a.bottom : a.top - b.bottom);
    if (along < -Math.min(a.width, a.height, b.width, b.height) / 2) continue; // not in that direction
    const bx = b.left + b.width / 2, by = b.top + b.height / 2;
    const across = dx
      ? Math.max(0, Math.max(a.top, b.top) - Math.min(a.bottom, b.bottom)) + Math.abs(by - ay) * 0.1
      : Math.max(0, Math.max(a.left, b.left) - Math.min(a.right, b.right)) + Math.abs(bx - ax) * 0.1;
    const score = Math.max(along, 0) + across * 3;
    if (score < bestScore) { best = el; bestScore = score; }
  }
  if (best) focus(best);
}

/** A: press the focused control. */
export function activate() {
  const el = current();
  if (!el) return focusFirst();
  el.click();
}
