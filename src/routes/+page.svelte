<script lang="ts">
  // App shell: top strip, sidebar, editor pane, menus and dialogs, plus global shortcuts.
  import { onMount } from "svelte";
  import { app } from "$lib/app.svelte";
  import TopStrip from "$lib/components/TopStrip.svelte";
  import Sidebar from "$lib/components/Sidebar.svelte";
  import EditorPane from "$lib/components/EditorPane.svelte";
  import Dialogs from "$lib/components/Dialogs.svelte";
  import ContextMenu from "$lib/components/ContextMenu.svelte";
  import Modal from "$lib/components/Modal.svelte";
  import Resizer from "$lib/components/Resizer.svelte";
  import { SIDEBAR_DEFAULT } from "$lib/app.svelte";
  import { isExternal } from "$lib/api";
  import { watchFileDrops } from "$lib/filedrop";
  import { appWindow } from "$lib/window";
  import { isCode } from "$lib/codefile";
  import { chordPending } from "$lib/vscodekeys";
  import { comboOf, hotkeys, type CommandId } from "$lib/hotkeys.svelte";

  /** Below this width a drag snaps the sidebar closed. */
  const SNAP_CLOSE_PX = 120;
  let resizing = $state(false);

  /** Narrowest editor worth keeping next to the sidebar; below it the sidebar hides. */
  const MIN_EDITOR_PX = 300;

  function fitSidebar() {
    if (app.sidebarOpen && window.innerWidth - app.sidebarWidth < MIN_EDITOR_PX) app.sidebarOpen = false;
  }

  function dragSidebar(x: number) {
    if (x < SNAP_CLOSE_PX) {
      app.sidebarOpen = false;
    } else {
      app.sidebarOpen = true;
      app.setSidebarWidth(x);
    }
  }

  onMount(() => {
    appWindow.showWhenPainted();
    app.init();
    // Save pending edits before any window close (button, Quit, Alt+F4, taskbar), and ask
    // before losing edits that couldn't be saved.
    const unClose = appWindow.onCloseRequested(() => app.readyToQuit());
    // Browser preview only: there is no close request there.
    const onUnload = () => {
      app.saveSession();
      void app.flush();
    };
    window.addEventListener("beforeunload", onUnload);
    // No browser context menu anywhere; Jotsy shows its own where it makes sense.
    const noMenu = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest("input, textarea")) e.preventDefault();
    };
    window.addEventListener("contextmenu", noMenu);
    // Ctrl+wheel over an editor changes its text size. A touchpad pinch comes as many small steps.
    let wheel = 0;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const editor = e.target instanceof Element && e.target.closest(".cm-editor");
      if (!editor || app.modal || app.settingsOpen || app.aboutOpen || app.whatsNew || app.ctx) return;
      if (wheel * e.deltaY < 0) wheel = 0;
      wheel += e.deltaY;
      if (Math.abs(wheel) < 50) return;
      app.zoom(wheel < 0 ? 1 : -1, editor);
      wheel = 0;
    };
    window.addEventListener("wheel", onWheel, { passive: false, capture: true });
    const unDrop = watchFileDrops({
      canDrop: () => !app.modal,
      dirAt: (el) => app.fileDropDir(el),
      onTarget: (dir) => app.setFileTarget(dir),
      open: (result) => void app.openDropped(result),
      onError: (e) => app.fail(e),
    });
    return () => {
      unDrop();
      window.removeEventListener("wheel", onWheel, { capture: true });
      window.removeEventListener("beforeunload", onUnload);
      void unClose.then((un) => un());
      window.removeEventListener("contextmenu", noMenu);
    };
  });

  /** Commands that work anywhere in the window; the rest belong to the editor. */
  const commands: Partial<Record<CommandId, () => unknown>> = {
    newNote: () => app.newNote(),
    newFolder: () => app.newFolder(),
    newTab: () => app.newNote("", { newTab: true }),
    closeTab: () => app.closeActiveTab(),
    reopenTab: () => void app.reopenClosed(),
    nextTab: () => stepTab(1),
    prevTab: () => stepTab(-1),
    openFile: () => app.openFile(),
    quickOpen: () => void app.quickOpen(),
    save: () => app.saveNow(),
    saveAs: () => app.saveAs(),
    searchNotes: () => {
      app.sidebarOpen = true;
      app.sidebarMode = "search";
    },
    focusTree: () => app.focusTree(),
    toggleSidebar: () => (app.sidebarOpen = !app.sidebarOpen),
    settings: () => (app.settingsOpen = true),
    zoomIn: () => app.zoom(1),
    zoomOut: () => app.zoom(-1),
    zoomReset: () => app.zoom(0),
    whitespace: () => app.toggleWhitespace(),
    trimWhitespace: () => app.trimWhitespace(),
    lineNumbers: () => app.toggleLineNumbers(),
    wordWrap: () => app.toggleWrapCode(),
    goToLine: () => app.askGoToLine(),
  };

  function stepTab(step: number) {
    if (app.tabs.length < 2 || !app.active) return;
    const i = app.tabs.indexOf(app.active);
    app.open(app.tabs[(i + step + app.tabs.length) % app.tabs.length]);
  }

  /** Renames the focused or selected item, or the open note when focus is in the editor. */
  function rename(from: HTMLElement) {
    const row = from.closest<HTMLElement>(".row[data-path]")?.dataset.path;
    // A file from outside the vault has no row in the sidebar: its tab takes the new name.
    if (!row && !app.selectedPath && app.active && isExternal(app.active)) {
      app.renamingTab = app.active;
      return;
    }
    const target = row ?? app.selectedPath ?? app.active;
    if (!target) return;
    app.sidebarOpen = true;
    app.sidebarMode = "files";
    app.revealActive();
    app.renamingPath = target;
  }

  /** Runs before the editor sees the key, so a hotkey wins over the editor's own keys. */
  function onKey(e: KeyboardEvent) {
    // Nothing runs behind a dialog, the settings or a context menu.
    if (app.modal || app.settingsOpen || app.aboutOpen || app.whatsNew || app.ctx) return;
    const from = e.target instanceof HTMLElement ? e.target : document.body;
    // Keys typed while renaming belong to the name field.
    if (from.closest(".row[data-path] input, .tab input")) return;
    // The second key of Ctrl+K Ctrl+0 is the editor's.
    if (chordPending()) return;
    const combo = comboOf(e);
    const pane = app.splitView?.contentDOM.contains(from) ? app.splitView : app.view;
    const inCode = !!pane?.contentDOM.contains(from) && isCode(pane.state);
    const id = hotkeys.command(combo, inCode);
    if (id === "rename") {
      if (from.closest("input, textarea")) return;
      rename(from);
    } else if (id && commands[id]) commands[id]();
    else if (!hotkeys.isFreed(combo)) return;
    e.preventDefault();
    e.stopPropagation();
  }
