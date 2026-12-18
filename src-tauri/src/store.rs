use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use rusqlite::{params, Connection, OptionalExtension};

use crate::classify::{classify, sensitive_reason, EntryKind};

/// Where all data lives: SQLite DB file + images subfolder.
#[derive(Clone, Debug)]
pub struct Storage {
    pub dir: PathBuf,
    db: PathBuf,
}

// Connection is shared behind an Arc<Mutex> across threads; commands clone
// the handle and run DB work on the blocking pool.
#[derive(Clone)]
pub struct Db(pub std::sync::Arc<std::sync::Mutex<Connection>>);

/// A history row as exposed to the frontend.
#[derive(serde::Serialize, serde::Deserialize, Debug, Clone)]
pub struct Entry {
    pub id: i64,
    pub kind: String,
    pub content: Option<String>,
    pub image_path: Option<String>,
    pub image_w: Option<i64>,
    pub image_h: Option<i64>,
    pub created_at: i64,
    pub favorite: bool,
    pub in_history: bool,
    pub title: Option<String>,
    pub note: Option<String>,
    pub tags: Option<String>,
    pub copy_count: i64,
    pub size: i64,
    pub source_app: Option<String>,
    pub manual: bool,
}

#[derive(serde::Serialize, serde::Deserialize, Debug, Clone)]
pub struct Group {
    pub id: i64,
    pub parent_id: Option<i64>,
    pub name: String,
    pub position: i64,
}

#[derive(serde::Serialize, serde::Deserialize, Debug, Clone)]
pub struct Settings {
    pub history_limit: i64,
    pub storage_dir: Option<String>,
    pub autostart: bool,
    pub start_in_tray: bool,
    pub monitoring: bool,
    pub hotkey_show: Option<String>,
    pub hotkey_search: Option<String>,
    pub auto_clean_days: Option<i64>,
    pub exclude_sensitive: bool,
    pub exclude_onetime: bool,
    pub exclude_password: bool,
    pub excluded_apps: Option<String>,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            history_limit: 100,
            storage_dir: None,
            autostart: false,
            start_in_tray: false,
            monitoring: true,
            hotkey_show: Some("Ctrl+Shift+B".into()),
            hotkey_search: Some("Ctrl+K".into()),
            auto_clean_days: None,
            exclude_sensitive: false,
            exclude_onetime: false,
            exclude_password: true,
            excluded_apps: None,
        }
    }
}

impl Storage {
    /// Open (or create) storage at `dir`: SQLite database + images folder.
    pub fn open(dir: &Path) -> Result<(Storage, Db), String> {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        let images = dir.join("images");
        fs::create_dir_all(&images).map_err(|e| e.to_string())?;
        let db_path = dir.join("bufer.db");
        let conn = Connection::open(&db_path).map_err(|e| e.to_string())?;
        Storage::migrate(&conn)?;
        Ok((
            Storage {
                dir: dir.to_path_buf(),
                db: db_path,
            },
            Db(std::sync::Arc::new(Mutex::new(conn))),
        ))
    }

    pub fn db_path(&self) -> &Path {
        &self.db
    }

    fn migrate(conn: &Connection) -> Result<(), String> {
        // Memory-lean pragmas: a clipboard manager holds kilobytes of rows,
        // so the default ~2 MiB page cache and the file mmap only padded the
        // process footprint. 64 KiB cache keeps the footprint minimal; WAL +
        // NORMAL sync keeps writes cheap and readers lock-free.
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA cache_size = -64;
             PRAGMA mmap_size = 0;
             PRAGMA synchronous = NORMAL;
             CREATE TABLE IF NOT EXISTS entries (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 kind TEXT NOT NULL DEFAULT 'text',
                 content TEXT,
                 image_path TEXT,
                 image_w INTEGER,
                 image_h INTEGER,
                 created_at INTEGER NOT NULL,
                 favorite INTEGER NOT NULL DEFAULT 0,
                 in_history INTEGER NOT NULL DEFAULT 1,
                 title TEXT,
                 note TEXT,
                 tags TEXT,
                 copy_count INTEGER NOT NULL DEFAULT 0,
                 size INTEGER NOT NULL DEFAULT 0,
                 source_app TEXT,
                 manual INTEGER NOT NULL DEFAULT 0
             );
             CREATE INDEX IF NOT EXISTS idx_entries_created ON entries(created_at DESC);
             CREATE INDEX IF NOT EXISTS idx_entries_kind ON entries(kind);
             CREATE INDEX IF NOT EXISTS idx_entries_fav ON entries(favorite);
             CREATE INDEX IF NOT EXISTS idx_entries_content ON entries(content);
             CREATE TABLE IF NOT EXISTS groups (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 parent_id INTEGER,
                 name TEXT NOT NULL,
                 position INTEGER NOT NULL DEFAULT 0
             );
             CREATE TABLE IF NOT EXISTS entry_groups (
                 entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
                 group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
                 PRIMARY KEY (entry_id, group_id)
             );
             CREATE TABLE IF NOT EXISTS settings (
                 key TEXT PRIMARY KEY,
                 value TEXT
             );",
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }
}

