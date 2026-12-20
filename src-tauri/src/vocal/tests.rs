use super::*;
use std::f32::consts::TAU;

#[test]
fn missing_assets_are_independent() {
    let c = verify(Path::new("/nonexistent/score-along-models"));
    assert!(!c.mdx && !c.full && !c.game && !c.tiny);
    assert!(c.reason.contains("UVR"));
}
#[test]
fn invalid_input_never_changes_the_upload_cursor() {
    let mut state = Job {
        id: "local".into(),
        mix: false,
        frames: 2,
        task: Arc::new(Task::default()),
        audio: Audio::Input(vec![]),
    };
    assert!(accept(&mut state, 1, &[0; 8]).is_err());
    assert!(accept(&mut state, 0, &[0; 7]).is_err());
    assert!(accept(&mut state, 0, &[0; 24]).is_err());
    let mut bad = [0; 8];
    bad[4..].copy_from_slice(&f32::NAN.to_le_bytes());
    assert!(accept(&mut state, 0, &bad).is_err());
    assert!(accept(&mut state, 0, &[0; 8]).is_ok());
    assert!(accept(&mut state, 0, &[0; 8]).is_err());
    assert!(accept(&mut state, 1, &[0; 8]).is_ok());
}
#[test]
fn cancelling_an_old_job_cannot_touch_the_next_upload() {
    vocal_begin("old".into(), "mix".into(), 42).unwrap();
    let task = job("old", |j| Ok(j.task.clone())).unwrap();
    vocal_begin("next".into(), "dry".into(), 42).unwrap();
    assert!(task.check().is_err());
    vocal_cancel("old".into());
    assert!(vocal_progress("next".into()).is_ok());
    assert!(vocal_preview("next".into(), 0, 1).is_err());
    vocal_cancel("next".into());
    assert!(vocal_progress("next".into()).is_err());
}
#[test]
fn no_unbounded_jobs_or_invalid_rates() {
    assert!(vocal_begin("bad".into(), "mix".into(), LIMIT + 1).is_err());
    assert!(vocal_begin("bad".into(), "mix".into(), 0).is_err());
    assert!(vocal_begin("bad".into(), "other".into(), 1).is_err());
    let models = Models::new(PathBuf::new(), None);
    assert!(models.tiny(&[0.; 2048], 0).is_err());
    assert!(models.tiny(&[0.; 8193], 48000).is_err());
}
#[test]
fn dry_pcm_keeps_the_timeline() {
    let data = vec![0.; RATE / 10 * 2];
    let voice = lead_pcm(&data, None, &Task::default()).unwrap();
    assert_eq!(voice.len(), 1600);
    assert!(voice.iter().all(|s| *s == 0.));
}

