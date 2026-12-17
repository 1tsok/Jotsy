<script lang="ts">
  // A row of tabs with Chrome-like dragging. Used for the main pane and the split pane.
  import { tick } from "svelte";
  import { flip } from "svelte/animate";
  import { cubicOut } from "svelte/easing";
  import { ExternalLink, HardDrive, Plus, X } from "@lucide/svelte";
  import { isExternal } from "$lib/api";
  import { app, isDiskCopy } from "$lib/app.svelte";
  import { tabMenu } from "$lib/menus";

  let {
    tabs,
    active,
    onOpen,
    onClose,
    onMove,
    onNew,
    newTitle = "New tab",
  }: {
    tabs: string[];
    active: string | null;
    onOpen: (path: string) => void;
    onClose: (path: string) => void;
    onMove: (path: string, toIndex: number) => void;
    onNew: () => void;
    newTitle?: string;
  } = $props();

  // The dragged tab follows the pointer along the row; once its center passes a neighbor's
  // center the tabs swap, and the neighbors slide into place (animate:flip).
  const SLIDE_MS = 160;
  let dragPath = $state<string | null>(null);
  let press: { path: string; el: HTMLElement; x0: number; left0: number; id: number } | null = null;
  let suppressClick = false;

  function onPointerDown(e: PointerEvent, path: string) {
    if (e.button !== 0 || (e.target as HTMLElement).closest(".tab-close")) return;
    const el = e.currentTarget as HTMLElement;
    press = { path, el, x0: e.clientX, left0: el.offsetLeft, id: e.pointerId };
    // Listen on the window: when the tab swaps places Svelte moves its DOM node, which drops
    // pointer capture, and the pointer can leave the row. Element listeners would stop there.
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
  }

  function onPointerMove(e: PointerEvent) {
    if (!press || e.pointerId !== press.id) return;
    const { path, el } = press;
    if (dragPath === null) {
      if (Math.abs(e.clientX - press.x0) < 4) return;
      dragPath = path;
      el.style.transition = "none";
      onOpen(path);
    }
    const els = [...el.parentElement!.querySelectorAll<HTMLElement>(".tab")];
    const first = els[0], last = els[els.length - 1];
    const minLeft = first.offsetLeft;
    const maxLeft = last.offsetLeft + last.offsetWidth - el.offsetWidth;
    const left = Math.max(minLeft, Math.min(maxLeft, press.left0 + e.clientX - press.x0));
    el.style.transform = `translateX(${left - el.offsetLeft}px)`;

    // Swap with a neighbor once the dragged tab's leading edge passes the neighbor's center.
    // (Comparing centers fails at the ends: a tab wider than the first or last one is
    // clamped before its center can pass that tab's center.)
    const i = els.indexOf(el);
    const next = els[i + 1], prev = els[i - 1];
    let to = -1;
    if (next && left + el.offsetWidth > next.offsetLeft + next.offsetWidth / 2) to = i + 1;
    else if (prev && left < prev.offsetLeft + prev.offsetWidth / 2) to = i - 1;
    if (to >= 0) {
      onMove(path, to);
      // The tab's slot moved in the DOM: re-anchor it under the pointer right away.
      void tick().then(() => press && onPointerMove(e));
    }
  }

  function onPointerUp(e: PointerEvent) {
    if (!press || e.pointerId !== press.id) return;
    const { el } = press;
    press = null;
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
    window.removeEventListener("pointercancel", onPointerUp);
    if (dragPath === null) return;
    // Swallow the click that may follow this pointerup, but not the next real one
    // (the browser doesn't always send a click after a drag).
    suppressClick = true;
    setTimeout(() => (suppressClick = false));
    // Settle into its slot.
    el.style.transition = `transform ${SLIDE_MS}ms cubic-bezier(0.2, 0, 0, 1)`;
    el.style.transform = "";
    setTimeout(() => {
      el.style.transition = "";
      dragPath = null;
    }, SLIDE_MS);
  }

  function onContextMenu(e: MouseEvent, path: string) {
    e.preventDefault();
    app.menuOpen = false;
    app.ctx = { x: e.clientX, y: e.clientY, items: tabMenu(path, () => onClose(path)) };
  }

  function onMouseDown(e: MouseEvent, path: string) {
    // Middle click closes the tab, like in browsers.
    if (e.button === 1) {
      e.preventDefault();
      onClose(path);
    }
  }