</script>

<svelte:window onkeydowncapture={onKey} onresize={fitSidebar} />

<div class="app" style:--sidebar-w="{app.sidebarWidth}px">
  <TopStrip />
  {#if app.sidebarOpen || resizing}
    <!-- Full-height handle on the sidebar border, through the top strip. -->
    <div class="sidebar-edge" style:left={app.sidebarOpen ? "var(--sidebar-w)" : "0px"}>
      <Resizer
        label="Resize sidebar"
        onDrag={dragSidebar}
        onStart={() => (resizing = true)}
        onEnd={() => (resizing = false)}
        onReset={() => app.setSidebarWidth(SIDEBAR_DEFAULT)}
      />
    </div>
  {/if}
  <div class="body">
    {#if app.sidebarOpen}
      <Sidebar />
    {/if}
    <EditorPane />
  </div>
  {#if app.error}
    <div class="toast" role="alert">{app.error}</div>
  {/if}
  {#if app.ctx}
    {#key app.ctx}
      <ContextMenu x={app.ctx.x} y={app.ctx.y} items={app.ctx.items} above={app.ctx.above} />
    {/key}
  {/if}
  <Modal />
  <Dialogs />
</div>

<style>
  .app {
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100vh;
  }
  .sidebar-edge {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 0;
    /* The panel border sits on the last pixel of the sidebar. */
    margin-left: -1px;
  }
  .body {
    display: flex;
    flex: 1;
    min-height: 0;
  }
  .toast {
    position: fixed;
    left: 50%;
    bottom: calc(var(--status-h) + var(--gap-4));
    transform: translateX(-50%);
    z-index: 300;
    padding: var(--gap-2) var(--gap-4);
    background: var(--bg-popover);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius);
    box-shadow: var(--shadow-pop);
    color: var(--text-1);
  }
</style>
