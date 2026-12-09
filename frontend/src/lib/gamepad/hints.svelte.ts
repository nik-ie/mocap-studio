// The controller hints shown along the bottom: a few global ones plus whatever the current
// page registers while it is mounted.
import { untrack } from "svelte";
import type { Button } from "./gamepad.svelte";

export interface Hint { button: Button; label: string }

let stack: Hint[][] = $state([]);

export const pageHints = {
  get current(): Hint[] {
    return stack.at(-1) ?? [];
  },
};

/** In a component: show these hints while it is mounted. `get` is re-read when its state changes. */
export function useHints(get: () => Hint[]) {
  $effect(() => {
    const entry = get();
    // Only `get` is a dependency; reading the stack here would make the effect re-trigger itself.
    untrack(() => { stack = [...stack, entry]; });
    return () => untrack(() => { stack = stack.filter(e => e !== entry); });
  });
}
