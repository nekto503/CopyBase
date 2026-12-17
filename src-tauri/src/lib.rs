//! CopyBase — локальный менеджер истории буфера обмена.
//! Rust-сторона: мониторинг буфера, SQLite-хранилище, трей, команды IPC.

use std::fs;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::time::Duration;

use tauri::menu::{MenuBuilder, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Listener, Manager, RunEvent, WindowEvent};

use crate::store::{current_storage_dir, default_dir, Db, Storage, MONITOR_PAUSED};

use rusqlite::{params, Connection};

// ---------------------------------------------------------------------------
// Async helpers: every command below does its blocking work off the main
// thread. Windows marks an app "not responding" when its event loop is not
// pumped — any disk/DB/dialog work on the main thread freezes the UI.
// ---------------------------------------------------------------------------

mod async_io {
    /// Run blocking work on the runtime's blocking pool.
    /// Windows marks an app "not responding" when its event loop is not
    /// pumped — any disk/DB/dialog work on the main thread freezes the UI.
    /// Tauri's own runtime (tauri::async_runtime) provides spawn_blocking;
    /// no extra tokio dependency is needed.
    pub fn spawn_blocking<T, F>(f: F) -> impl std::future::Future<Output = Result<T, String>>
    where
        T: Send + 'static,
        F: FnOnce() -> Result<T, String> + Send + 'static,
    {
        let handle = tauri::async_runtime::spawn_blocking(f);
        async move {
            handle
                .await
                .map_err(|e| format!("Внутренняя ошибка: {e}"))?
        }
    }

    /// Run a closure with a Db handle on the blocking pool (for commands that
    /// already hold a State/AppHandle). Db is Arc<Mutex<Connection>> — cheap
    /// to clone, and the std Mutex is never held across an await.
    pub fn with_db_handle<T, F>(db: &crate::store::Db, f: F) -> impl std::future::Future<Output = Result<T, String>> + use<T, F>
    where
        T: Send + 'static,
        F: FnOnce(&crate::store::Db) -> Result<T, String> + Send + 'static,
    {
        let db = db.clone();
        spawn_blocking(move || f(&db))
    }
}

mod classify;
mod store;
#[cfg(windows)]
mod hotkey;
#[cfg(windows)]
mod win_clipboard;

/// Application state: DB connection + storage location.
pub struct AppState {
    pub db: Db,
}

/// Event sent from the clipboard monitor thread to the UI.
#[derive(Clone, serde::Serialize)]
pub struct NewEntryEvent {
    pub id: i64,
    pub kind: String,
    pub skipped_reason: Option<String>,
}

// ---------------------------------------------------------------------------
// Storage migration (changing the data folder in settings)
// ---------------------------------------------------------------------------

/// Move DB + images to a new directory (any drive, e.g. C:\ → D:\).
/// Strategy: snapshot the live DB with SQLite backup API (works across drives
/// and is WAL-safe), copy images, rewrite image paths in the target DB file,
/// keep old data until success is confirmed. Runs entirely on the blocking
/// pool — the UI stays responsive while gigabytes of images copy across drives.
fn migrate_storage(app: &AppHandle, db: Db, new_dir: PathBuf) -> Result<PathBuf, String> {
    let old_dir = current_storage_dir();
    if new_dir == old_dir {
        return Ok(new_dir);
    }
    let old_db = old_dir.join("bufer.db");
    if !old_db.exists() {
        // Nothing to migrate; just open fresh storage at the new location.
        fs::create_dir_all(&new_dir).map_err(|e| e.to_string())?;
        let _ = app.emit("toast", "Хранилище перенесено");
        return Ok(new_dir);
    }

    // Target must be on a writable drive — check by creating dirs first.
    fs::create_dir_all(&new_dir).map_err(|e| format!("Не удалось создать папку {new_dir:?}: {e}"))?;

    // 1) Snapshot the database with the backup API (cross-drive safe).
    let target_db = new_dir.join("bufer.db");
    {
        let conn = db.0.lock().map_err(|e| e.to_string())?;
        conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")
            .map_err(|e| e.to_string())?;
        use rusqlite::backup::Backup;
        let mut dst = Connection::open(&target_db)
            .map_err(|e| format!("Не удалось создать базу в {target_db:?}: {e}"))?;
        let backup = Backup::new(&conn, &mut dst).map_err(|e| e.to_string())?;
        backup
            .run_to_completion(5, std::time::Duration::from_millis(10), None)
            .map_err(|e| format!("Ошибка копирования базы: {e}"))?;
    }

    // 2) Copy the images folder (verbatim copy, cross-drive safe).
    copy_dir_recursive(&old_dir.join("images"), &new_dir.join("images"))?;

    // 3) Rewrite absolute image paths in the NEW database FILE (target_db —
    //    it becomes the live DB after the connection swap in
    //    change_storage_dir). Rewriting them in the OLD DB (as it used to)
    //    updated the wrong copy: the live D: DB kept C:\ paths, so entry
    //    deletes then missed the files forever — the "file does not
    //    disappear" bug.
    {
        let conn = Connection::open(&target_db).map_err(|e| e.to_string())?;
        let prefix_old = old_dir.to_string_lossy().replace('/', "\\");
        let rows: Vec<i64> = {
            let mut stmt = conn
                .prepare("SELECT id FROM entries WHERE image_path IS NOT NULL")
                .map_err(|e| e.to_string())?;
            let ids = stmt
                .query_map([], |row| row.get::<_, i64>(0))
                .map_err(|e| e.to_string())?;
            ids.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?
        };
        for id in rows {
            let path: Option<String> = conn
                .query_row("SELECT image_path FROM entries WHERE id = ?1", params![id], |r| {
                    r.get(0)
                })
                .unwrap_or(None);
            if let Some(p) = path {
                let normalized = p.replace('/', "\\");
                let new_path = if normalized.to_lowercase().starts_with(&prefix_old.to_lowercase()) {
                    let rel = &normalized[prefix_old.len()..];
                    new_dir.join(rel.trim_start_matches('\\')).to_string_lossy().to_string()
                } else {
                    // Filename-only storage: rebuild from images folder.
                    let fname = std::path::Path::new(&normalized)
                        .file_name()
                        .map(|f| f.to_string_lossy().to_string())
                        .unwrap_or_default();
                    if fname.is_empty() {
                        continue; // nothing sensible to point to
                    }
                    new_dir.join("images").join(fname).to_string_lossy().to_string()
                };
                let _ = conn.execute(
                    "UPDATE entries SET image_path = ?1 WHERE id = ?2",
                    params![new_path, id],
                );
            }
        }
    }

    // 4) Old data is left in place as a safety backup; the DB now lives in
    //    the new location. (A cleanup of the old folder is NOT performed —
    //    the user can delete it manually once satisfied.)
    Ok(new_dir)
}

