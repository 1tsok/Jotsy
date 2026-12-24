//! Vault: a folder of plain note files on disk.
//!
//! Paths crossing the IPC boundary are either
//! - vault-relative with forward slashes (`Cupidus/Layout/Notes.md`), or
//! - `ext:<absolute path>` for files outside the vault that the user picked
//!   in an Open / Save dialog or opened from Explorer, now or in an earlier session that left
//!   them open.
//! The frontend can never reach an arbitrary absolute path on its own.

use crate::textfile::{self, Format, FormatInfo};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use tauri::ipc::Response;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

/// Notes. Together with CODE_EXTENSIONS, the files shown in the tree and searched.
const NOTE_EXTENSIONS: &[&str] = &["md", "txt", "markdown"];
/// Other text files the vault can hold; they open as code.
const CODE_EXTENSIONS: &[&str] = &[
    "log", "csv", "tsv", "json", "jsonc", "xml", "yaml", "yml", "toml", "ini", "cfg", "conf", "properties", "py", "pyw",
    "pyi", "mel", "js", "mjs", "cjs", "ts", "jsx", "tsx", "vue", "svelte", "css", "scss", "less", "html", "htm", "c", "h",
    "cc", "cpp", "hpp", "cs", "java", "kt", "swift", "go", "rs", "rb", "php", "lua", "sql", "r", "sh", "ps1", "psm1",
    "bat", "cmd", "glsl", "hlsl", "shader", "usda", "diff", "patch", "tex",
];
const EXT_PREFIX: &str = "ext:";
/// In the app's data folder: the outside files picked so far, so their tabs can reopen after a
/// restart. Only this side writes it; the frontend can drop files from it but never add one.
const OUTSIDE_FILES: &str = "outside-files.json";
/// In the app's data folder: the outside files opened lately, newest first, for the main menu.
/// Only this side writes it, so "Open recent" can open nothing the user didn't open before.
const RECENT_FILES: &str = "recent-files.json";
const MAX_RECENT: usize = 30;
/// Folder in the app's data for code files' unsaved edits, kept until Jotsy starts again.
const UNSAVED: &str = "unsaved";
/// Vault-root folder holding every pasted or inserted image. Hidden from the tree; notes link
/// to its files by name alone (`![](20261210-143012-a1b2c3.png)`), so moving or renaming a
/// note never breaks a link.
const ATTACHMENTS: &str = "attachments";
const IMAGE_EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"];

pub struct VaultState {
    root: Mutex<Option<PathBuf>>,
    /// Absolute paths outside the vault the user granted via a file dialog or Explorer.
    allowed: Mutex<HashSet<PathBuf>>,
    /// Encoding and line endings of the files read so far, to save them the same way.
    formats: Mutex<HashMap<PathBuf, Format>>,
    /// The last id given out, and the big texts being sent to the window.
    sending: Mutex<(u64, Vec<Sending>)>,
    /// Ids of files opened from Explorer that the main window hasn't picked up yet.
    launched: Mutex<Vec<String>>,
}

impl VaultState {
    pub fn new() -> Self {
        Self {
            root: Mutex::new(None),
            allowed: Mutex::new(HashSet::new()),
            formats: Mutex::new(HashMap::new()),
            sending: Mutex::new((0, Vec::new())),
            launched: Mutex::new(Vec::new()),
        }
    }
}

#[derive(Serialize)]
pub struct Entry {
    name: String,
    path: String,
    is_dir: bool,
    children: Vec<Entry>,
}

#[derive(Serialize)]
pub struct SearchHit {
    path: String,
    line: usize,
    text: String,
}

#[derive(Serialize)]
pub struct VaultInfo {
    root: String,
    attachments: String,
}

type CmdResult<T> = Result<T, String>;

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

/// Resolves (and lazily creates) the vault root: `Documents/Jotsy`.
fn root(app: &AppHandle, state: &State<VaultState>) -> CmdResult<PathBuf> {
    let mut guard = state.root.lock().map_err(err)?;
    if let Some(r) = guard.as_ref() {
        return Ok(r.clone());
    }
    let docs = app.path().document_dir().map_err(err)?;
    let r = docs.join("Jotsy");
    if !r.exists() {
        fs::create_dir_all(&r).map_err(err)?;
        seed(&r).map_err(err)?;
    }
    // The webview shows images straight from disk through the asset protocol, but only these.
    app.asset_protocol_scope().allow_directory(r.join(ATTACHMENTS), false).map_err(err)?;
    if let Ok(file) = outside_files(app) {
        state.allowed.lock().map_err(err)?.extend(read_outside(&file));
    }
    *guard = Some(r.clone());
    Ok(r)
}

fn outside_files(app: &AppHandle) -> CmdResult<PathBuf> {
    Ok(app.path().app_local_data_dir().map_err(err)?.join(OUTSIDE_FILES))
}

fn recent_store(app: &AppHandle) -> CmdResult<PathBuf> {
    Ok(app.path().app_local_data_dir().map_err(err)?.join(RECENT_FILES))
}

fn read_recent(file: &Path) -> Vec<PathBuf> {
    fs::read_to_string(file).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

/// Puts `path` first in the recent list, once, keeping the newest MAX_RECENT.
fn bump_recent(list: &mut Vec<PathBuf>, path: &Path) {
    list.retain(|p| p != path);
    list.insert(0, path.to_path_buf());
    list.truncate(MAX_RECENT);
}

fn remember_recent(app: &AppHandle, path: &Path) -> CmdResult<()> {
    let file = recent_store(app)?;
    let mut list = read_recent(&file);
    bump_recent(&mut list, path);
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir).map_err(err)?;
    }
    fs::write(&file, serde_json::to_string(&list).map_err(err)?).map_err(err)
}

/// The outside files opened lately that are still there, newest first (absolute paths).
#[tauri::command]
pub fn recent_files(app: AppHandle) -> CmdResult<Vec<String>> {
    let list = read_recent(&recent_store(&app)?);
    Ok(list.iter().filter(|p| p.is_file()).map(|p| p.to_string_lossy().to_string()).collect())
}

/// Opens a file from the recent list: its id, with access granted again. Only paths on the list.
#[tauri::command]
pub fn open_recent(app: AppHandle, state: State<VaultState>, path: String) -> CmdResult<String> {
    let abs = PathBuf::from(&path);
    if !read_recent(&recent_store(&app)?).contains(&abs) {
        return Err("Not a recent file".into());
    }
    if !abs.is_file() {
        return Err(format!("{path} is no longer there."));
    }
    let r = root(&app, &state)?;
    to_id(&app, &r, &state, &abs)
}

#[tauri::command]
pub fn clear_recent(app: AppHandle) -> CmdResult<()> {
    let file = recent_store(&app)?;
    if file.exists() { fs::remove_file(file).map_err(err) } else { Ok(()) }
}

