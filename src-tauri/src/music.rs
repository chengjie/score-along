//! An independent, lazily opened song library. Assets are immutable and the
//! SQLite commit is the only point at which an incoming version becomes visible.
pub mod archive;
mod copy;
pub mod location;
use rusqlite::{params, Connection, OpenFlags, OptionalExtension, TransactionBehavior};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs::{self, File},
    io::Write,
    os::unix::fs::{DirBuilderExt, FileExt, MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
    process::Command,
    sync::Mutex,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{
    ipc::{InvokeBody, Request, Response},
    State,
};

const BLOCK: usize = 1024 * 1024;
const FILE_LIMIT: usize = 128 * BLOCK;
// Darwin O_NOFOLLOW_ANY | O_NONBLOCK. Don't follow substituted symlinks
// or wait for a substituted FIFO in the user-visible asset directory.
const SAFE_OPEN: i32 = 0x20000000 | 4;
type Res<T> = Result<T, Box<dyn std::error::Error>>;
type Reply<T> = Result<T, &'static str>;
type Manifest = Vec<(String, usize, String)>;

fn digest_id(id: &str) -> bool {
    id.len() == 64
        && id
            .bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}
fn uuid(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(i, c)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                c == b'-'
            } else {
                c.is_ascii_hexdigit() && !c.is_ascii_uppercase()
            }
        })
}
fn valid_key(key: &str) -> bool {
    key.len() <= 96
        && key
            .as_bytes()
            .first()
            .is_some_and(u8::is_ascii_alphanumeric)
        && !key.contains("..")
        && key
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'_' | b'-'))
}
fn original(key: &str) -> bool {
    key.get(..9)
        .is_some_and(|s| s.eq_ignore_ascii_case("original."))
}
fn asset_name(key: &str, hash: &str) -> Res<String> {
    if !valid_key(key) || !digest_id(hash) {
        return Err("Invalid music asset".into());
    }
    Ok(format!("{hash}.{key}"))
}
fn open(path: &Path) -> std::io::Result<File> {
    File::options()
        .read(true)
        .custom_flags(SAFE_OPEN)
        .open(path)
}
fn private_dir(path: &Path) -> Res<()> {
    if !path.try_exists()? {
        fs::DirBuilder::new().mode(0o700).create(path)?;
    }
    if !open(path)?.metadata()?.is_dir() {
        return Err("Invalid music directory".into());
    }
    Ok(())
}

// Never derive the root from a WebView argument. A named verification run
// can restart against its own fixture, but cannot reach the regular library.
pub struct Library {
    root: PathBuf,
    temporary: bool,
    verifying: bool,
    pending: Mutex<Option<location::Pending>>,
    catalog: Mutex<Option<Catalog>>,
    archive: Mutex<Option<archive::Transfer>>,
}
impl Library {
    pub fn new(data: PathBuf, verifying: bool) -> Self {
        let (root, temporary) = if verifying {
            let id = std::env::var("SCOREALONG_VERIFY_MUSIC_ID")
                .ok()
                .filter(|s| uuid(s));
            let temporary = id.is_none();
            let id = id.unwrap_or_else(|| {
                let stamp = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_nanos();
                format!("{}-{stamp}", std::process::id())
            });
            (
                std::env::temp_dir().join(format!("score-along-verify-{id}")),
                temporary,
            )
        } else {
            (data.join("music-v1"), false)
        };
        Self {
            root,
            temporary,
            verifying,
            pending: Mutex::new(None),
            catalog: Mutex::new(None),
            archive: Mutex::new(None),
        }
    }
    pub fn clear_transfers(&self) {
        if let Ok(mut pending) = self.pending.lock() {
            pending.take();
        }
        if let Ok(mut archive) = self.archive.lock() {
            archive.take();
        }
        if let Ok(mut state) = self.catalog.lock() {
            if let Some(catalog) = state.as_mut() {
                catalog.batches.clear();
            }
        }
    }
    fn run<T>(&self, f: impl FnOnce(&mut Catalog) -> Res<T>) -> Reply<T> {
        let mut state = self.catalog.lock().map_err(|_| "Music storage busy")?;
        let catalog = self
            .current(&mut state)
            .map_err(|_| "Music library unavailable")?;
        f(catalog).map_err(|_| "Music operation failed")
    }
}
impl Drop for Library {
    fn drop(&mut self) {
        if self.temporary {
            if let Ok(state) = self.catalog.get_mut() {
                if let Some(catalog) = state.take() {
                    drop(catalog);
                    let _ = fs::remove_dir_all(&self.root);
                }
            }
        }
    }
}