fn copy_dir_recursive(src: &std::path::Path, dst: &std::path::Path) -> Result<(), String> {
    if !src.exists() {
        return Ok(());
    }
    fs::create_dir_all(dst).map_err(|e| e.to_string())?;
    for entry in fs::read_dir(src).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let ty = entry.file_type().map_err(|e| e.to_string())?;
        let to = dst.join(entry.file_name());
        if ty.is_dir() {
            copy_dir_recursive(&entry.path(), &to)?;
        } else {
            fs::copy(entry.path(), &to).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Clipboard monitor thread (Windows)
// ---------------------------------------------------------------------------

/// Clipboard monitor: **event-driven**. Blocks on the OS clipboard-format
/// listener channel and wakes ONLY when Windows reports a real clipboard
/// change — zero polling, zero idle CPU (the old 350 ms poll loop woke the
/// thread ~2860 times/hour for nothing; Windows' own clipboard history uses
/// the same AddClipboardFormatListener event we use here).
#[cfg(windows)]
fn start_clipboard_monitor(app: AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let rx = crate::win_clipboard::spawn_clipboard_listener();
        // NOTE: no `last_text` suppression here. Previously the monitor kept
        // the last seen text and silently dropped any copy equal to it —
        // which lost REAL copies whenever the same text was copied again from
        // another app (same email, same link, same command), even minutes
        // later. The DB already dedupes by content and bumps the entry to the
        // top instead of duplicating rows, so every WM_CLIPBOARDUPDATE can be
        // processed safely.
        while let Ok(()) = rx.recv() {
            if MONITOR_PAUSED.load(Ordering::SeqCst) {
                continue;
            }
            // The clipboard may still be held briefly by the writer; a short
            // retry window is inside read_text/read_image themselves.
            let db = app
                .try_state::<AppState>()
                .map(|s| s.db.clone());
            let Some(db) = db else { continue };
            if let Some(text) = crate::win_clipboard::read_text() {
                if !text.trim().is_empty() {
                    handle_text_capture(&app, &db, &text);
                }
            } else if let Some((w, h, rgba)) = crate::win_clipboard::read_image() {
                handle_image_capture(&app, &db, w, h, &rgba);
            }
        }
    });
}

/// Capture text: apply exclusions & sensitive checks, classify, store, notify UI.
fn handle_text_capture(app: &AppHandle, db: &Db, text: &str) {
    let settings = db.get_settings().unwrap_or_default();

    // Excluded foreground app check.
    if let Some(list) = settings.excluded_apps.as_ref() {
        if let Some(exe) = crate::win_clipboard::foreground_exe() {
            if app_is_excluded(&exe, list) {
                return; // silently skip
            }
        }
    }

    // Sensitive data heuristics.
    if let Some(reason) = crate::store::sensitive_check(text) {
        let block = match reason {
            "возможно, одноразовый код" => settings.exclude_onetime,
            "возможно, пароль или токен" => settings.exclude_password,
            _ => settings.exclude_sensitive,
        };
        if block {
            let _ = app.emit("clipboard-skipped", NewEntryEvent {
                id: 0,
                kind: "text".into(),
                skipped_reason: Some(reason.to_string()),
            });
            return;
        }
    }

    let kind = crate::store::detect_kind(text);
    let source = crate::win_clipboard::foreground_exe();
    if let Ok(e) = db.add_clip_entry(kind.as_str(), Some(text), None, None, None, text.len() as i64, source.as_deref()) {
        let limit = settings.history_limit;
        let _ = db.enforce_limit(limit);
        let _ = app.emit("entry-added", serde_json::to_value(&e).unwrap_or_default());
    }
}

