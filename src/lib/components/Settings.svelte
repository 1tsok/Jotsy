<script lang="ts" module>
  type Section = "general" | "editor" | "appearance" | "hotkeys";
  /** The section shown last, so reopening Settings returns to it. */
  let lastSection: Section = "general";
  /** Makes Settings open on General next time, where the update options are. */
  export function settingsOnGeneral() {
    lastSection = "general";
  }
</script>

<script lang="ts">
  // Contents of the Settings dialog: sections on the left, their options on the right.
  import { Settings2, TextCursorInput, Palette, Keyboard, Check, Minus, Plus } from "@lucide/svelte";
  import type { Component } from "svelte";
  import { app, type Theme } from "$lib/app.svelte";
  import { api } from "$lib/api";
  import type { UpdateMode } from "$lib/updates";
  import { ACCENTS } from "$lib/accents";
  import { CODE_FONTS, MAX_SIZE, MIN_SIZE, NOTE_FONTS, SPACINGS, stepSize } from "$lib/typography";
  import { INDENT_SIZES, type FinalNewline, type Whitespace } from "$lib/codefile";
  import { hotkeys } from "$lib/hotkeys.svelte";
  import HotkeySettings from "./HotkeySettings.svelte";

  const sections: { id: Section; label: string; icon: Component<{ size?: number; strokeWidth?: number }> }[] = [
    { id: "general", label: "General", icon: Settings2 },
    { id: "editor", label: "Editor", icon: TextCursorInput },
    { id: "appearance", label: "Appearance", icon: Palette },
    { id: "hotkeys", label: "Hotkeys", icon: Keyboard },
  ];
  let section = $state(lastSection);

  function show(id: Section) {
    section = lastSection = id;
  }

  const whitespaceModes: { value: Whitespace; label: string }[] = [
    { value: "off", label: "Off" },
    { value: "trailing", label: "Trailing" },
    { value: "selection", label: "Selection" },
    { value: "all", label: "All" },
  ];

  const finalNewlines: { value: FinalNewline; label: string }[] = [
    { value: "off", label: "Off" },
    { value: "add", label: "Add" },
    { value: "one", label: "Exactly one" },
  ];

  const updateModes: { value: UpdateMode; label: string }[] = [
    { value: "ask", label: "Ask first" },
    { value: "auto", label: "Automatically" },
    { value: "off", label: "Off" },
  ];
  const updateHints: Record<UpdateMode, string> = {
    ask: "Jotsy looks for new versions and shows one in the sidebar's corner. Nothing is downloaded until you click it.",
    auto: "New versions download in the background and install when you close Jotsy.",
    off: "Jotsy doesn't look for new versions; Check for updates above still does.",
  };

  const themes: { value: Theme; label: string }[] = [
    { value: "system", label: "System" },
    { value: "light", label: "Light" },
    { value: "dark", label: "Dark" },
  ];

  const zoomKeys = $derived([hotkeys.key("zoomIn"), hotkeys.key("zoomOut"), "Ctrl+wheel"].filter(Boolean).join(", "));

  let vaultRoot = $state("");
  api.vaultInfo().then(
    (v) => (vaultRoot = v.root),
    (e) => app.fail(e),
  );

  let check = $state<"idle" | "checking" | "ok" | "failed">("idle");
  const updateNote = $derived(
    check === "checking"
      ? "Checking…"
      : check === "failed"
        ? "Couldn't check for updates. Try again later."
        : app.update
          ? app.updateStep === "ready"
            ? `Version ${app.update.version} is downloaded.`
            : `Version ${app.update.version} is available.`
          : check === "ok"
            ? "You're up to date."
            : "",
  );

  async function checkForUpdates() {
    if (check === "checking") return;
    check = "checking";
    check = (await app.checkForUpdate(true)) ? "ok" : "failed";
  }
</script>

