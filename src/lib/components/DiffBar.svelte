<script lang="ts">
  // While two files are compared in the split view: how many changes, going between them, and ending it.
  import { ChevronDown, ChevronUp, X } from "@lucide/svelte";
  import { app } from "$lib/app.svelte";

  let count = $derived(app.diffChunks.length);
</script>

<div class="diffbar" role="toolbar" aria-label="Compare">
  <span class="count">{count === 0 ? "No differences" : count === 1 ? "1 change" : `${count} changes`}</span>
  <button class="icon-btn" aria-label="Previous change" title="Previous change" disabled={!count} onclick={() => app.stepDiff(false)}>
    <ChevronUp size={16} strokeWidth={1.75} />
  </button>
  <button class="icon-btn" aria-label="Next change" title="Next change" disabled={!count} onclick={() => app.stepDiff(true)}>
    <ChevronDown size={16} strokeWidth={1.75} />
  </button>
  <button class="icon-btn" aria-label="Stop comparing" title="Stop comparing" onclick={() => app.endDiff()}>
    <X size={16} strokeWidth={1.75} />
  </button>
</div>

<style>
  .diffbar {
    position: absolute;
    left: 50%;
    bottom: var(--gap-3);
    transform: translateX(-50%);
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 2px 4px 2px 12px;
    border-radius: 999px;
    border: 1px solid var(--border-strong);
    background: var(--bg-popover);
    box-shadow: var(--shadow-pop);
    font-size: var(--fs-small, 12px);
    color: var(--text-2);
    z-index: 6;
  }
  .count {
    margin-right: 6px;
    white-space: nowrap;
  }
</style>
