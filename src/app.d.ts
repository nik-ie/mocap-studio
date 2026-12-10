// See https://svelte.dev/docs/kit/types#app.d.ts
declare global {
  namespace App {}
}

declare module "svelte/elements" {
  // Sent by controller navigation (lib/gamepad/nav.ts) to the focused control on left/right;
  // detail is -1 or 1. Call preventDefault() to take it.
  export interface HTMLAttributes<T> {
    onnavadjust?: (event: CustomEvent<number>) => void;
  }
}

export {};