{#snippet sizeField(label: string, hint: string, which: "noteSize" | "codeSize")}
  {@const px = app.typography[which]}
  <div class="field">
    <div class="text">
      <span>{label}</span>
      <span class="hint">{hint}</span>
    </div>
    <div class="seg" role="group" aria-label={label}>
      <button class="step" aria-label="Smaller" disabled={px <= MIN_SIZE} onclick={() => app.setTypography({ [which]: stepSize(px, -1) })}>
        <Minus size={14} />
      </button>
      <span class="size" aria-live="polite">{px} px</span>
      <button class="step" aria-label="Larger" disabled={px >= MAX_SIZE} onclick={() => app.setTypography({ [which]: stepSize(px, 1) })}>
        <Plus size={14} />
      </button>
    </div>
  </div>
{/snippet}

<div class="columns">
  <nav aria-label="Settings sections">
    {#each sections as { id, label, icon: Icon }}
      <button class:on={section === id} aria-current={section === id ? "page" : undefined} onclick={() => show(id)}>
        <Icon size={16} strokeWidth={1.75} />{label}
      </button>
    {/each}
  </nav>
  {#key section}
    <div class="scroll">
      {#if section === "general"}
        <div class="field">
          <div class="text">
            <span>Version {__APP_VERSION__}</span>
            {#if updateNote}<span class="hint" role="status">{updateNote}</span>{/if}
          </div>
          {#if app.update}
            <button class="btn" disabled={app.updateStep === "downloading" || app.updateStep === "installing"} onclick={() => void app.updateNow()}>
              {app.updateStep === "ready" ? "Restart to update" : "Update now"}
            </button>
          {:else}
            <button class="btn" onclick={checkForUpdates}>Check for updates</button>
          {/if}
        </div>
        <div class="field">
          <div class="text">
            <span>Updates</span>
            <span class="hint">{updateHints[app.updateMode]} Only versions signed by Jotsy's author install.</span>
          </div>
          <div class="seg" role="radiogroup" aria-label="Updates">
            {#each updateModes as m}
              <button role="radio" aria-checked={app.updateMode === m.value} class:on={app.updateMode === m.value} onclick={() => app.setUpdateMode(m.value)}>
                {m.label}
              </button>
            {/each}
          </div>
        </div>
        <div class="field">
          <div class="text">
            <span>Vault folder</span>
            <span class="path">{vaultRoot}</span>
            <span class="hint">Put this folder in OneDrive, Dropbox or Google Drive to sync it.</span>
          </div>
          <button class="btn" onclick={() => app.reveal("")}>Open</button>
        </div>
        <div class="field">
          <div class="text">
            <span>Default editor</span>
            <span class="hint">Windows decides which app opens each file type. Any file also has “Edit with Jotsy” in Explorer.</span>
          </div>
          <button class="btn" onclick={() => void api.openDefaultApps().catch((e) => app.fail(e))}>Choose in Windows…</button>
        </div>
      {:else if section === "editor"}
        <div class="field">
          <div class="text">
            <span>Indent with</span>
            <span class="hint">What Tab inserts in code files. Notes always use tabs.</span>
          </div>
          <div class="seg" role="radiogroup" aria-label="Indent with">
            {#each [{ tabs: false, label: "Spaces" }, { tabs: true, label: "Tabs" }] as o}
              <button role="radio" aria-checked={app.indentDefaults.tabs === o.tabs} class:on={app.indentDefaults.tabs === o.tabs} onclick={() => app.setIndentDefaults({ tabs: o.tabs })}>
                {o.label}
              </button>
            {/each}
          </div>
        </div>
        <div class="field">
          <div class="text">
            <span>Indent size</span>
            <span class="hint">Spaces per level, or how wide a tab shows.</span>
          </div>
          <div class="seg" role="radiogroup" aria-label="Indent size">
            {#each INDENT_SIZES as size}
              <button role="radio" aria-checked={app.indentDefaults.size === size} class:on={app.indentDefaults.size === size} onclick={() => app.setIndentDefaults({ size })}>
                {size}
              </button>
            {/each}
          </div>
        </div>
        <div class="field">
          <div class="text">
            <span>Detect from file</span>
            <span class="hint">Keep a file's own indentation when it already has some.</span>
          </div>
          <div class="seg" role="radiogroup" aria-label="Detect from file">
            {#each [{ on: true, label: "On" }, { on: false, label: "Off" }] as o}
              <button role="radio" aria-checked={app.indentDefaults.detect === o.on} class:on={app.indentDefaults.detect === o.on} onclick={() => app.setIndentDefaults({ detect: o.on })}>
                {o.label}
              </button>
            {/each}
          </div>
        </div>
        <div class="field">
          <div class="text">
            <span>Follow .editorconfig</span>
            <span class="hint">Code files take indentation, line endings, encoding, trimming and the final newline from .editorconfig files in their folder and above it.</span>
          </div>
          <div class="seg" role="radiogroup" aria-label="Follow .editorconfig">
            {#each [{ on: true, label: "On" }, { on: false, label: "Off" }] as o}
              <button role="radio" aria-checked={app.useEditorConfig === o.on} class:on={app.useEditorConfig === o.on} onclick={() => app.setUseEditorConfig(o.on)}>
                {o.label}
              </button>
            {/each}
          </div>
        </div>
        <div class="field">
          <div class="text">
            <span>Show whitespace</span>
            <span class="hint">
              In code files: dots for spaces, arrows for tabs. Trailing marks only spaces at line ends.
              {#if hotkeys.key("whitespace")}{hotkeys.key("whitespace")} shows all of it, and back.{/if}
            </span>
          </div>
          <div class="seg" role="radiogroup" aria-label="Show whitespace">
            {#each whitespaceModes as m}
              <button role="radio" aria-checked={app.whitespace === m.value} class:on={app.whitespace === m.value} onclick={() => app.setWhitespace(m.value)}>
                {m.label}
              </button>
            {/each}
          </div>
        </div>
        <div class="field">
          <div class="text">
            <span>Line numbers</span>
            <span class="hint">
              In code files. Click a number to select its line, or drag over several.
              {#if hotkeys.key("lineNumbers")}{hotkeys.key("lineNumbers")} shows or hides them.{/if}
            </span>
          </div>
          <div class="seg" role="radiogroup" aria-label="Line numbers">
            {#each [{ on: true, label: "On" }, { on: false, label: "Off" }] as o}
              <button role="radio" aria-checked={app.lineNumbers === o.on} class:on={app.lineNumbers === o.on} onclick={() => app.setLineNumbers(o.on)}>
                {o.label}
              </button>
            {/each}
          </div>
        </div>
        <div class="field">
          <div class="text">
            <span>Suggestions</span>
            <span class="hint">In code files: words from the file and the language. Tab or Enter takes one, Esc closes the list.</span>
          </div>
          <div class="seg" role="radiogroup" aria-label="Suggestions">
            {#each [{ on: true, label: "While typing" }, { on: false, label: "Ctrl+Space" }] as o}
              <button role="radio" aria-checked={app.suggest === o.on} class:on={app.suggest === o.on} onclick={() => app.setSuggest(o.on)}>
                {o.label}
              </button>
            {/each}
          </div>
        </div>
        <div class="field">
          <div class="text">
            <span>Minimap</span>
            <span class="hint">In code files: the whole file in small on the right, with changes and search results. Click or drag it to scroll.</span>
          </div>
          <div class="seg" role="radiogroup" aria-label="Minimap">
            {#each [{ on: true, label: "On" }, { on: false, label: "Off" }] as o}
              <button role="radio" aria-checked={app.minimap === o.on} class:on={app.minimap === o.on} onclick={() => app.setMinimap(o.on)}>
                {o.label}
              </button>
            {/each}
          </div>
        </div>
        <div class="field">
          <div class="text">
            <span>Indent guides</span>
            <span class="hint">In code files: a line per indent level, brighter for the block with the cursor.</span>
          </div>
          <div class="seg" role="radiogroup" aria-label="Indent guides">
            {#each [{ on: true, label: "On" }, { on: false, label: "Off" }] as o}
              <button role="radio" aria-checked={app.indentGuides === o.on} class:on={app.indentGuides === o.on} onclick={() => app.setIndentGuides(o.on)}>
                {o.label}
              </button>
            {/each}
          </div>
        </div>
        <div class="field">
          <div class="text">
            <span>Wrap long lines</span>
            <span class="hint">
              In code files; notes always wrap.
              {#if hotkeys.key("wordWrap")}{hotkeys.key("wordWrap")} switches it.{/if}
            </span>
          </div>
          <div class="seg" role="radiogroup" aria-label="Wrap long lines">
            {#each [{ on: true, label: "On" }, { on: false, label: "Off" }] as o}
              <button role="radio" aria-checked={app.wrapCode === o.on} class:on={app.wrapCode === o.on} onclick={() => app.setWrapCode(o.on)}>
                {o.label}
              </button>
            {/each}
          </div>
        </div>
        <div class="field">
          <div class="text">
            <span>Trim trailing whitespace</span>
            <span class="hint">In code files, when you save them. The line you're typing on keeps its spaces.</span>
          </div>
          <div class="seg" role="radiogroup" aria-label="Trim trailing whitespace">
            {#each [{ on: true, label: "On" }, { on: false, label: "Off" }] as o}
              <button role="radio" aria-checked={app.trimOnSave === o.on} class:on={app.trimOnSave === o.on} onclick={() => app.setTrimOnSave(o.on)}>
                {o.label}
              </button>
            {/each}
          </div>
        </div>
        <div class="field">
          <div class="text">
            <span>Final newline</span>
            <span class="hint">Ends code files with a line break when you save them. Exactly one also removes blank lines at the end.</span>
          </div>
          <div class="seg" role="radiogroup" aria-label="Final newline">
            {#each finalNewlines as m}
              <button role="radio" aria-checked={app.finalNewline === m.value} class:on={app.finalNewline === m.value} onclick={() => app.setFinalNewline(m.value)}>
                {m.label}
              </button>
            {/each}
          </div>
        </div>
      {:else if section === "appearance"}
        <div class="field">
          <span class="text">Theme</span>
          <div class="seg" role="radiogroup" aria-label="Theme">
            {#each themes as t}
              <button role="radio" aria-checked={app.theme === t.value} class:on={app.theme === t.value} onclick={() => app.setTheme(t.value)}>
                {t.label}
              </button>
            {/each}
          </div>
        </div>
        <div class="field">
          <div class="text">
            <span>Accent color</span>
            <span class="hint">For checkboxes and selection.</span>
          </div>
          <div class="swatches" role="radiogroup" aria-label="Accent color">
            {#each ACCENTS as { name, color }}
              <button
                role="radio"
                aria-checked={app.accent === color}
                aria-label={name}
                title={name}
                style:background={color}
                onclick={() => app.setAccent(color)}
              >
                {#if app.accent === color}<Check size={14} strokeWidth={3} />{/if}
              </button>
            {/each}
          </div>
        </div>
        <div class="field">
          <span class="text">Note font</span>
          <div class="seg" role="radiogroup" aria-label="Note font">
            {#each NOTE_FONTS as o}
              <button role="radio" aria-checked={app.typography.noteFont === o.value} class:on={app.typography.noteFont === o.value} style:font-family={o.family} onclick={() => app.setTypography({ noteFont: o.value })}>
                {o.label}
              </button>
            {/each}
          </div>
        </div>
        {@render sizeField("Note size", `In a note: ${zoomKeys}.`, "noteSize")}
        <div class="field">
          <div class="text">
            <span>Code font</span>
            <span class="hint">In notes too.</span>
          </div>
          <div class="seg" role="radiogroup" aria-label="Code font">
            {#each CODE_FONTS as o}
              <button role="radio" aria-checked={app.typography.codeFont === o.value} class:on={app.typography.codeFont === o.value} style:font-family={o.family} onclick={() => app.setTypography({ codeFont: o.value })}>
                {o.label}
              </button>
            {/each}
          </div>
        </div>
        {@render sizeField("Code size", `In a code file: ${zoomKeys}.`, "codeSize")}
        <div class="field">
          <span class="text">Line spacing</span>
          <div class="seg" role="radiogroup" aria-label="Line spacing">
            {#each SPACINGS as o}
              <button role="radio" aria-checked={app.typography.spacing === o.value} class:on={app.typography.spacing === o.value} onclick={() => app.setTypography({ spacing: o.value })}>
                {o.label}
              </button>
            {/each}
          </div>
        </div>
      {:else}
        <HotkeySettings />
      {/if}
    </div>
  {/key}
</div>

<style>
  .columns {
    display: flex;
    flex: 1;
    min-height: 0;
  }
  nav {
    display: flex;
    flex-direction: column;
    flex: none;
    gap: 2px;
    width: 164px;
    padding: var(--gap-2);
    background: var(--bg-side);
    border-right: 1px solid var(--border);
  }
  nav button {
    display: flex;
    align-items: center;
    gap: var(--gap-2);
    height: 30px;
    padding: 0 var(--gap-2);
    border-radius: var(--radius-sm);
    color: var(--text-2);
  }
  nav button:hover {
    background: var(--hover);
  }
  nav button.on {
    background: var(--selected);
    color: var(--text-1);
  }
  .scroll {
    flex: 1;
    min-width: 0;
    overflow-y: auto;
    padding: var(--gap-4) var(--gap-6);
  }
  .field {
    display: flex;
    align-items: center;
    gap: var(--gap-4);
    padding: var(--gap-3) 0;
    border-bottom: 1px solid var(--border);
  }
  .field:first-child {
    padding-top: 0;
  }
  .field:last-child {
    border-bottom: 0;
  }
  .text {
    display: flex;
    flex-direction: column;
    flex: 1;
    gap: 2px;
    min-width: 0;
  }
  .hint {
    color: var(--text-3);
    font-size: var(--fs-small);
  }
  .path {
    color: var(--text-2);
    font-size: var(--fs-small);
    user-select: text;
    overflow-wrap: anywhere;
  }
  .btn {
    flex: none;
    height: 30px;
    padding: 0 var(--gap-3);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
  }
  .btn:hover {
    background: var(--hover);
  }
  .seg {
    display: inline-flex;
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
  .seg .step {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    padding: 0;
  }
  .seg .step:hover:not(:disabled) {
    background: var(--hover);
  }
  .seg .step:disabled {
    opacity: 0.4;
  }
  .size {
    min-width: 56px;
    line-height: 28px;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }
  .swatches {
    display: flex;
    flex: none;
    gap: 6px;
  }
  .swatches button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    border-radius: 50%;
    color: #fff;
  }
</style>
