// Neither a filesystem path nor a download URL may come from JavaScript.
mod github;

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
use tauri::ipc::Channel;

const APP: &str = "ScoreAlong.app";
const BINARY: &str = "Contents/MacOS/score-along";
// Follow the installed build, including an Intel build running under Rosetta.
#[cfg(target_arch = "aarch64")]
const ARCH: &str = "arm64";
#[cfg(target_arch = "x86_64")]
const ARCH: &str = "x86_64";
const ARCH_MISMATCH: &str = "更新包与当前应用的处理器架构不匹配。";
const PUBLIC: &[u8] = include_bytes!("../update-public.pem");
const CURRENT: &str = env!("CARGO_PKG_VERSION");
const MAX_ARCHIVE: u64 = 512 << 20;
const MAX_SIGNATURE: u64 = 4096;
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
fn archive(v: &str, arch: &str) -> String {
    format!("ScoreAlong-{v}-{arch}.zip")
}
fn verify_architecture(actual: &str, expected: &str) -> Result<()> {
    // Each release archive is for exactly one architecture.
    if actual != expected {
        return Err(ARCH_MISMATCH.into());
    }
    Ok(())
}
fn err(e: io::Error) -> String {
    format!("无法访问更新文件，请检查磁盘空间及目录权限。{e}")
}
#[tauri::command]
pub async fn check_github_update() -> Result<github::Info> {
    if crate::verifying() {
        return Err("自检模式禁止更新".into());
    }
    tauri::async_runtime::spawn_blocking(|| github::check(&github::client()))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
pub fn open_github_releases() -> Result<()> {
    if crate::verifying() {
        return Err("自检模式禁止更新".into());
    }
    run(
        Command::new("/usr/bin/open")
            .arg("https://github.com/chengjie/score-along/releases/latest"),
        "无法打开 GitHub 发布页。",
    )?;
    Ok(())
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

fn prepare(
    tmp: &Path,
    identifier: &str,
    v: &str,
    download: impl FnOnce(&Path, &Path) -> Result<()>,
) -> Result<PathBuf> {
    let zip = tmp.join("app.zip");
    let sig = tmp.join("app.sig");
    let key = tmp.join("public.pem");
    fs::write(&key, PUBLIC).map_err(err)?;
    download(&zip, &sig)?;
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
    let archs = run(
        Command::new("/usr/bin/lipo").arg("-archs").arg(&bin),
        ARCH_MISMATCH,
    )?;
    verify_architecture(&archs, ARCH)?;
    for path in [zip, sig, key] {
        fs::remove_file(path).map_err(err)?;
    }
    launch_check(&bin, v)?;
    Ok(app)
}
pub(crate) fn swap(old: &Path, new: &Path) -> Result<()> {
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
    old: &Path,
    identifier: &str,
    current: &str,
    v: &str,
    download: impl FnOnce(&Path, &Path) -> Result<()>,
    launch: impl FnOnce(&Path) -> Result<()>,
) -> Result<PathBuf> {
    if !matches!((version(v), version(current)), (Some(next), Some(base)) if next > base) {
        return Err("更新已变化，请重新检查".into());
    }
    let _guard = INSTALL.try_lock().map_err(|_| "正在更新")?;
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
    let previous = match prepare(&tmp, identifier, v, download).and_then(|app| {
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
pub async fn install_github_update(
    app: tauri::AppHandle,
    version: String,
    progress: Channel<u8>,
) -> Result<()> {
    if crate::verifying() {
        return Err("自检模式禁止更新".into());
    }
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
        install(
            &old,
            &identifier,
            CURRENT,
            &version,
            |zip, sig| {
                github::download(&github::client(), &version, zip, sig, |percent| {
                    let _ = progress.send(percent);
                })
            },
            |target| {
                run(
                    Command::new("/usr/bin/open").arg("-n").arg(target),
                    "无法启动新版，已回退",
                )?;
                Ok(())
            },
        )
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
    fn update_requires_the_exact_single_architecture() {
        for arch in ["arm64", "x86_64"] {
            for actual in ["arm64", "x86_64", "arm64e", "x86_64h", "x86_64 arm64", ""] {
                assert_eq!(verify_architecture(actual, arch).is_ok(), actual == arch);
            }
        }
    }

    #[test]
    fn versions_are_strict_and_ordered() {
        for bad in ["2", "1.0", "02.1.1", "2.0.0.0", "3.2.a", "/tmp", "3.0.+1"] {
            assert!(version(bad).is_none())
        }
        assert!(version("2.10.0") > version("2.9.9"))
    }

    #[test]
    fn reject_old_or_invalid_versions_before_downloading() {
        for v in ["2.9.9", "2.10.0", "3.0", "../3.0.0"] {
            let result = install(
                Path::new(APP),
                "test.scorealong",
                "2.10.0",
                v,
                |_, _| panic!("must not download"),
                |_| panic!("must not launch"),
            );
            assert_eq!(result.unwrap_err(), "更新已变化，请重新检查");
        }
    }
    #[test]
    #[ignore = "run through scripts/verify-update.sh against a disposable install"]
    fn signed_upgrade() {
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
        let file = dir.join(archive(CURRENT, ARCH));
        let saved = fs::read(&file).unwrap();
        fs::write(&file, b"truncated").unwrap();
        // Only the isolated release test supplies fixtures in place of GitHub downloads.
        let fixture = |zip: &Path, sig: &Path| {
            fs::copy(&file, zip).map_err(err)?;
            fs::copy(dir.join(format!("{}.sig", archive(CURRENT, ARCH))), sig).map_err(err)?;
            Ok(())
        };
        assert!(
            install(&old, identifier, &from, CURRENT, fixture, |_| Ok(()))
                .unwrap_err()
                .contains("签名无效")
        );
        verify_identity(&old, identifier, &from).unwrap();
        fs::write(&file, saved).unwrap();
        assert_eq!(
            install(&old, identifier, &from, CURRENT, fixture, |_| Err(
                "simulate launch failure".into()
            ))
            .unwrap_err(),
            "simulate launch failure"
        );
        verify_identity(&old, identifier, &from).unwrap();
        let previous = install(&old, identifier, &from, CURRENT, fixture, |target| {
            verify_identity(target, identifier, CURRENT)
        })
        .unwrap();
        verify_identity(&previous, identifier, &from).unwrap();
        verify_identity(&old, identifier, CURRENT).unwrap();
        assert!(install(&old, identifier, CURRENT, CURRENT, fixture, |_| Ok(())).is_err());
    }
}
