//! Updates from GitHub releases. Packages are signed; one with a wrong signature is never installed.

use serde::Serialize;
use tauri::{async_runtime::Mutex, AppHandle, Emitter, State};
use tauri_plugin_updater::{Update, UpdaterExt};

/// The found update and, once downloaded, its verified bytes.
#[derive(Default)]
pub struct Pending(Mutex<Option<(Update, Option<Vec<u8>>)>>);

#[derive(Serialize)]
pub struct Info {
    version: String,
    notes: Option<String>,
}

#[tauri::command]
pub fn app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

#[tauri::command]
pub async fn update_check(app: AppHandle, pending: State<'_, Pending>) -> Result<Option<Info>, String> {
    let found = app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())?;
    let info = found.as_ref().map(|u| Info { version: u.version.clone(), notes: u.body.clone() });
    let mut slot = pending.0.lock().await;
    let same = matches!((&*slot, &found), (Some((old, _)), Some(new)) if old.version == new.version);
    if !same {
        *slot = found.map(|u| (u, None));
    }
    Ok(info)
}

#[tauri::command]
pub async fn update_download(app: AppHandle, pending: State<'_, Pending>) -> Result<(), String> {
    let mut slot = pending.0.lock().await;
    let (update, bytes) = slot.as_mut().ok_or("no update")?;
    if bytes.is_none() {
        let mut done = 0u64;
        let data = update
            .download(
                |chunk, total| {
                    done += chunk as u64;
                    let _ = app.emit_to("main", "update-progress", total.map(|t| done as f64 / t as f64));
                },
                || {},
            )
            .await
            .map_err(|e| e.to_string())?;
        *bytes = Some(data);
    }
    Ok(())
}

/// Starts the installer; it closes the app and opens the new version.
#[tauri::command]
pub async fn update_install(app: AppHandle, pending: State<'_, Pending>) -> Result<(), String> {
    let slot = pending.0.lock().await;
    let Some((update, Some(bytes))) = &*slot else { return Err("update is not downloaded".into()) };
    update.install(bytes).map_err(|e| e.to_string())?;
    app.restart();
}
