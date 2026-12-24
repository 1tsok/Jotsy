<script lang="ts">
  // Left panel: actions row, file tree or search results, and the footer.
  import { onMount } from "svelte";
  import { SquarePen, FolderPlus, ArrowDownAZ, ArrowUpAZ, ChevronsDownUp, ChevronsUpDown, GalleryVertical } from "@lucide/svelte";
  import { app } from "$lib/app.svelte";
  import { hotkeys } from "$lib/hotkeys.svelte";
  import { Folder } from "@lucide/svelte";
  import { fileIcon } from "$lib/fileicons";
  import { api, baseName, displayName } from "$lib/api";
  import { emptyAreaMenu } from "$lib/menus";
  import type { MenuEntry } from "$lib/menu";
  import { releaseUrl } from "$lib/updates";
  import { settingsOnGeneral } from "./Settings.svelte";
  import { RefreshCw, ScrollText, EyeOff, Settings2 } from "@lucide/svelte";
  import TreeNode from "./TreeNode.svelte";
  import Logo from "./Logo.svelte";

  let roots = $derived(
    [...app.tree].sort(
      (a, b) =>
        Number(b.is_dir) - Number(a.is_dir) ||
        (app.sortAsc ? 1 : -1) * a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }),
    ),
  );

  let searchInput = $state<HTMLInputElement | null>(null);
  let resultsEl = $state<HTMLDivElement | null>(null);

  let timer: ReturnType<typeof setTimeout>;
  // ---------- Update notice ----------

  function updateLabel(version: string): string {
    switch (app.updateStep) {
      case "downloading":
        return app.updateProgress < 0 ? "Downloading…" : `Downloading ${Math.round(app.updateProgress * 100)}%`;
      case "ready":
        return "Restart to update";
      case "installing":
        return "Updating…";
      default:
        return `Update to ${version}`;
    }
  }

  function updateTitle(version: string): string {
    if (app.updateStep === "ready")
      return app.updateMode === "auto"
        ? `Jotsy ${version} is ready. Click to restart now; otherwise it installs when Jotsy closes`
        : `Jotsy ${version} is ready. Click to restart and update`;
    if (app.updateStep === "found") return `Jotsy ${version} is available. Click to download it and restart`;
    return `Jotsy ${version}`;
  }

  function onUpdateMenu(e: MouseEvent) {
    e.preventDefault();
    const u = app.update;
    if (!u) return;
    const busy = app.updateStep === "downloading" || app.updateStep === "installing";
    const items: MenuEntry[] = [
      ...(busy
        ? []
        : [{ label: app.updateStep === "ready" ? "Restart to update" : "Update now", icon: RefreshCw, action: () => void app.updateNow() }]),
      { label: "What's new", icon: ScrollText, action: () => void api.openUrl(releaseUrl(u.version)).catch((err) => app.fail(err)) },
      ...(busy ? [] : [{ label: "Skip this version", icon: EyeOff, action: () => app.skipUpdate() }]),
      "sep",
      {
        label: "Update settings…",
        icon: Settings2,
        action: () => {
          settingsOnGeneral();
          app.settingsOpen = true;
        },
      },
    ];
    app.ctx = { x: e.clientX, y: e.clientY, items, above: true };
  }

  function onSearchInput(e: Event) {
    const q = (e.currentTarget as HTMLInputElement).value;
    clearTimeout(timer);
    timer = setTimeout(() => app.runSearch(q), 150);
  }

  function focusOnMount(node: HTMLInputElement) {
    node.focus();
    node.select();
  }

  onMount(() => {
    // Leave search mode on any click except in the search field or on a result,
    // including the empty part of the sidebar.
    const onDown = (e: MouseEvent) => {
      if (app.sidebarMode !== "search") return;
      const t = e.target as HTMLElement;
      if (searchInput?.contains(t) || (resultsEl?.contains(t) && t.closest(".hit"))) return;
      if (t.closest('[aria-label="Search notes"]')) return; // the toggle button handles itself
      // A press on the results' scrollbar: the list itself is the target, at x past its content.
      if (t === resultsEl && e.offsetX >= resultsEl.clientWidth) return;
      app.sidebarMode = "files";
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  });

  // Drops on the empty part of the tree go to the vault root. Rows handle their own.
  function onListDragOver(e: DragEvent) {
    if (!app.drag) return;
    if (app.canMoveInto(app.drag.paths, "")) {
      e.preventDefault();
      app.setDropTarget("");
    } else {
      app.setDropTarget(null);
    }
  }

  function onListDrop(e: DragEvent) {
    if (!app.drag) return;
    e.preventDefault();
    const paths = app.drag.paths;
    app.endDrag();
    void app.moveEntries(paths, "");
  }

  /** Keeps the floating drag label next to the pointer. */
  function onWindowDragOver(e: DragEvent) {
    if (app.drag) {
      app.drag.x = e.clientX;
      app.drag.y = e.clientY;
    }
  }

  let dragLabel = $derived.by(() => {
    const d = app.drag;
    if (!d) return null;
    const name = d.paths.length === 1 ? (app.find(d.paths[0])?.is_dir ? baseName(d.paths[0]) : displayName(d.paths[0])) : `${d.paths.length} items`;
    const dir = d.paths.length === 1 && !!app.find(d.paths[0])?.is_dir;
    const where = d.target === null ? null : d.target === "" ? "Move to vault root" : `Move into “${baseName(d.target)}”`;
    return { name, dir, where };
  });

  /** A click on the empty part of the tree clears the selection: new items then go to the root. */
  function onListClick(e: MouseEvent) {
    if (e.target !== e.currentTarget) return;
    app.selectedPath = null;
    app.multiSelected = [];
    (e.currentTarget as HTMLElement).focus();
  }

  /** With nothing selected, N / Shift+N make a note / folder in the root; Esc goes back to the note. */
  function onListKey(e: KeyboardEvent) {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Escape") app.focusEditor();
    if (e.code === "KeyN" && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      if (e.shiftKey) app.newFolder("");
      else app.newNote("");
    }
  }

  function onTreeContextMenu(e: MouseEvent) {
    // Rows stop propagation, so this only fires on the empty area.
    e.preventDefault();
    app.ctx = { x: e.clientX, y: e.clientY, items: emptyAreaMenu() };
  }
</script>

<svelte:window ondragover={onWindowDragOver} />

<aside class="sidebar">
  {#if app.sidebarMode === "files"}
    <div class="actions">
      <button class="icon-btn" aria-label="New note" title={hotkeys.hint("New note", "newNote")} onclick={() => app.newNote()}>
        <SquarePen size={16} strokeWidth={1.75} />
      </button>
      <button class="icon-btn" aria-label="New folder" title={hotkeys.hint("New folder", "newFolder")} onclick={() => app.newFolder()}>
        <FolderPlus size={16} strokeWidth={1.75} />
      </button>
      <button
        class="icon-btn"
        aria-label="Change sort order"
        title={app.sortAsc ? "Sorted A to Z" : "Sorted Z to A"}
        onclick={() => (app.sortAsc = !app.sortAsc)}
      >
        {#if app.sortAsc}<ArrowDownAZ size={16} strokeWidth={1.75} />{:else}<ArrowUpAZ size={16} strokeWidth={1.75} />{/if}
      </button>
      <button
        class="icon-btn"
        class:active={app.autoReveal}
        aria-label="Auto-reveal current file"
        aria-pressed={app.autoReveal}
        title="Auto-reveal current file"
        onclick={() => app.toggleAutoReveal()}
      >
        <GalleryVertical size={16} strokeWidth={1.75} />
      </button>
      {#if app.anyExpanded}
        <button class="icon-btn" aria-label="Collapse all" title="Collapse all" onclick={() => app.collapseAll()}>
          <ChevronsDownUp size={16} strokeWidth={1.75} />
        </button>
      {:else}
        <button class="icon-btn" aria-label="Expand all" title="Expand all" onclick={() => app.expandAll()}>
          <ChevronsUpDown size={16} strokeWidth={1.75} />
        </button>
      {/if}
    </div>

    <div
      class="list"
      class:drop-root={app.dropTarget === ""}
      role="tree"
      tabindex="-1"
      oncontextmenu={onTreeContextMenu}
      onclick={onListClick}
      onkeydown={onListKey}
      ondragover={onListDragOver}
      ondrop={onListDrop}
    >
      {#each roots as entry (entry.path)}
        <TreeNode {entry} depth={0} sortAsc={app.sortAsc} />
      {/each}
      {#if roots.length === 0}
        <p class="empty">Create your first note to get started.</p>
      {/if}
    </div>
  {:else}
    <div class="search">
      <input
        type="search"
        placeholder="Search notes"
        value={app.searchQuery}
        bind:this={searchInput}
        oninput={onSearchInput}
        onkeydown={(e) => e.key === "Escape" && (app.sidebarMode = "files")}
        use:focusOnMount
      />
    </div>
    <div class="list" bind:this={resultsEl}>
      {#each app.searchHits as hit, i (hit.path + ":" + hit.line + ":" + i)}
        <button class="hit" onclick={() => app.open(hit.path, { line: hit.line || undefined })}>
          <span class="hit-name">{displayName(hit.path)}</span>
          {#if hit.line}<span class="hit-text">{hit.text}</span>{/if}
        </button>
      {/each}
      {#if app.searchQuery.trim() && app.searchHits.length === 0}
        <p class="empty">No matches.</p>
      {/if}
    </div>
  {/if}

  {#if app.drag && dragLabel}
    <div class="drag-label" style:left="{app.drag.x + 14}px" style:top="{app.drag.y + 14}px" aria-hidden="true">
      <span class="drag-name">
        {#if dragLabel.dir}<Folder size={14} strokeWidth={1.75} />{:else}{@const icon = fileIcon(dragLabel.name)}<icon.Icon size={14} strokeWidth={1.75} />{/if}
        {dragLabel.name}
      </span>
      {#if dragLabel.where}<span class="drag-where">{dragLabel.where}</span>{/if}
    </div>
  {/if}

  <footer class="foot">
    <Logo height={18} />
    <span class="app-name">Jotsy</span>
    {#if app.update}
      {@const { version } = app.update}
      <button
        class="version update"
        class:busy={app.updateStep === "downloading" || app.updateStep === "installing"}
        title={updateTitle(version)}
        aria-label="Jotsy {__APP_VERSION__}. {updateTitle(version)}"
        onclick={() => void app.updateNow()}
        oncontextmenu={onUpdateMenu}
      >
        <span class="update-dot"></span><span class="update-text">{updateLabel(version)}</span>
      </button>
    {:else if app.unread.length}
      <button class="version update" title="See what changed in this version" onclick={() => app.openWhatsNew()}>
        <span class="update-dot"></span><span class="update-text">What's new in {__APP_VERSION__}</span>
      </button>
    {:else}
      <span class="version" title="Jotsy version">{__APP_VERSION__}</span>
    {/if}
  </footer>
</aside>

<style>
  .sidebar {
    position: relative;
    display: flex;
    flex-direction: column;
    width: var(--sidebar-w);
    flex: none;
    min-height: 0;
    background: var(--bg-side);
    border-right: 1px solid var(--border);
  }

  .actions {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--gap-1);
    height: var(--strip-h);
    flex: none;
  }

  .list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0 var(--gap-2) var(--gap-2);
    outline: none;
  }

  .list.drop-root {
    background: color-mix(in srgb, var(--focus) 8%, transparent);
  }

  .drag-label {
    position: fixed;
    z-index: 400;
    display: flex;
    flex-direction: column;
    gap: 2px;
    max-width: 260px;
    padding: 6px var(--gap-3);
    background: var(--bg-popover);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    box-shadow: var(--shadow-pop);
    pointer-events: none;
  }
  .drag-name {
    display: flex;
    align-items: center;
    gap: var(--gap-2);
    font-weight: 600;
    color: var(--text-1);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .drag-where {
    padding-left: 22px;
    color: var(--text-2);
    font-size: var(--fs-small);
  }

  .empty {
    margin: var(--gap-2);
    color: var(--text-3);
    line-height: 1.5;
  }

  .search {
    display: flex;
    align-items: center;
    height: var(--strip-h);
    padding: 0 var(--gap-2);
    flex: none;
  }
  .search input {
    width: 100%;
    height: var(--btn);
    padding: 0 var(--gap-2);
    font: inherit;
    color: var(--text-1);
    background: var(--bg-editor);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    outline: none;
    user-select: text;
  }
  .search input:focus {
    border-color: var(--focus);
  }

  .hit {
    display: flex;
    flex-direction: column;
    gap: 2px;
    width: 100%;
    padding: 6px var(--gap-2);
    border-radius: var(--radius-sm);
    text-align: left;
  }
  .hit:hover {
    background: var(--hover);
  }
  .hit-name {
    color: var(--text-1);
  }
  .hit-text {
    color: var(--text-2);
    font-size: var(--fs-small);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .foot {
    display: flex;
    align-items: center;
    gap: var(--gap-2);
    height: 44px;
    padding: 0 var(--gap-2) 0 var(--gap-4);
    flex: none;
    border-top: 1px solid var(--border);
  }
  .app-name {
    flex: 1;
    font-weight: 600;
  }
  .version {
    flex: none;
    padding-right: var(--gap-2);
    font-size: var(--fs-small);
    color: color-mix(in srgb, var(--text-3) 70%, transparent);
    font-variant-numeric: tabular-nums;
  }
  /* A newer release exists: the version links to its page. */
  .version.update {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--text-2);
    cursor: pointer;
  }
  .version.update.busy {
    cursor: default;
  }
  .version.update.busy .update-dot {
    animation: pulse 1.2s ease-in-out infinite;
  }
  @keyframes pulse {
    50% {
      opacity: 0.35;
    }
  }
  .version.update:hover {
    color: var(--text-1);
  }
  .version.update:hover .update-text {
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .update-dot {
    width: 6px;
    height: 6px;
    flex: none;
    border-radius: 50%;
    background: var(--accent);
  }
</style>
