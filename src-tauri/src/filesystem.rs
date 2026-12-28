use std::io::{Read, Write};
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
/// The frontend keeps at most 10M UTF-16 units, which never needs more than 32 MB
/// of UTF-8/UTF-16 text; reading further only bloats the IPC payload.
const MAX_READ_BYTES: u64 = 32 * 1024 * 1024;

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

/// BOM-marked UTF-16 (LE/BE) — the Windows default for PowerShell 5.1
/// `Out-File` and `.reg` exports. UTF-32LE shares the `FF FE` prefix, so it is
/// excluded here and left to the binary heuristic.
pub fn is_utf16(bytes: &[u8]) -> bool {
    (bytes.starts_with(&[0xFF, 0xFE]) && !bytes.starts_with(&[0xFF, 0xFE, 0, 0]))
        || bytes.starts_with(&[0xFE, 0xFF])
}

/// Decode BOM-marked UTF-16 to UTF-8; `None` when the input has no UTF-16 BOM.
pub fn decode_utf16(bytes: &[u8], lossy: bool) -> Option<String> {
    let (body, big_endian) = if bytes.starts_with(&[0xFE, 0xFF]) {
        (&bytes[2..], true)
    } else if is_utf16(bytes) {
        (&bytes[2..], false)
    } else {
        return None;
    };
    let (chunks, rem) = body.as_chunks::<2>();
    if !lossy && !rem.is_empty() {
        return None;
    }
    let mut units: Vec<u16> = chunks
        .iter()
        .map(|c| {
            if big_endian {
                u16::from_be_bytes(*c)
            } else {
                u16::from_le_bytes(*c)
            }
        })
        .collect();
    if lossy {
        if !rem.is_empty() {
            units.push(0xFFFD);
        }
        Some(String::from_utf16_lossy(&units))
    } else {
        String::from_utf16(&units).ok()
    }
}

/// Read the head of a text file of known `len`, cut back to a code-point boundary
/// so strict decoding still succeeds on the truncated prefix.
pub fn read_text_prefix(path: &Path, len: u64, limit: u64) -> Result<Vec<u8>, String> {
    let limit = len.min(limit);
    let mut bytes = Vec::with_capacity(limit as usize);
    std::fs::File::open(path)
        .map_err(|e| e.to_string())?
        .take(limit)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if len > limit {
        if is_utf16(&bytes) {
            let body = 2 + (bytes.len() - 2) / 2 * 2;
            bytes.truncate(body);
            if body >= 4 {
                let (lo, hi) = (bytes[body - 2], bytes[body - 1]);
                let unit = if bytes.starts_with(&[0xFE, 0xFF]) {
                    u16::from_be_bytes([lo, hi])
                } else {
                    u16::from_le_bytes([lo, hi])
                };
                // Never leave a trailing high surrogate for the strict decoder.
                if (0xD800..=0xDBFF).contains(&unit) {
                    bytes.truncate(body - 2);
                }
            }
        } else if let Err(e) = std::str::from_utf8(&bytes) {
            if e.error_len().is_none() {
                bytes.truncate(e.valid_up_to());
            }
        }
    }
    Ok(bytes)
}

pub fn is_binary_start(bytes: &[u8]) -> bool {
    if bytes.is_empty() || is_utf16(bytes) {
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

#[derive(Clone, Copy, Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TextEncoding {
    Utf8,
    Utf8Bom,
    Utf16Le,
    Utf16Be,
}

fn decode_text(mut bytes: Vec<u8>) -> Result<(String, TextEncoding), String> {
    if is_binary_start(&bytes) {
        return Err("binary_file".into());
    }
    if is_utf16(&bytes) {
        let encoding = if bytes[0] == 0xff {
            TextEncoding::Utf16Le
        } else {
            TextEncoding::Utf16Be
        };
        return decode_utf16(&bytes, false)
            .map(|text| (text, encoding))
            .ok_or_else(|| "encoding_error".into());
    }
    let encoding = if bytes.starts_with(b"\xef\xbb\xbf") {
        bytes.drain(..3);
        TextEncoding::Utf8Bom
    } else {
        TextEncoding::Utf8
    };
    String::from_utf8(bytes)
        .map(|text| (text, encoding))
        .map_err(|_| "encoding_error".into())
}

#[tauri::command]
pub async fn read_text_file(path: String) -> Result<(String, TextEncoding), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = Path::new(&path);
        let metadata = std::fs::metadata(path).map_err(|e| e.to_string())?;
        if metadata.len() > MAX_TEXT_SIZE {
            return Err("file_too_large".into());
        }
        decode_text(read_text_prefix(path, metadata.len(), MAX_READ_BYTES)?)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn read_text_file_lossy(path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = Path::new(&path);
        let metadata = std::fs::metadata(path).map_err(|e| e.to_string())?;
        if metadata.len() > MAX_TEXT_SIZE {
            return Err("file_too_large".into());
        }
        let bytes = read_text_prefix(path, metadata.len(), MAX_READ_BYTES)?;
        if let Some(text) = decode_utf16(&bytes, true) {
            return Ok(text);
        }
        if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
            return Ok(String::from_utf8_lossy(&bytes[3..]).into_owned());
        }
        Ok(String::from_utf8_lossy(&bytes).into_owned())
    })
    .await
    .map_err(|e| e.to_string())?
}