/// Exclusion match: an exe path is skipped when its file name matches an
/// entry of the comma-separated list (by name or as a substring).
fn app_is_excluded(exe: &str, list: &str) -> bool {
    let lower_exe = exe.to_lowercase();
    list.split(',')
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty())
        .any(|name| {
            lower_exe.ends_with(&format!("/{name}.exe"))
                || lower_exe.ends_with(&format!("\\{name}.exe"))
                || lower_exe.contains(&name)
        })
}

/// Capture an image: save as PNG next to the DB, store metadata, notify UI.
fn handle_image_capture(app: &AppHandle, db: &Db, w: u32, h: u32, rgba: &[u8]) {
    let settings = db.get_settings().unwrap_or_default();
    if let Some(list) = settings.excluded_apps.as_ref() {
        if let Some(exe) = crate::win_clipboard::foreground_exe() {
            if app_is_excluded(&exe, list) {
                return;
            }
        }
    }
    let dir = current_storage_dir().join("images");
    let _ = fs::create_dir_all(&dir);
    let filename = format!("{}.png", uuid::Uuid::new_v4());
    let path = dir.join(&filename);
    match image::save_buffer_with_format(&path, rgba, w, h, image::ColorType::Rgba8, image::ImageFormat::Png) {
        Ok(()) => {
            let size = std::fs::metadata(&path).map(|m| m.len() as i64).unwrap_or(0);
            let source = crate::win_clipboard::foreground_exe();
            if let Ok(e) = db.add_clip_entry("image", None, Some(&path.to_string_lossy()), Some(w as i64), Some(h as i64), size, source.as_deref()) {
                let limit = settings.history_limit;
                let _ = db.enforce_limit(limit);
                let _ = app.emit("entry-added", serde_json::to_value(&e).unwrap_or_default());
            }
        }
        Err(err) => {
            let _ = app.emit("monitor-error", format!("Не удалось сохранить изображение: {err}"));
        }
    }
}

/// Linux/dev placeholder monitor: does nothing real (Windows-only app).
#[cfg(not(windows))]
fn start_clipboard_monitor(_app: AppHandle) {}

// ---------------------------------------------------------------------------
// Tray
// ---------------------------------------------------------------------------

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItemBuilder::with_id("open", "Открыть приложение").build(app)?;
    let history = MenuItemBuilder::with_id("history", "Показать историю").build(app)?;
    let pause = MenuItemBuilder::with_id("pause", "Приостановить мониторинг").build(app)?;
    let resume = MenuItemBuilder::with_id("resume", "Возобновить мониторинг").build(app)?;
    let settings = MenuItemBuilder::with_id("settings", "Настройки").build(app)?;
    let quit = MenuItemBuilder::with_id("quit", "Выход").build(app)?;
    let menu = MenuBuilder::new(app)
        .item(&open)
        .item(&history)
        .separator()
        .item(&pause)
        .item(&resume)
        .separator()
        .item(&settings)
        .separator()
        .item(&quit)
        .build()?;
    // 32px icon drawn FOR the tray size — the 256px default came out blurry
    // when Windows scaled it down to 16px.
    let tray_icon = tauri::image::Image::from_bytes(include_bytes!("../icons/tray.png"))
        .unwrap_or_else(|_| app.default_window_icon().cloned().expect("icon"));
    TrayIconBuilder::with_id("copybase-tray")
        .icon(tray_icon)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => show_main(app),
            "history" => {
                show_main(app);
                let _ = app.emit("navigate", "home");
            }
            "pause" => {
                crate::store::set_monitor_paused(true);
                let state = app.state::<AppState>();
                let _ = state.db.set_setting("monitoring", "0");
            }
            "resume" => {
                crate::store::set_monitor_paused(false);
                let state = app.state::<AppState>();
                let _ = state.db.set_setting("monitoring", "1");
            }
            "settings" => {
                show_main(app);
                let _ = app.emit("navigate", "settings");
            }
            "quit" => {
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle().clone();
                show_main(&app);
            }
        })
        .build(app)?;
    Ok(())
}

fn show_main(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

// ---------------------------------------------------------------------------
// Window close → hide (keep monitoring in tray)
// ---------------------------------------------------------------------------

#[allow(dead_code)]
fn hide_to_tray(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.hide();
        #[cfg(windows)]
        trim_memory();
    }
    let _ = app;
}

