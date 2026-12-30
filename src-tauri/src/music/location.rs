//! Only AppKit can propose a new parent directory. Keep the old library
//! authoritative until a complete, verified snapshot has been published.
use super::{copy, open, Catalog, Library, Reply, SAFE_OPEN};
use serde::{Deserialize, Serialize};
use std::{
    ffi::{CStr, CString, OsStr},
    fs::{self, File},
    io::{ErrorKind, Read, Write},
    os::unix::{
        ffi::OsStrExt,
        fs::{DirBuilderExt, MetadataExt, OpenOptionsExt},
    },
    path::{Path, PathBuf},
    process::Command,
};
use tauri::{Manager, State};

const NAME: &str = "ScoreAlong Music";
const MARKER: &str = ".scorealong-id";
const MISSING: &str = "unavailable";
const FAILED: &str = "failed";
type Identity = (u64, u64);

fn identity(path: &Path) -> Reply<Identity> {
    let m = open(path).and_then(|f| f.metadata()).map_err(|_| MISSING)?;
    Ok((m.dev(), m.ino()))
}

// Closing an extra descriptor for SQLite's index can release its POSIX locks.
fn index_id(path: &Path) -> Reply<Identity> {
    let meta = path.symlink_metadata().map_err(|_| MISSING)?;
    if !meta.is_file() || meta.len() == 0 {
        return Err(MISSING);
    }
    Ok((meta.dev(), meta.ino()))
}

fn sync_dir(path: &Path) -> Reply<()> {
    open(path)
        .and_then(|dir| dir.sync_all())
        .map_err(|_| FAILED)
}

fn nonce() -> Reply<String> {
    let mut bytes = [0u8; 16];
    File::open("/dev/urandom")
        .and_then(|mut f| f.read_exact(&mut bytes))
        .map_err(|_| FAILED)?;
    Ok(format!("{:032x}", u128::from_ne_bytes(bytes)))
}

#[derive(Serialize, Deserialize)]
struct Setting {
    path: PathBuf,
    marker: String,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Location {
    path: PathBuf,
    is_default: bool,
    available: bool,
    backup: Option<PathBuf>,
}

#[derive(Serialize, Debug)]
pub struct Choice {
    path: PathBuf,
    token: String,
}

pub(super) struct Pending {
    choice: Choice,
    source: PathBuf,
    parent: Identity,
}

// Every open catalog holds a shared lock on the same local file, including
// catalogs on removable volumes. A move needs exclusive use of all of them.
struct Lock(File);

impl Drop for Lock {
    fn drop(&mut self) {
        // Release explicitly even if a concurrently spawning helper briefly
        // inherits this descriptor before exec closes it.
        let _ = self.0.unlock();
    }
}

pub(super) struct Lease {
    _lock: Lock,
    index: Identity,
    files: Identity,
}

impl Library {
    fn preference(&self) -> PathBuf {
        self.root.with_file_name("music-location-v1.json")
    }

    fn lock_file(&self) -> Reply<File> {
        File::options()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .mode(0o600)
            .custom_flags(SAFE_OPEN)
            .open(self.root.with_file_name(".music-location.lock"))
            .map_err(|_| MISSING)
    }

    fn setting(&self) -> Reply<Option<Setting>> {
        if self.verifying {
            return Ok(None);
        }
        let file = match open(&self.preference()) {
            Ok(file) => file,
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err(MISSING),
        };
        let cfg: Setting = serde_json::from_reader(file.take(16384)).map_err(|_| MISSING)?;
        if !cfg.path.is_absolute()
            || (cfg.path != self.root && cfg.path.file_name() != Some(OsStr::new(NAME)))
            || cfg.marker.len() != 32
            || !cfg.marker.bytes().all(|c| c.is_ascii_hexdigit())
        {
            return Err(MISSING);
        }
        Ok(Some(cfg))
    }

