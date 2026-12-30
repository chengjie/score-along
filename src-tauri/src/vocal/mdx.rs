// Adapted from OnKey 0.3.6, Copyright (c) 2026 Daniel Murrell, MIT. See licenses/OnKey.txt.
//! Lead-vocal separation with UVR's MDX-Net Karaoke 2 model (ONNX). The model predicts the music *with* its
//! backing vocals; the lead vocal is what's left when that is taken away, so harmonies stay out of the
//! singer's pitch line. Processing follows python-audio-separator's MDX path: 44.1 kHz stereo, 261,120-sample
//! chunks overlapping by a quarter, STFT 5120/1024 keeping 2048 bins, Hann-weighted overlap-add.
use ndarray::Array4;
use ort::session::{builder::GraphOptimizationLevel, Session};
use realfft::{num_complex::Complex32, RealFftPlanner};

use super::{resample::Resampler, Task};
const RATE: f64 = 44_100.0;
const N_FFT: usize = 5120;
const HOP: usize = 1024;
const DIM_F: usize = 2048;
const DIM_T: usize = 256;
const CHUNK: usize = HOP * (DIM_T - 1);
const TRIM: usize = N_FFT / 2;
const COMPENSATE: f32 = 1.065;

fn combine_polarities(negative: &mut [f32], positive: &[f32]) {
    debug_assert_eq!(negative.len(), positive.len());
    for (minus, plus) in negative.iter_mut().zip(positive) {
        *minus = (plus - *minus) * 0.5;
    }
}

