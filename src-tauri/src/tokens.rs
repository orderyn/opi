//! Secrets in the operating system's keychain (Windows Credential Manager, macOS Keychain, Linux Secret
//! Service): the refresh token of a login, a pasted token or API key, a basic-auth password. One entry per
//! auth profile of an environment. Access tokens never come here: they live in memory only.

use keyring::Entry;

const SERVICE: &str = "opi";

fn plain_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// `{environmentId}:{profileId}`, the keychain account name. Both parts are checked so the page cannot
/// reach entries that are not Opi's.
fn account(env: &str, profile: &str) -> Result<String, String> {
    if !plain_id(env) {
        return Err(format!("'{env}' is not a valid environment id"));
    }
    if !plain_id(profile) {
        return Err(format!("'{profile}' is not a valid profile id"));
    }
    Ok(format!("{env}:{profile}"))
}

fn entry(env: &str, profile: &str) -> Result<Entry, String> {
    Entry::new(SERVICE, &account(env, profile)?).map_err(|e| e.to_string())
}

fn get(env: &str, profile: &str) -> Result<Option<String>, String> {
    match entry(env, profile)?.get_password() {
        Ok(secret) => Ok(Some(secret)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

fn set(env: &str, profile: &str, secret: &str) -> Result<(), String> {
    entry(env, profile)?
        .set_password(secret)
        .map_err(|e| e.to_string())
}

/// Clearing what is not there is not an error.
fn clear(env: &str, profile: &str) -> Result<(), String> {
    match entry(env, profile)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| e.to_string())?
}

/// The stored secret, or `None` when there is none.
#[tauri::command]
pub async fn tokens_get(env: String, profile: String) -> Result<Option<String>, String> {
    blocking(move || get(&env, &profile)).await
}

#[tauri::command]
pub async fn tokens_set(env: String, profile: String, secret: String) -> Result<(), String> {
    blocking(move || set(&env, &profile, &secret)).await
}

#[tauri::command]
pub async fn tokens_clear(env: String, profile: String) -> Result<(), String> {
    blocking(move || clear(&env, &profile)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn account_joins_environment_and_profile() {
        assert_eq!(account("local", "user").unwrap(), "local:user");
        assert_eq!(account("my-env_2", "api-key").unwrap(), "my-env_2:api-key");
    }

    #[test]
    fn account_rejects_anything_else() {
        assert!(account("", "user").is_err());
        assert!(account("a:b", "user").is_err());
        assert!(account("local", "").is_err());
        assert!(account("local", "a:b").is_err());
        assert!(account("local", "../x").is_err());
        assert!(account("local", &"x".repeat(65)).is_err());
    }

    /// Touches the real keychain, so it only runs on request: `cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn round_trip_through_the_real_keychain() {
        let env = "opi-test-env";
        clear(env, "user").unwrap();
        assert_eq!(get(env, "user").unwrap(), None);

        set(env, "user", "refresh-1").unwrap();
        assert_eq!(get(env, "user").unwrap().as_deref(), Some("refresh-1"));

        set(env, "user", "refresh-2").unwrap();
        assert_eq!(get(env, "user").unwrap().as_deref(), Some("refresh-2"));
        assert_eq!(get(env, "api-key").unwrap(), None);

        clear(env, "user").unwrap();
        assert_eq!(get(env, "user").unwrap(), None);
        clear(env, "user").unwrap();
    }
}
