mod filedrop;
mod vault;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(filedrop::init())
        .manage(vault::VaultState::new())
        .invoke_handler(tauri::generate_handler![
            vault::vault_info,
            vault::list_tree,
            vault::read_note,
            vault::write_note,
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
        ])
        .run(tauri::generate_context!())
        .expect("error while running Jotsy");
}
