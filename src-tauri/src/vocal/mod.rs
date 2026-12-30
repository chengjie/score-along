//! Local vocal analysis. Only the WebView's selected file is decoded, in memory.
//! There are no path arguments to the commands. One job owns its PCM until cancellation.
mod game;
mod install;
mod mdx;
mod pitch;
mod resample;
#[cfg(test)]
mod tests;
pub use install::install_cli;
use ort::session::{builder::SessionBuilder, Session};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, OnceLock, RwLock, RwLockReadGuard,
    },
};
use tauri::ipc::{InvokeBody, Request, Response};
const MDX: &str = "UVR_MDXNET_KARA_2.onnx";
const FULL: &str = "crepe-full-b32.onnx";
const TINY: &str = "crepe-tiny.onnx";
const RATE: usize = 44100;
const LIMIT: usize = 600 * RATE;
const CHUNK: usize = 131072;
type Res<T> = Result<T, String>;

#[derive(Deserialize)]
struct FileInfo {
    sha256: String,
    bytes: u64,
}
#[derive(Clone, Serialize)]
pub struct Capabilities {
    mdx: bool,
    full: bool,
    tiny: bool,
    game: bool,
    source: &'static str,
    reason: String,
}
type Manifest = BTreeMap<String, FileInfo>;
fn manifest() -> &'static Manifest {
    static FILES: OnceLock<Manifest> = OnceLock::new();
    FILES.get_or_init(|| {
        serde_json::from_str(include_str!("../../vocal-models.json"))
            .expect("checked-in model inventory")
    })
}
fn verify(dir: &Path) -> Capabilities {
    let mut absent = vec![];
    for (name, info) in manifest() {
        if !install::valid(dir, name, info) {
            absent.push(name.as_str())
        }
    }
    let has = |name: &str| !absent.contains(&name);
    let mut missing = vec![];
    let game = !absent.iter().any(|v| v.starts_with("game/"));
    for (ok, name) in [
        (has(MDX), "UVR"),
        (game, "GAME"),
        (has(FULL), "CREPE Full"),
        (has(TINY), "CREPE Tiny"),
    ] {
        if !ok {
            missing.push(name)
        }
    }
    Capabilities {
        mdx: has(MDX),
        full: has(FULL),
        tiny: has(TINY),
        game,
        source: if missing.len() == 4 {
            "none"
        } else {
            "bundled"
        },
        reason: if missing.is_empty() {
            String::new()
        } else {
            format!("本机模型缺失或校验失败 · {}", missing.join("、"))
        },
    }
}
struct Models {
    bundled: PathBuf,
    installed: Option<PathBuf>,
    cache: Option<PathBuf>,
    selected: OnceLock<(PathBuf, Capabilities)>,
    tiny: Mutex<Option<Session>>,
}
impl Models {
    fn new(dir: PathBuf, cache: Option<PathBuf>) -> Self {
        Self {
            bundled: dir,
            installed: None,
            cache,
            selected: OnceLock::new(),
            tiny: Mutex::new(None),
        }
    }
    fn active(&self) -> &(PathBuf, Capabilities) {
        self.selected.get_or_init(|| {
            // A damaged external pack must never be mixed with a bundled model.
            if let Some(dir) = &self.installed {
                let mut caps = verify(dir);
                if caps.reason.is_empty() {
                    caps.source = "installed";
                    return (dir.clone(), caps);
                }
            }
            (self.bundled.clone(), verify(&self.bundled))
        })
    }
    fn caps(&self) -> &Capabilities {
        &self.active().1
    }
    fn tiny(&self, samples: &[f32], rate: u32) -> Res<[f32; 2]> {
        if !(16000..=192000).contains(&rate)
            || !(512..=8192).contains(&samples.len())
            || samples.iter().any(|s| !s.is_finite() || s.abs() > 16.)
        {
            return Err("输入帧无效".into());
        }
        if !self.caps().tiny {
            return Err("实时模型不可用".into());
        }
        let mut net = self.tiny.lock().map_err(|_| "实时分析不可用")?;
        if net.is_none() {
            *net = Some(pitch::load(&self.active().0.join(TINY), None, 1)?)
        }
        pitch::live(net.as_mut().unwrap(), samples, rate)
    }
    fn witness(&self, lead: &[f32], ticks: &[usize], task: &Task) -> Res<Vec<[f32; 2]>> {
        task.check()?;
        if !self.caps().tiny {
            return Err("实时模型不可用".into());
        }
        // Keep the single-frame live session available throughout the batch.
        let mut net = pitch::load(&self.active().0.join(TINY), None, 4)?;
        pitch::witness(&mut net, lead, ticks, task)
    }
}
// No data-dependent files are cached. Only compiled Core ML graphs, scoped to this manifest.
fn manifest_key() -> String {
    format!(
        "{:x}",
        Sha256::digest(include_bytes!("../../vocal-models.json"))
    )
}
pub fn configure(dir: PathBuf, data: Option<PathBuf>, cache: Option<PathBuf>) {
    let base = cache.map(|c| c.join("voice-coreml-v1").join(manifest_key()));
    let mut models = Models::new(dir, base);
    models.installed = data.map(install::location);
    let _ = MODELS.set(RwLock::new(models));
}
static MODELS: OnceLock<RwLock<Models>> = OnceLock::new();
fn models() -> Res<RwLockReadGuard<'static, Models>> {
    Ok(MODELS
        .get()
        .ok_or("分析引擎未初始化")?
        .read()
        .unwrap_or_else(|e| e.into_inner()))
}
fn open_network(builder: SessionBuilder, path: &Path, cache: Option<&Path>) -> Res<Session> {
    use ort::execution_providers::{
        coreml::CoreMLModelFormat, CPUExecutionProvider, CoreMLExecutionProvider,
    };
    let cpu = CPUExecutionProvider::default()
        .with_arena_allocator(false)
        .build();
    let b = builder
        .with_memory_pattern(false)
        .map_err(|e| e.to_string())?;
    let b = if let Some(folder) = cache {
        let mut core =
            CoreMLExecutionProvider::default().with_model_format(CoreMLModelFormat::MLProgram);
        let dir = folder.join(path.file_stem().unwrap_or_default());
        if fs::create_dir_all(&dir).is_ok() {
            core = core.with_model_cache_dir(dir.to_string_lossy())
        }
        b.with_execution_providers([core.build().error_on_failure(), cpu])
    } else {
        b.with_execution_providers([cpu])
    }
    .map_err(|e| e.to_string())?;
    b.commit_from_file(path).map_err(|e| e.to_string())
}

