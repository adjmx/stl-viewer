#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{ipc::Response, AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

/// Everything the app remembers between launches.
#[derive(Default, Serialize, Deserialize)]
struct Settings {
    folder: Option<PathBuf>,
}

/// A file Finder asked us to open, until the page collects it.
#[derive(Default)]
struct Opened(Mutex<Option<PathBuf>>);

#[derive(Serialize)]
struct StlFile {
    path: PathBuf,
    name: String,
    dir: String,
    size: u64,
}

fn settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    Ok(dir.join("settings.json"))
}

fn is_stl(path: &Path) -> bool {
    path.extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("stl"))
}

/// Every STL under `root`. Hidden entries and symlinked folders are skipped,
/// and so is a subfolder that cannot be read; only `root` itself failing is an
/// error.
fn find_stl(root: &Path) -> Result<Vec<StlFile>, String> {
    let mut found = Vec::new();
    let mut pending = vec![root.to_path_buf()];
    while let Some(dir) = pending.pop() {
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(e) if dir == root => return Err(format!("Cannot read {}: {e}", root.display())),
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().into_owned();
            let Ok(kind) = entry.file_type() else { continue };
            if name.starts_with('.') {
                continue;
            }
            if kind.is_dir() {
                pending.push(path);
            } else if is_stl(&path) {
                let Ok(meta) = fs::metadata(&path) else { continue };
                if !meta.is_file() {
                    continue;
                }
                let dir = dir.strip_prefix(root).unwrap_or(&dir);
                found.push(StlFile {
                    name,
                    dir: dir.to_string_lossy().into_owned(),
                    size: meta.len(),
                    path,
                });
            }
        }
    }
    found.sort_by_cached_key(|f| (f.dir.to_lowercase(), f.name.to_lowercase()));
    Ok(found)
}

#[tauri::command]
fn get_folder(app: AppHandle) -> Option<PathBuf> {
    let text = fs::read_to_string(settings_path(&app).ok()?).ok()?;
    serde_json::from_str::<Settings>(&text).ok()?.folder
}

#[tauri::command(async)]
fn choose_folder(app: AppHandle) -> Result<Option<PathBuf>, String> {
    let mut dialog = app.dialog().file();
    if let Some(folder) = get_folder(app.clone()) {
        dialog = dialog.set_directory(folder);
    }
    let Some(picked) = dialog.blocking_pick_folder() else {
        return Ok(None);
    };
    let folder = picked.into_path().map_err(|e| e.to_string())?;

    let path = settings_path(&app)?;
    let settings = Settings {
        folder: Some(folder.clone()),
    };
    let text = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    path.parent()
        .map_or(Ok(()), fs::create_dir_all)
        .and_then(|()| fs::write(&path, text))
        .map_err(|e| format!("Could not remember the folder: {e}"))?;
    Ok(Some(folder))
}

#[tauri::command(async)]
fn list_stl(folder: PathBuf) -> Result<Vec<StlFile>, String> {
    find_stl(&folder)
}

#[tauri::command(async)]
fn read_stl(path: PathBuf) -> Result<Response, String> {
    if !is_stl(&path) {
        return Err("Not an STL file.".into());
    }
    fs::read(&path).map(Response::new).map_err(|e| e.to_string())
}

#[tauri::command]
fn take_opened(opened: State<Opened>) -> Option<PathBuf> {
    opened.0.lock().unwrap().take()
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Opened::default())
        .invoke_handler(tauri::generate_handler![
            get_folder,
            choose_folder,
            list_stl,
            read_stl,
            take_opened
        ])
        .build(tauri::generate_context!())
        .expect("error while building the app")
        .run(|_app, _event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = _event {
                use tauri::Emitter;
                if let Some(path) = urls.iter().find_map(|u| u.to_file_path().ok()) {
                    *_app.state::<Opened>().0.lock().unwrap() = Some(path);
                    let _ = _app.emit("file-opened", ());
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_nested_stl_files_and_skips_the_rest() {
        let root = std::env::temp_dir().join(format!("stl-viewer-test-{}", std::process::id()));
        fs::create_dir_all(root.join("parts/.hidden")).unwrap();
        for f in ["b.STL", "a.stl", "notes.txt", ".c.stl", "parts/d.stl", "parts/.hidden/e.stl"] {
            fs::write(root.join(f), "x").unwrap();
        }
        let found = find_stl(&root).unwrap();
        fs::remove_dir_all(&root).unwrap();

        let names: Vec<_> = found.iter().map(|f| (f.dir.as_str(), f.name.as_str())).collect();
        assert_eq!(names, [("", "a.stl"), ("", "b.STL"), ("parts", "d.stl")]);
        assert!(find_stl(&root).is_err(), "a missing folder is an error");
    }
}
