//! "Save to file" for binary responses. The save dialog is opened from here, so the page can
//! only suggest a name: where the bytes go is always what the user picked.

use base64::{engine::general_purpose::STANDARD, Engine as _};
use tauri_plugin_dialog::DialogExt;

/// The suggested name, without any folder part, and never empty.
fn safe_file_name(suggested: &str) -> String {
    let name = suggested.rsplit(['/', '\\']).next().unwrap_or("").trim();
    if name.is_empty() || name == "." || name == ".." {
        "response.bin".to_string()
    } else {
        name.to_string()
    }
}

/// Returns the saved path, or `None` when the user cancelled the dialog.
#[tauri::command]
pub async fn save_body(
    app: tauri::AppHandle,
    file_name: String,
    body_base64: String,
) -> Result<Option<String>, String> {
    let bytes = STANDARD
        .decode(body_base64)
        .map_err(|e| format!("the body is not valid base64: {e}"))?;
    let suggested = safe_file_name(&file_name);

    tauri::async_runtime::spawn_blocking(move || {
        let Some(chosen) = app
            .dialog()
            .file()
            .set_file_name(&suggested)
            .blocking_save_file()
        else {
            return Ok(None);
        };
        let path = chosen.into_path().map_err(|e| e.to_string())?;
        std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
        Ok(Some(path.display().to_string()))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::safe_file_name;

    #[test]
    fn keeps_a_plain_name() {
        assert_eq!(safe_file_name("report 1.pdf"), "report 1.pdf");
    }

    #[test]
    fn drops_any_folder_part() {
        assert_eq!(safe_file_name("../../etc/passwd"), "passwd");
        assert_eq!(safe_file_name(r"C:\Windows\system32\x.dll"), "x.dll");
    }

    #[test]
    fn falls_back_when_nothing_usable_is_left() {
        for bad in ["", "   ", "..", ".", "a/", r"a\"] {
            assert_eq!(safe_file_name(bad), "response.bin", "{bad:?}");
        }
    }
}