fn read_outside(file: &Path) -> HashSet<PathBuf> {
    fs::read_to_string(file).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

fn write_outside(file: &Path, paths: &HashSet<PathBuf>) -> CmdResult<()> {
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir).map_err(err)?;
    }
    fs::write(file, serde_json::to_string(paths).map_err(err)?).map_err(err)
}

/// Writes a small sample project into a brand-new vault.
fn seed(root: &Path) -> std::io::Result<()> {
    let project = root.join("Sample project");
    fs::create_dir_all(&project)?;
    fs::write(
        project.join("Notes.md"),
        "`010`\n~~Camera moves faster~~\nTrim the balcony, keep its shape\n\n`020`\nIdle pose on the ledge\nShe levitates\n\n`030`\n",
    )?;
    fs::write(root.join("Welcome.md"), "# Welcome to Jotsy\n\nRight-click a note or the editor to see what you can do.\n")?;
    Ok(())
}

/// Joins a vault-relative path onto the root, rejecting anything that could escape it.
fn resolve_rel(root: &Path, rel: &str) -> CmdResult<PathBuf> {
    let rel_path = Path::new(rel);
    for c in rel_path.components() {
        if !matches!(c, Component::Normal(_)) {
            return Err(format!("Invalid path: {rel}"));
        }
    }
    Ok(root.join(rel_path))
}

/// Like `resolve_rel`, for a path naming one file or folder: "" (the vault itself) is refused,
/// so no rename, move or delete can reach the whole vault.
fn resolve_item(root: &Path, rel: &str) -> CmdResult<PathBuf> {
    if rel.is_empty() {
        return Err("Invalid path: the vault itself".into());
    }
    resolve_rel(root, rel)
}

/// Resolves either a vault-relative path or a granted `ext:` path.
fn resolve(root: &Path, state: &State<VaultState>, path: &str) -> CmdResult<PathBuf> {
    if let Some(abs) = path.strip_prefix(EXT_PREFIX) {
        let p = PathBuf::from(abs);
        let allowed = state.allowed.lock().map_err(err)?;
        if allowed.contains(&p) {
            return Ok(p);
        }
        return Err("That file isn't open in Jotsy.".into());
    }
    resolve_item(root, path)
}

/// `abs` relative to `root`, if it lies inside it. Windows paths ignore case, and a dialog may
/// return `c:\users\…` for a vault at `C:\Users\…`.
fn strip_root(root: &Path, abs: &Path) -> Option<PathBuf> {
    if let Ok(rel) = abs.strip_prefix(root) {
        return Some(rel.to_path_buf());
    }
    if !cfg!(windows) {
        return None;
    }
    let mut parts = abs.components();
    for rc in root.components() {
        let ac = parts.next()?;
        if !rc.as_os_str().eq_ignore_ascii_case(ac.as_os_str()) {
            return None;
        }
    }
    Some(parts.as_path().to_path_buf())
}

/// Turns an absolute path into the id the frontend uses, granting access if it's outside the vault.
fn to_id(app: &AppHandle, root: &Path, state: &State<VaultState>, abs: &Path) -> CmdResult<String> {
    if let Some(rel) = strip_root(root, abs) {
        return Ok(rel.to_string_lossy().replace('\\', "/"));
    }
    state.allowed.lock().map_err(err)?.insert(abs.to_path_buf());
    // Opened from a dialog, Explorer or the recent list: first in "Open recent" now.
    let _ = remember_recent(app, abs);
    // If this can't be stored, the file still opens; only its tab won't come back after a restart.
    if let Ok(file) = outside_files(app) {
        let mut saved = read_outside(&file);
        if saved.insert(abs.to_path_buf()) {
            let _ = write_outside(&file, &saved);
        }
    }
    Ok(format!("{EXT_PREFIX}{}", abs.to_string_lossy()))
}

/// A file's text, whatever its encoding; only for looking through it.
fn text_of(path: &Path) -> Option<String> {
    textfile::decode(&fs::read(path).ok()?, None).ok().map(|(text, _)| text)
}

/// Queues the files named on a command line for the main window. The user opened them with Jotsy
/// in Explorer, which grants access just as picking them in a dialog does.
pub fn queue_launched(app: &AppHandle, args: impl IntoIterator<Item = PathBuf>, cwd: &Path) -> CmdResult<()> {
    let state = app.state::<VaultState>();
    for arg in args {
        let Ok(path) = std::path::absolute(cwd.join(arg)) else { continue };
        if path.is_file() {
            let id = to_id(app, &root(app, &state)?, &state, &path)?;
            state.launched.lock().map_err(err)?.push(id);
        }
    }
    Ok(())
}

/// Hands over the files opened from Explorer since the last call.
#[tauri::command]
pub fn take_launched(state: State<VaultState>) -> CmdResult<Vec<String>> {
    Ok(std::mem::take(&mut *state.launched.lock().map_err(err)?))
}

fn to_rel(root: &Path, abs: &Path) -> String {
    abs.strip_prefix(root).unwrap_or(abs).to_string_lossy().replace('\\', "/")
}

fn has_extension(path: &Path, list: &[&str]) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| list.contains(&e.to_ascii_lowercase().as_str()))
}

fn is_note(path: &Path) -> bool {
    has_extension(path, NOTE_EXTENSIONS)
}

/// A file the tree shows: a note, or code.
fn is_listed(path: &Path) -> bool {
    is_note(path) || has_extension(path, CODE_EXTENSIONS)
}

fn is_hidden(path: &Path) -> bool {
    path.file_name().and_then(|n| n.to_str()).map(|n| n.starts_with('.')).unwrap_or(false)
}

/// The vault's attachments folder itself (only at the root; a project may have its own folder
/// of that name, which stays visible).
fn is_attachments(root: &Path, path: &Path) -> bool {
    path.parent() == Some(root)
        && path.file_name().map(|n| n.eq_ignore_ascii_case(ATTACHMENTS)).unwrap_or(false)
}

