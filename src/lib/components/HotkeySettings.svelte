<script lang="ts">
  // Settings → Hotkeys: every command with its keys. Click the keys to press new ones.
  import { Search, X, RotateCcw } from "@lucide/svelte";
  import { COMMANDS, COMMAND_IDS, comboOf, hotkeys, type CommandId } from "$lib/hotkeys.svelte";

  /** Not commands of their own, so these can't be changed. */
  const fixed: [string, string][] = [
    ["New note / new folder, in the files tree", "N / Shift+N"],
    ["Back to the note, from the files tree", "Esc"],
    ["Open a note in a new tab", "Ctrl+click"],
    ["Close tab", "Middle click"],
  ];

  let filter = $state("");
  let recording = $state<CommandId | null>(null);
  let problem = $state<{ id: CommandId; text: string } | null>(null);

  const matches = (...texts: string[]) => texts.some((t) => t.toLowerCase().includes(filter.trim().toLowerCase()));
  const shown = $derived(COMMAND_IDS.filter((id) => matches(COMMANDS[id].label, hotkeys.key(id))));
  const changed = $derived(COMMAND_IDS.filter((id) => hotkeys.isChanged(id)).length);
  const shownFixed = $derived(fixed.filter((f) => matches(...f)));

  function report(id: CommandId, text: string | null) {
    problem = text ? { id, text } : null;
  }

  function record(id: CommandId) {
    recording = recording === id ? null : id;
    problem = null;
  }

  function clear(id: CommandId) {
    hotkeys.clear(id);
    problem = null;
  }

  function resetAll() {
    hotkeys.resetAll();
    recording = null;
    problem = null;
  }

  /** While recording, every key press belongs to the recorder. */
  function onKey(e: KeyboardEvent) {
    const id = recording;
    if (!id) return;
    e.preventDefault();
    e.stopPropagation();
    if (["Control", "Shift", "Alt", "AltGraph", "Meta"].includes(e.key)) return;
    if (e.key === "Escape") {
      recording = null;
      problem = null;
      return;
    }
    const combo = comboOf(e);
    const text = combo ? hotkeys.assign(id, combo) : "Use Ctrl or Alt with a letter, digit or sign, or an F key.";
    report(id, text);
    if (!text) recording = null;
  }
</script>

<svelte:window onkeydowncapture={onKey} />

<label class="filter">
  <Search size={16} strokeWidth={1.75} />
  <input type="text" placeholder="Filter…" aria-label="Filter hotkeys" spellcheck="false" autocomplete="off" bind:value={filter} />
</label>

{#if changed}
  <div class="row">
    <span class="name changed">{changed} changed</span>
    <button class="restore" onclick={resetAll}>Restore defaults</button>
  </div>
{/if}

{#each shown as id (id)}
  {@const key = hotkeys.key(id)}
  <div class="row">
    <span class="name">{COMMANDS[id].label}</span>
    {#if hotkeys.isChanged(id)}
      <button
        class="small"
        aria-label="Restore default"
        title="Restore default ({COMMANDS[id].key})"
        onclick={() => report(id, hotkeys.reset(id))}
      >
        <RotateCcw size={14} strokeWidth={1.75} />
      </button>
    {/if}
    <div class="chip" class:recording={recording === id}>
      <button
        class="keys"
        class:blank={!key}
        title="Change"
        aria-label="{COMMANDS[id].label}: {key || 'Blank'}. Change"
        onclick={() => record(id)}
        onblur={() => recording === id && (recording = null)}
      >
        {recording === id ? "Press keys…" : key || "Blank"}
      </button>
      {#if key && recording !== id}
        <button class="small" aria-label="Remove" title="Remove" onclick={() => clear(id)}>
          <X size={14} strokeWidth={1.75} />
        </button>
      {/if}
    </div>
    {#if problem?.id === id}<div class="problem" role="alert">{problem.text}</div>{/if}
  </div>
{/each}

{#each shownFixed as [label, key]}
  <div class="row">
    <span class="name">{label}</span>
    <span class="fixed" title="Can't be changed">{key}</span>
  </div>
{/each}

{#if !shown.length && !shownFixed.length}<p>No hotkeys found.</p>{/if}

<style>
  .filter {
    display: flex;
    align-items: center;
    gap: var(--gap-2);
    height: 32px;
    padding: 0 var(--gap-2);
    margin-bottom: var(--gap-1);
    color: var(--text-3);
    background: var(--hover);
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
  }
  .filter:focus-within {
    border-color: var(--focus);
  }
  .filter input {
    flex: 1;
    min-width: 0;
    font: inherit;
    color: var(--text-1);
    background: none;
    border: 0;
    outline: none;
    user-select: text;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--gap-1);
    min-height: 38px;
    padding: 6px 0;
    border-bottom: 1px solid var(--border);
  }
  .row:last-child {
    border-bottom: 0;
  }
  .name {
    flex: 1;
  }
  .changed {
    color: var(--text-3);
  }
  .restore {
    height: 24px;
    padding: 0 10px;
    border-radius: var(--radius-sm);
    font-size: var(--fs-small);
    border: 1px solid var(--border-strong);
  }
  .restore:hover {
    background: var(--hover);
  }
  .chip {
    display: flex;
    align-items: center;
    height: 24px;
    border-radius: 12px;
    background: var(--chip);
  }
  .chip.recording {
    box-shadow: 0 0 0 1px var(--focus);
  }
  .keys {
    height: 100%;
    padding: 0 10px;
    border-radius: 12px;
    font-size: var(--fs-small);
  }
  .keys:not(:last-child) {
    padding-right: 2px;
  }
  .keys.blank,
  .recording .keys {
    color: var(--text-3);
  }
  .small {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    border-radius: 12px;
    color: var(--text-3);
  }
  .small:hover {
    color: var(--text-1);
  }
  .fixed {
    padding: 0 10px;
    font-size: var(--fs-small);
    color: var(--text-3);
  }
  .problem {
    flex-basis: 100%;
    font-size: var(--fs-small);
    color: var(--danger);
  }
  p {
    color: var(--text-3);
  }
</style>