pub struct Mdx {
    session: Session,
    window: Vec<f32>,
    norm: Vec<f32>,
    hann: Vec<f32>,
}
impl Mdx {
    pub fn load(path: &std::path::Path, cache: Option<&std::path::Path>) -> Result<Self, String> {
        let b = Session::builder()
            .and_then(|b| b.with_optimization_level(GraphOptimizationLevel::Level3))
            .and_then(|b| b.with_intra_threads(3))
            .and_then(|b| b.with_dimension_override("batch_size", 1))
            .map_err(|e| e.to_string())?;
        let session = super::open_network(b, path, cache)?;
        let window: Vec<f32> = (0..N_FFT)
            .map(|n| 0.5 - 0.5 * (2.0 * std::f32::consts::PI * n as f32 / N_FFT as f32).cos())
            .collect();
        // Both channels use the same overlap-add normalization in every chunk.
        let mut norm = vec![0f32; CHUNK + N_FFT];
        for t in 0..DIM_T {
            for n in 0..N_FFT {
                norm[t * HOP + n] += window[n] * window[n];
            }
        }
        let hann = (0..CHUNK)
            .map(|n| 0.5 - 0.5 * (2.0 * std::f32::consts::PI * n as f32 / (CHUNK - 1) as f32).cos())
            .collect();
        Ok(Self {
            session,
            window,
            norm,
            hann,
        })
    }
    fn predict(&mut self, spec: &Array4<f32>, consume: impl FnOnce(&[f32])) -> Result<(), String> {
        let input =
            ort::value::TensorRef::from_array_view(spec.view()).map_err(|e| e.to_string())?;
        let outputs = self
            .session
            .run(ort::inputs!["input"=>input])
            .map_err(|e| e.to_string())?;
        let (_, pred) = outputs[0]
            .try_extract_tensor::<f32>()
            .map_err(|e| e.to_string())?;
        if pred.len() != 4 * DIM_F * DIM_T || pred.iter().any(|v| !v.is_finite()) {
            return Err("分离模型输出异常".into());
        }
        consume(pred);
        Ok(())
    }
    /// The model's music estimate for one chunk (2 channels × CHUNK samples).
    fn run_chunk(
        &mut self,
        ch: [&[f32]; 2],
        planner: &mut RealFftPlanner<f32>,
        task: &Task,
    ) -> Result<[Vec<f32>; 2], String> {
        let fft = planner.plan_fft_forward(N_FFT);
        let ifft = planner.plan_fft_inverse(N_FFT);
        let mut spec = Array4::<f32>::zeros((1, 4, DIM_F, DIM_T));
        let mut inbuf = fft.make_input_vec();
        let mut out = fft.make_output_vec();
        let mut scratch = fft.make_scratch_vec();
        for (c, x) in ch.iter().enumerate() {
            for t in 0..DIM_T {
                // centred frames, reflect-padded at the ends (torch.stft center=True)
                for (n, v) in inbuf.iter_mut().enumerate() {
                    let i = (t * HOP + n) as i64 - TRIM as i64;
                    let len = x.len() as i64;
                    let j = if i < 0 {
                        -i
                    } else if i >= len {
                        2 * (len - 1) - i
                    } else {
                        i
                    };
                    *v = x[j.clamp(0, len - 1) as usize] * self.window[n];
                }
                fft.process_with_scratch(&mut inbuf, &mut out, &mut scratch)
                    .map_err(|e| e.to_string())?;
                for f in 3..DIM_F {
                    // the lowest 3 bins are zeroed, as the model expects
                    spec[[0, 2 * c, f, t]] = out[f].re;
                    spec[[0, 2 * c + 1, f, t]] = out[f].im;
                }
            }
        }
        // An ideal estimate changes sign with the input. Cancel the
        // polarity-independent error in the complex spectrum before ISTFT.
        task.check()?;
        let mut pred = Vec::with_capacity(spec.len());
        spec.mapv_inplace(|v| -v);
        self.predict(&spec, |negative| pred.extend_from_slice(negative))?;
        task.check()?;
        spec.mapv_inplace(|v| -v);
        self.predict(&spec, |positive| combine_polarities(&mut pred, positive))?;
        drop(spec);
        task.check()?;
        let at = |k: usize, f: usize, t: usize| pred[(k * DIM_F + f) * DIM_T + t];
        // inverse STFT with window-squared normalisation (torch.istft center=True), length CHUNK
        let mut result = [vec![0f32; CHUNK], vec![0f32; CHUNK]];
        let norm = &self.norm;
        let mut acc = vec![0f32; CHUNK + N_FFT];
        let mut sbuf = ifft.make_input_vec();
        let mut tbuf = ifft.make_output_vec();
        let mut scratch = ifft.make_scratch_vec();
        for c in 0..2 {
            acc.iter_mut().for_each(|v| *v = 0.0);
            for t in 0..DIM_T {
                for (f, s) in sbuf.iter_mut().enumerate() {
                    *s = if f < DIM_F && f > 0 {
                        Complex32::new(at(2 * c, f, t), at(2 * c + 1, f, t))
                    } else if f == 0 {
                        Complex32::new(at(2 * c, 0, t), 0.0)
                    } else {
                        Complex32::new(0.0, 0.0)
                    };
                }
                ifft.process_with_scratch(&mut sbuf, &mut tbuf, &mut scratch)
                    .map_err(|e| e.to_string())?;
                for n in 0..N_FFT {
                    acc[t * HOP + n] += tbuf[n] / N_FFT as f32 * self.window[n];
                }
            }
            for i in 0..CHUNK {
                let k = i + TRIM;
                result[c][i] = if norm[k] > 1e-11 {
                    acc[k] / norm[k]
                } else {
                    0.0
                };
            }
        }
        Ok(result)
    }
}