#[cfg(windows)]
fn trim_memory() {
    // Ask Windows to release as many unused pages of the working set as it
    // can (EmptyWorkingSet). The app keeps running in the tray, but its
    // background footprint drops sharply — WebView2 pages that are not
    // visible get trimmed to zero working-set pages and are re-faulted on
    // the next show. Runs off the main thread so the UI never stalls.
    std::thread::spawn(|| unsafe {
        extern "system" {
            fn GetCurrentProcess() -> isize;
            fn SetProcessWorkingSetSize(hProcess: isize, dwMinimumWorkingSetSize: usize, dwMaximumWorkingSetSize: usize) -> i32;
        }
        let proc = GetCurrentProcess();
        // (-1, -1) = trim the working set to its minimum.
        std::convert::identity(SetProcessWorkingSetSize(proc, usize::MAX, usize::MAX));
    });
}

// ---------------------------------------------------------------------------
// Commands (IPC) — all async: blocking work goes to the blocking pool so the
// main (event-loop) thread is never stalled. That is what keeps Windows from
// showing "not responding".
// ---------------------------------------------------------------------------

#[tauri::command]
async fn list_entries(db: tauri::State<'_, AppState>) -> Result<Vec<crate::store::Entry>, String> {
    async_io::with_db_handle(&db.db, |db| db.list_history()).await
}

#[tauri::command]
async fn list_favorites(db: tauri::State<'_, AppState>) -> Result<Vec<crate::store::Entry>, String> {
    async_io::with_db_handle(&db.db, |db| {
        let all = db.list_all()?;
        Ok(all.into_iter().filter(|e| e.favorite).collect())
    })
    .await
}

#[tauri::command]
async fn get_entry(db: tauri::State<'_, AppState>, id: i64) -> Result<Option<crate::store::Entry>, String> {
    async_io::with_db_handle(&db.db, move |db| db.get_entry(id)).await
}

#[tauri::command]
async fn set_favorite(app: AppHandle, db: tauri::State<'_, AppState>, id: i64, favorite: bool) -> Result<(), String> {
    let db_clone = db.db.clone();
    async_io::with_db_handle(&db_clone, move |db| db.set_favorite(id, favorite)).await?;
    let _ = app.emit("entries-changed", ());
    Ok(())
}

#[tauri::command]
async fn delete_entry(app: AppHandle, db: tauri::State<'_, AppState>, id: i64) -> Result<(), String> {
    let db_clone = db.db.clone();
    async_io::with_db_handle(&db_clone, move |db| {
        let img = db.get_entry(id)?.and_then(|e| e.image_path);
        db.delete_entry(id)?;
        if let Some(p) = img {
            // Off the DB lock, off the main thread. Failure to remove the
            // file is reported (not silently swallowed): the UI shows why
            // the image stayed on disk instead of failing quietly.
            fs::remove_file(&p).map_err(|e| format!("Не удалось удалить файл {p}: {e}"))?;
        }
        Ok(())
    })
    .await?;
    let _ = app.emit("entries-changed", ());
    Ok(())
}

#[tauri::command]
async fn delete_entries(app: AppHandle, db: tauri::State<'_, AppState>, ids: Vec<i64>) -> Result<usize, String> {
    let db_clone = db.db.clone();
    let n = async_io::with_db_handle(&db_clone, move |db| {
        let mut imgs = Vec::new();
        for id in &ids {
            if let Ok(Some(e)) = db.get_entry(*id) {
                if let Some(p) = e.image_path {
                    imgs.push(p);
                }
            }
        }
        let n = db.delete_entries(ids)?;
        for p in imgs {
            // Best-effort per file in bulk delete; the first failure is
            // returned so the UI can explain itself.
            fs::remove_file(&p).map_err(|e| format!("Не удалось удалить файл {p}: {e}"))?;
        }
        Ok(n)
    })
    .await?;
    let _ = app.emit("entries-changed", ());
    Ok(n)
}

#[tauri::command]
async fn add_manual_entry(
    app: AppHandle,
    db: tauri::State<'_, AppState>,
    kind: String,
    title: Option<String>,
    content: String,
    tags: Option<String>,
) -> Result<crate::store::Entry, String> {
    let db_clone = db.db.clone();
    let e = async_io::with_db_handle(&db_clone, move |db| {
        let k = if kind.is_empty() {
            crate::store::detect_kind(&content).as_str().to_string()
        } else {
            kind
        };
        db.add_manual(&k, title.as_deref(), &content, tags.as_deref())
    })
    .await?;
    let _ = app.emit("entries-changed", ());
    Ok(e)
}

