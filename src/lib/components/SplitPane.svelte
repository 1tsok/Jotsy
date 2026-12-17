<script lang="ts">
  // Right-hand pane opened with "Open to the right": its tabs live in the top strip.
  // Shares documents with the main pane.
  import { onMount } from "svelte";
  import { EditorView } from "@codemirror/view";
  import { app, isDiskCopy } from "$lib/app.svelte";
  import { crumbParts, isExternal, clipboardContents } from "$lib/api";
  import { editorMenu, placeCursorForMenu } from "$lib/menus";
  import { SPLIT_DEFAULT } from "$lib/app.svelte";
  import OutsideNote from "./OutsideNote.svelte";
  import Resizer from "./Resizer.svelte";
  import { syncFocus } from "$lib/livemarks";

  let sectionEl: HTMLElement;

  function onDrag(x: number) {
    // The ratio is measured against the whole editor area (main + split).
    const area = sectionEl.parentElement!.getBoundingClientRect();
    app.setSplitRatio((area.right - x) / area.width);
  }

  let { path }: { path: string } = $props();
  let host: HTMLDivElement;
  let view: EditorView | null = null;

  onMount(() => {
    view = new EditorView({ parent: host, state: app.splitStateFor(path) });
    app.splitView = view;
    // Tell the top strip how wide this pane is, so its tab group sits right above it.
    const measure = () => (app.splitWidth = document.documentElement.clientWidth - sectionEl.getBoundingClientRect().left);
    const ro = new ResizeObserver(measure);
    ro.observe(sectionEl);
    measure();
    return () => {
      ro.disconnect();
      if (app.splitView === view) app.splitView = null;
      view?.destroy();
    };
  });

  // Swap the document when another split tab becomes active; keep the outgoing tab's cursor and undo.
  let shown = "";
  $effect(() => {
    if (!shown) shown = path;
    if (view && path !== shown) {
      app.keepSplitState(shown, view.state);
      shown = path;
      view.setState(app.splitStateFor(path));
      syncFocus(view);
    }
  });

  let crumbs = $derived(crumbParts(isDiskCopy(path) ? path.slice("disk:".length) : path));

  async function onContextMenu(e: MouseEvent) {
    if (!view) return;
    e.preventDefault();
    placeCursorForMenu(view, e);
    // Read before building, so Paste shows greyed out when there is nothing to paste.
    const clipboard = await clipboardContents();
    app.ctx = { x: e.clientX, y: e.clientY, items: editorMenu(view, e, clipboard) };
  }
</script>

<section class="split" bind:this={sectionEl} style:flex-basis="{app.splitRatio * 100}%">
  <Resizer label="Resize pane" side="left" {onDrag} onReset={() => app.setSplitRatio(SPLIT_DEFAULT)} />
  <header>
    <nav class="path" aria-label="Note location">
      {#each crumbs as part}
        <span>{part}</span><span class="slash">/</span>
      {/each}
      <span class="current">{app.tabLabel(path)}</span>
    </nav>
    {#if isExternal(path)}<OutsideNote {path} />{/if}
  </header>
  <div class="host" bind:this={host} oncontextmenu={onContextMenu} role="presentation"></div>
</section>

<style>
  .split {
    position: relative;
    display: flex;
    flex-direction: column;
    flex-grow: 0;
    flex-shrink: 0;
    min-width: 0;
    border-left: 1px solid var(--border);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    height: var(--strip-h);
    padding: 0 var(--gap-2) 0 var(--gap-4);
    flex: none;
    color: var(--text-1);
  }
  .path {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    color: var(--text-2);
    white-space: nowrap;
    overflow: hidden;
  }
  .slash {
    color: var(--text-3);
  }
  .current {
    color: var(--text-1);
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .host {
    flex: 1;
    min-height: 0;
  }
</style>