fn is_image(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| IMAGE_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

/// A file name the frontend chose for a new attachment: one plain segment with an image extension.
fn check_attachment_name(name: &str) -> CmdResult<()> {
    let ok = !name.is_empty()
        && name.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
        && !name.starts_with('.')
        && is_image(Path::new(name));
    if ok { Ok(()) } else { Err(format!("Invalid image name: {name}")) }
}

/// An existing file's path in the attachments folder. Any name the user gave a file there is
/// fine, spaces included; only a single path segment is accepted.
fn attachment_path(root: &Path, name: &str) -> CmdResult<PathBuf> {
    if name.is_empty() || name.contains(['/', '\\']) || name == "." || name == ".." {
        return Err(format!("Invalid image name: {name}"));
    }
    Ok(root.join(ATTACHMENTS).join(name))
}

/// Creates a new file (never overwriting one) and fills it with `write`. If filling fails, the
/// half-written file is removed so no broken image is left behind.
fn write_new_file(path: &Path, write: impl FnOnce(fs::File) -> CmdResult<()>) -> CmdResult<()> {
    let file = fs::OpenOptions::new().write(true).create_new(true).open(path).map_err(err)?;
    write(file).map_err(|e| {
        let _ = fs::remove_file(path);
        e
    })
}

/// Decodes %XX escapes the way a link's URL is read (invalid escapes stay as they are).
fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    let hex = |c: u8| (c as char).to_digit(16).map(|d| d as u8);
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let (Some(hi), Some(lo)) = (hex(b[i + 1]), hex(b[i + 2])) {
                out.push(hi << 4 | lo);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Every note in the vault, for scanning which attachments are still linked.
fn all_notes(root: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(items) = fs::read_dir(&dir) else { continue };
        for item in items.flatten() {
            let p = item.path();
            if is_hidden(&p) || is_attachments(root, &p) {
                continue;
            }
            if p.is_dir() {
                stack.push(p);
            } else if is_listed(&p) {
                out.push(p);
            }
        }
    }
    out
}

fn read_tree(root: &Path, dir: &Path) -> std::io::Result<Vec<Entry>> {
    let mut out = Vec::new();
    for item in fs::read_dir(dir)? {
        let p = item?.path();
        if is_hidden(&p) || is_attachments(root, &p) {
            continue;
        }
        let name = p.file_name().unwrap_or_default().to_string_lossy().to_string();
        if p.is_dir() {
            out.push(Entry { name, path: to_rel(root, &p), is_dir: true, children: read_tree(root, &p)? });
        } else if is_listed(&p) {
            out.push(Entry { name, path: to_rel(root, &p), is_dir: false, children: vec![] });
        }
    }
    out.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then(a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    Ok(out)
}

/// Returns `dir/base.ext`, or `dir/base 2.ext`, `dir/base 3.ext`… if taken.
fn unique_path(dir: &Path, base: &str, ext: Option<&str>, first: usize) -> PathBuf {
    let make = |n: usize| {
        let stem = if n == 1 { base.to_string() } else { format!("{base} {n}") };
        match ext {
            Some(e) => dir.join(format!("{stem}.{e}")),
            None => dir.join(stem),
        }
    };
    let mut n = first;
    while make(n).exists() {
        n += 1;
    }
    make(n)
}

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir_all(to)?;
    for item in fs::read_dir(from)? {
        let p = item?.path();
        let dest = to.join(p.file_name().unwrap_or_default());
        if p.is_dir() {
            copy_dir(&p, &dest)?;
        } else {
            fs::copy(&p, &dest)?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn vault_info(app: AppHandle, state: State<VaultState>) -> CmdResult<VaultInfo> {
    let r = root(&app, &state)?;
    Ok(VaultInfo {
        root: r.to_string_lossy().to_string(),
        attachments: r.join(ATTACHMENTS).to_string_lossy().to_string(),
    })
}

// ---------- Attachments ----------

/// Saves image bytes sent as the raw request body under the name in the `name` header.
#[tauri::command]
pub fn save_attachment(app: AppHandle, state: State<VaultState>, request: tauri::ipc::Request) -> CmdResult<String> {
    let r = root(&app, &state)?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected image bytes.".into());
    };
    let name = request
        .headers()
        .get("name")
        .and_then(|v| v.to_str().ok())
        .ok_or("Missing image name.")?
        .to_string();
    check_attachment_name(&name)?;
    let dir = r.join(ATTACHMENTS);
    fs::create_dir_all(&dir).map_err(err)?;
    write_new_file(&dir.join(&name), |mut f| std::io::Write::write_all(&mut f, bytes).map_err(err))?;
    Ok(name)
}

/// Shows an Open dialog for an image and copies it in as `<stem>.<its extension>`.
/// Returns the new file name, or None if cancelled.
#[tauri::command]
pub async fn pick_image(app: AppHandle, state: State<'_, VaultState>, stem: String) -> CmdResult<Option<String>> {
    let r = root(&app, &state)?;
    let picked = app
        .dialog()
        .file()
        .add_filter("Images", IMAGE_EXTENSIONS)
        .blocking_pick_file();
    let Some(src) = picked.and_then(|p| p.into_path().ok()) else { return Ok(None) };
    let ext = src.extension().and_then(|e| e.to_str()).unwrap_or("png").to_ascii_lowercase();
    let name = format!("{stem}.{ext}");
    check_attachment_name(&name)?;
    let dir = r.join(ATTACHMENTS);
    fs::create_dir_all(&dir).map_err(err)?;
    let dest = dir.join(&name);
    if dest.exists() {
        return Err("An image with that name is already there.".into());
    }
    if let Err(e) = fs::copy(&src, &dest) {
        let _ = fs::remove_file(&dest);
        return Err(err(e));
    }
    Ok(Some(name))
}

/// Puts a PNG attachment on the clipboard as an image.
#[tauri::command]
pub fn copy_image(app: AppHandle, state: State<VaultState>, name: String) -> CmdResult<()> {
    use tauri_plugin_clipboard_manager::ClipboardExt;
    let r = root(&app, &state)?;
    let path = attachment_path(&r, &name)?;
    if !name.to_ascii_lowercase().ends_with(".png") {
        return Err("Only PNG images can be copied.".into());
    }
    let image = tauri::image::Image::from_path(&path).map_err(err)?;
    app.clipboard().write_image(&image).map_err(err)
}

/// Whether the clipboard holds an image (a screenshot, say), for the menu's Paste.
#[tauri::command]
pub fn clipboard_has_image(app: AppHandle) -> bool {
    use tauri_plugin_clipboard_manager::ClipboardExt;
    app.clipboard().read_image().is_ok()
}

/// Saves the clipboard's image as a PNG attachment named `name`; returns the name.
#[tauri::command]
pub fn paste_clipboard_image(app: AppHandle, state: State<VaultState>, name: String) -> CmdResult<String> {
    use tauri_plugin_clipboard_manager::ClipboardExt;
    let r = root(&app, &state)?;
    check_attachment_name(&name)?;
    if !name.to_ascii_lowercase().ends_with(".png") {
        return Err("Clipboard images are saved as PNG.".into());
    }
    let image = app.clipboard().read_image().map_err(|_| "There's no image on the clipboard.")?;
    let dir = r.join(ATTACHMENTS);
    fs::create_dir_all(&dir).map_err(err)?;
    write_new_file(&dir.join(&name), |file| {
        let mut encoder = png::Encoder::new(std::io::BufWriter::new(file), image.width(), image.height());
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().map_err(err)?;
        writer.write_image_data(image.rgba()).map_err(err)?;
        writer.finish().map_err(err)
    })?;
    Ok(name)
}

/// Opens File Explorer with the attachment selected.
#[tauri::command]
pub fn reveal_attachment(app: AppHandle, state: State<VaultState>, name: String) -> CmdResult<()> {
    let r = root(&app, &state)?;
    attachment_path(&r, &name)?;
    reveal_in_explorer(app, state, format!("{ATTACHMENTS}/{name}"))
}

/// Attachment files not mentioned by name in any note of the vault, or in an outside file that's open.
/// Reads every note, and runs in the background too, so it stays off the main thread.
#[tauri::command(async)]
pub fn unused_attachments(app: AppHandle, state: State<VaultState>) -> CmdResult<Vec<String>> {
    let r = root(&app, &state)?;
    let Ok(items) = fs::read_dir(r.join(ATTACHMENTS)) else { return Ok(vec![]) };
    // Links are matched the way the editor resolves them: ignoring case (Windows file names do)
    // and with %XX escapes decoded, so `Shot.PNG` or `my%20shot.png` still count as links.
    let outside: Vec<PathBuf> = state.allowed.lock().map_err(err)?.iter().cloned().collect();
    let texts: Vec<String> = all_notes(&r)
        .iter()
        .chain(&outside)
        .filter_map(|p| text_of(p))
        .flat_map(|t| {
            let lower = t.to_lowercase();
            let decoded = percent_decode(&lower).to_lowercase();
            [lower, decoded]
        })
        .collect();
    let mut out = Vec::new();
    for item in items.flatten() {
        let p = item.path();
        if !p.is_file() || !is_image(&p) {
            continue;
        }
        let name = p.file_name().unwrap_or_default().to_string_lossy().to_string();
        let needle = name.to_lowercase();
        if !texts.iter().any(|t| t.contains(&needle)) {
            out.push(name);
        }
    }
    out.sort();
    Ok(out)
}

/// Moves the named attachments to the Recycle Bin.
#[tauri::command]
pub fn trash_attachments(app: AppHandle, state: State<VaultState>, names: Vec<String>) -> CmdResult<()> {
    let r = root(&app, &state)?;
    let paths = names.iter().map(|n| attachment_path(&r, n)).collect::<CmdResult<Vec<_>>>()?;
    trash::delete_all(paths).map_err(err)
}

#[tauri::command]
pub fn list_tree(app: AppHandle, state: State<VaultState>) -> CmdResult<Vec<Entry>> {
    let r = root(&app, &state)?;
    read_tree(&r, &r).map_err(err)
}

/// How much of a text goes to the window at once: handing it over holds the window up.
const PIECE: usize = 2 * 1024 * 1024;
/// Texts being sent at once; an older one left behind by a reloaded window is dropped.
const MAX_SENDING: usize = 16;

/// A big text on its way to the window in pieces.
struct Sending {
    id: u64,
    text: Vec<u8>,
}

/// A file's text as bytes, which for a big file is much quicker than JSON. Before it: the file's
/// size on disk, the text's length, and an id to ask `read_more` for the rest with, eight bytes
/// each. Off the main thread, so the window stays alive meanwhile.
#[tauri::command(async)]
pub fn read_note(app: AppHandle, state: State<VaultState>, path: String) -> CmdResult<Response> {
    let r = root(&app, &state)?;
    let file = resolve(&r, &state, &path)?;
    let bytes = fs::read(&file).map_err(err)?;
    let known = state.formats.lock().map_err(err)?.get(&file).copied();
    let (text, format) = textfile::decode(&bytes, known)?;
    let mut formats = state.formats.lock().map_err(err)?;
    // Unless it was switched while the file was read.
    if formats.get(&file).copied() == known {
        formats.insert(file, format);
    }
    let text = text.into_bytes();
    let first = &text[..text.len().min(PIECE)];
    let mut out = Vec::with_capacity(first.len() + 24);
    let mut sending = state.sending.lock().map_err(err)?;
    sending.0 += 1;
    let id = sending.0;
    for n in [bytes.len() as u64, text.len() as u64, id] {
        out.extend_from_slice(&n.to_le_bytes());
    }
    out.extend_from_slice(first);
    if text.len() > PIECE {
        if sending.1.len() >= MAX_SENDING {
            sending.1.remove(0);
        }
        sending.1.push(Sending { id, text });
    }
    Ok(Response::new(out))
}

/// The next piece of a text `read_note` began to send, from byte `at`.
#[tauri::command(async)]
pub fn read_more(state: State<VaultState>, id: u64, at: usize) -> CmdResult<Response> {
    let mut sending = state.sending.lock().map_err(err)?;
    let i = sending.1.iter().position(|s| s.id == id).ok_or("The file couldn't be read. Try again.")?;
    let text = &sending.1[i].text;
    let end = at.saturating_add(PIECE).min(text.len());
    let piece = text.get(at..end).unwrap_or_default().to_vec();
    if end == text.len() {
        sending.1.remove(i);
    }
    Ok(Response::new(piece))
}

/// Text added to the end of a file, and the file's size with it.
#[derive(Serialize, Debug, PartialEq)]
pub struct Appended {
    text: String,
    size: u64,
}

/// What was added to a followed file since it was `from` bytes long and its text ended with
/// `tail`, without reading all of it. None when that can't be told: read the whole file then.
#[tauri::command(async)]
pub fn read_appended(app: AppHandle, state: State<VaultState>, path: String, from: u64, tail: String) -> CmdResult<Option<Appended>> {
    let r = root(&app, &state)?;
    let file = resolve(&r, &state, &path)?;
    let utf8 = state.formats.lock().map_err(err)?.get(&file).is_some_and(Format::is_utf8);
    if utf8 { appended(&file, from, &tail).map_err(err) } else { Ok(None) }
}

fn appended(file: &Path, from: u64, tail: &str) -> std::io::Result<Option<Appended>> {
    let mut f = fs::File::open(file)?;
    // Up to four bytes a character, and the line breaks may be two.
    let back = (tail.len() as u64 * 2).min(from);
    if f.metadata()?.len() < from {
        return Ok(None);
    }
    f.seek(SeekFrom::Start(from - back))?;
    let mut bytes = Vec::new();
    f.read_to_end(&mut bytes)?;
    let (before, added) = bytes.split_at((back as usize).min(bytes.len()));
    let plain = |b: &[u8]| String::from_utf8_lossy(b).replace("\r\n", "\n");
    // Written anew, or cut in the middle of a line break.
    if before.last() == Some(&b'\r') || !plain(before).ends_with(tail) {
        return Ok(None);
    }
    // A character or a line break still being written waits for the next look.
    let whole = match std::str::from_utf8(added) {
        Ok(s) => s,
        Err(e) if e.error_len().is_none() => std::str::from_utf8(&added[..e.valid_up_to()]).unwrap_or_default(),
        Err(_) => return Ok(None),
    };
    let whole = whole.strip_suffix('\r').unwrap_or(whole);
    Ok(Some(Appended { text: whole.replace("\r\n", "\n").replace('\r', "\n"), size: from + whole.len() as u64 }))
}

/// A file's size and last write time (ms): checked each second for a followed log, without
/// reading it. "" when it's gone.
#[tauri::command]
pub fn file_stamp(app: AppHandle, state: State<VaultState>, path: String) -> CmdResult<String> {
    let r = root(&app, &state)?;
    let file = resolve(&r, &state, &path)?;
    Ok(match fs::metadata(&file) {
        Ok(m) => {
            let ms = m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis());
            format!("{}:{}", m.len(), ms)
        }
        Err(_) => String::new(),
    })
}

#[tauri::command]
pub fn write_note(app: AppHandle, state: State<VaultState>, path: String, content: String) -> CmdResult<()> {
    let r = root(&app, &state)?;
    let target = resolve(&r, &state, &path)?;
    let mut formats = state.formats.lock().map_err(err)?;
    // A file renamed or moved since it was read isn't known by its new path, but says itself.
    let format = formats.get(&target).copied().unwrap_or_else(|| {
        let stored = fs::read(&target).ok().and_then(|b| textfile::decode(&b, None).ok());
        stored.map(|(_, format)| format).unwrap_or_default()
    });
    let bytes = textfile::encode(&content, format)?;
    formats.insert(target.clone(), format);
    write_whole(&target, bytes)
}

/// Writes to a temp file first, then renames, so a crash never leaves a half-written note.
fn write_whole(target: &Path, bytes: Vec<u8>) -> CmdResult<()> {
    let tmp = target.with_extension("jotsy-tmp");
    fs::write(&tmp, bytes).map_err(err)?;
    fs::rename(&tmp, target).map_err(err)
}

/// An .editorconfig file that may apply to a file, as the frontend matches its sections.
#[derive(Serialize)]
pub struct EditorConfigFile {
    /// Its id, to open it in Jotsy.
    id: String,
    /// The file's path from this config's folder, with forward slashes.
    rel: String,
    text: String,
}

/// The .editorconfig files above `path`, nearest first, up to the one that says root = true.
#[tauri::command]
pub fn editorconfig_files(app: AppHandle, state: State<VaultState>, path: String) -> CmdResult<Vec<EditorConfigFile>> {
    let r = root(&app, &state)?;
    let file = resolve(&r, &state, &path)?;
    let mut found = Vec::new();
    for dir in file.ancestors().skip(1) {
        let config = dir.join(".editorconfig");
        let Ok(bytes) = fs::read(&config) else { continue };
        let text = textfile::decode(&bytes, None).map(|(text, _)| text).unwrap_or_default();
        let rel = file.strip_prefix(dir).map_err(err)?.to_string_lossy().replace('\\', "/");
        let last = declares_root(&text);
        found.push(EditorConfigFile { id: to_id(&app, &r, &state, &config)?, rel, text });
        if last {
            break;
        }
    }
    Ok(found)
}

/// Whether an .editorconfig says root = true before its first section: no files above count then.
fn declares_root(text: &str) -> bool {
    text.lines().map(str::trim).take_while(|l| !l.starts_with('[')).any(|l| {
        l.split_once('=').is_some_and(|(k, v)| k.trim().eq_ignore_ascii_case("root") && v.trim().eq_ignore_ascii_case("true"))
    })
}

/// A code file's edits that weren't saved when Jotsy closed.
#[derive(Serialize, Deserialize)]
pub struct Unsaved {
    path: String,
    text: String,
}

fn unsaved_dir(app: &AppHandle) -> CmdResult<PathBuf> {
    Ok(app.path().app_local_data_dir().map_err(err)?.join(UNSAVED))
}

/// The backup's file name: FNV-1a of the path id, the same on every run.
fn unsaved_name(path: &str) -> String {
    let hash = path.bytes().fold(0xcbf2_9ce4_8422_2325_u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3));
    format!("{hash:016x}.json")
}

/// Keeps `text`, a code file's unsaved edits, until Jotsy starts again; None forgets them.
#[tauri::command]
pub fn keep_unsaved(app: AppHandle, path: String, text: Option<String>) -> CmdResult<()> {
    let dir = unsaved_dir(&app)?;
    let file = dir.join(unsaved_name(&path));
    match text {
        Some(text) => {
            fs::create_dir_all(&dir).map_err(err)?;
            write_whole(&file, serde_json::to_vec(&Unsaved { path, text }).map_err(err)?)
        }
        None => match fs::remove_file(&file) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(err(e)),
            _ => Ok(()),
        },
    }
}

