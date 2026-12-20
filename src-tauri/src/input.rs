use std::sync::Mutex;
use std::time::Duration;
extern "C" {
    fn studio_inputs(ids: *mut u32, capacity: u32) -> u32;
    fn studio_input_label(id: u32, dest: *mut i8, capacity: u32);
    fn studio_permission(request: bool) -> i32;
    fn studio_begin(id: u32) -> i32;
    fn studio_end();
    fn studio_read(from: u32, out: *mut i16, capacity: u32, gap: *mut bool) -> u32;
}

#[tauri::command]
pub fn capture_devices() -> Vec<(u32, String)> {
    let mut ids = [0; 256];
    let n = unsafe { studio_inputs(ids.as_mut_ptr(), ids.len() as u32) };
    ids[..n as usize]
        .iter()
        .map(|&id| {
            let mut label = [0u8; 512];
            unsafe { studio_input_label(id, label.as_mut_ptr().cast(), label.len() as u32) };
            let end = label.iter().position(|&b| b == 0).unwrap_or(label.len());
            (id, String::from_utf8_lossy(&label[..end]).into_owned())
        })
        .collect()
}

#[tauri::command]
pub fn capture_permission(request: bool) -> i32 {
    unsafe { studio_permission(request) }
}
static ACTIVE: Mutex<Option<String>> = Mutex::new(None);

#[tauri::command]
pub fn capture_open(token: String, device: u32) -> Result<(), String> {
    if token.len() != 36 || capture_permission(false) != 1 {
        return Err("请先授权麦克风。".into());
    }
    let mut guard = ACTIVE.lock().map_err(|_| "原生录制不可用")?;
    if guard.is_some() {
        return Err("录制尚未结束，请稍后再试。".into());
    }
    if device != 0 && !capture_devices().iter().any(|d| d.0 == device) {
        return Err("所选设备已断开。".into());
    }
    let status = unsafe { studio_begin(device) };
    if status != 0 {
        unsafe { studio_end() };
        return Err(format!(
            "Core Audio 启动失败（{status}），请切换到兼容输入。"
        ));
    }
    *guard = Some(token.clone());
    // A stalled or reloaded WebView cannot leave the device running.
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(10));
        capture_close(token);
    });
    Ok(())
}
#[tauri::command]
pub fn capture_read(token: String, offset: u32) -> Result<(Vec<i16>, bool), String> {
    let guard = ACTIVE.lock().map_err(|_| "原生录制不可用")?;
    if guard.as_ref() != Some(&token) {
        return Err("录制已结束。".into());
    }
    let mut data = vec![0; 8192];
    let mut gap = false;
    let n = unsafe { studio_read(offset, data.as_mut_ptr(), data.len() as u32, &mut gap) };
    data.truncate(n as usize);
    Ok((data, gap))
}
#[tauri::command]
pub fn capture_close(token: String) {
    if let Ok(mut guard) = ACTIVE.lock() {
        if guard.as_ref() == Some(&token) {
            unsafe { studio_end() };
            *guard = None;
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    extern "C" {
        fn studio_simulate(data: *const i16, n: u32, frame: f64);
    }
    #[test]
    fn native_input_keeps_contiguous_prefix_and_isolates_sessions() {
        let id = "mock".to_string();
        *ACTIVE.lock().unwrap() = Some(id.clone());
        let data = [100i16, -500, 30, 11];
        for frame in [0., 4., 100., 104.] {
            unsafe { studio_simulate(data.as_ptr(), 4, frame) };
        }
        capture_close("stale".into());
        assert!(capture_read("stale".into(), 0).is_err());
        assert_eq!(
            capture_read(id.clone(), 2).unwrap(),
            (vec![30, 11, 100, -500, 30, 11], true)
        );
        assert!(capture_read(id.clone(), 8).unwrap().0.is_empty());
        capture_close(id.clone());
        assert!(capture_read(id.clone(), 0).is_err());
        *ACTIVE.lock().unwrap() = Some(id.clone());
        assert_eq!(capture_read(id.clone(), 0).unwrap(), (vec![], false));
        capture_close(id);
    }
}