pub(crate) fn atomic_write(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    replace_file(path, bytes, None).map(|_| ())
}

fn modified_time(meta: &std::fs::Metadata) -> Option<f64> {
    meta.modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()
        .map(|d| d.as_secs_f64())
}

fn replace_file(
    path: &Path,
    bytes: &[u8],
    expected: Option<(u64, f64)>,
) -> std::io::Result<Option<f64>> {
    let mut tmp =
        tempfile::NamedTempFile::new_in(path.parent().ok_or(std::io::ErrorKind::InvalidInput)?)?;
    tmp.write_all(bytes)?;
    let meta = match path.metadata() {
        Ok(meta) => Some(meta),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(e),
    };
    if let Some((size, modified)) = expected {
        if !meta.as_ref().is_some_and(|m| {
            m.len() == size && modified_time(m).is_some_and(|t| (t - modified).abs() < 0.000001)
        }) {
            return Err(std::io::Error::other("file_changed"));
        }
    }
    #[cfg(unix)]
    if let Some(meta) = meta {
        use std::os::unix::fs::PermissionsExt;
        // Never transfer setuid/setgid to replacement content.
        let mode = meta.permissions().mode() & 0o777;
        tmp.as_file()
            .set_permissions(std::fs::Permissions::from_mode(mode))?;
    }
    let saved = tmp.persist(path)?;
    Ok(saved.metadata().ok().and_then(|m| modified_time(&m)))
}

fn encode_text(contents: String, encoding: TextEncoding) -> Vec<u8> {
    match encoding {
        TextEncoding::Utf8 => contents.into_bytes(),
        TextEncoding::Utf8Bom => {
            let mut bytes = contents.into_bytes();
            bytes.splice(..0, [0xef, 0xbb, 0xbf]);
            bytes
        }
        TextEncoding::Utf16Le | TextEncoding::Utf16Be => {
            let encode = if matches!(encoding, TextEncoding::Utf16Le) {
                u16::to_le_bytes
            } else {
                u16::to_be_bytes
            };
            std::iter::once(0xfeff)
                .chain(contents.encode_utf16())
                .flat_map(encode)
                .collect()
        }
    }
}

