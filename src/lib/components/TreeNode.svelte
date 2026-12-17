<script lang="ts">
  // One row of the file tree, rendering its children recursively.
  import { ChevronRight, ChevronDown } from "@lucide/svelte";
  import { fileIcon } from "$lib/fileicons";
  import { app } from "$lib/app.svelte";
  import { displayName, parentDir, type Entry } from "$lib/api";
  import { fileMenu, folderMenu, selectionMenu } from "$lib/menus";
  import TreeNode from "./TreeNode.svelte";

  let { entry, depth, sortAsc }: { entry: Entry; depth: number; sortAsc: boolean } = $props();

  let renaming = $derived(app.renamingPath === entry.path);
  let open = $derived(!!app.expanded[entry.path]);
  let label = $derived(entry.is_dir ? entry.name : displayName(entry.path));

  let children = $derived(
    [...entry.children].sort(
      (a, b) =>
        Number(b.is_dir) - Number(a.is_dir) ||
        (sortAsc ? 1 : -1) * a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }),
    ),
  );

  function onClick(e?: MouseEvent) {
    if (e?.shiftKey && app.selectedPath) {
      selectRange(app.selectedPath, entry.path);
      return;
    }
    app.multiSelected = [];
    app.selectedPath = entry.path;
    if (entry.is_dir) app.toggleFolder(entry.path);
    // Ctrl+click opens in a new tab; a plain click replaces the current tab.
    else app.open(entry.path, { newTab: !!e?.ctrlKey });
  }

  function onMouseDown(e: MouseEvent) {
    if (e.button === 1 && !entry.is_dir) {
      e.preventDefault();
      app.open(entry.path, { newTab: true });
    }
  }

  /** Selects every visible row between the anchor and `to`, in on-screen order. */
  function selectRange(anchor: string, to: string) {
    const rows = [...document.querySelectorAll<HTMLElement>(".sidebar .row[data-path]")].map((r) => r.dataset.path!);
    const a = rows.indexOf(anchor);
    const b = rows.indexOf(to);
    if (a < 0 || b < 0) return;
    app.multiSelected = rows.slice(Math.min(a, b), Math.max(a, b) + 1);
  }

  function onContextMenu(e: MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    const paths = app.selectionFor(entry.path);
    if (paths.length > 1) {
      app.ctx = { x: e.clientX, y: e.clientY, items: selectionMenu(paths) };
      return;
    }
    app.multiSelected = [];
    app.selectedPath = entry.path;
    app.ctx = { x: e.clientX, y: e.clientY, items: entry.is_dir ? folderMenu(entry.path) : fileMenu(entry.path) };
  }

  // ---------- Drag to move ----------

  // An empty image hides the browser's drag ghost; Sidebar draws its own label instead.
  const blank = new Image();
  blank.src = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

  /** The folder a drop on this row lands in: the folder itself, or a file's parent. */
  let dropDir = $derived(entry.is_dir ? entry.path : parentDir(entry.path));

  function onDragStart(e: DragEvent) {
    const paths = app.selectionFor(entry.path);
    if (paths.length === 1) {
      app.multiSelected = [];
      app.selectedPath = entry.path;
    }
    e.dataTransfer!.effectAllowed = "move";
    e.dataTransfer!.setData("application/x-jotsy-paths", JSON.stringify(paths));
    e.dataTransfer!.setDragImage(blank, 0, 0);
    app.drag = { paths, x: e.clientX, y: e.clientY, target: null };
  }

  function onDragOver(e: DragEvent) {
    if (!app.drag) return;
    e.stopPropagation();
    if (app.canMoveInto(app.drag.paths, dropDir)) {
      e.preventDefault();
      e.dataTransfer!.dropEffect = "move";
      app.setDropTarget(dropDir);
    } else {
      app.setDropTarget(null);
    }
  }

  function onDrop(e: DragEvent) {
    if (!app.drag) return;
    e.preventDefault();
    e.stopPropagation();
    const paths = app.drag.paths;
    app.endDrag();
    void app.moveEntries(paths, dropDir);
  }

  function focusSelect(node: HTMLInputElement) {
    node.focus();
    node.select();
  }

  function onRenameKey(e: KeyboardEvent) {
    // Keys typed in the field belong to it: they must not reach the row's own
    // Enter (open), F2 or Delete (delete the note) handlers.
    e.stopPropagation();
    const input = e.currentTarget as HTMLInputElement;
    if (e.key === "Enter") {
      e.preventDefault();
      void app.rename(entry.path, input.value).then(refocus);
    }
    if (e.key === "Escape") {
      app.renamingPath = null;
      refocus();
    }
  }

  /**
   * After naming from the keyboard, focus goes where the next keys belong: the open note's text,
   * or the renamed row, so N / Shift+N keep working.
   */
  function refocus() {
    if (app.selectedPath && app.selectedPath === app.active) app.focusEditor();
    else app.focusTree();
  }