#[tauri::command]
async fn update_entry(
    app: AppHandle,
    db: tauri::State<'_, AppState>,
    id: i64,
    kind: Option<String>,
    title: Option<String>,
    content: Option<String>,
    tags: Option<String>,
    note: Option<String>,
) -> Result<crate::store::Entry, String> {
    let db_clone = db.db.clone();
    let e = async_io::with_db_handle(&db_clone, move |db| {
        db.update_entry(id, kind.as_deref(), title.as_deref(), content.as_deref(), tags.as_deref(), note.as_deref())
    })
    .await?;
    let _ = app.emit("entries-changed", ());
    Ok(e)
}

#[tauri::command]
async fn bump_copy_count(db: tauri::State<'_, AppState>, id: i64) -> Result<(), String> {
    async_io::with_db_handle(&db.db, move |db| db.bump_copy(id)).await
}

#[tauri::command]
async fn get_groups(db: tauri::State<'_, AppState>) -> Result<Vec<crate::store::Group>, String> {
    async_io::with_db_handle(&db.db, |db| db.list_groups()).await
}

#[tauri::command]
async fn create_group(db: tauri::State<'_, AppState>, parent_id: Option<i64>, name: String) -> Result<crate::store::Group, String> {
    async_io::with_db_handle(&db.db, move |db| db.create_group(parent_id, &name)).await
}

#[tauri::command]
async fn rename_group(db: tauri::State<'_, AppState>, id: i64, name: String) -> Result<(), String> {
    async_io::with_db_handle(&db.db, move |db| db.rename_group(id, &name)).await
}

#[tauri::command]
async fn delete_group(db: tauri::State<'_, AppState>, id: i64) -> Result<(), String> {
    async_io::with_db_handle(&db.db, move |db| db.delete_group(id)).await
}

#[tauri::command]
async fn get_entries_in_group(db: tauri::State<'_, AppState>, group_id: i64) -> Result<Vec<crate::store::Entry>, String> {
    async_io::with_db_handle(&db.db, move |db| db.entries_in_group(group_id)).await
}

/// All group→entries mappings in one query (was N+1: one query per group on
/// every data refresh — a stall source with many groups).
#[tauri::command]
async fn get_group_entries_map(db: tauri::State<'_, AppState>) -> Result<std::collections::HashMap<i64, Vec<i64>>, String> {
    async_io::with_db_handle(&db.db, |db| db.group_entries_map()).await
}

#[tauri::command]
async fn assign_to_group(db: tauri::State<'_, AppState>, entry_id: i64, group_id: Option<i64>) -> Result<(), String> {
    async_io::with_db_handle(&db.db, move |db| match group_id {
        Some(gid) => db.assign_to_group(entry_id, gid),
        None => db.remove_from_groups(entry_id),
    })
    .await
}

#[tauri::command]
async fn get_settings(db: tauri::State<'_, AppState>) -> Result<crate::store::Settings, String> {
    async_io::with_db_handle(&db.db, |db| db.get_settings()).await
}

#[tauri::command]
async fn set_setting(app: AppHandle, db: tauri::State<'_, AppState>, key: String, value: String) -> Result<(), String> {
    if key == "monitoring" {
        crate::store::set_monitor_paused(value != "1");
    }
    let is_autostart = key == "autostart";
    let limit_val = if key == "history_limit" { value.parse::<i64>().ok() } else { None };
    let autostart_on = value == "1";
    let db_clone = db.db.clone();
    async_io::with_db_handle(&db_clone, move |db| db.set_setting(&key, &value)).await?;
    if is_autostart {
        let _ = set_autostart(&app, autostart_on);
    }
    if let Some(limit) = limit_val {
        let db2 = db.db.clone();
        let _ = async_io::with_db_handle(&db2, move |db| db.enforce_limit(limit)).await;
        let _ = app.emit("entries-changed", ());
    }
    Ok(())
}

/// Set the global "show window" hotkey. Persists to settings and re-registers
/// the OS-level hotkey immediately (no restart needed).
#[tauri::command]
async fn set_hotkey(app: AppHandle, db: tauri::State<'_, AppState>, combo: String) -> Result<String, String> {
    #[cfg(windows)]
    {
        let normalized = crate::hotkey::validate(&combo)
            .ok_or_else(|| "Неверная комбинация. Нужен модификатор (Ctrl/Alt/Shift/Win) и клавиша, например Ctrl+Shift+B".to_string())?;
        let db_clone = db.db.clone();
        let norm2 = normalized.clone();
        async_io::with_db_handle(&db_clone, move |db| db.set_setting("hotkey_show", &norm2)).await?;
        crate::hotkey::reregister(Some(normalized.clone()));
        let _ = app.emit("toast", format!("Горячая клавиша: {normalized}"));
        Ok(normalized)
    }
    #[cfg(not(windows))]
    {
        let _ = (app, db, combo);
        Ok("unavailable".into())
    }
}

