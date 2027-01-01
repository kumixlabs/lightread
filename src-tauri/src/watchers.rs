use notify_debouncer_mini::DebouncedEventBatch;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{Emitter, State};

type WatcherMap = Mutex<HashMap<String, Box<dyn std::any::Any + Send>>>;

#[derive(Default)]
pub struct WatcherState {
    pub watchers: WatcherMap,
}

fn is_relevant_tree_event(watch_root: &Path, event_path: &Path) -> bool {
    let rel = if let Ok(r) = event_path.strip_prefix(watch_root) {
        r.to_path_buf()
    } else if let Ok(canon) = event_path.canonicalize() {
        let Ok(r) = canon.strip_prefix(watch_root) else {
            // Event is outside or un-strippable relative to watch_root — don't suppress.
            return true;
        };
        r.to_path_buf()
    } else {
        return true;
    };
    // Only ancestors are filtered: the leaf may be a plain file named like an
    // ignored dir (e.g. `build`), or a deleted path that can no longer be stat'ed.
    !rel.ancestors()
        .skip(1)
        .filter_map(Path::file_name)
        .any(|name| name.to_str().is_some_and(crate::filesystem::should_ignore))
}

#[tauri::command]
pub async fn start_file_watch(
    path: String,
    recursive: Option<bool>,
    app: tauri::AppHandle,
    state: State<'_, WatcherState>,
) -> Result<(), String> {
    let recursive = recursive.unwrap_or(false);
    let event_path = path.clone();
    // Create and register the OS file watcher off the main thread so large
    // recursive workspaces never stall the WebView event loop.
    let debouncer = tauri::async_runtime::spawn_blocking(move || {
        let watch_path = PathBuf::from(&event_path);
        let root_watch = watch_path
            .canonicalize()
            .unwrap_or_else(|_| watch_path.clone());
        // Recursive watch (workspace tree) emits a distinct event so the frontend
        // refreshes the tree instead of flagging a single tab file as changed.
        let event_name: &'static str = if recursive {
            "tree-changed"
        } else {
            "file-changed"
        };

        let mut debouncer = notify_debouncer_mini::new_debouncer(
            std::time::Duration::from_millis(500),
            move |res: notify_debouncer_mini::DebounceEventResult| {
                // ponytail: debouncer-mini gives no event kinds; if remove-vs-write
                // filtering ever matters, switch to notify-debouncer-full.
                if let Ok(batch) = res {
                    let relevant = match batch {
                        DebouncedEventBatch::Events(events) if recursive => events
                            .iter()
                            .any(|ev| is_relevant_tree_event(&root_watch, &ev.path)),
                        _ => true,
                    };
                    if relevant {
                        let _ = app.emit(event_name, &event_path);
                    }
                }
            },
        )
        .map_err(|e| e.to_string())?;

        debouncer
            .watcher()
            .watch(
                &watch_path,
                if recursive {
                    notify_debouncer_mini::notify::RecursiveMode::Recursive
                } else {
                    notify_debouncer_mini::notify::RecursiveMode::NonRecursive
                },
            )
            .map_err(|e| e.to_string())?;

        Ok::<_, String>(debouncer)
    })
    .await
    .map_err(|e| e.to_string())??;

    let old = {
        let mut watchers = state.watchers.lock().map_err(|e| e.to_string())?;
        watchers.insert(path, Box::new(debouncer))
    };
    if let Some(old) = old {
        let _ = tauri::async_runtime::spawn_blocking(move || drop(old)).await;
    }

    Ok(())
}

#[tauri::command]
pub async fn stop_file_watch(path: String, state: State<'_, WatcherState>) -> Result<(), String> {
    let removed = {
        let mut watchers = state.watchers.lock().map_err(|e| e.to_string())?;
        watchers.remove(&path)
    };
    if let Some(removed) = removed {
        let _ = tauri::async_runtime::spawn_blocking(move || drop(removed)).await;
    }
    Ok(())
}

#[tauri::command]
pub async fn stop_all_watches(state: State<'_, WatcherState>) -> Result<(), String> {
    let drained = {
        let mut watchers = state.watchers.lock().map_err(|e| e.to_string())?;
        std::mem::take(&mut *watchers)
    };
    if !drained.is_empty() {
        let _ = tauri::async_runtime::spawn_blocking(move || drop(drained)).await;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::is_relevant_tree_event;
    use std::path::Path;

    #[test]
    fn test_is_relevant_tree_event_skips_ignored_dirs() {
        let root = Path::new("/workspace");
        assert!(!is_relevant_tree_event(
            root,
            Path::new("/workspace/.git/index")
        ));
        assert!(!is_relevant_tree_event(
            root,
            Path::new("/workspace/node_modules/pkg/index.js")
        ));
        assert!(!is_relevant_tree_event(
            root,
            Path::new("/workspace/src-tauri/target/debug/app.exe")
        ));
        assert!(is_relevant_tree_event(
            root,
            Path::new("/workspace/src/main.ts")
        ));
        // An ancestor above watch_root named like an ignored dir must not silence workspace events.
        assert!(is_relevant_tree_event(
            Path::new("/build/workspace"),
            Path::new("/build/workspace/src/main.ts")
        ));
        assert!(is_relevant_tree_event(
            Path::new("D:/build/workspace"),
            Path::new("d:/build/workspace/src/main.ts")
        ));
        // A leaf (file or deleted path) named like an ignored dir must still refresh the tree.
        assert!(is_relevant_tree_event(
            root,
            Path::new("/workspace/scripts/build")
        ));
    }
}
