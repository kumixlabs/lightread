# Changelog

All notable changes to LightRead will be documented in this file.

## [0.3.7] - 2026-12-28

### Added

- Windows Settings now shows the estimated WebView2 disk cache size and offers **Clear cache** below the update button. Clearing requires confirmation and preserves cookies, local storage, and sign-in data.

### Changed

- Raised the minimum Bun version to 1.5.0. CI and release builds use the version in `package.json`.
- Updated frontend dependencies, including `@kumix/ui` 0.11.0 and Geist 6.0.1, and refreshed Rust dependencies.

### Fixed

- Saves to the same file run in order. LightRead checks for external changes before replacing a file and asks before overwriting a conflicting version, including when closing tabs or exiting.
- File watchers compare size and modification time instead of ignoring every change for two seconds after a save.
- Saves preserve Unix read, write and execute permissions. File operation errors now use the selected language.
- Save and Save As preserve UTF-8 and UTF-16 byte order marks. Temporary files no longer use predictable names that could overwrite existing files.
- Save As now rejects non-text files and destinations open in another tab.
- Standalone Markdown previews can load images from the same folder. Settings refreshes the cache estimate on reopen.
- Updater tests now exercise the packaged app behavior under Bun 1.5.0.

## [0.3.6] - 2026-12-13

### Fixed

- **Reload from disk no longer discards unsaved edits silently**: the changed-file banner's "Reload from disk" button now asks for confirmation (`ConfirmDialog`) whenever the tab has a dirty draft, matching `UnsavedChangesDialog` on tab close.
- **Relative images in standalone Markdown files** (`![](img.png)`) no longer fail with 403: `openFile` grants asset scope for the file's own directory when the opened file is Markdown, not just the file itself.
- **External-change detection after save on Linux**: saving is a rename-replace, which gives the file a new inode, and inotify kept watching the old one. `saveTab` now re-arms the single-file watch after writing (a cheap no-op on Windows, which watches the parent directory).
- `dirname("C:/file.md")` returns `C:/` instead of `C:`.

### Changed

- **Session restore opens tabs in the background**: `openFile` accepts `{ background: true }`, so restored tabs no longer activate one by one (each activation mounted a keep-alive viewer) and no longer flash the loading skeleton over the active tab.
- **Large text files read less**: `read_text_file` / `read_text_file_lossy` read at most a 32 MB prefix, cut back to a UTF-8 / UTF-16 code-point boundary so strict decoding still succeeds, instead of shipping up to 100 MB over IPC for the frontend to discard everything past 10M chars. The visible result is unchanged.
- Replaced the `window.__lightread` side-channel with `openFilePicker` / `openFolderPicker` store actions (toolbar, sidebar, welcome screen, keyboard shortcuts).
- Rust crate is `rlib`-only (`crate-type = ["rlib"]`, mobile entry point removed); desktop builds never needed `staticlib` / `cdylib`.
- `opener:default` capability replaced by explicit `opener:allow-open-url` + `opener:allow-default-urls`; the unused `allow-reveal-item-in-dir` is gone.
- CI installs the Bun version pinned in `package.json` (`packageManager`) instead of `latest`.
- Dependencies: `@kumix/ui` 0.10.0, `@kumix/utils` 0.3.1, `lucide-react` 1.91.0, `react-resizable-panels` 4.27.3, `use-intl` 4.16.2, `@tauri-apps/cli` 2.13.1, `@biomejs/biome` 2.6.11, `@types/node` 26.6.12; `package.json` now declares `engines` (Node ≥ 24, Bun ≥ 1.4) and `packageManager: bun@1.4.5`; Rust `Cargo.lock` refreshed.

### Removed

- Unused `@tauri-apps/plugin-log` (JS package + `log:default` capability; the Rust log plugin stays) and `class-variance-authority`.

## [0.3.5] - 2026-12-08

### Changed

- Aligned `SettingsDialog` (`src/components/settings/settings-dialog.tsx`) with accessible `sr-only` `DialogDescription` and destructive update error status styling, and added explicit `border-border` styling to `AboutDialog` (`src/components/settings/about-dialog.tsx`).
- Updated `@kumix/ui` (`0.9.0`) and `react-resizable-panels` (`4.27.2`).

## [0.3.4] - 2026-12-07

### Fixed

