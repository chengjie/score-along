// CREPE preprocessing and weighted decoder adapted from OnKey 0.3.6
// Copyright (c) 2026 Daniel Murrell. MIT, see licenses/OnKey.txt.
use super::{open_network, resample::Resampler, Task};
use ndarray::Array2;
use ort::session::Session;
use std::path::Path;
const WINDOW: usize = 1024;
const HOP: usize = 160;
const BATCH: usize = 32;
const MIN_RMS: f32 = 0.0001;
pub const WITNESS_LIMIT: usize = 4096;

pub fn load(path: &Path, cache: Option<&Path>, threads: usize) -> Result<Session, String> {
    let b = Session::builder()
        .and_then(|b| b.with_intra_threads(threads))
        .map_err(|e| e.to_string())?;
    open_network(b, path, cache)
}

fn levels(x: &[f32]) -> (f32, f32) {
    let mean = x.iter().sum::<f32>() / x.len() as f32;
    let rms = (x.iter().map(|v| (v - mean).powi(2)).sum::<f32>() / x.len() as f32).sqrt();
    (mean, rms)
}
fn normalize(x: &[f32], input: &mut [f32], mean: f32, rms: f32) {
    let scale = 1.0 / rms.max(1e-10);
    for (i, v) in x.iter().enumerate() {
        input[i] = (*v - mean) * scale;
    }
}
fn decode(p: &[f32], hi: usize, direct: bool) -> (f32, f32) {
    let center = (39..hi).max_by(|a, b| p[*a].total_cmp(&p[*b])).unwrap();
    let mut sum = 0.;
    let mut weight = 0.;
    for (i, &v) in p
        .iter()
        .enumerate()
        .take((center + 5).min(hi))
        .skip(center - 4)
    {
        // The exported ONNX graph already applies sigmoid to "probs".
        let w = if direct {
            v.clamp(0., 1.)
        } else {
            1. / (1. + (-v).exp())
        };
        sum += w * (20. * i as f32 + 1997.3794);
        weight += w;
    }
    if weight == 0. {
        return (0., 0.);
    }
    (10. * (sum / weight / 1200.).exp2(), p[center])
}
fn predict(
    net: &mut Session,
    data: &Array2<f32>,
    hi: usize,
    direct: bool,
) -> Result<Vec<(f32, f32)>, String> {
    let count = data.nrows();
    let input = ort::value::TensorRef::from_array_view(data.view()).map_err(|e| e.to_string())?;
    let out = net
        .run(ort::inputs!["frames"=>input])
        .map_err(|e| e.to_string())?;
    let (_, p) = out["probs"]
        .try_extract_tensor::<f32>()
        .map_err(|e| e.to_string())?;
    if p.len() != count * 360 || p.iter().any(|v| !v.is_finite()) {
        return Err("音高模型输出异常".into());
    }
    Ok(p.chunks_exact(360).map(|v| decode(v, hi, direct)).collect())
}

pub fn live(net: &mut Session, x: &[f32], rate: u32) -> Result<[f32; 2], String> {
    let mut y = Vec::new();
    let mut sampler = Resampler::new(rate as f64, 16000.);
    sampler.process(x, &mut y);
    sampler.process(&[0.; 512], &mut y);
    let valid = (x.len() as f64 * 16000. / rate as f64).round() as usize;
    y.resize(valid, 0.);
    let mut samples = [0.; WINDOW];
    let len = valid.min(WINDOW);
    let pos = (WINDOW - len) / 2;
    let start = (valid - len) / 2;
    samples[pos..pos + len].copy_from_slice(&y[start..start + len]);
    let mut input = Array2::<f32>::zeros((1, WINDOW));
    let (mean, gain) = levels(&samples);
    if gain < 0.001 {
        return Ok([0., 0.]);
    }
    normalize(&samples, input.as_slice_mut().unwrap(), mean, gain);
    let (hz, conf) = predict(net, &input, 360, false)?[0];
    Ok([hz, conf])
}
fn median<const N: usize>(p: &[f32], i: usize) -> f32 {
    let mut a = [0.; N];
    for (j, v) in a.iter_mut().enumerate() {
        *v = p[(i + j).saturating_sub(N / 2).min(p.len() - 1)]
    }
    a.sort_by(f32::total_cmp);
    a[N / 2]
}
pub type Point = (f64, f32, f32);
pub fn track(net: &mut Session, voice: &[f32], task: &Task) -> Result<Vec<Point>, String> {
    track_frames(voice, task, |input| predict(net, input, 308, true))
}