    fn resolve(&self) -> Reply<PathBuf> {
        let Some(cfg) = self.setting()? else {
            return Ok(self.root.clone());
        };
        // Never initialize an empty library on a missing/replaced volume.
        let mut id = String::new();
        open(&cfg.path.join(MARKER))
            .and_then(|f| f.take(33).read_to_string(&mut id))
            .map_err(|_| MISSING)?;
        if id != cfg.marker
            || !open(&cfg.path.join("files"))
                .and_then(|f| f.metadata())
                .is_ok_and(|m| m.is_dir())
            || index_id(&cfg.path.join("index.sqlite3")).is_err()
        {
            return Err(MISSING);
        }
        Ok(cfg.path)
    }

    pub(super) fn current<'a>(&self, state: &'a mut Option<Catalog>) -> Reply<&'a mut Catalog> {
        if let Some(c) = state.as_ref() {
            if let Some(lease) = &c.lease {
                if identity(&c.files) != Ok(lease.files)
                    || index_id(&c.files.with_file_name("index.sqlite3")) != Ok(lease.index)
                {
                    state.take();
                }
            }
        }
        if state.is_none() {
            let lock = if self.verifying {
                None
            } else {
                let file = self.lock_file()?;
                file.try_lock_shared().map_err(|_| "busy")?;
                Some(Lock(file))
            };
            let mut c = Catalog::open(&self.resolve()?).map_err(|_| MISSING)?;
            if let Some(file) = lock {
                c.lease = Some(Lease {
                    _lock: file,
                    index: index_id(&c.files.with_file_name("index.sqlite3"))?,
                    files: identity(&c.files)?,
                });
            }
            *state = Some(c);
        }
        Ok(state.as_mut().unwrap())
    }

    fn location(&self) -> Reply<Location> {
        let mut state = self.catalog.try_lock().map_err(|_| "busy")?;
        let available = self.current(&mut state).is_ok();
        let path = self
            .setting()?
            .map_or_else(|| self.root.clone(), |s| s.path);
        Ok(Location {
            is_default: path == self.root,
            path,
            available,
            backup: None,
        })
    }

    fn propose(&self, parent: Option<&Path>) -> Reply<Choice> {
        if self.verifying {
            return Err("invalid");
        }
        let source = self
            .run(|c| Ok(c.files.parent().ok_or(MISSING)?.to_path_buf()))
            .map_err(|_| MISSING)?;
        let path = if let Some(folder) = parent {
            if !folder.symlink_metadata().is_ok_and(|m| m.is_dir()) {
                return Err("invalid");
            }
            folder.canonicalize().map_err(|_| MISSING)?.join(NAME)
        } else {
            self.root.clone()
        };
        let parent = check_destination(&source, &path)?;
        let token = nonce()?;
        let choice = Choice {
            path: path.clone(),
            token: token.clone(),
        };
        *self.pending.lock().map_err(|_| "busy")? = Some(Pending {
            choice,
            source,
            parent,
        });
        Ok(Choice { path, token })
    }

    fn apply(&self, token: &str) -> Reply<Location> {
        if self.verifying {
            return Err("invalid");
        }
        let plan = self
            .pending
            .lock()
            .map_err(|_| "busy")?
            .take()
            .filter(|p| p.choice.token == token)
            .ok_or("invalid")?;
        let transfer = self.archive.try_lock().map_err(|_| "busy")?;
        let mut state = self.catalog.try_lock().map_err(|_| "busy")?;
        if transfer.is_some() || state.as_ref().is_some_and(|c| !c.batches.is_empty()) {
            return Err("busy");
        }
        let active = self.current(&mut state)?;
        let old_index = index_id(&active.files.with_file_name("index.sqlite3"))?;
        drop(state.take());
        let lock = self.lock_file()?;
        lock.try_lock().map_err(|_| "busy")?;
        let _exclusive = Lock(lock);
        let source = self.resolve()?;
        let path = plan.choice.path;
        if source != plan.source
            || index_id(&source.join("index.sqlite3"))? != old_index
            || check_destination(&source, &path)? != plan.parent
        {
            return Err(MISSING);
        }
        let catalog = Catalog::open(&source).map_err(|_| MISSING)?;
        let marker = nonce()?;
        let mut stage = Staging::new(path.with_file_name(format!(".scorealong-{marker}")))?;
        copy::snapshot(&catalog, &stage.path)?;
        drop(catalog);
        write_new(&stage.path.join(MARKER), marker.as_bytes())?;
        if check_destination(&source, &path)? != plan.parent
            || identity(&stage.path)? != stage.id
            || index_id(&source.join("index.sqlite3"))? != old_index
        {
            return Err(MISSING);
        }
        sync_dir(&stage.path)?;
        rename_new(&stage.path, &path)?;
        stage.path = path.clone();
        sync_dir(path.parent().ok_or("invalid")?)?;
        if identity(&path)? != stage.id {
            return Err(MISSING);
        }
        drop(Catalog::open(&path).map_err(|_| FAILED)?);
        let cfg = Setting {
            path: path.clone(),
            marker,
        };
        let temp = self
            .root
            .with_file_name(format!(".music-location-{}.tmp", cfg.marker));
        // Atomic switch. A crash on either side leaves a usable complete library.
        write_new(&temp, &serde_json::to_vec(&cfg).map_err(|_| FAILED)?)?;
        if fs::rename(&temp, self.preference()).is_err() {
            let _ = fs::remove_file(temp);
            return Err(FAILED);
        }
        stage.published = true;
        let backup = source.with_file_name(format!(
            "{}.backup-{}",
            source.file_name().unwrap().to_string_lossy(),
            &cfg.marker[..12]
        ));
        let backup = if sync_dir(self.root.parent().unwrap()).is_ok()
            && index_id(&source.join("index.sqlite3")) == Ok(old_index)
            && rename_new(&source, &backup).is_ok()
        {
            backup
        } else {
            source
        };
        Ok(Location {
            is_default: path == self.root,
            path,
            available: true,
            backup: Some(backup),
        })
    }
}

