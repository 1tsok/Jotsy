<script lang="ts">
  // Confirm and pick-from-list dialogs, driven by `app.modal`.
  import { app } from "$lib/app.svelte";

  import { shotNumbers, type ShotRange } from "$lib/editor";

  let query = $state("");
  let index = $state(0);

  // Shots list fields. Numbers start at 010 by default.
  let shotFrom = $state("010");
  let shotTo = $state("100");
  let shotStep = $state("10");

  let shotRange = $derived.by((): ShotRange | null => {
    const from = parseInt(shotFrom, 10);
    const to = parseInt(shotTo, 10);
    const step = parseInt(shotStep, 10);
    if (![from, to, step].every(Number.isFinite) || step < 1 || to < from) return null;
    // Keep the zero padding the user typed in "From", at least 3 digits.
    return { from, to, step, width: Math.max(3, shotFrom.trim().length) };
  });
  let shots = $derived(shotRange ? shotNumbers(shotRange) : []);

  function onShotsKey(e: KeyboardEvent) {
    // preventDefault: the same Enter must not reach whatever gets focus once the dialog closes.
    if (e.key === "Enter" && shotRange) {
      e.preventDefault();
      app.closeModal(shotRange);
    }
  }

  // Edit link fields, filled from the link when the dialog opens.
  let linkText = $state("");
  let inputValue = $state("");
  let linkUrl = $state("");
  let linkOk = $derived(/^https?:\/\/\S+$/.test(linkUrl.trim()));

  function saveLink() {
    if (linkOk) app.closeModal({ text: linkText.trim(), url: linkUrl.trim() });
  }

  function onLinkKey(e: KeyboardEvent) {
    if (e.key === "Enter") {
      e.preventDefault();
      saveLink();
    }
  }

  let options = $derived.by(() => {
    const m = app.modal;
    if (m?.kind !== "pick") return [];
    const q = query.trim().toLowerCase();
    return q ? m.options.filter((o) => (o.label + " " + (o.hint ?? "")).toLowerCase().includes(q)) : m.options;
  });

  $effect(() => {
    // Reset the filter whenever a new dialog opens. Shot fields keep the last range on purpose.
    if (app.modal) {
      query = "";
      index = 0;
    }
    if (app.modal?.kind === "input") inputValue = app.modal.value;
    if (app.modal?.kind === "link") {
      linkText = app.modal.text;
      linkUrl = app.modal.url;
    }
  });

  function focusOnMount(node: HTMLElement) {
    node.focus();
  }

  function onPickKey(e: KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      index = Math.min(index + 1, options.length - 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      index = Math.max(index - 1, 0);
    } else if (e.key === "Enter" && options[index]) {
      // Without preventDefault this Enter would also press the next dialog's focused button
      // (Merge with… → confirm), skipping the confirmation.
      e.preventDefault();
      app.closeModal(options[index].value);
    }
  }

  let dialogEl = $state<HTMLElement | null>(null);

  /** Escape cancels from anywhere in the dialog; Tab cycles inside it. */
  function onDialogKey(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      app.closeModal(app.modal?.kind === "confirm" ? false : null);
    } else if (e.key === "Tab" && dialogEl) {
      const items = [...dialogEl.querySelectorAll<HTMLElement>("input, button:not(:disabled)")];
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === dialogEl)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  }

  // Close on a scrim click only when the press also started on the scrim, so a text
  // selection dragged out of the dialog doesn't cancel it.
  let downOnScrim = false;
</script>

