mod vocal;
mod update;
mod backup;
mod input;
mod midi;
mod metronome;
mod storage;
use rusqlite::Connection;
use std::sync::Mutex;
use storage::{init, read, Attempt};
use tauri::{Manager, State};

struct Store(Mutex<Connection>);

// Only the backup layer needs legacy attempts. Normal practice is transient.
#[tauri::command]
fn history(store: State<'_, Store>) -> Result<Vec<Attempt>, String> {
    let db = store.0.lock().map_err(|e| e.to_string())?;
    read(&db).map_err(|e| e.to_string())
}
#[tauri::command]
fn verifying() -> bool {
    std::env::args().any(|arg| arg == "--verify-launch")
}
#[tauri::command]
fn mounted(app: tauri::AppHandle, failure: Option<String>, stage: Option<String>) {
    if verifying() {
        if let Some(phase) = stage {
            eprintln!("SCOREALONG_CHECK {phase}");
            return;
        }
        if let Some(reason) = failure {
            eprintln!("SCOREALONG_VERIFY_FAILED {reason}");
            app.exit(1);
            return;
        }
        extern "C" {
            fn studio_window_layout(window: *mut std::ffi::c_void) -> bool;
        }
        let verified = app.get_webview_window("main")
            .and_then(|w| w.ns_window().ok())
            .is_some_and(|window| unsafe { studio_window_layout(window) });
        if !verified {
            eprintln!("SCOREALONG_VERIFY_FAILED native window layout");
            app.exit(1);
            return;
        }
        println!("SCOREALONG_READY {}", env!("CARGO_PKG_VERSION"));
        app.exit(0);
    }
}
fn main() {
    let mut builder = tauri::Builder::default();
    if verifying() {
        if std::env::args().any(|arg| arg == "--verify-vocal") {
            builder = builder.append_invoke_initialization_script("window.__studioVoiceCheck = true;");
        }
        builder = builder.append_invoke_initialization_script(r#"
          ;(() => {
            // Keep launch checks independent of installed language packs and user preferences.
            Object.defineProperty(window, 'localStorage', { value: window.sessionStorage })
            const fail = (cause) => window.__TAURI_INTERNALS__.invoke("mounted", {failure: String(cause).slice(0,300)})
            window.addEventListener("error", e => fail(e.message || "script unavailable"))
            window.addEventListener("unhandledrejection", e => fail(e.reason))
            if (new URLSearchParams(location.search).get("metronome") === "mini") return
            setTimeout(() => {
              if (!document.querySelector("main h1")) fail("Workspace failed to mount")
            }, 10000)
          })();
        "#);
    }
    builder
        .on_page_load(|webview, page| {
            if webview.label() == "main" {
                vocal::clear();
                if matches!(page.event(), tauri::webview::PageLoadEvent::Started) {
                    let _ = metronome::close(webview.app_handle());
                }
            }
        })
        .on_window_event(metronome::window_event)
        .setup(|app| {
            let models = if cfg!(debug_assertions) {
                std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("models")
            } else { app.path().resource_dir()?.join("models") };
            vocal::configure(models, app.path().app_cache_dir().ok());
            let mut db = if verifying() {
                Connection::open_in_memory()?
            } else {
                let dir = app.path().app_data_dir()?;
                std::fs::create_dir_all(&dir)?;
                let conn = Connection::open(dir.join("studio.sqlite3"))?;
                let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
                let tables: i64 = conn.query_row(
                    "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='attempts'",
                    [],
                    |r| r.get(0),
                )?;
                if version < 2 && tables > 0 {
                    let stamp = std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)?
                        .as_millis();
                    let path = dir.join(format!("studio-before-v2-{stamp}.sqlite3"));
                    conn.execute("VACUUM INTO ?1", [path.to_string_lossy().as_ref()])?;
                }
                conn
            };
            init(&mut db)?;
            app.manage(Store(Mutex::new(db)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            vocal::vocal_capabilities, vocal::vocal_begin, vocal::vocal_chunk,
            vocal::vocal_progress, vocal::vocal_analyze, vocal::vocal_cancel,
            vocal::vocal_preview, vocal::vocal_live,
            backup::save_backup,
            backup::save_vault,backup::scan_page,
            backup::save_document,
            backup::save_wav,
            backup::save_xml,backup::read_pdf,backup::print_sheet,
            update::check_github_update,
            update::open_github_releases,
            update::install_github_update,
            backup::export_harp,
            backup::restore_backup,
            history,
            metronome::metronome_window,
            metronome::metronome_relay,
            verifying,
            mounted,
            input::capture_devices,
            input::capture_permission,
            input::capture_open,
            input::capture_read,
            input::capture_close,
            midi::midi_state,
            midi::midi_sources,
            midi::midi_connect
        ])
        .run(tauri::generate_context!())
        .expect("ScoreAlong startup failed");
}
