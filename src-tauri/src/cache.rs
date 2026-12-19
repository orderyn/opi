//! The last good spec of each service, on disk, so Opi starts with something when the services
//! are down. The content is opaque to Rust: the frontend decides what goes in the file.

use std::fs;
use std::path::{Path, PathBuf};

use tauri::Manager;

/// Ids come from environment settings the user can edit, so they are checked before they
/// become part of a path: letters, digits, `-` and `_` only.
fn check_id(kind: &str, id: &str) -> Result<(), String> {
    let valid = !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if valid {
        Ok(())
    } else {
        Err(format!("invalid {kind} id '{id}'"))
    }
}

fn spec_path(base: &Path, env_id: &str, service_id: &str) -> Result<PathBuf, String> {
    check_id("environment", env_id)?;
    check_id("service", service_id)?;
    Ok(base
        .join("specs")
        .join(env_id)
        .join(format!("{service_id}.json")))
}

fn read(base: &Path, env_id: &str, service_id: &str) -> Result<Option<String>, String> {
    let path = spec_path(base, env_id, service_id)?;
    match fs::read_to_string(&path) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// Written to a temp file and renamed, so a crash never leaves a half-written spec behind.
fn write(base: &Path, env_id: &str, service_id: &str, content: &str) -> Result<(), String> {
    let path = spec_path(base, env_id, service_id)?;
    fs::create_dir_all(path.parent().expect("spec_path always has a parent"))
        .map_err(|e| e.to_string())?;
    let temp = path.with_extension("json.tmp");
    fs::write(&temp, content).map_err(|e| e.to_string())?;
    fs::rename(&temp, &path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn spec_cache_get(
    app: tauri::AppHandle,
    env_id: String,
    service_id: String,
) -> Result<Option<String>, String> {
    let base = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    read(&base, &env_id, &service_id)
}

#[tauri::command]
pub fn spec_cache_set(
    app: tauri::AppHandle,
    env_id: String,
    service_id: String,
    content: String,
) -> Result<(), String> {
    let base = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    write(&base, &env_id, &service_id, &content)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_base(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("opi-cache-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn a_missing_entry_is_none_not_an_error() {
        let base = temp_base("missing");
        assert_eq!(read(&base, "local", "auth"), Ok(None));
    }

    #[test]
    fn what_is_written_is_read_back_and_overwritten() {
        let base = temp_base("roundtrip");

        write(&base, "local", "auth", "{\"v\":1}").unwrap();
        assert_eq!(
            read(&base, "local", "auth"),
            Ok(Some("{\"v\":1}".to_string()))
        );

        write(&base, "local", "auth", "{\"v\":2}").unwrap();
        assert_eq!(
            read(&base, "local", "auth"),
            Ok(Some("{\"v\":2}".to_string()))
        );
        assert!(!spec_path(&base, "local", "auth")
            .unwrap()
            .with_extension("json.tmp")
            .exists());

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn environments_and_services_do_not_share_files() {
        let base = temp_base("separate");
        write(&base, "local", "auth", "a").unwrap();
        write(&base, "vps", "auth", "b").unwrap();
        write(&base, "local", "product", "c").unwrap();

        assert_eq!(read(&base, "local", "auth"), Ok(Some("a".into())));
        assert_eq!(read(&base, "vps", "auth"), Ok(Some("b".into())));
        assert_eq!(read(&base, "local", "product"), Ok(Some("c".into())));

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn ids_that_could_leave_the_cache_folder_are_refused() {
        let base = temp_base("unsafe");
        for bad in [
            "",
            "..",
            "../x",
            "a/b",
            r"a\b",
            "a.b",
            "c:",
            &"x".repeat(65),
        ] {
            assert!(spec_path(&base, bad, "auth").is_err(), "env '{bad}'");
            assert!(spec_path(&base, "local", bad).is_err(), "service '{bad}'");
        }
        assert!(spec_path(&base, "local-2", "inventory_service").is_ok());
    }
}
