// Only inspect this application's local release directory. Never accept a path from JavaScript.
use std::{
    ffi::CString,
    fs,
    io::{self, Read},
    os::unix::{ffi::OsStrExt, fs::DirBuilderExt},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::Mutex,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::Manager;

const APP: &str = "ScoreAlong.app";
const ARCHIVE_PREFIX: &str = "ScoreAlong-";
const BINARY: &str = "Contents/MacOS/score-along";
const PUBLIC: &[u8] = include_bytes!("../update-public.pem");
const CURRENT: &str = env!("CARGO_PKG_VERSION");
static INSTALL: Mutex<()> = Mutex::new(());
type Result<T> = std::result::Result<T, String>;
fn version(s: &str) -> Option<[u32; 3]> {
    let nums: [u32; 3] = s
        .split('.')
        .map(|v| v.parse().ok())
        .collect::<Option<Vec<_>>>()?
        .try_into()
        .ok()?;
    (format!("{}.{}.{}", nums[0], nums[1], nums[2]) == s).then_some(nums)
}
fn archive(v: &str) -> String {
    format!("{ARCHIVE_PREFIX}{v}-arm64.zip")
}
fn regular(file: &Path, max: u64) -> bool {
    file.symlink_metadata()
        .is_ok_and(|m| m.is_file() && m.len() > 0 && m.len() <= max)
}
fn newest(folder: &Path, current: &str) -> Result<Option<String>> {
    let base = version(current).ok_or("版本号无效")?;
    let mut found = None;
    for file in fs::read_dir(folder).map_err(err)?.flatten() {
        let name = file.file_name();
        let Some(s) = name
            .to_str()
            .and_then(|v| v.strip_prefix(ARCHIVE_PREFIX))
            .and_then(|v| v.strip_suffix("-arm64.zip"))
        else {
            continue;
        };
        let Some(v) = version(s) else { continue };
        if v > base
            && regular(&file.path(), 512 << 20)
            && regular(&folder.join(format!("{}.sig", archive(s))), 4096)
            && found.as_ref().is_none_or(|(n, _)| v > *n)
        {
            found = Some((v, s.to_owned()))
        }
    }
    Ok(found.map(|(_, s)| s))
}
fn err(e: io::Error) -> String {
    format!("无法访问更新文件，请检查磁盘空间及目录权限。{e}")
}
fn folder(app: &tauri::AppHandle) -> Result<PathBuf> {
    let path = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("Releases");
    fs::create_dir_all(&path).map_err(err)?;
    Ok(path)
}
#[derive(serde::Serialize)]
pub struct Info {
    version: Option<String>,
    folder: PathBuf,
    https: Option<&'static str>,
}
#[tauri::command]
pub fn check_update(app: tauri::AppHandle) -> Result<Info> {
    let dir = folder(&app)?;
    Ok(Info {
        version: newest(&dir, CURRENT)?,
        folder: dir,
        https: option_env!("SCOREALONG_UPDATE_HTTPS").filter(|s| s.starts_with("https://")),
    })
}
fn run(cmd: &mut Command, failure: &str) -> Result<String> {
    let output = cmd.output().map_err(err)?;
    if !output.status.success() {
        return Err(failure.to_string());
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_owned())
}
fn property(app: &Path, key: &str) -> Result<String> {
    run(
        Command::new("/usr/bin/plutil")
            .args(["-extract", key, "raw"])
            .arg(app.join("Contents/Info.plist")),
        "应用信息不完整",
    )
}
fn verify_identity(app: &Path, identifier: &str, v: &str) -> Result<()> {
    if !app.symlink_metadata().is_ok_and(|m| m.is_dir())
        || property(app, "CFBundleIdentifier")? != identifier
        || property(app, "CFBundleShortVersionString")? != v
        || property(app, "CFBundleExecutable")? != "score-along"
    {
        return Err("应用标识、程序名或版本不匹配".into());
    }
    Ok(())
}
fn launch_check(binary: &Path, version: &str) -> Result<()> {
    let mut child = Command::new(binary)
        .arg("--verify-launch")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(err)?;
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(40) {
        if let Some(status) = child.try_wait().map_err(err)? {
            let mut log = String::new();
            child
                .stdout
                .take()
                .ok_or("缺少自检日志")?
                .read_to_string(&mut log)
                .map_err(err)?;
            return if status.success()
                && log
                    .lines()
                    .any(|s| s == format!("SCOREALONG_READY {version}"))
            {
                Ok(())
            } else {
                Err("新版启动自检失败".into())
            };
        }
        std::thread::sleep(Duration::from_millis(100))
    }
    let _ = child.kill();
    let _ = child.wait();
    Err("新版自检超时，保留当前版本".into())
}
fn prepare(dir: &Path, tmp: &Path, identifier: &str, v: &str) -> Result<PathBuf> {
    let file = archive(v);
    let zip = tmp.join("app.zip");
    let sig = tmp.join("app.sig");
    let key = tmp.join("public.pem");
    fs::write(&key, PUBLIC).map_err(err)?;
    fs::copy(dir.join(&file), &zip).map_err(err)?;
    fs::copy(dir.join(format!("{file}.sig")), &sig).map_err(err)?;
    run(
        Command::new("/usr/bin/openssl")
            .args(["dgst", "-sha256", "-verify"])
            .arg(&key)
            .arg("-signature")
            .arg(&sig)
            .arg(&zip),
        "更新签名无效，请获取完整的配套文件",
    )?;
    run(
        Command::new("/usr/bin/ditto")
            .args(["-x", "-k"])
            .arg(&zip)
            .arg(tmp),
        "更新解压失败",
    )?;
    let app = tmp.join(APP);
    verify_identity(&app, identifier, v)?;
    run(
        Command::new("/usr/bin/codesign")
            .args(["--verify", "--deep", "--strict"])
            .arg(&app),
        "新版应用签名无效",
    )?;
    let bin = app.join(BINARY);
    run(
        Command::new("/usr/bin/lipo")
            .arg(&bin)
            .args(["-verify_arch", "arm64"]),
        "需要 Apple Silicon 版本",
    )?;
    for path in [zip, sig, key] {
        fs::remove_file(path).map_err(err)?;
    }
    launch_check(&bin, v)?;
    Ok(app)
}
fn swap(old: &Path, new: &Path) -> Result<()> {
    extern "C" {
        fn renamex_np(a: *const std::ffi::c_char, b: *const std::ffi::c_char, flags: u32) -> i32;
    }
    let a = CString::new(old.as_os_str().as_bytes()).map_err(|e| e.to_string())?;
    let b = CString::new(new.as_os_str().as_bytes()).map_err(|e| e.to_string())?;
    // macOS sys/stdio.h RENAME_SWAP. Both paths exist on the same filesystem.
    if unsafe { renamex_np(a.as_ptr(), b.as_ptr(), 2) } != 0 {
        return Err(err(io::Error::last_os_error()));
    }
    Ok(())
}
fn install(
    dir: &Path,
    old: &Path,
    identifier: &str,
    current: &str,
    v: &str,
    launch: impl FnOnce(&Path) -> Result<()>,
) -> Result<PathBuf> {
    let _guard = INSTALL.try_lock().map_err(|_| "正在更新")?;
    if newest(dir, current)?.as_deref() != Some(v) {
        return Err("更新已变化，请重新检查".into());
    }
    verify_identity(old, identifier, current)?;
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_nanos();
    let tmp = old
        .parent()
        .ok_or("需要可写的应用目录")?
        .join(format!(".ScoreAlong-previous-{current}-{stamp}"));
    fs::DirBuilder::new()
        .mode(0o700)
        .create(&tmp)
        .map_err(err)?;
    let previous = match prepare(dir, &tmp, identifier, v).and_then(|app| {
        verify_identity(old, identifier, current)?;
        swap(old, &app)?;
        Ok(app)
    }) {
        Ok(app) => app,
        Err(e) => {
            let _ = fs::remove_dir_all(&tmp);
            return Err(e);
        }
    };
    if let Err(reason) = launch(old) {
        swap(old, &previous)?;
        let _ = fs::remove_dir_all(&tmp);
        return Err(reason);
    }
    Ok(previous)
}
#[tauri::command]
pub async fn install_update(app: tauri::AppHandle, version: String) -> Result<()> {
    if crate::verifying() {
        return Err("自检模式禁止更新".into());
    }
    let dir = folder(&app)?;
    // Never take the expected bundle identifier from the downloaded archive.
    let identifier = app.config().identifier.clone();
    let exe = std::env::current_exe().map_err(err)?;
    let old = exe
        .ancestors()
        .nth(3)
        .filter(|p| p.file_name().is_some_and(|s| s == APP) && p.join(BINARY) == exe)
        .ok_or("请从可写目录启动 ScoreAlong.app")?
        .to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        install(&dir, &old, &identifier, CURRENT, &version, |target| {
            run(
                Command::new("/usr/bin/open").arg("-n").arg(target),
                "无法启动新版，已回退",
            )?;
            Ok(())
        })
    })
    .await
    .map_err(|e| e.to_string())??;
    app.exit(0);
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn versions_are_strict_and_ordered() {
        for bad in ["2", "1.0", "02.1.1", "2.0.0.0", "3.2.a", "/tmp", "3.0.+1"] {
            assert!(version(bad).is_none())
        }
        assert!(version("2.10.0") > version("2.9.9"))
    }
    #[test]
    fn legacy_update_pairs_are_ignored_even_with_a_higher_version() {
        let dir =
            std::env::temp_dir().join(format!("score-along-legacy-update-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let old = "Music-Studio-6.2.0-arm64.zip";
        for name in [old, "ScoreAlong-1.0.1-arm64.zip"] {
            fs::write(dir.join(name), b"pkg").unwrap();
            fs::write(dir.join(format!("{name}.sig")), b"sig").unwrap();
        }
        assert_eq!(newest(&dir, "1.0.0").unwrap().as_deref(), Some("1.0.1"));
        assert!(newest(&dir, "1.0.1").unwrap().is_none());
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn signed_pair_required_and_downgrades_skipped() {
        let dir =
            std::env::temp_dir().join(format!("score-along-update-test-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        for v in ["2.9.1", "2.10.0", "3.0.0"] {
            fs::write(dir.join(archive(v)), b"pkg").unwrap();
            if v != "3.0.0" {
                fs::write(dir.join(format!("{}.sig", archive(v))), b"sig").unwrap();
            }
        }
        assert_eq!(newest(&dir, "2.0.0").unwrap().as_deref(), Some("2.10.0"));
        assert!(newest(&dir, "2.10.0").unwrap().is_none());
        fs::remove_dir_all(dir).unwrap()
    }
    #[test]
    #[ignore = "run through scripts/verify-update.sh against a disposable install"]
    fn local_upgrade() {
        let dir = PathBuf::from(std::env::var("SCOREALONG_TEST_RELEASE").unwrap());
        assert!(
            dir.starts_with("/private/tmp")
                && dir
                    .file_name()
                    .unwrap()
                    .to_string_lossy()
                    .starts_with("score-along-upgrade-")
        );
        let from = property(&dir.join("target").join(APP), "CFBundleShortVersionString").unwrap();
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let identifier = config["identifier"].as_str().unwrap();
        assert_eq!(from, "0.0.0");
        assert!(version(&from) < version(CURRENT));
        let old = dir.join("target").join(APP);
        assert!(verify_identity(&old, "invalid.test.unrelated", &from).is_err());
        let file = dir.join(archive(CURRENT));
        let saved = fs::read(&file).unwrap();
        fs::write(&file, b"truncated").unwrap();
        assert!(install(&dir, &old, identifier, &from, CURRENT, |_| Ok(()))
            .unwrap_err()
            .contains("签名无效"));
        verify_identity(&old, identifier, &from).unwrap();
        fs::write(file, saved).unwrap();
        assert_eq!(
            install(&dir, &old, identifier, &from, CURRENT, |_| Err(
                "simulate launch failure".into()
            ))
            .unwrap_err(),
            "simulate launch failure"
        );
        verify_identity(&old, identifier, &from).unwrap();
        let previous = install(&dir, &old, identifier, &from, CURRENT, |target| {
            verify_identity(target, identifier, CURRENT)
        })
        .unwrap();
        verify_identity(&previous, identifier, &from).unwrap();
        verify_identity(&old, identifier, CURRENT).unwrap();
        assert!(newest(&dir, CURRENT).unwrap().is_none())
    }
}
