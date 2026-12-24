<script lang="ts">
  // A row of tabs with Chrome-like dragging. Used for the main pane and the split pane.
  // Each tab has an icon for its file type and keeps its name readable; tabs that don't fit
  // scroll (the mouse wheel scrolls the row), and a list at the end finds any of them.
  import { tick } from "svelte";
  import { flip } from "svelte/animate";
  import { cubicOut } from "svelte/easing";
  import { ChevronDown, Pin, Plus, X } from "@lucide/svelte";
  import { fileIcon } from "$lib/fileicons";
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
    split = false,
  }: {
    tabs: string[];
    active: string | null;
    onOpen: (path: string) => void;
    onClose: (path: string) => void;
    onMove: (path: string, toIndex: number) => void;
    onNew: () => void;
    newTitle?: string;
    /** The split pane's tabs, for the tab menu's "Close others" and the like. */
    split?: boolean;
  } = $props();

  // Pinned tabs come first in `tabs` and sit apart; dragging stays within a group.
  let pinnedTabs = $derived(tabs.filter((p) => app.isPinned(p)));
  let restTabs = $derived(tabs.filter((p) => !app.isPinned(p)));

  // The dragged tab follows the pointer along the row; once its center passes a neighbor's
  // center the tabs swap, and the neighbors slide into place (animate:flip).
  const SLIDE_MS = 160;
  let dragPath = $state<string | null>(null);
  let press: { path: string; el: HTMLElement; x0: number; left0: number; id: number } | null = null;
  let suppressClick = false;

  function onPointerDown(e: PointerEvent, path: string) {
    if (e.button !== 0 || (e.target as HTMLElement).closest(".tab-close")) return;
    const el = e.currentTarget as HTMLElement;
    press = { path, el, x0: e.clientX, left0: el.parentElement!.offsetLeft, id: e.pointerId };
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
    // Measured on the slots around the tabs: a slot sliding into place (animate:flip) has a
    // transform, which makes it what the tab inside measures from, but not what it measures from.
    const slot = el.parentElement!;
    const els = [...slot.parentElement!.children].filter((c): c is HTMLElement => c.classList.contains("slot"));
    const first = els[0], last = els[els.length - 1];
    const minLeft = first.offsetLeft;
    const maxLeft = last.offsetLeft + last.offsetWidth - slot.offsetWidth;
    const left = Math.max(minLeft, Math.min(maxLeft, press.left0 + e.clientX - press.x0));
    el.style.transform = `translateX(${left - slot.offsetLeft}px)`;

    // Swap with a neighbor once the dragged tab's leading edge passes the neighbor's center.
    // (Comparing centers fails at the ends: a tab wider than the first or last one is
    // clamped before its center can pass that tab's center.)
    const i = els.indexOf(slot);
    const next = els[i + 1], prev = els[i - 1];
    let to = -1;
    if (next && left + slot.offsetWidth > next.offsetLeft + next.offsetWidth / 2) to = i + 1;
    else if (prev && left < prev.offsetLeft + prev.offsetWidth / 2) to = i - 1;
    if (to >= 0) {
      const before = tabs.join("\n");
      onMove(path, to + (app.isPinned(path) ? 0 : pinnedTabs.length));
      // The tab's slot moved in the DOM: re-anchor it under the pointer right away. Only if
      // it did move, so a move that changed nothing can't repeat itself forever.
      void tick().then(() => press && tabs.join("\n") !== before && onPointerMove(e));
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

  // ---------- Tabs that don't fit ----------

  let scroller: HTMLDivElement;
  let allTabs = $state<HTMLButtonElement>();
  let overflowing = $state(false);
  let atStart = $state(true);
  let atEnd = $state(true);

  function measure() {
    if (!scroller) return;
    // The list button takes room itself: the tabs fit once they'd fit in that room too.
    const room = scroller.clientWidth + (allTabs ? allTabs.offsetWidth + parseFloat(getComputedStyle(allTabs).marginLeft) : 0);
    // By the slots, not scrollWidth: that counts tabs still sliding into place after one was
    // closed or moved, and nothing measures again once they stop.
    const first = scroller.firstElementChild as HTMLElement | null;
    const last = scroller.lastElementChild as HTMLElement | null;
    const width = first && last ? last.offsetLeft + last.offsetWidth - first.offsetLeft : 0;
    overflowing = width > room + 1;
    atStart = scroller.scrollLeft <= 1;
    atEnd = scroller.scrollLeft + scroller.clientWidth >= width - 1;
  }

  $effect(() => {
    const ro = new ResizeObserver(measure);
    ro.observe(scroller);
    return () => ro.disconnect();
  });

  // A tab opened or switched to scrolls into view.
  $effect(() => {
    void tabs.length;
    const path = active;
    void tick().then(() => {
      measure();
      if (!path || dragPath) return;
      const el = [...scroller.querySelectorAll<HTMLElement>(".tab")][restTabs.indexOf(path)];
      el?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  });

  // The wheel scrolls the row sideways.
  function onWheel(e: WheelEvent) {
    if (!overflowing || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    e.preventDefault();
    scroller.scrollLeft += e.deltaY;
  }

  async function pickTab() {
    const picked = await app.pick({
      title: "Open tabs",
      placeholder: "Search open tabs",
      options: tabs.map((p) => ({ value: p, label: app.tabLabel(p), hint: p === active ? "Current" : undefined })),
    });
    if (picked) onOpen(picked);
  }

  function onContextMenu(e: MouseEvent, path: string) {
    e.preventDefault();
    app.menuOpen = false;
    app.ctx = { x: e.clientX, y: e.clientY, items: tabMenu(path, () => onClose(path), split) };
  }

  function onMouseDown(e: MouseEvent, path: string) {
    // Middle click closes the tab, like in browsers.
    if (e.button === 1) {
      e.preventDefault();
      if (!app.isPinned(path)) onClose(path);
    }
  }

  /** Focuses the name field with the name selected up to its extension, as Explorer does. */
  function focusName(node: HTMLInputElement) {
    node.focus();
    const dot = node.value.lastIndexOf(".");
    node.setSelectionRange(0, dot > 0 ? dot : node.value.length);
  }

  function onRenameKey(e: KeyboardEvent, path: string) {
    // Keys typed in the field belong to it, not to the tab or the hotkeys.
    e.stopPropagation();
    const input = e.currentTarget as HTMLInputElement;
    if (e.key === "Enter") {
      e.preventDefault();
      void app.renameTab(path, input.value).then(() => app.focusEditor());
    }
    if (e.key === "Escape") {
      e.preventDefault();
      app.renamingTab = null;
      app.focusEditor();
    }
  }
</script>

{#snippet tabEl(path: string)}
  {@const icon = fileIcon(path)}
  <div
    class="tab"
    class:active={path === active}
    class:dragging={path === dragPath}
    class:unsaved={app.unsaved.has(path)}
    class:pinned={app.isPinned(path)}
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
    <span class="kind" role="img" aria-label={icon.label}><icon.Icon size={14} strokeWidth={1.75} /></span>
    {#if app.renamingTab === path}
      <input
        class="tab-name rename"
        value={app.tabLabel(path)}
        aria-label="New name"
        use:focusName
        onkeydown={(e) => onRenameKey(e, path)}
        onblur={(e) => app.renameTab(path, e.currentTarget.value)}
        onpointerdown={(e) => e.stopPropagation()}
        onmousedown={(e) => e.stopPropagation()}
        onclick={(e) => e.stopPropagation()}
        oncontextmenu={(e) => e.stopPropagation()}
      />
    {:else}
      <span class="tab-name">{app.tabLabel(path)}</span>
    {/if}
    {#if app.isPinned(path)}
      <!-- A pinned tab has no close button: its pin unpins it. -->
      <button
        class="tab-close"
        aria-label={app.unsaved.has(path) ? "Unpin tab (unsaved changes)" : "Unpin tab"}
        title="Unpin tab"
        onclick={(e) => {
          e.stopPropagation();
          app.togglePin(path);
        }}
      >
        <span class="dot"></span>
        <span class="x"><Pin size={13} strokeWidth={1.75} /></span>
      </button>
    {:else}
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
    {/if}
  </div>
{/snippet}

<div class="tabs" data-tauri-drag-region>
  {#if pinnedTabs.length}
    <!-- Pinned tabs stay put while the rest scroll. -->
    <div class="group pins" role="tablist" aria-label="Pinned tabs" data-tauri-drag-region>
      {#each pinnedTabs as path (path)}
        <div class="slot" animate:flip={{ duration: path === dragPath ? 0 : SLIDE_MS, easing: cubicOut }}>{@render tabEl(path)}</div>
      {/each}
    </div>
    <span class="pin-sep" aria-hidden="true"></span>
  {/if}
  <div
    class="group scroller"
    class:fade-start={!atStart}
    class:fade-end={!atEnd}
    role="tablist"
    data-tauri-drag-region
    bind:this={scroller}
    onscroll={measure}
    onwheel={onWheel}
  >
  {#each restTabs as path (path)}
    <div class="slot" animate:flip={{ duration: path === dragPath ? 0 : SLIDE_MS, easing: cubicOut }}>{@render tabEl(path)}</div>
  {/each}
  </div>
  {#if overflowing}
    <button class="icon-btn all-tabs" bind:this={allTabs} aria-label="All tabs" title="All tabs" onclick={pickTab}>
      <ChevronDown size={15} strokeWidth={1.75} />
      <span>{tabs.length}</span>
    </button>
  {/if}
  <button class="icon-btn new-tab" aria-label={newTitle} title={newTitle} onclick={onNew}>
    <Plus size={16} strokeWidth={1.75} />
  </button>
</div>

<style>
  .tabs {
    display: flex;
    align-items: flex-end;
    flex: 1;
    min-width: 0;
    padding-left: var(--gap-2);
  }
  .pins {
    display: flex;
    align-items: flex-end;
    gap: var(--gap-1);
    flex: none;
    margin-bottom: -1px;
    padding-bottom: 1px;
  }
  .pin-sep {
    align-self: center;
    flex: none;
    width: 1px;
    height: 16px;
    margin: 0 var(--gap-2) 0 var(--gap-1);
    background: var(--border-strong);
  }
  .slot {
    display: flex;
    flex: none;
  }
  .scroller {
    display: flex;
    align-items: flex-end;
    gap: var(--gap-1);
    min-width: 0;
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: none;
    /* Room for the active tab, which reaches 1px below the strip. */
    margin-bottom: -1px;
    padding-bottom: 1px;
  }
  .scroller::-webkit-scrollbar {
    display: none;
  }
  /* Tabs hidden past an edge fade out there. */
  .scroller.fade-start {
    mask-image: linear-gradient(to right, transparent, #000 24px);
  }
  .scroller.fade-end {
    mask-image: linear-gradient(to left, transparent, #000 24px);
  }
  .scroller.fade-start.fade-end {
    mask-image: linear-gradient(to right, transparent, #000 24px, #000 calc(100% - 24px), transparent);
  }

  .tab {
    display: flex;
    align-items: center;
    gap: var(--gap-2);
    height: 28px;
    flex: none;
    /* Names stay readable however many tabs are open; the row scrolls instead. */
    min-width: 96px;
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
  /* As wide as the name typed in it, up to the tab's own limit; the close button stays right. */
  .tab-name.rename {
    flex: 0 1 auto;
    field-sizing: content;
    min-width: 4ch;
  }
  .rename {
    height: 20px;
    margin: 0 auto 0 calc(-1 * var(--gap-1));
    padding: 0 var(--gap-1);
    border: 1px solid var(--accent);
    border-radius: 4px;
    background: var(--bg-editor);
    color: var(--text-1);
    font: inherit;
    outline: none;
  }
  .tab-name {
    /* Takes the room a short name leaves, so the close button sits at the tab's right edge. */
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .kind {
    display: inline-flex;
    flex: none;
    color: var(--text-3);
    transition: color var(--dur);
  }
  .tab:hover .kind,
  .tab.active .kind {
    color: var(--text-1);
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
  .tab.active .tab-close,
  .tab.pinned .tab-close {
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
    flex: none;
    margin-left: var(--gap-1);
  }
  .all-tabs {
    align-self: center;
    flex: none;
    width: auto;
    gap: 2px;
    padding: 0 6px;
    margin-left: var(--gap-1);
    font-size: var(--fs-small, 12px);
    color: var(--text-2);
  }
</style>