#[derive(Default)]
struct Task {
    stopped: AtomicBool,
    status: Mutex<Progress>,
}
#[derive(Default)]
struct Progress {
    fraction: f32,
    stage: &'static str,
    notes: f32,
    pitch: f32,
}
#[derive(Clone, Copy)]
enum Pass {
    Notes,
    Pitch,
}
impl Task {
    fn check(&self) -> Res<()> {
        if self.stopped.load(Ordering::Relaxed) {
            Err("分析已取消".into())
        } else {
            Ok(())
        }
    }
    fn progress(&self, n: f32, stage: &'static str) -> Res<()> {
        self.check()?;
        let mut progress = self.status.lock().unwrap();
        progress.fraction = progress.fraction.max(n.min(1.));
        progress.stage = stage;
        Ok(())
    }
    fn advance(&self, pass: Pass, fraction: f32) -> Res<()> {
        self.check()?;
        let mut p = self.status.lock().unwrap();
        // Concurrent workers share a monotonic clock even if Core ML retries on CPU.
        let fraction = fraction.clamp(0., 1.);
        match pass {
            Pass::Notes => p.notes = p.notes.max(fraction),
            Pass::Pitch => p.pitch = p.pitch.max(fraction),
        }
        p.fraction = 0.48 + 0.12 * p.notes + 0.395 * p.pitch;
        p.stage = if p.notes < 1. {
            "识别音符"
        } else {
            "核对连续音高"
        };
        Ok(())
    }
}
#[derive(Serialize)]
struct Note {
    start: f64,
    end: f64,
    midi: f32,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    notes: Vec<Note>,
    track: Vec<pitch::Point>,
    lead_frames: usize,
    detail: String,
    failed: Vec<(f64, f64)>,
}

