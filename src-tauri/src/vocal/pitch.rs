// CREPE preprocessing and weighted decoder adapted from OnKey 0.3.6
// Copyright (c) 2026 Daniel Murrell. MIT, see licenses/OnKey.txt.
use super::{open_network, resample::Resampler, Task};
use ndarray::Array2;
use ort::session::Session;
use std::path::Path;
const WINDOW: usize = 1024;
const HOP: usize = 160;

pub fn load(path: &Path, cache: Option<&Path>, threads: usize) -> Result<Session, String> {
    let b = Session::builder()
        .and_then(|b| b.with_intra_threads(threads))
        .map_err(|e| e.to_string())?;
    open_network(b, path, cache)
}

fn frame(x: &[f32], input: &mut [f32]) -> f32 {
    let mean = x.iter().sum::<f32>() / WINDOW as f32;
    let rms = (x.iter().map(|v| (v - mean).powi(2)).sum::<f32>() / WINDOW as f32).sqrt();
    let scale = 1.0 / rms.max(1e-10);
    for (i, v) in x.iter().enumerate() {
        input[i] = (*v - mean) * scale;
    }
    rms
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
    data: Array2<f32>,
    hi: usize,
    direct: bool,
) -> Result<Vec<(f32, f32)>, String> {
    let count = data.nrows();
    let input = ort::value::Tensor::from_array(data).map_err(|e| e.to_string())?;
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
    if frame(&samples, input.as_slice_mut().unwrap()) < 0.001 {
        return Ok([0., 0.]);
    }
    let (hz, conf) = predict(net, input, 360, false)?[0];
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
pub fn track(
    net: &mut Session,
    voice: &[f32],
    task: &Task,
    mixed: bool,
) -> Result<Vec<Point>, String> {
    let mut padded = vec![0.; WINDOW / 2];
    padded.extend_from_slice(voice);
    padded.resize(voice.len() + WINDOW, 0.);
    let count = voice.len().div_ceil(HOP);
    let mut gains = Vec::with_capacity(count);
    let mut pitch = Vec::with_capacity(count);
    let mut per = Vec::with_capacity(count);
    for start in (0..count).step_by(32) {
        task.progress(0.73 + 0.265 * start as f32 / count as f32, "核对连续音高")?;
        let mut input = Array2::<f32>::zeros((32, WINDOW));
        let rows = (count - start).min(32);
        for j in 0..rows {
            let i = (start + j) * HOP;
            gains.push(frame(
                &padded[i..i + WINDOW],
                input.row_mut(j).as_slice_mut().unwrap(),
            ));
        }
        for (hz, c) in predict(net, input, 308, mixed)?.into_iter().take(rows) {
            pitch.push(if hz > 0. {
                69. + 12. * (hz / 440.).log2()
            } else {
                0.
            });
            per.push(c.clamp(0., 1.));
        }
    }
    let floor = (gains.iter().copied().fold(0., f32::max) * 0.018).max(0.0001);
    Ok((0..count)
        .map(|i| {
            let t = i as f64 / 100.;
            if gains[i] < floor || per[i] < 0.12 {
                (t, 0., 0.)
            } else {
                (t, median::<5>(&pitch, i), median::<3>(&per, i))
            }
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mixed_pitch_uses_local_probabilities_without_a_second_sigmoid() {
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
}
