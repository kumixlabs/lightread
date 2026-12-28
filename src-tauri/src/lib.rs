mod cache;
mod filesystem;
mod search;
mod snap_layout;
mod watchers;
mod window_state;

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{Emitter, Manager};

#[cfg(any(windows, test))]
fn is_portable_windows_exe(exe: &std::path::Path, pkg_name: &str) -> bool {
    let has_marker = exe
        .parent()
        .map(|dir| dir.join(format!("{pkg_name}.portable")))
        .is_some_and(|marker| marker.is_file());
    let has_portable_suffix = exe
        .file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| name.to_ascii_lowercase().ends_with("-portable.exe"));
    has_marker || has_portable_suffix
}

/// Toggle DevTools in debug builds (`browserAcceleratorKeys: false` suppresses WebView2's built-in F12).
#[tauri::command]
fn toggle_devtools(window: tauri::WebviewWindow) {
    #[cfg(debug_assertions)]
    {
        if window.is_devtools_open() {
            window.close_devtools();
        } else {
            window.open_devtools();
        }
    }
    #[cfg(not(debug_assertions))]
    let _ = window;
}

/// Returns whether this build supports in-app updates (disabled in debug, non-AppImage Linux, or `.portable` / `-portable.exe` Windows builds).
#[tauri::command]
fn supports_in_app_updates() -> bool {
    if cfg!(debug_assertions) {
        return false;
    }
    #[cfg(target_os = "linux")]
    {
        if std::env::var_os("APPIMAGE").is_none() {
            return false;
        }
    }
    #[cfg(windows)]
    {
        if std::env::current_exe()
            .ok()
            .is_some_and(|exe| is_portable_windows_exe(&exe, env!("CARGO_PKG_NAME")))
        {
            return false;
        }
    }
    true
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        // File-association support: a second instance started by "Open with
        // LightRead" forwards its argv to the running instance, focuses window, and exits.
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            if let Some(window) = app.get_webview_window("main") {
                window_state::focus_window(&window);
            }
            let resolved: Vec<String> = argv
                .into_iter()
                .enumerate()
                .map(|(i, arg)| {
                    if i == 0 || arg.starts_with('-') {
                        return arg;
                    }
                    let p = std::path::Path::new(&arg);
                    if p.is_absolute() || cwd.is_empty() {
                        arg
                    } else {
                        std::path::Path::new(&cwd)
                            .join(p)
                            .to_string_lossy()
                            .into_owned()
                    }
                })
                .collect();
            if let Err(e) = app.emit("single-instance", resolved) {
                log::warn!("failed to forward single-instance args: {e}");
            }
        }))
        .manage(watchers::WatcherState::default())
        .manage(snap_layout::SnapLayoutState::default())
        .manage(window_state::WindowStateManager::default())
        .setup(|app| {
            let log_builder = tauri_plugin_log::Builder::default().level(log::LevelFilter::Info);
            // Release builds log to a rotating file so bug reports are possible;
            // debug builds also log to stdout.
            let log_builder = if cfg!(debug_assertions) {
                log_builder.targets([tauri_plugin_log::Target::new(
                    tauri_plugin_log::TargetKind::Stdout,
                )])
            } else {
                use tauri::Manager;
                let dir = app
                    .path()
                    .app_log_dir()
                    .unwrap_or_else(|_| std::path::PathBuf::from("."));
                log_builder.targets([
                    tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Folder {
                        path: dir,
                        file_name: None,
                    }),
                    tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Webview),
                ])
            };
            app.handle().plugin(log_builder.build())?;

            if let Some(window) = app.get_webview_window("main") {
                window_state::restore_window_state(&window);

                let win_clone = window.clone();
                window.on_window_event(move |event| match event {
                    tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Moved(_) => {
                        window_state::update_window_geometry(&win_clone, false);
                    }
                    tauri::WindowEvent::CloseRequested { .. } | tauri::WindowEvent::Destroyed => {
                        window_state::update_window_geometry(&win_clone, true);
                    }
                    _ => {}
                });
            }

            Ok(())
        })
        .on_page_load(|webview, payload| {
            static INITIAL_FOCUS: AtomicBool = AtomicBool::new(false);
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished)
                && !INITIAL_FOCUS.swap(true, Ordering::SeqCst)
            {
                if let Some(window) = webview.app_handle().get_webview_window(webview.label()) {
                    window_state::focus_window(&window);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            filesystem::read_text_file,
            filesystem::read_text_file_lossy,
            filesystem::write_text_file,
            filesystem::read_directory,
            filesystem::get_file_metadata,
            filesystem::file_exists,
            filesystem::get_cli_args,
            filesystem::create_file,
            filesystem::create_dir,
            filesystem::rename_path,
            filesystem::delete_path,
            filesystem::grant_asset_scope,
            filesystem::read_app_config,
            filesystem::write_app_config,
            watchers::start_file_watch,
            watchers::stop_file_watch,
            watchers::stop_all_watches,
            search::search_in_project,
            supports_in_app_updates,
            toggle_devtools,
            snap_layout::set_maximize_button_rect,
            cache::cache_size,
            cache::clear_cache,
            window_state::reset_window_state,
        ])
        .build(tauri::generate_context!())
        .map_err(|e| e.to_string())
        .expect("error while building tauri application")
        .run(|_app, _event| {
            if let tauri::RunEvent::Ready = _event {
                if let Some(window) = _app.get_webview_window("main") {
                    window_state::focus_window(&window);
                }
            }
            if let tauri::RunEvent::Exit = _event {
                if let Some(window) = _app.get_webview_window("main") {
                    window_state::update_window_geometry(&window, true);
                }
            }
            // macOS: "Open with LightRead" while already running — the
            // single-instance plugin is Windows/Linux only, so Finder file
            // URLs arrive here and are forwarded to the frontend.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = _event {
                let paths: Vec<String> = urls
                    .into_iter()
                    .filter_map(|u| {
                        u.to_file_path()
                            .ok()
                            .map(|p| p.to_string_lossy().into_owned())
                            .or_else(|| (u.scheme() != "file").then(|| u.to_string()))
                    })
                    .filter(|p| !p.is_empty())
                    .collect();
                if !paths.is_empty() {
                    if let Some(window) = _app.get_webview_window("main") {
                        window_state::focus_window(&window);
                    }
                    if let Err(e) = _app.emit("mac-open", paths) {
                        log::warn!("failed to forward macOS open events: {e}");
                    }
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::is_portable_windows_exe;
    use std::path::PathBuf;

    #[test]
    fn test_is_portable_windows_exe_by_suffix_and_marker() {
        let pkg = env!("CARGO_PKG_NAME");
        let portable_exe = PathBuf::from(format!(
            "C:/Downloads/LightRead-{}-windows-x64-portable.exe",
            env!("CARGO_PKG_VERSION")
        ));
        assert!(is_portable_windows_exe(&portable_exe, pkg));

        let temp_dir =
            std::env::temp_dir().join(format!("lightread_portable_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&temp_dir);
        std::fs::create_dir_all(&temp_dir).unwrap();
        let installed_exe = temp_dir.join(format!("{pkg}.exe"));
        std::fs::write(&installed_exe, b"").unwrap();
        assert!(!is_portable_windows_exe(&installed_exe, pkg));

        std::fs::write(temp_dir.join(format!("{pkg}.portable")), b"").unwrap();
        assert!(is_portable_windows_exe(&installed_exe, pkg));
        let _ = std::fs::remove_dir_all(&temp_dir);
    }
}
