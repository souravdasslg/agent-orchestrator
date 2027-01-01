mod daemon;

use daemon::{DaemonStatus, DaemonSupervisor};
use std::process::Command;
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

#[tauri::command]
fn daemon_get_status(sup: State<'_, DaemonSupervisor>) -> DaemonStatus {
    sup.status()
}

#[tauri::command]
fn daemon_start(sup: State<'_, DaemonSupervisor>) -> DaemonStatus {
    sup.start_async();
    sup.status()
}

#[tauri::command]
fn daemon_stop(sup: State<'_, DaemonSupervisor>) -> DaemonStatus {
    sup.stop()
}

#[tauri::command]
fn daemon_restart(sup: State<'_, DaemonSupervisor>) -> DaemonStatus {
    sup.restart()
}

#[tauri::command]
fn app_get_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

#[tauri::command]
fn app_open_external(app: AppHandle, url: String) -> Result<(), String> {
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn app_choose_directory(app: AppHandle, title: Option<String>) -> Option<String> {
    let mut builder = app.dialog().file();
    if let Some(t) = title {
        builder = builder.set_title(t);
    }
    builder.blocking_pick_folder().map(|p| p.to_string())
}

#[tauri::command]
fn clipboard_read_text() -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        let out = Command::new("/usr/bin/pbpaste")
            .output()
            .map_err(|e| e.to_string())?;
        return Ok(String::from_utf8_lossy(&out.stdout).into_owned());
    }
    #[cfg(not(target_os = "macos"))]
    {
        Ok(String::new())
    }
}

#[tauri::command]
fn clipboard_write_text(text: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        use std::io::Write;
        use std::process::Stdio;
        let mut child = Command::new("/usr/bin/pbcopy")
            .stdin(Stdio::piped())
            .spawn()
            .map_err(|e| e.to_string())?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin
                .write_all(text.as_bytes())
                .map_err(|e| e.to_string())?;
        }
        let _ = child.wait();
        return Ok(());
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = text;
        Ok(())
    }
}

#[tauri::command]
fn window_is_fullscreen(window: tauri::WebviewWindow) -> bool {
    window.is_fullscreen().unwrap_or(false)
}

#[tauri::command]
fn window_is_maximized(window: tauri::WebviewWindow) -> bool {
    window.is_maximized().unwrap_or(false)
}

#[tauri::command]
fn window_is_focused(window: tauri::WebviewWindow) -> bool {
    window.is_focused().unwrap_or(true)
}

#[tauri::command]
fn theme_set_window_material(window: tauri::WebviewWindow, material: String) -> serde_json::Value {
    #[cfg(target_os = "macos")]
    {
        use window_vibrancy::{
            apply_vibrancy, clear_vibrancy, NSVisualEffectMaterial, NSVisualEffectState,
        };
        if material == "solid" {
            let _ = clear_vibrancy(&window);
        } else {
            let _ = apply_vibrancy(
                &window,
                NSVisualEffectMaterial::UnderWindowBackground,
                Some(NSVisualEffectState::FollowsWindowActiveState),
                None,
            );
        }
        return serde_json::json!({ "applied": true, "requiresRestart": false });
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, material);
        serde_json::json!({ "applied": false, "requiresRestart": false })
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let sup = DaemonSupervisor::new(app.handle().clone());
            sup.start_async();
            app.manage(sup);

            if let Some(main_window) = app.get_webview_window("main") {
                #[cfg(target_os = "macos")]
                {
                    use window_vibrancy::{
                        apply_vibrancy, NSVisualEffectMaterial, NSVisualEffectState,
                    };
                    let _ = apply_vibrancy(
                        &main_window,
                        NSVisualEffectMaterial::UnderWindowBackground,
                        Some(NSVisualEffectState::FollowsWindowActiveState),
                        None,
                    );
                }
                let win = main_window.clone();
                main_window.on_window_event(move |event| match event {
                    WindowEvent::Focused(focused) => {
                        let _ = win.emit("ao:window-focused", focused);
                    }
                    WindowEvent::Resized(_) => {
                        let is_max = win.is_maximized().unwrap_or(false);
                        let is_fs = win.is_fullscreen().unwrap_or(false);
                        let _ = win.emit("ao:window-maximized", is_max);
                        let _ = win.emit("ao:window-fullscreen", is_fs);
                    }
                    _ => {}
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            daemon_get_status,
            daemon_start,
            daemon_stop,
            daemon_restart,
            app_get_version,
            app_open_external,
            app_choose_directory,
            clipboard_read_text,
            clipboard_write_text,
            window_is_fullscreen,
            window_is_maximized,
            window_is_focused,
            theme_set_window_material,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Tauri application")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(sup) = app_handle.try_state::<DaemonSupervisor>() {
                    sup.stop();
                }
            }
        });
}
