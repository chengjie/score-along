//! Copy only catalogued files into an unpublished, private directory. The
//! caller owns staging and publishes it only after every check has succeeded.
use super::*;

fn target_error(error: impl Into<Box<dyn std::error::Error>>) -> &'static str {
    let error = error.into();
    if error
        .downcast_ref::<std::io::Error>()
        .is_some_and(|e| matches!(e.raw_os_error(), Some(28 | 69))) // Darwin ENOSPC / EDQUOT
        || error
            .downcast_ref::<rusqlite::Error>()
            .is_some_and(|e| e.sqlite_error_code() == Some(rusqlite::ErrorCode::DiskFull))
    {
        "space"
    } else {
        "failed"
    }
}

fn check_index(db: &Connection) -> Res<()> {
    let version: i64 = db.pragma_query_value(None, "user_version", |r| r.get(0))?;
    let integrity: String = db.query_row("PRAGMA integrity_check(1)", [], |row| row.get(0))?;
    if version != 1 || integrity != "ok" || db.prepare("PRAGMA foreign_key_check")?.exists([])? {
        return Err("Invalid music index".into());
    }
    Ok(())
}

// Foreign keys protect assets -> tracks. Check the reverse references in
// the JSON too, including cached vocals and inactive analysis versions.
fn check_track(source: &Catalog, id: &str, item: &str) -> Res<()> {
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Song {
        schema: u32,
        id: String,
        original: String,
        bytes: usize,
        versions: Vec<Version>,
        current: Option<String>,
        last_version: Option<String>,
        stems: Option<Stems>,
    }
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Stems {
        id: String,
        engine: String,
        vocals_bytes: usize,
        instrumental_bytes: usize,
        harmony_bytes: Option<usize>,
    }
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Version {
        id: String,
        result_bytes: usize,
        lead_bytes: usize,
    }
    if item.len() > 4 * BLOCK {
        return Err("Invalid music metadata".into());
    }
    let song: Song = serde_json::from_str(item)?;
    if song.schema != 1
        || song.id != id
        || !original(&song.original)
        || source.info(id, &song.original)?.0 != song.bytes
    {
        return Err("Invalid music original".into());
    }
    if let Some(stems) = song.stems {
        if !uuid(&stems.id)
            || (stems.engine == "trio") != stems.harmony_bytes.is_some()
            || source.info(id, &format!("{}.vocals.flac", stems.id))?.0 != stems.vocals_bytes
            || source
                .info(id, &format!("{}.instrumental.flac", stems.id))?
                .0
                != stems.instrumental_bytes
        {
            return Err("Invalid separated music tracks".into());
        }
        if let Some(bytes) = stems.harmony_bytes {
            if source.info(id, &format!("{}.harmony.flac", stems.id))?.0 != bytes {
                return Err("Invalid separated music tracks".into());
            }
        }
    }
    let mut ids = HashSet::new();
    for version in &song.versions {
        if !uuid(&version.id)
            || !ids.insert(version.id.as_str())
            || source.info(id, &format!("{}.json", version.id))?.0 != version.result_bytes
            || (version.lead_bytes > 0
                && source.info(id, &format!("{}.pcm", version.id))?.0 != version.lead_bytes)
        {
            return Err("Invalid music version".into());
        }
    }
    if ids.is_empty() != song.current.is_none()
        || [song.current, song.last_version]
            .iter()
            .flatten()
            .any(|key| !ids.contains(key.as_str()))
    {
        return Err("Missing music version".into());
    }
    Ok(())
}