struct Upload {
    key: String,
    hash: String,
    size: usize,
    path: PathBuf,
    file: File,
    written: usize,
    sha: Sha256,
}
impl Drop for Upload {
    fn drop(&mut self) {
        if self.path.parent().is_some_and(|dir| open(dir).is_ok()) {
            let _ = fs::remove_file(&self.path);
        }
    }
}
struct Batch {
    id: String,
    uploads: Vec<Upload>,
}
struct Catalog {
    db: Connection,
    files: PathBuf,
    batches: HashMap<String, Batch>,
    lease: Option<location::Lease>,
}

impl Catalog {
    fn open(root: &Path) -> Res<Self> {
        // /var and /tmp are system symlinks. Resolve the trusted parent only.
        let root = root
            .parent()
            .ok_or("Invalid location")?
            .canonicalize()?
            .join(root.file_name().ok_or("Invalid location")?);
        private_dir(&root)?;
        let files = root.join("files");
        private_dir(&files)?;
        let index = root.join("index.sqlite3");
        // A lost index must never turn the entire directory into "unused"
        // files. Leave any existing copies in place for recovery.
        if (!index.try_exists()? || open(&index)?.metadata()?.len() == 0)
            && fs::read_dir(&files)?.next().is_some()
        {
            return Err("Missing music library index".into());
        }
        let db = Connection::open_with_flags(
            index,
            OpenFlags::default() | OpenFlags::SQLITE_OPEN_NOFOLLOW,
        )?;
        let version: i64 = db.pragma_query_value(None, "user_version", |row| row.get(0))?;
        if !(0..=1).contains(&version) {
            return Err("Unsupported music library version".into());
        }
        if version == 1
            && (!db.table_exists(None, "tracks")? || !db.table_exists(None, "assets")?)
        {
            return Err("Incomplete music library index".into());
        }
        db.execute_batch(
            "PRAGMA foreign_keys=ON;
            BEGIN IMMEDIATE;
            CREATE TABLE IF NOT EXISTS tracks(id TEXT PRIMARY KEY, item TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS assets(
                id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
                key TEXT NOT NULL, digest TEXT NOT NULL, bytes INTEGER NOT NULL,
                PRIMARY KEY(id,key));
            CREATE INDEX IF NOT EXISTS asset_reference ON assets(digest,key COLLATE NOCASE);
            PRAGMA user_version=1; COMMIT;",
        )?;
        let mut catalog = Self {
            db,
            files,
            batches: HashMap::new(),
            lease: None,
        };
        // Repair a crash before publication or after a completed replacement.
        let _ = catalog.collect(None);
        Ok(catalog)
    }
    fn list(&self) -> Res<Vec<String>> {
        let mut stmt = self.db.prepare("SELECT item FROM tracks ORDER BY rowid")?;
        let rows = stmt
            .query_map([], |r| r.get(0))?
            .collect::<Result<_, _>>()?;
        Ok(rows)
    }
    fn stage(&mut self, id: String, token: String, manifest: Manifest) -> Res<()> {
        if !digest_id(&id)
            || !uuid(&token)
            || self.batches.contains_key(&token)
            || manifest.is_empty()
            || manifest.len() > 256
            || self.batches.len() >= 16
        {
            return Err("Invalid upload".into());
        }
        let mut batch = Batch {
            id,
            uploads: vec![],
        };
        let mut keys = HashSet::new();
        for (key, size, hash) in manifest {
            if !valid_key(&key)
                || !keys.insert(key.clone())
                || !digest_id(&hash)
                || !(1..=FILE_LIMIT).contains(&size)
                || (original(&key) && hash != batch.id)
            {
                return Err("Invalid music data".into());
            }
            let path = self
                .files
                .join(format!(".part-{token}-{}", batch.uploads.len()));
            let file = File::options()
                .write(true)
                .create_new(true)
                .mode(0o600)
                .custom_flags(SAFE_OPEN)
                .open(&path)?;
            batch.uploads.push(Upload {
                key,
                hash,
                size,
                path,
                file,
                written: 0,
                sha: Sha256::new(),
            });
        }
        self.batches.insert(token, batch);
        Ok(())
    }
    fn chunk(&mut self, token: &str, index: usize, offset: usize, data: &[u8]) -> Res<()> {
        let upload = self
            .batches
            .get_mut(token)
            .and_then(|b| b.uploads.get_mut(index))
            .ok_or("Unknown upload")?;
        if offset != upload.written
            || data.is_empty()
            || data.len() > BLOCK
            || data.len() > upload.size - offset
        {
            return Err("Invalid upload range".into());
        }
        upload.file.write_all(data)?;
        upload.sha.update(data);
        upload.written += data.len();
        Ok(())
    }
    fn commit(
        &mut self,
        id: &str,
        token: Option<&str>,
        item: &str,
        remove: Vec<String>,
        only_new: bool,
    ) -> Res<bool> {
        let mut uploads = if let Some(token) = token {
            let batch = self.batches.remove(token).ok_or("Unknown upload")?;
            if batch.id != id {
                return Err("Wrong music ID".into());
            }
            batch.uploads
        } else {
            vec![]
        };
        if !digest_id(id)
            || item.len() > 4 * BLOCK
            || serde_json::from_str::<serde_json::Value>(item)?["id"].as_str() != Some(id)
            || remove
                .iter()
                .any(|key| !valid_key(key) || uploads.iter().any(|u| u.key == *key))
        {
            return Err("Invalid music metadata".into());
        }
        for u in &mut uploads {
            if u.written != u.size
                || u.file.metadata()?.len() != u.size as u64
                || format!("{:x}", u.sha.finalize_reset()) != u.hash
            {
                return Err("Incomplete music data".into());
            }
            u.file.sync_all()?;
        }
        let mut obsolete = vec![];
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        // A second window may have added the same track after restore
        // preflight. Never overwrite that track, including its corrections.
        if only_new
            && tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM tracks WHERE id=?1)",
                [id],
                |row| row.get::<_, bool>(0),
            )?
        {
            return Ok(false);
        }
        tx.execute(
            "INSERT INTO tracks(id,item) VALUES (?1,?2)
            ON CONFLICT(id) DO UPDATE SET item=excluded.item",
            params![id, item],
        )?;
        for key in remove.iter().chain(uploads.iter().map(|u| &u.key)) {
            if let Some(old) = tx
                .query_row(
                    "SELECT digest FROM assets WHERE id=?1 AND key=?2",
                    params![id, key],
                    |row| row.get::<_, String>(0),
                )
                .optional()?
            {
                obsolete.push(asset_name(key, &old)?);
            }
            tx.execute(
                "DELETE FROM assets WHERE id=?1 AND key=?2",
                params![id, key],
            )?;
        }
        for u in &uploads {
            tx.execute(
                "INSERT INTO assets(id,key,digest,bytes) VALUES (?1,?2,?3,?4)",
                params![id, u.key, u.hash, u.size],
            )?;
        }
        if !uploads.is_empty() {
            let dir = open(&self.files)?;
            for u in &uploads {
                let staged = open(&u.path)?.metadata()?;
                let written = u.file.metadata()?;
                if staged.dev() != written.dev() || staged.ino() != written.ino() {
                    return Err("Music upload replaced".into());
                }
                fs::rename(&u.path, self.files.join(asset_name(&u.key, &u.hash)?))?;
            }
            dir.sync_all()?;
        }
        tx.commit()?;
        if !obsolete.is_empty() {
            let _ = self.collect(Some(obsolete));
        }
        Ok(true)
    }
    fn purge(&mut self, id: &str) -> Res<()> {
        if !digest_id(id) {
            return Err("Invalid ID".into());
        }
        open(&self.files)?;
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let mut obsolete = vec![];
        {
            let mut stmt = tx.prepare("SELECT key,digest FROM assets WHERE id=?1")?;
            let mut rows = stmt.query([id])?;
            while let Some(row) = rows.next()? {
                obsolete.push(asset_name(
                    row.get_ref(0)?.as_str()?,
                    row.get_ref(1)?.as_str()?,
                )?);
            }
        }
        tx.execute("DELETE FROM assets WHERE id=?1", [id])?;
        tx.execute("DELETE FROM tracks WHERE id=?1", [id])?;
        tx.commit()?;
        self.batches.retain(|_, batch| batch.id != id);
        // Once committed the song really is gone. Retry any failed file
        // cleanup at the next startup instead of leaving a stale UI row.
        let _ = self.collect(Some(obsolete));
        Ok(())
    }
    fn collect(&mut self, names: Option<Vec<String>>) -> Res<()> {
        // Serialize collection with publication across app instances. A staged
        // write can run concurrently, but its partial name is never indexed.
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        open(&self.files)?;
        let names = match names {
            Some(v) => v,
            None => fs::read_dir(&self.files)?
                .filter_map(|e| e.ok()?.file_name().into_string().ok())
                .collect(),
        };
        let mut in_use = tx.prepare(
            "SELECT EXISTS(SELECT 1 FROM assets WHERE digest=?1 AND key=?2 COLLATE NOCASE)",
        )?;
        for name in names {
            let path = self.files.join(&name);
            if let Some(part) = name.strip_prefix(".part-") {
                if part
                    .rsplit_once('-')
                    .is_some_and(|(id, index)| uuid(id) && index.parse::<usize>().is_ok())
                    && path
                        .symlink_metadata()?
                        .modified()?
                        .elapsed()
                        .is_ok_and(|age| age > Duration::from_secs(86400))
                {
                    let _ = fs::remove_file(path);
                }
                continue;
            }
            let Some((hash, key)) = name.split_once('.') else {
                continue;
            };
            if !digest_id(hash) || !valid_key(key) {
                continue;
            }
            let used: bool = in_use.query_row(params![hash, key], |r| r.get(0))?;
            if !used {
                if let Err(error) = fs::remove_file(path) {
                    if error.kind() != std::io::ErrorKind::NotFound {
                        return Err(error.into());
                    }
                }
            }
        }
        drop(in_use);
        tx.commit()?;
        Ok(())
    }
    fn info(&self, id: &str, key: &str) -> Res<(usize, String)> {
        if !digest_id(id) || !valid_key(key) {
            return Err("Invalid music asset".into());
        }
        let (size, hash): (usize, String) = self.db.query_row(
            "SELECT bytes,digest FROM assets WHERE id=?1 AND key=?2",
            params![id, key],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        if !(1..=FILE_LIMIT).contains(&size) || !digest_id(&hash) || (original(key) && hash != id) {
            return Err("Corrupt music asset".into());
        }
        Ok((size, hash))
    }
    fn locate(&self, id: &str, key: &str) -> Res<(File, PathBuf, usize, String)> {
        let (size, hash) = self.info(id, key)?;
        let path = self.files.join(asset_name(key, &hash)?);
        let file = open(&path)?;
        let meta = file.metadata()?;
        if !meta.is_file() || meta.len() != size as u64 {
            return Err("Invalid music file".into());
        }
        Ok((file, path, size, hash))
    }
    fn read(&self, id: &str, key: &str, offset: usize, hash: &str) -> Res<Vec<u8>> {
        let (file, _, size, current) = self.locate(id, key)?;
        if current != hash || offset >= size {
            return Err("Music asset changed".into());
        }
        let mut chunk = vec![0; BLOCK.min(size - offset)];
        file.read_exact_at(&mut chunk, offset as u64)?;
        Ok(chunk)
    }
}