fn check_destination(source: &Path, path: &Path) -> Reply<Identity> {
    let parent = path.parent().ok_or("invalid")?;
    if path.to_str().is_none() || path.starts_with(source) || source.starts_with(path) {
        return Err("invalid");
    }
    if !matches!(fs::symlink_metadata(path), Err(e) if e.kind() == ErrorKind::NotFound) {
        return Err("conflict");
    }
    identity(parent)
}

fn write_new(path: &Path, bytes: &[u8]) -> Reply<()> {
    let mut file = File::options()
        .create_new(true)
        .write(true)
        .mode(0o600)
        .custom_flags(SAFE_OPEN)
        .open(path)
        .map_err(|_| FAILED)?;
    if file.write_all(bytes).and_then(|_| file.sync_all()).is_err() {
        let _ = fs::remove_file(path);
        return Err(FAILED);
    }
    Ok(())
}

// Darwin RENAME_EXCL never replaces an existing directory, even an empty one.
fn rename_new(from: &Path, to: &Path) -> Reply<()> {
    extern "C" {
        fn renamex_np(
            from: *const std::ffi::c_char,
            to: *const std::ffi::c_char,
            flags: u32,
        ) -> i32;
    }
    let a = CString::new(from.as_os_str().as_bytes()).map_err(|_| "invalid")?;
    let b = CString::new(to.as_os_str().as_bytes()).map_err(|_| "invalid")?;
    if unsafe { renamex_np(a.as_ptr(), b.as_ptr(), 4) } == 0 {
        return Ok(());
    }
    Err(
        if std::io::Error::last_os_error().kind() == ErrorKind::AlreadyExists {
            "conflict"
        } else {
            FAILED
        },
    )
}

struct Staging {
    path: PathBuf,
    id: Identity,
    published: bool,
}
impl Staging {
    fn new(path: PathBuf) -> Reply<Self> {
        fs::DirBuilder::new()
            .mode(0o700)
            .create(&path)
            .map_err(|_| FAILED)?;
        Ok(Self {
            id: identity(&path)?,
            path,
            published: false,
        })
    }
}
impl Drop for Staging {
    fn drop(&mut self) {
        if !self.published && identity(&self.path) == Ok(self.id) {
            let _ = fs::remove_dir_all(&self.path);
        }
    }
}

