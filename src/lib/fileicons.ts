// The icon a file gets in the sidebar and on its tab, so file types tell apart at a glance.

import type { Component } from "svelte";
import { FileCode, FileText, HardDrive, ScrollText, Sheet } from "@lucide/svelte";
import { baseName } from "./api";

export interface FileIcon {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Icon: Component<any>;
  label: string;
}

export function fileIcon(path: string): FileIcon {
  if (path.startsWith("disk:")) return { Icon: HardDrive, label: "As saved on disk, read-only" };
  const name = baseName(path);
  // Notes and plain text: the page the sidebar always showed.
  if (/\.(md|txt)$/i.test(name) || !/\.[^.]+$/.test(name)) return { Icon: FileText, label: "Note" };
  if (/\.log$/i.test(name)) return { Icon: ScrollText, label: "Log" };
  if (/\.(csv|tsv)$/i.test(name)) return { Icon: Sheet, label: "Table" };
  // Code and data files (.json, .yaml…) alike.
  return { Icon: FileCode, label: "Code" };
}
