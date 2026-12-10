// Short notifications, large enough to read from across the room.
export type ToastKind = "info" | "success" | "error" | "record";

export interface Toast {
  id: number;
  kind: ToastKind;
  title: string;
  detail?: string;
}

let next = 1;
export const toasts: Toast[] = $state([]);

export function toast(kind: ToastKind, title: string, detail?: string, ms = kind === "error" ? 6000 : 3500) {
  const id = next++;
  toasts.push({ id, kind, title, detail });
  setTimeout(() => dismiss(id), ms);
}

export function dismiss(id: number) {
  const i = toasts.findIndex(t => t.id === id);
  if (i >= 0) toasts.splice(i, 1);
}

/** Toast any error thrown by `fn`, so actions never fail silently. */
export async function attempt<T>(fn: () => Promise<T>, what = "Something went wrong"): Promise<T | undefined> {
  try {
    return await fn();
  } catch (err) {
    toast("error", what, err instanceof Error ? err.message : String(err));
  }
}