</script>

<div class="tabs" role="tablist" data-tauri-drag-region>
  {#each tabs as path (path)}
    <div
      class="tab"
      class:active={path === active}
      class:dragging={path === dragPath}
      class:unsaved={app.unsaved.has(path)}
      animate:flip={{ duration: path === dragPath ? 0 : SLIDE_MS, easing: cubicOut }}
      role="tab"
      tabindex="0"
      aria-selected={path === active}
      title={isDiskCopy(path) ? `${app.tabLabel(path)} (read-only)` : path.replace(/^ext:/, "")}
      onpointerdown={(e) => onPointerDown(e, path)}
      onclick={() => !suppressClick && onOpen(path)}
      onkeydown={(e) => e.key === "Enter" && onOpen(path)}
      onmousedown={(e) => onMouseDown(e, path)}
      oncontextmenu={(e) => onContextMenu(e, path)}
    >
      {#if isExternal(path)}
        <span class="outside" role="img" aria-label="Outside the vault"><ExternalLink size={13} strokeWidth={1.75} /></span>
      {/if}
      {#if isDiskCopy(path)}
        <span class="outside" role="img" aria-label="As saved on disk, read-only"><HardDrive size={13} strokeWidth={1.75} /></span>
      {/if}
      <span class="tab-name">{app.tabLabel(path)}</span>
      <button
        class="tab-close"
        aria-label={app.unsaved.has(path) ? "Close tab (unsaved changes)" : "Close tab"}
        onclick={(e) => {
          e.stopPropagation();
          onClose(path);
        }}
      >
        <!-- Unsaved code: a dot, which turns into the X under the pointer. -->
        <span class="dot"></span>
        <span class="x"><X size={14} strokeWidth={1.75} /></span>
      </button>
    </div>
  {/each}
  <button class="icon-btn new-tab" aria-label={newTitle} title={newTitle} onclick={onNew}>
    <Plus size={16} strokeWidth={1.75} />
  </button>
</div>

<style>
  .tabs {
    display: flex;
    align-items: flex-end;
    gap: var(--gap-1);
    flex: 1;
    min-width: 0;
    padding-left: var(--gap-2);
    overflow: hidden;
  }

  .tab {
    display: flex;
    align-items: center;
    gap: var(--gap-2);
    height: 28px;
    min-width: 0;
    max-width: 200px;
    padding: 0 var(--gap-1) 0 var(--gap-3);
    border: 1px solid transparent;
    border-bottom: 0;
    border-radius: var(--radius-sm) var(--radius-sm) 0 0;
    color: var(--text-2);
    user-select: none;
    transition: background var(--dur), color var(--dur);
  }
  .tab:hover {
    background: var(--hover);
    color: var(--text-1);
  }
  .tab.active {
    background: var(--bg-editor);
    border-color: var(--border);
    color: var(--text-1);
    /* Covers the strip's bottom border so the tab merges into the editor. */
    margin-bottom: -1px;
    height: 29px;
  }
  .tab.dragging {
    position: relative;
    z-index: 1;
  }
  .tab-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .outside {
    display: inline-flex;
    flex: none;
    color: var(--text-3);
  }
  .tab-close {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    flex: none;
    border-radius: 4px;
    color: var(--text-3);
    opacity: 0;
  }
  .tab:hover .tab-close,
  .tab.active .tab-close {
    opacity: 1;
  }
  .tab-close:hover {
    background: var(--hover);
    color: var(--text-1);
  }
  .x {
    display: inline-flex;
  }
  .dot {
    display: none;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: currentColor;
  }
  .tab.unsaved .tab-close {
    opacity: 1;
    color: var(--text-2);
  }
  .tab.unsaved .tab-close:not(:hover) .x {
    display: none;
  }
  .tab.unsaved .tab-close:not(:hover) .dot {
    display: block;
  }

  .new-tab {
    align-self: center;
    margin-left: var(--gap-1);
  }
</style>
