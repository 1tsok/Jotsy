<script lang="ts">
  // Main editor column (breadcrumbs + CodeMirror), optional split pane, and the status bar.
  import { onMount } from "svelte";
  import { EditorView } from "@codemirror/view";
  import { ArrowDown, ArrowLeft, ArrowRight, CircleCheck, SquarePen } from "@lucide/svelte";
  import { app } from "$lib/app.svelte";
  import { hotkeys } from "$lib/hotkeys.svelte";
  import { baseName, displayName, crumbParts, isMarkdownFile, isExternal, clipboardContents } from "$lib/api";
  import { choiceScope } from "$lib/langchoice";
  import { editorMenu, formatMenu, indentMenu, languageMenu, placeCursorForMenu } from "$lib/menus";
  import { encodingLabel, formatLabel, EOL_LABELS } from "$lib/fileformat";
  import OutsideNote from "./OutsideNote.svelte";
  import SplitPane from "./SplitPane.svelte";
  import DiffBar from "./DiffBar.svelte";

  let host: HTMLDivElement;

  onMount(() => {
    const view = new EditorView({ parent: host });
    app.attachView(view);
    return () => view.destroy();
  });

  async function onContextMenu(e: MouseEvent) {
    const view = app.view;
    if (!view || !app.active) return;
    e.preventDefault();
    placeCursorForMenu(view, e);
    // Read before building, so Paste shows greyed out when there is nothing to paste.
    const clipboard = await clipboardContents();
    app.ctx = { x: e.clientX, y: e.clientY, items: editorMenu(view, e, clipboard) };
  }

  function onIndentClick(e: MouseEvent) {
    if (!app.indent) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    app.ctx = { x: r.left, y: r.top - 4, items: indentMenu(app.indent), above: true };
  }

  function onFormatClick(e: MouseEvent) {
    if (!app.format) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    app.ctx = { x: r.left, y: r.top - 4, items: formatMenu(app.format), above: true };
  }

  // Picking a language goes for all of these files.
  const languageTitle = $derived.by(() => {
    const scope = choiceScope(baseName(app.active ?? ""));
    return scope.startsWith("*") ? `Language of ${scope} files` : "Language of this file";
  });

  function onLanguageClick(e: MouseEvent) {
    if (!app.active) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    app.ctx = { x: r.left, y: r.top - 4, items: languageMenu(baseName(app.active)), above: true };
  }

  // Status bar hints: what .editorconfig sets for this file.
  let indentTitle = $derived(app.indentRuled ? "Set by .editorconfig. Change indentation" : "Change indentation");
  let formatTitle = $derived.by(() => {
    const r = app.rulesNow;
    const wants = [r?.eol && EOL_LABELS[r.eol], r?.charset && encodingLabel(r.charset.encoding, r.charset.bom)].filter(Boolean);
    const base = "Change encoding and line endings";
    return wants.length ? `${base}. .editorconfig asks for ${wants.join(", ")}, applied on save` : base;
  });

  let follow = $derived(app.active ? app.following.get(app.active) : undefined);
  let fresh = $derived(app.active && follow === false ? (app.newLines.get(app.active) ?? 0) : 0);

  let crumbs = $derived(app.active ? crumbParts(app.active) : []);
  let saveLabel = $derived(
    app.saveStatus === "saving" ? "Saving…" : app.saveStatus === "error" ? "Not saved" : "Saved",
  );
</script>