{#if app.modal}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div
    class="scrim"
    onmousedown={(e) => (downOnScrim = e.target === e.currentTarget)}
    onclick={(e) => {
      if (downOnScrim && e.target === e.currentTarget) app.closeModal(null);
      downOnScrim = false;
    }}
  >
    <div class="dialog" role="dialog" aria-modal="true" tabindex="-1" bind:this={dialogEl} onkeydown={onDialogKey}>
      {#if app.modal.kind === "confirm"}
        <h2>{app.modal.title}</h2>
        <p>{app.modal.body}</p>
        <div class="buttons">
          <button class="btn" onclick={() => app.closeModal(false)}>Cancel</button>
          <button
            class="btn primary"
            class:danger={app.modal.danger}
            use:focusOnMount
            onclick={() => app.closeModal(true)}
          >
            {app.modal.confirmLabel}
          </button>
        </div>
      {:else if app.modal.kind === "choose"}
        <h2>{app.modal.title}</h2>
        <p>{app.modal.body}</p>
        <div class="buttons">
          <button class="btn" onclick={() => app.closeModal(null)}>Cancel</button>
          {#each app.modal.choices as c (c.value)}
            {#if c.primary}
              <button class="btn primary" use:focusOnMount onclick={() => app.closeModal(c.value)}>{c.label}</button>
            {:else}
              <button class="btn" onclick={() => app.closeModal(c.value)}>{c.label}</button>
            {/if}
          {/each}
        </div>
      {:else if app.modal.kind === "shots"}
        <h2>Shots list</h2>
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
        <div class="fields" onkeydown={onShotsKey} role="group">
          <label>
            <span>From</span>
            <input type="text" inputmode="numeric" bind:value={shotFrom} use:focusOnMount />
          </label>
          <label>
            <span>To</span>
            <input type="text" inputmode="numeric" bind:value={shotTo} />
          </label>
          <label>
            <span>Step</span>
            <input type="text" inputmode="numeric" bind:value={shotStep} />
          </label>
        </div>
        <p class="preview">
          {#if shots.length}
            {shots.length} {shots.length === 1 ? "shot" : "shots"}: <code>{shots[0]}</code>
            {#if shots.length > 1}… <code>{shots[shots.length - 1]}</code>{/if}
          {:else}
            Enter a range where From is not greater than To.
          {/if}
        </p>
        <div class="buttons">
          <button class="btn" onclick={() => app.closeModal(null)}>Cancel</button>
          <button class="btn primary" disabled={!shotRange} onclick={() => shotRange && app.closeModal(shotRange)}>
            Insert
          </button>
        </div>
      {:else if app.modal.kind === "input"}
        <h2>{app.modal.title}</h2>
        <input
          type="text"
          placeholder={app.modal.placeholder}
          bind:value={inputValue}
          onkeydown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              app.closeModal(inputValue);
            }
          }}
          use:focusOnMount
        />
        <div class="buttons">
          <button class="btn" onclick={() => app.closeModal(null)}>Cancel</button>
          <button class="btn primary" onclick={() => app.closeModal(inputValue)}>{app.modal.confirmLabel}</button>
        </div>
      {:else if app.modal.kind === "link"}
        <h2>Edit link</h2>
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
        <div class="fields fields-stack" onkeydown={onLinkKey} role="group">
          <label>
            <span>Text</span>
            <input type="text" placeholder="Site name" bind:value={linkText} use:focusOnMount />
          </label>
          <label>
            <span>Address</span>
            <input type="text" placeholder="https://example.com" bind:value={linkUrl} />
          </label>
        </div>
        <div class="buttons">
          <button class="btn" onclick={() => app.closeModal(null)}>Cancel</button>
          <button class="btn primary" disabled={!linkOk} onclick={saveLink}>Save</button>
        </div>
      {:else}
        <h2>{app.modal.title}</h2>
        <input
          type="text"
          placeholder={app.modal.placeholder}
          bind:value={query}
          oninput={() => (index = 0)}
          onkeydown={onPickKey}
          use:focusOnMount
        />
        <div class="list" role="listbox">
          {#each options as o, i (o.value)}
            <button
              class="option"
              class:on={i === index}
              role="option"
              aria-selected={i === index}
              onmouseenter={() => (index = i)}
              onclick={() => app.closeModal(o.value)}
            >
              <span class="name">{o.label}</span>
              {#if o.hint}<span class="hint">{o.hint}</span>{/if}
            </button>
          {/each}
          {#if options.length === 0}
            <p class="empty">No matches.</p>
          {/if}
        </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 150;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 15vh;
    background: rgba(0, 0, 0, 0.35);
  }
  .dialog {
    width: 440px;
    max-width: calc(100vw - 48px);
    padding: var(--gap-4) var(--gap-6) var(--gap-6);
    background: var(--bg-popover);
    border: 1px solid var(--border-strong);
    border-radius: 12px;
    box-shadow: var(--shadow-pop);
    outline: none;
  }
  h2 {
    margin: 0 0 var(--gap-3);
    font-size: 16px;
    font-weight: 600;
  }
  p {
    margin: 0;
    color: var(--text-2);
    line-height: 1.5;
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: var(--gap-2);
    margin-top: var(--gap-6);
  }
  .btn {
    height: 32px;
    padding: 0 var(--gap-4);
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    color: var(--text-1);
  }
  .btn:hover {
    background: var(--hover);
  }
  .btn.primary {
    background: var(--text-1);
    border-color: var(--text-1);
    color: var(--bg-editor);
  }
  .btn.primary.danger {
    background: var(--close-hover);
    border-color: var(--close-hover);
    color: #fff;
  }
  input {
    width: 100%;
    height: 36px;
    padding: 0 var(--gap-3);
    font: inherit;
    color: var(--text-1);
    background: var(--bg-editor);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    outline: none;
    user-select: text;
  }
  input:focus {
    border-color: var(--focus);
  }
  .fields {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: var(--gap-3);
  }
  .fields-stack {
    grid-template-columns: 1fr;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: var(--gap-1);
  }
  label span {
    color: var(--text-2);
    font-size: var(--fs-small);
  }
  .preview {
    margin-top: var(--gap-3);
    font-size: var(--fs-small);
  }
  .preview code {
    padding: 1px 4px;
    font-family: var(--font-mono);
    font-weight: 600;
    background: var(--chip);
    border-radius: 4px;
    color: var(--text-1);
  }
  .btn:disabled {
    opacity: 0.4;
    pointer-events: none;
  }
  .list {
    max-height: 320px;
    overflow-y: auto;
    margin-top: var(--gap-2);
  }
  .option {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--gap-4);
    width: 100%;
    height: 32px;
    padding: 0 var(--gap-3);
    border-radius: var(--radius-sm);
    text-align: left;
  }
  .option.on {
    background: var(--hover);
  }
  .name {
    flex-shrink: 0;
    max-width: 60%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .hint {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--text-3);
    font-size: var(--fs-small);
    white-space: nowrap;
  }
  .empty {
    padding: var(--gap-2) var(--gap-3);
    color: var(--text-3);
  }
</style>
