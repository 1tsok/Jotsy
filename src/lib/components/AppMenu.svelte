<script lang="ts">
  // Popover opened from the menu button in the top-left corner.
  // Only for what has no button of its own elsewhere, so it stays short.
  import { onMount } from "svelte";
  import { FileInput, Save, FilePen, FolderOpen, Settings, ImageOff, Info } from "@lucide/svelte";
  import { app } from "$lib/app.svelte";
  import { hotkeys } from "$lib/hotkeys.svelte";
  import { isTauri } from "$lib/api";

  let el: HTMLDivElement;

  onMount(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!el.contains(target) && !target.closest('[aria-label="Menu"]')) app.menuOpen = false;
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && (app.menuOpen = false);
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    el.querySelector("button")?.focus();
    void app.checkUnusedImages();
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  });

  function run(fn: () => unknown) {
    app.menuOpen = false;
    void fn();
  }
</script>

<div class="menu" role="menu" bind:this={el}>
  {#if isTauri}
    <button role="menuitem" onclick={() => run(() => app.openFile())}>
      <FileInput size={16} strokeWidth={1.75} /><span>Open file…</span><kbd>{hotkeys.key("openFile")}</kbd>
    </button>
    {#if app.active}
      <!-- Always here; greyed out unless the code file has edits to save (notes save themselves). -->
      <button role="menuitem" disabled={!app.unsaved.has(app.active)} onclick={() => run(() => app.saveNow())}>
        <Save size={16} strokeWidth={1.75} /><span>Save</span><kbd>{hotkeys.key("save")}</kbd>
      </button>
      <button role="menuitem" onclick={() => run(() => app.saveAs())}>
        <FilePen size={16} strokeWidth={1.75} /><span>Save as…</span><kbd>{hotkeys.key("saveAs")}</kbd>
      </button>
    {/if}
    <div class="sep"></div>
  {/if}
  <button role="menuitem" onclick={() => run(() => app.reveal(""))}>
    <FolderOpen size={16} strokeWidth={1.75} /><span>Open vault folder</span>
  </button>
  {#if app.unusedImages}
    <button role="menuitem" onclick={() => run(() => app.cleanUnusedImages())}>
      <div class="icon">
        <ImageOff size={16} strokeWidth={1.75} />
        <div class="dot"></div>
      </div>
      <span>Clean unused images…</span>
      <div class="count">{app.unusedImages}</div>
    </button>
  {/if}
  <div class="sep"></div>
  <button role="menuitem" onclick={() => run(() => (app.settingsOpen = true))}>
    <Settings size={16} strokeWidth={1.75} /><span>Settings</span><kbd>{hotkeys.key("settings")}</kbd>
  </button>
  <button role="menuitem" onclick={() => run(() => (app.aboutOpen = true))}>
    <Info size={16} strokeWidth={1.75} /><span>About</span>
  </button>
</div>

<style>
  .menu {
    position: absolute;
    top: calc(var(--strip-h) - 2px);
    left: var(--gap-2);
    z-index: 50;
    width: 248px;
    padding: var(--gap-1);
    background: var(--bg-popover);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius);
    box-shadow: var(--shadow-pop);
  }
  button {
    display: flex;
    align-items: center;
    gap: var(--gap-2);
    width: 100%;
    height: 30px;
    padding: 0 var(--gap-2);
    border-radius: var(--radius-sm);
    text-align: left;
    color: var(--text-1);
  }
  button :global(svg) {
    color: var(--text-2);
    flex: none;
  }
  button:hover:not(:disabled),
  button:focus-visible {
    background: var(--hover);
    outline: none;
  }
  button:disabled {
    opacity: 0.45;
    cursor: default;
  }
  span {
    flex: 1;
  }
  kbd {
    font-family: var(--font-ui);
    font-size: var(--fs-small);
    color: var(--text-3);
  }
  .icon {
    position: relative;
    display: flex;
    flex: none;
  }
  .dot {
    position: absolute;
    top: -2px;
    right: -3px;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent);
  }
  .count {
    flex: none;
    padding: 0 7px;
    border-radius: 9px;
    font-size: var(--fs-small);
    line-height: 18px;
    color: var(--text-2);
    background: var(--chip);
  }
  .sep {
    height: 1px;
    margin: var(--gap-1) 0;
    background: var(--border);
  }
</style>