#[tauri::command]
pub async fn write_text_file(
    path: String,
    contents: String,
    encoding: TextEncoding,
    expected: Option<(u64, f64)>,
) -> Result<(usize, Option<f64>), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = encode_text(contents, encoding);
        let modified =
            replace_file(Path::new(&path), &bytes, expected).map_err(|e| e.to_string())?;
        Ok((bytes.len(), modified))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn read_directory(
    path: String,
    depth: u32,
    max_depth: u32,
) -> Result<Vec<FileEntry>, String> {
    // Offload directory traversal to a blocking thread so opening large folders
    // never stalls the Tauri UI/event loop thread.
    tauri::async_runtime::spawn_blocking(move || {
        let dir = Path::new(&path);
        if !dir.is_dir() {
            return Err("not_directory".into());
        }
        // Canonicalize to detect symlink cycles: if a symlink points back to an
        // ancestor we've already visited, skip it to avoid infinite recursion.
        let canonical = dir.canonicalize().unwrap_or_else(|_| dir.to_path_buf());
        let mut seen = std::collections::HashSet::new();
        seen.insert(canonical);
        read_directory_inner(dir, depth, max_depth, &mut seen)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn read_directory_inner(
    dir: &Path,
    depth: u32,
    max_depth: u32,
    seen: &mut std::collections::HashSet<std::path::PathBuf>,
) -> Result<Vec<FileEntry>, String> {
    struct RawEntry {
        name: String,
        path: std::path::PathBuf,
        is_dir: bool,
        size: u64,
    }

    let read_dir = std::fs::read_dir(dir).map_err(|e| e.to_string())?;
    let mut raw_entries: Vec<RawEntry> = Vec::new();

    for entry in read_dir.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let entry_path = entry.path();
        // Use cached OS file_type from read_dir when not a symlink (zero extra syscalls);
        // follow symlinks via Path::is_dir so linked directories remain expandable.
        let is_dir = match entry.file_type() {
            Ok(ft) if !ft.is_symlink() => ft.is_dir(),
            _ => entry_path.is_dir(),
        };
        // The ignore list is directory names; plain files named "dist"/"target"
        // stay visible so the tree never hides real files.
        if is_dir && should_ignore(&name) {
            continue;
        }
        let size = if is_dir {
            0
        } else {
            entry.metadata().map(|m| m.len()).unwrap_or(0)
        };
        raw_entries.push(RawEntry {
            name,
            path: entry_path,
            is_dir,
            size,
        });
    }

    raw_entries.sort_by(|a, b| match (a.is_dir, b.is_dir) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => natural_cmp(&a.name, &b.name),
    });

    let mut entries = Vec::with_capacity(raw_entries.len());
    for entry in raw_entries {
        let children = if entry.is_dir && depth < max_depth {
            // Symlink cycle detection: skip if canonical path already visited.
            let canon = entry
                .path
                .canonicalize()
                .unwrap_or_else(|_| entry.path.clone());
            if seen.insert(canon) {
                read_directory_inner(&entry.path, depth + 1, max_depth, seen).ok()
            } else {
                None // symlink cycle — skip
            }
        } else {
            None
        };

        entries.push(FileEntry {
            name: entry.name,
            path: entry.path.to_string_lossy().into_owned(),
            is_dir: entry.is_dir,
            size: entry.size,
            children,
        });
    }

    Ok(entries)
}

#[tauri::command]
pub async fn get_file_metadata(
    path: String,
    stat_only: Option<bool>,
) -> Result<FileMetadata, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = Path::new(&path);
        let metadata = std::fs::metadata(path).map_err(|e| e.to_string())?;

        let is_binary = if stat_only.unwrap_or(false) || metadata.is_dir() {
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
            modified: modified_time(&metadata),
            extension: path.extension().map(|e| e.to_string_lossy().into_owned()),
        })
    })
    .await
    .map_err(|e| e.to_string())?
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
        return Err("target_exists".into());
    }
    std::fs::rename(&from, &to).map_err(|e| e.to_string())
}

