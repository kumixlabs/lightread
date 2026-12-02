mod filesystem;
mod search;
mod watchers;
mod window_state;

use tauri::{Emitter, Manager};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        // File-association support: a second instance started by "Open with
        // LightRead" forwards its argv to the running instance, focuses window, and exits.
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            if let Err(e) = app.emit("single-instance", argv) {
                log::warn!("failed to forward single-instance args: {e}");
            }
        }))
        .manage(watchers::WatcherState::default())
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
            window_state::reset_window_state,
        ])
        .build(tauri::generate_context!())
        .map_err(|e| e.to_string())
        .expect("error while building tauri application")
        .run(|_app, _event| {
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
                        let _ = window.set_focus();
                    }
                    if let Err(e) = _app.emit("mac-open", paths) {
                        log::warn!("failed to forward macOS open events: {e}");
                    }
                }
            }
        });
}
