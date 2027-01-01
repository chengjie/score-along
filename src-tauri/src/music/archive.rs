//! Stream a user-selected music backup or FLAC export. No WebView-supplied paths,
//! temporary output next to its destination and no overwrite until success.
use super::{open, uuid, Library, Reply, Res, BLOCK, FILE_LIMIT, SAFE_OPEN};
use std::{
    ffi::{CStr, CString, OsStr},
    fs::{self, File},
    io::Write,
    os::unix::{
        ffi::OsStrExt,
        fs::{FileExt, MetadataExt, OpenOptionsExt},
    },
    path::{Path, PathBuf},
};
use tauri::{
    ipc::{InvokeBody, Request, Response},
    State,
};

const MAGIC: &[u8] = b"SAMUSIC1";
const INVALID: &str = "Invalid music backup";

fn choose(writing: bool, flac: Option<&CStr>) -> Reply<Option<PathBuf>> {
    #[link(name = "UniformTypeIdentifiers", kind = "framework")]
    extern "C" {
        fn studio_music_archive(
            writing: bool,
            flac: *const std::ffi::c_char,
            path: *mut std::ffi::c_char,
            size: usize,
        ) -> i32;
    }
    let mut path = [0u8; 4096];
    let name = flac.map_or(std::ptr::null(), CStr::as_ptr);
    match unsafe { studio_music_archive(writing, name, path.as_mut_ptr().cast(), path.len()) } {
        0 => Ok(None),
        1 => {
            let path = CStr::from_bytes_until_nul(&path).map_err(|_| INVALID)?;
            Ok(Some(PathBuf::from(OsStr::from_bytes(path.to_bytes()))))
        }
        _ => Err(INVALID),
    }
}

pub(super) struct Transfer {
    token: String,
    file: File,
    bytes: u64,
    flac: bool,
    output: Option<(PathBuf, PathBuf)>,
}
impl Transfer {
    fn begin(token: String, path: &Path, writing: bool, flac: bool) -> Res<Self> {
        let extension = if flac { "flac" } else { "samusic" };
        if (flac && !writing)
            || !uuid(&token)
            || !path
                .extension()
                .is_some_and(|s| s.eq_ignore_ascii_case(extension))
        {
            return Err(INVALID.into());
        }
        let (file, bytes, output) = if writing {
            let temp = path.with_file_name(format!(".scorealong-{token}.tmp"));
            let file = File::options()
                .create_new(true)
                .write(true)
                .mode(0o600)
                .custom_flags(SAFE_OPEN)
                .open(&temp)?;
            (file, 0, Some((temp, path.to_path_buf())))
        } else {
            let file = open(path)?;
            let meta = file.metadata()?;
            if !meta.is_file() || meta.len() < 12 {
                return Err(INVALID.into());
            }
            let mut prefix = [0u8; 8];
            file.read_exact_at(&mut prefix, 0)?;
            if prefix != MAGIC {
                return Err(INVALID.into());
            }
            (file, meta.len(), None)
        };
        Ok(Self {
            token,
            file,
            bytes,
            flac,
            output,
        })
    }
    fn append(&mut self, offset: u64, data: &[u8]) -> Res<()> {
        if self.output.is_none()
            || self.bytes != offset
            || data.is_empty()
            || data.len() > BLOCK
            || (self.flac && self.bytes + data.len() as u64 > FILE_LIMIT as u64)
            || (offset == 0 && !data.starts_with(if self.flac { b"fLaC" } else { MAGIC }))
        {
            return Err(INVALID.into());
        }
        self.file.write_all(data)?;
        self.bytes += data.len() as u64;
        Ok(())
    }
    fn read(&self, offset: u64, length: usize) -> Res<Vec<u8>> {
        if self.output.is_some()
            || !(1..=BLOCK).contains(&length)
            || self.bytes.saturating_sub(offset) < length as u64
        {
            return Err(INVALID.into());
        }
        let mut data = vec![0; length];
        self.file.read_exact_at(&mut data, offset)?;
        Ok(data)
    }
    fn save(&mut self) -> Res<()> {
        let (temp, path) = self.output.as_ref().ok_or(INVALID)?;
        let staged = open(temp)?.metadata()?;
        let file = self.file.metadata()?;
        if self.bytes < (if self.flac { 43 } else { 12 })
            || file.len() != self.bytes
            || staged.ino() != file.ino()
            || staged.dev() != file.dev()
        {
            return Err(INVALID.into());
        }
        self.file.sync_all()?;
        fs::rename(temp, path)?;
        self.output.take();
        Ok(())
    }
}
impl Drop for Transfer {
    fn drop(&mut self) {
        if let Some((temp, _)) = &self.output {
            if temp.parent().is_some_and(|dir| open(dir).is_ok()) {
                let _ = fs::remove_file(temp);
            }
        }
    }
}

