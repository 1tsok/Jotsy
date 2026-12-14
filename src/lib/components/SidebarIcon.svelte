<script lang="ts">
  // Sidebar toggle icon, showing what a click does: a thin line while the sidebar is open
  // (collapse it), a wide solid bar while it is closed (bring it out).
  // Same 24px grid and stroke as the Lucide icons around it.
  let { open, size = 16 }: { open: boolean; size?: number } = $props();
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.75"
  stroke-linecap="round"
  aria-hidden="true"
>
  <rect x="2.5" y="4" width="19" height="16" rx="3.9" />
  {#if open}
    <line x1="6.6" y1="7.5" x2="6.6" y2="16.5" />
  {:else}
    <rect x="5.4" y="6.9" width="5.1" height="10.2" rx="1.5" fill="currentColor" stroke="none" />
  {/if}
</svg>
