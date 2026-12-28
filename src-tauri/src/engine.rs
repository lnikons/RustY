//! The hidden music.youtube.com window: created once, driven with small JSON messages.

use crate::{kept, system, BROWSER_ARGS};
use serde_json::{json, Value};
use std::sync::atomic::Ordering::Relaxed;
use std::time::Duration;
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const HOME: &str = "https://music.youtube.com/";
const LOGIN: &str = "https://accounts.google.com/ServiceLogin?service=youtube&passive=true&continue=https%3A%2F%2Fwww.youtube.com%2Fsignin%3Faction_handle_signin%3Dtrue%26app%3Ddesktop%26next%3Dhttps%253A%252F%252Fmusic.youtube.com%252F";
const LOGOUT: &str = "https://music.youtube.com/logout";
/// How long the site may take to open before its kept copy is used instead: a weak signal is no better than none.
const PATIENCE: Duration = Duration::from_secs(12);
const RETRY: Duration = Duration::from_secs(5);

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
    #[cfg(windows)]
    serve(app)?;
    watch(app);
    Ok(())
}

/// Opens the music page: the site's own, or the kept copy of it.
fn open(app: &AppHandle, from_copy: bool) {
    let state = app.state::<kept::Kept>();
    state.serving.store(from_copy, Relaxed);
    state.reached.store(false, Relaxed);
    let _ = go(app, HOME, false);
    watch(app);
}

/// Runs `then` on the main thread after `wait`, unless the page has opened or something else was opened since.
fn later(app: &AppHandle, wait: Duration, then: fn(&AppHandle)) {
    let app = app.clone();
    let my = app.state::<kept::Kept>().tries.load(Relaxed);
    std::thread::spawn(move || {
        std::thread::sleep(wait);
        let main = app.clone();
        let _ = app.run_on_main_thread(move || {
            let state = main.state::<kept::Kept>();
            if state.tries.load(Relaxed) == my && !state.reached.load(Relaxed) {
                then(&main);
            }
        });
    });
}

fn watch(app: &AppHandle) {
    let state = app.state::<kept::Kept>();
    state.tries.fetch_add(1, Relaxed);
    if !state.serving.load(Relaxed) && kept::exists(app) {
        later(app, PATIENCE, |app| open(app, true));
    }
}

/// The page could not be opened at all.
fn failed(app: &AppHandle) {
    let state = app.state::<kept::Kept>();
    if state.reached.load(Relaxed) {
        return;
    }
    if !state.serving.load(Relaxed) && kept::exists(app) {
        return open(app, true);
    }
    let _ = app.emit_to("main", "engine", json!({ "kind": "unreachable" }));
    later(app, RETRY, |app| open(app, false));
}

/// Gives the page its kept files when there is no connection, and notices when it can't open.
#[cfg(windows)]
fn serve(app: &AppHandle) -> tauri::Result<()> {
    use webview2_com::Microsoft::Web::WebView2::Win32::*;
    use webview2_com::{take_pwstr, NavigationCompletedEventHandler, WebResourceRequestedEventHandler};
    use windows::core::{HSTRING, PWSTR};
    use windows::Win32::UI::Shell::SHCreateMemStream;

    let app = app.clone();
    let Some(w) = app.get_webview_window("engine") else { return Ok(()) };
    w.with_webview(move |view| {
        let run = || -> windows::core::Result<()> {
            unsafe {
                let env = view.environment();
                let core = view.controller().CoreWebView2()?;
                for filter in [HOME.to_string(), format!("{HOME}s/*")] {
                    core.AddWebResourceRequestedFilter(&HSTRING::from(filter), COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL)?;
                }
                let mut token = 0;
                let files = app.clone();
                core.add_WebResourceRequested(
                    &WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
                        let Some(args) = args else { return Ok(()) };
                        let mut url = PWSTR::null();
                        args.Request()?.Uri(&mut url)?;
                        let Some((kind, data)) = kept::file(&files, &take_pwstr(url)) else { return Ok(()) };
                        let body = SHCreateMemStream(Some(&data));
                        let head = HSTRING::from(format!("Content-Type: {kind}; charset=utf-8"));
                        args.SetResponse(&env.CreateWebResourceResponse(body.as_ref(), 200, &HSTRING::from("OK"), &head)?)
                    })),
                    &mut token,
                )?;
                core.add_NavigationCompleted(
                    &NavigationCompletedEventHandler::create(Box::new(move |view, args| {
                        let (Some(view), Some(args)) = (view, args) else { return Ok(()) };
                        let (mut fine, mut why, mut url) = (Default::default(), COREWEBVIEW2_WEB_ERROR_STATUS_UNKNOWN, PWSTR::null());
                        args.IsSuccess(&mut fine)?;
                        args.WebErrorStatus(&mut why)?;
                        view.Source(&mut url)?;
                        // Canceled: another page was opened in the meantime.
                        if !fine.as_bool() && why != COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED && take_pwstr(url) == HOME {
                            failed(&app);
                        }
                        Ok(())
                    })),
                    &mut token,
                )
            }
        };
        if let Err(e) = run() {
            eprintln!("kept page: {e}");
        }
    })
}

fn window(app: &AppHandle) -> Result<WebviewWindow, String> {
    app.get_webview_window("engine").ok_or_else(|| "engine window is missing".into())
}

pub fn hide(app: &AppHandle) {
    if let Ok(w) = window(app) {
        let _ = w.hide();
        // Closed half-way through sign-in: go back to the music page so playback keeps working.
        if w.url().is_ok_and(|u| u.host_str() != Some("music.youtube.com")) {
            open(app, false);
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

/// Another page than the music one is about to open: nothing should interrupt it.
fn leave(app: &AppHandle) {
    let state = app.state::<kept::Kept>();
    state.serving.store(false, Relaxed);
    state.reached.store(true, Relaxed);
    state.tries.fetch_add(1, Relaxed);
}

/// Called by the engine page (the only command it may use).
#[tauri::command]
pub fn engine_event(app: AppHandle, webview: WebviewWindow, kind: String, payload: Value) -> Result<(), String> {
    if webview.label() != "engine" {
        return Ok(());
    }
    match kind.as_str() {
        "keep" => {
            let part = serde_json::from_value(payload).map_err(|e| e.to_string())?;
            return kept::save(&app, part).map_err(|e| e.to_string());
        }
        "unkeep" => {
            kept::forget(&app);
            return Ok(());
        }
        "fresh" => {
            open(&app, false);
            return Ok(());
        }
        // Google wants a cookie choice first: that is the user's decision, so show the page.
        "consent" => {
            app.state::<kept::Kept>().reached.store(true, Relaxed);
            let _ = webview.show();
            let _ = webview.set_focus();
        }
        "ready" => {
            app.state::<kept::Kept>().reached.store(true, Relaxed);
            let _ = webview.hide();
        }
        _ => {}
    }
    let _ = app.emit_to("main", "engine", json!({ "kind": kind, "payload": payload }));
    Ok(())
}

/// Sends a message to the engine page. The JSON is passed as data to one fixed function.
#[tauri::command]
pub fn engine_send(app: AppHandle, msg: Value) -> Result<(), String> {
    window(&app)?.eval(format!("window.__rusty && window.__rusty({msg})")).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn engine_login(app: AppHandle) -> Result<(), String> {
    leave(&app);
    go(&app, LOGIN, true)
}

#[tauri::command]
pub fn engine_logout(app: AppHandle) -> Result<(), String> {
    // The copy belongs to the account that is leaving.
    kept::forget(&app);
    leave(&app);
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
