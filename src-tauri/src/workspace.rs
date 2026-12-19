//! The workspace folder (saved requests as files the owner can commit to git) and the small files
//! Opi keeps in the app data folder. Rust only moves text: what is in a file is the frontend's
//! business. What Rust does decide is where files may be: saved requests only inside
//! `<workspace>/saved/`, and app data files only by a fixed list of names.

use std::fs;
use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

const SAVED_DIR: &str = "saved";
const SUFFIX: &str = ".opi.yaml";
const MAX_FILES: usize = 2000;
const MAX_FILE_BYTES: u64 = 1_000_000;
const APP_DATA_FILES: [&str; 2] = ["history.json", "environments.json"];

#[derive(Serialize, Deserialize, Default)]
struct Settings {
    workspace: Option<String>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceInfo {
    path: String,
    is_default: bool,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct SavedFile {
    /// Relative to the workspace, with `/` separators, e.g. `saved/product/create.opi.yaml`.
    path: String,
    content: String,
}

fn settings_path(data_dir: &Path) -> PathBuf {
    data_dir.join("settings.json")
}

fn read_settings(data_dir: &Path) -> Settings {
    fs::read_to_string(settings_path(data_dir))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn write_settings(data_dir: &Path, settings: &Settings) -> Result<(), String> {
    fs::create_dir_all(data_dir).map_err(|e| e.to_string())?;
    let text = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    fs::write(settings_path(data_dir), text).map_err(|e| e.to_string())
}

fn default_workspace(data_dir: &Path) -> PathBuf {
    data_dir.join("workspace")
}

fn info(data_dir: &Path) -> WorkspaceInfo {
    match read_settings(data_dir).workspace {
        Some(path) => WorkspaceInfo {
            path,
            is_default: false,
        },
        None => WorkspaceInfo {
            path: default_workspace(data_dir).display().to_string(),
            is_default: true,
        },
    }
}

fn workspace_root(data_dir: &Path) -> PathBuf {
    PathBuf::from(info(data_dir).path)
}

/// A path relative to the workspace that is allowed: `saved/…/name.opi.yaml`, plain names only.
fn check_rel(rel: &str) -> Result<PathBuf, String> {
    let bad = || format!("'{rel}' is not a saved request path");
    if !rel.ends_with(SUFFIX) || rel.contains('\\') {
        return Err(bad());
    }
    let path = Path::new(rel);
    let mut parts = Vec::new();
    for component in path.components() {
        match component {
            Component::Normal(name) => {
                let name = name.to_str().ok_or_else(bad)?;
                let plain = !name.starts_with('.')
                    && name
                        .chars()
                        .all(|c| c.is_alphanumeric() || matches!(c, '.' | '-' | '_' | ' '));
                if !plain {
                    return Err(bad());
                }
                parts.push(name);
            }
            _ => return Err(bad()),
        }
    }
    if parts.len() < 2 || parts[0] != SAVED_DIR {
        return Err(bad());
    }
    Ok(path.to_path_buf())
}

/// The file's real location, refusing anything that would end up outside the workspace
/// (for example through a link inside it).
fn resolve(root: &Path, rel: &str, create_parent: bool) -> Result<PathBuf, String> {
    let target = root.join(check_rel(rel)?);
    let parent = target.parent().expect("a checked path has a parent");
    if create_parent {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    if let (Ok(real_parent), Ok(real_root)) = (parent.canonicalize(), root.canonicalize()) {
        if !real_parent.starts_with(real_root) {
            return Err(format!("'{rel}' leaves the workspace folder"));
        }
    }
    Ok(target)
}

fn collect(dir: &Path, root: &Path, out: &mut Vec<SavedFile>) -> Result<(), String> {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e.to_string()),
    };
    for entry in entries.flatten() {
        let kind = entry.file_type().map_err(|e| e.to_string())?;
        let path = entry.path();
        if kind.is_symlink() {
            continue;
        }
        if kind.is_dir() {
            collect(&path, root, out)?;
        } else if path.to_string_lossy().ends_with(SUFFIX) {
            let too_big = entry
                .metadata()
                .map(|m| m.len() > MAX_FILE_BYTES)
                .unwrap_or(true);
            if too_big || out.len() >= MAX_FILES {
                continue;
            }
            if let Ok(content) = fs::read_to_string(&path) {
                let rel = path
                    .strip_prefix(root)
                    .map_err(|e| e.to_string())?
                    .components()
                    .map(|c| c.as_os_str().to_string_lossy().into_owned())
                    .collect::<Vec<_>>()
                    .join("/");
                out.push(SavedFile { path: rel, content });
            }
        }
    }
    Ok(())
}

fn list(root: &Path) -> Result<Vec<SavedFile>, String> {
    let mut out = Vec::new();
    collect(&root.join(SAVED_DIR), root, &mut out)?;
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

/// Written to a temp file and renamed, so a crash never leaves a half-written file behind.
fn write_atomic(path: &Path, content: &str) -> Result<(), String> {
    let mut temp = path.as_os_str().to_owned();
    temp.push(".tmp");
    let temp = PathBuf::from(temp);
    fs::write(&temp, content).map_err(|e| e.to_string())?;
    fs::rename(&temp, path).map_err(|e| e.to_string())
}

fn data_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

fn app_data_file(data_dir: &Path, name: &str) -> Result<PathBuf, String> {
    if APP_DATA_FILES.contains(&name) {
        Ok(data_dir.join(name))
    } else {
        Err(format!("'{name}' is not an Opi data file"))
    }
}

#[tauri::command]
pub fn workspace_info(app: tauri::AppHandle) -> Result<WorkspaceInfo, String> {
    Ok(info(&data_dir(&app)?))
}

/// Opens the folder dialog; returns the new setting, or `None` when the user cancelled.
#[tauri::command]
pub async fn workspace_choose(app: tauri::AppHandle) -> Result<Option<WorkspaceInfo>, String> {
    let dir = data_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let Some(chosen) = app.dialog().file().blocking_pick_folder() else {
            return Ok(None);
        };
        let path = chosen.into_path().map_err(|e| e.to_string())?;
        write_settings(
            &dir,
            &Settings {
                workspace: Some(path.display().to_string()),
            },
        )?;
        Ok(Some(info(&dir)))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn workspace_reset(app: tauri::AppHandle) -> Result<WorkspaceInfo, String> {
    let dir = data_dir(&app)?;
    write_settings(&dir, &Settings::default())?;
    Ok(info(&dir))
}

#[tauri::command]
pub fn saved_list(app: tauri::AppHandle) -> Result<Vec<SavedFile>, String> {
    list(&workspace_root(&data_dir(&app)?))
}

#[tauri::command]
pub fn saved_write(app: tauri::AppHandle, path: String, content: String) -> Result<(), String> {
    let root = workspace_root(&data_dir(&app)?);
    let target = resolve(&root, &path, true)?;
    write_atomic(&target, &content)
}

#[tauri::command]
pub fn saved_delete(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let root = workspace_root(&data_dir(&app)?);
    match fs::remove_file(resolve(&root, &path, false)?) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub fn app_data_read(app: tauri::AppHandle, name: String) -> Result<Option<String>, String> {
    match fs::read_to_string(app_data_file(&data_dir(&app)?, &name)?) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub fn app_data_write(app: tauri::AppHandle, name: String, content: String) -> Result<(), String> {
    let dir = data_dir(&app)?;
    let path = app_data_file(&dir, &name)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    write_atomic(&path, &content)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("opi-ws-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn only_saved_request_files_under_saved_are_allowed() {
        for ok in [
            "saved/a.opi.yaml",
            "saved/product/create product.opi.yaml",
            "saved/a/b/c_1-2.opi.yaml",
        ] {
            assert!(check_rel(ok).is_ok(), "{ok}");
        }
        for bad in [
            "",
            "a.opi.yaml",
            "saved/a.yaml",
            "saved/.opi.yaml.txt",
            "../saved/a.opi.yaml",
            "saved/../x.opi.yaml",
            "/saved/a.opi.yaml",
            "C:/saved/a.opi.yaml",
            r"saved\a.opi.yaml",
            "saved/.hidden/a.opi.yaml",
            "other/a.opi.yaml",
            "saved/a:b.opi.yaml",
            "saved",
        ] {
            assert!(check_rel(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn the_default_workspace_is_in_app_data_until_one_is_chosen() {
        let dir = temp("default");
        let first = info(&dir);
        assert!(first.is_default);
        assert!(first.path.ends_with("workspace"));

        write_settings(
            &dir,
            &Settings {
                workspace: Some("D:/repo/opi-workspace".into()),
            },
        )
        .unwrap();
        assert_eq!(
            info(&dir),
            WorkspaceInfo {
                path: "D:/repo/opi-workspace".into(),
                is_default: false
            }
        );

        write_settings(&dir, &Settings::default()).unwrap();
        assert!(info(&dir).is_default);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn files_are_written_listed_and_replaced() {
        let root = temp("files");
        assert_eq!(list(&root).unwrap(), vec![]);

        let a = resolve(&root, "saved/product/a.opi.yaml", true).unwrap();
        write_atomic(&a, "name: a").unwrap();
        let b = resolve(&root, "saved/b.opi.yaml", true).unwrap();
        write_atomic(&b, "name: b").unwrap();
        write_atomic(&b, "name: b2").unwrap();
        fs::write(root.join("saved").join("notes.txt"), "ignored").unwrap();

        let listed = list(&root).unwrap();
        assert_eq!(
            listed,
            vec![
                SavedFile {
                    path: "saved/b.opi.yaml".into(),
                    content: "name: b2".into()
                },
                SavedFile {
                    path: "saved/product/a.opi.yaml".into(),
                    content: "name: a".into()
                },
            ]
        );
        assert!(!root.join("saved/b.opi.yaml.tmp").exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn app_data_files_are_a_fixed_list() {
        let dir = temp("appdata");
        assert!(app_data_file(&dir, "history.json").is_ok());
        for bad in ["settings.json", "../x", "history.json/../../x", ""] {
            assert!(app_data_file(&dir, bad).is_err(), "{bad}");
        }
    }
}
