# Build & Validation Commands

Use Bun 1.5.0, as pinned in `package.json`.

- `bun install` — install dependencies
- `bun test` — run unit tests (Bun test runner)
- `bun run types:check` — typecheck all project references (`tsc -b`)
- `bun run lint` — lint and formatting check (`biome check`)
- `bun run lint:fix` — auto-fix linting issues (`biome check --write --unsafe`)
- `bun run format` — format files (`biome format --write`)
- `bun run build` — frontend production build (`tsc -b && vite build`)
- `cargo check --locked` — Rust backend typecheck (run in `src-tauri/`)
- `cargo fmt --check` — Rust format check, rustfmt default style (run in `src-tauri/`)
- `cargo clippy --locked --all-targets -- -D warnings` — Rust strict linter check (run in `src-tauri/`)
- `cargo test --locked` — run Rust backend unit tests (run in `src-tauri/`)
- `bun tauri dev` — full desktop app dev launch
- `bun tauri build` — production desktop app build

# Architecture & Tech Stack

- **Product**: LightRead — lightweight document reader & editor (PRD: `LightRead-PRD.md`).
- **Core Stack**: Tauri 2 + React 19 + TypeScript + Vite + Tailwind CSS v4 + `@kumix/ui` + `use-intl` + Lucide icons.
- **Theme, ErrorBoundary & Toast**:
  - `applyInitialTheme(STORAGE_KEY)` (`src/hooks/use-theme.ts`) runs synchronously in `src/main.tsx` before React mounts to prevent white-flash in dark mode.
  - `ErrorBoundary` (`src/components/providers/error-boundary.tsx`) wraps `<App />` inside `I18nProvider` so unexpected UI crashes show a localized recovery screen with reload.
  - Uses `@kumix/ui/custom/toast` (`ToastContainer`, `toastSuccess`, `toastError`) and `@kumix/ui/custom/confirm-dialog` (`ConfirmDialog`) for confirmations and notifications.
- **Internationalization (i18n)**:
  - Uses `use-intl` via `I18nProvider` (`src/components/providers/i18n.tsx`) with message catalogs in `messages/en.json` and `messages/id.json`.
  - Active `locale` (`"en" | "id"`) is auto-detected from `navigator.language` on first launch, persisted in `settings`, and keeps `<html lang>` in sync.
  - Keep locale parity and valid keys: every key and ICU placeholder added to `messages/en.json` must exist in `messages/id.json` (`src/lib/locale-parity.test.ts`), and literal `useTranslations` keys used in `src/` must exist in `messages/en.json` (`src/lib/i18n-usage.test.ts`).
- **State Management**:
  - Zustand store at `src/stores/app-store.ts` persisted under `STORAGE_KEY = "lightread-store"`.
  - Use validated deep `merge` (`sanitizeSettings`) for `settings` so newly added keys keep defaults and unknown persisted values (`theme`/`locale`/`codeTheme`) safely fall back.
  - Persisted in store: `settings`, `recents`, `lastNotifiedVersion`, `sessionRootPath`, `sessionTabs`, `sessionActive`.
  - Dual-write persistence: Synchronous `localStorage` for instant zero-flicker startup + Rust async disk write to OS config directory.
- **Windows cache** (`src-tauri/src/cache.rs`): `cache_size` estimates the default WebView2 disk cache. Hide the Settings action when the estimate is unavailable. After confirmation, `clear_cache` verifies the active profile and requests only `COREWEBVIEW2_BROWSING_DATA_KINDS_DISK_CACHE`. Never accept paths or deletion flags from the frontend, delete profile files directly, or clear all browsing data.
- **Updater (`@tauri-apps/plugin-updater`)**:
  - Background check + `downloadUpdate()` runs automatically on launch (`updatePendingRestart = true`), while `install()` -> `relaunch()` runs ONLY when the user manually clicks **Restart to update** in `TitleBar` or `SettingsDialog` (and enforces the unsaved-tab guard). Never call `downloadAndInstall()`.