impl Mdx {
    /// Stereo float PCM at 44100 Hz. A piece includes context on either side.
    pub fn separate(
        &mut self,
        stereo: &[f32],
        keep: usize,
        task: &Task,
        base: f32,
        span: f32,
    ) -> Result<Vec<f32>, String> {
        let len = stereo.len() / 2;
        let mut ch: [Vec<f32>; 2] =
            std::array::from_fn(|c| stereo[c..].iter().step_by(2).copied().collect());
        let rate = RATE;
        // the model hears the music at one level whatever the app's volume (peak 0.9), and the lead is given back
        // at the level it came. (The mix was only turned down when louder, and the model's music then scaled by
        // the peak: with Spotify's volume low, peak 0.005, almost none of the music was taken away, the "lead
        // vocal" was the whole mix, and no syllable bars, and little melody, could be learned from it.)
        let peak = ch.iter().flatten().fold(0f32, |m, v| m.max(v.abs()));
        let want = (keep as f64 / rate * 16_000.0).round() as usize;
        if peak < 1e-6 {
            return Ok(vec![0.0; want]);
        }
        let gain = 0.9 / peak;
        for v in ch.iter_mut().flatten() {
            *v *= gain;
        }
        // demix: pad, overlapping Hann-weighted chunks
        let gen = CHUNK - 2 * TRIM;
        let pad = gen + TRIM - len % gen;
        let total = TRIM + len + pad;
        let step = (0.75 * CHUNK as f64) as usize;
        // Input gain, padding and windows still use the complete context. A
        // chunk that starts beyond the kept samples and the resampler's
        // right wing cannot affect the crop. Leave a full STFT half-window
        // (2560 samples) for the resampler, whose radius here is 45.
        let needed = (keep + TRIM).min(len);
        let padded: [Vec<f32>; 2] = [0, 1].map(|c| {
            let mut v = vec![0f32; TRIM];
            v.extend_from_slice(&ch[c]);
            v.resize(total.max(TRIM + needed + CHUNK), 0.0);
            v
        });
        let mut acc = [vec![0f32; total], vec![0f32; total]];
        let mut div = vec![0f32; total];
        let mut planner = RealFftPlanner::<f32>::new();
        let mut i = 0;
        while i < TRIM + needed {
            task.check()?;
            let end = (i + CHUNK).min(total);
            let actual = end - i;
            let music = self.run_chunk(
                [&padded[0][i..i + CHUNK], &padded[1][i..i + CHUNK]],
                &mut planner,
                task,
            )?;
            let tail;
            let w = if actual == CHUNK {
                &self.hann
            } else {
                tail = (0..actual)
                    .map(|n| {
                        if actual > 1 {
                            0.5 - 0.5
                                * (2.0 * std::f32::consts::PI * n as f32 / (actual - 1) as f32)
                                    .cos()
                        } else {
                            1.0
                        }
                    })
                    .collect::<Vec<_>>();
                &tail
            };
            task.progress(
                base + span * (i + step).min(TRIM + needed) as f32 / (TRIM + needed) as f32,
                "分离主唱",
            )?;
            for n in 0..actual {
                acc[0][i + n] += music[0][n] * w[n];
                acc[1][i + n] += music[1][n] * w[n];
                div[i + n] += w[n];
            }
            i += step;
        }
        // lead vocal = mix - music (with backing vocals) × compensation, mono, then to 16 kHz
        let mut lead = vec![0f32; needed];
        for k in 0..needed {
            let j = k + TRIM;
            let d = if div[j] > 0.0 { div[j] } else { 1.0 };
            let m0 = acc[0][j] / d;
            let m1 = acc[1][j] / d;
            lead[k] = 0.5 * ((ch[0][k] - COMPENSATE * m0) + (ch[1][k] - COMPENSATE * m1)) / gain;
        }
        Ok(Resampler::new(RATE, 16_000.0).offline(&lead, want))
    }
}

#[test]
fn opposite_polarities_cancel_bias_without_changing_phase_or_amplitude() {
    // Real/imaginary bins with an identical additive error in both passes.
    let mut negative = [0.25, -2.75, 1.25, -0.5];
    combine_polarities(&mut negative, &[0.25, 3.25, -0.75, -0.5]);
    assert_eq!(negative, [0., 3., -1., 0.]);
}
