/// Every command the app exposes. Declaring them switches on Tauri's access control, so the
/// YouTube Music window can be given exactly one of them (`engine_event`) and nothing else.
const COMMANDS: &[&str] = &[
    "engine_event",
    "engine_send",
    "engine_login",
    "engine_logout",
    "engine_show",
    "ui_ready",
    "set_mini",
    "set_close_to_tray",
    "set_tray_labels",
    "get_autostart",
    "set_autostart",
    "notify",
    "quit_app",
    "open_link",
    "windows_accent",
    "fetch_image",
    "themes_list",
    "theme_css",
    "theme_save",
    "theme_delete",
    "themes_open",
    "spicetify_list",
    "app_version",
    "update_check",
    "update_download",
    "update_install",
];

fn main() {
    let manifest = tauri_build::AppManifest::new().commands(COMMANDS);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest)).expect("tauri build failed");
}