- **UTF-16 text files** now open as text: `is_binary_start` no longer flags BOM-marked UTF-16 (PowerShell 5.1 `Out-File`, `.reg` exports) as binary, and `read_text_file` / `read_text_file_lossy` / `search_in_project` decode UTF-16LE/BE to UTF-8 (saving converts the file to UTF-8).
- Allow `https:` images in Markdown preview (CSP `img-src`) — the renderer already passed remote URLs through, so they were silently blocked.
- `registry.ts`: dropped binary `.rdata` / `.rds` from the R source mapping and switched `.s` / `.asm` to Shiki's x86 `asm` grammar.
- Welcome screen recent "remove" buttons are now visible on keyboard focus (`focus-visible`) and carry an `aria-label`.
- Folder opening & expanding are faster and no longer hang on `Loading...`: `read_directory` and file watchers run off the main thread, sorting avoids repeated OS `stat` syscalls, `openFolder` / lazy expansion read one directory level at a time, watcher teardown/restart runs serially after the tree is shown, ignored directories no longer trigger tree reloads (leaf files named like ignored dirs still do), single-file watch start/stop are serialized so async IPC cannot leak a watcher on fast open→close, and `FileTreeNode` cleanly resets or lazy-loads without self-cancelling its loading state.
- Fixed startup disk-config sync clobbering saved session paths before restore completes, added `cancelled` guards to `single-instance`/`mac-open` listeners, fixed `inModal` dialog detection for Base UI dialogs and `pendingClose`, kept already-open tabs mounted while loading a new file, switched `.csv` tabs to Source on `ProjectSearch` reveal, guarded `FindBar` Replace in read-only HTML/SVG Source view, pruned stale `changedFiles`/`missingFiles` on tab close/reopen, followed symlinks on `search_in_project` 5 MB checks, hardened `resolveRelative` for non-web schemes/Unix root/percent-encoded paths, and cleaned up `.tmp` files on write errors.

### Changed

- Raw Rust error codes (`binary_file`, `encoding_error`) shown in the viewer error banner are localized (with a localized Dismiss label); other error strings pass through unchanged.
- `Ctrl+F` / `Ctrl+H` (`FindBar`) now apply only to searchable text/code/source surfaces, automatically dismiss on preview/table/image/media/unsupported views, and disable WebView2's native browser find dialog (`browserAcceleratorKeys: false` + capture-phase shortcut handling).
- Shared `fuzzyScore` moved to `src/lib/utils.ts` (was duplicated in `QuickOpen` and `RecentDialog`).
- Reduced disk I/O & UI stalls: deduplicated/debounced `config.json` writes with exit/pagehide flush, offloaded heavy `filesystem.rs` I/O commands to `spawn_blocking`, checked 8 KB headers before reading files in `search_in_project` (and stripped UTF-8 BOM), capped `CodeViewer` highlighting (500 KB) and `TextEditor` mirror lines (10,000), cleared `ProjectSearch` debounce on `Enter`, added full-path tooltips to `TabBar` tabs, and added `?v=` cache-busting to `MediaViewer`.
- Normalized all `CHANGELOG.md` headings to `## [x.y.z] - YYYY-MM-DD` with ISO dates — `AboutDialog` parses the current version's date with `new Date()`, which misreads `DD-MM-YYYY`.
- Dependencies: `@fontsource-variable/geist` 5.3.1, `lucide-react` 1.88.0, `shiki` 4.6.1, `serde_json` 1.0.157.

## [0.3.3] - 2026-12-05

### Fixed

- Restore visibility and raise window focus on launch (`RunEvent::Ready`, `mac-open`, and initial `PageLoadEvent::Finished`) and single-instance activation via `window_state::focus_window` so Windows auto-update restarts always open in front of other windows.
- Skip overwriting persisted window geometry while fullscreen and align `window_state::get_window_state_path` with `env!("CARGO_PKG_NAME")`.
- Align `TitleBar` Restart pill width/truncation, `useKeyboardShortcuts` production `F3`/`Ctrl+G` suppression + modal guards (`Ctrl+S`, `Ctrl+Shift+S`, `Ctrl+=/-/0`, `Escape`), `SettingsDialog` `installing` guard, `checkForUpdates` error clearing, and `formatBytes` non-finite/negative guard with `tauri-template`.
- Harden Markdown external links to `http:` / `https:` / `mailto:` only (`openSafeExternalUrl`), resolve relative single-instance CLI paths against `cwd`, and follow directory symlinks cleanly in `read_directory` and `search_in_project`.
- Prevent infinite `readDirectory` retry loop on folder expand errors in `FileTreeNode`, guard `FindBar` Replace against read-only preview/view/table surfaces, surface `lossyBanner` in `ViewerRouter`, allow Table/Source toggle in `CsvViewer` even when read-only (`previewMode` persisted per tab), prevent stale `pendingReveal` when `ProjectSearch` open fails, scroll `QuickOpen`/`RecentDialog` keyboard selection into view, add missing `type="button"` / `aria-label` attributes, and fix store/viewer races across `openFolder`, `openFile`, `saveTab`, `saveTabAs`, `reloadFile`, `commitRename` (asset scope), `closeOtherTabs`/`closeAllTabs`, `FileTree` cache, `Shiki` loader, `registry.ts` (`.mk`, `.class`, `.js` dotfiles), `CodeViewer`/`ImageViewer`/`MediaViewer`.

## [0.3.2] - 2026-12-04

### Added