fn window<'a>(voice: &'a [f32], i: usize, edge: &'a mut [f32; WINDOW]) -> &'a [f32] {
    let center = i * HOP;
    if center >= WINDOW / 2 && center + WINDOW / 2 <= voice.len() {
        return &voice[center - WINDOW / 2..center + WINDOW / 2];
    }
    edge.fill(0.);
    let from = center.saturating_sub(WINDOW / 2);
    let to = (center + WINDOW / 2).min(voice.len());
    let offset = (WINDOW / 2).saturating_sub(center);
    edge[offset..offset + to - from].copy_from_slice(&voice[from..to]);
    edge
}

// Tiny accepts a dynamic batch dimension. Its exported probabilities already
// include sigmoid, as in Full. Do not median-filter sparse, non-adjacent ticks.
pub fn witness(
    net: &mut Session,
    voice: &[f32],
    ticks: &[usize],
    task: &Task,
) -> Result<Vec<[f32; 2]>, String> {
    sparse_frames(voice, ticks, task, |input| predict(net, input, 360, true))
}

pub fn validate_ticks(samples: usize, ticks: &[usize]) -> Result<(), String> {
    if ticks.len() > WITNESS_LIMIT
        || ticks.windows(2).any(|pair| pair[0] >= pair[1])
        || ticks.last().is_some_and(|&i| i >= samples.div_ceil(HOP))
    {
        return Err("帧坐标无效".into());
    }
    Ok(())
}

fn sparse_frames(
    voice: &[f32],
    ticks: &[usize],
    task: &Task,
    mut infer: impl FnMut(&Array2<f32>) -> Result<Vec<(f32, f32)>, String>,
) -> Result<Vec<[f32; 2]>, String> {
    task.check()?;
    validate_ticks(voice.len(), ticks)?;
    let mut out = vec![[0., 0.]; ticks.len()];
    for (batch, chunk) in ticks.chunks(BATCH).enumerate() {
        task.check()?;
        let mut rows = Vec::with_capacity(chunk.len() * WINDOW);
        let mut indices = Vec::with_capacity(chunk.len());
        for (i, &tick) in chunk.iter().enumerate() {
            let center = tick * HOP;
            if center < WINDOW / 2 || center + WINDOW / 2 > voice.len() {
                continue;
            }
            let x = &voice[center - WINDOW / 2..center + WINDOW / 2];
            let (mean, gain) = levels(x);
            // A silent centre between neighbours must not inherit their pitch.
            let core = &voice[center - HOP / 2..center + HOP / 2];
            if !gain.is_finite() || gain < 0.001 || levels(core).1 < 0.0006 {
                continue;
            }
            let start = rows.len();
            rows.resize(start + WINDOW, 0.);
            normalize(x, &mut rows[start..], mean, gain);
            indices.push(batch * BATCH + i);
        }
        if indices.is_empty() {
            continue;
        }
        let input = Array2::from_shape_vec((indices.len(), WINDOW), rows).unwrap();
        let predictions = infer(&input)?;
        for (index, (hz, confidence)) in indices.into_iter().zip(predictions) {
            out[index] = [hz, confidence.clamp(0., 1.)];
        }
    }
    task.check()?;
    Ok(out)
}

const MIN_RELATIVE: f32 = 0.004;
fn local_peak(gains: &[f32], i: usize) -> f32 {
    let local = &gains[i.saturating_sub(30)..(i + 31).min(gains.len())];
    local.iter().copied().fold(0., f32::max)
}

