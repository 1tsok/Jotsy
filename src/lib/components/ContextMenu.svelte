<script lang="ts">
  // Right-click menu with up to two levels of fly-out submenus. Driven by `app.ctx`.
  import { onMount, tick } from "svelte";
  import { Check, ChevronRight } from "@lucide/svelte";
  import { app } from "$lib/app.svelte";
  import type { MenuEntry, MenuItem } from "$lib/menu";

  let { x, y, items, above = false }: { x: number; y: number; items: MenuEntry[]; above?: boolean } = $props();

  let el: HTMLDivElement;
  let pos = $state({ left: 0, top: 0 });
  let openSub = $state<number | null>(null);
  let subEl = $state<HTMLDivElement | null>(null);
  let subPos = $state({ left: 0, top: 0 });
  // A second fly-out from the submenu (e.g. Format → Highlight → colors).
  let openSub2 = $state<number | null>(null);
  let sub2El = $state<HTMLDivElement | null>(null);
  let sub2Pos = $state({ left: 0, top: 0 });

  onMount(() => {
    // Keep the menu fully on screen.
    const r = el.getBoundingClientRect();
    pos = {
      left: Math.max(4, Math.min(x, innerWidth - r.width - 4)),
      top: Math.max(4, Math.min(above ? y - r.height : y, innerHeight - r.height - 4)),
    };
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!el.contains(t) && !subEl?.contains(t) && !sub2El?.contains(t)) close();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  });

  function close() {
    app.ctx = null;
  }

  /**
   * Fly out to the right of `row`, or to the left if there's no room. In a window too narrow
   * for either, it goes on the roomier side and is pushed back inside the window, over the
   * parent menu, so it is never cut off.
   */
  function flyOut(row: HTMLElement, menu: HTMLElement) {
    const r = row.getBoundingClientRect();
    const s = menu.getBoundingClientRect();
    const right = r.right - 4;
    const left = r.left - s.width + 4;
    const fitsRight = right + s.width <= innerWidth - 4;
    const fitsLeft = left >= 4;
    let x = fitsRight ? right : fitsLeft ? left : innerWidth - r.right > r.left ? right : left;
    x = Math.max(4, Math.min(x, innerWidth - s.width - 4));
    const top = Math.max(4, Math.min(r.top - 4, innerHeight - s.height - 4));
    return { left: x, top };
  }

  async function showSub(i: number, row: HTMLElement) {
    openSub = i;
    openSub2 = null;
    await tick();
    if (subEl) subPos = flyOut(row, subEl);
  }

  async function showSub2(i: number, row: HTMLElement) {
    openSub2 = i;
    await tick();
    if (sub2El) sub2Pos = flyOut(row, sub2El);
  }

  function run(item: MenuItem) {
    if (item.submenu || item.disabled) return;
    close();
    void item.action?.();
  }

  let sub = $derived(openSub !== null ? (items[openSub] as MenuItem).submenu ?? [] : []);
  let sub2 = $derived(openSub2 !== null ? (sub[openSub2] as MenuItem | undefined)?.submenu ?? [] : []);
</script>

{#snippet lead(item: MenuItem)}
  <span class="icon" style:--icon-color={item.iconColor}>
    {#if item.swatch}<span class="swatch" style:background={item.swatch}></span>
    {:else if item.icon}<item.icon size={16} strokeWidth={1.75} />{/if}
  </span>
{/snippet}

{#snippet trail(item: MenuItem)}
  {#if item.submenu}<ChevronRight size={14} strokeWidth={1.75} />{:else if item.shortcut}<kbd>{item.shortcut}</kbd>{/if}
  {#if item.checked}<span class="check" aria-label="Current"><Check size={16} strokeWidth={1.75} /></span>{/if}
{/snippet}

<div class="menu" role="menu" bind:this={el} style:left="{pos.left}px" style:top="{pos.top}px">
  {#each items as item, i}
    {#if item === "sep"}
      <div class="sep"></div>
    {:else}
      <button
        role="menuitem"
        class:danger={item.danger}
        disabled={item.disabled}
        class:open={openSub === i}
        onmouseenter={(e) => (item.submenu && !item.disabled ? showSub(i, e.currentTarget) : (openSub = openSub2 = null))}
        onclick={(e) => (item.submenu && !item.disabled ? showSub(i, e.currentTarget) : run(item))}
      >
        {@render lead(item)}
        <span class="label">{item.label}</span>
        {@render trail(item)}
      </button>
    {/if}
  {/each}
</div>

{#if openSub !== null}
  <div class="menu" role="menu" bind:this={subEl} style:left="{subPos.left}px" style:top="{subPos.top}px">
    {#each sub as item, j}
      {#if item === "sep"}
        <div class="sep"></div>
      {:else}
        <button
          role="menuitem"
          class:danger={item.danger}
          class:open={openSub2 === j}
          disabled={item.disabled}
          onmouseenter={(e) => (item.submenu ? showSub2(j, e.currentTarget) : (openSub2 = null))}
          onclick={(e) => (item.submenu ? showSub2(j, e.currentTarget) : run(item))}
        >
          {@render lead(item)}
          <span class="label">{item.label}</span>
          {@render trail(item)}
        </button>
      {/if}
    {/each}
  </div>
{/if}

{#if openSub2 !== null}
  <div class="menu" role="menu" bind:this={sub2El} style:left="{sub2Pos.left}px" style:top="{sub2Pos.top}px">
    {#each sub2 as item}
      {#if item === "sep"}
        <div class="sep"></div>
      {:else}
        <button role="menuitem" class:danger={item.danger} disabled={item.disabled} onclick={() => run(item)}>
          {@render lead(item)}
          <span class="label">{item.label}</span>
          {@render trail(item)}
        </button>
      {/if}
    {/each}
  </div>
{/if}

<style>
  .menu {
    position: fixed;
    z-index: 200;
    min-width: min(208px, calc(100vw - 8px));
    /* Never larger than the window: a long menu scrolls instead of running off it. */
    max-width: calc(100vw - 8px);
    max-height: calc(100vh - 8px);
    overflow-y: auto;
    box-sizing: border-box;
    padding: var(--gap-1);
    background: var(--bg-popover);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius);
    box-shadow: var(--shadow-pop);
  }
  button {
    display: flex;
    align-items: center;
    gap: var(--gap-2);
    width: 100%;
    height: 30px;
    padding: 0 var(--gap-2);
    border-radius: var(--radius-sm);
    text-align: left;
    white-space: nowrap;
    color: var(--text-1);
  }
  button :global(svg) {
    color: var(--icon-color, var(--text-2));
    flex: none;
  }
  button:disabled,
  button:disabled :global(svg) {
    color: var(--text-3);
    cursor: default;
  }
  button:not(:disabled):hover,
  button.open {
    background: var(--hover);
  }
  .icon {
    display: inline-flex;
    width: 16px;
    flex: none;
  }
  .label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .danger,
  .danger :global(svg) {
    color: var(--danger);
  }
  kbd {
    margin-left: var(--gap-4);
    font-family: var(--font-ui);
    font-size: var(--fs-small);
    color: var(--text-3);
  }
  .icon {
    align-items: center;
    justify-content: center;
  }
  .swatch {
    width: 14px;
    height: 14px;
    border-radius: 50%;
  }
  .check {
    display: inline-flex;
    margin-left: var(--gap-4);
    color: var(--text-2);
  }
  .sep {
    height: 1px;
    margin: var(--gap-1) 0;
    background: var(--border);
  }
</style>