- **Frameless title bar & Windows 11 Snap Layouts**: added `TitleBar` (`src/components/layout/title-bar.tsx`) above the shell with draggable caption region, sidebar toggle, theme switcher, utility menu (`App settings`, `Check updates`, `About app`), and native-style window controls on Windows (`src-tauri/tauri.windows.conf.json` + `src-tauri/src/snap_layout.rs`), while preserving native OS frames on macOS/Linux.
- **About dialog**: added `AboutDialog` (`src/components/settings/about-dialog.tsx`) showing version and release date from `CHANGELOG.md` via `__APP_VERSION_DATE__`.
- **In-app updater safety & post-update notification**: added `supports_in_app_updates` command gating `.portable` / `-portable.exe` Windows builds, non-AppImage Linux builds, and dev builds; added 15s update check timeout and one-time post-update toast (`Updater.updated`).
- **Production browser hardening**: suppressed WebView context menu (`Reload`/`Save As`/`Inspect`, preserving inputs and selected text) and browser reload/save/print/devtools shortcuts in packaged desktop builds without interfering with LightRead's `Ctrl+S`, `Ctrl+P`, or `Ctrl+R`.

### Changed

- **Unified Studio shell**: merged the borderless `TitleBar` (`h-10`) and sidebar chrome cleanly above a rounded top-left main panel (`rounded-tl-2xl`), moved the sidebar toggle (`Ctrl+B`) to `TitleBar`, adjusted sidebar width constraints (`min: 250px`, `default: 280px`, `max: 450px`), removed the bottom `StatusBar` and `TabBar` `+` button, switched default `.md` open mode to `preview`, and added synchronized line numbers in `TextEditor`.

### Fixed

- **Modal backdrop & reset behavior**: offset modal overlays below the `h-10` title bar so window controls remain accessible, closed `SettingsDialog` on settings reset, and guarded `MorphSelect` handlers against null clears.
- **Window state clamping**: clamped restored geometry to `monitor.work_area()` with primary-monitor center fallback, exited fullscreen before resetting geometry, and persisted window state atomically.
- **Viewer, search & shortcut edge cases**: preserved default Preview mode for `.html`/`.svg`, switched previewable tabs to Source on `ProjectSearch` reveal, refreshed file type on rename/Save-As extension changes, synced `TextEditor` wrapped line-number gutters, added accessible titles on `QuickOpen`/`RecentDialog`, and eliminated post-update toast hydration race conditions.

## [0.3.1] - 2026-12-02

### Changed

- **Template & CI alignment**: added `.gitattributes` (enforcing LF line endings on Windows checkout), anchored `/logs/` and `/dist/` in `.gitignore`, ran `.github/workflows/lint.yml` on `ubuntu-24.04`, enabled `cargo fmt --check`, `cargo check --locked`, `cargo clippy --locked --all-targets -- -D warnings`, and `cargo test --locked` in `.github/actions/checks/action.yml`, and updated `AGENTS.md`, `CONTRIBUTING.md`, `README.md`, and `.github/PULL_REQUEST_TEMPLATE.md`.
- **Dependencies & build**: updated `@kumix/ui` (`^0.8.1`), `lucide-react` (`^1.86.0`), `@vitejs/plugin-react` (`^6.3.1`), `vite` (`^8.4.1`), and split `motion` chunks cleanly in `vite.config.ts`.
- **Rust formatting & dynamic reset size**: formatted `src-tauri/` with `cargo fmt` and updated `window_state::reset_window_state` to read default dimensions from `tauri.conf.json` (`app.windows[0]`).

### Added

- **i18n literal key verification**: added `src/lib/i18n-usage.test.ts` validating literal `useTranslations` keys against `messages/en.json`, plus `App.commandFailed` localization (`messages/en.json`, `messages/id.json`).

### Fixed

- **Release workflow race condition**: updated `.github/workflows/release.yml` with `create-release` and `publish-release` jobs around `publish-tauri` (`releaseId` + direct GitHub Release Assets API upload for Windows portable `.exe`) so parallel matrix jobs never collide on release creation.
- **Hardened store hydration & resets**: guarded `persist.merge` against corrupt non-object entries and stale ephemeral top-level flags (covered in `src/stores/app-store.test.ts`), propagated `resetSettings` errors in `SettingsDialog` (`toastError`), and wrapped `saveTabAs` file writes in `try/catch` to preserve tabs and drafts on failure.
- **Atomic config writes, macOS open URLs & browser-dev guards**: switched `write_app_config` in `src-tauri/src/filesystem.rs` to atomic temp-write + rename, converted macOS `RunEvent::Opened` `file://` URLs via `to_file_path()` in `src-tauri/src/lib.rs`, and guarded Tauri window/event listeners in `src/App.tsx` and `src/hooks/use-file-watcher.ts` when running outside Tauri.

## [0.3.0] - 2026-12-01

### Added

