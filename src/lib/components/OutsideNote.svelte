<script lang="ts">
  // Beside the breadcrumbs of a note that lives outside the vault: says so, and offers a copy.
  import { app } from "$lib/app.svelte";

  let { path }: { path: string } = $props();
  let busy = $state(false);

  async function copy() {
    if (busy) return;
    busy = true;
    await app.copyToVault(path);
    busy = false;
  }
</script>

<div class="outside">
  <span title="Edits are saved to the original file: {path.slice(4)}">Outside the vault</span>
  <button onclick={copy}>Copy to vault</button>
</div>

<style>
  .outside {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--gap-2);
    margin-left: auto;
    padding-left: var(--gap-2);
    font-size: var(--fs-small);
    color: var(--text-3);
    white-space: nowrap;
  }
  button {
    height: 24px;
    padding: 0 10px;
    color: var(--text-1);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
  }
  button:hover {
    background: var(--hover);
  }
</style>
