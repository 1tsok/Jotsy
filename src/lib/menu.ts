// Shared types for context menus.

import type { Component } from "svelte";

export interface MenuItem {
  label: string;
  icon?: Component<any>;
  shortcut?: string;
  danger?: boolean;
  /** Shown dimmed and does nothing, e.g. Copy with nothing selected. */
  disabled?: boolean;
  /** CSS color for the icon, e.g. a callout type's own color. */
  iconColor?: string;
  /** A round color dot (CSS color) shown in place of the icon. */
  swatch?: string;
  /** Shows a check mark at the right, e.g. the current heading level. */
  checked?: boolean;
  action?: () => void | Promise<void>;
  submenu?: MenuEntry[];
}

/** "sep" draws a divider line. */
export type MenuEntry = MenuItem | "sep";

export interface ContextMenuState {
  x: number;
  y: number;
  items: MenuEntry[];
  /** Opens upward from `y`, e.g. from the status bar. */
  above?: boolean;
}

export interface PickOption {
  value: string;
  label: string;
  hint?: string;
}