/// The unsaved edits kept from the last run. A backup that can't be read is skipped.
#[tauri::command]
pub fn unsaved_files(app: AppHandle) -> CmdResult<Vec<Unsaved>> {
    let Ok(entries) = fs::read_dir(unsaved_dir(&app)?) else { return Ok(Vec::new()) };
    Ok(entries
        .flatten()
        .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
        .filter_map(|e| serde_json::from_slice(&fs::read(e.path()).ok()?).ok())
        .collect())
}

/// How `path` is stored: encoding, byte order mark and line endings.
#[tauri::command]
pub fn file_format(app: AppHandle, state: State<VaultState>, path: String) -> CmdResult<FormatInfo> {
    let r = root(&app, &state)?;
    let file = resolve(&r, &state, &path)?;
    let formats = state.formats.lock().map_err(err)?;
    let format = formats.get(&file).copied().or_else(|| {
        let stored = fs::read(&file).ok().and_then(|b| textfile::decode(&b, None).ok());
        stored.map(|(_, format)| format)
    });
    Ok(format.unwrap_or_default().info())
}

#[derive(Serialize)]
pub struct EncodingSample {
    encoding: String,
    /// How the file's telling line reads in this encoding; None if it isn't text in it.
    sample: Option<String>,
}

/// How `path` reads in each of `encodings`, to pick the right one when the guess was wrong.
#[tauri::command]
pub fn preview_encodings(
    app: AppHandle,
    state: State<VaultState>,
    path: String,
    encodings: Vec<String>,
) -> CmdResult<Vec<EncodingSample>> {
    let r = root(&app, &state)?;
    let bytes = fs::read(resolve(&r, &state, &path)?).map_err(err)?;
    Ok(encodings
        .into_iter()
        .map(|encoding| {
            let sample = textfile::decode_as(&bytes, &encoding, None).ok().map(|(text, _)| textfile::sample(&text));
            EncodingSample { encoding, sample }
        })
        .collect())
}