- **Multi-language support (i18n)**: integrated `use-intl` with complete English (`messages/en.json`) and Indonesian (`messages/id.json`) catalogs, OS locale auto-detection, `<html lang>` sync, **General → Language** selector in Settings, and key/ICU parity checks (`src/lib/locale-parity.test.ts`).
- **Pre-mount theme sync & root `ErrorBoundary`**: added synchronous `applyInitialTheme(STORAGE_KEY)` in `src/main.tsx` to eliminate dark-mode light flash on startup, plus a localized `ErrorBoundary` fallback with one-click reload (`src/components/providers/error-boundary.tsx`).
- **Toast & Confirm Dialogs**: added `SoundProvider` + `ToastContainer` (`@kumix/ui/custom/toast`) in `App.tsx` and `ConfirmDialog` (`@kumix/ui/custom/confirm-dialog`) confirmation when resetting Settings to defaults.
- **Toolbar restart prompt**: added a prominent **Restart to update →** button in `Toolbar` once a background update download finishes (`updatePendingRestart`).
- **Manifest version-sync test**: added `src/lib/version-sync.test.ts` enforcing matching versions across `package.json`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml`.

### Changed

- **Background auto-download updater with manual restart**: removed the `Auto-update` switch from Settings; update checks and background downloads now run automatically on launch, while installation and relaunch happen only when the user manually clicks **Restart to update** (still respecting unsaved tabs).
- **UI & theme polish**: upgraded `@kumix/ui` to `^0.8.0`, updated `public/logo.png` and `public/favicon.png` (sidebar uses `/logo.png`), aligned `--primary` blue theme tokens and `8px` scrollbars in `src/styles/globals.css`, switched the Toolbar Settings button to `variant="outline"`, added **General** (`Language`, `Appearance`) and right-arrow restart button in `SettingsDialog`, kept `SettingsDialog` mounted for smooth close/confirm animations, and set window `minHeight` to `580`.
- **Validated settings & tooling alignment**: added `sanitizeSettings` deep-merge validation for persisted settings across both Zustand hydration and disk `config.json` startup sync, aligned `biome.jsonc` (`**/*.test.*` included) and `window_state.rs` default size constants, and updated `.github/CODEOWNERS`, `AGENTS.md`, `CONTRIBUTING.md`, `README.md`, and `LightRead-PRD.md`.

## [0.2.8] - 2026-12-01

### Changed

- **macOS release & updater bundles**: updated `.github/workflows/release.yml` to target `--bundles dmg,app` on both Apple Silicon (`aarch64-apple-darwin`) and Intel (`x86_64-apple-darwin`) builds so macOS updater archives (`.app.tar.gz` + `.sig`) are generated alongside `.dmg` installers.
- **CI workflows & repo config**: added `workspaces: src-tauri` to `Swatinem/rust-cache` and switched `release.yml` to `bun-version: latest` with `bun install --frozen-lockfile`, added `permissions` & `concurrency` guards to `lint.yml`, updated check descriptions/PR checklist to include unit tests, and fixed the global wildcard in `.github/CODEOWNERS` (`* @kumixlabs`).
- **Tauri capabilities cleanup**: removed redundant `core:event:default` and `process:allow-restart` entries from `src-tauri/capabilities/default.json` (already included in `core:default` and `process:default`) and synced `LightRead-PRD.md`.

## [0.2.7] - 2026-12-01

### Changed

- **beUI Motion & ReUI UI polish**: updated Settings controls to `@kumix/ui/motion` (`Switch`, `MorphSelect` for Markdown default mode & Syntax highlighting, and `BubbleSlider` for font size & line height), migrated `Tooltip` (`App`, `Sidebar`, `Toolbar`, `TabBar`), `CopyButton` (code viewer & markdown fenced blocks), `Edit`/`View` action buttons (`CodeViewer`), and `Badge` (`Sidebar`) to `@kumix/ui/reui/badge`.
- **Code viewer action bar**: aligned `Edit` and `Copy` buttons side-by-side horizontally with matching `h-7` sizing.
- **Smooth sidebar toggle animation**: toggling sidebar visibility (`Ctrl+B`) now smoothly animates panel width and opacity (respecting reduced motion) while preserving resize constraints and persistent editor state.
- **Sidebar brand icon**: replaced the generic book icon in the sidebar header with the LightRead app icon (`/favicon.png`).
- **Primary brand color**: updated `--primary` tokens in light and dark themes from indigo-violet to azure blue matching the LightRead logo.
- **Dependencies**: updated `@kumix/ui` (`^0.7.0`), `@tauri-apps/api` / `@tauri-apps/cli` (`^2.13.0`), `@tauri-apps/plugin-dialog` (`^2.9.0`), `lucide-react` (`^1.85.0`), `react-resizable-panels` (`^4.27.0`), and lockfiles.

### Fixed

- **Touchpad elastic overscroll**: locked `html`, `body`, `#root`, and viewer/sidebar scroll containers with `overscroll-behavior: none` and `h-full w-full` root sizing so two-finger touchpad scrolling no longer rubber-bands the app shell away from window edges.
- **Literal Replace All**: `replaceAllMatches` in Find & Replace now treats `$` patterns (`$$`, `$&`, `$1`) in replacement strings as literal text.
- **Cross-platform path normalization**: moved `toPosix()` to `src/lib/utils.ts` and normalized workspace root, open tabs, Save As targets, watcher events, and restored session paths.
- **Welcome screen update badge**: `StatusBar` now renders `UpdateBadge` even when no tab is active so update notifications and download progress stay visible on the welcome screen.
- **Duplicate Markdown heading TOC jumps**: deduplicated Markdown heading anchor IDs (`-1`, `-2`, ...) across outline generation and rendered headings so clicking repeated subheadings (such as identical `###` sections under different `##` chapters) scrolls to the intended section instead of the first occurrence.
- **Windows-safe background auto-update**: split `update.download()` from `update.install()` so Windows NSIS never exits/restarts the app while tabs have unsaved changes, prevented duplicate `check()` calls & concurrent update runs, and deferred the startup update check until disk settings (`config.json`) finish syncing.

### Added

- **Sidebar search clear button**: added an inline `X` clear button (plus `Escape` support) to the sidebar file search input when a query is entered.
- **Unit tests**: added tests for `app-store` save/close/watcher invariants, `replaceAllMatches` & `toPosix`, and Rust project search filtering & UTF-8 line truncation.

### Removed

- **Manual sidebar refresh button**: removed the redundant refresh button next to the sidebar search input (workspace tree updates automatically via the recursive filesystem watcher and internal file operations).

## [0.2.6] - 2026-11-25

### Added

- **Automatic updates**: the app checks for updates on launch and installs them in the background (download progress in the status bar), then relaunches. If tabs are unsaved when the update is staged, the relaunch is held and the badge shows "Restart to update" — one click finishes once work is saved. Failures surface on the badge with click-to-retry.
- **Auto-update toggle** (Settings → Application & Updates): turn off background install for a notify-only mode — updates are checked and surfaced, but installed on click. The manual "Check updates" / "Update to vX" flow now shares the store install path, including the unsaved-work guard before restart.

## [0.2.5] - 2026-11-25

### Fixed

- **No-lossy-save hard invariant**: `Save` now refuses to write back truncated or lossy (non-UTF-8) content at the store level, and markdown / HTML / SVG / CSV viewers set read-only for lossy files like text/code already did — preventing silent corruption of original bytes. `Save As` remains the escape hatch.
- **Files named like ignored directories**: the ignore list (`dist`, `target`, …) now applies only to directories, so plain files with those names are no longer hidden from the file tree.
- **Dotfiles now searchable**: project search matches the file tree — dotfiles (`.env`, `.gitignore`, `.github`, …) are searchable, while ignored directories stay skipped.
- **Lingering scrollbar fix**: file tree, tab bar, and project search scrollbars now disappear when content shrinks (folders collapsed, tabs closed, results filtered) — scroll areas observe their content via a ResizeObserver, not just the viewport.
- **Escape/F11 safe in browser dev**: fullscreen shortcuts only call Tauri window APIs inside a real Tauri webview; Escape still closes dialogs when running `vite dev` in a plain browser.

### Changed

- **Docs & deps cleanup**: AGENTS.md watcher docs corrected to `notify-debouncer-mini`; unused direct `notify` dependency removed from Cargo.toml.

## [0.2.4] - 2026-09-29

### Added

- **Natural numeric file sorting**: file tree entries now sort with natural alphanumeric ordering (`natural_cmp`), so numbered files and folders (e.g. `1`, `2`, ..., `10`) order sequentially instead of lexicographical order (`1`, `10`, `2`).
- **Dedicated Collapse All button**: streamlined sidebar header action to a dedicated Collapse All button (`collapseAll`), removing the expand toggle and unused recursive `expandAll` tree traversal.

## [0.2.3] - 2026-09-29

### Added

- **Stem-only file rename selection**: renaming files in the file tree automatically selects only the filename stem up to the last extension (`setSelectionRange(0, dot)`), matching VS Code and native OS behavior. Dotfiles (`.gitignore`), files without extensions (`README`), and directories retain full selection.

## [0.2.2] - 2026-09-16

### Added

- **Window state persistence**: app remembers window dimensions, position, and maximized/fullscreen state across restarts (`lightread/window-state.json`), restoring without flicker or display overflow on multi-monitor setups.
- **OS configuration persistence**: persistent dual-write of settings, recents, and sessions to standard OS configuration directory (`lightread/config.json`) with startup disk sync and fallback migration.
- **Recent projects & files palette (`Ctrl+R`)**: keyboard-navigable modal dialog to quickly find and switch between recent projects and files with separate bordered sections, fuzzy search, and deletion support (`Shift+Delete` / `Alt+Delete`).
- **Workspace recents isolation**: files opened within an active workspace are kept separate from standalone recents, matching VS Code workspace behavior.
- **Top 5 recents on welcome screen**: welcome screen displays 5 most recent projects and 5 most recent files with inline delete actions.
- **Unified settings reset**: "Reset to defaults" in Settings resets window geometry (unmaximizes, centers to 1200x800, cleans saved state file) and restores sidebar width to 260px.
- **Recents test suite**: comprehensive unit tests covering recents quota isolation, cross-platform path deduplication, and removal operations.

### Fixed

- **Sidebar resize stability**: resizable panel now preserves fixed pixel widths (`groupResizeBehavior="preserve-pixel-size"`), avoiding unwanted width changes when resizing or maximizing the window.
- **Sidebar toggle state preservation**: toggling sidebar visibility (`Ctrl+B`) keeps the main editor area mounted, preventing tab editor unmounts, cursor loss, scroll jumps, and media playback interruptions.
- **Background tab cursor isolation**: restricted status bar cursor position updates strictly to the active tab to prevent hidden background tabs from overriding line/col stats.
- **Save As watcher echo and asset scoping**: added `stampSelfWrite` and `grantAssetScope` to `saveTabAs` to prevent self-write reload triggers and ensure asset permissions on re-saved files.
- **Search dialog duplicate close button**: removed duplicate close button on project search modal.
- **TypeScript test runner declarations**: isolated `bun-types` under `tsconfig.test.json` referenced by root project references to resolve editor declaration conflicts without polluting browser bundle types.

## [0.2.1] - 2026-09-16
- **Sidebar root context menu**: right-click anywhere in the sidebar / file tree empty space to open the workspace root context menu (New File / New Folder).
- **Native window drag-and-drop**: drag files or folders directly into the app window to open them (folders become workspace root, files open as new tabs) with visual drop zone feedback.
- **Unsaved changes exit intercept**: closing the window prompts when tabs have unsaved edits (Save / Don't save / Cancel) to prevent accidental data loss.
- **Async project search**: project search offloaded to a worker thread pool (`spawn_blocking`) so searching large repositories never blocks the main UI thread.
- **Symlink cycle guard**: directory traversal and project search track canonical paths (`seen: HashSet<PathBuf>`) to prevent infinite recursion and stack overflows on symlinked directories.
- **Mouse wheel zoom**: smooth mouse wheel zoom support in the image viewer.
- **Unit test suite**: added tests for CSV parsing, file type registry detection, and path utility helpers (`bun test`).

### Fixed

- **Tab drag-and-drop reorder**: fixed inverted drop target calculation where dragging a tab moved the wrong tab.
- **Folder rename retargeting**: renaming a folder now updates all child tabs, nested file watchers, and expanded directory states.
- **Cross-platform path normalization**: normalized POSIX/Windows backslash separators for tree node expansion, active tab tracking, and breadcrumb clicks.
- **Text editor undo history**: Tab key indentation now preserves native browser undo/redo history (`Ctrl+Z`).
- **Viewer memory leak**: pruned unmounted tabs from keep-alive viewer set upon tab closure so closed tabs don't accumulate in the DOM.
- **Background tab cursor isolation**: restricted status bar cursor position updates strictly to the active tab to prevent hidden background tabs from overriding line/col stats.
- **Save As watcher echo and asset scoping**: added `stampSelfWrite` and `grantAssetScope` to `saveTabAs` to prevent self-write reload triggers and ensure asset permissions on re-saved files.
- **Search dialog duplicate close button**: removed duplicate close button on project search modal.
- **`selfWrites` unbounded map**: auto-prunes expired entries (>4s) after 50 records to prevent memory leakage in long-running sessions.
- **Sequential directory expansion**: replaced concurrent `Promise.all` in `expandAll` with sequential traversal to prevent I/O stampede and thread exhaustion on large workspaces.
- **Conflict between TypeScript and MPEG-TS**: removed ambiguous `.ts` video extension from media detection.
- **Tightened asset protocol scope**: removed overly broad static `$HOME/**` scope from `tauri.conf.json`, fully delegating access control to user-authorized dynamic scoping (`grant_asset_scope`).

### Changed

- **File tree icons**: added dedicated `FileText` icon for `.txt`, `.text`, and `.log` files.
- **Shared dark mode hook**: consolidated duplicated dark mode detection into `useIsDark()`.
- **Dependencies**: updated to React 19.3, Vite 8.3.1, @kumix/ui 0.3.17, @kumix/utils 0.3.0, @base-ui/react 1.8.0, Lucide icons 1.48, Motion 13.4.3.

## [0.2.0] - 2026-08-26

### Added

- **Create files & folders from the sidebar**: right-click empty space (project root) or any folder → New File / New Folder with an inline name input (Enter commits, Esc cancels).
- **Rename in place**: right-click any file or folder → Rename; open tabs follow the renamed file (draft + dirty state preserved, file watch retargeted).
- **Move to trash**: right-click any file or folder → Delete moves it to the OS trash (recycle bin) — recoverable, never permanent. Tabs of trashed files close automatically; unsaved changes block deletion.
- **Live file tree**: the sidebar now watches the whole workspace — external deletes, renames, and creations appear automatically (~1s), no manual refresh.

### Changed

- File tree animations: smooth accordion expand/collapse, folder icon morph, chevron rotation, branch guide lines (respects OS reduce-motion).
- Context menus rebuilt on `@kumix/ui` motion primitives: icons, labels, spring animations, long-press support (sidebar tree + tab bar).
- `motion` added as an explicit dependency.

### Fixed

- Newly created items not appearing in the sidebar until refresh (stale lazy-children cache).
- Infinite refresh loop on WSL: reading a directory emits watcher events there — programmatic reads are now echo-suppressed and background refetches swap data without flicker.

## [0.1.9] - 2026-08-26

### Fixed

- **Non-UTF8 files no longer editable**: files decoded lossily (replacement chars) are now read-only in the editor — editing + saving would permanently corrupt the original bytes.
- **Save As guard**: Save As is blocked for truncated (>10MB) or lossy files — the new file would silently contain only partial/corrupted content. Original bytes stay untouched; an error banner explains.
- **Self-save watcher false positive**: saving a file no longer triggers the "file changed on disk" banner moments later — own writes are now distinguished from external changes.
- **Sidebar search depth**: sidebar file search now covers the full project tree (depth ≤ 8), not just the top levels.
- **Status bar freeze on large files**: word/line counting is skipped for 1M+ character content (shows approximate char count instead).
- **Quick Open selection reset**: selection index resets whenever the filtered list changes, not only on mount.
- **Markdown image path guard**: `..` in relative image paths can no longer pop past the drive root.
- **Code viewer edit mode persists**: switching tabs no longer resets the Edit/View toggle in the code viewer.

### Changed

- **File tree icons**: audio files (`FileVolume2`, fuchsia), video (`FileVideo`, rose), CSV/TSV (`Table2`, emerald) — in explorer tree and tab bar (audio vs video distinguished).
- **Media error message**: now states the generic cause (codec missing or unreadable) instead of only blaming codecs, with the error code included.

### Removed

- Dead `matlab` entry in file-type registry (`.m` always matched `objective-c` first).

### Docs

- README: one-line GStreamer codec install note for Linux audio/video preview.

## [0.1.8] - 2026-08-25

### Fixed

- **Save-failure data loss**: closing an unsaved tab whose save failed no longer drops the tab — close aborts, tab + draft stay open, error banner explains why.
- **Find scroll**: find-bar now scrolls the actual viewer scroll container (code viewer, text editor, markdown, csv) instead of a non-scrolling wrapper.
- **Markdown relative images**: `![](./img.png)` / `../` paths resolve against the markdown file's directory.
- **Quick Open depth**: searches the full project tree (depth ≤ 8, ignored dirs skipped) instead of only 2 levels.
- **Quick Open selection**: stale index after re-filtering no longer makes Enter a silent no-op.
- **Watcher orphans**: switching workspace folders restarts file watches for still-open tabs.
- **Replace gate**: find & replace now works for all text-based viewers (code, HTML/SVG source, CSV source), not just `.txt`/`.md`.
- **HTML/SVG mode persistence**: Preview/Source choice survives tab switches.
- **Asset scope race**: scope grant now awaits before file load.
- **Atomic save**: writes go to a temp file then rename — a crash mid-save never truncates the original.
- **Markdown URL safety**: default react-markdown URL sanitization restored (removes identity `urlTransform`).

### Removed

- Dead `TextViewer` component + unused `.prose-custom` CSS.

### Docs

- AGENTS.md: version reference now points to `package.json` as single source of truth.

## [0.1.7] - 2026-08-25

### Fixed

- Audio/video playback blocked by CSP: added `media-src` directive (asset protocol + blob) so MP3/MP4 play in the built-in preview player instead of failing with a codec error.
- Media error card now distinguishes codec-unsupported from load failures and offers "Open with default app" fallback.

## [0.1.6] - 2026-08-25

### Added

- Audio & video playback: MP3/WAV/FLAC/AAC/OGG/M4A and MP4/WebM/MOV (+MKV/AVI best-effort) open in a built-in player with native controls, autoplay, and a clear error card when a codec is unsupported.

## [0.1.5] - 2026-08-25

### Fixed

- Single instance CLI arg parsing: slice argv[0] (binary executable path) so subsequent files/folders passed while app is running open properly in existing window.
- Window focus on single-instance trigger: automatically unminimize, show, and focus LightRead window on external open requests.

## [0.1.4] - 2026-08-25

### Fixed

- Windows Explorer Context Menu registry root: changed `HKCR` to `SHCTX` (`Software\Classes\...`) and added `SHChangeNotify` reload trigger so "Open with LightRead" appears immediately in per-user installer setups.

## [0.1.3] - 2026-08-25

### Added

- Windows Explorer Context Menu: "Open with LightRead" on right-clicking any file, folder, or folder background (registered via NSIS installer hooks).
- Cold-start & single-instance CLI argument support: opening files/folders from Explorer starts LightRead directly with the target file or workspace directory.

### Fixed

- Images failing to load outside default scopes: dynamically grant asset-protocol scope on `openFile`/`openFolder` (user-authorized paths).
- Certain SVGs rendering 0x0 or invisible in preview: refined iframe SVG scaling rules to preserve viewBox aspect ratio while filling the viewport.

## [0.1.2] - 2026-08-25

### Added

- Edit mode for all text-based files: code (JSON/TS/etc.), HTML, SVG (source mode), and CSV/TSV (source mode) now offer a plain notepad-style editing surface with `Ctrl+S` save. Highlighted views remain read-only.
- Auto-publish releases (`releaseDraft: false`) and updater artifacts with the correct signing key.
- Bundle metadata: publisher "Kumix Labs", homepage kumix.io, copyright, category Productivity.

### Fixed

- Window close button did nothing: exit now uses `process.exit` (permission granted) instead of `window.destroy` (denied by capabilities).

## [0.1.1] - 2026-08-25

### Fixed

- Code viewer (JSON/TS/etc.) stuck loading forever in packaged builds: CSP now allows `'wasm-unsafe-eval'` so Shiki's oniguruma WASM can compile; viewer falls back to plain text if highlighting fails.
- Markdown code blocks unreadable in light mode: pre text forced to `--foreground` over the muted surface.
- Updater "Failed to check for updates": enabled `bundle.createUpdaterArtifacts` so CI produces `latest.json` + signatures.

## [0.1.0] - 2026-08-24

Initial release.

### Core

- Read. Edit. Preview. Nothing Else — a lightweight document reader & editor (Tauri 2 + React + TypeScript).
- Windows first; macOS & Linux builds shipped via GitHub Releases (NSIS installer + portable exe, DMG, AppImage + deb).

### Viewing

- Markdown preview (GitHub-flavored): Shiki syntax-highlighted code blocks (matching themes), tables, task lists, blockquotes, local images (via Tauri asset protocol), in-document anchor links with hover `#` copy, auto-generated table of contents / Outline panel with scroll-spy, collapsible YAML frontmatter panel. Raw HTML is stripped.
- Source ⇄ Preview toggle per tab (`Ctrl+Shift+V`); default mode configurable.
- Code viewer with Shiki syntax highlighting (24 core languages at startup, 100+ lazy on demand), themes, line numbers, word wrap, copy button.
- Configurable font size (10–28 px) and line height (1.00–3.00) applied across markdown preview, plain-text editor, and code viewers.
- Searchable code theme combobox with live filtering and label previews.
- Minified JSON under 2 MB pretty-printed on display.
- `.csv` / `.tsv` table view with sticky header and delimiter auto-detection.
- Image viewer (zoom, fit, transparency checkerboard), SVG preview (sandboxed), HTML preview (sandboxed iframe, no scripts).
- Unsupported/binary files: metadata + open-in-default-app action.
- Large-file safety: text files over 10 MB open truncated & read-only; over 100 MB refused.

### Editing

- Notepad-style plain-text editing for `.md`, `.txt`, `.log`, `.ini`, `.env` and friends — native textarea, no distractions.
- `Ctrl+S` save (UTF-8) via Rust command; dirty indicator (`•`) on tabs.
- `Ctrl+Shift+S` Save As via OS dialog.
- Find & Replace (`Ctrl+F` / `Ctrl+H`): match case, replace, replace all; disabled in read-only surfaces.
- Unsaved-changes prompts on tab close and app exit (Save / Don't Save / Cancel) — user input is never lost.
- External file changes: auto-reload when clean; Reload/Keep-mine banner when dirty.

### Workspace

- Folder explorer with lazy tree, filter, ignored dirs (`.git`, `node_modules`, …).
- Tabs (middle-click close, close others/all), quick open (`Ctrl+P`), project-wide search (`Ctrl+Shift+F`, Rust-side, capped results).
- Breadcrumbs, recents, session restore (reopens last tabs, never unsaved drafts).
- Drag & drop files and folders; file associations for `.md`/`.markdown`/`.txt`/`.log` with single-instance forwarding ("Open with LightRead").

### Platform

- Native window drag-and-drop support for opening files and folder workspaces with dropzone overlay.
- In-app auto-updater (Tauri v2 plugin + minisign signature verification) in Settings dialog with seamless download & relaunch.
- Settings "Reset to defaults" action.
- Status bar: word/char count, line/column, encoding (UTF-8 / lossy), file size.
- Light/dark/system themes, font size, word wrap, line numbers, Markdown default mode settings.
- Full keyboard shortcut set (`Ctrl+O`, `Ctrl+Shift+O`, `Ctrl+B`, `Ctrl+=/-/0`, `F11`, …).
- Explicit CSP, sandboxed previews, minimal Tauri permissions; all file I/O via scoped Rust commands.
- Release logging to rotating file; no telemetry.
