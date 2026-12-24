mod filedrop;
mod textfile;
mod vault;

use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager, WebviewWindowBuilder};

/// Jotsy was started again while it runs, usually by opening a file in Explorer: the running one
/// takes the file and comes to the front.
fn on_second_start(app: &AppHandle, args: Vec<String>, cwd: String) {
    if let Err(e) = vault::queue_launched(app, args.into_iter().skip(1).map(PathBuf::from), Path::new(&cwd)) {
        eprintln!("{e}");
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.set_focus();
        let _ = window.emit("files-launched", ());
        return;
    }
    // Only note windows are left: the main one comes back and picks the files up as it starts.
    // Off this thread, which the new window needs to be free.
    let app = app.clone();
    std::thread::spawn(move || {
        if let Some(config) = app.config().app.windows.first() {
            if let Err(e) = WebviewWindowBuilder::from_config(&app, config).and_then(|b| b.build()) {
                eprintln!("{e}");
            }
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Must come first, so a second start ends before anything else runs.
        .plugin(tauri_plugin_single_instance::init(on_second_start))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        // Installs only files signed with the key whose public half is in tauri.conf.json.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(filedrop::init())
        .manage(vault::VaultState::new())
        .setup(|app| {
            let cwd = std::env::current_dir().unwrap_or_default();
            let files = std::env::args_os().skip(1).map(PathBuf::from);
            if let Err(e) = vault::queue_launched(app.handle(), files, &cwd) {
                eprintln!("{e}");
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            vault::vault_info,
            vault::list_tree,
            vault::read_note,
            vault::read_more,
            vault::read_appended,
            vault::write_note,
            vault::file_format,
            vault::set_file_format,
            vault::preview_encodings,
            vault::reopen_with_encoding,
            vault::keep_unsaved,
            vault::unsaved_files,
            vault::editorconfig_files,
            vault::create_note,
            vault::create_folder,
            vault::rename_entry,
            vault::copy_entry,
            vault::move_entry,
            vault::delete_entry,
            vault::absolute_path,
            vault::reveal_in_explorer,
            vault::pick_open_file,
            vault::pick_save_path,
            vault::copy_to_vault,
            vault::keep_outside,
            vault::take_launched,
            vault::search_notes,
            vault::save_attachment,
            vault::pick_image,
            vault::copy_image,
            vault::clipboard_has_image,
            vault::paste_clipboard_image,
            vault::reveal_attachment,
            vault::unused_attachments,
            vault::trash_attachments,
            vault::open_url,
            vault::open_default_apps,
            vault::file_stamp,
            vault::recent_files,
            vault::open_recent,
            vault::clear_recent,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Jotsy");
}