/// Reads `path` again as `encoding` and keeps that for saving. The file isn't changed.
#[tauri::command]
pub fn reopen_with_encoding(app: AppHandle, state: State<VaultState>, path: String, encoding: String) -> CmdResult<String> {
    let r = root(&app, &state)?;
    let file = resolve(&r, &state, &path)?;
    let bytes = fs::read(&file).map_err(err)?;
    let mut formats = state.formats.lock().map_err(err)?;
    let (text, format) = textfile::decode_as(&bytes, &encoding, formats.get(&file).copied())?;
    formats.insert(file, format);
    Ok(text)
}

/// Saves `content` to `path` stored as `format` from now on. Nothing changes if it doesn't fit.
#[tauri::command]
pub fn set_file_format(
    app: AppHandle,
    state: State<VaultState>,
    path: String,
    content: String,
    format: FormatInfo,
) -> CmdResult<()> {
    let r = root(&app, &state)?;
    let target = resolve(&r, &state, &path)?;
    let format = Format::from_info(&format)?;
    let bytes = textfile::convert(&content, format)?;
    let mut formats = state.formats.lock().map_err(err)?;
    write_whole(&target, bytes)?;
    formats.insert(target, format);
    Ok(())
}

#[tauri::command]
pub fn create_note(app: AppHandle, state: State<VaultState>, dir: String) -> CmdResult<String> {
    let r = root(&app, &state)?;
    let d = resolve_rel(&r, &dir)?;
    fs::create_dir_all(&d).map_err(err)?;
    let p = unique_path(&d, "Untitled", Some("md"), 1);
    fs::write(&p, "").map_err(err)?;
    Ok(to_rel(&r, &p))
}

