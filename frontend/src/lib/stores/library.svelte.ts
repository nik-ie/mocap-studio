// The take library, refreshed whenever the server reports a change.
import { api } from "$lib/api";
import type { TakeMeta } from "$lib/types";
import { live } from "./live.svelte";

class Library {
  takes = $state<TakeMeta[]>([]);
  loaded = $state(false);
  private version = -1;

  async refresh() {
    this.takes = await api.takes();
    this.loaded = true;
  }

  /** Call from a component: keeps the list in step with the server. */
  track() {
    $effect(() => {
      const v = live.status?.takes_version ?? 0;
      if (v !== this.version) {
        this.version = v;
        this.refresh().catch(() => {});
      }
    });
  }

  get(id: string) {
    return this.takes.find(t => t.id === id);
  }

  upsert(meta: TakeMeta) {
    const i = this.takes.findIndex(t => t.id === meta.id);
    if (i >= 0) this.takes[i] = meta;
    else this.takes.unshift(meta);
  }

  remove(id: string) {
    this.takes = this.takes.filter(t => t.id !== id);
  }
}

export const library = new Library();