<section class="pane">
  <div class="panes">
    <div class="main">
      {#if app.active}
        <div class="crumbs">
          <button class="icon-btn" aria-label="Back" disabled={!app.canBack} onclick={() => app.goBack()}>
            <ArrowLeft size={16} strokeWidth={1.75} />
          </button>
          <button class="icon-btn" aria-label="Forward" disabled={!app.canFwd} onclick={() => app.goForward()}>
            <ArrowRight size={16} strokeWidth={1.75} />
          </button>
          <nav class="path" aria-label="Note location">
            {#each crumbs as part}
              <span>{part}</span><span class="slash">/</span>
            {/each}
            <span class="current">{displayName(app.active)}</span>
          </nav>
          {#if isExternal(app.active)}<OutsideNote path={app.active} />{/if}
        </div>
      {/if}

      <div class="host" class:hidden={!app.active} bind:this={host} oncontextmenu={onContextMenu} role="presentation"></div>

      {#if fresh > 0 && app.active}
        {@const path = app.active}
        <button class="fresh" onclick={() => app.setFollow(path, true)}>
          <ArrowDown size={14} strokeWidth={2} />
          {fresh === 1 ? "1 new line" : `${fresh.toLocaleString("en-US")} new lines`}
        </button>
      {/if}

      {#if !app.active}
        <div class="empty">
          <button class="new-note" onclick={() => app.newNote()}>
            <SquarePen size={16} strokeWidth={1.75} />
            <span>New note</span>
            {#if hotkeys.key("newNote")}<kbd>{hotkeys.key("newNote").replaceAll("+", " + ")}</kbd>{/if}
          </button>
        </div>
      {/if}
    </div>

    {#if app.splitPath}
      <SplitPane path={app.splitPath} />
    {/if}

    {#if app.diffShown}<DiffBar />{/if}


  </div>

  <footer class="status">
    {#if app.active}
      {#if isMarkdownFile(app.active)}
        <span class="progress" title="Lines marked done with strikethrough">
          <CircleCheck size={13} strokeWidth={1.75} />
          {app.done.done} of {app.done.total} done
        </span>
      {/if}
      <button class="stat push" title={hotkeys.hint("Go to line", "goToLine")} onclick={() => app.askGoToLine()}>
        Ln {app.cursor.line}, Col {app.cursor.col}
      </button>
      {#if app.indent}
        <button class="stat" title={indentTitle} onclick={onIndentClick}>
          {app.indent.tabs ? "Tabs" : "Spaces"}: {app.indent.size}
        </button>
      {/if}
      {#if app.indent && app.format}
        <button class="stat" title={formatTitle} onclick={onFormatClick}>
          {formatLabel(app.format)}
        </button>
      {/if}
      <!-- After the encoding, as VS Code has it. -->
      {#if isMarkdownFile(app.active)}
        <span>{app.languageName(app.active)}</span>
      {:else}
        <button class="stat" title={languageTitle} onclick={onLanguageClick}>
          {app.languageName(app.active)}
        </button>
      {/if}
      {#if follow !== undefined && app.active}
        {@const path = app.active}
        <button
          class="stat follow"
          class:on={follow}
          title={follow ? "Showing new lines as they're written. Click to stay where you are" : "Jump to the end and show new lines as they're written"}
          onclick={() => app.setFollow(path, !follow)}
        >
          {#if follow}<span class="dot"></span>Following{:else}Follow{/if}
        </button>
      {/if}
      {#if app.active && app.unsaved.has(app.active)}
        <span title={hotkeys.hint("Save", "save")}>Unsaved</span>
      {:else}
        <span class:err={app.saveStatus === "error"}>{saveLabel}</span>
      {/if}
    {/if}
  </footer>
</section>

<style>
  .pane {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    min-height: 0;
    background: var(--bg-editor);
  }
  .panes {
    position: relative;
    display: flex;
    flex: 1;
    min-height: 0;
  }
  .main {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
  }

  .crumbs {
    display: flex;
    align-items: center;
    gap: var(--gap-1);
    height: var(--strip-h);
    padding: 0 var(--gap-2);
    flex: none;
  }
  .crumbs .icon-btn:disabled {
    color: var(--text-3);
    opacity: 0.5;
    background: none;
  }
  .path {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    margin-left: var(--gap-2);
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
  .host.hidden {
    display: none;
  }

  .empty {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--gap-1);
  }
  /* Pill button for the empty state: 38px tall, 1px border,
     16px icon, 8px gaps, and a 22px shortcut chip with 8px around it. */
  .new-note {
    display: inline-flex;
    align-items: center;
    gap: var(--gap-2);
    height: 38px;
    /* 7px + 1px border = the same 8px around the chip as above and below it. */
    padding: 0 7px 0 var(--gap-3);
    font-size: var(--fs-ui);
    color: var(--text-1);
    border: 1px solid var(--border-strong);
    border-radius: 19px;
    transition: background var(--dur);
  }
  .new-note:hover {
    background: var(--hover);
  }
  .new-note:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  .new-note :global(svg) {
    color: var(--text-2);
  }
  .new-note kbd {
    display: inline-flex;
    align-items: center;
    height: 22px;
    padding: 0 6px;
    font: inherit;
    color: var(--text-1);
    background: var(--chip);
    border-radius: 11px;
  }

  .status {
    display: flex;
    align-items: center;
    gap: var(--gap-4);
    height: var(--status-h);
    padding: 0 var(--gap-4);
    flex: none;
    font-size: var(--fs-small);
    color: var(--text-3);
    border-top: 1px solid var(--border);
  }
  .progress {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .stat {
    height: 20px;
    margin: 0 calc(-1 * var(--gap-2));
    padding: 0 var(--gap-2);
    border-radius: var(--radius-sm);
    font: inherit;
    color: inherit;
  }
  /* After .stat, whose margin would undo it: the rest of the bar sits on the right. */
  .push {
    margin-left: auto;
  }
  .stat:hover {
    background: var(--hover);
    color: var(--text-2);
  }
  .err {
    color: var(--danger);
  }
  .follow {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .follow.on {
    color: var(--text-2);
  }
  .dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent);
  }
  .main {
    position: relative;
  }
  .fresh {
    position: absolute;
    right: var(--gap-4);
    bottom: var(--gap-3);
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 12px;
    border-radius: 999px;
    border: 1px solid var(--border-strong);
    background: var(--bg-popover);
    box-shadow: var(--shadow-pop);
    color: var(--text-1);
    font: inherit;
    font-size: var(--fs-small, 12px);
    z-index: 5;
  }
  .fresh:hover {
    background: var(--hover);
  }
</style>
