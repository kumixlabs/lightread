use std::io::Read;
use std::path::Path;

#[derive(Debug, Clone, serde::Serialize)]
pub struct FileEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
    pub children: Option<Vec<FileEntry>>,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct FileMetadata {
    pub size: u64,
    pub is_dir: bool,
    pub is_binary: bool,
    pub modified: Option<f64>,
    pub extension: Option<String>,
}

pub const MAX_TEXT_SIZE: u64 = 100 * 1024 * 1024;

const IGNORED_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    ".next",
    "dist",
    "build",
    "target",
    "__pycache__",
    ".venv",
    "venv",
    ".idea",
    ".vscode",
    ".cache",
    "coverage",
    ".turbo",
];

pub fn should_ignore(name: &str) -> bool {
    IGNORED_DIRS.contains(&name)
}

pub fn is_binary_start(bytes: &[u8]) -> bool {
    if bytes.is_empty() {
        return false;
    }
    if bytes.starts_with(&[0xFF, 0xD8])
        || bytes.starts_with(&[0x89, 0x50, 0x4E, 0x47])
        || bytes.starts_with(&[0x47, 0x49, 0x46, 0x38])
        || bytes.starts_with(&[0x42, 0x4D])
        || bytes.starts_with(&[0x49, 0x49, 0x2A, 0x00])
        || bytes.starts_with(&[0x4D, 0x5A])
        || bytes.starts_with(&[0x37, 0x7A, 0xBC, 0xAF, 0x27, 0x1C])
        || bytes.starts_with(&[0x50, 0x4B, 0x03, 0x04])
        || bytes.starts_with(&[0x52, 0x61, 0x72, 0x21])
    {
        return true;
    }
    let check_len = bytes.len().min(8192);
    let chunk = &bytes[..check_len];
    let control_count = chunk
        .iter()
        .filter(|&&b| b == 0 || (b < 0x09) || (b > 0x0D && b < 0x20))
        .count();
    let ratio = control_count as f32 / check_len as f32;
    ratio > 0.1
}

#[tauri::command]
pub fn read_text_file(path: String) -> Result<String, String> {
    let path = Path::new(&path);
    let metadata = std::fs::metadata(path).map_err(|e| e.to_string())?;
    if metadata.len() > MAX_TEXT_SIZE {
        return Err(format!(
            "File too large: {} MB (max {} MB)",
            metadata.len() / 1024 / 1024,
            MAX_TEXT_SIZE / 1024 / 1024
        ));
    }
    let mut bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    if is_binary_start(&bytes) {
        return Err("binary_file".to_string());
    }
    // Strip UTF-8 BOM so editors/previews never see a stray U+FEFF.
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        bytes.drain(0..3);
    }
    String::from_utf8(bytes).map_err(|_| "encoding_error".to_string())
}

#[tauri::command]
pub fn read_text_file_lossy(path: String) -> Result<String, String> {
    let path = Path::new(&path);
    let metadata = std::fs::metadata(path).map_err(|e| e.to_string())?;
    if metadata.len() > MAX_TEXT_SIZE {
        return Err("File too large".to_string());
    }
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return Ok(String::from_utf8_lossy(&bytes[3..]).into_owned());
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

#[tauri::command]
pub fn write_text_file(path: String, contents: String) -> Result<(), String> {
    // Write-then-rename: a crash mid-write never truncates the original file.
    let tmp = format!("{path}.lightread.tmp");
    std::fs::write(&tmp, contents.as_bytes()).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        e.to_string()
    })
}

#[tauri::command]
pub fn read_directory(path: String, depth: u32, max_depth: u32) -> Result<Vec<FileEntry>, String> {
    let dir = Path::new(&path);
    if !dir.is_dir() {
        return Err("Not a directory".to_string());
    }
    // Canonicalize to detect symlink cycles: if a symlink points back to an
    // ancestor we've already visited, skip it to avoid infinite recursion.
    let canonical = dir.canonicalize().unwrap_or_else(|_| dir.to_path_buf());
    let mut seen = std::collections::HashSet::new();
    seen.insert(canonical);
    read_directory_inner(dir, depth, max_depth, &mut seen)
}