#[tauri::command]
pub async fn music_archive_begin(
    library: State<'_, Library>,
    token: String,
    writing: bool,
    flac: Option<String>,
) -> Reply<Option<u64>> {
    // A suggested filename only. The user chooses the actual destination.
    if flac.as_ref().is_some_and(|name| {
        !writing
            || name.len() > 240
            || !name.ends_with(".flac")
            || name.contains(['/', '\\', ':'])
            || name.chars().any(char::is_control)
    }) || !uuid(&token)
    {
        return Err(INVALID);
    }
    let root = library.run(|c| Ok(c.files.parent().ok_or(INVALID)?.to_path_buf()))?;
    let is_flac = flac.is_some();
    let path = if crate::verifying() {
        root.join(if is_flac {
            "Stem.flac"
        } else {
            "Music.samusic"
        })
    } else {
        let name = flac.map(CString::new).transpose().map_err(|_| INVALID)?;
        let choice = tauri::async_runtime::spawn_blocking(move || choose(writing, name.as_deref()))
            .await
            .map_err(|_| INVALID)??;
        let Some(path) = choice else { return Ok(None) };
        let dir = path
            .parent()
            .ok_or(INVALID)?
            .canonicalize()
            .map_err(|_| INVALID)?;
        if dir.starts_with(&root) {
            return Err(INVALID);
        }
        dir.join(path.file_name().ok_or(INVALID)?)
    };
    let mut guard = library.archive.lock().map_err(|_| INVALID)?;
    if guard.is_some() || !library.run(|c| Ok(c.files.parent() == Some(&root)))? {
        return Err(INVALID);
    }
    let transfer = Transfer::begin(token, &path, writing, is_flac).map_err(|_| INVALID)?;
    let size = transfer.bytes;
    *guard = Some(transfer);
    Ok(Some(size))
}

#[tauri::command]
pub fn music_archive_append(library: State<'_, Library>, request: Request<'_>) -> Reply<()> {
    let header = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|h| h.to_str().ok())
            .ok_or(INVALID)
    };
    let token = header("x-music-token")?;
    let offset = header("x-music-offset")?
        .parse::<u64>()
        .map_err(|_| INVALID)?;
    let InvokeBody::Raw(data) = request.body() else {
        return Err(INVALID);
    };
    let mut guard = library.archive.lock().map_err(|_| INVALID)?;
    let transfer = guard.as_mut().filter(|t| t.token == token).ok_or(INVALID)?;
    transfer.append(offset, data).map_err(|_| INVALID)
}

#[tauri::command]
pub fn music_archive_read(
    library: State<'_, Library>,
    token: String,
    offset: u64,
    length: usize,
) -> Reply<Response> {
    let guard = library.archive.lock().map_err(|_| INVALID)?;
    let transfer = guard.as_ref().filter(|t| t.token == token).ok_or(INVALID)?;
    transfer
        .read(offset, length)
        .map(Response::new)
        .map_err(|_| INVALID)
}

#[tauri::command]
pub fn music_archive_close(library: State<'_, Library>, token: String, save: bool) -> Reply<()> {
    let mut guard = library.archive.lock().map_err(|_| INVALID)?;
    if !guard.as_ref().is_some_and(|t| t.token == token) {
        return Err(INVALID);
    }
    let mut transfer = guard.take().ok_or(INVALID)?;
    if save {
        transfer.save().map_err(|_| INVALID)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn backup_cancel_preserves_existing_file_and_success_roundtrips() {
        let token = "8decc4a2-a2a5-417d-8b32-5d9dab284dbc";
        let base = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("score-along-backup-test-{}", std::process::id()));
        fs::create_dir(&base).unwrap();
        let path = base.join("data.samusic");
        fs::write(&path, b"prior").unwrap();
        assert!(Transfer::begin(token.into(), &path, false, false).is_err());
        let mut writer = Transfer::begin(token.into(), &path, true, false).unwrap();
        assert!(writer.append(0, b"invalid").is_err());
        writer.append(0, b"SAMUSIC1....").unwrap();
        drop(writer);
        assert_eq!(fs::read(&path).unwrap(), b"prior");
        let mut writer = Transfer::begin(token.into(), &path, true, false).unwrap();
        writer.append(0, b"SAMUSIC1....").unwrap();
        assert!(writer.append(1, b"data").is_err());
        writer.append(12, b"data").unwrap();
        writer.save().unwrap();
        let reader = Transfer::begin(token.into(), &path, false, false).unwrap();
        assert_eq!(reader.read(12, 4).unwrap(), b"data");
        assert!(reader.read(12, 5).is_err());
        assert!(Transfer::begin(token.into(), &path, true, true).is_err());
        let path = base.join("song.flac");
        assert!(Transfer::begin(token.into(), &path, false, true).is_err());
        let mut writer = Transfer::begin(token.into(), &path, true, true).unwrap();
        assert!(writer.append(0, MAGIC).is_err());
        let mut data = [0u8; 48];
        data[..4].copy_from_slice(b"fLaC");
        writer.append(0, &data).unwrap();
        writer.save().unwrap();
        assert_eq!(fs::read(&path).unwrap(), data);
        fs::remove_dir_all(base).unwrap();
    }
}
