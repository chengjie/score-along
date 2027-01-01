use super::{archive, err, version, Result, ARCH, CURRENT, MAX_ARCHIVE, MAX_SIGNATURE};
use serde::{Deserialize, Serialize};
use std::{
    fs::File,
    io::{self, Read},
    path::Path,
    time::Duration,
};
use ureq::{
    http::{Response, Uri},
    tls::{RootCerts, TlsConfig, TlsProvider},
    Agent, Body,
};

const RELEASES: &str = "https://api.github.com/repos/chengjie/score-along/releases";
const NETWORK: &str = "无法连接 GitHub，请检查网络后重试。";
const LIMITED: &str = "GitHub 暂时限制了请求，请稍后重试。";
const INVALID: &str = "GitHub 发布信息无效，请稍后重试。";
const MISSING: &str = "新版缺少配套的更新包或签名，请前往发布页手动下载。";
const INCOMPLETE: &str = "更新文件下载不完整，请重新检查。";

#[derive(Serialize)]
pub struct Info {
    version: Option<String>,
    arch: &'static str,
    published: bool,
    manual: bool,
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    draft: bool,
    prerelease: bool,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    id: u64,
    name: String,
    state: String,
    size: u64,
}

impl Release {
    fn newer(&self, current: &str) -> Result<Option<&str>> {
        if self.draft || self.prerelease {
            return Err(INVALID.into());
        }
        let v = self.tag_name.strip_prefix('v').ok_or(INVALID)?;
        Ok((version(v).ok_or(INVALID)? > version(current).ok_or("版本号无效")?).then_some(v))
    }

    fn pair(&self, v: &str, arch: &str) -> Option<(&Asset, &Asset)> {
        let file = archive(v, arch);
        let asset = |name: &str, max: u64| {
            self.assets.iter().find(|a| {
                a.name == name && a.state == "uploaded" && a.id != 0 && (1..=max).contains(&a.size)
            })
        };
        Some((
            asset(&file, MAX_ARCHIVE)?,
            asset(&format!("{file}.sig"), MAX_SIGNATURE)?,
        ))
    }
}

pub(super) fn client() -> Agent {
    Agent::config_builder()
        .tls_config(
            TlsConfig::builder()
                .provider(TlsProvider::NativeTls)
                .root_certs(RootCerts::PlatformVerifier)
                .build(),
        )
        .https_only(true)
        .max_redirects(0)
        .http_status_as_error(false)
        .user_agent("ScoreAlong")
        .timeout_connect(Some(Duration::from_secs(10)))
        .timeout_recv_response(Some(Duration::from_secs(20)))
        .timeout_per_read(Some(Duration::from_secs(20)))
        .timeout_global(Some(Duration::from_secs(20)))
        .build()
        .into()
}

fn latest(agent: &Agent) -> Result<Option<Release>> {
    let mut response = agent
        .get(format!("{RELEASES}/latest"))
        .header("Accept", "application/vnd.github+json")
        .call()
        .map_err(|_| NETWORK)?;
    match response.status().as_u16() {
        200 => {
            let bytes = response
                .body_mut()
                .with_config()
                .limit(1 << 20)
                .read_to_vec()
                .map_err(|_| NETWORK)?;
            let release = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
            Ok(Some(release))
        }
        404 => Ok(None),
        403 | 429 => Err(LIMITED.into()),
        _ => Err(NETWORK.into()),
    }
}

pub(super) fn check(agent: &Agent) -> Result<Info> {
    let Some(release) = latest(agent)? else {
        return Ok(Info {
            version: None,
            arch: ARCH,
            published: false,
            manual: false,
        });
    };
    let version = release.newer(CURRENT)?;
    Ok(Info {
        version: version.map(str::to_owned),
        arch: ARCH,
        published: true,
        manual: version.is_some_and(|v| release.pair(v, ARCH).is_none()),
    })
}