/// Change the storage directory: migrate DB + images in the background while
/// the UI stays interactive, then reopen and persist the path so the choice
/// survives restarts.
///
/// Three bugs fixed here:
/// 1) The command used to ignore the path the UI picked (it opened a SECOND
///    folder dialog itself — cancelling it aborted the migration; the UI's
///    own pick was thrown away). The picked path now arrives as an argument.
/// 2) image_path rewriting ran against the OLD database (C:), while the live
///    connection had already become the D: copy — deletes then missed the
///    moved files forever. Everything now runs in one ordered migration.
/// 3) storage_dir was stored ONLY in the new DB on D:. On startup the app
///    reads the pointer from the DB in the DEFAULT folder (C:) — so after a
///    restart it fell back to C: and "the D: drive never happened". The
///    pointer is now written to BOTH the old location (marker) and the new DB.
#[tauri::command]
async fn change_storage_dir(app: AppHandle, db: tauri::State<'_, AppState>, new_dir: String) -> Result<String, String> {
    let _ = app.emit("storage-migrating", ());
    let new_dir = PathBuf::from(&new_dir);
    let old_dir = current_storage_dir();

    let db_clone = db.db.clone();
    let app2 = app.clone();
    let moved: PathBuf = async_io::spawn_blocking(move || migrate_storage(&app2, db_clone, new_dir)).await?;

    // Reopen the DB at the new location and swap the live connection.
    // Connection is not Clone — take it out of the new Db's Arc (leaving a
    // throwaway in-memory stub in its place) and move it into our Arc.
    let (_storage, new_db) = Storage::open(&moved)?;
    let stub = Connection::open_in_memory().map_err(|e| e.to_string())?;
    let new_conn = new_db
        .0
        .lock()
        .map_err(|e| e.to_string())
        .map(|mut g| std::mem::replace(&mut *g, stub))
        .map_err(|e| e.to_string())?;
    if let Ok(mut conn) = db.db.0.lock() {
        *conn = new_conn;
    }
    if let Ok(mut g) = crate::store::CURRENT_DIR.lock() {
        *g = Some(moved.to_path_buf());
    }
    let moved_str = moved.to_string_lossy().to_string();
    // Persist the choice into the NEW database.
    {
        let conn = db.db.0.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO settings (key, value) VALUES ('storage_dir', ?1)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![moved_str],
        )
        .map_err(|e| e.to_string())?;
    }
    // AND write a pointer file in the DEFAULT location: startup checks this
    // marker first, so the choice survives restarts even when the default
    // folder's own DB has no (or stale) 'storage_dir' — the D: drive fix.
    // Old data is never deleted anywhere; it stays as a manual backup.
    {
        let _ = fs::write(default_dir().join("storage-dir.txt"), &moved_str);
    }
    let _ = app.emit("entries-changed", ());
    let _ = app.emit("storage-moved", serde_json::json!({
        "from": old_dir.to_string_lossy(),
        "to": moved_str,
    }));
    Ok(moved_str)
}

#[tauri::command]
async fn pick_folder() -> Result<Option<String>, String> {
    // Native folder dialog on the blocking pool — it blocks until closed.
    async_io::spawn_blocking(|| {
        let picked = rfd::FileDialog::new()
            .set_title("Выберите папку для хранения данных")
            .pick_folder();
        Ok(picked.map(|p| p.to_string_lossy().to_string()))
    })
    .await
}

#[tauri::command]
async fn get_stats(db: tauri::State<'_, AppState>) -> Result<crate::store::Stats, String> {
    async_io::with_db_handle(&db.db, |db| db.stats()).await
}

#[tauri::command]
async fn clear_history(app: AppHandle, db: tauri::State<'_, AppState>) -> Result<usize, String> {
    let db_clone = db.db.clone();
    let n = async_io::with_db_handle(&db_clone, move |db| db.clear_history()).await?;
    let _ = app.emit("entries-changed", ());
    Ok(n)
}

#[tauri::command]
async fn clear_favorites(app: AppHandle, db: tauri::State<'_, AppState>) -> Result<usize, String> {
    let db_clone = db.db.clone();
    let n = async_io::with_db_handle(&db_clone, move |db| db.clear_favorites()).await?;
    let _ = app.emit("entries-changed", ());
    Ok(n)
}

#[tauri::command]
async fn export_history(app: AppHandle, db: tauri::State<'_, AppState>) -> Result<Option<String>, String> {
    let entries = async_io::with_db_handle(&db.db, |db| db.list_all()).await?;
    let Some(path) = pick_save_path().await? else {
        return Ok(None);
    };
    let json = serde_json::to_string_pretty(&entries).map_err(|e| e.to_string())?;
    let app2 = app.clone();
    let ret = path.clone();
    async_io::spawn_blocking(move || -> Result<(), String> {
        fs::write(&path, json).map_err(|e| e.to_string())?;
        let _ = app2.emit("toast", format!("Экспортировано: {path}"));
        Ok(())
    })
    .await?;
    Ok(Some(ret))
}