</script>

<!-- A folder and its open children form one group, highlighted as a whole while it is the drop target. -->
<div class="group" class:drop={entry.is_dir && app.dropTarget === entry.path}>
<div
  class="row"
  class:selected={app.isSelected(entry.path)}
  style:padding-left="calc(var(--gap-2) + {depth} * var(--indent))"
  data-path={entry.path}
  role="treeitem"
  aria-selected={app.isSelected(entry.path)}
  aria-expanded={entry.is_dir ? open : undefined}
  tabindex="0"
  draggable={!renaming}
  onclick={onClick}
  onmousedown={onMouseDown}
  oncontextmenu={onContextMenu}
  ondblclick={() => (app.renamingPath = entry.path)}
  ondragstart={onDragStart}
  ondragover={onDragOver}
  ondrop={onDrop}
  ondragend={() => app.endDrag()}
  onkeydown={(e) => {
    if (e.key === "Enter") onClick();
    if (e.key === "Delete") app.removeMany(app.selectionFor(entry.path));
    if (e.key === "Escape") app.focusEditor();
    // N: new note here, Shift+N: new folder here. By physical key, so it works in any layout.
    if (e.code === "KeyN" && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      app.multiSelected = [];
      app.selectedPath = entry.path;
      if (e.shiftKey) app.newFolder();
      else app.newNote();
    }
  }}
>
  <span class="icon">
    {#if entry.is_dir}
      {#if open}<ChevronDown size={14} strokeWidth={1.75} />{:else}<ChevronRight size={14} strokeWidth={1.75} />{/if}
    {:else}
      {@const icon = fileIcon(entry.path)}
      <icon.Icon size={14} strokeWidth={1.75} />
    {/if}
  </span>
  {#if renaming}
    <input
      class="rename"
      value={label}
      use:focusSelect
      onkeydown={onRenameKey}
      onblur={(e) => app.rename(entry.path, (e.currentTarget as HTMLInputElement).value)}
      onclick={(e) => e.stopPropagation()}
    />
  {:else}
    <span class="name">{label}</span>
  {/if}
</div>

{#if entry.is_dir && open}
  {#each children as child (child.path)}
    <TreeNode entry={child} depth={depth + 1} {sortAsc} />
  {/each}
{/if}
</div>

<style>
  .group {
    border-radius: var(--radius-sm);
  }
  .group.drop {
    background: color-mix(in srgb, var(--focus) 14%, transparent);
  }
  .group.drop > .row {
    color: var(--focus);
  }
  .group.drop > .row :global(svg) {
    color: var(--focus);
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--gap-2);
    height: var(--row-h);
    padding-right: var(--gap-2);
    border-radius: var(--radius-sm);
    color: var(--text-2);
    white-space: nowrap;
  }
  .row:hover {
    background: var(--hover);
    color: var(--text-1);
  }
  .row.selected {
    background: var(--selected);
    color: var(--text-1);
  }
  .row:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: -2px;
  }
  .icon {
    display: inline-flex;
    width: 14px;
    flex: none;
    color: var(--text-3);
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .rename {
    flex: 1;
    min-width: 0;
    height: 22px;
    padding: 0 var(--gap-1);
    font: inherit;
    color: var(--text-1);
    background: var(--bg-editor);
    border: 1px solid var(--focus);
    border-radius: 4px;
    outline: none;
    user-select: text;
  }
</style>
