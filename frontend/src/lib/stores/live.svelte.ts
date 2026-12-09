// The live connection to the server: tracking frames and status, over server-sent events.
// One EventSource for the whole app; it reconnects by itself if the server restarts.
import { api } from "$lib/api";
import type { LiveFrame, Settings, Status } from "$lib/types";

class Live {
  connected = $state(false);
  status = $state<Status | null>(null);
  /** Latest tracked frame. Raw state: replaced wholesale ~30 times a second, never mutated. */
  frame = $state.raw<LiveFrame | null>(null);
  edges = $state.raw<{ pose: [number, number][]; hand: [number, number][] }>({ pose: [], hand: [] });
  /** Seconds since the page loaded when the last frame arrived. */
  frameAt = 0;
  private source: EventSource | null = null;

  get settings(): Settings | null {
    return this.status?.settings ?? null;
  }
  get recording() {
    return this.status?.recording ?? null;
  }
  get activeJobs() {
    return (this.status?.jobs ?? []).filter(j => j.state === "queued" || j.state === "running");
  }

  async connect() {
    if (this.source) return;
    try {
      const s = await api.status();
      this.edges = s.edges;
      this.status = s;
    } catch {}
    const source = new EventSource("/api/events");
    this.source = source;
    source.onopen = () => (this.connected = true);
    source.onerror = () => (this.connected = false);
    source.addEventListener("frame", e => {
      this.frame = JSON.parse((e as MessageEvent).data);
      this.frameAt = performance.now();
    });
    source.addEventListener("status", e => {
      this.status = JSON.parse((e as MessageEvent).data);
      this.connected = true;
    });
  }

  /** Change server settings optimistically; the status stream confirms. */
  async update(changes: Partial<Settings>) {
    if (this.status) this.status = { ...this.status, settings: { ...this.status.settings, ...changes } };
    const settings = await api.updateSettings(changes);
    if (this.status) this.status = { ...this.status, settings };
  }
}

export const live = new Live();
