# LightRead

**Read. Edit. Preview. Nothing Else.**

A lightweight document reader & editor for Windows, macOS, and Linux. Think Windows Notepad, but better: open any document, read it nicely, edit it simply — with Markdown preview, a file explorer, tabs, and search. Built with Tauri 2, React, TypeScript, @kumix/ui, and Tailwind CSS.

## Features

### Viewing

- **Markdown preview** — GitHub-flavored: Shiki-highlighted code blocks, tables, task lists, local images via asset protocol and remote `https:` images, hover `#` anchor links, Outline / TOC panel with scroll-spy, collapsible YAML frontmatter. Raw HTML is stripped for safety.
- **Code viewer** — Shiki syntax highlighting (100+ languages, lazy-loaded), themes, line numbers, word wrap. Highlighted view stays read-only, with an **Edit** toggle to switch to plain-text editing.
- **Customizable typography** — font size (10–28 px) and line height (1.00–3.00) synced across preview, editor, and code viewers.
- **Code themes** — Shiki color scheme selector (Auto, GitHub Light/Dark, One Dark Pro, Dracula, Nord, Vitesse, Catppuccin, Monokai).
- **Edit anything text-based** — notepad-style editing for `.txt`, `.md`, code files (JSON/TS/etc.), HTML, SVG, and CSV source; `Ctrl+S` to save, dirty tabs marked.
- **Pretty JSON** — minified JSON is indented on display.
- **CSV/TSV tables** — sticky header, delimiter auto-detect.
- **Images / SVG / HTML** — zoomable images, sandboxed previews (no script execution).
- **Audio / video preview** — MP3, WAV, FLAC, M4A, MP4, WebM, MOV (+ MKV/AVI best-effort) play in-tab via native controls; clear error card when a codec is unsupported. Preview-only — no playlists, no library.
- **Large files** — over 10 MB open truncated & read-only; over 100 MB refused.

### Editing

- **Notepad-style plain text** for `.md` source, `.txt`, `.log`, `.ini`, `.env` and friends (UTF-8 and BOM-marked UTF-16LE/BE) — a native textarea with optional synchronized line numbers and full native undo.
- **`Ctrl+S`** save, **`Ctrl+Shift+S`** Save As (text files only, preserving UTF-8 and UTF-16 encoding and BOM), dirty indicator (`•`) on tabs, unsaved-change prompts on close/exit.
- **Find & Replace** (`Ctrl+F` / `Ctrl+H`) with match case and replace-all.
- **External changes** — clean tabs can reload automatically. If a file changes on disk while you edit, LightRead asks before overwriting it, including when you save on exit.

### Workspace

- **Explorer** — lazy file tree with filter; `.git`/`node_modules`/… ignored.
- **Live tree** — external deletes/renames/creates show up automatically, no refresh needed.
- **Create / rename / delete** — right-click in the sidebar: New File, New Folder, Rename (inline), Move to trash (recoverable via OS trash).
- **Tabs** — middle-click close, close others/all, cycle (`Ctrl+Tab`).
- **Quick open** (`Ctrl+P`), **project search** (`Ctrl+Shift+F`), **recents palette** (`Ctrl+R`), breadcrumbs, recents.
- **Session restore** — last open tabs (paths only) reopen on launch.
### Platform & System

- **Window state persistence** — remembers window size, position, and maximized state across sessions.
- **OS configuration persistence** — settings, recents, and sessions sync directly to standard OS config folders (`lightread/config.json`).
- **Auto-updater** — silent background update check & download on launch with manual **Restart to update** confirmation (holding restart if tabs have unsaved changes), backed by GitHub Releases and cryptographic signatures.
- **Multi-language & theme** — built-in English / Indonesia (`use-intl`) localization, pre-mount dark-mode sync (zero light flash), and root `ErrorBoundary`.
- **Drag & drop** — drop files or folders directly into the window to open.
- **Single-instance & associations** — "Open with LightRead" file associations (`.md`, `.markdown`, `.txt`, `.log`, plus Explorer context-menu integration).
- **Settings reset** — confirmed "Reset to defaults" restoring settings and window geometry.
- **Clear cache (Windows)** — In Settings, under Application & Updates, check the estimated cache size and confirm **Clear cache** to remove cached images and files. Cookies, sign-in data, and preferences are not cleared. The option appears only when the app can measure its WebView2 disk cache.

## Download

Grab the latest release for your platform from [GitHub Releases](https://github.com/kumixlabs/lightread/releases):

| Platform                      | Artifact                                                              |
| ----------------------------- | --------------------------------------------------------------------- |
| Windows                       | `*-setup.exe` (installer) or portable `.exe` (needs WebView2 Runtime) |
| macOS (Apple Silicon / Intel) | `*.dmg`                                                               |
| Linux                         | `*.AppImage` or `*.deb`                                               |

> **Linux audio/video preview**: relies on system GStreamer codecs. If MP3/MP4 fails to play, install them once:
> `sudo apt install gstreamer1.0-plugins-good gstreamer1.0-plugins-bad gstreamer1.0-plugins-ugly gstreamer1.0-libav`
> (Windows and macOS use OS codecs — nothing to install.)

> macOS builds are ad-hoc signed: on first launch, right-click the app → **Open**.

## Development

- [Bun](https://bun.sh/) 1.5.0 or higher

```bash
bun install                                        # install deps
bun run lint                                       # Biome check
bun run types:check                                # TypeScript check (tsc -b)
bun test                                           # Frontend unit tests
bun run build                                      # frontend build (tsc + vite)
cargo fmt --check                                  # Rust format check (in src-tauri/)
cargo check --locked                               # rust typecheck (in src-tauri/)
cargo clippy --locked --all-targets -- -D warnings # Rust linter (in src-tauri/)
cargo test --locked                                # Rust tests (in src-tauri/)
bun tauri dev                                      # full dev launch
bun tauri build                                    # production build
```

## License

MIT