fn choose() -> Reply<Option<PathBuf>> {
    extern "C" {
        fn studio_music_folder(path: *mut std::ffi::c_char, size: usize) -> i32;
    }
    let mut path = [0u8; 4096];
    match unsafe { studio_music_folder(path.as_mut_ptr().cast(), path.len()) } {
        0 => Ok(None),
        1 => {
            let path = CStr::from_bytes_until_nul(&path).map_err(|_| "invalid")?;
            Ok(Some(PathBuf::from(OsStr::from_bytes(path.to_bytes()))))
        }
        _ => Err("invalid"),
    }
}

#[tauri::command]
pub async fn music_location(library: State<'_, Library>) -> Reply<Location> {
    library.location()
}
#[tauri::command]
pub async fn music_folder_pick(library: State<'_, Library>, reset: bool) -> Reply<Option<Choice>> {
    if library.verifying {
        return Err("invalid");
    }
    library.pending.lock().map_err(|_| "busy")?.take();
    if reset {
        return library.propose(None).map(Some);
    }
    let Some(parent) = tauri::async_runtime::spawn_blocking(choose)
        .await
        .map_err(|_| FAILED)??
    else {
        return Ok(None);
    };
    library.propose(Some(&parent)).map(Some)
}
#[tauri::command]
pub async fn music_folder_apply(app: tauri::AppHandle, token: String) -> Reply<Location> {
    tauri::async_runtime::spawn_blocking(move || app.state::<Library>().apply(&token))
        .await
        .map_err(|_| FAILED)?
}
#[tauri::command]
pub async fn music_folder_reveal(library: State<'_, Library>) -> Reply<()> {
    if library.verifying {
        return Err("invalid");
    }
    let path = library
        .run(|c| Ok(c.files.parent().ok_or(MISSING)?.to_path_buf()))
        .map_err(|_| MISSING)?;
    if Command::new("/usr/bin/open")
        .arg(path)
        .status()
        .is_ok_and(|s| s.success())
    {
        Ok(())
    } else {
        Err(FAILED)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::music::tests::{hash, stage, Fixture, TOKEN};
    use std::os::unix::fs::symlink;

    fn insert(library: &Library) -> String {
        let audio = b"fixture";
        let id = hash(audio);
        let item = serde_json::json!({
            "schema": 1, "id": id, "original": "original.mp3", "bytes": audio.len(),
            "current": TOKEN, "versions": [{"id":TOKEN, "resultBytes":2, "leadBytes":4}],
            "deletedAt": 43, "links": [{"version":TOKEN, "score":"existing"}]
        })
        .to_string();
        library
            .run(|c| {
                stage(
                    c,
                    &id,
                    &[
                        ("original.mp3", audio),
                        (&format!("{TOKEN}.json"), b"{}"),
                        (&format!("{TOKEN}.pcm"), b"1234"),
                    ],
                );
                c.commit(&id, Some(TOKEN), &item, vec![], false)
            })
            .unwrap();
        item
    }

    #[test]
    fn migrate_restart_and_restore_default_keep_reviews_assets_and_both_backups() {
        let home = Fixture::new();
        // Optionally exercise a second mounted volume. Only create and clean
        // our own temporary child, never use that volume's existing library.
        let disk = match std::env::var_os("SCOREALONG_TEST_MUSIC_PARENT") {
            Some(parent) => {
                let fixture = Fixture::new_in(parent.into());
                assert_ne!(
                    identity(&home.0).unwrap().0,
                    identity(&fixture.0).unwrap().0
                );
                fixture
            }
            None => Fixture::new(),
        };
        let library = Library::new(home.0.clone(), false);
        let item = insert(&library);
        assert!(library.location().unwrap().is_default);
        let plan = library.propose(Some(&disk.0)).unwrap();
        let moved = library.apply(&plan.token).unwrap();
        assert!(!moved.is_default);
        assert_eq!(moved.path, disk.0.join(NAME));
        assert_eq!(
            Catalog::open(&moved.backup.unwrap())
                .unwrap()
                .list()
                .unwrap(),
            [item.clone()]
        );
        assert_eq!(library.apply(&plan.token).unwrap_err(), "invalid");
        drop(library);
        let library = Library::new(home.0.clone(), false);
        assert_eq!(library.location().unwrap().path, moved.path);
        assert_eq!(library.run(|c| c.list()).unwrap(), [item.clone()]);
        let reset = library.propose(None).unwrap();
        let done = library.apply(&reset.token).unwrap();
        assert!(done.is_default && done.available);
        assert!(done.backup.unwrap().join("files").is_dir());
        drop(library);
        let library = Library::new(home.0.clone(), false);
        assert!(library.location().unwrap().is_default);
        assert_eq!(library.run(|c| c.list()).unwrap(), [item]);
        assert_eq!(
            library
                .run(|c| c.read(
                    &hash(b"fixture"),
                    &format!("{TOKEN}.pcm"),
                    0,
                    &hash(b"1234")
                ))
                .unwrap(),
            b"1234"
        );
    }

    #[test]
    fn missing_volume_or_substituted_folder_never_creates_a_second_library() {
        let home = Fixture::new();
        let disk = Fixture::new();
        let library = Library::new(home.0.clone(), false);
        let item = insert(&library);
        let plan = library.propose(Some(&disk.0)).unwrap();
        library.apply(&plan.token).unwrap();
        assert!(library.location().unwrap().available);
        let offline = disk.0.join("offline");
        fs::rename(&plan.path, &offline).unwrap();
        assert!(!library.location().unwrap().available);
        assert!(!plan.path.exists() && !library.root.exists());
        fs::create_dir(&plan.path).unwrap();
        assert!(library.run(|c| c.list()).is_err());
        assert!(fs::read_dir(&plan.path).unwrap().next().is_none());
        fs::remove_dir(&plan.path).unwrap();
        fs::rename(offline, &plan.path).unwrap();
        assert_eq!(library.run(|c| c.list()).unwrap(), [item]);
    }

    #[test]
    fn stale_confirmation_symlinks_and_existing_destinations_are_refused() {
        let home = Fixture::new();
        let disk = Fixture::new();
        let library = Library::new(home.0.clone(), false);
        assert!(library.location().unwrap().available);
        assert_eq!(library.propose(Some(&library.root)).unwrap_err(), "invalid");
        let plan = library.propose(Some(&disk.0)).unwrap();
        assert_eq!(library.apply("wrong").unwrap_err(), "invalid");
        assert!(library.apply(&plan.token).is_err());
        let plan = library.propose(Some(&disk.0)).unwrap();
        fs::create_dir(&plan.path).unwrap();
        assert_eq!(library.apply(&plan.token).unwrap_err(), "conflict");
        fs::remove_dir(&plan.path).unwrap();
        symlink(&home.0, &plan.path).unwrap();
        assert_eq!(library.propose(Some(&disk.0)).unwrap_err(), "conflict");
        assert_eq!(library.propose(Some(&plan.path)).unwrap_err(), "invalid");
        assert!(library.location().unwrap().is_default);
        let isolated = Library::new(home.0.clone(), true);
        assert!(isolated.propose(None).is_err());
        assert!(isolated.apply("wrong").is_err());
    }

    #[test]
    fn other_session_pending_upload_and_corruption_cannot_change_the_location() {
        let home = Fixture::new();
        let disk = Fixture::new();
        let library = Library::new(home.0.clone(), false);
        let item = insert(&library);
        let other = Library::new(home.0.clone(), false);
        assert!(other.location().unwrap().available);
        let plan = library.propose(Some(&disk.0)).unwrap();
        assert_eq!(library.apply(&plan.token).unwrap_err(), "busy");
        drop(other);
        let plan = library.propose(Some(&disk.0)).unwrap();
        library
            .run(|c| {
                stage(c, &hash(b"new"), &[("original.mp3", b"new")]);
                Ok(())
            })
            .unwrap();
        assert_eq!(library.apply(&plan.token).unwrap_err(), "busy");
        library.clear_transfers();
        let plan = library.propose(Some(&disk.0)).unwrap();
        fs::write(
            library
                .root
                .join("files")
                .join(format!("{}.original.mp3", hash(b"fixture"))),
            b"damaged",
        )
        .unwrap();
        assert!(library.apply(&plan.token).is_err());
        assert!(fs::read_dir(&disk.0).unwrap().next().is_none());
        assert!(library.location().unwrap().is_default);
        assert_eq!(library.run(|c| c.list()).unwrap(), [item]);
    }
}
