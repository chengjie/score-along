use crate::{storage, Store};
use rusqlite::{Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::{
    fs::OpenOptions,
    io::Write,
    os::unix::fs::OpenOptionsExt,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{Manager, State};

#[derive(Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Preferences {
    a4: u16,
    tolerance: u8,
    top_d: bool,
    low: u8,
    high: u8,
    minutes: u8,
    #[serde(default = "automatic_tone")]
    tone: String,
    #[serde(default = "normal_level")]
    dynamics: String,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Backup {
    version: u8,
    preferences: Preferences,
    attempts: Vec<storage::Attempt>,
}
fn normal_level() -> String {
    "normal".into()
}
fn automatic_tone() -> String {
    "auto".into()
}
fn validate(p: &Preferences) -> Result<(), String> {
    if !matches!(p.a4, 432 | 438..=444)
        || !matches!(p.tolerance, 15 | 25 | 35 | 50)
        || p.low < 36
        || p.high > 98
        || p.low > p.high
        || !matches!(p.dynamics.as_str(), "soft" | "normal" | "accent")
        || !matches!(p.minutes, 5 | 10 | 20)
        || !matches!(
            p.tone.as_str(),
            "auto" | "harmonica" | "piano" | "guitar" | "nylon" | "violin" | "flute" | "pure"
        )
    {
        return Err("偏好设置无效".into());
    }
    Ok(())
}
fn write(db: &Connection, dir: &Path, preferences: Preferences) -> Result<String, String> {
    validate(&preferences)?;
    let backup = Backup {
        version: 1,
        preferences,
        attempts: storage::read(db).map_err(|e| e.to_string())?,
    };
    let bytes = serde_json::to_vec(&backup).map_err(|e| e.to_string())?;
    if bytes.len() > 64 * 1024 * 1024 {
        return Err("备份超过 64 MB".into());
    }
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_nanos();
    let name = format!("ScoreAlong-{stamp}.json");
    let temp = dir.join(format!(".{name}.tmp"));
    let mut f = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&temp)
        .map_err(|e| e.to_string())?;
    f.write_all(&bytes)
        .and_then(|_| f.sync_all())
        .and_then(|_| std::fs::rename(temp, dir.join(&name)))
        .map_err(|e| e.to_string())?;
    Ok(name)
}
fn restore(db: &mut Connection, source: &str) -> Result<(usize, Preferences), String> {
    if source.len() > 64 * 1024 * 1024 {
        return Err("文件过大".into());
    }
    let backup: Backup = serde_json::from_str(source).map_err(|_| "文件格式无效")?;
    if backup.version != 1 {
        return Err("版本不兼容".into());
    }
    validate(&backup.preferences)?;
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;
    let mut count = 0;
    // Read sorts equal timestamps by reverse rowid. Insert oldest first.
    for a in backup.attempts.iter().rev() {
        if storage::merge(&tx, a)? {
            count += 1
        }
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok((count, backup.preferences))
}
#[tauri::command]
pub fn save_backup(
    app: tauri::AppHandle,
    store: State<'_, Store>,
    preferences: Preferences,
) -> Result<String, String> {
    let db = store.0.lock().map_err(|e| e.to_string())?;
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("Backups");
    write(&db, &dir, preferences)
}
#[tauri::command]
pub fn restore_backup(
    store: State<'_, Store>,
    source: String,
) -> Result<(usize, Preferences), String> {
    let mut db = store.0.lock().map_err(|e| e.to_string())?;
    restore(&mut db, &source)
}
#[cfg(test)]
mod tests {
    use super::*;
    fn settings() -> Preferences {
        Preferences {
            a4: 442,
            tolerance: 25,
            top_d: true,
            low: 48,
            high: 67,
            minutes: 10,
            tone: "nylon".into(),
            dynamics: "accent".into(),
        }
    }
    #[test]
    fn legacy_backup_uses_auto_tone_and_unknown_values_are_rejected() {
        let mut json = serde_json::to_value(settings()).unwrap();
        json.as_object_mut().unwrap().remove("tone");
        json.as_object_mut().unwrap().remove("dynamics");
        let mut p: Preferences = serde_json::from_value(json).unwrap();
        assert_eq!(p.tone, "auto");
        assert_eq!(p.dynamics, "normal");
        p.dynamics = "loud".into();
        assert!(validate(&p).is_err());
        p.dynamics = normal_level();
        assert!(validate(&p).is_ok());
        p.tone = "unknown".into();
        assert!(validate(&p).is_err());
    }
    #[test]
    fn copy_upgrade_restore_and_rollback() {
        let temp = std::env::temp_dir().join(format!(
            "score-along-test-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir(&temp).unwrap();
        let copy = temp.join("copy.sqlite3");
        if let Ok(path) = std::env::var("SCOREALONG_TEST_COPY") {
            std::fs::copy(path, &copy).unwrap();
        }
        let mut db = Connection::open(&copy).unwrap();
        if std::env::var("SCOREALONG_TEST_COPY").is_err() {
            db.execute_batch("CREATE TABLE attempts(id TEXT PRIMARY KEY,time INTEGER NOT NULL,skill TEXT NOT NULL,target INTEGER NOT NULL,passed INTEGER NOT NULL,duration INTEGER NOT NULL,score INTEGER NOT NULL);INSERT INTO attempts VALUES ('a',2,'pitch',60,1,3000,85),('b',1,'holes',62,1,0,100);").unwrap();
        }
        let before: i64 = db
            .query_row("SELECT count(*) FROM attempts", [], |r| r.get(0))
            .unwrap();
        storage::init(&mut db).unwrap();
        let file = write(&db, &temp, settings()).unwrap();
        assert!(file.starts_with("ScoreAlong-"));
        let data = std::fs::read_to_string(temp.join(file)).unwrap();
        let mut empty = Connection::open_in_memory().unwrap();
        storage::init(&mut empty).unwrap();
        let mut broken: serde_json::Value = serde_json::from_str(&data).unwrap();
        if before > 0 {
            broken["attempts"][0]["score"] = serde_json::json!(150);
            assert!(restore(&mut empty, &broken.to_string()).is_err());
            assert!(storage::read(&empty).unwrap().is_empty());
        }
        assert_eq!(
            restore(&mut empty, &data).unwrap(),
            (before as usize, settings())
        );
        assert_eq!(restore(&mut empty, &data).unwrap().0, 0);
        assert_eq!(storage::read(&db).unwrap(), storage::read(&empty).unwrap());
        println!("Round trip verified: {before} attempts");
        drop(db);
        std::fs::remove_dir_all(temp).unwrap();
    }
}

// Fixed destination and unique filename. Never use a bank name as a filesystem path.
fn write_harp(dir: &Path, source: &str) -> Result<String, String> {
    if source.len() > 192 * 1024 * 1024
        || !source.starts_with(r#"{"format":"ScoreAlong.Harp","version":1,"#)
    {
        return Err("音色包格式或大小无效".into());
    }
    private_file(dir, "Harp", "json", source)
}
#[tauri::command]
pub fn save_document(
    app: tauri::AppHandle,
    source: String,
    report: bool,
) -> Result<String, String> {
    let dir = app.path().download_dir().map_err(|e| e.to_string())?;
    if report && source.len() <= 1024 * 1024 {
        private_file(&dir, "Report", "txt", &source)
    } else if !report
        && source.len() <= 256 * 1024 * 1024
        && source.starts_with(r#"{"format":"ScoreAlong.Full","version":1,"#)
    {
        private_file(&dir, "Full", "json", &source)
    } else {
        Err("文件格式或大小无效".into())
    }
}
#[tauri::command]
pub fn save_vault(
    app: tauri::AppHandle,
    request: tauri::ipc::Request<'_>,
) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("需要加密文件".into());
    };
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("Backups");
    if crate::verifying() {
        let temp = std::env::temp_dir();
        let file = write_vault(&temp, bytes)?;
        let saved = temp.join(&file);
        let same = std::fs::read(&saved).map_err(|e| e.to_string())? == *bytes;
        std::fs::remove_file(saved).map_err(|e| e.to_string())?;
        if !same {
            return Err("加密快照校验失败".into());
        }
        return Ok(file);
    }
    write_vault(&dir, bytes)
}
fn write_vault(dir: &Path, bytes: &[u8]) -> Result<String, String> {
    if bytes.len() < 52
        || bytes.len() > 256 * 1024 * 1024 + 8192
        || !(bytes.starts_with(b"MSVAULT1") || bytes.starts_with(b"MSVAULT2"))
    {
        return Err("加密文件无效".into());
    }
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    private_bytes(dir, "Vault", "msvault", bytes)
}
#[test]
fn encrypted_copy_requires_binary_header() {
    let dir = std::env::temp_dir();
    assert!(write_vault(&dir, b"plain").is_err());
    let mut data = b"MSVAULT1".to_vec();
    data.resize(73, 0x51);
    let file = write_vault(&dir, &data).unwrap();
    assert!(file.starts_with("ScoreAlong-Vault-") && file.ends_with(".msvault"));
    let path = dir.join(file);
    assert_eq!(std::fs::read(&path).unwrap(), data);
    std::fs::remove_file(path).unwrap()
}
fn private_file(dir: &Path, kind: &str, ext: &str, source: &str) -> Result<String, String> {
    private_bytes(dir, kind, ext, source.as_bytes())
}
#[tauri::command]
pub fn save_wav(app: tauri::AppHandle, pcm: String) -> Result<String, String> {
    let dir = app.path().download_dir().map_err(|e| e.to_string())?;
    private_bytes(&dir, "Take", "wav", &wav(&pcm)?)
}
fn wav(pcm: &str) -> Result<Vec<u8>, String> {
    use base64::Engine;
    if pcm.len() > 35280000 {
        return Err("超过十分钟".into());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(pcm)
        .map_err(|e| e.to_string())?;
    let size = bytes.len() as u32;
    if size == 0 || size % 2 != 0 {
        return Err("录音无效".into());
    }
    let mut out = b"RIFF".to_vec();
    out.extend((36 + size).to_le_bytes());
    out.extend(b"WAVEfmt ");
    for n in [16u32, 65537, 22050, 44100, 1048578] {
        out.extend(n.to_le_bytes())
    }
    out.extend(b"data");
    out.extend(size.to_le_bytes());
    out.extend(bytes);
    Ok(out)
}
#[test]
fn wav_size_and_format() {
    let out = wav("AQA=").unwrap();
    assert_eq!(out.len(), 46);
    assert_eq!(&out[8..12], b"WAVE");
    assert_eq!(&out[24..28], &22050u32.to_le_bytes());
    assert!(wav("AA==").is_err());
}
fn private_bytes(dir: &Path, kind: &str, ext: &str, source: &[u8]) -> Result<String, String> {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_nanos();
    let name = format!("ScoreAlong-{kind}-{stamp}.{ext}");
    let path = dir.join(&name);
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&path)
        .map_err(|e| e.to_string())?;
    if let Err(e) = file.write_all(source).and_then(|_| file.sync_all()) {
        let _ = std::fs::remove_file(&path);
        return Err(e.to_string());
    }
    Ok(name)
}
#[tauri::command]
pub fn export_harp(app: tauri::AppHandle, source: String) -> Result<String, String> {
    let dir = app.path().download_dir().map_err(|e| e.to_string())?;
    write_harp(&dir, &source)
}
#[test]
fn harp_export_is_private_and_does_not_replace_existing_files() {
    use std::os::unix::fs::PermissionsExt;
    let dir = std::env::temp_dir();
    let source = r#"{"format":"ScoreAlong.Harp","version":1,"entries":[]}"#;
    assert!(write_harp(&dir, "bad").is_err());
    let file = write_harp(&dir, source).unwrap();
    assert!(file.starts_with("ScoreAlong-Harp-") && file.ends_with(".json"));
    let a = dir.join(file);
    let b = dir.join(write_harp(&dir, source).unwrap());
    assert_ne!(a, b);
    for path in [a, b] {
        assert_eq!(std::fs::read_to_string(&path).unwrap(), source);
        assert_eq!(
            std::fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600
        );
        std::fs::remove_file(path).unwrap();
    }
}
#[tauri::command]
pub fn save_xml(app: tauri::AppHandle, source: String) -> Result<String, String> {
    if source.len() > 2_000_000 || !source.starts_with("<score-partwise") || source.contains("<!") {
        return Err("谱面无效".into());
    }
    private_file(
        &app.path().download_dir().map_err(|e| e.to_string())?,
        "Score",
        "musicxml",
        &source,
    )
}
#[tauri::command]
pub fn print_sheet(window: tauri::WebviewWindow) -> Result<(), String> {
    window.print().map_err(|e| e.to_string())
}
#[tauri::command]
pub fn read_pdf(bytes: Vec<u8>) -> Result<String, String> {
    extern "C" {
        fn studio_pdf_text(data: *const u8, size: usize, out: *mut u8, capacity: usize) -> i32;
    }
    if !bytes.starts_with(b"%PDF-") || bytes.len() > 4_000_000 {
        return Err("请选择 4MB 以内 PDF".into());
    }
    let mut text = vec![0u8; 1_000_000];
    if unsafe { studio_pdf_text(bytes.as_ptr(), bytes.len(), text.as_mut_ptr(), text.len()) } != 1 {
        return Err("未找到可提取文字，请使用文字简谱或 MusicXML".into());
    }
    text.truncate(text.iter().position(|n| *n == 0).unwrap_or(text.len()));
    String::from_utf8(text).map_err(|e| e.to_string())
}
#[test]
fn pdfkit_extracts_a_text_line() {
    let objects=["<< /Type /Catalog /Pages 2 0 R >>","<< /Type /Pages /Kids [3 0 R] /Count 1 >>","<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>","<< /Length 40 >>\nstream\nBT /F1 18 Tf 30 80 Td (1 - - - |) Tj ET\nendstream","<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
    let mut pdf = "%PDF-1.4\n".to_string();
    let mut xref = "xref\n0 6\n0000000000 65535 f \n".to_string();
    for (i, obj) in objects.iter().enumerate() {
        xref.push_str(&format!("{:010} 00000 n \n", pdf.len()));
        pdf.push_str(&format!("{} 0 obj\n{}\nendobj\n", i + 1, obj));
    }
    pdf.push_str(&format!(
        "{xref}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{}\n%%EOF",
        pdf.len()
    ));
    let mut page = vec![1u8];
    page.extend_from_slice(pdf.as_bytes());
    assert!(scan_bytes(&page).unwrap().starts_with(b"\x89PNG"));
    page[0] = 2;
    assert!(scan_bytes(&page).is_err());
    assert!(read_pdf(pdf.into_bytes()).unwrap().contains("1 - - -"));
    assert!(read_pdf(vec![]).is_err());
}
#[tauri::command]
pub fn scan_page(request: tauri::ipc::Request<'_>) -> Result<tauri::ipc::Response, String> {
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else {
        return Err("无效页面".into());
    };
    scan_bytes(data).map(tauri::ipc::Response::new)
}
fn scan_bytes(data: &[u8]) -> Result<Vec<u8>, String> {
    extern "C" {
        fn studio_scan_page(
            data: *const u8,
            size: usize,
            page: i32,
            out: *mut u8,
            cap: usize,
        ) -> i32;
    }
    if data.len() < 6 || data.len() > 16 * 1024 * 1024 + 1 || !data[1..].starts_with(b"%PDF-") {
        return Err("页面文件无效".into());
    }
    let mut out = vec![0u8; 24 * 1024 * 1024];
    let n = unsafe {
        studio_scan_page(
            data[1..].as_ptr(),
            data.len() - 1,
            data[0] as i32,
            out.as_mut_ptr(),
            out.len(),
        )
    };
    if n <= 0 {
        return Err("请检查页码、页数和复制权限".into());
    }
    out.truncate(n as usize);
    Ok(out)
}
