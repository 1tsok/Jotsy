# Jotsy

A lightweight notes editor for Windows 11+, built for fast, short notes across many projects.

![Jotsy with a shot note: tasks, callouts, highlights and link chips](docs/screenshot.png)

**[Download the latest release](https://github.com/1tsok/Jotsy/releases/latest)**

> [!TIP]
> Click a callout's icon to change its type, or type `> [!` to pick one from the suggestions.
>
> ![Changing a callout's type from its icon](docs/callouts.gif)

## Goals

- Fast to open, light on memory, never in the way
- Plain files on disk (`.md`, `.txt`), no database, no lock-in
- Calm, warm interface
- English-only UI

## Decisions so far

| Area | Decision |
|---|---|
| Platform | Windows 11+ first; then tablets and phones (iOS, iPadOS, Android), macOS |
| Stack | Tauri 2 + CodeMirror 6 + TypeScript (Rust backend kept small) |
| Editor | Live preview: formatting marks stay hidden, formatting comes from the menu; code blocks are highlighted |
| Storage | Own vault: a folder of plain files, one subfolder per project |
| Formats | Notes: `.md`, `.txt`. Any other text file opens as code, highlighted by type. Encoding and line endings are kept on save |
| Explorer | The installer adds Jotsy to "Open with" and Default apps for text files, without making it the default |
| Layout | B1 — no title bar; one top strip (menu, search, sidebar toggle · tabs · window controls); sidebar with actions row, file tree, settings at the bottom; breadcrumbs and status bar in the editor |
| Distribution | Windows setup .exe via the Tauri bundler (NSIS). Corporate antivirus can flag its plugin; `npm run tauri build -- --bundles msi` makes an MSI for such machines |
| Cloud (future) | OneDrive, Google Drive, Dropbox, iCloud |

## MVP scope

1. File tree: projects and folders; create, rename, move, delete (to Recycle Bin)
2. Tabbed plain-text editor with Markdown highlighting
3. Format menu and shortcuts: bold, italic, strikethrough, highlight, code
4. `Ctrl+D` — toggle strikethrough on the current line (mark item done)
5. Shot numbers — insert the next number in the note (`070` → `080`)
6. Status bar: "N of M done", file type, cursor position, save state
7. Quick open (`Ctrl+O`) and search across notes (`Ctrl+Shift+F`)
8. Autosave
9. Light and dark themes

## Later

- Global quick-capture hotkey and tray icon
- Built-in cloud sync providers
- Tablet and phone apps (iOS, iPadOS, Android) from the same codebase

## Designing for mobile from day one

Desktop ships first, but the code is written so tablets and phones need no rewrite:

- **One codebase.** Tauri 2 builds for Windows, macOS, iOS and Android; the UI is the same TypeScript app.
- **Platform-neutral core.** Note parsing, shot numbering, "done" counting and vault logic live in plain TypeScript modules with no desktop-only APIs.
- **Storage behind an interface.** File access goes through a small `Vault` abstraction, so the desktop file system, the iOS/Android app sandbox and cloud providers can be swapped in.
- **Responsive layout.** Wide screens show tree + editor side by side; narrow screens collapse the tree into a drawer and show one note at a time.
- **Touch-ready controls.** Hit targets at least 40 px on touch devices; every keyboard action (`Ctrl+D`, next shot number, format) also has a menu or toolbar entry.
- **No hover-only UI.** Anything revealed on hover must also be reachable by tap.

## Development

Requirements: Node.js LTS, Rust (rustup, MSVC toolchain), Visual Studio Build Tools with the C++ workload. WebView2 ships with Windows 11.

```powershell
npm install
npm run tauri dev      # run the app with hot reload
npm run check          # type-check the frontend
npm run tauri build    # build the Windows installer (setup .exe)
```

`npm run dev` alone serves the UI at http://127.0.0.1:1420 with an in-memory sample vault — handy for design work in a browser.

Notes live in `Documents\Jotsy` (created on first launch with a sample project).

### Project layout

| Path | What it holds |
|---|---|
| `src-tauri/src/vault.rs` | File access: tree, read, write, create, rename, delete (Recycle Bin), search |
| `src/lib/notes.ts` | Platform-neutral note logic: done lines, shot numbers, progress |
| `src/lib/editor.ts` | CodeMirror setup, highlighting, Jotsy commands and shortcuts |
| `src/lib/app.svelte.ts` | App state: tree, tabs, history, autosave, theme |
| `src/lib/components/` | Top strip, menu, sidebar, tree, editor pane, dialogs |
| `src/lib/styles/theme.css` | Design tokens: colors, spacing, type |
| `src/lib/mock.ts` | In-memory vault for the browser preview |

## Conventions

- Code comments are always in English
- UI copy: sentence case, short, no filler words
- Spacing on a 4 / 8 px grid; every screen is checked for alignment before it ships

## License

[MIT](LICENSE)
