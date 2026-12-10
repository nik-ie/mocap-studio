<script lang="ts">
  import DropZone from "$components/import/DropZone.svelte";
  import TakeCard from "$components/library/TakeCard.svelte";
  import Button from "$components/ui/Button.svelte";
  import Dialog from "$components/ui/Dialog.svelte";
  import Icon from "$components/ui/Icon.svelte";
  import { library } from "$lib/stores/library.svelte";
  import { toast } from "$lib/stores/toasts.svelte";

  library.load();
  let search = $state("");
  let loadOpen = $state(false);
  const takes = $derived(library.takes.filter(t => t.name.toLowerCase().includes(search.toLowerCase())));

  async function load(files: File[]) {
    loadOpen = false;
    for (const file of files) {
      try {
        const take = await library.addDocument(JSON.parse(await file.text()));
        toast("success", `Loaded ${take.name}`);
      } catch (err) {
        toast("error", `Couldn't load ${file.name}`, (err as Error).message);
      }
    }
  }
</script>

<div class="library">
  <div class="toolbar">
    <label class="search">
      <Icon name="library" size={16} />
      <input placeholder="Search takes" bind:value={search} />
    </label>
    <span class="faint count" title="Kept in this browser; export a take to keep a copy elsewhere">{library.takes.length} take{library.takes.length === 1 ? "" : "s"} in this browser</span>
    <Button icon="upload" onclick={() => (loadOpen = true)}>Load take file</Button>
    <Button icon="record" variant="primary" href="/">Record</Button>
  </div>

  {#if takes.length}
    <div class="grid">
      {#each takes as take (take.id)}<TakeCard {take} />{/each}
    </div>
  {:else if library.loaded}
    <div class="empty">
      <Icon name="library" size={40} />
      <h2>{search ? "No takes match" : "No takes yet"}</h2>
      <p class="muted">Record one on the Capture page, or import a video. Takes are kept in this browser, on this device.</p>
      <div class="row">
        <Button icon="record" variant="primary" href="/">Capture</Button>
        <Button icon="import" href="/import">Import video</Button>
      </div>
    </div>
  {/if}
</div>

<Dialog bind:open={loadOpen} title="Load a take file">
  <p class="muted">A take saved from Mocap Studio as JSON, including recordings from the original hackathon app.</p>
  <DropZone accept=".json,application/json" onfiles={load} title="Drop a .json take, or click to choose" detail="It's added to the library as a new take." />
</Dialog>

<style>
  .library { padding: 14px; display: flex; flex-direction: column; gap: 14px; }
  .toolbar { display: flex; align-items: center; gap: 0.6rem; }
  .search {
    display: flex; align-items: center; gap: 0.5rem; height: 34px; padding: 0 0.7rem; width: min(360px, 40vw);
    background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius-sm); color: var(--text-3);
  }
  .search:focus-within { border-color: var(--accent); }
  .search input { flex: 1; background: none; border: 0; outline: none; color: var(--text); }
  .count { margin-right: auto; font-size: 13px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 12px; }
  .empty { display: flex; flex-direction: column; align-items: center; gap: 0.6rem; padding: 5rem 1rem; color: var(--text-3); text-align: center; }
  .empty h2 { color: var(--text); font-size: 18px; }
  .row { display: flex; gap: 0.5rem; margin-top: 0.6rem; }
</style>
