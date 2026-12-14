<script lang="ts">
  // Thin vertical drag handle centered on a panel border. Reports the pointer's x while dragging.
  let {
    onDrag,
    onReset,
    onStart,
    onEnd,
    label,
    side = "right",
  }: {
    onDrag: (clientX: number) => void;
    onReset?: () => void;
    onStart?: () => void;
    onEnd?: () => void;
    label: string;
    /** Which edge of the parent the handle sits on. */
    side?: "left" | "right";
  } = $props();

  let dragging = $state(false);

  function onPointerDown(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragging = true;
    document.body.classList.add("resizing");
    onStart?.();
  }

  function onPointerMove(e: PointerEvent) {
    if (dragging) onDrag(e.clientX);
  }

  function onPointerUp(e: PointerEvent) {
    if (!dragging) return;
    dragging = false;
    (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    document.body.classList.remove("resizing");
    onEnd?.();
  }
</script>

<div
  class="resizer {side}"
  class:dragging
  role="separator"
  aria-orientation="vertical"
  aria-label={label}
  onpointerdown={onPointerDown}
  onpointermove={onPointerMove}
  onpointerup={onPointerUp}
  onpointercancel={onPointerUp}
  ondblclick={() => onReset?.()}
></div>

<style>
  .resizer {
    position: absolute;
    top: 0;
    bottom: 0;
    z-index: 40;
    width: 8px;
    cursor: col-resize;
    touch-action: none;
  }
  .resizer.right {
    right: -4px;
  }
  .resizer.left {
    left: -4px;
  }
  /* The border itself lights up: a 2px accent line over the 1px border. */
  .resizer::after {
    content: "";
    position: absolute;
    top: 0;
    bottom: 0;
    left: 3px;
    width: 2px;
    background: var(--focus);
    opacity: 0;
    transition: opacity var(--dur);
  }
  .resizer:hover::after {
    opacity: 1;
    transition-delay: 100ms;
  }
  .resizer.dragging::after {
    opacity: 1;
    transition-delay: 0ms;
  }
  :global(body.resizing) {
    cursor: col-resize;
  }
  :global(body.resizing *) {
    cursor: col-resize !important;
    user-select: none !important;
  }
</style>