fn accelerated<T>(
    cache: Option<&Path>,
    task: &Task,
    mut work: impl FnMut(Option<&Path>) -> Res<T>,
) -> Res<(T, bool)> {
    if let Some(cache) = cache {
        match work(Some(cache)) {
            Ok(value) => return Ok((value, true)),
            Err(e) => {
                task.check()?;
                eprintln!("Core ML unavailable, retrying on CPU: {e}");
            }
        }
    }
    work(None).map(|value| (value, false))
}
// Keep two seconds of context on both sides of a 20 s piece. Crop on integer
// sample coordinates so that padding never shifts the timing of subsequent pieces.
fn lead_pcm(stereo: &[f32], mut separator: Option<&mut mdx::Mdx>, task: &Task) -> Res<Vec<f32>> {
    let total = stereo.len() / 2;
    let at = |frame: usize| (frame * 16000 + RATE / 2) / RATE;
    let mut lead = Vec::with_capacity(at(total));
    for start in (0..total).step_by(20 * RATE) {
        task.check()?;
        let end = (start + 20 * RATE).min(total);
        let lo = start.saturating_sub(2 * RATE);
        let hi = (end + 2 * RATE).min(total);
        let piece = &stereo[2 * lo..2 * hi];
        let mono = if let Some(m) = separator.as_deref_mut() {
            m.separate(
                piece,
                end - lo,
                task,
                0.02 + 0.44 * start as f32 / total as f32,
                0.44 * (end - start) as f32 / total as f32,
            )?
        } else {
            let samples: Vec<f32> = piece.chunks_exact(2).map(|v| 0.5 * (v[0] + v[1])).collect();
            resample::Resampler::new(RATE as f64, 16000.).offline(&samples, at(end) - at(lo))
        };
        lead.extend_from_slice(
            mono.get(at(start) - at(lo)..at(end) - at(lo))
                .ok_or("分段音频长度异常")?,
        );
    }
    if lead.iter().any(|v| !v.is_finite()) {
        return Err("分离结果异常".into());
    }
    Ok(lead)
}
fn analyze(models: &Models, stereo: Vec<f32>, mix: bool, task: &Task) -> Res<(Report, Vec<f32>)> {
    #[cfg(test)]
    let started = std::time::Instant::now();
    task.progress(0.01, "检查本地模型")?;
    let (dir, caps) = models.active();
    let mut methods = vec![];
    let cache = models.cache.as_deref();
    let voice = if mix {
        if !caps.mdx {
            return Err("主唱分离模型不可用".into());
        }
        task.progress(0.02, "加载主唱分离模型")?;
        let (lead, ml) = accelerated(cache, task, |c| {
            let mut net = mdx::Mdx::load(&dir.join(MDX), c)?;
            lead_pcm(&stereo, Some(&mut net), task)
        })?;
        methods.push(if ml { "UVR · Core ML" } else { "UVR · CPU" });
        lead
    } else {
        lead_pcm(&stereo, None, task)?
    };
    drop(stereo);
    #[cfg(test)]
    eprintln!(
        "SCOREALONG_TIMING {} {:.3}s",
        if mix { "UVR" } else { "dry" },
        started.elapsed().as_secs_f64()
    );
    task.progress(0.48, "识别音符")?;
    if voice.iter().all(|v| v.abs() < 0.0001) {
        return Err("未检测到可分析的人声".into());
    }
    // GAME runs on CPU and CREPE usually on Core ML. Share an immutable PCM
    // slice, keep sessions thread-local, and join before dropping the model lock.
    let notes_pass = || -> Res<_> {
        #[cfg(test)]
        let start = std::time::Instant::now();
        task.check()?;
        let mut g = game::Game::load(&dir.join("game"))?;
        let rows = g.notes(&voice, task)?;
        #[cfg(test)]
        eprintln!(
            "SCOREALONG_TIMING GAME {:.3}s",
            start.elapsed().as_secs_f64()
        );
        Ok((rows, g.failed))
    };
    let run_notes = || {
        let result = caps.game.then(notes_pass);
        let _ = task.advance(Pass::Notes, 1.);
        result
    };
    let run_pitch = || {
        #[cfg(test)]
        let start = std::time::Instant::now();
        let result = caps.full.then(|| {
            accelerated(cache, task, |c| {
                task.check()?;
                let mut net = pitch::load(&dir.join(FULL), c, 2)?;
                pitch::track(&mut net, &voice, task)
            })
        });
        let _ = task.advance(Pass::Pitch, 1.);
        #[cfg(test)]
        eprintln!(
            "SCOREALONG_TIMING CREPE {:.3}s",
            start.elapsed().as_secs_f64()
        );
        result
    };
    let (game, pitch) = if caps.game && caps.full {
        std::thread::scope(|scope| {
            let Ok(worker) = std::thread::Builder::new().spawn_scoped(scope, run_notes) else {
                return (run_notes(), run_pitch());
            };
            let pitch = run_pitch();
            (
                worker
                    .join()
                    .unwrap_or_else(|_| Some(Err("GAME worker stopped".into()))),
                pitch,
            )
        })
    } else {
        (run_notes(), run_pitch())
    };
    task.check()?;
    #[cfg(test)]
    eprintln!(
        "SCOREALONG_TIMING total {:.3}s",
        started.elapsed().as_secs_f64()
    );
    let mut notes = vec![];
    let mut failed = vec![];
    if let Some(run) = game {
        match run {
            Ok((rows, gaps)) => {
                failed = gaps;
                notes = rows
                    .into_iter()
                    .map(|(start, end, midi)| Note { start, end, midi })
                    .collect();
                methods.push(if failed.is_empty() {
                    "GAME Small"
                } else {
                    "GAME 部分片段待核对"
                });
            }
            Err(e) => {
                eprintln!("GAME unavailable: {e}");
                methods.push("GAME 不可用");
            }
        }
    }
    let mut track = vec![];
    if let Some(run) = pitch {
        match run {
            Ok((line, ml)) => {
                track = line;
                methods.push(if ml {
                    "CREPE Full · Core ML"
                } else {
                    "CREPE Full · CPU"
                })
            }
            Err(e) => {
                eprintln!("CREPE unavailable: {e}");
                methods.push("CREPE 核对不可用");
            }
        }
    }
    if notes.is_empty() && track.is_empty() {
        return Err("未识别到稳定的演唱音符".into());
    }
    if notes.is_empty() {
        methods.push("按音高曲线分段")
    }
    task.progress(1., "完成本机识别")?;
    let preview = if mix { voice } else { Vec::new() };
    Ok((
        Report {
            lead_frames: preview.len(),
            notes,
            track,
            detail: methods.join(" / "),
            failed,
        },
        preview,
    ))
}