fn copy_file(from: &Path, to: &Path, size: usize, digest: &str, buf: &mut [u8]) -> Reply<()> {
    let input = open(from).map_err(|_| "unavailable")?;
    let meta = input.metadata().map_err(|_| "unavailable")?;
    if !meta.is_file() || meta.len() != size as u64 {
        return Err("unavailable");
    }
    let mut output = File::options()
        .write(true)
        .create_new(true)
        .custom_flags(SAFE_OPEN)
        .mode(0o600)
        .open(to)
        .map_err(target_error)?;
    for offset in (0..size).step_by(BLOCK) {
        let chunk = &mut buf[..BLOCK.min(size - offset)];
        input
            .read_exact_at(chunk, offset as u64)
            .map_err(|_| "unavailable")?;
        output.write_all(chunk).map_err(target_error)?;
    }
    output.sync_all().map_err(target_error)?;
    // Hash the bytes read back from the new path against the stored digest.
    let saved = open(to).map_err(target_error)?;
    let staged = saved.metadata().map_err(target_error)?;
    let written = output.metadata().map_err(target_error)?;
    if staged.dev() != written.dev() || staged.ino() != written.ino() || staged.len() != size as u64
    {
        return Err("failed");
    }
    let mut hash = Sha256::new();
    for offset in (0..size).step_by(BLOCK) {
        let chunk = &mut buf[..BLOCK.min(size - offset)];
        saved
            .read_exact_at(chunk, offset as u64)
            .map_err(target_error)?;
        hash.update(chunk);
    }
    if format!("{:x}", hash.finalize()) != digest {
        return Err("unavailable");
    }
    Ok(())
}

fn copy_tracks(source: &Catalog, target: &Connection) -> Reply<()> {
    let mut query = source
        .db
        .prepare("SELECT rowid,id,item FROM tracks")
        .map_err(|_| "unavailable")?;
    let mut insert = target
        .prepare("INSERT INTO tracks(rowid,id,item) VALUES(?,?,?)")
        .map_err(target_error)?;
    let rows = query
        .query_map([], |r| r.try_into())
        .map_err(|_| "unavailable")?;
    for row in rows {
        let (rowid, id, item): (i64, String, String) = row.map_err(|_| "unavailable")?;
        check_track(source, &id, &item).map_err(|_| "unavailable")?;
        insert
            .execute(params![rowid, id, item])
            .map_err(target_error)?;
    }
    Ok(())
}

fn copy_assets(source: &Catalog, target: &Connection, files: &Path) -> Reply<()> {
    let mut query = source
        .db
        .prepare("SELECT rowid,id,key,digest,bytes FROM assets")
        .map_err(|_| "unavailable")?;
    let mut insert = target
        .prepare("INSERT INTO assets(rowid,id,key,digest,bytes) VALUES(?,?,?,?,?)")
        .map_err(target_error)?;
    let rows = query
        .query_map([], |r| r.try_into())
        .map_err(|_| "unavailable")?;
    let mut copied = HashMap::new();
    let mut buf = vec![0; BLOCK];
    for row in rows {
        let (rowid, id, key, hash, size): (i64, String, String, String, usize) =
            row.map_err(|_| "unavailable")?;
        let name = asset_name(&key, &hash).map_err(|_| "unavailable")?;
        if !(1..=FILE_LIMIT).contains(&size) || (original(&key) && hash != id) {
            return Err("unavailable");
        }
        if let Some(previous) = copied.insert(name.clone(), size) {
            if previous != size {
                return Err("unavailable");
            }
        } else {
            copy_file(
                &source.files.join(&name),
                &files.join(name),
                size,
                &hash,
                &mut buf,
            )?;
        }
        insert
            .execute(params![rowid, id, key, hash, size])
            .map_err(target_error)?;
    }
    Ok(())
}