#[tauri::command]
pub fn music_list(library: State<'_, Library>) -> Reply<Vec<String>> {
    library.run(|c| c.list())
}
#[tauri::command]
pub fn music_stage(
    library: State<'_, Library>,
    id: String,
    token: String,
    manifest: Manifest,
) -> Reply<()> {
    library.run(|c| c.stage(id, token, manifest))
}
#[tauri::command]
pub fn music_chunk(library: State<'_, Library>, request: Request<'_>) -> Reply<()> {
    let header = |k: &str| {
        request
            .headers()
            .get(k)
            .and_then(|v| v.to_str().ok())
            .ok_or("Missing music ID")
    };
    let number = |k: &str| {
        header(k)?
            .parse::<usize>()
            .map_err(|_| "Invalid music offset")
    };
    let token = header("x-music-token")?;
    let index = number("x-music-index")?;
    let offset = number("x-music-offset")?;
    let InvokeBody::Raw(data) = request.body() else {
        return Err("Invalid music block");
    };
    library.run(|c| c.chunk(token, index, offset, data))
}
#[tauri::command]
pub fn music_abort(library: State<'_, Library>, token: String) -> Reply<()> {
    library.run(|c| {
        c.batches.remove(&token);
        Ok(())
    })
}
#[tauri::command]
pub fn music_commit(
    library: State<'_, Library>,
    id: String,
    token: Option<String>,
    item: String,
    remove: Vec<String>,
    only_new: Option<bool>,
) -> Reply<bool> {
    library.run(|c| {
        c.commit(
            &id,
            token.as_deref(),
            &item,
            remove,
            only_new.unwrap_or(false),
        )
    })
}
#[tauri::command]
pub fn music_info(library: State<'_, Library>, id: String, key: String) -> Reply<(usize, String)> {
    library.run(|c| c.info(&id, &key))
}
#[tauri::command]
pub fn music_read(
    library: State<'_, Library>,
    id: String,
    key: String,
    offset: usize,
    hash: String,
) -> Reply<Response> {
    library.run(|c| c.read(&id, &key, offset, &hash).map(Response::new))
}
#[tauri::command]
pub fn music_purge(library: State<'_, Library>, id: String) -> Reply<()> {
    library.run(|c| c.purge(&id))
}
#[tauri::command]
pub fn music_reveal(library: State<'_, Library>, id: String, key: String) -> Reply<()> {
    let path = library.run(|c| Ok(c.locate(&id, &key)?.1))?;
    if Command::new("/usr/bin/open")
        .arg("-R")
        .arg(path)
        .status()
        .is_ok_and(|s| s.success())
    {
        return Ok(());
    }
    Err("Cannot reveal file")
}
#[tauri::command]
pub fn music_free(library: State<'_, Library>) -> Option<u64> {
    let dir = library.run(|c| Ok(c.files.clone())).ok()?;
    let output = Command::new("/bin/df").arg("-Pk").arg(dir).output().ok()?;
    if !output.status.success() {
        return None;
    }
    std::str::from_utf8(&output.stdout)
        .ok()?
        .lines()
        .nth(1)?
        .split_whitespace()
        .nth(3)?
        .parse::<u64>()
        .ok()?
        .checked_mul(1024)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    pub(super) const TOKEN: &str = "142fe5e5-58cc-43de-9a38-d8f6867e18ca";
    pub(super) struct Fixture(pub(super) PathBuf);
    impl Fixture {
        pub(super) fn new() -> Self {
            Self::new_in(std::env::temp_dir())
        }
        pub(super) fn new_in(parent: PathBuf) -> Self {
            let stamp = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let root = parent.join(format!(
                "score-along-music-test-{}-{stamp}",
                std::process::id()
            ));
            fs::create_dir(&root).unwrap();
            Self(root.canonicalize().unwrap())
        }
        fn open(&self) -> Catalog {
            Catalog::open(&self.0).unwrap()
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    pub(super) fn hash(data: &[u8]) -> String {
        format!("{:x}", Sha256::digest(data))
    }
    fn item(id: &str, version: u32) -> String {
        serde_json::json!({ "id": id, "version": version }).to_string()
    }
    pub(super) fn stage(c: &mut Catalog, id: &str, files: &[(&str, &[u8])]) {
        let manifest = files
            .iter()
            .map(|(key, data)| (key.to_string(), data.len(), hash(data)))
            .collect();
        c.stage(id.to_string(), TOKEN.to_string(), manifest)
            .unwrap();
        for (index, (_, data)) in files.iter().enumerate() {
            for (n, bytes) in data.chunks(BLOCK).enumerate() {
                c.chunk(TOKEN, index, n * BLOCK, bytes).unwrap();
            }
        }
    }

    #[test]
    fn restart_keeps_index_and_chunks_then_only_removes_requested_assets() {
        let fixture = Fixture::new();
        let mut c = fixture.open();
        let audio = vec![3; BLOCK + 9];
        let id = hash(&audio);
        stage(
            &mut c,
            &id,
            &[
                ("original.flac", &audio),
                ("v1.json", b"{}"),
                ("v1.pcm", b"123"),
            ],
        );
        assert!(c.list().unwrap().is_empty());
        c.commit(&id, Some(TOKEN), &item(&id, 1), vec![], false)
            .unwrap();
        c.commit(&id, None, &item(&id, 2), vec!["v1.pcm".into()], false)
            .unwrap();
        drop(c);
        let mut c = fixture.open();
        assert_eq!(c.list().unwrap(), [item(&id, 2)]);
        assert_eq!(
            c.info(&id, "original.flac").unwrap(),
            (audio.len(), id.clone())
        );
        for offset in [0, BLOCK] {
            assert_eq!(
                c.read(&id, "original.flac", offset, &id).unwrap(),
                &audio[offset..audio.len().min(offset + BLOCK)]
            );
        }
        assert!(c.info(&id, "v1.pcm").is_err());
        assert_eq!(c.read(&id, "v1.json", 0, &hash(b"{}")).unwrap(), b"{}");
        stage(&mut c, &id, &[("v1.json", b"[]")]);
        c.commit(&id, Some(TOKEN), &item(&id, 3), vec![], false)
            .unwrap();
        assert!(c.read(&id, "v1.json", 0, &hash(b"{}")).is_err());
        assert_eq!(fs::read_dir(&c.files).unwrap().count(), 2);
        c.purge(&id).unwrap();
        assert!(c.list().unwrap().is_empty());
        assert_eq!(fs::read_dir(&c.files).unwrap().count(), 0);
    }

    #[test]
    fn restore_preserves_newer_edits_committed_by_another_window() {
        let fixture = Fixture::new();
        let mut backup = fixture.open();
        let mut live = fixture.open();
        let id = hash(b"song");
        stage(&mut backup, &id, &[("v.json", b"backup")]);
        live.commit(&id, None, &item(&id, 2), vec![], false)
            .unwrap();
        assert!(!backup
            .commit(&id, Some(TOKEN), &item(&id, 1), vec![], true)
            .unwrap());
        assert_eq!(backup.list().unwrap(), [item(&id, 2)]);
        assert_eq!(fs::read_dir(&backup.files).unwrap().count(), 0);
    }

    #[test]
    fn invalid_and_incomplete_writes_leave_previous_data_intact() {
        let fixture = Fixture::new();
        let mut c = fixture.open();
        let id = hash(b"a");
        stage(&mut c, &id, &[("original.mp3", b"a")]);
        c.commit(&id, Some(TOKEN), &item(&id, 1), vec![], false)
            .unwrap();
        for (key, size) in [
            ("original.mp3", 2),
            ("ORIGINAL.flac", 2),
            ("v.json", FILE_LIMIT + 1),
            ("v.json", 0),
            ("../x", 1),
        ] {
            assert!(c
                .stage(
                    id.clone(),
                    TOKEN.into(),
                    vec![(key.into(), size, hash(b"zz"))]
                )
                .is_err());
        }
        for data in [b"X".as_slice(), b"XY"] {
            c.stage(
                id.clone(),
                TOKEN.into(),
                vec![("v.json".into(), 2, hash(b"zz"))],
            )
            .unwrap();
            assert!(c.chunk(TOKEN, 0, 1, data).is_err());
            assert!(c.chunk(TOKEN, 0, 0, b"123").is_err());
            c.chunk(TOKEN, 0, 0, data).unwrap();
            assert!(c
                .commit(
                    &id,
                    Some(TOKEN),
                    &item(&id, 2),
                    vec!["original.mp3".into()],
                    false
                )
                .is_err());
        }
        assert!(c
            .commit(&id, None, &item(&hash(b"x"), 2), vec![], false)
            .is_err());
        assert_eq!(c.list().unwrap(), [item(&id, 1)]);
        assert_eq!(c.read(&id, "original.mp3", 0, &id).unwrap(), b"a");
        assert_eq!(fs::read_dir(&c.files).unwrap().count(), 1);
    }

    #[test]
    fn interrupted_promotion_rolls_back_all_mappings_and_reclaims_orphan() {
        let fixture = Fixture::new();
        let mut c = fixture.open();
        let id = hash(b"a");
        stage(&mut c, &id, &[("v.json", b"old")]);
        c.commit(&id, Some(TOKEN), &item(&id, 1), vec![], false)
            .unwrap();
        let blocked = c.files.join(asset_name("v.pcm", &hash(b"pcm")).unwrap());
        fs::create_dir(&blocked).unwrap();
        stage(&mut c, &id, &[("v.json", b"new"), ("v.pcm", b"pcm")]);
        assert!(c
            .commit(&id, Some(TOKEN), &item(&id, 2), vec![], false)
            .is_err());
        fs::remove_dir(blocked).unwrap();
        drop(c);
        let c = fixture.open();
        assert_eq!(c.list().unwrap(), [item(&id, 1)]);
        assert_eq!(c.read(&id, "v.json", 0, &hash(b"old")).unwrap(), b"old");
        assert!(c.info(&id, "v.pcm").is_err());
        assert_eq!(fs::read_dir(&c.files).unwrap().count(), 1);
    }

    #[test]
    fn purge_respects_shared_cover_and_in_flight_batches() {
        let fixture = Fixture::new();
        let mut c = fixture.open();
        let (first, second) = (hash(b"a"), hash(b"b"));
        for id in [&first, &second] {
            stage(&mut c, id, &[("cover.jpg", b"cover")]);
            c.commit(id, Some(TOKEN), &item(id, 1), vec![], false)
                .unwrap();
        }
        stage(&mut c, &first, &[("v.pcm", b"new")]);
        c.purge(&first).unwrap();
        assert!(c
            .commit(&first, Some(TOKEN), &item(&first, 2), vec![], false)
            .is_err());
        assert_eq!(
            c.read(&second, "cover.jpg", 0, &hash(b"cover")).unwrap(),
            b"cover"
        );
        c.purge(&second).unwrap();
        assert_eq!(fs::read_dir(&c.files).unwrap().count(), 0);
    }

    #[test]
    fn rejects_traversal_symlinks_and_unsupported_or_missing_index() {
        assert!(!uuid("../library"));
        assert!(!uuid("142fe5e5-58cc-43de-9a38-d8f6867e/8ca"));
        for key in ["/tmp/track", "..", ".part", "x\\y", "v\0", "a..b"] {
            assert!(!valid_key(key));
        }
        let fixture = Fixture::new();
        let mut c = fixture.open();
        let id = hash(b"X");
        let user_file = fixture.0.join("source");
        fs::write(&user_file, b"X").unwrap();
        stage(&mut c, &id, &[("original.bin", b"X")]);
        c.commit(&id, Some(TOKEN), &item(&id, 1), vec![], false)
            .unwrap();
        let managed = c.files.join(asset_name("original.bin", &id).unwrap());
        fs::remove_file(&managed).unwrap();
        symlink(&user_file, &managed).unwrap();
        assert!(c.read(&id, "original.bin", 0, &id).is_err());
        c.purge(&id).unwrap();
        assert_eq!(fs::read(&user_file).unwrap(), b"X");
        c.db.pragma_update(None, "user_version", 2).unwrap();
        drop(c);
        assert!(Catalog::open(&fixture.0).is_err());
        fs::remove_file(fixture.0.join("index.sqlite3")).unwrap();
        fs::write(&managed, b"X").unwrap();
        assert!(Catalog::open(&fixture.0).is_err());
        assert_eq!(fs::read(&managed).unwrap(), b"X");
    }
}