fn track_frames(
    voice: &[f32],
    task: &Task,
    mut infer: impl FnMut(&Array2<f32>) -> Result<Vec<(f32, f32)>, String>,
) -> Result<Vec<Point>, String> {
    let count = voice.len().div_ceil(HOP);
    let mut gains = Vec::with_capacity(count);
    let mut pitch = vec![0.; count];
    let mut per = vec![0.; count];
    let mut input = Array2::<f32>::zeros((BATCH, WINDOW));
    let mut indices = Vec::with_capacity(BATCH);
    let mut edge = [0.; WINDOW];
    // The final contour rejects some frames even at confidence 1. Compute
    // exactly the same levels first, then pack eligible rows without moving
    // their original 10 ms timestamps or discarding local peak evidence.
    let mut means = Vec::with_capacity(count);
    for i in 0..count {
        if i % BATCH == 0 {
            task.check()?;
        }
        let (mean, gain) = levels(window(voice, i, &mut edge));
        means.push(mean);
        gains.push(gain);
    }
    #[cfg(test)]
    let mut batches = 0;
    for i in 0..count {
        if i % BATCH == 0 {
            task.advance(super::Pass::Pitch, i as f32 / count as f32)?;
        }
        let gain = gains[i];
        if gain >= MIN_RMS && gain >= local_peak(&gains, i) * MIN_RELATIVE {
            normalize(
                window(voice, i, &mut edge),
                input.row_mut(indices.len()).as_slice_mut().unwrap(),
                means[i],
                gain,
            );
            indices.push(i);
        }
        if indices.len() == BATCH || (i + 1 == count && !indices.is_empty()) {
            task.check()?;
            input.as_slice_mut().unwrap()[indices.len() * WINDOW..].fill(0.);
            let predictions = infer(&input)?;
            #[cfg(test)]
            {
                batches += 1;
            }
            for (at, (hz, c)) in indices.drain(..).zip(predictions) {
                if hz > 0. {
                    pitch[at] = 69. + 12. * (hz / 440.).log2();
                }
                per[at] = c.clamp(0., 1.);
            }
        }
    }
    #[cfg(test)]
    eprintln!(
        "SCOREALONG_TIMING CREPE batches={batches}/{}",
        count.div_ceil(BATCH)
    );
    task.check()?;
    Ok(contour(&gains, &pitch, &per))
}

