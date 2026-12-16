<script lang="ts">
  // Find / replace bar at the top of the editor.
  // CodeMirror owns the search state; this component only reads and sets it.
  import { untrack } from "svelte";
  import type { EditorView, ViewUpdate } from "@codemirror/view";
  import { runScopeHandlers } from "@codemirror/view";
  import {
    SearchQuery,
    getSearchQuery,
    setSearchQuery,
    findNext,
    findPrevious,
    selectMatches,
    replaceNext,
    replaceAll,
    closeSearchPanel,
  } from "@codemirror/search";
  import { Search, ArrowUp, ArrowDown, SquareDashedText, X, CaseSensitive, Regex, Replace, ReplaceAll } from "@lucide/svelte";
  import { hotkeys } from "$lib/hotkeys.svelte";

  let { view, replaceMode = false }: { view: EditorView; replaceMode?: boolean } = $props();

  // The panel lives as long as its view; props never change after mount.
  const start = untrack(() => getSearchQuery(view.state));
  let search = $state(start.search);
  let replace = $state(start.replace);
  let caseSensitive = $state(start.caseSensitive);
  let regexp = $state(start.regexp);
  let showReplace = $state(untrack(() => replaceMode));
  let total = $state(0);
  let current = $state(0);
  let invalid = $state(false);
  let replaceInput = $state<HTMLInputElement | null>(null);
  let findInput = $state<HTMLInputElement | null>(null);

  const LIMIT = 1000;

  function commit() {
    const q = new SearchQuery({ search, replace, caseSensitive, regexp, literal: !regexp });
    if (!q.eq(getSearchQuery(view.state))) view.dispatch({ effects: setSearchQuery.of(q) });
    count();
  }

  /** Counts matches and finds which one the selection sits on. */
  function count() {
    const q = getSearchQuery(view.state);
    invalid = !!q.search && !q.valid;
    total = 0;
    current = 0;
    if (!q.search || !q.valid) return;
    const sel = view.state.selection.main;
    const cursor = q.getCursor(view.state);
    for (let r = cursor.next(); !r.done && total < LIMIT; r = cursor.next()) {
      total++;
      if (r.value.from === sel.from && r.value.to === sel.to) current = total;
    }
  }

  /** Called by the panel on every editor update. */
  export function update(u: ViewUpdate) {
    const q = getSearchQuery(u.state);
    if (!q.eq(getSearchQuery(u.startState))) {
      search = q.search;
      replace = q.replace;
      caseSensitive = q.caseSensitive;
      regexp = q.regexp;
    }
    if (u.docChanged || u.selectionSet || !q.eq(getSearchQuery(u.startState))) count();
  }

  /** Focuses the find field with its text selected, ready to type over. */
  export function focus() {
    findInput?.focus();
    findInput?.select();
  }

  export function setReplaceMode(on: boolean, focus = false) {
    showReplace = on;
    if (on && focus) queueMicrotask(() => replaceInput?.focus());
  }

  count();

  function onFindKey(e: KeyboardEvent) {
    if (e.key === "Enter") {
      e.preventDefault();
      if (e.altKey) selectMatches(view);
      else (e.shiftKey ? findPrevious : findNext)(view);
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeSearchPanel(view);
    } else if (runScopeHandlers(view, e, "search-panel")) {
      e.preventDefault();
    }
  }

  function onReplaceKey(e: KeyboardEvent) {
    if (e.key === "Enter") {
      e.preventDefault();
      (e.ctrlKey || e.metaKey ? replaceAll : replaceNext)(view);
    } else onFindKey(e);
  }

  const counter = $derived(
    !search ? "" : invalid ? "Invalid" : total === 0 ? "No results" : `${current || "–"} / ${total >= LIMIT ? `${LIMIT}+` : total}`,
  );
</script>

