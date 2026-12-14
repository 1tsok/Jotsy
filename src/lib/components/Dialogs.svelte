<script lang="ts">
  // Settings and keyboard shortcuts dialogs.
  import { X } from "@lucide/svelte";
  import { app, type Theme } from "$lib/app.svelte";
  import { api } from "$lib/api";

  let vaultRoot = $state("");
  $effect(() => {
    if (app.settingsOpen && !vaultRoot) api.vaultInfo().then((v) => (vaultRoot = v.root));
  });

  const themes: { value: Theme; label: string }[] = [
    { value: "system", label: "System" },
    { value: "light", label: "Light" },
    { value: "dark", label: "Dark" },
  ];

  const shortcuts: [string, string][] = [
    ["Ctrl+N", "New note in the selected folder"],
    ["Ctrl+Shift+N", "New folder in the selected folder"],
    ["Ctrl+Shift+E", "Go to the files tree"],
    ["N / Shift+N", "In the files tree: new note / new folder"],
    ["Esc", "In the files tree: back to the note"],
    ["Ctrl+T", "New tab (note in the vault root)"],
    ["Ctrl+O", "Open file…"],
    ["Ctrl+S", "Save now"],
    ["Ctrl+Shift+S", "Save as…"],
    ["Ctrl+B / Ctrl+I", "Bold / italic"],
    ["Ctrl+E", "Inline code"],
    ["Ctrl+D", "Mark the line done, or open again"],
    ["Ctrl+F", "Find in note"],
    ["Ctrl+H", "Replace in note"],
    ["Ctrl+Shift+F", "Search all notes"],
    ["Ctrl+W / middle click", "Close tab"],
    ["Ctrl+click", "Open a note in a new tab"],
    ["Ctrl+Tab", "Next tab"],
    ["Ctrl+\\", "Show or hide the sidebar"],
    ["Ctrl+,", "Settings"],
    ["F2", "Rename the selected item"],
  ];

  let downOnScrim = false;

  function close() {
    app.settingsOpen = false;
    app.shortcutsOpen = false;
  }
</script>

<svelte:window onkeydown={(e) => e.key === "Escape" && close()} />

{#if app.settingsOpen || app.shortcutsOpen}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div
    class="scrim"
    onmousedown={(e) => (downOnScrim = e.target === e.currentTarget)}
    onclick={(e) => {
      // Only a click that also started on the scrim closes, not a selection dragged out of the dialog.
      if (downOnScrim && e.target === e.currentTarget) close();
      downOnScrim = false;
    }}
  >
    <div
      class="dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dlg-title"
      tabindex="-1"
    >
      <header>
        <h2 id="dlg-title">{app.settingsOpen ? "Settings" : "Keyboard shortcuts"}</h2>
        <button class="icon-btn" aria-label="Close" onclick={close}><X size={16} strokeWidth={1.75} /></button>
      </header>

      {#if app.settingsOpen}
        <div class="field">
          <span class="label">Theme</span>
          <div class="seg" role="radiogroup" aria-label="Theme">
            {#each themes as t}
              <button role="radio" aria-checked={app.theme === t.value} class:on={app.theme === t.value} onclick={() => app.setTheme(t.value)}>
                {t.label}
              </button>
            {/each}
          </div>
        </div>
        <div class="field">
          <span class="label">Vault folder</span>
          <code class="path">{vaultRoot}</code>
          <span class="hint">Put this folder in OneDrive, Dropbox or Google Drive to sync it.</span>
        </div>
      {:else}
        <dl class="keys">
          {#each shortcuts as [k, d]}
            <dt><kbd>{k}</kbd></dt>
            <dd>{d}</dd>
          {/each}
        </dl>
      {/if}
    </div>
  </div>
{/if}

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 100;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.35);
  }
  .dialog {
    width: 440px;
    max-width: calc(100vw - 48px);
    padding: var(--gap-2) var(--gap-6) var(--gap-6);
    background: var(--bg-popover);
    border: 1px solid var(--border-strong);
    border-radius: 12px;
    box-shadow: var(--shadow-pop);
    outline: none;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    height: 44px;
    margin-right: calc(-1 * var(--gap-4));
  }
  h2 {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: var(--gap-2);
    margin-top: var(--gap-4);
  }
  .label {
    color: var(--text-2);
  }
  .seg {
    display: inline-flex;
    align-self: flex-start;
    padding: 2px;
    gap: 2px;
    background: var(--hover);
    border-radius: var(--radius);
  }
  .seg button {
    height: 28px;
    padding: 0 var(--gap-3);
    border-radius: var(--radius-sm);
    color: var(--text-2);
  }
  .seg button.on {
    background: var(--bg-editor);
    color: var(--text-1);
    box-shadow: 0 0 0 1px var(--border);
  }
  .path {
    padding: var(--gap-2);
    font-family: var(--font-mono);
    font-size: var(--fs-small);
    background: var(--hover);
    border-radius: var(--radius-sm);
    user-select: text;
    word-break: break-all;
  }
  .hint {
    color: var(--text-3);
    font-size: var(--fs-small);
  }
  .keys {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: var(--gap-2) var(--gap-4);
    margin: var(--gap-4) 0 0;
    align-items: center;
  }
  dt,
  dd {
    margin: 0;
  }
  dd {
    color: var(--text-2);
  }
  kbd {
    font-family: var(--font-ui);
    font-size: var(--fs-small);
    padding: 2px 6px;
    border: 1px solid var(--border-strong);
    border-radius: 4px;
    white-space: nowrap;
  }
</style>