enum Audio {
    Input(Vec<f32>),
    Running,
    // The probe worker borrows the completed lead without holding JOB. This
    // keeps cancellation responsive and avoids copying the entire recording.
    Preview(Arc<Vec<f32>>),
}
struct Job {
    id: String,
    task: Arc<Task>,
    mix: bool,
    frames: usize,
    audio: Audio,
}
static JOB: Mutex<Option<Job>> = Mutex::new(None);
static INFERENCE: Mutex<()> = Mutex::new(());
fn job<T>(id: &str, op: impl FnOnce(&mut Job) -> Res<T>) -> Res<T> {
    let mut jobs = JOB.lock().map_err(|_| "任务不可用")?;
    let current = jobs.as_mut().filter(|v| v.id == id).ok_or("该任务已结束")?;
    op(current)
}
pub fn clear() {
    if let Some(old) = JOB.lock().unwrap_or_else(|e| e.into_inner()).take() {
        old.task.stopped.store(true, Ordering::Relaxed);
    }
}
async fn worker<T: Send + 'static>(f: impl FnOnce() -> Res<T> + Send + 'static) -> Res<T> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| format!("分析线程已停止 {e}"))?
}
#[tauri::command]
pub async fn vocal_capabilities() -> Res<Capabilities> {
    worker(|| Ok(models()?.caps().clone())).await
}
#[tauri::command]
pub async fn vocal_install_models() -> Res<Option<Capabilities>> {
    worker(install::pick_and_install).await
}
#[tauri::command]
pub async fn vocal_live(samples: Vec<f32>, rate: u32) -> Res<[f32; 2]> {
    worker(move || models()?.tiny(&samples, rate)).await
}
#[tauri::command]
pub fn vocal_begin(id: String, mode: String, frames: usize) -> Res<()> {
    if id.is_empty()
        || id.len() > 64
        || !(1..=LIMIT).contains(&frames)
        || !matches!(mode.as_str(), "mix" | "dry")
    {
        return Err("文件或任务无效".into());
    }
    let mut jobs = JOB.lock().map_err(|_| "任务不可用")?;
    if let Some(old) = jobs.take() {
        old.task.stopped.store(true, Ordering::Relaxed)
    }
    *jobs = Some(Job {
        id,
        task: Arc::new(Task::default()),
        mix: mode == "mix",
        frames,
        audio: Audio::Input(Vec::new()),
    });
    Ok(())
}
fn accept(j: &mut Job, offset: usize, data: &[u8]) -> Res<()> {
    let Audio::Input(ref mut buf) = j.audio else {
        return Err("上传已结束".into());
    };
    if data.is_empty()
        || data.len() % 8 != 0
        || data.len() > CHUNK * 8
        || offset != buf.len() / 2
        || offset + data.len() / 8 > j.frames
    {
        return Err("音频块不完整".into());
    }
    let before = buf.len();
    for bytes in data.chunks_exact(4) {
        let v = f32::from_le_bytes(bytes.try_into().unwrap());
        if !v.is_finite() || v.abs() > 16. {
            buf.truncate(before);
            return Err("音频数据无效".into());
        }
        buf.push(v);
    }
    Ok(())
}
#[tauri::command]
pub fn vocal_chunk(request: Request<'_>) -> Res<()> {
    let header = |k: &str| {
        request
            .headers()
            .get(k)
            .and_then(|v| v.to_str().ok())
            .ok_or("缺少任务标识")
    };
    let id = header("x-vocal-id")?;
    let offset = header("x-vocal-offset")?
        .parse::<usize>()
        .map_err(|_| "帧坐标无效")?;
    let InvokeBody::Raw(data) = request.body() else {
        return Err("需要 PCM 数据".into());
    };
    job(id, |j| accept(j, offset, data))
}
#[tauri::command]
pub async fn vocal_analyze(id: String) -> Res<Report> {
    let (stereo, mix, task) = job(&id, |j| {
        let Audio::Input(ref mut buf) = j.audio else {
            return Err("任务已开始".into());
        };
        if buf.len() != j.frames * 2 {
            return Err("音频上传不完整".into());
        }
        let input = std::mem::take(buf);
        j.audio = Audio::Running;
        Ok((input, j.mix, j.task.clone()))
    })?;
    worker(move || {
        let _serial = INFERENCE.lock().unwrap_or_else(|e| e.into_inner());
        task.check()?;
        let (report, lead) = analyze(&*models()?, stereo, mix, &task)?;
        job(&id, |j| {
            if !Arc::ptr_eq(&j.task, &task) {
                return Err("任务已变更".into());
            }
            j.audio = Audio::Preview(Arc::new(lead));
            Ok(report)
        })
    })
    .await
}
#[tauri::command]
pub async fn vocal_witness(id: String, ticks: Vec<usize>) -> Res<Vec<[f32; 2]>> {
    let (lead, task) = job(&id, |j| {
        let Audio::Preview(ref lead) = j.audio else {
            return Err("尚无试听音频".into());
        };
        if !j.mix || lead.is_empty() {
            return Err("尚无试听音频".into());
        }
        pitch::validate_ticks(lead.len(), &ticks)?;
        Ok((Arc::clone(lead), Arc::clone(&j.task)))
    })?;
    worker(move || {
        let _serial = INFERENCE.lock().unwrap_or_else(|e| e.into_inner());
        models()?.witness(&lead, &ticks, &task)
    })
    .await
}
#[tauri::command]
pub fn vocal_progress(id: String) -> Res<(f32, String)> {
    job(&id, |j| {
        let status = j.task.status.lock().unwrap();
        Ok((status.fraction, status.stage.to_owned()))
    })
}
#[tauri::command]
pub fn vocal_preview(id: String, start: usize, frames: usize) -> Res<Response> {
    job(&id, |j| {
        let Audio::Preview(ref lead) = j.audio else {
            return Err("尚无试听音频".into());
        };
        if frames > CHUNK || start > lead.len() || frames > lead.len() - start {
            return Err("试听范围无效".into());
        }
        Ok(Response::new(
            lead[start..start + frames]
                .iter()
                .flat_map(|v| v.to_le_bytes())
                .collect::<Vec<_>>(),
        ))
    })
}
#[tauri::command]
pub fn vocal_cancel(id: String) {
    let mut jobs = JOB.lock().unwrap_or_else(|e| e.into_inner());
    if jobs.as_ref().is_some_and(|v| v.id == id) {
        if let Some(j) = jobs.take() {
            j.task.stopped.store(true, Ordering::Relaxed)
        }
    }
}
