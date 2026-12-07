use std::io::Read;
use std::path::Path;

use crate::filesystem::{decode_utf16, is_binary_start, should_ignore};

#[derive(serde::Serialize)]
pub struct SearchMatch {
    pub path: String,
    pub line: usize,
    pub text: String,
}

#[tauri::command]
pub async fn search_in_project(
    root: String,
    query: String,
    case_sensitive: bool,
) -> Result<Vec<SearchMatch>, String> {
    if query.is_empty() {
        return Ok(Vec::new());
    }
    // Offload to a blocking thread so large repos don't stall the Tauri thread pool.
    tauri::async_runtime::spawn_blocking(move || {
        let root_path = Path::new(&root);
        if !root_path.is_dir() {
            return Err("Root is not a directory".to_string());
        }
        let mut results = Vec::new();
        let query_lower = if case_sensitive {
            String::new()
        } else {
            query.to_lowercase()
        };
        let mut seen = std::collections::HashSet::new();
        if let Ok(canon) = root_path.canonicalize() {
            seen.insert(canon);
        }
        search_dir(
            root_path,
            &query,
            &query_lower,
            case_sensitive,
            &mut results,
            500,
            &mut seen,
        );
        Ok(results)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn search_dir(
    dir: &Path,
    query: &str,
    query_lower: &str,
    case_sensitive: bool,
    results: &mut Vec<SearchMatch>,
    max_results: usize,
    seen: &mut std::collections::HashSet<std::path::PathBuf>,
) {
    if results.len() >= max_results {
        return;
    }
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(_) => return,
    };
    for entry in entries.flatten() {
        if results.len() >= max_results {
            return;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        let path = entry.path();
        let (is_dir, is_symlink) = match entry.file_type() {
            Ok(ft) if !ft.is_symlink() => (ft.is_dir(), false),
            _ => (path.is_dir(), true),
        };
        // Match the tree: skip ignored directories only — dotfiles (.env,
        // .github, .gitignore) are visible in the tree and stay searchable.
        if is_dir && should_ignore(&name) {
            continue;
        }
        if is_dir {
            // Canonicalize every visited directory so symlinks back to a non-symlink
            // subdirectory match `seen` and never duplicate search results.
            let canon = path.canonicalize().unwrap_or_else(|_| path.clone());
            if seen.insert(canon) {
                search_dir(
                    &path,
                    query,
                    query_lower,
                    case_sensitive,
                    results,
                    max_results,
                    seen,
                );
            }
        } else {
            // Follow symlinks for file size so large linked files cannot bypass the 5 MB cap.
            let metadata = if is_symlink {
                std::fs::metadata(&path)
            } else {
                entry.metadata()
            };
            let Ok(metadata) = metadata else {
                continue;
            };
            if metadata.len() > 5 * 1024 * 1024 {
                continue;
            }
            search_file(
                &path,
                query,
                query_lower,
                case_sensitive,
                results,
                max_results,
            );
        }
    }
}

fn search_file(
    path: &Path,
    query: &str,
    query_lower: &str,
    case_sensitive: bool,
    results: &mut Vec<SearchMatch>,
    max_results: usize,
) {
    let mut file = match std::fs::File::open(path) {
        Ok(f) => f,
        Err(_) => return,
    };
    let mut header = [0u8; 8192];
    let n = match file.read(&mut header) {
        Ok(n) => n,
        Err(_) => return,
    };
    if is_binary_start(&header[..n]) {
        return;
    }
    let mut bytes = header[..n].to_vec();
    if n == header.len() && file.read_to_end(&mut bytes).is_err() {
        return;
    }
    // UTF-16 files (Windows logs) decode; strip UTF-8 BOM on line 1; everything else stays lossy UTF-8.
    let content = decode_utf16(&bytes, true).unwrap_or_else(|| {
        let slice = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(&bytes);
        String::from_utf8_lossy(slice).into_owned()
    });
    for (line_num, line) in content.lines().enumerate() {
        if results.len() >= max_results {
            return;
        }
        // Fast path: case-sensitive search needs no per-line allocation.
        let hit = if case_sensitive {
            line.contains(query)
        } else {
            line.to_lowercase().contains(query_lower)
        };
        if hit {
            let trimmed = if line.len() > 300 {
                let mut end = 300;
                while !line.is_char_boundary(end) {
                    end -= 1;
                }
                format!("{}...", &line[..end])
            } else {
                line.to_string()
            };
            results.push(SearchMatch {
                path: path.to_string_lossy().into_owned(),
                line: line_num + 1,
                text: trimmed,
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    struct TempDir(std::path::PathBuf);
    impl TempDir {
        fn new(name: &str) -> Self {
            let unique = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let path = std::env::temp_dir().join(format!("lightread_{name}_{unique}"));
            std::fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn test_search_respects_ignore_binary_and_dotfiles() {
        let dir = TempDir::new("search_filter");
        std::fs::create_dir_all(dir.0.join(".git")).unwrap();
        std::fs::create_dir_all(dir.0.join("node_modules")).unwrap();
        std::fs::write(dir.0.join(".git/config"), "needle in git\n").unwrap();
        std::fs::write(dir.0.join("node_modules/pkg.js"), "needle in nm\n").unwrap();
        std::fs::write(dir.0.join(".env"), "API_KEY=Needle\n").unwrap();
        std::fs::write(dir.0.join("notes.txt"), "first line\nNeedle here\n").unwrap();
        // PNG header -> binary file should be skipped
        std::fs::write(
            dir.0.join("img.png"),
            [0x89, 0x50, 0x4E, 0x47, b'n', b'e', b'e', b'd', b'l', b'e'],
        )
        .unwrap();

        let mut results = Vec::new();
        let mut seen = HashSet::new();
        search_dir(
            &dir.0,
            "needle",
            "needle",
            false,
            &mut results,
            50,
            &mut seen,
        );
        assert_eq!(results.len(), 2);
        let paths: Vec<_> = results.iter().map(|m| m.path.clone()).collect();
        assert!(paths.iter().any(|p| p.ends_with(".env")));
        assert!(paths.iter().any(|p| p.ends_with("notes.txt")));

        let mut cs_results = Vec::new();
        let mut cs_seen = HashSet::new();
        search_dir(
            &dir.0,
            "needle",
            "",
            true,
            &mut cs_results,
            50,
            &mut cs_seen,
        );
        assert!(cs_results.is_empty());
    }

    #[test]
    fn test_search_truncates_long_utf8_lines_safely() {
        let dir = TempDir::new("search_truncate");
        let long_line = format!("needle {}", "é".repeat(200));
        let file = dir.0.join("long.txt");
        std::fs::write(&file, &long_line).unwrap();

        let mut results = Vec::new();
        search_file(&file, "needle", "needle", false, &mut results, 10);
        assert_eq!(results.len(), 1);
        assert!(results[0].text.ends_with("..."));
        assert!(results[0].text.len() <= 303);
    }

    #[test]
    fn test_search_decodes_utf16_and_strips_utf8_bom() {
        let dir = TempDir::new("search_encoding");
        let utf16_file = dir.0.join("win.log");
        let mut utf16_bytes = vec![0xFFu8, 0xFE];
        for unit in "hello needle".encode_utf16() {
            utf16_bytes.extend_from_slice(&unit.to_le_bytes());
        }
        std::fs::write(&utf16_file, utf16_bytes).unwrap();

        let bom_file = dir.0.join("bom.txt");
        let mut bom_bytes = vec![0xEFu8, 0xBB, 0xBF];
        bom_bytes.extend_from_slice(b"needle-start");
        std::fs::write(&bom_file, bom_bytes).unwrap();

        let mut results = Vec::new();
        let mut seen = HashSet::new();
        search_dir(
            &dir.0,
            "needle",
            "needle",
            false,
            &mut results,
            10,
            &mut seen,
        );
        assert_eq!(results.len(), 2);
        let bom_match = results
            .iter()
            .find(|r| r.path.ends_with("bom.txt"))
            .unwrap();
        assert_eq!(bom_match.text, "needle-start");
    }
}