// A single stationary calibration sound with a vowel-like spectrum and
// small fluctuations in amplitude. No microphone, file input or speakers.
fn calibration(t: f32) -> f32 {
    let p = TAU * 220. * t + 0.08 * (TAU * 5.1 * t).sin();
    let y = p.sin()
        + 0.55 * (2. * p).sin()
        + 0.44 * (3. * p).sin()
        + 0.22 * (4. * p).sin()
        + 0.18 * (5. * p).sin()
        + 0.09 * (10. * p).sin();
    y * 0.19 * (1. + 0.12 * (TAU * 3.1 * t).sin())
}
#[test]
#[ignore = "requires the verified local voice models"]
fn local_models() {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("models");
    let cache = std::env::var_os("SCOREALONG_ML_TEST_CACHE").map(PathBuf::from);
    let models = Models::new(dir, cache);
    let caps = models.caps();
    assert!(
        caps.mdx && caps.full && caps.tiny && caps.game,
        "{}",
        caps.reason
    );
    let x: Vec<f32> = (0..2048).map(|n| calibration(n as f32 / 48000.)).collect();
    let result = models.tiny(&x, 48000).unwrap();
    eprintln!("Tiny result {result:?}");
    assert!((result[0] - 220.).abs() < 5. && result[1] > 0.5);
    let dry: Vec<f32> = (0..RATE * 3)
        .flat_map(|i| {
            let t = i as f32 / RATE as f32;
            let y = if (0.3..2.7).contains(&t) {
                calibration(t)
            } else {
                0.
            };
            [y, y]
        })
        .collect();
    let mut stereo = dry.clone();
    for (i, frame) in stereo.chunks_exact_mut(2).enumerate() {
        let interference = 0.06 * (TAU * 173. * i as f32 / RATE as f32).sin();
        frame[0] += interference;
        frame[1] -= interference;
    }
    let (dry_info, _) = analyze(&models, dry, false, &Task::default()).unwrap();
    let show = |report: &Report| {
        let hits = report
            .track
            .iter()
            .filter(|p| (p.1 - 57.).abs() < 0.5 && p.2 >= 0.45)
            .count();
        eprintln!(
            "{}: {} notes, {} frames, {} hits, first notes {:?}",
            report.detail,
            report.notes.len(),
            report.track.len(),
            hits,
            report
                .notes
                .iter()
                .take(4)
                .map(|n| (n.start, n.end, n.midi))
                .collect::<Vec<_>>()
        );
        hits
    };
    let hits = show(&dry_info);
    let (info, lead) = analyze(&models, stereo, true, &Task::default()).unwrap();
    show(&info);
    eprintln!(
        "Lead peak {}",
        lead.iter().copied().map(f32::abs).fold(0., f32::max)
    );
    assert_eq!(lead.len(), 48000);
    assert_eq!(info.track.len(), 300);
    assert!(
        info.detail.contains("UVR")
            && info.detail.contains("GAME Small")
            && info.detail.contains("CREPE Full")
    );
    assert!(hits > 160);
    assert!(dry_info
        .notes
        .iter()
        .any(|n| (n.midi - 57.).abs() < 0.8 && n.end > n.start));
}

/// Private pipes, no listening, source or estimated audio on disk, or notes
/// printed to the console. The benchmark runner emits aggregate metrics only.
#[test]
#[ignore = "requires a local licensed evaluation manifest and all voice models"]
fn paired_benchmark() {
    use std::io::{BufReader, Read, Write};
    use std::process::{Command, Stdio};
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let cache = std::env::var_os("SCOREALONG_ML_TEST_CACHE").map(PathBuf::from);
    let m = Models::new(root.join("models"), cache);
    let c = m.caps();
    assert!(c.mdx && c.full && c.game, "{}", c.reason);
    let manifest = std::env::var_os("SCOREALONG_VOICE_CASES").expect("SCOREALONG_VOICE_CASES missing");
    let mut runner = Command::new("node")
        .arg("scripts/vocal-benchmark.mjs")
        .arg(manifest)
        .current_dir(root.parent().unwrap())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut input = BufReader::new(runner.stdout.take().unwrap());
    let mut output = runner.stdin.take().unwrap();
    loop {
        let mut size = [0; 4];
        input.read_exact(&mut size).unwrap();
        let n = u32::from_le_bytes(size) as usize;
        if n == 0 {
            break;
        }
        assert!(n <= LIMIT);
        let mut mode = [0; 1];
        input.read_exact(&mut mode).unwrap();
        let mut raw = vec![0; 8 * n];
        input.read_exact(&mut raw).unwrap();
        let samples = raw
            .chunks_exact(4)
            .map(|x| f32::from_le_bytes(x.try_into().unwrap()))
            .collect();
        drop(raw);
        let (info, lead) =
            analyze(&m, samples, mode[0] != 0, &Task::default()).expect("native analysis failed");
        let json = serde_json::to_vec(&info).unwrap();
        output
            .write_all(&(json.len() as u32).to_le_bytes())
            .unwrap();
        output.write_all(&json).unwrap();
        let bytes: Vec<u8> = lead.iter().flat_map(|x| x.to_le_bytes()).collect();
        output.write_all(&bytes).unwrap();
        output.flush().unwrap();
    }
    assert!(runner.wait().unwrap().success());
}
