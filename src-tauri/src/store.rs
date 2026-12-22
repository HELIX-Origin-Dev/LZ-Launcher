//! SQLite persistence layer (cache + secure storage) on a dedicated
//! background thread.
//!
//! Architecture rule for generated apps: the UI thread never touches
//! disk. Frontends keep an in-memory copy and hydrate/mutate through
//! these commands; every command is async and resolves over a channel
//! to the single worker thread that owns the SQLite connection, so
//! disk I/O can never block interaction. `cache` is the persistence
//! layer for app data; `secure` holds auth/session secrets (the file
//! lives in the OS app-data dir, inheriting its protections).

use std::path::PathBuf;
use std::sync::mpsc;
use std::thread;

use tauri::State;

enum Request {
    Get {
        table: &'static str,
        key: String,
        reply: mpsc::Sender<Option<String>>,
    },
    Put {
        table: &'static str,
        key: String,
        value: String,
        reply: mpsc::Sender<Result<(), String>>,
    },
    Delete {
        table: &'static str,
        key: String,
        reply: mpsc::Sender<Result<(), String>>,
    },
}

pub struct CacheWorker {
    tx: std::sync::Mutex<mpsc::Sender<Request>>,
}

impl CacheWorker {
    pub fn spawn(db_path: PathBuf) -> Result<Self, String> {
        let (tx, rx) = mpsc::channel::<Request>();
        thread::Builder::new()
            .name("taurifier-store".to_string())
            .spawn(move || {
                let _ = run_worker(db_path, rx);
            })
            .map_err(|e| e.to_string())?;
        Ok(Self {
            tx: std::sync::Mutex::new(tx),
        })
    }

    async fn get(&self, table: &'static str, key: String) -> Result<Option<String>, String> {
        let (reply_tx, reply_rx) = mpsc::channel();
        self.tx
            .lock()
            .map_err(|e| e.to_string())?
            .send(Request::Get {
                table,
                key,
                reply: reply_tx,
            })
            .map_err(|e| e.to_string())?;
        let joined = tauri::async_runtime::spawn_blocking(move || {
            reply_rx.recv().ok().flatten()
        })
        .await
        .map_err(|e| e.to_string())?;
        Ok(joined)
    }

    async fn put(
        &self,
        table: &'static str,
        key: String,
        value: String,
    ) -> Result<(), String> {
        let (reply_tx, reply_rx) = mpsc::channel();
        self.tx
            .lock()
            .map_err(|e| e.to_string())?
            .send(Request::Put {
                table,
                key,
                value,
                reply: reply_tx,
            })
            .map_err(|e| e.to_string())?;
        let joined = tauri::async_runtime::spawn_blocking(move || reply_rx.recv().ok())
            .await
            .map_err(|e| e.to_string())?;
        joined.ok_or_else(|| "store worker dropped".to_string())?
    }

    async fn delete(&self, table: &'static str, key: String) -> Result<(), String> {
        let (reply_tx, reply_rx) = mpsc::channel();
        self.tx
            .lock()
            .map_err(|e| e.to_string())?
            .send(Request::Delete {
                table,
                key,
                reply: reply_tx,
            })
            .map_err(|e| e.to_string())?;
        let joined = tauri::async_runtime::spawn_blocking(move || reply_rx.recv().ok())
            .await
            .map_err(|e| e.to_string())?;
        joined.ok_or_else(|| "store worker dropped".to_string())?
    }
}

fn run_worker(db_path: PathBuf, rx: mpsc::Receiver<Request>) -> Result<(), String> {
    let conn = rusqlite::Connection::open(&db_path).map_err(|e| e.to_string())?;
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS secure (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);",
    )
    .map_err(|e| e.to_string())?;
    while let Ok(req) = rx.recv() {
        match req {
            Request::Get { table, key, reply } => {
                let value = conn
                    .query_row(
                        &format!("SELECT value FROM {table} WHERE key = ?1"),
                        [&key],
                        |row| row.get::<_, String>(0),
                    )
                    .optional()
                    .ok()
                    .flatten();
                let _ = reply.send(value);
            }
            Request::Put {
                table,
                key,
                value,
                reply,
            } => {
                let now = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_secs() as i64)
                    .unwrap_or(0);
                let result = conn
                    .execute(
                        &format!(
                            "INSERT INTO {table} (key, value, updated_at) VALUES (?1, ?2, ?3) \
                             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"
                        ),
                        rusqlite::params![key, value, now],
                    )
                    .map(|_| ())
                    .map_err(|e| e.to_string());
                let _ = reply.send(result);
            }
            Request::Delete { table, key, reply } => {
                let result = conn
                    .execute(
                        &format!("DELETE FROM {table} WHERE key = ?1"),
                        [&key],
                    )
                    .map(|_| ())
                    .map_err(|e| e.to_string());
                let _ = reply.send(result);
            }
        }
    }
    Ok(())
}

use rusqlite::OptionalExtension;

#[tauri::command]
pub async fn cache_get(state: State<'_, CacheWorker>, key: String) -> Result<Option<String>, String> {
    state.get("cache", key).await
}

#[tauri::command]
pub async fn cache_put(
    state: State<'_, CacheWorker>,
    key: String,
    value: String,
) -> Result<(), String> {
    state.put("cache", key, value).await
}

#[tauri::command]
pub async fn cache_delete(state: State<'_, CacheWorker>, key: String) -> Result<(), String> {
    state.delete("cache", key).await
}

#[tauri::command]
pub async fn secure_get(state: State<'_, CacheWorker>, key: String) -> Result<Option<String>, String> {
    state.get("secure", key).await
}

#[tauri::command]
pub async fn secure_set(
    state: State<'_, CacheWorker>,
    key: String,
    value: String,
) -> Result<(), String> {
    state.put("secure", key, value).await
}

#[tauri::command]
pub async fn secure_delete(state: State<'_, CacheWorker>, key: String) -> Result<(), String> {
    state.delete("secure", key).await
}
