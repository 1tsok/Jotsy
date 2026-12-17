// The icon a tab shows for its file type, so tabs tell apart at a glance.

import type { Component } from "svelte";
import { Braces, FileCode, FileText, HardDrive, NotebookText, ScrollText, Sheet } from "@lucide/svelte";
import { baseName } from "./api";

export interface TabIcon {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Icon: Component<any>;
  label: string;
}

const DATA_RE = /\.(json|jsonc|json5|ya?ml|toml|xml|ini|cfg|conf|env|properties|editorconfig)$/i;

export function tabIcon(path: string): TabIcon {
  if (path.startsWith("disk:")) return { Icon: HardDrive, label: "As saved on disk, read-only" };
  const name = baseName(path);
  if (/\.md$/i.test(name)) return { Icon: NotebookText, label: "Note" };
  if (/\.log$/i.test(name)) return { Icon: ScrollText, label: "Log" };
  if (/\.(csv|tsv)$/i.test(name)) return { Icon: Sheet, label: "Table" };
  if (DATA_RE.test(name)) return { Icon: Braces, label: "Data" };
  if (/\.txt$/i.test(name) || !/\.[^.]+$/.test(name)) return { Icon: FileText, label: "Text" };
  return { Icon: FileCode, label: "Code" };
}