<div class="find">
  <div class="row">
    <label class="field" class:empty={!!search && total === 0}>
      <Search size={16} strokeWidth={1.75} />
      <input
        bind:this={findInput}
        type="text"
        placeholder="Find…"
        spellcheck="false"
        autocomplete="off"
        bind:value={search}
        oninput={commit}
        onkeydown={onFindKey}
      />
      {#if counter}<span class="count">{counter}</span>{/if}
      <button
        class="toggle"
        class:on={caseSensitive}
        title="Match case"
        aria-pressed={caseSensitive}
        onclick={() => ((caseSensitive = !caseSensitive), commit())}
      >
        <CaseSensitive size={16} strokeWidth={1.75} />
      </button>
      <button
        class="toggle"
        class:on={regexp}
        title="Regular expression"
        aria-pressed={regexp}
        onclick={() => ((regexp = !regexp), commit())}
      >
        <Regex size={16} strokeWidth={1.75} />
      </button>
    </label>
    <button class="icon" title="Previous (Shift+Enter)" disabled={!total} onclick={() => findPrevious(view)}>
      <ArrowUp size={16} strokeWidth={1.75} />
    </button>
    <button class="icon" title="Next (Enter)" disabled={!total} onclick={() => findNext(view)}>
      <ArrowDown size={16} strokeWidth={1.75} />
    </button>
    <button class="icon" title="Select all matches (Alt+Enter)" disabled={!total} onclick={() => selectMatches(view)}>
      <SquareDashedText size={16} strokeWidth={1.75} />
    </button>
    <button
      class="icon"
      class:on={showReplace}
      title={hotkeys.hint("Replace", "replace")}
      aria-pressed={showReplace}
      onclick={() => setReplaceMode(!showReplace, true)}
    >
      <Replace size={16} strokeWidth={1.75} />
    </button>
    <button class="icon" title="Close (Escape)" onclick={() => closeSearchPanel(view)}>
      <X size={16} strokeWidth={1.75} />
    </button>
  </div>
  {#if showReplace}
    <div class="row">
      <label class="field">
        <input
          type="text"
          placeholder="Replace…"
          spellcheck="false"
          autocomplete="off"
          bind:this={replaceInput}
          bind:value={replace}
          oninput={commit}
          onkeydown={onReplaceKey}
        />
      </label>
      <button class="icon" title="Replace (Enter)" disabled={!total} onclick={() => replaceNext(view)}>
        <Replace size={16} strokeWidth={1.75} />
      </button>
      <button class="icon" title="Replace all (Ctrl+Enter)" disabled={!total} onclick={() => replaceAll(view)}>
        <ReplaceAll size={16} strokeWidth={1.75} />
      </button>
      <!-- Keeps the replace field the same width as the find field above. -->
      <span class="spacer"></span>
    </div>
  {/if}
</div>

<style>
  .find {
    display: flex;
    flex-direction: column;
    gap: var(--gap-2);
    padding: var(--gap-2) var(--gap-4);
    font-family: var(--font-ui);
    font-size: var(--fs-ui);
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--gap-1);
  }
  .field {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: var(--gap-2);
    height: 32px;
    padding: 0 var(--gap-1) 0 var(--gap-3);
    margin-right: var(--gap-2);
    background: var(--chip);
    border: 1px solid transparent;
    border-radius: var(--radius);
    color: var(--text-3);
    cursor: text;
    transition: border-color var(--dur);
  }
  .field:focus-within {
    border-color: var(--border-strong);
  }
  .field.empty .count {
    color: var(--danger);
  }
  input {
    flex: 1;
    min-width: 0;
    height: 100%;
    background: none;
    border: none;
    outline: none;
    color: var(--text-1);
    font: inherit;
    font-size: var(--fs-text);
  }
  input::placeholder {
    color: var(--text-3);
  }
  .count {
    flex: none;
    color: var(--text-2);
    font-size: var(--fs-small);
    font-variant-numeric: tabular-nums;
    padding: 0 var(--gap-1);
  }
  button {
    display: grid;
    place-items: center;
    flex: none;
    border-radius: var(--radius-sm);
    color: var(--text-2);
    transition:
      background var(--dur),
      color var(--dur);
  }
  .icon {
    width: var(--btn);
    height: var(--btn);
  }
  .toggle {
    width: 24px;
    height: 24px;
    color: var(--text-3);
  }
  button:hover:not(:disabled) {
    background: var(--hover);
    color: var(--text-1);
  }
  button.on {
    background: var(--selected);
    color: var(--text-1);
  }
  button:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .spacer {
    width: calc(var(--btn) * 3 + var(--gap-1) * 2);
    flex: none;
  }
</style>