#[tauri::command]
pub fn create_folder(app: AppHandle, state: State<VaultState>, dir: String) -> CmdResult<String> {
    let r = root(&app, &state)?;
    let d = resolve_rel(&r, &dir)?;
    let p = unique_path(&d, "New folder", None, 1);
    fs::create_dir_all(&p).map_err(err)?;
    Ok(to_rel(&r, &p))
}

#[tauri::command]
pub fn rename_entry(app: AppHandle, state: State<VaultState>, path: String, new_name: String) -> CmdResult<String> {
    let name = new_name.trim();
    if name.is_empty() || name.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|']) {
        return Err("That name can't be used. Try another.".into());
    }
    let r = root(&app, &state)?;
    // A file opened from outside the vault is renamed where it is, from its tab.
    let outside = path.starts_with(EXT_PREFIX);
    let from = if outside { resolve(&r, &state, &path)? } else { resolve_item(&r, &path)? };
    let parent = from.parent().ok_or("Invalid path")?;
    // Keep the original extension unless the user typed a known one themselves.
    // "Release v1.2" is a bare name, not a file with the extension "2".
    let mut to = parent.join(name);
    if from.is_file() && !is_listed(Path::new(name)) {
        if let Some(ext) = from.extension() {
            to = parent.join(format!("{name}.{}", ext.to_string_lossy()));
        }
    }
    // Windows names are case-insensitive: "notes" -> "Notes" is the same file, not a clash.
    let same = to.to_string_lossy().to_lowercase() == from.to_string_lossy().to_lowercase();
    if to.exists() && !same {
        return Err("That name's already taken. Try another.".into());
    }
    fs::rename(&from, &to).map_err(err)?;
    // The encoding and line endings it was read with stay with the file.
    let mut formats = state.formats.lock().map_err(err)?;
    if let Some(format) = formats.remove(&from) {
        formats.insert(to.clone(), format);
    }
    drop(formats);
    if outside {
        forget_outside(&app, &state, &from);
        // Grants the new name, and puts it in "Open recent" and the tabs that reopen.
        return to_id(&app, &r, &state, &to);
    }
    Ok(to_rel(&r, &to))
}

/// Drops an outside file's old name everywhere Jotsy kept it; best effort, as the rename is done.
fn forget_outside(app: &AppHandle, state: &State<VaultState>, abs: &Path) {
    if let Ok(mut allowed) = state.allowed.lock() {
        allowed.remove(abs);
    }
    if let Ok(file) = outside_files(app) {
        let mut saved = read_outside(&file);
        if saved.remove(abs) {
            let _ = write_outside(&file, &saved);
        }
    }
    if let Ok(file) = recent_store(app) {
        let mut list = read_recent(&file);
        let before = list.len();
        list.retain(|p| p != abs);
        if list.len() != before {
            if let Ok(text) = serde_json::to_string(&list) {
                let _ = fs::write(&file, text);
            }
        }
    }
}

/// Duplicates a file or folder next to itself: `Notes 2.md`, `Notes 3.md`…
#[tauri::command]
pub fn copy_entry(app: AppHandle, state: State<VaultState>, path: String) -> CmdResult<String> {
    let r = root(&app, &state)?;
    let from = resolve_item(&r, &path)?;
    let parent = from.parent().ok_or("Invalid path")?;
    let stem = from.file_stem().unwrap_or_default().to_string_lossy().to_string();
    if from.is_dir() {
        let name = from.file_name().unwrap_or_default().to_string_lossy().to_string();
        let to = unique_path(parent, &name, None, 2);
        copy_dir(&from, &to).map_err(err)?;
        Ok(to_rel(&r, &to))
    } else {
        let ext = from.extension().map(|e| e.to_string_lossy().to_string());
        let to = unique_path(parent, &stem, ext.as_deref(), 2);
        fs::copy(&from, &to).map_err(err)?;
        Ok(to_rel(&r, &to))
    }
}

/// Moves a file or folder into another vault folder ("" = vault root).
#[tauri::command]
pub fn move_entry(app: AppHandle, state: State<VaultState>, path: String, dest_dir: String) -> CmdResult<String> {
    let r = root(&app, &state)?;
    let from = resolve_item(&r, &path)?;
    let dest = resolve_rel(&r, &dest_dir)?;
    if dest.starts_with(&from) {
        return Err("A folder can't be moved into itself.".into());
    }
    let to = dest.join(from.file_name().ok_or("Invalid path")?);
    if to.exists() {
        return Err("An item with that name is already there.".into());
    }
    fs::rename(&from, &to).map_err(err)?;
    Ok(to_rel(&r, &to))
}

#[tauri::command]
pub fn delete_entry(app: AppHandle, state: State<VaultState>, path: String) -> CmdResult<()> {
    let r = root(&app, &state)?;
    // Recycle Bin, never a permanent delete.
    trash::delete(resolve_item(&r, &path)?).map_err(err)
}

#[tauri::command]
pub fn absolute_path(app: AppHandle, state: State<VaultState>, path: String) -> CmdResult<String> {
    let r = root(&app, &state)?;
    Ok(resolve(&r, &state, &path)?.to_string_lossy().to_string())
}

