use serde::Serialize;
use std::sync::Mutex;
extern "C" {
    fn studio_source(i: u32, label: *mut i8, cap: usize) -> u32;
    fn studio_connect(id: u32, generation: u32) -> bool;
}
#[derive(Default)]
struct Keys {
    generation: u32,
    velocity: std::collections::BTreeMap<(u8, u8), u8>,
    down: std::collections::BTreeSet<(u8, u8)>,
    held: std::collections::BTreeSet<(u8, u8)>,
    pedal: [bool; 16],
}
impl Keys {
    fn push(&mut self, word: u32) {
        let channel = ((word >> 16) & 15) as u8;
        let key = (channel, ((word >> 8) & 127) as u8);
        let value = word & 127;
        let c = channel as usize;
        match (word >> 20) & 15 {
            9 if value != 0 => {
                self.down.insert(key);
                self.velocity.insert(key, value as u8);
                self.held.remove(&key);
            }
            8 | 9 => {
                self.velocity.remove(&key);
                if self.down.remove(&key) && self.pedal[c] {
                    self.held.insert(key);
                }
            }
            11 if matches!(key.1, 64 | 120 | 121 | 123) => {
                // All Notes Off releases physical keys while sustain remains active.
                // All Sound Off also silences sustained notes without resetting CC64.
                if key.1 == 123 && self.pedal[c] {
                    self.held
                        .extend(self.down.iter().filter(|k| k.0 == channel).copied());
                }
                if key.1 == 120 || key.1 == 123 {
                    self.velocity.retain(|k, _| k.0 != channel);
                    self.down.retain(|k| k.0 != channel)
                } else {
                    self.pedal[c] = key.1 == 64 && value >= 64;
                }
                if !self.pedal[c] || key.1 == 120 {
                    self.held.retain(|k| k.0 != channel)
                }
            }
            _ => (),
        }
    }
}
static KEYS: std::sync::LazyLock<Mutex<Keys>> = std::sync::LazyLock::new(Default::default);
static CONNECTION: Mutex<u32> = Mutex::new(0);
#[no_mangle]
extern "C" fn studio_event(generation: u32, word: u32) {
    if let Ok(mut k) = KEYS.lock() {
        if generation == k.generation {
            k.push(word)
        }
    }
}
#[derive(Serialize)]
pub struct Snapshot {
    velocity: std::collections::BTreeMap<u8, u8>,
    down: Vec<u8>,
    held: Vec<u8>,
    pedal: bool,
    device: u32,
}
#[tauri::command]
pub fn midi_state() -> Result<Snapshot, String> {
    let device = CONNECTION.lock().map_err(|e| e.to_string())?;
    let k = KEYS.lock().map_err(|e| e.to_string())?;
    Ok(Snapshot {
        velocity: k.velocity.iter().map(|(k, v)| (k.1, *v)).collect(),
        down: k.down.iter().map(|k| k.1).collect(),
        held: k.held.iter().map(|k| k.1).collect(),
        pedal: k.pedal.contains(&true),
        device: *device,
    })
}
#[tauri::command]
pub fn midi_sources() -> Vec<(u32, String)> {
    let mut out = vec![];
    for i in 0..1024 {
        let mut name = [0i8; 512];
        let id = unsafe { studio_source(i, name.as_mut_ptr(), name.len()) };
        if id == 0 {
            break;
        }
        let text = unsafe { std::ffi::CStr::from_ptr(name.as_ptr()) }
            .to_string_lossy()
            .to_string();
        out.push((id, text))
    }
    out
}
#[tauri::command]
pub fn midi_connect(id: u32) -> Result<(), String> {
    let mut device = CONNECTION.lock().map_err(|e| e.to_string())?;
    let generation = {
        let mut keys = KEYS.lock().map_err(|e| e.to_string())?;
        *keys = Keys {
            generation: keys.generation.wrapping_add(1),
            ..Keys::default()
        };
        keys.generation
    };
    *device = 0;
    if !unsafe { studio_connect(id, generation) } {
        return Err("无法连接 MIDI 设备".into());
    }
    *device = id;
    Ok(())
}
#[test]
fn pedal_and_channels() {
    let mut keys = Keys::default();
    for w in [0x20903c60, 0x20904060, 0x20b0407f, 0x20903c00, 0x20804040] {
        keys.push(w)
    }
    assert!(keys.down.is_empty());
    assert_eq!(keys.held.len(), 2);
    keys.push(0x20b14000);
    assert_eq!(keys.held.len(), 2);
    keys.push(0x20b04000);
    assert!(keys.held.is_empty());
    keys.push(0x20904520);
    keys.push(0x20b07b00);
    assert!(keys.down.is_empty());
}

#[test]
fn disconnect_clears_keys_and_ignores_stale_callbacks() {
    let generation = KEYS.lock().unwrap().generation;
    studio_event(generation, 0x20904060);
    studio_event(generation, 0x20b0407f);
    studio_event(generation, 0x20804040);
    assert_eq!(midi_state().unwrap().held, vec![64]);
    midi_connect(0).unwrap();
    studio_event(generation, 0x20904060);
    let after = midi_state().unwrap();
    assert!(!after.pedal && after.held.is_empty() && after.down.is_empty() && after.device == 0)
}
#[test]
fn channel_mode_messages_do_not_reset_sustain_incorrectly() {
    let mut k = Keys::default();
    for word in [0x20b0407f, 0x20903c60, 0x20b07b00] {
        k.push(word)
    }
    assert!(k.down.is_empty() && k.pedal[0] && k.held.contains(&(0, 60)));
    k.push(0x20b07800);
    assert!(k.held.is_empty() && k.pedal[0]);
    k.push(0x20b07900);
    assert!(!k.pedal[0]);
}

#[test]
fn independent_velocity_and_release() {
    let mut keys = Keys::default();
    keys.push(0x20903c60);
    keys.push(0x20904037);
    assert_eq!(keys.velocity.get(&(0, 60)), Some(&96));
    assert_eq!(keys.velocity.get(&(0, 64)), Some(&55));
    keys.push(0x20804000);
    assert_eq!(keys.velocity.len(), 1);
    keys.push(0x20b07b00);
    assert!(keys.velocity.is_empty());
}
