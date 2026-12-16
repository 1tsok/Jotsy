<script lang="ts">
  // The Jotsy mark. The parent sets its size through `height`.
  let { height }: { height: number } = $props();
</script>

<svg viewBox="58 29 146 211" {height} width={(height * 146) / 211} aria-hidden="true">
  <path
    d="M146 100 V170 C146 232 76 236 76 196 C76 164 124 156 186 150"
    fill="none"
    stroke="#3fb0b8"
    stroke-width="30"
    stroke-linecap="round"
    stroke-linejoin="round"
  />
  <circle cx="146" cy="52" r="20" fill="#d97757" />
</svg>

<style>
  svg {
    display: block;
    flex: none;
  }
</style>
