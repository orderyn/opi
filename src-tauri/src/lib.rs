mod cache;
mod http;
mod save;
mod tokens;
mod upload;
mod workspace;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(http::HttpState::new().expect("the HTTP client could not be built"))
        .manage(upload::UploadGrants::default())
        .invoke_handler(tauri::generate_handler![
            http::http_send,
            upload::upload_pick,
            cache::spec_cache_get,
            cache::spec_cache_set,
            save::save_body,
            tokens::tokens_get,
            tokens::tokens_set,
            tokens::tokens_clear,
            workspace::workspace_info,
            workspace::workspace_choose,
            workspace::workspace_reset,
            workspace::saved_list,
            workspace::saved_write,
            workspace::saved_delete,
            workspace::app_data_read,
            workspace::app_data_write
        ])
        .run(tauri::generate_context!())
        .expect("error while running Opi");
}
