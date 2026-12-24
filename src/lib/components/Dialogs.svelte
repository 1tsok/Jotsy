<script lang="ts">
  // Settings, About and What's new dialogs.
  import { X, Coffee } from "@lucide/svelte";
  import { app } from "$lib/app.svelte";
  import { api } from "$lib/api";
  import { REPO_URL, releaseUrl } from "$lib/updates";
  import Logo from "./Logo.svelte";
  import Settings from "./Settings.svelte";

  const EMAIL = "code.ihor.k@gmail.com";
  const DONATE_URL = "https://send.monobank.ua/jar/3uGTTGtrPk";
  const openLink = (url: string) => void api.openUrl(url).catch((e) => app.fail(e));

  let downOnScrim = false;

  function close() {
    app.settingsOpen = false;
    app.aboutOpen = false;
    app.whatsNew = null;
  }

  const title = $derived(app.settingsOpen ? "Settings" : app.whatsNew ? "What's new" : "About");
</script>

<svelte:window onkeydown={(e) => e.key === "Escape" && close()} />

{#if app.settingsOpen || app.aboutOpen || app.whatsNew}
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
      class:about={app.aboutOpen}
      class:settings={app.settingsOpen}
      role="dialog"
      aria-modal="true"
      aria-labelledby="dlg-title"
      tabindex="-1"
    >
      <header>
        <h2 id="dlg-title">{title}</h2>
        <button class="icon-btn" aria-label="Close" onclick={close}><X size={16} strokeWidth={1.75} /></button>
      </header>

      {#if app.settingsOpen}
        <Settings />
      {:else if app.whatsNew}
        <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
        <div class="news" tabindex="0" role="region" aria-labelledby="dlg-title">
          {#each app.whatsNew as v (v.version)}
            <section>
              <div class="news-version">Version {v.version}</div>
              {#each v.groups as g}
                <h3>{g.title}</h3>
                <ul>
                  {#each g.items as item}<li>{item}</li>{/each}
                </ul>
              {/each}
            </section>
          {:else}
            <p>No notes for this version.</p>
          {/each}
          <button class="link" role="link" onclick={() => openLink(releaseUrl(__APP_VERSION__))}>This version on GitHub</button>
        </div>
      {:else}
        <div class="about-body">
          <Logo height={64} />
          <div class="name">Jotsy</div>
          <div>Version {__APP_VERSION__}</div>
          <button class="link" onclick={() => app.openWhatsNew()}>What's new</button>
          <p>A lightweight notes editor for quick, short notes.</p>
          <div>
            Contact: <button class="link" role="link" onclick={() => openLink(`mailto:${EMAIL}`)}>{EMAIL}</button>
          </div>
          <button class="link" role="link" onclick={() => openLink(REPO_URL)}>Jotsy on GitHub</button>
          <button class="link coffee" role="link" onclick={() => openLink(DONATE_URL)}>
            Buy me a coffee <Coffee size={16} strokeWidth={1.75} />
          </button>
          <div class="copyright">© 2026 Jotsy</div>
        </div>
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
    display: flex;
    flex-direction: column;
    max-height: calc(100vh - 48px);
    width: 440px;
    max-width: calc(100vw - 48px);
    padding: var(--gap-2) var(--gap-6) var(--gap-6);
    background: var(--bg-popover);
    border: 1px solid var(--border-strong);
    border-radius: 12px;
    box-shadow: var(--shadow-pop);
    outline: none;
  }
  .dialog.about {
    width: 340px;
  }
  .dialog.settings {
    width: 640px;
    height: 460px;
    padding: 0;
    overflow: hidden;
  }
  header {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    height: 44px;
    margin-right: calc(-1 * var(--gap-4));
  }
  .settings header {
    margin: 0;
    padding: 0 var(--gap-2) 0 var(--gap-4);
    border-bottom: 1px solid var(--border);
  }
  h2 {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
  }
  .news {
    min-height: 0;
    margin-right: calc(-1 * var(--gap-4));
    padding-right: var(--gap-4);
    overflow-y: auto;
    outline: none;
    color: var(--text-2);
  }
  .news section + section {
    margin-top: var(--gap-4);
    padding-top: var(--gap-4);
    border-top: 1px solid var(--border);
  }
  .news-version {
    font-size: var(--fs-small);
    color: var(--text-3);
  }
  .news h3 {
    margin: var(--gap-3) 0 var(--gap-1);
    font-size: var(--fs-ui);
    font-weight: 600;
    color: var(--text-1);
  }
  .news ul {
    margin: 0;
    padding-left: var(--gap-4);
    list-style: disc;
  }
  .news li {
    margin: var(--gap-1) 0;
    line-height: 1.5;
  }
  .news > .link {
    margin-top: var(--gap-4);
  }
  .about-body {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--gap-2);
    text-align: center;
    color: var(--text-2);
  }
  .about-body p {
    margin: var(--gap-2) 0;
  }
  .name {
    margin-top: var(--gap-2);
    font-size: 22px;
    font-weight: 600;
    line-height: 1.2;
    color: var(--text-1);
  }
  .link {
    color: var(--focus);
  }
  .link:hover {
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .coffee {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--coffee);
  }
  .copyright {
    margin-top: var(--gap-2);
    font-size: var(--fs-small);
    color: var(--text-3);
  }
</style>
