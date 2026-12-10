<script lang="ts">
  // The live 3D view: the tracked performer as a skeleton on a stage.
  import { onMount } from "svelte";
  import * as THREE from "three";
  import { live } from "$lib/stores/live.svelte";
  import { prefs } from "$lib/stores/prefs.svelte";
  import { liveFigure, type LiveRig } from "$lib/three/rigs";
  import { Stage } from "$lib/three/stage";

  let { stage = $bindable() }: { stage?: Stage } = $props();
  let el: HTMLDivElement;
  let rig: LiveRig | null = null;
  let tracking = $state(false);

  onMount(() => {
    const s = new Stage(el);
    stage = s;
    const points: THREE.Vector3[] = [];
    s.onFrame = dt => {
      if (!rig) {
        rig = liveFigure(live.edges);
        s.scene.add(rig.figure.group);
      }
      if (!rig) return;
      rig.figure.group.scale.x = prefs.mirror ? -1 : 1;
      rig.update(dt);
      tracking = rig.tracking;
      if (rig.tracking) {
        points.length = 0;
        for (const i of [0, 15, 16, 27, 28, 23, 24]) {
          const p = new THREE.Vector3(rig.points[3 * i], rig.points[3 * i + 1], rig.points[3 * i + 2]);
          points.push(p.applyMatrix4(rig.figure.group.matrixWorld));
        }
        s.frame(points, dt);
      }
    };
    return () => { rig?.figure.dispose(); s.dispose(); };
  });

  // Read the frame unconditionally so the effect subscribes even before the rig exists.
  $effect(() => {
    const frame = live.frame;
    rig?.set(frame);
  });
</script>

<div class="viewport" bind:this={el}>
  {#if !tracking}
    <div class="hint">
      {#if live.status === "tracking"}Step into view — full body works best{:else if live.status === "loading"}Loading the tracking model…{:else}Waiting for tracking…{/if}
    </div>
  {/if}
</div>

<style>
  .viewport { position: relative; width: 100%; height: 100%; overflow: hidden; }
  .hint {
    position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); padding: 0.6rem 1rem;
    border-radius: 99px; background: var(--glass); border: 1px solid var(--line);
    color: var(--text-2); pointer-events: none; white-space: nowrap;
  }
</style>
