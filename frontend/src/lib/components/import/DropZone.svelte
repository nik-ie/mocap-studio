<script lang="ts">
  import Icon from "../ui/Icon.svelte";
  let { accept, onfiles, title, detail }:
    { accept: string; onfiles: (files: File[]) => void; title: string; detail: string } = $props();
  let over = $state(false);
  let input: HTMLInputElement;
</script>

<button type="button" class="drop" class:over onclick={() => input.click()}
        ondragover={e => { e.preventDefault(); over = true; }}
        ondragleave={() => (over = false)}
        ondrop={e => { e.preventDefault(); over = false; onfiles([...(e.dataTransfer?.files ?? [])]); }}>
  <span class="icon"><Icon name="upload" size={28} /></span>
  <b>{title}</b>
  <span class="muted">{detail}</span>
</button>
<input bind:this={input} type="file" {accept} multiple hidden
       onchange={() => { onfiles([...(input.files ?? [])]); input.value = ""; }} />

<style>
  .drop {
    width: 100%; display: flex; flex-direction: column; align-items: center; gap: 0.4rem; padding: 2.6rem 1rem;
    border: 1.5px dashed var(--line-strong); border-radius: var(--radius); background: var(--bg-raised);
    color: var(--text); transition: border-color 0.15s, background 0.15s;
  }
  .drop:hover, .over { border-color: var(--accent); background: var(--accent-soft); }
  .icon { width: 56px; height: 56px; border-radius: 50%; display: grid; place-items: center; background: var(--panel-2); color: var(--accent); margin-bottom: 0.4rem; }
  b { font-size: 15px; }
  .muted { font-size: 13px; }
</style>