fn read_directory_inner(
    dir: &Path,
    depth: u32,
    max_depth: u32,
    seen: &mut std::collections::HashSet<std::path::PathBuf>,
) -> Result<Vec<FileEntry>, String> {
    let mut entries: Vec<FileEntry> = Vec::new();

    let read_dir = std::fs::read_dir(dir).map_err(|e| e.to_string())?;
    let mut all_entries: Vec<_> = read_dir.filter_map(|e| e.ok()).collect();
    all_entries.sort_by(|a, b| {
        let a_is_dir = a.file_type().map(|t| t.is_dir()).unwrap_or(false);
        let b_is_dir = b.file_type().map(|t| t.is_dir()).unwrap_or(false);
        match (a_is_dir, b_is_dir) {
            (true, false) => std::cmp::Ordering::Less,
            (false, true) => std::cmp::Ordering::Greater,
            _ => {
                let a_name = a.file_name();
                let b_name = b.file_name();
                natural_cmp(&a_name.to_string_lossy(), &b_name.to_string_lossy())
            }
        }
    });

    for entry in all_entries {
        let name = entry.file_name().to_string_lossy().into_owned();
        let entry_path = entry.path();
        let is_dir = entry.file_type().map(|t| t.is_dir()).unwrap_or(false);
        // The ignore list is directory names; plain files named "dist"/"target"
        // stay visible so the tree never hides real files.
        if is_dir && should_ignore(&name) {
            continue;
        }
        let size = entry.metadata().map(|m| m.len()).unwrap_or(0);

        let children = if is_dir && depth < max_depth {
            // Symlink cycle detection: skip if canonical path already visited.
            let canon = entry_path
                .canonicalize()
                .unwrap_or_else(|_| entry_path.clone());
            if seen.insert(canon) {
                read_directory_inner(&entry_path, depth + 1, max_depth, seen).ok()
            } else {
                None // symlink cycle — skip
            }
        } else {
            None
        };

        entries.push(FileEntry {
            name,
            path: entry_path.to_string_lossy().into_owned(),
            is_dir,
            size,
            children,
        });
    }

    Ok(entries)
}

#[tauri::command]
pub fn get_file_metadata(path: String) -> Result<FileMetadata, String> {
    let path = Path::new(&path);
    let metadata = std::fs::metadata(path).map_err(|e| e.to_string())?;

    let is_binary = if metadata.is_dir() {
        false
    } else {
        let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
        let mut reader = std::io::BufReader::new(file);
        let mut buf = [0u8; 8192];
        let n = reader.read(&mut buf).unwrap_or(0);
        is_binary_start(&buf[..n])
    };

    Ok(FileMetadata {
        size: metadata.len(),
        is_dir: metadata.is_dir(),
        is_binary,
        modified: metadata
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs_f64()),
        extension: path.extension().map(|e| e.to_string_lossy().into_owned()),
    })
}

#[tauri::command]
pub fn file_exists(path: String) -> bool {
    Path::new(&path).exists()
}

#[tauri::command]
pub fn get_cli_args() -> Vec<String> {
    std::env::args().skip(1).collect()
}

/// Create an empty file (fails if it already exists — never clobber).
#[tauri::command]
pub fn create_file(path: String) -> Result<(), String> {
    std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Create an empty directory (fails if it already exists).
#[tauri::command]
pub fn create_dir(path: String) -> Result<(), String> {
    std::fs::create_dir(&path).map_err(|e| e.to_string())
}

/// Rename/move a file or directory within the workspace.
#[tauri::command]
pub fn rename_path(from: String, to: String) -> Result<(), String> {
    if Path::new(&to).exists() {
        return Err("target already exists".into());
    }
    std::fs::rename(&from, &to).map_err(|e| e.to_string())
}

/// Move a file or directory to the OS trash (recoverable delete).
#[tauri::command]
pub fn delete_path(path: String) -> Result<(), String> {
    trash::delete(&path).map_err(|e| e.to_string())
}

/// Grant asset-protocol scope for a user-opened file/folder. Static scopes
/// cannot cover "open anything from anywhere" — the user action here is the
/// authorization.
#[tauri::command]
pub fn grant_asset_scope(app: tauri::AppHandle, path: String, is_dir: bool) -> Result<(), String> {
    use tauri::Manager;
    let scopes = app.state::<tauri::scope::Scopes>();
    if is_dir {
        scopes.allow_directory(&path, true)
    } else {
        scopes.allow_file(&path)
    }
    .map_err(|e| e.to_string())
}

fn get_lightread_config_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    use tauri::Manager;
    let base = app.path().config_dir().map_err(|e| e.to_string())?;
    Ok(base.join("lightread").join("config.json"))
}

