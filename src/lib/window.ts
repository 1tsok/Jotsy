// Window controls that degrade to no-ops in a plain browser preview.

import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauri } from "./api";

const win = isTauri ? getCurrentWindow() : null;

export const appWindow = {
  /** Windows start hidden so the WebView's white background never flashes; show once the UI has painted in its theme. */
  showWhenPainted: () => {
    if (!win) return;
    requestAnimationFrame(() => requestAnimationFrame(() => void win.show().then(() => win.setFocus())));
  },
  minimize: () => win?.minimize(),
  toggleMaximize: () => win?.toggleMaximize(),
  close: () => win?.close(),
  isMaximized: async () => (win ? win.isMaximized() : false),
  onResized: (cb: () => void) => (win ? win.onResized(cb) : Promise.resolve(() => {})),
  /** Runs before the window closes by any route (close button, Quit, Alt+F4); return false to keep it open. */
  onCloseRequested: (cb: () => Promise<boolean>) =>
    win
      ? win.onCloseRequested(async (e) => {
          if (!(await cb())) e.preventDefault();
        })
      : Promise.resolve(() => {}),
};