#[tauri::command]
async fn import_history(app: AppHandle, db: tauri::State<'_, AppState>) -> Result<usize, String> {
    let Some(path) = pick_open_path().await? else {
        return Ok(0);
    };
    let db_clone = db.db.clone();
    let n = async_io::with_db_handle(&db_clone, move |db| -> Result<usize, String> {
        let text = fs::read_to_string(&path).map_err(|e| e.to_string())?;
        let entries: Vec<crate::store::Entry> = serde_json::from_str(&text).map_err(|e| e.to_string())?;
        let mut n = 0;
        for e in entries {
            if db.get_entry(e.id)?.is_none() {
                let ok = db.insert_imported(e)?;
                if ok {
                    n += 1;
                }
            }
        }
        Ok(n)
    })
    .await?;
    let _ = app.emit("entries-changed", ());
    Ok(n)
}

#[tauri::command]
async fn pause_monitoring(app: AppHandle, db: tauri::State<'_, AppState>, paused: bool) -> Result<(), String> {
    crate::store::set_monitor_paused(paused);
    let db_clone = db.db.clone();
    let _ = async_io::with_db_handle(&db_clone, move |db| {
        db.set_setting("monitoring", if paused { "0" } else { "1" })
    })
    .await;
    let _ = app.emit("monitoring-changed", !paused);
    Ok(())
}

#[tauri::command]
fn is_monitoring_active() -> bool {
    !crate::store::monitor_paused()
}

#[tauri::command]
async fn get_storage_info(_db: tauri::State<'_, AppState>) -> Result<serde_json::Value, String> {
    let dir = current_storage_dir();
    async_io::spawn_blocking(move || -> Result<serde_json::Value, String> {
        let db_size = fs::metadata(dir.join("bufer.db")).map(|m| m.len()).unwrap_or(0);
        let total = crate::store::Storage::dir_size(&dir);
        Ok(serde_json::json!({
            "dir": dir.to_string_lossy(),
            "db_size": db_size,
            "total_size": total,
        }))
    })
    .await
}

#[tauri::command]
async fn get_foreground_app() -> Result<Option<String>, String> {
    #[cfg(windows)]
    {
        async_io::spawn_blocking(|| -> Result<Option<String>, String> {
            Ok(crate::win_clipboard::foreground_exe())
        })
        .await
    }
    #[cfg(not(windows))]
    {
        Ok(None)
    }
}

#[tauri::command]
async fn copy_entry(app: AppHandle, db: tauri::State<'_, AppState>, id: i64) -> Result<(), String> {
    let entry = async_io::with_db_handle(&db.db, move |db| db.get_entry(id))
        .await?
        .ok_or("Запись не найдена")?;

    // Paste suppress: while we push data INTO the clipboard, the monitor must
    // not capture our own write back as a "new copy" (it used to, and the
    // dedup UPDATE then raced with the UI's own refresh).
    crate::store::MONITOR_PAUSED.store(true, Ordering::SeqCst);
    let ok = async_io::spawn_blocking(move || -> Result<bool, String> {
        let ok = if entry.kind == "image" {
            match entry.image_path.as_ref() {
                Some(p) => match image::open(p) {
                    Ok(img) => {
                        let rgba = img.to_rgba8();
                        let (w, h) = (rgba.width(), rgba.height());
                        #[cfg(windows)]
                        {
                            crate::win_clipboard::write_image(w, h, rgba.as_raw())
                        }
                        #[cfg(not(windows))]
                        {
                            let _ = (w, h);
                            false
                        }
                    }
                    Err(_) => false,
                },
                None => false,
            }
        } else {
            let content = entry.content.clone().unwrap_or_default();
            #[cfg(windows)]
            {
                crate::win_clipboard::write_text(&content)
            }
            #[cfg(not(windows))]
            {
                let _ = &content;
                false
            }
        };
        Ok(ok)
    })
    .await?;
    // Let the monitor see the new sequence number once, then resume.
    let app2 = app.clone();
    let db2 = db.db.clone();
    let _ = async_io::spawn_blocking(move || -> Result<(), String> {
        std::thread::sleep(Duration::from_millis(400));
        crate::store::MONITOR_PAUSED.store(false, Ordering::SeqCst);
        let _ = db2.bump_copy(id);
        let _ = app2.emit("copied", NewEntryEvent {
            id,
            kind: String::new(),
            skipped_reason: None,
        });
        Ok(())
    })
    .await;

    if ok {
        Ok(())
    } else {
        Err("Не удалось скопировать в буфер обмена".into())
    }
}

#[tauri::command]
fn get_app_version() -> String {
    env!("CARGO_PKG_VERSION").into()
}

// Save/open dialogs for export / import — async, on the blocking pool
// (a modal native dialog blocks for as long as the user keeps it open).
async fn pick_save_path() -> Result<Option<String>, String> {
    async_io::spawn_blocking(|| {
        let picked = rfd::FileDialog::new()
            .set_file_name("copybase-export.json")
            .add_filter("JSON", &["json"])
            .save_file();
        Ok(picked.map(|p| p.to_string_lossy().to_string()))
    })
    .await
}