/// Opens File Explorer with the item selected (or the vault root for "").
#[tauri::command]
pub fn reveal_in_explorer(app: AppHandle, state: State<VaultState>, path: String) -> CmdResult<()> {
    let r = root(&app, &state)?;
    let target = if path.is_empty() { r.clone() } else { resolve(&r, &state, &path)? };
    // Vault ids use "/" ("New folder/Untitled.md"), and joining them keeps it, so the path comes
    // out mixed ("C:\…\Jotsy\New folder/Untitled.md"). Explorer's "/select," doesn't understand
    // that and falls back to a default folder; rebuilding from components gives only "\".
    let target: PathBuf = target.components().collect();
    let mut cmd = std::process::Command::new("explorer");
    if path.is_empty() {
        cmd.arg(&target);
    } else {
        // Explorer doesn't understand "/select,<path>" when the whole argument is quoted, which
        // Rust does for paths with spaces; pass it raw with only the path quoted.
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.raw_arg(format!("/select,\"{}\"", target.to_string_lossy()));
        }
        #[cfg(not(windows))]
        cmd.arg(&target);
    }
    cmd.spawn().map(|_| ()).map_err(err)
}

/// The extensions the Open dialog shows first: notes, then code.
fn open_extensions() -> Vec<&'static str> {
    NOTE_EXTENSIONS.iter().chain(CODE_EXTENSIONS).copied().collect()
}

/// Shows the Open dialog. Returns a path id, or None if cancelled.
#[tauri::command]
pub async fn pick_open_file(app: AppHandle, state: State<'_, VaultState>) -> CmdResult<Option<String>> {
    let r = root(&app, &state)?;
    // The first filter is the one shown: everything Jotsy opens, notes and code alike.
    let picked = app
        .dialog()
        .file()
        .add_filter("Notes and code", &open_extensions())
        .add_filter("Notes", NOTE_EXTENSIONS)
        .add_filter("Code", CODE_EXTENSIONS)
        .add_filter("All files", &["*"])
        .set_directory(&r)
        .blocking_pick_file();
    match picked.and_then(|p| p.into_path().ok()) {
        Some(abs) => Ok(Some(to_id(&app, &r, &state, &abs)?)),
        None => Ok(None),
    }
}

/// Copies the notes among files dropped on a window into vault folder `dir`, as `Notes 2.md` if
/// the name is taken. A note already in the vault is left where it is. Returns the notes' paths,
/// and the first failure: one bad file doesn't stop the rest.
#[cfg(windows)]
pub fn import_dropped(
    app: &AppHandle,
    state: &State<VaultState>,
    files: &[PathBuf],
    dir: &str,
) -> CmdResult<(Vec<String>, Option<String>)> {
    let r = root(app, state)?;
    let dest = resolve_rel(&r, dir)?;
    let mut paths = Vec::new();
    let mut failed = None;
    for from in files.iter().filter(|p| is_note(p) && p.is_file()) {
        match import_note(&r, from, &dest) {
            Ok(path) => paths.push(path),
            Err(e) => failed = failed.or(Some(e)),
        }
    }
    Ok((paths, failed))
}

#[cfg(windows)]
fn import_note(root: &Path, from: &Path, dest: &Path) -> CmdResult<String> {
    if let Some(rel) = strip_root(root, from) {
        return Ok(rel.to_string_lossy().replace('\\', "/"));
    }
    let stem = from.file_stem().unwrap_or_default().to_string_lossy();
    let ext = from.extension().map(|e| e.to_string_lossy());
    let to = unique_path(dest, &stem, ext.as_deref(), 1);
    // Contents only: a read-only original still gives a note that can be edited.
    let mut source = fs::File::open(from).map_err(err)?;
    write_new_file(&to, |mut file| std::io::copy(&mut source, &mut file).map(|_| ()).map_err(err))?;
    Ok(to_rel(root, &to))
}

/// Puts a note opened from outside the vault into the vault root, as `Notes 2.md` if the name is
/// taken. `content` is its text in the editor, which the original may not have (a read-only file).
/// The original isn't touched. A file type the tree doesn't show becomes a .txt note.
#[tauri::command]
pub fn copy_to_vault(
    app: AppHandle,
    state: State<VaultState>,
    path: String,
    content: String,
) -> CmdResult<String> {
    let r = root(&app, &state)?;
    if !path.starts_with(EXT_PREFIX) {
        return Err("That note is already in the vault.".into());
    }
    let from = resolve(&r, &state, &path)?;
    let (stem, ext) = if is_listed(&from) { (from.file_stem(), from.extension()) } else { (from.file_name(), None) };
    let stem = stem.unwrap_or_default().to_string_lossy();
    let ext = ext.map_or("txt".into(), |e| e.to_string_lossy());
    let to = unique_path(&r, &stem, Some(&ext), 1);
    // Stored the way the original is, unless the text has outgrown that encoding.
    let mut formats = state.formats.lock().map_err(err)?;
    let format = formats.get(&from).copied().unwrap_or_default();
    let (bytes, format) = match textfile::encode(&content, format) {
        Ok(bytes) => (bytes, format),
        Err(_) => (content.into_bytes(), Format::default()),
    };
    write_new_file(&to, |mut file| file.write_all(&bytes).map_err(err))?;
    formats.insert(to.clone(), format);
    Ok(to_rel(&r, &to))
}

/// Forgets the stored outside files except `paths`, the ones whose tabs reopened.
#[tauri::command]
pub fn keep_outside(app: AppHandle, state: State<VaultState>, paths: Vec<String>) -> CmdResult<()> {
    let file = outside_files(&app)?;
    let mut saved = read_outside(&file);
    let before = saved.len();
    let launched = state.launched.lock().map_err(err)?;
    saved.retain(|p| paths.iter().chain(launched.iter()).any(|id| id.strip_prefix(EXT_PREFIX).is_some_and(|abs| Path::new(abs) == p)));
    if saved.len() == before { Ok(()) } else { write_outside(&file, &saved) }
}

/// Shows the Save As dialog. Returns a path id, or None if cancelled.
#[tauri::command]
pub async fn pick_save_path(
    app: AppHandle,
    state: State<'_, VaultState>,
    suggested: String,
) -> CmdResult<Option<String>> {
    let r = root(&app, &state)?;
    let mut dialog = app.dialog().file();
    // The first filter is the one shown, and adds its extension to a bare name.
    if !is_note(Path::new(&suggested)) {
        dialog = dialog.add_filter("All files", &["*"]);
    }
    let picked = dialog
        .add_filter("Markdown", &["md"])
        .add_filter("Plain text", &["txt"])
        .set_directory(&r)
        .set_file_name(&suggested)
        .blocking_save_file();
    match picked.and_then(|p| p.into_path().ok()) {
        Some(abs) => {
            // A file Jotsy hasn't opened gets replaced whole, encoding included.
            state.formats.lock().map_err(err)?.entry(abs.clone()).or_default();
            Ok(Some(to_id(&app, &r, &state, &abs)?))
        }
        None => Ok(None),
    }
}