// The asset API either serves the file directly or redirects once to GitHub's CDN.
// Do not follow arbitrary links in the release JSON or in redirect responses.
fn asset_redirect(location: &str) -> Result<Uri> {
    let uri: Uri = location.parse().map_err(|_| INVALID)?;
    if uri.scheme_str() == Some("https")
        && matches!(
            uri.authority().map(|a| a.as_str()),
            Some(
                "release-assets.githubusercontent.com"
                    | "objects.githubusercontent.com"
                    | "github-releases.githubusercontent.com"
            )
        )
    {
        Ok(uri)
    } else {
        Err(INVALID.into())
    }
}

fn request_asset(agent: &Agent, uri: Uri) -> Result<Response<Body>> {
    agent
        .get(uri)
        .header("Accept", "application/octet-stream")
        .config()
        .timeout_global(Some(Duration::from_secs(300)))
        .build()
        .call()
        .map_err(|_| NETWORK.into())
}

fn download_asset(
    agent: &Agent,
    asset: &Asset,
    target: &Path,
    progress: impl FnMut(u8),
) -> Result<()> {
    let uri = format!("{RELEASES}/assets/{}", asset.id)
        .parse()
        .map_err(|_| INVALID)?;
    let mut response = request_asset(agent, uri)?;
    if response.status() == 302 {
        let location = response
            .headers()
            .get("location")
            .and_then(|v| v.to_str().ok())
            .ok_or(INVALID)?;
        response = request_asset(agent, asset_redirect(location)?)?;
    }
    match response.status().as_u16() {
        200 => (),
        403 | 429 => return Err(LIMITED.into()),
        404 => return Err(MISSING.into()),
        _ => return Err(NETWORK.into()),
    }
    let mut file = File::create_new(target).map_err(err)?;
    copy_exact(
        response.into_body().into_reader(),
        &mut file,
        asset.size,
        progress,
    )
}

fn copy_exact(
    mut source: impl Read,
    target: &mut impl io::Write,
    size: u64,
    mut progress: impl FnMut(u8),
) -> Result<()> {
    let mut buf = [0; 64 * 1024];
    let mut received = 0;
    let mut percent = 0;
    while received < size {
        let limit = (size - received).min(buf.len() as u64) as usize;
        let n = source.read(&mut buf[..limit]).map_err(|_| INCOMPLETE)?;
        if n == 0 {
            return Err(INCOMPLETE.into());
        }
        target.write_all(&buf[..n]).map_err(err)?;
        received += n as u64;
        let next = (received * 100 / size) as u8;
        if next > percent && next < 100 {
            progress(next);
            percent = next;
        }
    }
    if source.read(&mut buf[..1]).map_err(|_| INCOMPLETE)? != 0 {
        return Err(INCOMPLETE.into());
    }
    progress(100);
    Ok(())
}

