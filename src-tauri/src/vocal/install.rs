//! Offline imports use a fixed directory layout. No filename, hash or size
//! supplied by a pack is trusted; only the compiled manifest names are read.
use super::{manifest, manifest_key, Capabilities, FileInfo, Manifest, Res, MODELS};
use sha2::{Digest, Sha256};
use std::{
    ffi::CStr,
    fs::{self, File},
    io::{self, Read},
    os::unix::{
        ffi::OsStrExt,
        fs::{DirBuilderExt, OpenOptionsExt},
    },
    path::{Component, Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

const INVALID: &str = "模型目录不完整或校验失败，请选择包含完整模型的文件夹。";
const STORAGE: &str = "无法安装模型，请检查磁盘空间和目录权限。";
const PICKER: &str = "无法打开模型文件夹选择窗口。";
// Darwin sys/fcntl.h. Reject symlinks in *any* component (including game/)
// and avoid blocking on a substituted FIFO.
const O_NOFOLLOW_ANY: i32 = 0x20000000;
const O_NONBLOCK: i32 = 4;

pub(super) fn location(data: PathBuf) -> PathBuf {
    data.join("voice-models").join(manifest_key())
}

fn open(path: &Path) -> io::Result<File> {
    File::options()
        .read(true)
        .custom_flags(O_NOFOLLOW_ANY | O_NONBLOCK)
        .open(path)
}

fn input(dir: &Path, name: &str, info: &FileInfo) -> Option<impl Read> {
    if !Path::new(name)
        .components()
        .all(|p| matches!(p, Component::Normal(_)))
    {
        return None;
    }
    let file = open(&dir.join(name)).ok()?;
    let meta = file.metadata().ok()?;
    (meta.is_file() && meta.len() == info.bytes).then(|| file.take(info.bytes + 1))
}

pub(super) fn valid(dir: &Path, name: &str, info: &FileInfo) -> bool {
    let Some(mut file) = input(dir, name, info) else {
        return false;
    };
    let mut hash = Sha256::new();
    io::copy(&mut file, &mut hash).ok() == Some(info.bytes)
        && format!("{:x}", hash.finalize()) == info.sha256
}

fn ensure_private_dir(dir: &Path) -> Res<()> {
    if !dir.try_exists().map_err(|_| STORAGE)? {
        ensure_private_dir(dir.parent().ok_or(STORAGE)?)?;
        fs::DirBuilder::new()
            .mode(0o700)
            .create(dir)
            .map_err(|_| STORAGE)?;
    }
    if !open(dir)
        .and_then(|f| f.metadata())
        .is_ok_and(|m| m.is_dir())
    {
        return Err(STORAGE.into());
    }
    Ok(())
}

fn install(folder: &Path, target: &Path, files: &Manifest) -> Res<()> {
    // /var and /tmp are system symlinks on macOS. Resolve the user's chosen
    // source root once, keeping the selected directory and every file below
    // it subject to the no-symlink checks.
    if !folder.symlink_metadata().is_ok_and(|m| m.is_dir()) {
        return Err(INVALID.into());
    }
    let folder = folder.canonicalize().map_err(|_| INVALID)?;
    let parent = target.parent().ok_or(STORAGE)?;
    ensure_private_dir(parent)?;
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| STORAGE)?
        .as_nanos();
    let stage = parent.join(format!(".install-{}-{stamp}", std::process::id()));
    fs::DirBuilder::new()
        .mode(0o700)
        .create(&stage)
        .map_err(|_| STORAGE)?;
    let result = (|| {
        for (name, info) in files {
            let mut from = input(&folder, name, info).ok_or(INVALID)?;
            let dest = stage.join(name);
            ensure_private_dir(dest.parent().ok_or(STORAGE)?)?;
            let mut to = File::options()
                .create_new(true)
                .write(true)
                .mode(0o600)
                .open(dest)
                .map_err(|_| STORAGE)?;
            let len = io::copy(&mut from, &mut to).map_err(|_| STORAGE)?;
            to.sync_all().map_err(|_| STORAGE)?;
            // Check the staged copy itself. The source may be removable media.
            if len != info.bytes || !valid(&stage, name, info) {
                return Err(INVALID.to_owned());
            }
        }
        match target.symlink_metadata() {
            Ok(m) if m.is_dir() => {
                crate::update::swap(target, &stage).map_err(|_| STORAGE.to_owned())
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                fs::rename(&stage, target).map_err(|_| STORAGE.to_owned())
            }
            _ => Err(STORAGE.to_owned()),
        }
    })();
    // After a successful swap this is the old pack. On error it contains
    // only the incomplete import. Never remove the active directory.
    let _ = fs::remove_dir_all(&stage);
    result
}

pub fn install_cli(identifier: &str, folder: PathBuf) -> Res<()> {
    let home = std::env::home_dir()
        .filter(|p| p.is_absolute())
        .ok_or(STORAGE)?;
    let data = home
        .canonicalize()
        .map_err(|_| STORAGE)?
        .join("Library/Application Support")
        .join(identifier);
    install(&folder, &location(data), manifest())
}

pub(super) fn pick_and_install() -> Res<Option<Capabilities>> {
    if crate::verifying() {
        return Err(PICKER.into());
    }
    extern "C" {
        fn studio_model_folder(path: *mut std::ffi::c_char, size: usize) -> i32;
    }
    let mut path = [0u8; 4096];
    match unsafe { studio_model_folder(path.as_mut_ptr().cast(), path.len()) } {
        0 => return Ok(None),
        1 => {}
        _ => return Err(PICKER.into()),
    }
    let path = CStr::from_bytes_until_nul(&path).map_err(|_| PICKER)?;
    let folder = Path::new(std::ffi::OsStr::from_bytes(path.to_bytes()));
    let mut models = MODELS
        .get()
        .ok_or(STORAGE)?
        .write()
        .unwrap_or_else(|e| e.into_inner());
    install(
        folder,
        models.installed.as_deref().ok_or(STORAGE)?,
        manifest(),
    )?;
    models.selected.take();
    models
        .tiny
        .get_mut()
        .unwrap_or_else(|e| e.into_inner())
        .take();
    Ok(Some(models.caps().clone()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    struct Fixture {
        root: PathBuf,
        source: PathBuf,
        target: PathBuf,
        files: Manifest,
    }
    impl Fixture {
        fn new() -> Self {
            use std::sync::atomic::{AtomicUsize, Ordering};
            // Parallel fixtures can be created on the same clock tick.
            static SERIAL: AtomicUsize = AtomicUsize::new(0);
            let id = SERIAL.fetch_add(1, Ordering::Relaxed);
            let stamp = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let root = std::env::temp_dir().canonicalize().unwrap().join(format!(
                "scorealong-models-{}-{stamp}-{id}",
                std::process::id()
            ));
            let source = root.join("选中的模型 文件夹");
            let target = location(root.join("data"));
            fs::create_dir_all(source.join("game")).unwrap();
            let files = ["crepe-tiny.onnx", "game/encoder.onnx"]
                .into_iter()
                .map(|name| {
                    fs::write(source.join(name), b"test").unwrap();
                    (
                        name.into(),
                        FileInfo {
                            bytes: 4,
                            sha256: format!("{:x}", Sha256::digest(b"test")),
                        },
                    )
                })
                .collect();
            Self {
                root,
                source,
                target,
                files,
            }
        }
        fn run(&self) -> Res<()> {
            install(&self.source, &self.target, &self.files)
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    #[test]
    fn offline_import_replaces_only_after_all_files_verify() {
        let f = Fixture::new();
        fs::write(f.source.join("ignored"), "ignored").unwrap();
        f.run().unwrap();
        assert!(!f.target.join("ignored").exists());
        let name = "game/encoder.onnx";
        let source = f.source.join(name);
        let target = f.target.join(name);
        for invalid in ["oops", "oversize", ""] {
            fs::write(&source, invalid).unwrap();
            assert_eq!(f.run().unwrap_err(), INVALID);
            assert_eq!(fs::read(&target).unwrap(), b"test");
        }
        fs::remove_file(&source).unwrap();
        assert_eq!(f.run().unwrap_err(), INVALID);
        assert_eq!(fs::read(&target).unwrap(), b"test");
        fs::write(&target, "damaged").unwrap();
        fs::write(source, "test").unwrap();
        f.run().unwrap();
        assert_eq!(fs::read(target).unwrap(), b"test");
        assert_eq!(fs::read_dir(f.target.parent().unwrap()).unwrap().count(), 1);
    }

    #[test]
    fn refuses_paths_outside_the_model_directories() {
        let f = Fixture::new();
        let tiny = f.source.join("crepe-tiny.onnx");
        let other = f.root.join("other");
        fs::rename(&tiny, &other).unwrap();
        symlink(&other, &tiny).unwrap();
        assert_eq!(f.run().unwrap_err(), INVALID);
        fs::remove_file(&tiny).unwrap();
        fs::rename(&other, &tiny).unwrap();
        let game = f.source.join("game");
        fs::rename(&game, &other).unwrap();
        symlink(&other, &game).unwrap();
        assert_eq!(f.run().unwrap_err(), INVALID);
        assert!(!f.target.exists());
        fs::remove_file(&game).unwrap();
        fs::rename(&other, &game).unwrap();
        symlink(&f.source, &other).unwrap();
        assert_eq!(install(&other, &f.target, &f.files).unwrap_err(), INVALID);
        let info = f.files.values().next().unwrap();
        assert!(!valid(
            &f.source,
            "../选中的模型 文件夹/crepe-tiny.onnx",
            info
        ));
        assert!(!valid(&f.source, tiny.to_str().unwrap(), info));
        symlink(&f.source, &f.target).unwrap();
        assert_eq!(f.run().unwrap_err(), STORAGE);
        assert!(f.target.is_symlink());
        fs::remove_file(&f.target).unwrap();
        let parent = f.target.parent().unwrap();
        fs::remove_dir(parent).unwrap();
        symlink(&f.source, parent).unwrap();
        assert_eq!(f.run().unwrap_err(), STORAGE);
        assert_eq!(fs::read(&tiny).unwrap(), b"test");
    }
}
