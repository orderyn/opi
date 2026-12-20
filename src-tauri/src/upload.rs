//! Files for multipart bodies. The page never names a file on its own: the file dialog is opened from
//! here, and only a path the user picked in it (this session) can be sent. A compromised page therefore
//! cannot make Opi read and upload an arbitrary file.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tauri_plugin_dialog::DialogExt;

/// A file bigger than this is refused: the whole file is read into memory to build the request.
pub const MAX_UPLOAD_BYTES: u64 = 200 * 1024 * 1024;

#[derive(Default)]
pub struct UploadGrants(Mutex<HashSet<PathBuf>>);

fn key(path: &Path) -> PathBuf {
    std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

impl UploadGrants {
    fn set(&self) -> std::sync::MutexGuard<'_, HashSet<PathBuf>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn grant(&self, path: &Path) {
        self.set().insert(key(path));
    }

    pub fn allows(&self, path: &Path) -> bool {
        self.set().contains(&key(path))
    }
}

/// Whether a file the user picked can be sent, and why not when it cannot.
pub fn check_granted(grants: &UploadGrants, path: &Path) -> Result<(), String> {
    if !grants.allows(path) {
        return Err(format!(
            "“{}” was not chosen in this session: choose the file again",
            display_name(path)
        ));
    }
    let meta = std::fs::metadata(path)
        .map_err(|e| format!("“{}” cannot be read: {e}", display_name(path)))?;
    if !meta.is_file() {
        return Err(format!("“{}” is not a file", display_name(path)));
    }
    if meta.len() > MAX_UPLOAD_BYTES {
        return Err(format!(
            "“{}” is {} MB; Opi sends files up to {} MB",
            display_name(path),
            meta.len() / (1024 * 1024),
            MAX_UPLOAD_BYTES / (1024 * 1024)
        ));
    }
    Ok(())
}

#[cfg(test)]
fn read_granted(grants: &UploadGrants, path: &Path) -> Result<Vec<u8>, String> {
    check_granted(grants, path)?;
    std::fs::read(path).map_err(|e| format!("“{}” cannot be read: {e}", display_name(path)))
}

pub fn display_name(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.display().to_string())
}

/// The content type of a file part when the spec gives none.
pub fn guess_content_type(file_name: &str) -> &'static str {
    let extension = file_name
        .rsplit_once('.')
        .map(|(_, e)| e.to_ascii_lowercase())
        .unwrap_or_default();
    match extension.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "pdf" => "application/pdf",
        "txt" | "log" | "md" => "text/plain",
        "csv" => "text/csv",
        "json" => "application/json",
        "xml" => "application/xml",
        "zip" => "application/zip",
        _ => "application/octet-stream",
    }
}

#[derive(Debug, Serialize)]
pub struct PickedFile {
    pub path: String,
    pub name: String,
    pub size: u64,
}

/// Opens the file dialog and allows the chosen files to be sent. An empty list means the user cancelled.
#[tauri::command]
pub async fn upload_pick(
    app: tauri::AppHandle,
    grants: tauri::State<'_, UploadGrants>,
) -> Result<Vec<PickedFile>, String> {
    let chosen =
        tauri::async_runtime::spawn_blocking(move || app.dialog().file().blocking_pick_files())
            .await
            .map_err(|e| e.to_string())?;

    let mut picked = Vec::new();
    for file in chosen.unwrap_or_default() {
        let path = file.into_path().map_err(|e| e.to_string())?;
        let Ok(meta) = std::fs::metadata(&path) else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        grants.grant(&path);
        picked.push(PickedFile {
            name: display_name(&path),
            path: path.display().to_string(),
            size: meta.len(),
        });
    }
    Ok(picked)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_file(name: &str, content: &[u8]) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("opi-upload-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(name);
        std::fs::write(&path, content).unwrap();
        path
    }

    #[test]
    fn a_file_that_was_not_picked_is_refused() {
        let path = temp_file("secret.txt", b"x");
        let error = read_granted(&UploadGrants::default(), &path).unwrap_err();
        assert!(error.contains("choose the file again"), "{error}");
    }

    #[test]
    fn a_picked_file_is_read() {
        let path = temp_file("report.pdf", b"%PDF-1");
        let grants = UploadGrants::default();
        grants.grant(&path);
        assert_eq!(read_granted(&grants, &path).unwrap(), b"%PDF-1");
    }

    #[test]
    fn a_path_that_leads_to_a_picked_file_by_another_spelling_is_allowed_but_others_are_not() {
        let path = temp_file("a.txt", b"a");
        let other = temp_file("b.txt", b"b");
        let grants = UploadGrants::default();
        grants.grant(&path);
        let dotted = path.parent().unwrap().join(".").join("a.txt");
        assert!(grants.allows(&dotted));
        assert!(!grants.allows(&other));
    }

    #[test]
    fn a_folder_is_not_a_file() {
        let dir = std::env::temp_dir();
        let grants = UploadGrants::default();
        grants.grant(&dir);
        assert!(read_granted(&grants, &dir)
            .unwrap_err()
            .contains("not a file"));
    }

    #[test]
    fn guesses_a_content_type_from_the_extension() {
        assert_eq!(guess_content_type("photo.JPG"), "image/jpeg");
        assert_eq!(guess_content_type("a.pdf"), "application/pdf");
        assert_eq!(
            guess_content_type("noextension"),
            "application/octet-stream"
        );
        assert_eq!(guess_content_type("a.unknown"), "application/octet-stream");
    }
}