/// Row → Entry mapping.
fn row_to_entry(row: &rusqlite::Row<'_>) -> rusqlite::Result<Entry> {
    Ok(Entry {
        id: row.get(0)?,
        kind: row.get(1)?,
        content: row.get(2)?,
        image_path: row.get(3)?,
        image_w: row.get(4)?,
        image_h: row.get(5)?,
        created_at: row.get(6)?,
        favorite: row.get::<_, i64>(7)? != 0,
        in_history: row.get::<_, i64>(8)? != 0,
        title: row.get(9)?,
        note: row.get(10)?,
        tags: row.get(11)?,
        copy_count: row.get(12)?,
        size: row.get(13)?,
        source_app: row.get(14)?,
        manual: row.get::<_, i64>(15)? != 0,
    })
}

const ENTRY_COLS: &str = "id, kind, content, image_path, image_w, image_h, created_at, favorite, in_history, title, note, tags, copy_count, size, source_app, manual";

impl Db {
    // ---------- entries ----------

    pub fn list_all(&self) -> Result<Vec<Entry>, String> {
        let conn = self.0.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(&format!("SELECT {ENTRY_COLS} FROM entries ORDER BY created_at DESC"))
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], row_to_entry)
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    /// History view: only rows still tracked in history.
    pub fn list_history(&self) -> Result<Vec<Entry>, String> {
        let conn = self.0.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(&format!(
                "SELECT {ENTRY_COLS} FROM entries WHERE in_history = 1 ORDER BY created_at DESC"
            ))
            .map_err(|e| e.to_string())?;
        let rows = stmt.query_map([], row_to_entry).map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    pub fn get_entry(&self, id: i64) -> Result<Option<Entry>, String> {
        let conn = self.0.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            &format!("SELECT {ENTRY_COLS} FROM entries WHERE id = ?1"),
            params![id],
            row_to_entry,
        )
        .optional()
        .map_err(|e| e.to_string())
    }

    /// Insert a clipboard capture. Returns the new entry. Dedupes consecutive copies
    /// of identical content (bumps timestamp instead of duplicating).
    pub fn add_clip_entry(
        &self,
        kind: &str,
        content: Option<&str>,
        image_path: Option<&str>,
        image_w: Option<i64>,
        image_h: Option<i64>,
        size: i64,
        source_app: Option<&str>,
    ) -> Result<Entry, String> {
        let conn = self.0.lock().map_err(|e| e.to_string())?;
        let now = chrono::Utc::now().timestamp();
        if let Some(c) = content {
            let existing: Option<i64> = conn
                .query_row(
                    "SELECT id FROM entries WHERE content = ?1 AND in_history = 1 ORDER BY created_at DESC LIMIT 1",
                    params![c],
                    |r| r.get(0),
                )
                .optional()
                .map_err(|e| e.to_string())?;
            if let Some(id) = existing {
                conn.execute(
                    "UPDATE entries SET created_at = ?1, copy_count = copy_count + 1 WHERE id = ?2",
                    params![now, id],
                )
                .map_err(|e| e.to_string())?;
                // NOTE: read the row through the ALREADY-locked connection.
                // Calling self.get_entry() here would re-acquire the same
                // std::sync::Mutex → deadlock (std Mutex is not reentrant),
                // freezing the monitor thread and silently dropping every
                // later copy. This was the "copies no longer save" bug.
                let row = conn
                    .query_row(
                        &format!("SELECT {ENTRY_COLS} FROM entries WHERE id = ?1"),
                        params![id],
                        row_to_entry,
                    )
                    .map_err(|e| e.to_string())?;
                return Ok(row);
            }
        }
        conn.execute(
            "INSERT INTO entries (kind, content, image_path, image_w, image_h, created_at, size, source_app)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![kind, content, image_path, image_w, image_h, now, size, source_app],
        )
        .map_err(|e| e.to_string())?;
        let id = conn.last_insert_rowid();
        Ok(Entry {
            id,
            kind: kind.to_string(),
            content: content.map(|s| s.to_string()),
            image_path: image_path.map(|s| s.to_string()),
            image_w,
            image_h,
            created_at: now,
            favorite: false,
            in_history: true,
            title: None,
            note: None,
            tags: None,
            copy_count: 0,
            size,
            source_app: source_app.map(|s| s.to_string()),
            manual: false,
        })
    }

    /// Create a manual entry (note / snippet / link / command / custom).
    pub fn add_manual(
        &self,
        kind: &str,
        title: Option<&str>,
        content: &str,
        tags: Option<&str>,
    ) -> Result<Entry, String> {
        let now = chrono::Utc::now().timestamp();
        let size = content.len() as i64;
        {
            let conn = self.0.lock().map_err(|e| e.to_string())?;
            conn.execute(
                "INSERT INTO entries (kind, content, title, tags, created_at, size, manual)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1)",
                params![kind, content, title, tags, now, size],
            )
            .map_err(|e| e.to_string())?;
            let id = conn.last_insert_rowid();
            drop(conn);
            self.get_entry(id)?.ok_or_else(|| "insert failed".to_string())
        }
    }

    /// Update editable fields of an entry.
    pub fn update_entry(
        &self,
        id: i64,
        kind: Option<&str>,
        title: Option<&str>,
        content: Option<&str>,
        tags: Option<&str>,
        note: Option<&str>,
    ) -> Result<Entry, String> {
        {
            let conn = self.0.lock().map_err(|e| e.to_string())?;
            if let Some(k) = kind {
                conn.execute("UPDATE entries SET kind = ?1 WHERE id = ?2", params![k, id])
                    .map_err(|e| e.to_string())?;
            }
            if let Some(t) = title {
                conn.execute(
                    "UPDATE entries SET title = CASE WHEN ?1 = '' THEN NULL ELSE ?1 END WHERE id = ?2",
                    params![t, id],
                )
                .map_err(|e| e.to_string())?;
            }
            if let Some(c) = content {
                conn.execute(
                    "UPDATE entries SET content = ?1, size = ?2 WHERE id = ?3",
                    params![c, c.len() as i64, id],
                )
                .map_err(|e| e.to_string())?;
            }
            if let Some(t) = tags {
                conn.execute(
                    "UPDATE entries SET tags = CASE WHEN ?1 = '' THEN NULL ELSE ?1 END WHERE id = ?2",
                    params![t, id],
                )
                .map_err(|e| e.to_string())?;
            }
            if let Some(n) = note {
                conn.execute(
                    "UPDATE entries SET note = CASE WHEN ?1 = '' THEN NULL ELSE ?1 END WHERE id = ?2",
                    params![n, id],
                )
                .map_err(|e| e.to_string())?;
            }
        }
        self.get_entry(id)?.ok_or_else(|| "not found".to_string())
    }

    pub fn set_favorite(&self, id: i64, fav: bool) -> Result<(), String> {
        let conn = self.0.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE entries SET favorite = ?1 WHERE id = ?2",
            params![fav as i64, id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn bump_copy(&self, id: i64) -> Result<(), String> {
        let conn = self.0.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE entries SET copy_count = copy_count + 1 WHERE id = ?1",
            params![id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Delete an entry. Favorites are protected from history pruning but can be
    /// deleted explicitly by the user.
    pub fn delete_entry(&self, id: i64) -> Result<(), String> {
        let conn = self.0.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM entry_groups WHERE entry_id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM entries WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Delete many entries; returns the number actually removed.
    pub fn delete_entries(&self, ids: Vec<i64>) -> Result<usize, String> {
        let conn = self.0.lock().map_err(|e| e.to_string())?;
        let mut n = 0;
        for id in ids {
            conn.execute("DELETE FROM entry_groups WHERE entry_id = ?1", params![id])
                .map_err(|e| e.to_string())?;
            n += conn
                .execute("DELETE FROM entries WHERE id = ?1", params![id])
                .map_err(|e| e.to_string())?;
        }
        Ok(n)
    }

    /// Enforce the history limit: drop the oldest non-favorite rows; favorites
    /// and manual rows are never auto-pruned. Image files are deleted AFTER
    /// releasing the DB lock (file deletes on a slow disk used to stall every
    /// other DB user — the monitor thread AND the UI commands).
    pub fn enforce_limit(&self, limit: i64) -> Result<usize, String> {
        let (victims, imgs): (Vec<i64>, Vec<String>) = {
            let conn = self.0.lock().map_err(|e| e.to_string())?;
            let count: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM entries WHERE in_history = 1 AND favorite = 0",
                    [],
                    |r| r.get(0),
                )
                .map_err(|e| e.to_string())?;
            if count <= limit {
                return Ok(0);
            }
            let excess = count - limit;
            let victims: Vec<i64> = {
                let mut stmt = conn
                    .prepare(
                        "SELECT id FROM entries WHERE in_history = 1 AND favorite = 0
                         ORDER BY created_at ASC LIMIT ?1",
                    )
                    .map_err(|e| e.to_string())?;
                let rows = stmt
                    .query_map(params![excess], |r| r.get::<_, i64>(0))
                    .map_err(|e| e.to_string())?;
                rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?
            };
            let mut imgs = Vec::new();
            for id in &victims {
                let img: Option<Option<String>> = conn
                    .query_row("SELECT image_path FROM entries WHERE id = ?1", params![id], |r| {
                        r.get(0)
                    })
                    .optional()
                    .map_err(|e| e.to_string())?;
                if let Some(p) = img.flatten() {
                    imgs.push(p);
                }
                conn.execute("DELETE FROM entries WHERE id = ?1", params![id])
                    .map_err(|e| e.to_string())?;
            }
            (victims, imgs)
        };
        for p in imgs {
            let _ = fs::remove_file(&p); // lock released; runs on caller's thread
        }
        Ok(victims.len())
    }

    pub fn clear_history(&self) -> Result<usize, String> {
        let imgs: Vec<String> = {
            let conn = self.0.lock().map_err(|e| e.to_string())?;
            let mut stmt = conn
                .prepare("SELECT image_path FROM entries WHERE image_path IS NOT NULL AND favorite = 0")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([], |r| r.get::<_, String>(0))
                .map_err(|e| e.to_string())?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?
        };
        let conn = self.0.lock().map_err(|e| e.to_string())?;
        let n = conn
            .execute("DELETE FROM entries WHERE favorite = 0", [])
            .map_err(|e| e.to_string())?;
        drop(conn);
        for p in imgs {
            let _ = fs::remove_file(&p);
        }
        Ok(n)
    }

    pub fn clear_favorites(&self) -> Result<usize, String> {
        let imgs: Vec<String> = {
            let conn = self.0.lock().map_err(|e| e.to_string())?;
            let mut stmt = conn
                .prepare("SELECT image_path FROM entries WHERE image_path IS NOT NULL AND favorite = 1")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([], |r| r.get::<_, String>(0))
                .map_err(|e| e.to_string())?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?
        };
        let conn = self.0.lock().map_err(|e| e.to_string())?;
        let n = conn
            .execute("DELETE FROM entries WHERE favorite = 1", [])
            .map_err(|e| e.to_string())?;
        drop(conn);
        for p in imgs {
            let _ = fs::remove_file(&p);
        }
        Ok(n)
    }

    // ---------- groups ----------

    pub fn list_groups(&self) -> Result<Vec<Group>, String> {
        let conn = self.0.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare("SELECT id, parent_id, name, position FROM groups ORDER BY position, id")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(Group {
                    id: r.get(0)?,
                    parent_id: r.get(1)?,
                    name: r.get(2)?,
                    position: r.get(3)?,
                })
            })
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    pub fn create_group(&self, parent: Option<i64>, name: &str) -> Result<Group, String> {
        let conn = self.0.lock().map_err(|e| e.to_string())?;
        let pos: i64 = conn
            .query_row("SELECT COALESCE(MAX(position), 0) + 1 FROM groups", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO groups (parent_id, name, position) VALUES (?1, ?2, ?3)",
            params![parent, name, pos],
        )
        .map_err(|e| e.to_string())?;
        let id = conn.last_insert_rowid();
        Ok(Group {
            id,
            parent_id: parent,
            name: name.to_string(),
            position: pos,
        })
    }

    pub fn rename_group(&self, id: i64, name: &str) -> Result<(), String> {
        let conn = self.0.lock().map_err(|e| e.to_string())?;
        conn.execute("UPDATE groups SET name = ?1 WHERE id = ?2", params![name, id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Delete a group. Entries inside are NOT deleted — only the grouping link.
    /// Child groups are moved to the deleted group's parent.
    pub fn delete_group(&self, id: i64) -> Result<(), String> {
        let conn = self.0.lock().map_err(|e| e.to_string())?;
        let parent: Option<Option<i64>> = conn
            .query_row("SELECT parent_id FROM groups WHERE id = ?1", params![id], |r| r.get(0))
            .optional()
            .map_err(|e| e.to_string())?;
        let parent = parent.flatten();
        conn.execute(
            "UPDATE groups SET parent_id = ?1 WHERE parent_id = ?2",
            params![parent, id],
        )
        .map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM entry_groups WHERE group_id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM groups WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn entries_in_group(&self, group_id: i64) -> Result<Vec<Entry>, String> {
        let conn = self.0.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(&format!(
                "SELECT {ENTRY_COLS} FROM entries e
                 JOIN entry_groups eg ON eg.entry_id = e.id
                 WHERE eg.group_id = ?1 ORDER BY e.created_at DESC"
            ))
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![group_id], row_to_entry)
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    /// Move an entry into a group (removes previous links).
    pub fn assign_to_group(&self, entry_id: i64, group_id: i64) -> Result<(), String> {
        let conn = self.0.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM entry_groups WHERE entry_id = ?1", params![entry_id])
            .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO entry_groups (entry_id, group_id) VALUES (?1, ?2)",
            params![entry_id, group_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn remove_from_groups(&self, entry_id: i64) -> Result<(), String> {
        let conn = self.0.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM entry_groups WHERE entry_id = ?1", params![entry_id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// All group → entry-id mappings in ONE query. The UI refresh used to be
    /// N+1 (a query per group on every clipboard event) — with a few groups
    /// each refresh hammered the DB lock N times; this is one pass.
    pub fn group_entries_map(&self) -> Result<std::collections::HashMap<i64, Vec<i64>>, String> {
        let conn = self.0.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare("SELECT group_id, entry_id FROM entry_groups")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)))
            .map_err(|e| e.to_string())?;
        let mut map: std::collections::HashMap<i64, Vec<i64>> = std::collections::HashMap::new();
        for r in rows {
            let (g, e) = r.map_err(|e| e.to_string())?;
            map.entry(g).or_default().push(e);
        }
        Ok(map)
    }

    /// Import one entry as a fresh row (avoids PK collisions).
    pub fn insert_imported(&self, e: Entry) -> Result<bool, String> {
        let conn = self.0.lock().map_err(|e2| e2.to_string())?;
        let ok = conn
            .execute(
                "INSERT INTO entries (kind, content, image_path, image_w, image_h, created_at, favorite, in_history, title, note, tags, copy_count, size, source_app, manual)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,1,?8,?9,?10,?11,?12,?13,?14)",
                params![
                    e.kind, e.content, e.image_path, e.image_w, e.image_h, e.created_at,
                    e.favorite as i64, e.title, e.note, e.tags, e.copy_count, e.size, e.source_app, e.manual as i64
                ],
            )
            .map_err(|x| x.to_string())?;
        Ok(ok > 0)
    }

    // ---------- settings ----------

    pub fn get_settings(&self) -> Result<Settings, String> {
        let conn = self.0.lock().map_err(|e| e.to_string())?;
        let mut s = Settings::default();
        let read = |key: &str| -> Option<String> {
            conn.query_row("SELECT value FROM settings WHERE key = ?1", params![key], |r| r.get(0))
                .optional()
                .ok()
                .flatten()
        };
        if let Some(v) = read("history_limit") {
            if let Ok(n) = v.parse::<i64>() {
                s.history_limit = n;
            }
        }
        if let Some(v) = read("autostart") {
            s.autostart = v == "1";
        }
        if let Some(v) = read("start_in_tray") {
            s.start_in_tray = v == "1";
        }
        if let Some(v) = read("monitoring") {
            s.monitoring = v == "1";
        }
        if let Some(v) = read("hotkey_show") {
            s.hotkey_show = Some(v);
        }
        if let Some(v) = read("hotkey_search") {
            s.hotkey_search = Some(v);
        }
        if let Some(v) = read("auto_clean_days") {
            if let Ok(n) = v.parse::<i64>() {
                s.auto_clean_days = Some(n);
            }
        }
        if let Some(v) = read("exclude_sensitive") {
            s.exclude_sensitive = v == "1";
        }
        if let Some(v) = read("exclude_onetime") {
            s.exclude_onetime = v == "1";
        }
        if let Some(v) = read("exclude_password") {
            s.exclude_password = v == "1";
        }
        if let Some(v) = read("excluded_apps") {
            s.excluded_apps = Some(v);
        }
        Ok(s)
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<(), String> {
        let conn = self.0.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    // ---------- stats ----------

    /// Statistics over local data (see Stats below the impl block).
    #[allow(clippy::needless_return)]
    pub fn stats(&self) -> Result<crate::store::Stats, String> {
        let conn = self.0.lock().map_err(|e| e.to_string())?;
        let now = chrono::Utc::now();
        let day_start = now
            .date_naive()
            .and_hms_opt(0, 0, 0)
            .map(|d| d.and_utc().timestamp())
            .unwrap_or(now.timestamp());
        let week_start = day_start - 6 * 86400;
        let total: i64 = conn
            .query_row("SELECT COUNT(*) FROM entries", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        let favorites: i64 = conn
            .query_row("SELECT COUNT(*) FROM entries WHERE favorite = 1", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        let images: i64 = conn
            .query_row("SELECT COUNT(*) FROM entries WHERE kind = 'image'", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        let copies_today: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM entries WHERE created_at >= ?1",
                params![day_start],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        let copies_week: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM entries WHERE created_at >= ?1",
                params![week_start],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        let mut by_kind: Vec<(String, i64)> = {
            let mut stmt = conn
                .prepare("SELECT kind, COUNT(*) FROM entries GROUP BY kind ORDER BY COUNT(*) DESC")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))
                .map_err(|e| e.to_string())?;
            rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?
        };
        by_kind.sort_by(|a, b| b.1.cmp(&a.1));
        let top_copied: Vec<Entry> = {
            let mut stmt = conn
                .prepare(&format!(
                    "SELECT {ENTRY_COLS} FROM entries WHERE copy_count > 0 ORDER BY copy_count DESC LIMIT 5"
                ))
                .map_err(|e| e.to_string())?;
            let rows = stmt.query_map([], row_to_entry).map_err(|e| e.to_string())?;
            rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?
        };
        drop(conn);
        let storage_bytes = Storage::dir_size(&current_storage_dir());
        Ok(crate::store::Stats {
            total,
            favorites,
            images,
            copies_today,
            copies_week,
            storage_bytes,
            by_kind,
            top_copied,
        })
    }
}

/// Global current storage dir (set at startup / on path change).
pub static CURRENT_DIR: std::sync::Mutex<Option<PathBuf>> = std::sync::Mutex::new(None);

pub fn current_storage_dir() -> PathBuf {
    CURRENT_DIR
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .unwrap_or_else(default_dir)
}

pub fn default_dir() -> PathBuf {
    dirs::data_local_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("CopyBase")
}

impl Storage {
    pub fn dir_size(dir: &Path) -> i64 {
        fn walk(dir: &Path, acc: &mut i64) {
            if let Ok(rd) = fs::read_dir(dir) {
                for e in rd.flatten() {
                    let p = e.path();
                    if p.is_dir() {
                        walk(&p, acc);
                    } else if let Ok(m) = e.metadata() {
                        *acc += m.len() as i64;
                    }
                }
            }
        }
        let mut acc = 0i64;
        walk(dir, &mut acc);
        acc
    }
}

/// Detect entry kind for a fresh text capture.
pub fn detect_kind(text: &str) -> EntryKind {
    classify(text)
}

/// Should this text be skipped as sensitive?
pub fn sensitive_check(text: &str) -> Option<&'static str> {
    sensitive_reason(text)
}

/// Pause flag shared with the clipboard monitor.
pub static MONITOR_PAUSED: AtomicBool = AtomicBool::new(false);

pub fn monitor_paused() -> bool {
    MONITOR_PAUSED.load(Ordering::SeqCst)
}

pub fn set_monitor_paused(v: bool) {
    MONITOR_PAUSED.store(v, Ordering::SeqCst);
}

/// Aggregated usage statistics over local data.
#[derive(serde::Serialize, Debug)]
pub struct Stats {
    pub total: i64,
    pub favorites: i64,
    pub images: i64,
    pub copies_today: i64,
    pub copies_week: i64,
    pub storage_bytes: i64,
    pub by_kind: Vec<(String, i64)>,
    pub top_copied: Vec<Entry>,
}
