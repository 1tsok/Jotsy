<script lang="ts">
  // Editor fonts offered in Settings → Appearance; the files load only when used.
  import "@fontsource-variable/inter/wght.css";
  import "@fontsource-variable/inter/wght-italic.css";
  import "@fontsource-variable/literata/wght.css";
  import "@fontsource-variable/literata/wght-italic.css";
  import "@fontsource-variable/jetbrains-mono/wght.css";
  import "@fontsource-variable/jetbrains-mono/wght-italic.css";
  import "$lib/styles/theme.css";
  let { children } = $props();
</script>

{@render children()}
