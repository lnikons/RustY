//! A copy of the YouTube Music page's own files. With songs downloaded in it, the page has to open without a connection too,
//! and it can't do that by itself. The copy knows whose account it is, so it lives next to the cookies and goes away with them.

use serde::Deserialize;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering::Relaxed};
use std::{fs, io, path::PathBuf, sync::Mutex};
use tauri::{AppHandle, Manager};

const SITE: &str = "https://music.youtube.com/";
const MAX_FILES: usize = 60;
const MAX_SIZE: usize = 32 * 1024 * 1024;

#[derive(Default)]
pub struct Kept {
    /// Address and type of the files being written now; the number of each is its name.
    coming: Mutex<Vec<(String, String)>>,
    /// The page is served from the copy.
    pub serving: AtomicBool,
    /// The page has opened, no matter from where.
    pub reached: AtomicBool,
    /// Grows with every attempt to open it.
    pub tries: AtomicU32,
}

/// One file as the page sends it: `n` of `of`.
#[derive(Deserialize)]
pub struct Part {
    url: String,
    #[serde(rename = "type")]
    kind: String,
    text: String,
    n: usize,
    of: usize,
}

fn allowed(url: &str, kind: &str) -> bool {
    (url == SITE && kind == "text/html") || (url.starts_with("https://music.youtube.com/s/") && kind == "text/javascript")
}

fn dir(app: &AppHandle, name: &str) -> io::Result<PathBuf> {
    Ok(app.path().app_local_data_dir().map_err(io::Error::other)?.join(name))
}

/// The copy replaces the old one only when all of it is on the disk: a half-written one is never used.
pub fn save(app: &AppHandle, part: Part) -> io::Result<()> {
    let kept = app.state::<Kept>();
    let mut coming = kept.coming.lock().expect("lock");
    let new = dir(app, "page.new")?;
    if part.n == 0 {
        coming.clear();
        let _ = fs::remove_dir_all(&new);
        fs::create_dir_all(&new)?;
    }
    if part.n != coming.len() || part.of > MAX_FILES || part.text.len() > MAX_SIZE || !allowed(&part.url, &part.kind) {
        return Err(io::Error::other("bad part"));
    }
    fs::write(new.join(part.n.to_string()), &part.text)?;
    coming.push((part.url, part.kind));
    if coming.len() < part.of {
        return Ok(());
    }
    fs::write(new.join("list.json"), serde_json::to_vec(&*coming)?)?;
    coming.clear();
    let page = dir(app, "page")?;
    let _ = fs::remove_dir_all(&page);
    fs::rename(new, page)
}

pub fn forget(app: &AppHandle) {
    for name in ["page", "page.new"] {
        if let Ok(d) = dir(app, name) {
            let _ = fs::remove_dir_all(d);
        }
    }
}

pub fn exists(app: &AppHandle) -> bool {
    dir(app, "page").is_ok_and(|d| d.join("list.json").is_file())
}

/// A file of the copy, if the page is being served from it: its type and contents.
pub fn file(app: &AppHandle, url: &str) -> Option<(String, Vec<u8>)> {
    if !app.state::<Kept>().serving.load(Relaxed) {
        return None;
    }
    let d = dir(app, "page").ok()?;
    let list: Vec<(String, String)> = serde_json::from_slice(&fs::read(d.join("list.json")).ok()?).ok()?;
    let n = list.iter().position(|(u, _)| u == url)?;
    Some((list[n].1.clone(), fs::read(d.join(n.to_string())).ok()?))
}

#[cfg(test)]
mod tests {
    use super::allowed;

    #[test]
    fn only_the_page_itself_is_kept() {
        assert!(allowed("https://music.youtube.com/", "text/html"));
        assert!(allowed("https://music.youtube.com/s/player/1/base.js", "text/javascript"));
        for (url, kind) in [
            ("https://music.youtube.com/s/x.js", "text/html"),
            ("https://music.youtube.com/logout", "text/html"),
            ("https://music.youtube.com.evil.com/s/x.js", "text/javascript"),
            ("https://evil.com/s/x.js", "text/javascript"),
        ] {
            assert!(!allowed(url, kind), "{url}");
        }
    }
}