- **Config Directory**: `%APPDATA%\lightread\` (Windows) or `~/.config/lightread/` (macOS/Linux).
  - Folder name is lowercase `lightread` (backward compatible: checks `LightRead` and bundle ID `com.lightread.app` on read).
  - `config.json`: App store state (settings, recents, session).
  - `window-state.json`: Window dimensions, position coordinates, and maximized state.
- **Rust Backend (`src-tauri/src/`)**:
  - `filesystem.rs`: async (`spawn_blocking`) encoding-preserving UTF-8 and BOM-marked UTF-16LE/BE reads and writes, read-only fallback for lossy or truncated text, directory enumeration (zero-syscall sort, single-level lazy expansion), metadata, create, rename, trash deletion (`delete_path` via OS trash), dynamic asset scoping, serialized/atomic app config read/write.
  - `window_state.rs`: Window geometry tracking, auto-save on resize/move (debounced), flush on close/exit, multi-monitor bounds validation, startup restore, and reset.
  - `watchers.rs`: Async recursive workspace filesystem watcher (ignoring `.git`/`node_modules`/`target`/etc.) and single-file watcher using `notify-debouncer-mini`.
  - `search.rs`: Non-blocking project search (`tauri::async_runtime::spawn_blocking`) with UTF-16LE/BE decoding, 8 KB binary sniff, and symlink cycle guard (`HashSet<PathBuf>`).
  - `snap_layout.rs`: Win32 caption Snap Layout hit-testing for the frameless Windows shell.
  - `lib.rs`: Tauri builder, plugin registrations, invoke handler setup, single-instance enforcement, updater eligibility check, debug `toggle_devtools`, and window lifecycle hooks.
- **Frontend Architecture (`src/`)**:
  - `components/layout/`: `AppShell`, `TitleBar` (app branding, sidebar toggle, theme cycle, utility menu, update CTA, and Windows window controls), `Sidebar`, `WelcomeScreen`.
  - `components/explorer/`: Custom recursive `FileTree` and `FileTreeNode` (lazy children per folder, inline rename/create inputs, motion animations, context menus). Do NOT replace with generic declarative tree components.
  - `components/tabs/`: `TabBar` (drag-and-drop reordering, middle-click close, context menu, dirty state indicators).
  - `components/navigation/`: `Toolbar` (`Breadcrumbs`, Open Folder, Open File), `QuickOpen` (`Ctrl+P`), `RecentDialog` (`Ctrl+R`), `ProjectSearch` (`Ctrl+Shift+F`), `FindBar` (`Ctrl+F` / `Ctrl+H`), `Breadcrumbs`.
  - `components/settings/`: `SettingsDialog` (`Ctrl+,`) and `AboutDialog` — language (`en` / `id`), appearance, typography (`fontSize`, `lineHeight`), line numbers, word wrap, auto-refresh, markdown default mode, code theme, update checker, and reset confirmation (`ConfirmDialog`).
  - `components/viewers/`: Router (`viewer-router.tsx`) dispatching `code`, `markdown`, `text`, `csv`, `html`, `svg`, `image`, `media` (video/audio), and `unsupported`.
  - `lib/file-types/registry.ts`: File extension, dotfile, and named-file classification and viewer routing.
  - `lib/shiki.ts`: Shared Shiki highlighter singleton with lazy language loading and GitHub themes.
  - `lib/tauri-api.ts`: Typed IPC wrapper over Tauri `invoke`, dialog, and opener plugins.

# Key Engineering Rules & Invariants

- **Plain-Text Editing Surface**: Editing is strictly notepad-style plain textarea (`TextEditor`). No WYSIWYG, no Monaco, no CodeMirror, no TipTap. Text-based files (markdown source, code, HTML, SVG, CSV) toggle between view mode and plain textarea edit mode.
- **No File Loss**: Dirty tabs prompt before closing (`UnsavedChangesDialog`). File watcher events detect external modifications and prompt conflict dialogs rather than silently overwriting unsaved work.
- **OS Trash Only**: Deletions go to OS recycle bin / trash via Rust `delete_path`. Never permanently delete files with irreversible unlinks.
- **Security Boundaries**:
  - Never execute user files or run shell commands on them. No embedded terminal.
  - Markdown preview must never execute raw HTML (no `rehype-raw`).
  - HTML and SVG previews render inside strict `sandbox=""` iframes via `srcDoc`.
  - Dynamic Tauri asset scoping: dynamic `grant_asset_scope` per opened file/folder; avoid static wildcard directory scopes in `tauri.conf.json`.
- **Path Normalization**:
  - All workspace, recents, tab, and expanded folder paths in frontend state MUST be normalized to POSIX forward slashes (`/`) via `toPosix()` in `src/lib/utils.ts`.
- **Watcher Echo Suppression**:
  - On WSL and Windows drvfs, reading directories triggers watcher events. `markTreeRead()` and `treeEventGuard` suppress echoes after programmatic reads.
  - Saves queue per path. Watcher events wait for pending writes and compare size and modification time before suppressing echoes.
- **Sidebar & Layout Stability**:
  - Sidebar width uses fixed pixel behavior (`groupResizeBehavior="preserve-pixel-size"`). It must not stretch or shrink with window resizing.
  - Settings writes for sidebar width occur only on direct user pointer release (`meta.isUserInteraction`).
  - `SidebarPane` keeps the main editor area (`TabsAndMain`) mounted persistently so toggling sidebar visibility (`Ctrl+B`) preserves cursor, scroll position, and active media playback.
- **TypeScript Project References**:
  - Root `tsconfig.json` references `tsconfig.app.json` (frontend app), `tsconfig.node.json` (Vite config), and `tsconfig.test.json` (Bun tests with `bun-types`).
  - Typecheck must run via `tsc -b` (`bun run types:check`).
- **Git & Release Conventions**:
  - NEVER commit or push automatically without explicit user instruction. Leave working tree changes staged or unstaged for review.
  - Version source of truth is `package.json`. Keep `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml` in sync on release (enforced by `src/lib/version-sync.test.ts`).
  - Copyright: `© 2026 Kumix Labs`.