pub(super) fn snapshot(source: &Catalog, staging: &Path) -> Reply<()> {
    if !source.batches.is_empty() {
        return Err("failed");
    }
    let directory = open(staging).map_err(target_error)?;
    let root = source.files.parent().ok_or("unavailable")?;
    if staging
        .canonicalize()
        .map_err(target_error)?
        .starts_with(root)
        || fs::read_dir(staging)
            .map_err(target_error)?
            .next()
            .is_some()
    {
        return Err("failed");
    }
    let index = source.files.with_file_name("index.sqlite3");
    if !index.symlink_metadata().is_ok_and(|m| m.is_file())
        || !open(&source.files)
            .and_then(|f| f.metadata())
            .is_ok_and(|m| m.is_dir())
    {
        return Err("unavailable");
    }
    // Keep other writers from replacing assets while the index is being read.
    // An enclosing location switch may already hold BEGIN IMMEDIATE.
    let _guard = if source.db.is_autocommit() {
        Some(
            rusqlite::Transaction::new_unchecked(&source.db, TransactionBehavior::Immediate)
                .map_err(|_| "unavailable")?,
        )
    } else {
        None
    };
    check_index(&source.db).map_err(|_| "unavailable")?;
    // Rebuild only the known schema, keeping the list's rowid order. Copying
    // the live SQLite file would miss uncheckpointed journal/WAL changes.
    let mut dest = Catalog::open(staging).map_err(target_error)?;
    let tx = dest.db.transaction().map_err(target_error)?;
    copy_tracks(source, &tx)?;
    copy_assets(source, &tx, &dest.files)?;
    open(&dest.files)
        .and_then(|dir| dir.sync_all())
        .map_err(target_error)?;
    tx.commit().map_err(target_error)?;
    check_index(&dest.db).map_err(target_error)?;
    dest.db.close().map_err(|(_, e)| target_error(e))?;
    open(&staging.join("index.sqlite3"))
        .and_then(|f| f.sync_all())
        .map_err(target_error)?;
    directory.sync_all().map_err(target_error)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    struct Temp(PathBuf);
    impl Temp {
        fn new() -> Self {
            let stamp = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let root = std::env::temp_dir()
                .join(format!("score-along-copy-{}-{stamp}", std::process::id()));
            fs::DirBuilder::new().mode(0o700).create(&root).unwrap();
            Self(root.canonicalize().unwrap())
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    const TOKEN: &str = "142fe5e5-58cc-43de-9a38-d8f6867e18ca";
    fn add(c: &mut Catalog, audio: &[u8]) -> String {
        let hash = |bytes: &[u8]| format!("{:x}", Sha256::digest(bytes));
        let id = hash(audio);
        let files = [
            ("original.bin".to_string(), audio),
            (format!("{TOKEN}.json"), b"{}"),
            (format!("{TOKEN}.pcm"), b"1234"),
        ];
        let assets = files
            .iter()
            .map(|(key, data)| (key.clone(), data.len(), hash(data)))
            .collect();
        c.stage(id.clone(), TOKEN.to_string(), assets).unwrap();
        for (index, (_, data)) in files.iter().enumerate() {
            for (n, chunk) in data.chunks(BLOCK).enumerate() {
                c.chunk(TOKEN, index, n * BLOCK, chunk).unwrap();
            }
        }
        let item = serde_json::json!({
            "schema":1, "id": id, "original":"original.bin", "bytes":audio.len(),
            "current":TOKEN, "removed":100,
            "versions":[{"id":TOKEN, "resultBytes":2, "leadBytes":4, "reviewed":3}]
        });
        c.commit(&id, Some(TOKEN), &item.to_string(), vec![], false)
            .unwrap();
        id
    }

    #[test]
    fn snapshot_preserves_order_metadata_and_shared_assets_after_reopen() {
        let root = Temp::new();
        let stage = Temp::new();
        let mut source = Catalog::open(&root.0).unwrap();
        let first = add(&mut source, &[1]);
        let second = add(&mut source, &vec![7; BLOCK + 3]);
        source
            .db
            .execute("UPDATE tracks SET rowid=42 WHERE id=?", [&first])
            .unwrap();
        let other = source.files.join("unmanaged");
        fs::write(&other, b"untouched").unwrap();
        source.db.execute_batch("BEGIN IMMEDIATE").unwrap();
        snapshot(&source, &stage.0).unwrap();
        assert!(!source.db.is_autocommit());
        source.db.execute_batch("ROLLBACK").unwrap();
        let mut copy = Catalog::open(&stage.0).unwrap();
        assert_eq!(source.list().unwrap(), copy.list().unwrap());
        assert_eq!(
            copy.db
                .query_row("SELECT rowid FROM tracks WHERE id=?", [&first], |r| r
                    .get::<_, i64>(0))
                .unwrap(),
            42
        );
        assert_eq!(fs::read_dir(&copy.files).unwrap().count(), 4);
        assert_eq!(
            copy.read(&second, "original.bin", BLOCK, &second).unwrap(),
            [7; 3]
        );
        copy.purge(&first).unwrap();
        assert_eq!(source.list().unwrap().len(), 2);
        assert_eq!(fs::read(&other).unwrap(), b"untouched");
    }

    #[test]
    fn verifies_all_stem_references_before_moving_a_library() {
        check_stem_snapshot(false);
        check_stem_snapshot(true);
    }

    fn check_stem_snapshot(trio: bool) {
        let root = Temp::new();
        let mut source = Catalog::open(&root.0).unwrap();
        let id = add(&mut source, b"song");
        let mut item: serde_json::Value = serde_json::from_str(&source.list().unwrap()[0]).unwrap();
        item["stems"] = serde_json::json!({
            "id": TOKEN, "engine": "hq", "vocalsBytes": 5, "instrumentalBytes": 4
        });
        let mut files = vec![
            ("vocals", b"voice".as_slice()),
            ("instrumental", b"inst".as_slice()),
        ];
        if trio {
            item["stems"]["engine"] = "trio".into();
            item["stems"]["harmonyBytes"] = 7.into();
            files.push(("harmony", b"harmony".as_slice()));
        }
        let manifest = files
            .iter()
            .map(|(name, data)| {
                (
                    format!("{TOKEN}.{name}.flac"),
                    data.len(),
                    format!("{:x}", Sha256::digest(data)),
                )
            })
            .collect();
        source.stage(id.clone(), TOKEN.into(), manifest).unwrap();
        for (n, (_, data)) in files.iter().enumerate() {
            source.chunk(TOKEN, n, 0, data).unwrap();
        }
        source
            .commit(&id, Some(TOKEN), &item.to_string(), vec![], false)
            .unwrap();
        let stage = Temp::new();
        snapshot(&source, &stage.0).unwrap();
        let copy = Catalog::open(&stage.0).unwrap();
        for &(name, data) in &files {
            let key = format!("{TOKEN}.{name}.flac");
            let hash = copy.info(&id, &key).unwrap().1;
            assert_eq!(copy.read(&id, &key, 0, &hash).unwrap(), data);
        }
        source
            .db
            .execute(
                "DELETE FROM assets WHERE key=?",
                [format!("{TOKEN}.{}.flac", files.last().unwrap().0)],
            )
            .unwrap();
        assert_eq!(snapshot(&source, &Temp::new().0), Err("unavailable"));
    }

    #[test]
    fn rejects_changed_bytes_links_and_missing_version_references() {
        let root = Temp::new();
        let mut source = Catalog::open(&root.0).unwrap();
        let id = add(&mut source, b"sound");
        let path = source.files.join(format!("{id}.original.bin"));
        fs::write(&path, b"wrong").unwrap();
        assert_eq!(snapshot(&source, &Temp::new().0), Err("unavailable"));
        let outside = root.0.join("outside");
        fs::write(&outside, b"sound").unwrap();
        fs::remove_file(&path).unwrap();
        symlink(&outside, &path).unwrap();
        assert_eq!(snapshot(&source, &Temp::new().0), Err("unavailable"));
        fs::remove_file(&path).unwrap();
        fs::rename(&outside, &path).unwrap();
        source
            .db
            .execute("DELETE FROM assets WHERE key LIKE '%.pcm'", [])
            .unwrap();
        assert_eq!(snapshot(&source, &Temp::new().0), Err("unavailable"));
        assert!(source.db.is_autocommit());
        assert_eq!(fs::read(path).unwrap(), b"sound");
    }

    #[test]
    fn accepts_empty_library_but_never_adopts_or_overwrites_existing_files() {
        let root = Temp::new();
        let stage = Temp::new();
        let source = Catalog::open(&root.0).unwrap();
        assert_eq!(snapshot(&source, &source.files), Err("failed"));
        assert_eq!(fs::read_dir(&source.files).unwrap().count(), 0);
        let link = root.0.join("link");
        symlink(&stage.0, &link).unwrap();
        assert_eq!(snapshot(&source, &link), Err("failed"));
        snapshot(&source, &stage.0).unwrap();
        assert!(Catalog::open(&stage.0).unwrap().list().unwrap().is_empty());
        assert_eq!(snapshot(&source, &stage.0), Err("failed"));
    }
}
