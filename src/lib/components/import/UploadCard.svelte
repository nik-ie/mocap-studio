<script lang="ts">
  // An uploaded video waiting to be imported: check it (and its rotation), name it, import it.
  import { duration as fmtDuration } from "$lib/format";
  import type { Upload } from "$lib/stores/importer.svelte";
  import type { Rotation } from "$lib/types";
  import Button from "../ui/Button.svelte";
  import Icon from "../ui/Icon.svelte";
  import VideoCheck from "./VideoCheck.svelte";

  let { upload, rotate = $bindable(0), name = $bindable(""), busy = false, onimport, onremove }: {
    upload: Upload;
    rotate?: Rotation;
    name?: string;
    busy?: boolean;
    onimport: () => void;
    onremove: () => void;
  } = $props();

  const size = (b: number) => (b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${(b / 1e6).toFixed(1)} MB`);
  const name0 = $derived(upload.file.name);
  const info = $derived(upload.info);
</script>

<article class="card">
  <header>
    <Icon name="film" size={18} />
    <div class="title">
      <b title={name0}>{name0}</b>
      <span class="faint mono">
        {info.width}×{info.height} · {fmtDuration(info.duration)} · {Math.round(info.fps)} fps · {size(upload.file.size)}
      </span>
    </div>
    <button class="remove" aria-label="Remove {name0}" onclick={onremove} disabled={busy}><Icon name="x" size={16} /></button>
  </header>

  <VideoCheck blob={upload.file} cacheKey={upload.id} duration={info.duration}
              width={info.width} height={info.height} bind:rotate auto />

  <div class="foot">
    <label class="name">
      <span>Take name</span>
      <input class="text" bind:value={name} placeholder={name0.replace(/\.[^.]+$/, "")} />
    </label>
    <Button variant="primary" icon="import" onclick={onimport} disabled={busy}>Import</Button>
  </div>
</article>

<style>
  .card { display: flex; flex-direction: column; gap: 0.9rem; padding: 0.95rem; border-radius: var(--radius); background: var(--panel); border: 1px solid var(--line); }
  header { display: flex; align-items: center; gap: 0.6rem; color: var(--text-2); }
  .title { display: flex; flex-direction: column; min-width: 0; flex: 1; }
  .title b { color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .title span { font-size: 12px; }
  .remove { background: none; border: 0; color: var(--text-3); padding: 4px; border-radius: 6px; }
  .remove:hover:not(:disabled) { color: var(--text); background: var(--panel-2); }
  .foot { display: flex; align-items: flex-end; gap: 0.7rem; }
  .name { flex: 1; display: flex; flex-direction: column; gap: 0.3rem; font-weight: 500; }
  .text { height: 36px; padding: 0 0.7rem; border-radius: var(--radius-sm); border: 1px solid var(--line-strong); background: var(--bg-raised); outline: none; font-weight: 400; }
  .text:focus { border-color: var(--accent); }
</style>
