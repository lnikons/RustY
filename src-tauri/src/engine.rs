//! The hidden music.youtube.com window: created once, driven with small JSON messages.

use crate::{system, BROWSER_ARGS};
use serde_json::{json, Value};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const HOME: &str = "https://music.youtube.com/";
const LOGIN: &str = "https://accounts.google.com/ServiceLogin?service=youtube&passive=true&continue=https%3A%2F%2Fwww.youtube.com%2Fsignin%3Faction_handle_signin%3Dtrue%26app%3Ddesktop%26next%3Dhttps%253A%252F%252Fmusic.youtube.com%252F";
const LOGOUT: &str = "https://music.youtube.com/logout";

/// Only Google and YouTube pages may load here (sign-in goes through several of them).
fn allowed(url: &Url) -> bool {
    let Some(host) = url.host_str() else { return url.scheme() == "about" };
    let google_accounts = host.strip_prefix("accounts.google.").is_some_and(|tld| {
        // Google's country sites: google.de, google.co.uk, google.com.ua. Other endings may belong to anyone.
        let country = tld.strip_prefix("co.").or(tld.strip_prefix("com.")).unwrap_or(tld);
        country.len() == 2 && country.bytes().all(|b| b.is_ascii_lowercase())
    });
    url.scheme() == "https" && (google_accounts || ["youtube.com", "google.com"].iter().any(|d| host == *d || host.ends_with(&format!(".{d}"))))
}

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    WebviewWindowBuilder::new(app, "engine", WebviewUrl::External(HOME.parse().expect("valid url")))
        .title("YouTube Music")
        .inner_size(980.0, 720.0)
        .center()
        .visible(false)
        .skip_taskbar(false)
        .additional_browser_args(BROWSER_ARGS)
        .initialization_script(include_str!("engine.js"))
        .on_navigation(allowed)
        // The page has no reason to open windows or put files on the disk.
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_download(|_, _| false)
        .build()?;
    Ok(())
}

fn window(app: &AppHandle) -> Result<WebviewWindow, String> {
    app.get_webview_window("engine").ok_or_else(|| "engine window is missing".into())
}

pub fn hide(app: &AppHandle) {
    if let Ok(w) = window(app) {
        let _ = w.hide();
        // Closed half-way through sign-in: go back to the music page so playback keeps working.
        if w.url().is_ok_and(|u| u.host_str() != Some("music.youtube.com")) {
            let _ = w.navigate(HOME.parse().expect("valid url"));
        }
    }
    let _ = app.emit_to("main", "engine", json!({ "kind": "window-closed" }));
}

fn go(app: &AppHandle, url: &str, show: bool) -> Result<(), String> {
    let w = window(app)?;
    w.navigate(url.parse().map_err(|_| "bad url")?).map_err(|e| e.to_string())?;
    if show {
        let _ = w.show();
        let _ = w.set_focus();
    }
    Ok(())
}

/// Called by the engine page (the only command it may use).
#[tauri::command]
pub fn engine_event(app: AppHandle, webview: WebviewWindow, kind: String, payload: Value) {
    if webview.label() != "engine" {
        return;
    }
    match kind.as_str() {
        // Google wants a cookie choice first: that is the user's decision, so show the page.
        "consent" => {
            let _ = webview.show();
            let _ = webview.set_focus();
        }
        "ready" => {
            let _ = webview.hide();
        }
        _ => {}
    }
    let _ = app.emit_to("main", "engine", json!({ "kind": kind, "payload": payload }));
}

/// Sends a message to the engine page. The JSON is passed as data to one fixed function.
#[tauri::command]
pub fn engine_send(app: AppHandle, msg: Value) -> Result<(), String> {
    window(&app)?.eval(format!("window.__rusty && window.__rusty({msg})")).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn engine_login(app: AppHandle) -> Result<(), String> {
    go(&app, LOGIN, true)
}

#[tauri::command]
pub fn engine_logout(app: AppHandle) -> Result<(), String> {
    go(&app, LOGOUT, false)
}

/// Shows the original page, for the rare case something there needs attention.
#[tauri::command]
pub fn engine_show(app: AppHandle) -> Result<(), String> {
    let w = window(&app)?;
    w.show().and_then(|_| w.set_focus()).map_err(|e| e.to_string())?;
    let _ = system::center(&w);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::allowed;

    #[test]
    fn only_google_and_youtube_load_in_the_engine() {
        for ok in [
            "https://music.youtube.com/",
            "https://accounts.google.com/x",
            "https://accounts.google.com.ua/x",
            "https://accounts.google.de/x",
            "https://accounts.google.co.uk/x",
            "https://consent.youtube.com/m",
        ] {
            assert!(allowed(&ok.parse().unwrap()), "{ok}");
        }
        for bad in [
            "https://evil.com/",
            "http://music.youtube.com/",
            "https://notyoutube.com/",
            "https://accounts.google.evil.com/",
            "https://accounts.google.xyz/",
            "https://accounts.google.ab.cd/",
            "https://music.youtube.com@evil.com/",
            "file:///c:/x",
        ] {
            assert!(!allowed(&bad.parse().unwrap()), "{bad}");
        }
    }
}