pub(super) fn download(
    agent: &Agent,
    v: &str,
    zip: &Path,
    sig: &Path,
    progress: impl FnMut(u8),
) -> Result<()> {
    // Recheck after confirmation. Never silently upgrade to a different version.
    let release = latest(agent)?.ok_or("更新已变化，请重新检查")?;
    if release.newer(CURRENT)? != Some(v) {
        return Err("更新已变化，请重新检查".into());
    }
    let (archive, signature) = release.pair(v, ARCH).ok_or(MISSING)?;
    download_asset(agent, signature, sig, |_| {})?;
    download_asset(agent, archive, zip, progress)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::update::{install, APP};
    use serde_json::{json, Value};
    use std::fs;
    use ureq::{http::Request, middleware::MiddlewareNext, SendBody};

    fn fixture() -> Value {
        json!({
            "tag_name": "v42.0.0", "draft": false, "prerelease": false,
            "assets": [
                {"id": 11, "name": format!("ScoreAlong-42.0.0-{ARCH}.zip"), "state": "uploaded", "size": 3,
                 "browser_download_url": "https://example.org/ignored"},
                {"id": 12, "name": format!("ScoreAlong-42.0.0-{ARCH}.zip.sig"), "state": "uploaded", "size": 3}
            ]
        })
    }

    #[test]
    fn release_pairs_never_mix_architectures_or_fall_back() {
        let mut data = fixture();
        data["assets"] = json!([
            {"id": 1, "name": "ScoreAlong-42.0.0-arm64.zip", "state": "uploaded", "size": 3},
            {"id": 2, "name": "ScoreAlong-42.0.0-arm64.zip.sig", "state": "uploaded", "size": 3},
            {"id": 3, "name": "ScoreAlong-42.0.0-x86_64.zip.sig", "state": "uploaded", "size": 3},
            {"id": 4, "name": "ScoreAlong-42.0.0-x86_64.zip", "state": "uploaded", "size": 3}
        ]);
        for (arch, zip, sig) in [("arm64", 1, 2), ("x86_64", 4, 3)] {
            let mut release: Release = serde_json::from_value(data.clone()).unwrap();
            let (file, signature) = release.pair("42.0.0", arch).unwrap();
            assert_eq!((file.id, signature.id), (zip, sig));
            for missing in [zip, sig] {
                let mut partial: Release = serde_json::from_value(data.clone()).unwrap();
                partial.assets.retain(|a| a.id != missing);
                assert!(partial.pair("42.0.0", arch).is_none());
            }
            release.assets.retain(|a| a.id == zip || a.id == sig);
            assert!(release.pair("42.0.0", arch).is_some());
            let other = if arch == "arm64" { "x86_64" } else { "arm64" };
            assert!(release.pair("42.0.0", other).is_none());
        }
    }

    // Intercept every request, including the CDN hop. No network or signing key required.
    fn mock(status: u16, release: Value) -> Agent {
        Agent::config_builder()
            .middleware(move |req: Request<SendBody>, _: MiddlewareNext| {
                let url = req.uri().to_string();
                let response = Response::builder();
                let body = Body::builder();
                if url == format!("{RELEASES}/latest") {
                    assert_eq!(req.headers()["accept"], "application/vnd.github+json");
                    return Ok(response
                        .status(status)
                        .body(body.data(release.to_string()))?);
                }
                assert_eq!(req.headers()["accept"], "application/octet-stream");
                let cdn = "https://release-assets.githubusercontent.com/example.zip?ticket=1";
                if url == format!("{RELEASES}/assets/11") {
                    return Ok(response
                        .status(302)
                        .header("location", cdn)
                        .body(body.data(""))?);
                }
                if url == format!("{RELEASES}/assets/12") {
                    return Ok(response.body(body.data("sig"))?);
                }
                assert_eq!(url, cdn);
                Ok(response.body(body.data("zip"))?)
            })
            .build()
            .into()
    }

    #[test]
    fn only_a_newer_stable_tag_is_offered() {
        let mut data = fixture();
        let info = check(&mock(200, data.clone())).unwrap();
        assert_eq!(info.version.as_deref(), Some("42.0.0"));
        assert_eq!(info.arch, ARCH);
        assert!(info.published && !info.manual);
        for flag in ["draft", "prerelease"] {
            data[flag] = json!(true);
            assert!(check(&mock(200, data.clone())).is_err());
            data[flag] = json!(false);
        }
        for tag in ["42.0.0", "v42.0.0-beta", "v42.0.0/../x", "v042.0.0"] {
            data["tag_name"] = json!(tag);
            assert!(check(&mock(200, data.clone())).is_err());
        }
        for tag in [format!("v{CURRENT}"), "v0.0.0".into()] {
            data["tag_name"] = json!(tag);
            let info = check(&mock(200, data.clone())).unwrap();
            assert!(info.published && info.version.is_none() && !info.manual);
        }
        assert!(!check(&mock(404, Value::Null)).unwrap().published);
        assert_eq!(check(&mock(429, Value::Null)).err().unwrap(), LIMITED);
        assert!(check(&mock(200, Value::Null)).is_err());
    }

    #[test]
    fn manual_download_only_unless_both_exact_assets_are_ready() {
        let other = if ARCH == "arm64" { "x86_64" } else { "arm64" };
        for (i, field, value) in [
            (0, "name", json!(format!("ScoreAlong-42.0.0-{ARCH}.dmg"))),
            (
                1,
                "name",
                json!(format!("ScoreAlong-41.0.0-{ARCH}.zip.sig")),
            ),
            (0, "name", json!(format!("ScoreAlong-42.0.0-{other}.zip"))),
            (
                1,
                "name",
                json!(format!("ScoreAlong-42.0.0-{other}.zip.sig")),
            ),
            (0, "state", json!("starter")),
            (1, "size", json!(0)),
            (0, "size", json!(MAX_ARCHIVE + 1)),
            (1, "size", json!(MAX_SIGNATURE + 1)),
        ] {
            let mut data = fixture();
            data["assets"][i as usize][field] = value;
            let agent = mock(200, data);
            let info = check(&agent).unwrap();
            assert_eq!(info.version.as_deref(), Some("42.0.0"));
            assert!(info.manual);
            let unused = Path::new("");
            assert_eq!(
                download(&agent, "42.0.0", unused, unused, |_| {}).unwrap_err(),
                MISSING
            );
        }
    }

    #[test]
    fn restrict_redirects_and_stream_size_even_without_content_length() {
        for location in [
            "http://release-assets.githubusercontent.com/x",
            "https://objects.githubusercontent.com.example.org/x",
            "https://example.org@objects.githubusercontent.com/x",
            "https://objects.githubusercontent.com:443/x",
            "file:///tmp/x",
        ] {
            assert!(asset_redirect(location).is_err());
        }
        assert!(copy_exact(&b"ab"[..], &mut Vec::new(), 3, |_| {}).is_err());
        let mut out = Vec::new();
        assert!(copy_exact(&b"abcde"[..], &mut out, 3, |_| panic!(
            "premature completion"
        ))
        .is_err());
        assert_eq!(out, b"abc");
        let mut progress = Vec::new();
        copy_exact(io::repeat(1).take(131072), &mut io::sink(), 131072, |p| {
            progress.push(p)
        })
        .unwrap();
        assert_eq!(progress, [50, 100]);
    }

    #[test]
    fn recheck_before_download_and_reject_an_invalid_signature_without_replacing_the_app() {
        let agent = mock(200, fixture());
        let dir = std::env::temp_dir().join(format!("score-along-github-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let zip = dir.join("test.zip");
        let sig = dir.join("test.sig");
        assert_eq!(
            download(&agent, "41.0.0", &zip, &sig, |_| {}).unwrap_err(),
            "更新已变化，请重新检查"
        );
        assert!(!zip.exists() && !sig.exists());
        download(&agent, "42.0.0", &zip, &sig, |_| {}).unwrap();
        assert_eq!(fs::read(&zip).unwrap(), b"zip");
        assert_eq!(fs::read(&sig).unwrap(), b"sig");
        let old = dir.join(APP);
        fs::create_dir_all(old.join("Contents")).unwrap();
        let plist = old.join("Contents/Info.plist");
        let original = json!({
            "CFBundleIdentifier": "test.scorealong", "CFBundleExecutable": "score-along",
            "CFBundleShortVersionString": CURRENT,
        })
        .to_string();
        fs::write(&plist, &original).unwrap();
        let error = install(
            &old,
            "test.scorealong",
            CURRENT,
            "42.0.0",
            |zip, sig| download(&agent, "42.0.0", zip, sig, |_| {}),
            |_| panic!("unverified app must not launch"),
        )
        .unwrap_err();
        assert!(error.contains("更新签名无效"), "{error}");
        assert_eq!(fs::read_to_string(plist).unwrap(), original);
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 3);
        fs::remove_dir_all(dir).unwrap();
    }
}
