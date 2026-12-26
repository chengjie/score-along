use tauri::{
    AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Window,
    WindowEvent,
};

const MINI: &str = "metronome";
const WIDTH: f64 = 552.0;
const HEIGHT: f64 = 72.0;

// Only the two fixed peers and event names are reachable from JavaScript.
#[tauri::command]
pub fn metronome_relay(window: WebviewWindow, payload: serde_json::Value) -> Result<(), String> {
    let (target, event) = match window.label() {
        "main" => (MINI, "metronome-state"),
        MINI => {
            // These controls move the UI back into the workspace, which can
            // still be minimized while the floating strip is in use.
            if matches!(payload.as_str(), Some("expand" | "pin")) {
                if let Some(owner) = window.get_webview_window("main") {
                    let _ = owner.unminimize();
                    let _ = owner.set_focus();
                }
            }
            ("main", "metronome-input")
        }
        _ => return Err("无法连接节拍器迷你条".into()),
    };
    window
        .emit_to(target, event, payload)
        .map_err(|e| e.to_string())
}

pub fn close(app: &AppHandle) -> tauri::Result<()> {
    if let Some(strip) = app.get_webview_window(MINI) {
        strip.destroy()?;
    }
    Ok(())
}

// The main WebView owns audio and practice state. The strip is only a controller.
#[tauri::command]
pub async fn metronome_window(window: WebviewWindow, open: bool) -> Result<(), String> {
    if window.label() != "main" {
        return Err("只能从主窗口切换节拍器迷你条".into());
    }
    if !open {
        return close(window.app_handle()).map_err(|e| e.to_string());
    }
    if let Some(strip) = window.get_webview_window(MINI) {
        return strip.show().map_err(|e| e.to_string());
    }
    let mut builder = WebviewWindowBuilder::new(
        window.app_handle(),
        MINI,
        WebviewUrl::App("index.html?metronome=mini".into()),
    )
    .title("循谱 · 节拍器")
    .inner_size(WIDTH, HEIGHT)
    .decorations(false)
    .resizable(false)
    .minimizable(false)
    .maximizable(false)
    .always_on_top(true)
    .focused(false)
    .accept_first_mouse(true);
    // Use the monitor's work area so the strip clears the menu bar and Dock.
    if let Ok(Some(monitor)) = window.current_monitor() {
        let area = monitor.work_area();
        let origin = area.position.to_logical::<f64>(monitor.scale_factor());
        let size = area.size.to_logical::<f64>(monitor.scale_factor());
        builder = builder.position(
            origin.x + ((size.width - WIDTH) / 2.0).max(0.0),
            origin.y + (size.height - HEIGHT - 20.0).max(0.0),
        );
    } else {
        builder = builder.center();
    }
    let strip = builder.build().map_err(|e| e.to_string())?;
    if crate::verifying() {
        let scale = strip.scale_factor().map_err(|e| e.to_string())?;
        let size = strip
            .inner_size()
            .map_err(|e| e.to_string())?
            .to_logical::<f64>(scale);
        if !strip.is_always_on_top().unwrap_or(false)
            || strip.is_resizable().unwrap_or(true)
            || strip.is_decorated().unwrap_or(true)
            || (size.width - WIDTH).abs() > 1.0
            || (size.height - HEIGHT).abs() > 1.0
        {
            let _ = strip.destroy();
            return Err("节拍器迷你条窗口尺寸或置顶状态异常".into());
        }
    }
    Ok(())
}

pub fn window_event(window: &Window, event: &WindowEvent) {
    if !matches!(event, WindowEvent::Destroyed) {
        return;
    }
    match window.label() {
        "main" => {
            let _ = close(window.app_handle());
        }
        MINI => {
            let _ = window.emit_to("main", "metronome-closed", ());
        }
        _ => {}
    }
}
