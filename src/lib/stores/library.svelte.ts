// The take library, kept in this browser's IndexedDB (see storage/db.ts).
import { FORMAT, takeDocument, type TakeDocument, type TakeFrame, type TakeSource } from "$lib/mocap/take";
import { all, get, persist, write } from "$lib/storage/db";
import type { TakeMeta } from "$lib/types";
import { assignHands } from "$lib/tracking/tracker";

function metaOf(doc: TakeDocument, video: boolean): TakeMeta {
  const n = Math.max(doc.frames.length, 1);
  const share = (f: (fr: TakeFrame) => unknown) => Math.round((doc.frames.filter(f).length / n) * 1000) / 1000;
  return {
    id: doc.id, name: doc.name, created: doc.created, duration: doc.duration, frame_count: doc.frames.length,
    source: doc.source ?? {}, video,
    coverage: { body: share(f => f.pose), left: share(f => f.hands?.left), right: share(f => f.hands?.right) },
  };
}

/** Frames from the hackathon's version-1 recordings ({version: 1, frames: [{t ms, poses,
 *  gestures}]}), which kept the first person and hands without sides. */
function convertLegacy(doc: any): TakeFrame[] {
  return doc.frames.map((f: any) => {
    const p = f.poses?.[0];
    const pose = p ? { image: p.image, world: p.world } : null;
    const hands = (f.gestures ?? []).filter((h: any) => h.world)
      .map((h: any) => ({ image: h.landmarks.map((q: number[]) => q.slice(0, 2)), world: h.world, label: "" }));
    return { t: Math.round(f.t * 10) / 10000, pose, hands: pose ? assignHands(pose, hands, 16 / 9) : { left: null, right: null } };
  });
}

const newId = () => {
  const d = new Date(), p = (n: number) => String(n).padStart(2, "0");
  const rand = Math.floor(Math.random() * 0x10000).toString(16).padStart(4, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${rand}`;
};

class Library {
  takes = $state<TakeMeta[]>([]);
  loaded = $state(false);
  private urls = new Map<string, string>();
  private loading: Promise<void> | null = null;

  /** Load the list once (call from any page that shows takes). */
  load() {
    return (this.loading ??= all<TakeMeta>("metas").then(metas => {
      this.takes = metas.sort((a, b) => b.created.localeCompare(a.created));
      this.loaded = true;
      persist();
    }));
  }

  get(id: string) {
    return this.takes.find(t => t.id === id);
  }

  async meta(id: string): Promise<TakeMeta> {
    await this.load();
    const m = this.get(id);
    if (!m) throw new Error("This take isn't in the library (it may have been deleted).");
    return m;
  }

  async document(id: string): Promise<TakeDocument> {
    const doc = await get<TakeDocument>("docs", id);
    if (!doc) throw new Error("This take's data is missing.");
    return doc;
  }

  async video(id: string): Promise<Blob | null> {
    return (await get<Blob>("videos", id)) ?? null;
  }

  /** An object URL for the take's video (kept for the session). */
  async videoUrl(id: string): Promise<string | null> {
    if (this.urls.has(id)) return this.urls.get(id)!;
    const blob = await this.video(id);
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    this.urls.set(id, url);
    return url;
  }

  nextName(prefix = "Take") {
    const numbers = this.takes.map(t => t.name.match(new RegExp(`^${prefix} (\\d+)$`))?.[1]).filter(Boolean).map(Number);
    return `${prefix} ${Math.max(0, ...numbers) + 1}`;
  }

  async add(frames: TakeFrame[], source: TakeSource, name?: string, video?: Blob): Promise<TakeMeta> {
    await this.load();
    const id = newId();
    const created = new Date().toISOString().slice(0, 19);
    const doc = takeDocument(id, name?.trim() || this.nextName(), created, source, frames);
    const meta = metaOf(doc, !!video);
    await write([["metas", id, meta], ["docs", id, doc], ...(video ? [["videos", id, video] as ["videos", string, Blob]] : [])]);
    this.takes = [meta, ...this.takes];
    return meta;
  }

  /** A take file loaded by the user: this app's format, or the hackathon's version 1. */
  async addDocument(doc: any): Promise<TakeMeta> {
    let frames: TakeFrame[], source: TakeSource, name: string | undefined;
    if (doc?.format === FORMAT) { frames = doc.frames; source = doc.source ?? {}; name = doc.name; }
    else if (doc?.version === 1 && Array.isArray(doc.frames)) { frames = convertLegacy(doc); source = { kind: "legacy", width: 16, height: 9 }; }
    else throw new Error("not a take file");
    if (!frames.length) throw new Error("the take has no frames");
    return this.add(frames, source, name);
  }

  async rename(id: string, name: string): Promise<TakeMeta> {
    name = name.trim();
    if (!name) throw new Error("The name can't be empty");
    const doc = await this.document(id);
    doc.name = name;
    const meta = { ...$state.snapshot(await this.meta(id)), name }; // plain data: proxies can't be stored
    await write([["metas", id, meta], ["docs", id, doc]]);
    this.upsert(meta);
    return meta;
  }

  /** Swap a take's tracked frames (and how they were tracked) for new ones, keeping its id,
   *  name, date and video. */
  async replaceMotion(id: string, frames: TakeFrame[], source: TakeSource): Promise<TakeMeta> {
    const old = await this.document(id);
    const doc = takeDocument(id, old.name, old.created, { ...old.source, ...source }, frames);
    const meta = metaOf(doc, (await this.meta(id)).video);
    await write([["metas", id, meta], ["docs", id, doc]]);
    this.upsert(meta);
    return meta;
  }

  async remove(id: string) {
    await write([], [["metas", id], ["docs", id], ["videos", id]]);
    const url = this.urls.get(id);
    if (url) URL.revokeObjectURL(url);
    this.urls.delete(id);
    this.takes = this.takes.filter(t => t.id !== id);
  }

  private upsert(meta: TakeMeta) {
    const i = this.takes.findIndex(t => t.id === meta.id);
    if (i >= 0) this.takes[i] = meta;
    else this.takes.unshift(meta);
  }
}

export const library = new Library();
