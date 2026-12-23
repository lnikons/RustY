//! Windows integration: tray, close-to-tray, autostart, notifications, accent color.

use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex,
};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, LogicalSize, Manager, State, WebviewWindow};
use tauri_plugin_autostart::ManagerExt as _;
use tauri_plugin_notification::NotificationExt as _;

const REPO: &str = "https://github.com/lnikons/RustY";

#[derive(Default)]
pub struct Shared {
    close_to_tray: AtomicBool,
    size: Mutex<Option<(LogicalSize<f64>, bool)>>,
    tray: Mutex<Vec<MenuItem<tauri::Wry>>>,
}

impl Shared {
    pub fn close_to_tray(&self) -> bool {
        self.close_to_tray.load(Ordering::Relaxed)
    }
    pub fn remember_size(&self, size: LogicalSize<f64>, maximized: bool) {
        *self.size.lock().unwrap() = Some((size, maximized));
    }
    pub fn saved_size(&self) -> (LogicalSize<f64>, bool) {
        self.size.lock().unwrap().unwrap_or((LogicalSize::new(1280.0, 800.0), false))
    }
}

pub fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

pub fn center(w: &WebviewWindow) -> tauri::Result<()> {
    w.center()
}

/// The interface is painted: show the window (unless Windows started us into the tray).
#[tauri::command]
pub fn ui_ready(app: AppHandle) {
    if !std::env::args().any(|a| a == "--minimized") {
        show_main(&app);
    }
}

pub fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let item = |id: &str, text: &str| MenuItem::with_id(app, id, text, true, None::<&str>);
    let items = vec![item("show", "Open RustY")?, item("toggle", "Play / Pause")?, item("prev", "Previous")?, item("next", "Next")?, item("quit", "Quit")?];
    let menu = Menu::with_items(
        app,
        &[&items[0], &PredefinedMenuItem::separator(app)?, &items[1], &items[2], &items[3], &PredefinedMenuItem::separator(app)?, &items[4]],
    )?;
    *app.state::<Shared>().tray.lock().unwrap() = items;
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("RustY")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_main(app),
            "quit" => app.exit(0),
            id => {
                let _ = app.emit_to("main", "command", id);
            }
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

#[tauri::command]
pub fn set_tray_labels(state: State<'_, Shared>, labels: Vec<String>) {
    for (item, label) in state.tray.lock().unwrap().iter().zip(labels) {
        let _ = item.set_text(label);
    }
}

#[tauri::command]
pub fn set_close_to_tray(state: State<'_, Shared>, on: bool) {
    state.close_to_tray.store(on, Ordering::Relaxed);
}

#[tauri::command]
pub fn get_autostart(app: AppHandle) -> bool {
    app.autolaunch().is_enabled().unwrap_or(false)
}

#[tauri::command]
pub fn set_autostart(app: AppHandle, on: bool) -> Result<(), String> {
    let m = app.autolaunch();
    if on { m.enable() } else { m.disable() }.map_err(|e| e.to_string())
}

#[tauri::command]
pub fn notify(app: AppHandle, title: String, body: String) {
    let _ = app.notification().builder().title(title).body(body).show();
}

#[tauri::command]
pub fn quit_app(app: AppHandle) {
    app.exit(0);
}

/// Opens a page in the default browser. Only our repository and YouTube Music are allowed.
#[tauri::command]
pub fn open_link(url: String) -> Result<(), String> {
    let ok = url == REPO || url.starts_with(&format!("{REPO}/")) || url.starts_with("https://music.youtube.com/");
    if !ok || url.contains(char::is_whitespace) {
        return Err("link is not allowed".into());
    }
    open::that(url).map_err(|e| e.to_string())
}

fn image_host_allowed(url: &tauri::Url) -> bool {
    let host = url.host_str().unwrap_or_default();
    url.scheme() == "https" && (host == "i.ytimg.com" || host.ends_with(".googleusercontent.com") || host.ends_with(".ggpht.com"))
}

/// Cover bytes for reading colors (a canvas can't read pixels of images from another site).
#[tauri::command]
pub async fn fetch_image(url: String) -> Result<tauri::ipc::Response, String> {
    let url: tauri::Url = url.parse().map_err(|_| "bad url")?;
    if !image_host_allowed(&url) {
        return Err("host is not allowed".into());
    }
    let r = reqwest::get(url).await.and_then(|r| r.error_for_status()).map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(r.bytes().await.map_err(|e| e.to_string())?.to_vec()))
}

#[cfg(windows)]
fn read_accent(s: &windows::UI::ViewManagement::UISettings) -> Option<String> {
    let c = s.GetColorValue(windows::UI::ViewManagement::UIColorType::Accent).ok()?;
    Some(format!("#{:02x}{:02x}{:02x}", c.R, c.G, c.B))
}

#[tauri::command]
pub fn windows_accent() -> Option<String> {
    #[cfg(windows)]
    return windows::UI::ViewManagement::UISettings::new().ok().and_then(|s| read_accent(&s));
    #[cfg(not(windows))]
    None
}

/// Tells the interface when the user changes the accent color in Windows.
pub fn watch_accent(app: &AppHandle) {
    #[cfg(windows)]
    {
        use windows::{Foundation::TypedEventHandler, UI::ViewManagement::UISettings};
        let Ok(settings) = UISettings::new() else { return };
        let app = app.clone();
        let _ = settings.ColorValuesChanged(&TypedEventHandler::new(move |s: windows::core::Ref<UISettings>, _| {
            if let Some(color) = s.as_ref().and_then(read_accent) {
                let _ = app.emit_to("main", "accent", color);
            }
            Ok(())
        }));
        // The subscription lives as long as the object does: keep it for the whole run.
        std::mem::forget(settings);
    }
    #[cfg(not(windows))]
    let _ = app;
}

#[cfg(test)]
mod tests {
    use super::image_host_allowed;

    #[test]
    fn images_come_only_from_google_hosts() {
        assert!(image_host_allowed(&"https://lh3.googleusercontent.com/a".parse().unwrap()));
        assert!(image_host_allowed(&"https://i.ytimg.com/vi/x/hq.jpg".parse().unwrap()));
        assert!(!image_host_allowed(&"http://lh3.googleusercontent.com/a".parse().unwrap()));
        assert!(!image_host_allowed(&"https://127.0.0.1/".parse().unwrap()));
        assert!(!image_host_allowed(&"https://evilgoogleusercontent.com/".parse().unwrap()));
    }
}