/// Read app configuration JSON from standard OS config directory.
#[tauri::command]
pub fn read_app_config(app: tauri::AppHandle) -> Result<Option<String>, String> {
    use tauri::Manager;
    let config_path = get_lightread_config_path(&app)?;
    if !config_path.exists() {
        // Fallback migration: check old LightRead or com.lightread.app dir if exists
        let old_candidates = [
            app.path()
                .config_dir()
                .map(|b| b.join("LightRead").join("config.json")),
            app.path().app_config_dir().map(|b| b.join("config.json")),
        ];
        for candidate in old_candidates.into_iter().flatten() {
            if candidate.exists() {
                if let Ok(content) = std::fs::read_to_string(&candidate) {
                    let _ = write_app_config(app, content.clone());
                    return Ok(Some(content));
                }
            }
        }
        return Ok(None);
    }
    std::fs::read_to_string(&config_path)
        .map(Some)
        .map_err(|e| e.to_string())
}

/// Write app configuration JSON to standard OS config directory.
#[tauri::command]
pub fn write_app_config(app: tauri::AppHandle, content: String) -> Result<(), String> {
    let config_path = get_lightread_config_path(&app)?;
    if let Some(parent) = config_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = config_path.with_extension("json.tmp");
    std::fs::write(&tmp, content).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &config_path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        e.to_string()
    })
}

/// Natural sort comparison (alphanumeric/human sorting).
/// Orders embedded numbers by numeric value (e.g. "2" before "10")
/// while remaining case-insensitive.
pub fn natural_cmp(a: &str, b: &str) -> std::cmp::Ordering {
    let mut a_bytes = a.as_bytes();
    let mut b_bytes = b.as_bytes();
    let mut tie_breaker = std::cmp::Ordering::Equal;

    while !a_bytes.is_empty() && !b_bytes.is_empty() {
        if a_bytes[0].is_ascii_digit() && b_bytes[0].is_ascii_digit() {
            let a_len = a_bytes.iter().take_while(|b| b.is_ascii_digit()).count();
            let b_len = b_bytes.iter().take_while(|b| b.is_ascii_digit()).count();

            let a_digits = &a_bytes[..a_len];
            let b_digits = &b_bytes[..b_len];

            let a_nonzero = a_digits.iter().position(|&b| b != b'0').unwrap_or(a_len);
            let b_nonzero = b_digits.iter().position(|&b| b != b'0').unwrap_or(b_len);

            let a_val = &a_digits[a_nonzero..];
            let b_val = &b_digits[b_nonzero..];

            match a_val.len().cmp(&b_val.len()) {
                std::cmp::Ordering::Equal => {
                    let val_cmp = a_val.cmp(b_val);
                    if val_cmp != std::cmp::Ordering::Equal {
                        return val_cmp;
                    }
                    if tie_breaker == std::cmp::Ordering::Equal && a_len != b_len {
                        tie_breaker = a_len.cmp(&b_len);
                    }
                }
                ord => return ord,
            }

            a_bytes = &a_bytes[a_len..];
            b_bytes = &b_bytes[b_len..];
        } else {
            let ca = a_bytes[0].to_ascii_lowercase();
            let cb = b_bytes[0].to_ascii_lowercase();
            if ca != cb {
                return ca.cmp(&cb);
            }
            a_bytes = &a_bytes[1..];
            b_bytes = &b_bytes[1..];
        }
    }

    match a_bytes.len().cmp(&b_bytes.len()) {
        std::cmp::Ordering::Equal => {
            if tie_breaker != std::cmp::Ordering::Equal {
                tie_breaker
            } else {
                a.cmp(b)
            }
        }
        ord => ord,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_natural_sort_ordering() {
        let mut list = vec!["1", "10", "11", "2", "3", "4", "5", "20"];
        list.sort_by(|a, b| natural_cmp(a, b));
        assert_eq!(list, vec!["1", "2", "3", "4", "5", "10", "11", "20"]);

        let mut files = vec!["file10.txt", "file1.txt", "file2.txt", "file20.txt"];
        files.sort_by(|a, b| natural_cmp(a, b));
        assert_eq!(
            files,
            vec!["file1.txt", "file2.txt", "file10.txt", "file20.txt"]
        );

        let mut mixed = vec!["item1", "Item2", "item10"];
        mixed.sort_by(|a, b| natural_cmp(a, b));
        assert_eq!(mixed, vec!["item1", "Item2", "item10"]);
    }
}