async fn pick_open_path() -> Result<Option<String>, String> {
    async_io::spawn_blocking(|| {
        let picked = rfd::FileDialog::new()
            .add_filter("JSON", &["json"])
            .pick_file();
        Ok(picked.map(|p| p.to_string_lossy().to_string()))
    })
    .await
}

// Autostart (Windows registry Run key).
fn set_autostart(_app: &AppHandle, enable: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        use winreg::enums::*;
        use winreg::RegKey;
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let path = r"Software\Microsoft\Windows\CurrentVersion\Run";
        let key = hkcu.open_subkey_with_flags(path, KEY_SET_VALUE).map_err(|e| e.to_string())?;
        if enable {
            key.set_value(
                "CopyBase",
                &format!("\"{}\" /tray", exe.to_string_lossy()),
            )
            .map_err(|e| e.to_string())?;
        } else {
            let _ = key.delete_value("CopyBase");
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = enable;
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// App entry
// ---------------------------------------------------------------------------

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.set_focus();
                let _ = win.show();
            }
        }))
        .setup(|app| {
            // Storage location resolution order (what makes the D: choice
            // stick across restarts):
            //   1. marker file %LOCALAPPDATA%\CopyBase\storage-dir.txt (written
            //      by change_storage_dir — the most recent explicit choice);
            //   2. 'storage_dir' row in the default-location DB (legacy path);
            //   3. %LOCALAPPDATA%\CopyBase fallback.
            let default = default_dir();
            let marker: Option<String> = fs::read_to_string(default.join("storage-dir.txt"))
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            let persisted: Option<String> = marker.clone().or_else(|| {
                let probe = Connection::open(default.join("bufer.db"))
                    .and_then(|c| {
                        c.query_row(
                            "SELECT value FROM settings WHERE key = 'storage_dir'",
                            [],
                            |r| r.get::<_, Option<String>>(0),
                        )
                    })
                    .ok()
                    .flatten();
                probe
            });
            let dir = persisted
                .map(PathBuf::from)
                .filter(|p| p.exists())
                .filter(|p| p.is_dir())
                .unwrap_or(default);
            let (storage, db) = Storage::open(&dir).map_err(|e| {
                eprintln!("Storage open failed: {e}");
                e
            })?;
            if let Ok(mut g) = crate::store::CURRENT_DIR.lock() {
                *g = Some(dir.clone());
            }
            app.manage(AppState { db });
            let _ = storage;

            // Restore monitoring flag from settings.
            {
                let state = app.state::<AppState>();
                if let Ok(s) = state.db.get_settings() {
                    crate::store::set_monitor_paused(!s.monitoring);
                }
            }

            start_clipboard_monitor(app.handle().clone());
            build_tray(app.handle())?;

            // Global hotkey ("show window", like Win+V) — start from settings.
            #[cfg(windows)]
            {
                let state = app.state::<AppState>();
                let hotkey = state
                    .db
                    .get_settings()
                    .ok()
                    .and_then(|s| s.hotkey_show)
                    .filter(|s| !s.trim().is_empty());
                let handle = app.handle().clone();
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.listen("show-main", move |_| {
                        show_main(&handle);
                    });
                }
                crate::hotkey::start(app.handle().clone(), hotkey);
            }

            // Hide the window at start if launched with /tray (autostart).
            let args: Vec<String> = std::env::args().collect();
            if args.iter().any(|a| a == "/tray" || a == "--tray") {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.hide();
                    #[cfg(windows)]
                    trim_memory();
                }
            }

            // Close → tray: prevent full exit when user closes the window.
            let handle = app.handle().clone();
            if let Some(win) = app.get_webview_window("main") {
                win.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        let state = handle.state::<AppState>();
                        let hide = state
                            .db
                            .get_settings()
                            .map(|s| s.start_in_tray)
                            .unwrap_or(true);
                        if hide {
                            api.prevent_close();
                            if let Some(w) = handle.get_webview_window("main") {
                                let _ = w.hide();
                            }
                            #[cfg(windows)]
                            trim_memory();
                        } else {
                            api.prevent_close();
                            handle.exit(0);
                        }
                    }
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_entries,
            list_favorites,
            get_entry,
            set_favorite,
            delete_entry,
            delete_entries,
            add_manual_entry,
            update_entry,
            bump_copy_count,
            get_groups,
            create_group,
            rename_group,
            delete_group,
            get_entries_in_group,
            get_group_entries_map,
            assign_to_group,
            get_settings,
            set_setting,
            set_hotkey,
            change_storage_dir,
            pick_folder,
            get_stats,
            clear_history,
            clear_favorites,
            export_history,
            import_history,
            pause_monitoring,
            is_monitoring_active,
            get_storage_info,
            get_foreground_app,
            copy_entry,
            get_app_version,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_app, event| {
            if let RunEvent::ExitRequested { code, api, .. } = event {
                if code.is_none() {
                    let _ = api;
                }
            }
        });
}
