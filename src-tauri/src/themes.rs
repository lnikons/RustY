//! Custom themes: one folder per theme with `color.ini` (same keys as Spicetify) and, optionally, `user.css`.

use serde::Serialize;
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager};

type Scheme = BTreeMap<String, String>;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Theme {
    name: String,
    schemes: Vec<(String, Scheme)>,
    has_css: bool,
}

fn root(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?.join("themes");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// A theme name is a single folder name, never a path.
fn safe(name: &str) -> Result<&str, String> {
    let bad = name.is_empty()
        || name.len() > 80
        || name.starts_with('.')
        || name.ends_with(['.', ' '])
        || name.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])
        || name.contains(char::is_control);
    if bad {
        Err("bad theme name".into())
    } else {
        Ok(name)
    }
}

/// Reads Spicetify's `color.ini`: `[scheme]` sections with `key = RRGGBB`. Anything else is ignored.
pub fn parse_ini(text: &str) -> Vec<(String, Scheme)> {
    let mut out: Vec<(String, Scheme)> = vec![];
    for line in text.trim_start_matches('\u{feff}').lines() {
        let line = line.split(';').next().unwrap_or_default().trim();
        if let Some(name) = line.strip_prefix('[').and_then(|l| l.strip_suffix(']')) {
            out.push((name.trim().to_string(), Scheme::new()));
        } else if let Some((key, value)) = line.split_once('=') {
            let (key, value) = (key.trim().to_lowercase(), value.trim().trim_start_matches('#'));
            let key_ok = !key.is_empty() && key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
            if key_ok && value.len() == 6 && value.bytes().all(|b| b.is_ascii_hexdigit()) {
                if out.is_empty() {
                    out.push(("Default".into(), Scheme::new()));
                }
                out.last_mut().unwrap().1.insert(key.replace('_', "-"), format!("#{}", value.to_lowercase()));
            }
        }
    }
    out.retain(|(_, s)| !s.is_empty());
    out
}

fn scan(dir: &Path) -> Vec<Theme> {
    let mut list: Vec<Theme> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let schemes = parse_ini(&fs::read_to_string(e.path().join("color.ini")).ok()?);
            let name = e.file_name().to_str()?.to_string();
            (!schemes.is_empty()).then(|| Theme { name, schemes, has_css: e.path().join("user.css").is_file() })
        })
        .collect();
    list.sort_by_key(|t| t.name.to_lowercase());
    list
}

#[tauri::command]
pub fn themes_list(app: AppHandle) -> Result<Vec<Theme>, String> {
    Ok(scan(&root(&app)?))
}

#[tauri::command]
pub fn theme_css(app: AppHandle, name: String) -> Result<String, String> {
    fs::read_to_string(root(&app)?.join(safe(&name)?).join("user.css")).map_err(|e| e.to_string())
}

/// Saves an imported theme. The colors must be readable, otherwise nothing is written.
#[tauri::command]
pub fn theme_save(app: AppHandle, name: String, ini: String, css: Option<String>) -> Result<(), String> {
    if parse_ini(&ini).is_empty() {
        return Err("no colors in color.ini".into());
    }
    let dir = root(&app)?.join(safe(&name)?);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    fs::write(dir.join("color.ini"), ini).map_err(|e| e.to_string())?;
    if let Some(css) = css {
        fs::write(dir.join("user.css"), css).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Removes only the two files a theme consists of, then the folder if nothing else is in it.
#[tauri::command]
pub fn theme_delete(app: AppHandle, name: String) -> Result<(), String> {
    let dir = root(&app)?.join(safe(&name)?);
    fs::remove_file(dir.join("color.ini")).map_err(|e| e.to_string())?;
    let _ = fs::remove_file(dir.join("user.css"));
    let _ = fs::remove_dir(dir);
    Ok(())
}

#[tauri::command]
pub fn themes_open(app: AppHandle) -> Result<(), String> {
    open::that(root(&app)?).map_err(|e| e.to_string())
}

#[derive(Serialize)]
pub struct Found {
    name: String,
    ini: String,
}

/// Themes already installed for Spicetify on this computer (colors only: its CSS targets Spotify's page).
#[tauri::command]
pub fn spicetify_list(app: AppHandle) -> Vec<Found> {
    let Ok(dir) = app.path().config_dir() else { return vec![] };
    let dir = dir.join("spicetify").join("Themes");
    scan(&dir).into_iter().filter_map(|t| Some(Found { ini: fs::read_to_string(dir.join(&t.name).join("color.ini")).ok()?, name: t.name })).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_spicetify_colors() {
        let s = parse_ini("[Base]\ntext = FFFFFF ; white\nmain_fg=#1db954\nbad = 12\n\n[Empty]\n[Dark]\nmain = 000000");
        assert_eq!(s.len(), 2);
        assert_eq!(s[0].0, "Base");
        assert_eq!(s[0].1["text"], "#ffffff");
        assert_eq!(s[0].1["main-fg"], "#1db954");
        assert!(!s[0].1.contains_key("bad"));
        assert_eq!(s[1].1["main"], "#000000");
    }

    #[test]
    fn theme_names_cannot_leave_the_folder() {
        for bad in ["", "..", "../x", "a\\b", "c:x", "x.", ".hidden"] {
            assert!(safe(bad).is_err(), "{bad}");
        }
        assert!(safe("Dribbblish Dark").is_ok());
    }
}
