<script lang="ts">
  // One 36px strip replacing the OS title bar:
  // [menu · search · collapse] | tabs · new tab | window controls
  // With the split pane open, the tabs split in two: the right group sits over the split pane.
  import { onMount } from "svelte";
  import { appWindow as win } from "$lib/window";
  import { TextAlignStart, Search, X, Minus, Square, Copy } from "@lucide/svelte";
  import SidebarIcon from "./SidebarIcon.svelte";
  import TabGroup from "./TabGroup.svelte";
  import { app } from "$lib/app.svelte";
  import { hotkeys } from "$lib/hotkeys.svelte";
  import AppMenu from "./AppMenu.svelte";

  let maximized = $state(false);

  onMount(() => {
    win.isMaximized().then((m) => (maximized = m));
    const un = win.onResized(async () => (maximized = await win.isMaximized()));
    return () => {
      un.then((f) => f());
    };
  });

  function toggleSearch() {
    app.sidebarOpen = true;
    app.sidebarMode = app.sidebarMode === "search" ? "files" : "search";
  }

</script>

<header class="strip">
  <div class="left" class:collapsed={!app.sidebarOpen} data-tauri-drag-region>
    <button
      class="icon-btn menu-btn"
      class:active={app.menuOpen}
      aria-label="Menu"
      title="Menu"
      onclick={() => (app.menuOpen = !app.menuOpen)}
    >
      <TextAlignStart size={16} strokeWidth={1.75} />
      {#if app.unusedImages}<span class="dot"></span>{/if}
    </button>
    {#if app.sidebarOpen}
      <button
        class="icon-btn"
        class:active={app.sidebarMode === "search"}
        aria-label="Search notes"
        title={hotkeys.hint("Search notes", "searchNotes")}
        onclick={toggleSearch}
      >
        <Search size={16} strokeWidth={1.75} />
      </button>
      <div class="spacer" data-tauri-drag-region></div>
    {/if}
    <button
      class="icon-btn"
      aria-label={app.sidebarOpen ? "Hide sidebar" : "Show sidebar"}
      title={hotkeys.hint(app.sidebarOpen ? "Hide sidebar" : "Show sidebar", "toggleSidebar")}
      onclick={() => (app.sidebarOpen = !app.sidebarOpen)}
    >
      <SidebarIcon open={app.sidebarOpen} />
    </button>
  </div>

  <div class="right" data-tauri-drag-region>
    <TabGroup
      tabs={app.tabs}
      active={app.active}
      onOpen={(p) => app.open(p)}
      onClose={(p) => app.close(p)}
      onMove={(p, i) => app.moveTab(p, i)}
      onNew={() => app.newNote("", { newTab: true })}
      newTitle={hotkeys.hint("New tab", "newTab")}
    />
    {#if app.splitPath}
      <div class="split-tabs" style:width="{app.splitWidth}px" data-tauri-drag-region>
        <TabGroup
          tabs={app.splitTabs}
          active={app.splitPath}
          onOpen={(p) => app.openSplitTab(p)}
          onClose={(p) => app.closeSplitTab(p)}
          onMove={(p, i) => app.moveSplitTab(p, i)}
          onNew={() => app.newNote("", { toRight: true })}
          newTitle="New note on the right"
          split
        />
        {@render winctl()}
      </div>
    {:else}
      {@render winctl()}
    {/if}
  </div>

  {#snippet winctl()}
    <div class="winctl">
      <button aria-label="Minimize" onclick={() => win.minimize()}><Minus size={16} strokeWidth={1.25} /></button>
      <button aria-label={maximized ? "Restore" : "Maximize"} onclick={() => win.toggleMaximize()}>
        {#if maximized}<Copy size={13} strokeWidth={1.25} />{:else}<Square size={13} strokeWidth={1.25} />{/if}
      </button>
      <button class="close" aria-label="Close" onclick={() => win.close()}>
        <X size={16} strokeWidth={1.25} />
      </button>
    </div>
  {/snippet}

  {#if app.menuOpen}
    <AppMenu />
  {/if}
</header>

<style>
  .strip {
    position: relative;
    display: flex;
    height: var(--strip-h);
    flex: none;
    background: var(--bg-side);
    border-bottom: 1px solid var(--border);
  }

  .left {
    display: flex;
    align-items: center;
    gap: var(--gap-1);
    width: var(--sidebar-w);
    padding: 0 var(--gap-2);
    flex: none;
    border-right: 1px solid var(--border);
  }
  .left.collapsed {
    width: auto;
  }
  .menu-btn {
    position: relative;
  }
  .dot {
    position: absolute;
    top: 4px;
    right: 3px;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent);
  }
  .spacer {
    flex: 1;
    align-self: stretch;
  }

  .right {
    display: flex;
    flex: 1;
    min-width: 0;
  }

  .split-tabs {
    display: flex;
    flex: none;
    min-width: 0;
    border-left: 1px solid var(--border);
  }

  .winctl {
    display: flex;
    flex: none;
  }
  .winctl button {
    width: 46px;
    height: 100%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--text-2);
    transition: background var(--dur), color var(--dur);
  }
  .winctl button:hover {
    background: var(--hover);
    color: var(--text-1);
  }
  .winctl .close:hover {
    background: var(--close-hover);
    color: #fff;
  }
</style>
