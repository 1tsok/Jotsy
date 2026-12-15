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
    const unClose = appWindow.onCloseRequested(() => app.readyToClose());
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
    const unDrop = watchFileDrops({
      canDrop: () => !app.modal,
      dirAt: (el) => app.fileDropDir(el),
      onTarget: (dir) => app.setFileTarget(dir),
      open: (result) => void app.openDropped(result),
      onError: (e) => app.fail(e),
    });
    return () => {
      unDrop();
      window.removeEventListener("beforeunload", onUnload);
      void unClose.then((un) => un());
      window.removeEventListener("contextmenu", noMenu);
    };
  });

  function onKey(e: KeyboardEvent) {
    // Nothing runs behind a dialog, the settings or a context menu.
    if (app.modal || app.settingsOpen || app.shortcutsOpen || app.ctx) return;
    if (e.key === "F2" && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      // Rename the selected item, or the open note when focus is in the editor.
      const target = app.selectedPath ?? (app.active && !isExternal(app.active) ? app.active : null);
      if (target && !(e.target as HTMLElement).closest("input, textarea")) {
        e.preventDefault();
        app.sidebarOpen = true;
        app.sidebarMode = "files";
        app.revealActive();
        app.renamingPath = target;
      }
      return;
    }
    if (!e.ctrlKey || e.altKey) return;
    // Letters by their physical key, so shortcuts also work in the Ukrainian layout.
    const k = /^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : e.key.toLowerCase();
    const plain = !e.shiftKey;
    const handled = () => e.preventDefault();

    if (k === "n" && plain) (handled(), app.newNote());
    else if (k === "n" && e.shiftKey) (handled(), app.newFolder());
    else if (k === "e" && e.shiftKey) (handled(), app.focusTree());
    else if (k === "t" && plain) (handled(), app.newNote("", { newTab: true }));
    else if (k === "o" && plain) (handled(), app.openFile());
    else if (k === "s" && plain) (handled(), app.saveNow());
    else if (k === "s" && e.shiftKey) (handled(), app.saveAs());
    else if (k === "f" && e.shiftKey) {
      handled();
      app.sidebarOpen = true;
      app.sidebarMode = "search";
    } else if (k === "w" && plain) {
      handled();
      if (app.active) app.close(app.active);
    } else if (k === "tab" && app.tabs.length > 1 && app.active) {
      handled();
      const i = app.tabs.indexOf(app.active);
      const step = e.shiftKey ? -1 : 1;
      app.open(app.tabs[(i + step + app.tabs.length) % app.tabs.length]);
    } else if (e.key === "\\") {
      handled();
      app.sidebarOpen = !app.sidebarOpen;
    } else if (e.key === ",") {
      handled();
      app.settingsOpen = true;
    }
  }
</script>

<svelte:window onkeydown={onKey} onresize={fitSidebar} />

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
      <ContextMenu x={app.ctx.x} y={app.ctx.y} items={app.ctx.items} />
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
