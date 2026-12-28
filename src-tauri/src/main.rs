//! RustY: a desktop client for YouTube Music.
//!
//! Two webviews: `main` shows our own interface, `engine` is a normally hidden window with the
//! official music.youtube.com page. The engine plays the music and makes the data requests with the
//! user's own session, so the app never sees a password, cookie or token.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod engine;
mod kept;
mod system;
mod themes;
mod update;

use tauri::webview::NewWindowResponse;
use tauri::{LogicalSize, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

/// Both windows share one browser process, so these must be identical for both.
/// Tauri also turns SmartScreen off by default; we leave it on, because people sign in to Google here.
/// The rest keeps music going while windows are hidden.
pub const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI \
    --autoplay-policy=no-user-gesture-required --disable-background-timer-throttling \
    --disable-renderer-backgrounding --disable-backgrounding-occluded-windows";

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| system::show_main(app)))
        .plugin(tauri_plugin_autostart::init(Default::default(), Some(vec!["--minimized"])))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(system::Shared::default())
        .manage(update::Pending::default())
        .manage(kept::Kept::default())
        .setup(|app| {
            let handle = app.handle();
            WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("RustY")
                .inner_size(1280.0, 800.0)
                .min_inner_size(960.0, 620.0)
                .center()
                .decorations(false)
                .disable_drag_drop_handler()
                .shadow(true)
                .visible(false)
                .additional_browser_args(BROWSER_ARGS)
                .on_navigation(|url| url.host_str() == Some("tauri.localhost") || url.scheme() == "tauri")
                .on_new_window(|_, _| NewWindowResponse::Deny)
                .on_download(|_, _| false)
                .build()?;
            engine::create(handle)?;
            system::setup_tray(handle)?;
            system::watch_accent(handle);
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                match window.label() {
                    "engine" => {
                        api.prevent_close();
                        engine::hide(window.app_handle());
                    }
                    _ if window.state::<system::Shared>().close_to_tray() => {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                    _ => window.app_handle().exit(0),
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            engine::engine_event,
            engine::engine_send,
            engine::engine_login,
            engine::engine_logout,
            engine::engine_show,
            system::ui_ready,
            set_mini,
            system::set_close_to_tray,
            system::set_tray_labels,
            system::get_autostart,
            system::set_autostart,
            system::notify,
            system::quit_app,
            system::open_link,
            system::windows_accent,
            system::fetch_image,
            themes::themes_list,
            themes::theme_css,
            themes::theme_save,
            themes::theme_delete,
            themes::themes_open,
            themes::spicetify_list,
            update::app_version,
            update::update_check,
            update::update_download,
            update::update_install,
        ])
        .run(tauri::generate_context!())
        .expect("RustY failed to start");
}

/// Switches the main window between the full layout and the small always-on-top player.
#[tauri::command]
fn set_mini(app: tauri::AppHandle, state: tauri::State<'_, system::Shared>, on: bool) -> Result<(), String> {
    let w = app.get_webview_window("main").ok_or("no window")?;
    let run = || -> tauri::Result<()> {
        if on {
            let was_max = w.is_maximized()?;
            if was_max {
                w.unmaximize()?;
            }
            let size = w.inner_size()?.to_logical::<f64>(w.scale_factor()?);
            state.remember_size(size, was_max);
            w.set_min_size(Some(LogicalSize::new(420.0, 156.0)))?;
            w.set_size(LogicalSize::new(420.0, 156.0))?;
            w.set_resizable(false)?;
            w.set_always_on_top(true)?;
        } else {
            let (size, was_max) = state.saved_size();
            w.set_always_on_top(false)?;
            w.set_resizable(true)?;
            w.set_min_size(Some(LogicalSize::new(960.0, 620.0)))?;
            w.set_size(size)?;
            if was_max {
                w.maximize()?;
            }
        }
        Ok(())
    };
    run().map_err(|e| e.to_string())
}
