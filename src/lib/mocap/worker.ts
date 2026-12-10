// Runs the solver off the main thread: previews and exports of long takes take a moment, and the
// page (and its 3D view) should stay smooth meanwhile. Takes are sent once and cached by key.
import { exportTake, preview, type ExportFormat, type ExportOptions } from "./index";
import type { TakeDocument } from "./take";

export type Request =
  | { id: number; type: "preview"; key: string; doc?: TakeDocument; options: ExportOptions }
  | { id: number; type: "export"; key: string; doc?: TakeDocument; format: ExportFormat; options: ExportOptions };

const docs = new Map<string, TakeDocument>();

self.onmessage = (e: MessageEvent<Request>) => {
  const req = e.data;
  try {
    if (req.doc) {
      docs.clear(); // one take at a time is plenty
      docs.set(req.key, req.doc);
    }
    const doc = docs.get(req.key);
    if (!doc) throw new Error("missing take");
    const result = req.type === "preview" ? preview(doc, req.options) : exportTake(doc, req.format, req.options);
    const transfer = result instanceof Uint8Array ? [result.buffer] : [];
    (self as unknown as Worker).postMessage({ id: req.id, result }, transfer as Transferable[]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id: req.id, error: err instanceof Error ? err.message : String(err), missing: String(err).includes("missing take") });
  }
};
