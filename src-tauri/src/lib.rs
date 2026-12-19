mod cache;
mod http;

pub fn run() {
    tauri::Builder::default()
        .manage(http::HttpState::new().expect("the HTTP client could not be built"))
        .invoke_handler(tauri::generate_handler![
            http::http_send,
            cache::spec_cache_get,
            cache::spec_cache_set
        ])
        .run(tauri::generate_context!())
        .expect("error while running Opi");
}