/// Move a file or directory to the OS trash (recoverable delete).
#[tauri::command]
pub async fn delete_path(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || trash::delete(&path).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

/// Grant asset-protocol scope for a user-opened file/folder. Static scopes
/// cannot cover "open anything from anywhere" — the user action here is the
/// authorization.
#[tauri::command]
pub fn grant_asset_scope(
    app: tauri::AppHandle,
    path: String,
    is_dir: bool,
    recursive: bool,
) -> Result<(), String> {
    use tauri::Manager;
    let scopes = app.state::<tauri::scope::Scopes>();
    if is_dir {
        scopes.allow_directory(&path, recursive)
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

// Serialize config.json temp-file writes across async tasks so concurrent saves never collide.
static CONFIG_WRITE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn write_app_config_sync(app: &tauri::AppHandle, content: &str) -> Result<(), String> {
    let _guard = CONFIG_WRITE_LOCK.lock().map_err(|e| e.to_string())?;
    let config_path = get_lightread_config_path(app)?;
    if let Some(parent) = config_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    atomic_write(&config_path, content.as_bytes()).map_err(|e| e.to_string())
}

/// Read app configuration JSON from standard OS config directory.
#[tauri::command]
pub async fn read_app_config(app: tauri::AppHandle) -> Result<Option<String>, String> {
    use tauri::Manager;
    tauri::async_runtime::spawn_blocking(move || {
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
                        let _ = write_app_config_sync(&app, &content);
                        return Ok(Some(content));
                    }
                }
            }
            return Ok(None);
        }
        std::fs::read_to_string(&config_path)
            .map(Some)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Write app configuration JSON to standard OS config directory.
#[tauri::command]
pub async fn write_app_config(app: tauri::AppHandle, content: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || write_app_config_sync(&app, &content))
        .await
        .map_err(|e| e.to_string())?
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
    fn stale_save_leaves_external_edits_intact() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("note");
        let time = replace_file(&path, b"old", None).unwrap().unwrap();
        std::fs::write(&path, "external").unwrap();
        let err = replace_file(&path, b"mine", Some((3, time))).unwrap_err();
        assert_eq!(err.to_string(), "file_changed");
        assert_eq!(std::fs::read(&path).unwrap(), b"external");
    }

    #[cfg(unix)]
    #[test]
    fn preserves_executable_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("script");
        std::fs::write(&path, "before").unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o751)).unwrap();
        atomic_write(&path, b"after").unwrap();
        assert_eq!(path.metadata().unwrap().permissions().mode() & 0o777, 0o751);
    }

    #[test]
    fn preserves_text_encoding_and_unrelated_temp_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("note");
        let other = dir.path().join("note.lightread.tmp");
        std::fs::write(&other, "keep").unwrap();
        for bytes in [
            b"A".as_slice(),
            b"\xef\xbb\xbfA",
            b"\xff\xfeA\0",
            b"\xfe\xff\0A",
        ] {
            let (text, encoding) = decode_text(bytes.to_vec()).unwrap();
            assert_eq!(text, "A");
            atomic_write(&path, &encode_text(text, encoding)).unwrap();
            assert_eq!(std::fs::read(&path).unwrap(), bytes);
        }
        assert_eq!(std::fs::read_to_string(other).unwrap(), "keep");
    }

    #[test]
    fn test_read_text_prefix_cuts_on_code_point_boundary() {
        let dir = std::env::temp_dir().join(format!("lightread-prefix-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        // 3 × 4-byte chars, limit cuts through the second one.
        let utf8 = dir.join("utf8.txt");
        std::fs::write(&utf8, "😀😀😀").unwrap();
        assert_eq!(read_text_prefix(&utf8, 12, 7).unwrap(), "😀".as_bytes());
        assert_eq!(
            read_text_prefix(&utf8, 12, 12).unwrap(),
            "😀😀😀".as_bytes()
        );

        // BOM + 😀 (surrogate pair) + "a" + lone high surrogate; the cut lands after it.
        let le = dir.join("le.txt");
        std::fs::write(
            &le,
            [0xFF, 0xFE, 0x3D, 0xD8, 0x00, 0xDE, b'a', 0, 0x00, 0xD8],
        )
        .unwrap();
        let bytes = read_text_prefix(&le, 12, 10).unwrap();
        assert_eq!(decode_utf16(&bytes, false).as_deref(), Some("😀a"));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn test_utf16_decoded_as_text() {
        let le = [0xFF, 0xFE, b'H', 0, b'i', 0, 0xE9, 0x00];
        assert!(is_utf16(&le));
        assert!(!is_binary_start(&le));
        assert_eq!(decode_utf16(&le, false).as_deref(), Some("Hi\u{E9}"));
        let be = [0xFE, 0xFF, 0, b'H', 0, b'i'];
        assert_eq!(decode_utf16(&be, false).as_deref(), Some("Hi"));
        assert_eq!(decode_utf16(&be, true).as_deref(), Some("Hi"));
        assert!(decode_utf16(b"plain", false).is_none());
        assert!(!is_utf16(b"plain"));
        // UTF-32LE shares the UTF-16LE BOM prefix: stays binary.
        assert!(is_binary_start(&[0xFF, 0xFE, 0, 0, 0x48]));
        // Odd trailing byte: strict rejects so caller can prompt lossy; lossy keeps replacement char.
        let odd_le = [0xFF, 0xFE, b'H', 0, b'i', 0, 0x41];
        assert!(decode_utf16(&odd_le, false).is_none());
        assert_eq!(decode_utf16(&odd_le, true).as_deref(), Some("Hi\u{FFFD}"));
    }

    #[test]
    fn test_read_directory_inner_lazy_depth_and_ignore() {
        let root =
            std::env::temp_dir().join(format!("lightread_readdir_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("src")).unwrap();
        std::fs::create_dir_all(root.join("node_modules/pkg")).unwrap();
        std::fs::write(root.join("src/main.ts"), b"hi").unwrap();
        std::fs::write(root.join("note10.txt"), b"10").unwrap();
        std::fs::write(root.join("note2.txt"), b"2").unwrap();
        std::fs::write(root.join("node_modules/keep_out.txt"), b"x").unwrap();

        let mut seen = std::collections::HashSet::new();
        seen.insert(root.canonicalize().unwrap());
        let shallow = read_directory_inner(&root, 0, 0, &mut seen).unwrap();
        let names: Vec<_> = shallow.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, vec!["src", "note2.txt", "note10.txt"]);
        assert!(shallow[0].children.is_none());

        let mut seen_deep = std::collections::HashSet::new();
        seen_deep.insert(root.canonicalize().unwrap());
        let deep = read_directory_inner(&root, 0, 1, &mut seen_deep).unwrap();
        assert_eq!(
            deep[0].children.as_ref().map(|c| c[0].name.as_str()),
            Some("main.ts")
        );

        let _ = std::fs::remove_dir_all(&root);
    }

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