fn contour(gains: &[f32], pitch: &[f32], per: &[f32]) -> Vec<Point> {
    // A loud chorus must not set the gate for the whole track. At 10 ms per
    // frame, look 300 ms either way and retain well-supported quiet releases.
    let voiced = |i: usize| {
        if gains[i] < MIN_RMS || per[i] < 0.12 || pitch[i] <= 0. {
            return false;
        }
        gains[i] >= local_peak(gains, i) * if per[i] >= 0.65 { MIN_RELATIVE } else { 0.018 }
    };
    // Keep rests on the original clock and never vote across an unvoiced gap.
    let mut track = Vec::with_capacity(gains.len());
    let mut i = 0;
    while i < gains.len() {
        if !voiced(i) {
            track.push((i as f64 / 100., 0., 0.));
            i += 1;
            continue;
        }
        let start = i;
        i += 1;
        while i < gains.len() && voiced(i) {
            i += 1;
        }
        for j in start..i {
            track.push((
                j as f64 / 100.,
                median::<5>(&pitch[start..i], j - start),
                median::<3>(&per[start..i], j - start),
            ));
        }
    }
    track
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn witness_rejects_unordered_out_of_range_and_excessive_ticks() {
        let x = vec![0.; 4100 * HOP];
        let task = Task::default();
        for ticks in [
            vec![4, 4],
            vec![5, 4],
            vec![4100],
            vec![usize::MAX],
            (0..4097).collect(),
        ] {
            assert!(sparse_frames(&x, &ticks, &task, |_| unreachable!()).is_err());
        }
        let valid: Vec<_> = (0..4096).collect();
        let quiet = sparse_frames(&x, &valid, &task, |_| unreachable!()).unwrap();
        assert_eq!(quiet, vec![[0., 0.]; valid.len()]);
    }

    #[test]
    fn witness_keeps_sparse_timestamps_and_silent_centres_without_smoothing() {
        let mut voice: Vec<_> = (0..HOP * 100)
            .map(|i| (0.1 * i as f32).sin() * 0.02)
            .collect();
        voice[10 * HOP - HOP / 2..10 * HOP + HOP / 2].fill(0.);
        voice[25 * HOP..40 * HOP]
            .iter_mut()
            .for_each(|v| *v *= 0.001);
        let ticks = [0, 5, 10, 11, 32, 44, 99];
        let mut calls = 0;
        let out = sparse_frames(&voice, &ticks, &Task::default(), |batch| {
            assert_eq!(batch.dim(), (3, WINDOW));
            for row in batch.rows() {
                let (mean, rms) = levels(row.as_slice().unwrap());
                assert!(mean.abs() < 1e-5 && (rms - 1.).abs() < 1e-5);
            }
            calls += 1;
            Ok(vec![(220., 0.8), (440., 0.7), (110., 0.9)])
        })
        .unwrap();
        assert_eq!(calls, 1);
        assert_eq!(
            out,
            [
                [0., 0.],
                [220., 0.8],
                [0., 0.],
                [440., 0.7],
                [0., 0.],
                [110., 0.9],
                [0., 0.]
            ]
        );
    }

    #[test]
    fn cancelling_witness_never_returns_partial_votes() {
        let voice: Vec<_> = (0..HOP * 100).map(|i| (i as f32 * 0.2).sin()).collect();
        for count in [1, BATCH + 2] {
            let task = Task::default();
            let mut calls = 0;
            let ticks: Vec<_> = (5..5 + count).collect();
            let out = sparse_frames(&voice, &ticks, &task, |batch| {
                task.stopped
                    .store(true, std::sync::atomic::Ordering::Relaxed);
                calls += 1;
                Ok(vec![(220., 0.95); batch.nrows()])
            });
            assert!(out.is_err());
            assert_eq!(calls, 1);
        }
    }

    #[test]
    fn offline_pitch_uses_local_probabilities_without_a_second_sigmoid() {
        let mut bins = [0.; 360];
        assert_eq!(decode(&bins, 308, true), (0., 0.));
        bins[170] = 0.75;
        bins[172] = 0.25;
        let (hz, confidence) = decode(&bins, 308, true);
        let cents = 1200. * (hz / 10.).log2();
        assert!((cents - (1997.3794 + 170.5 * 20.)).abs() < 0.01);
        assert_eq!(confidence, 0.75);
        let (legacy, _) = decode(&bins, 308, false);
        assert!(legacy < hz);
        bins[350] = 1.;
        assert_eq!(decode(&bins, 308, true), (hz, confidence));
    }

    #[test]
    fn soft_frames_use_local_energy_and_medians_stop_at_gaps() {
        let mut gains = vec![0.002; 100];
        gains[..10].fill(0.2);
        gains[11] = 0.;
        let mut midi = vec![60.; 100];
        midi[10] = 72.;
        midi[11] = 0.;
        let mut confidence = vec![0.9; 100];
        confidence[13] = 0.45;
        confidence[80] = 0.45;
        confidence[90] = 0.04;
        let trace = contour(&gains, &midi, &confidence);
        assert_eq!(trace[10], (0.10, 72., 0.9));
        assert_eq!(trace[11], (0.11, 0., 0.));
        assert_eq!(trace[12], (0.12, 60., 0.9));
        assert_eq!(trace[13], (0.13, 0., 0.));
        assert_eq!(trace[80].1, 60.);
        assert_eq!(trace[90], (0.9, 0., 0.));
        assert_eq!(trace.len(), gains.len());
    }

    #[test]
    fn compact_batches_keep_every_frame_on_the_original_clock() {
        let task = Task::default();
        let silent = track_frames(&vec![0.; 2 * BATCH * HOP], &task, |_| {
            panic!("silent frames must not reach the network")
        })
        .unwrap();
        assert_eq!(silent.len(), 2 * BATCH);
        assert!(silent.iter().all(|p| p.1 == 0. && p.2 == 0.));

        let x: Vec<_> = (0..246 * HOP + 37)
            .map(|i| {
                let amplitude = match i / HOP {
                    0..=20 | 210.. => 0.4,
                    21..=34 => 0.0005,   // masked near a loud peak
                    110..=138 => 0.0005, // still audible away from it
                    _ => 0.,
                };
                amplitude * (0.04 * i as f32).sin()
            })
            .collect();
        let count = x.len().div_ceil(HOP);
        let mut padded = vec![0.; WINDOW / 2];
        padded.extend_from_slice(&x);
        padded.resize(x.len() + WINDOW, 0.);
        let gains: Vec<_> = (0..count)
            .map(|i| levels(&padded[i * HOP..i * HOP + WINDOW]).1)
            .collect();
        let expected = contour(&gains, &vec![69.; count], &vec![0.95; count]);
        let mut batches = 0;
        let compact = track_frames(&x, &Task::default(), |input| {
            assert_eq!(input.dim(), (BATCH, WINDOW));
            batches += 1;
            Ok(vec![(440., 0.95); BATCH])
        })
        .unwrap();
        assert_eq!(compact, expected);
        assert_eq!(compact[30].1, 0.);
        assert_eq!(compact[120].1, 69.);
        assert!(batches < count.div_ceil(BATCH));
    }

    #[test]
    fn cancellation_stops_after_the_current_pitch_batch() {
        let task = Task::default();
        let x: Vec<_> = (0..3 * BATCH * HOP)
            .map(|i| (i as f32 * 0.2).sin())
            .collect();
        let mut batches = 0;
        let result = track_frames(&x, &task, |_| {
            batches += 1;
            task.stopped
                .store(true, std::sync::atomic::Ordering::Relaxed);
            Ok(vec![(440., 0.95); BATCH])
        });
        assert!(result.is_err());
        assert_eq!(batches, 1);
    }
}
