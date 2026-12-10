// The page's side of the solver worker (see worker.ts).
import type { ExportFormat, ExportOptions, Preview } from "./index";
import type { TakeDocument } from "./take";
import type { Request } from "./worker";

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void };
let worker: Worker | null = null;
let next = 1;
const pending = new Map<number, Pending>();
let sentKey = "";

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (e: MessageEvent<{ id: number; result?: unknown; error?: string; missing?: boolean }>) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    pending.delete(e.data.id);
    if (e.data.error) p.reject(Object.assign(new Error(e.data.error), { missing: e.data.missing }));
    else p.resolve(e.data.result);
  };
  return worker;
}

/** A take's key: its id plus anything that changes its frames (re-tracking does). */
export const takeKey = (doc: TakeDocument) => `${doc.id}:${doc.frame_count}:${doc.duration}:${doc.source?.rotate ?? 0}:${doc.source?.quality ?? ""}`;

type Body = Request extends infer R ? (R extends Request ? Omit<R, "id" | "key" | "doc"> : never) : never;

async function call<T>(doc: TakeDocument, body: Body): Promise<T> {
  const key = takeKey(doc);
  const send = (withDoc: boolean) => new Promise<T>((resolve, reject) => {
    const id = next++;
    pending.set(id, { resolve, reject });
    if (withDoc) sentKey = key;
    getWorker().postMessage({ ...body, id, key, ...(withDoc ? { doc } : {}) } as Request);
  });
  try {
    return await send(sentKey !== key);
  } catch (err) {
    if ((err as { missing?: boolean }).missing) return send(true);
    throw err;
  }
}

export const solvePreview = (doc: TakeDocument, options: ExportOptions) =>
  call<Preview>(doc, { type: "preview", options });

export const solveExport = (doc: TakeDocument, format: ExportFormat, options: ExportOptions) =>
  call<Uint8Array | string>(doc, { type: "export", format, options });