#[tauri::command]
pub fn search_notes(app: AppHandle, state: State<VaultState>, query: String) -> CmdResult<Vec<SearchHit>> {
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return Ok(vec![]);
    }
    let r = root(&app, &state)?;
    let mut hits = Vec::new();
    let mut stack = vec![r.clone()];
    while let Some(dir) = stack.pop() {
        // A folder that can't be read (permissions, a cloud placeholder) is skipped, not fatal.
        let Ok(items) = fs::read_dir(&dir) else { continue };
        for item in items.flatten() {
            let p = item.path();
            if is_hidden(&p) {
                continue;
            }
            if p.is_dir() {
                stack.push(p);
                continue;
            }
            if !is_listed(&p) {
                continue;
            }
            let rel = to_rel(&r, &p);
            // Match on the file name as well as on its lines.
            if p.file_name().map(|n| n.to_string_lossy().to_lowercase().contains(&q)).unwrap_or(false) {
                hits.push(SearchHit { path: rel.clone(), line: 0, text: String::new() });
            }
            if let Some(text) = text_of(&p) {
                for (i, line) in text.lines().enumerate() {
                    if line.to_lowercase().contains(&q) {
                        hits.push(SearchHit { path: rel.clone(), line: i + 1, text: line.trim().to_string() });
                        if hits.len() >= 200 {
                            return Ok(hits);
                        }
                    }
                }
            }
        }
    }
    Ok(hits)
}

/// Opens a web or email link in its default app. Only http(s) and mailto links, so a note can't launch
/// local programs or files this way.
#[tauri::command]
pub fn open_url(url: String) -> CmdResult<()> {
    let ok = ["https://", "http://", "mailto:"].iter().any(|p| url.starts_with(p))
        && !url.chars().any(|c| c.is_whitespace() || c.is_control() || c == '"');
    if !ok {
        return Err("Not a web link".into());
    }
    std::process::Command::new("rundll32")
        .arg("url.dll,FileProtocolHandler")
        .arg(&url)
        .spawn()
        .map(|_| ())
        .map_err(err)
}

/// Opens Windows' Default apps page for Jotsy, where each file type can be given to it: an app
/// can't make itself the default. The installer registers Jotsy for the user or the machine.
#[tauri::command]
pub fn open_default_apps() -> CmdResult<()> {
    let for_user = std::process::Command::new("reg")
        .args(["query", r"HKCU\Software\RegisteredApplications", "/v", "Jotsy"])
        .output()
        .is_ok_and(|o| o.status.success());
    let uri = if for_user {
        "ms-settings:defaultapps?registeredAppUser=Jotsy"
    } else {
        "ms-settings:defaultapps?registeredAppMachine=Jotsy"
    };
    // Through the shell, as a link: Explorer given this URI opens Documents instead.
    std::process::Command::new("rundll32")
        .arg("url.dll,FileProtocolHandler")
        .arg(uri)
        .spawn()
        .map(|_| ())
        .map_err(err)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_only_what_was_added() {
        let file = std::env::temp_dir().join(format!("jotsy-appended-{}.log", std::process::id()));
        let look = |bytes: &[u8], from: u64, tail: &str| {
            fs::write(&file, bytes).unwrap();
            appended(&file, from, tail).unwrap().map(|a| (a.text, a.size))
        };
        let got = |text: &str, size| Some((text.to_string(), size));
        assert_eq!(look(b"one\r\ntwo\r\n", 5, "one\n"), got("two\n", 10));
        assert_eq!(look(b"one\n", 4, "one\n"), got("", 4));
        assert_eq!(look("їжак\nїж".as_bytes(), 9, "жак\n"), got("їж", 13));
        // Half a line break and half a letter wait.
        assert_eq!(look(b"one\ntwo\r", 4, "one\n"), got("two", 7));
        assert_eq!(look(b"one\n\xd1", 4, "one\n"), got("", 4));
        // Started over, shorter, cut inside a line break, or not UTF-8.
        assert_eq!(look(b"new\ntwo\n", 4, "one\n"), None);
        assert_eq!(look(b"on", 4, "one\n"), None);
        assert_eq!(look(b"one\r\ntwo", 4, "one\n"), None);
        assert_eq!(look(b"one\n\xff\xfe two", 4, "one\n"), None);
        fs::remove_file(&file).unwrap();
    }

    #[test]
    fn saves_a_file_that_is_being_read() {
        let file = std::env::temp_dir().join(format!("jotsy-being-read-{}.txt", std::process::id()));
        fs::write(&file, "old").unwrap();
        let reader = fs::File::open(&file).unwrap();
        write_whole(&file, b"new".to_vec()).unwrap();
        drop(reader);
        assert_eq!(fs::read(&file).unwrap(), b"new");
        fs::remove_file(&file).unwrap();
    }

    #[test]
    fn installer_offers_every_type_the_tree_shows() {
        let hooks = include_str!("../windows/hooks.nsh");
        for e in open_extensions() {
            assert!(hooks.contains(&format!("${{DO}} \"{e}\"")), "hooks.nsh lacks {e}");
        }
    }

    #[test]
    fn keeps_recent_files_newest_first_once() {
        let mut list = Vec::new();
        for i in 0..(MAX_RECENT + 5) {
            bump_recent(&mut list, Path::new(&format!("C:/f{i}.txt")));
        }
        assert_eq!(list.len(), MAX_RECENT);
        assert_eq!(list[0], Path::new(&format!("C:/f{}.txt", MAX_RECENT + 4)));
        bump_recent(&mut list, Path::new("C:/f20.txt"));
        assert_eq!(list[0], Path::new("C:/f20.txt"));
        assert_eq!(list.iter().filter(|p| *p == Path::new("C:/f20.txt")).count(), 1);
        assert_eq!(list.len(), MAX_RECENT);
    }

    #[test]
    fn opens_notes_and_code_first() {
        let exts = open_extensions();
        for e in ["md", "txt", "json", "py", "yaml", "log"] {
            assert!(exts.contains(&e), "{e}");
        }
        assert!(!exts.contains(&"exe") && !exts.contains(&"png"));
        assert_eq!(exts.len(), NOTE_EXTENSIONS.len() + CODE_EXTENSIONS.len());
    }

    #[test]
    fn finds_a_root_editorconfig() {
        assert!(declares_root("# top\nroot = true\n[*]\nindent_size = 2\n"));
        assert!(declares_root("Root=TRUE"));
        assert!(!declares_root("[*]\nroot = true\n"));
        assert!(!declares_root("root = false\n"));
    }

    #[test]
    fn names_backups_the_same_every_run() {
        assert_eq!(unsaved_name("ext:C:/a.py"), unsaved_name("ext:C:/a.py"));
        assert_ne!(unsaved_name("ext:C:/a.py"), unsaved_name("ext:C:/b.py"));
        assert_eq!(unsaved_name(""), "cbf29ce484222325.json");
    }
}
