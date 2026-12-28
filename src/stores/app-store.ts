import { exit, relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { isValidTheme } from "@/hooks/use-theme";
import { detectFileType } from "@/lib/file-types/registry";
import {
  createDir,
  createFile,
  deletePath,
  fileExists,
  getFileMetadata,
  grantAssetScope,
  isDevBuild,
  isTauri,
  loadFile,
  pickFile,
  pickFolder,
  pickSavePath,
  readDirectory,
  renamePath,
  resetWindowState,
  startFileWatch,
  stopAllWatches,
  stopFileWatch,
  supportsInAppUpdates,
  writeAppConfig,
  writeTextFile,
} from "@/lib/tauri-api";
import { basename, dirname, extname, toPosix } from "@/lib/utils";
import type {
  AppSettings,
  CodeTheme,
  FileNode,
  LoadedFile,
  Locale,
  RecentEntry,
  Tab,
} from "@/types";

export { toPosix };

export const STORAGE_KEY = "lightread-store";
export const DIRTY_UPDATE_ERROR = "ERR_DIRTY_TABS";

const saves = new Map<string, Promise<unknown>>();

function saveKey(path: string) {
  return /^[a-z]:/i.test(path) || path.startsWith("//") ? path.toLowerCase() : path;
}

function queueSave<T>(paths: string[], run: () => Promise<T>): Promise<T> {
  const keys = paths.map(saveKey);
  const pending = keys.map((key) => saves.get(key)).filter(Boolean);
  const job = pending.length ? Promise.allSettled(pending).then(run) : run();
  for (const key of keys) saves.set(key, job);
  return job.finally(() => {
    for (const key of keys) if (saves.get(key) === job) saves.delete(key);
  });
}

// Tree refresh guard: on some filesystems (WSL inotify, drvfs) merely READING a
// directory emits watch events â refresh â read â event â refresh loop. Events
// arriving within this window after a programmatic refresh are our own reads.
const TREE_REFRESH_QUIET_MS = 2000;
export const treeEventGuard = { until: 0 };
/** Stamp after ANY tree-reading operation: its fs reads will emit watcher
 * echoes on WSL/drvfs that must not trigger another refresh. */
export function markTreeRead() {
  treeEventGuard.until = Date.now() + TREE_REFRESH_QUIET_MS;
}

// Held across check -> download -> install so Windows never runs the NSIS
// installer (which exits the app) while tabs still have unsaved edits.
let stagedUpdate: Update | null = null;
let stagedDownloaded = false;
let updateInFlight = false;
let openFolderSeq = 0;
let watcherQueue: Promise<void> = Promise.resolve();

/**
 * Single-file watch start/stop go through the same chain: async IPC commands no
 * longer guarantee invoke order, so a fast open→close could otherwise leak a watch.
 */
function queueWatch<T>(fn: () => Promise<T>): Promise<T> {
  const run = watcherQueue.then(fn);
  watcherQueue = run.then(
    () => {},
    () => {},
  );
  return run;
}

const inflightOpenFiles = new Map<string, Promise<void>>();
let checking: Promise<boolean> | null = null;
const UPDATE_CHECK_TIMEOUT_MS = 15_000;

function setStagedUpdate(next: Update | null, downloaded: boolean) {
  if (stagedUpdate && stagedUpdate !== next) {
    void stagedUpdate.close().catch(() => {});
  }
  stagedUpdate = next;
  stagedDownloaded = downloaded;
}

interface PendingClose {
  tabIds: string[];
  /** Full set of tabs being closed (includes clean siblings for Close Others / Close All). */
  closeTargetIds?: string[];
  /** Close the window after resolving (app exit flow). */
  exitAfter?: boolean;
}

interface AppState {
  workspace: {
    rootPath: string | null;
    rootName: string | null;
    tree: FileNode[];
    loading: boolean;
    /** Incremented on every tree reload â lazy children refetch on change. */
    treeVersion: number;
  };

  /** Incremented on each openFolder to cleanly reset FileTreeNode local caches. */
  workspaceSeq: number;
  tabs: Tab[];
  activeTabId: string | null;
  expandedDirs: Set<string>;
  /** Inline create-file/folder input: directory the new item goes into. */
  creating: { parentPath: string; type: "file" | "dir" } | null;
  /** Inline rename input: path of the node being renamed. */
  renamingPath: string | null;

  fileSearch: string;
  findOpen: boolean;
  /** Replace row visible in the find bar (Ctrl+H). */
  findReplace: boolean;
  findQuery: string;
  findCaseSensitive: boolean;
  findIndex: number;
  quickOpenOpen: boolean;
  recentOpen: boolean;
  settingsOpen: boolean;
  projectSearchOpen: boolean;
  sidebarVisible: boolean;
  /** Last app version the post-update toast was acknowledged for; `null` until initialized on first run. */
  lastNotifiedVersion: string | null;

  fileLoading: boolean;
  fileError:
    | string
    | {
        key:
          | "invalidName"
          | "createFailed"
          | "renameFailed"
          | "targetExists"
          | "deleteFailed"
          | "deleteDirty"
          | "saveFailed"
          | "saveTruncated"
          | "saveLossy";
        name: string;
        reason?: string;
      }
    | null;
  pendingOverwrite: { path: string; resolve: (ok: boolean) => void } | null;
  changedFiles: Set<string>;
  /** Open tabs whose file vanished from disk (external delete). */
  missingFiles: Set<string>;
  /** Unsaved-close confirmation (Save/Don't save/Cancel). */
  pendingClose: PendingClose | null;
  /** Pending scroll-to-line request (project search jump). */
  pendingReveal: { path: string; line: number } | null;
  /** Newer release found by the startup update check. */
  updateAvailable: string | null;
  /** Auto-update download progress (bytes); null when idle. */
  updateProgress: { received: number; total: number | null } | null;
  /** Update downloaded and staged; relaunch is held until dirty tabs are saved. */
  updatePendingRestart: boolean;
  /** True when the current platform/package does not support in-app updates (e.g. non-AppImage Linux or `.portable` Windows). */
  updateUnsupported: boolean;
  updateError: string | null;
  /** Session restore: persisted open-tab paths (content is NOT restored). */
  sessionTabs: string[];
  sessionActive: string | null;
  sessionRootPath: string | null;
  /** True once startup session restore finishes (or user modifies tabs/workspace). */
  sessionRestored: boolean;

  settings: AppSettings;
  recents: RecentEntry[];

  openFolder: (path: string, options?: { recordRecent?: boolean }) => Promise<void>;
  openFile: (
    path: string,
    options?: { recordRecent?: boolean; background?: boolean },
  ) => Promise<void>;
  /** OS "Open File" / "Open Folder" dialog, then `openFile` / `openFolder`. */
  openFilePicker: () => Promise<void>;
  openFolderPicker: () => Promise<void>;
  closeTab: (tabId: string) => void;
  closeOtherTabs: (tabId: string) => void;
  closeAllTabs: () => void;
  setActiveTab: (tabId: string) => void;
  nextTab: () => void;
  prevTab: () => void;

  toggleDir: (path: string) => void;
  setFileSearch: (query: string) => void;
  setFindOpen: (open: boolean, replace?: boolean) => void;
  setFindCaseSensitive: (v: boolean) => void;
  setFindIndex: (i: number) => void;
  setFindQuery: (query: string) => void;
  setQuickOpenOpen: (open: boolean) => void;
  setRecentOpen: (open: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  setLastNotifiedVersion: (version: string | null) => void;
  setProjectSearchOpen: (open: boolean) => void;
  toggleSidebar: () => void;

  reloadFile: (tabId: string) => Promise<void>;
  markFileChanged: (path: string) => Promise<void>;
  clearFileChanged: (path: string) => void;
  clearMissing: (path: string) => void;
  /** Ask the active viewer to scroll to a line once it is showing `path`. */
  revealLine: (path: string, line: number) => void;
  /** Drag-reorder a tab to a new index. */
  moveTab: (tabId: string, toIndex: number) => void;
  refreshTree: () => Promise<void>;
  beginCreate: (parentPath: string, type: "file" | "dir") => void;
  commitCreate: (name: string) => Promise<void>;
  beginRename: (path: string) => void;
  commitRename: (newName: string) => Promise<void>;
  deleteNode: (path: string) => Promise<void>;
  cancelFsEdit: () => void;
  collapseAll: () => void;

  /** Editing */
  updateDraft: (tabId: string, content: string) => void;
  saveTab: (tabId: string) => Promise<boolean>;
  saveActiveTab: () => Promise<void>;
  /** Save As: OS dialog, writes draft to a new path and retargets the tab. */
  saveTabAs: (tabId: string) => Promise<void>;
  setPreviewMode: (tabId: string, preview: boolean) => void;
  setEditMode: (tabId: string, editing: boolean) => void;
  resolvePendingClose: (action: "save" | "discard" | "cancel") => Promise<void>;
  /** Intercept window close; prompts for unsaved tabs. */
  requestAppExit: () => Promise<void>;
  /** Check for a newer release and stage its handle without downloading or installing. */
  checkForUpdates: () => Promise<boolean>;
  /** Download the available update in the background and mark `updatePendingRestart` when ready. */
  downloadUpdate: () => Promise<void>;
  /** Download if needed, install the staged update, and relaunch (explicit user click; respects unsaved work). */
  installUpdate: () => Promise<void>;

  updateSettings: (partial: Partial<AppSettings>) => void;
  resetSettings: () => Promise<void>;
  addRecent: (entry: RecentEntry) => void;
  removeRecent: (path: string) => void;
  clearRecents: () => void;
}

const VALID_CODE_THEMES = new Set<CodeTheme>([
  "auto",
  "github-dark",
  "github-light",
  "one-dark-pro",
  "dracula",
  "nord",
  "vitesse-dark",
  "vitesse-light",
  "catppuccin-mocha",
  "catppuccin-latte",
  "monokai",
]);

function isValidLocale(value: unknown): value is Locale {
  return value === "en" || value === "id";
}

function detectLocale(): Locale {
  if (typeof navigator === "undefined" || !navigator.language) return "en";
  return navigator.language.toLowerCase().startsWith("id") ? "id" : "en";
}

function isDirty(tab: Tab | undefined): boolean {
  return !!tab && tab.draft !== undefined && tab.draft !== tab.file.content;
}

/** True when the active tab's surface supports in-file Find (text/code/source, not preview/table/media). */
export function canFindInTab(tab: Tab | undefined): boolean {
  if (!tab) return false;
  switch (tab.file.viewerType) {
    case "text":
    case "code":
      return true;
    case "markdown":
    case "html":
    case "svg":
    case "csv":
      return tab.previewMode === false;
    default:
      return false;
  }
}

function withUpdatedPath(
  file: LoadedFile,
  nextPath: string,
  extra?: Partial<LoadedFile>,
): LoadedFile {
  const name = basename(nextPath);
  const typeDef = detectFileType(name);
  return {
    ...file,
    ...extra,
    path: nextPath,
    name,
    extension: extname(nextPath),
    viewerType: typeDef.viewer,
    language: typeDef.language,
    category: typeDef.category,
  };
}

function filterOutPaths(set: Set<string>, matches: (path: string) => boolean): Set<string> {
  const next = new Set<string>();
  for (const item of set) {
    if (!matches(item)) next.add(item);
  }
  return next;
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: "system",
  locale: detectLocale(),
  fontSize: 14,
  lineHeight: 1.75,
  sidebarWidth: 280,
  showLineNumbers: true,
  wordWrap: true,
  autoRefresh: true,
  codeTheme: "auto",
  markdownDefaultMode: "preview",
};

export function sanitizeSettings(
  raw: Partial<Record<keyof AppSettings, unknown>> | undefined,
  fallback: AppSettings = DEFAULT_SETTINGS,
): AppSettings {
  if (!raw || typeof raw !== "object") return fallback;
  return {
    theme: isValidTheme(raw.theme) ? raw.theme : fallback.theme,
    locale: isValidLocale(raw.locale) ? raw.locale : fallback.locale,
    fontSize:
      typeof raw.fontSize === "number" && Number.isFinite(raw.fontSize)
        ? Math.min(28, Math.max(10, raw.fontSize))
        : fallback.fontSize,
    lineHeight:
      typeof raw.lineHeight === "number" && Number.isFinite(raw.lineHeight)
        ? Math.min(3, Math.max(1, raw.lineHeight))
        : fallback.lineHeight,
    sidebarWidth:
      typeof raw.sidebarWidth === "number" && Number.isFinite(raw.sidebarWidth)
        ? Math.min(450, Math.max(250, raw.sidebarWidth))
        : fallback.sidebarWidth,
    showLineNumbers:
      typeof raw.showLineNumbers === "boolean" ? raw.showLineNumbers : fallback.showLineNumbers,
    wordWrap: typeof raw.wordWrap === "boolean" ? raw.wordWrap : fallback.wordWrap,
    autoRefresh: typeof raw.autoRefresh === "boolean" ? raw.autoRefresh : fallback.autoRefresh,
    codeTheme:
      typeof raw.codeTheme === "string" && VALID_CODE_THEMES.has(raw.codeTheme as CodeTheme)
        ? (raw.codeTheme as CodeTheme)
        : fallback.codeTheme,
    markdownDefaultMode:
      raw.markdownDefaultMode === "source" || raw.markdownDefaultMode === "preview"
        ? raw.markdownDefaultMode
        : fallback.markdownDefaultMode,
  };
}

function formatError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function ensureDownloaded(set: (partial: Partial<AppState>) => void): Promise<Update | null> {
  if (isDevBuild) return null;
  if (!(await useStore.getState().checkForUpdates())) return null;
  const update = stagedUpdate;
  if (!update) return null;
  set({ updateAvailable: update.version });
  if (!stagedDownloaded) {
    set({ updateProgress: { received: 0, total: null } });
    let received = 0;
    let total: number | null = null;
    // Download only first â on Windows, downloadAndInstall() immediately
    // launches NSIS and exits the process, bypassing the dirty-tab guard.
    await update.download((event) => {
      if (event.event === "Started") total = event.data.contentLength ?? null;
      if (event.event === "Progress") received += event.data.chunkLength;
      set({ updateProgress: { received, total } });
    });
    stagedDownloaded = true;
    set({ updatePendingRestart: true });
  }
  set({ updateProgress: null });
  return update;
}

let lastPersistedValue: string | null = null;
let diskWriteTimer: ReturnType<typeof setTimeout> | null = null;
let pendingDiskValue: string | null = null;
let inflightDiskWrite: Promise<void> | null = null;

function dispatchDiskWrite(value: string): Promise<void> {
  const next = (inflightDiskWrite ?? Promise.resolve())
    .then(() =>
      writeAppConfig(value).catch((err) => {
        console.warn("[lightread] failed to write app config to disk:", err);
      }),
    )
    .finally(() => {
      if (inflightDiskWrite === next) inflightDiskWrite = null;
    });
  inflightDiskWrite = next;
  return next;
}

/** Flush any pending or in-flight disk config write immediately (e.g. before app exit). */
export async function flushAppConfig(): Promise<void> {
  if (diskWriteTimer) {
    clearTimeout(diskWriteTimer);
    diskWriteTimer = null;
  }
  const value = pendingDiskValue;
  pendingDiskValue = null;
  if (value !== null && isTauri()) {
    await dispatchDiskWrite(value);
  } else if (inflightDiskWrite) {
    await inflightDiskWrite;
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    void flushAppConfig();
  });
}

const persistentAppStorage = {
  getItem: (name: string): string | null => {
    try {
      const v = localStorage.getItem(name);
      lastPersistedValue = v;
      return v;
    } catch {
      return null;
    }
  },
  setItem: (name: string, value: string): void => {
    // Zustand persist fires on every set() even when partialize output is unchanged.
    if (value === lastPersistedValue) return;
    lastPersistedValue = value;
    try {
      localStorage.setItem(name, value);
    } catch {}
    if (isTauri()) {
      pendingDiskValue = value;
      if (diskWriteTimer) clearTimeout(diskWriteTimer);
      diskWriteTimer = setTimeout(() => {
        diskWriteTimer = null;
        const toWrite = pendingDiskValue;
        pendingDiskValue = null;
        if (toWrite !== null) {
          void dispatchDiskWrite(toWrite);
        }
      }, 250);
    }
  },
  removeItem: (name: string): void => {
    lastPersistedValue = null;
    if (diskWriteTimer) {
      clearTimeout(diskWriteTimer);
      diskWriteTimer = null;
    }
    pendingDiskValue = null;
    try {
      localStorage.removeItem(name);
    } catch {}
    if (isTauri()) {
      writeAppConfig("{}").catch(() => {});
    }
  },
};

export const useStore = create<AppState>()(
  persist(
    (set, get) => ({
      workspace: { rootPath: null, rootName: null, tree: [], loading: false, treeVersion: 0 },
      workspaceSeq: 0,
      creating: null,
      renamingPath: null,

      tabs: [],
      activeTabId: null,
      expandedDirs: new Set<string>(),

      fileSearch: "",
      findOpen: false,
      findReplace: false,
      findQuery: "",
      findCaseSensitive: false,
      findIndex: 0,
      quickOpenOpen: false,
      recentOpen: false,
      settingsOpen: false,
      projectSearchOpen: false,
      sidebarVisible: true,
      lastNotifiedVersion: null,

      fileLoading: false,
      fileError: null,
      changedFiles: new Set<string>(),
      missingFiles: new Set<string>(),
      pendingClose: null,
      pendingOverwrite: null,
      pendingReveal: null,
      updateAvailable: null,
      updateProgress: null,
      updatePendingRestart: false,
      updateUnsupported: false,
      updateError: null,
      sessionTabs: [],
      sessionActive: null,
      sessionRootPath: null,
      sessionRestored: false,

      settings: DEFAULT_SETTINGS,
      recents: [],

      openFolder: async (rawPath: string, options?: { recordRecent?: boolean }) => {
        const path = toPosix(rawPath);
        const seq = ++openFolderSeq;
        set((state) => ({
          workspace: { ...state.workspace, loading: true },
        }));
        try {
          // Authorize asset scope and read only top-level entries in parallel;
          // subdirectories load lazily when expanded.
          const [, tree] = await Promise.all([
            grantAssetScope(path, true, true).catch(() => {}),
            readDirectory(path, 0),
          ]);
          if (seq !== openFolderSeq) return;
          set((state) => ({
            workspace: {
              rootPath: path,
              rootName: basename(path),
              tree,
              loading: false,
              treeVersion: 0,
            },
            workspaceSeq: state.workspaceSeq + 1,
            expandedDirs: new Set<string>(),
            sessionRestored: true,
          }));
          if (options?.recordRecent !== false) {
            get().addRecent({ path, name: basename(path), isDir: true, openedAt: Date.now() });
          }
          markTreeRead();
          // Teardown old watchers and attach new ones off the critical UI path,
          // serialized and awaited so rapid folder switches never leak stale watchers.
          watcherQueue = watcherQueue
            .then(async () => {
              await stopAllWatches().catch(() => {});
              if (seq !== openFolderSeq) return;
              await Promise.all([
                ...get().tabs.map((t) => startFileWatch(t.file.path).catch(() => {})),
                startFileWatch(path, true).catch(() => {}),
              ]);
              if (seq !== openFolderSeq) {
                await stopAllWatches().catch(() => {});
              }
            })
            .catch(() => {});
        } catch (e) {
          if (seq !== openFolderSeq) return;
          set((state) => ({
            workspace: { ...state.workspace, loading: false },
            fileError: String(e),
          }));
        }
      },

      openFilePicker: async () => {
        const path = await pickFile();
        if (path) await get().openFile(path);
      },

      openFolderPicker: async () => {
        const path = await pickFolder();
        if (path) await get().openFolder(path);
      },

      openFile: async (
        rawPath: string,
        options?: { recordRecent?: boolean; background?: boolean },
      ) => {
        const path = toPosix(rawPath);
        // Background opens (session restore) add the tab without activating it or
        // flashing the loading skeleton: every activation mounts a keep-alive viewer.
        const background = options?.background === true;
        const existing = get().tabs.find((t) => toPosix(t.file.path) === path);
        if (existing) {
          if (!background) set({ activeTabId: existing.id });
          return;
        }
        const pending = inflightOpenFiles.get(path);
        if (pending) {
          await pending;
          const opened = get().tabs.find((t) => toPosix(t.file.path) === path);
          if (opened && !background) set({ activeTabId: opened.id });
          return;
        }
        const job = (async () => {
          if (!background) set({ fileLoading: true, fileError: null });
          try {
            // Await first: authorize asset scope before the file viewer renders.
            await grantAssetScope(path, false).catch(() => {});
            const loaded = await loadFile(path);
            const file = { ...loaded, path };
            // `![](img.png)` in a standalone markdown file loads through the asset
            // protocol, so its own directory must be in scope, not just the file.
            if (file.viewerType === "markdown") {
              await grantAssetScope(dirname(path), true, false).catch(() => {});
            }
            const tab: Tab = {
              id: path,
              file,
              previewMode:
                file.viewerType === "markdown"
                  ? get().settings.markdownDefaultMode === "preview"
                  : undefined,
            };
            set((state) => {
              const activate = !background || state.activeTabId === null;
              const fileLoading = background ? state.fileLoading : false;
              const dup = state.tabs.find((t) => toPosix(t.file.path) === path);
              if (dup) {
                return {
                  activeTabId: activate ? dup.id : state.activeTabId,
                  fileLoading,
                  sessionRestored: true,
                };
              }
              const isThisPath = (p: string) => toPosix(p) === path;
              return {
                tabs: [...state.tabs, tab],
                activeTabId: activate ? tab.id : state.activeTabId,
                fileLoading,
                sessionRestored: true,
                changedFiles: filterOutPaths(state.changedFiles, isThisPath),
                missingFiles: filterOutPaths(state.missingFiles, isThisPath),
              };
            });
            // Determine if this file should be recorded in recents:
            // VS Code behavior: Only files opened manually / outside workspace.
            // Files inside the workspace clicked in tree or opened via project search are not recorded.
            const root = get().workspace.rootPath;
            const isInsideWorkspace = Boolean(
              root && (path === toPosix(root) || path.startsWith(`${toPosix(root)}/`)),
            );
            const shouldRecord = options?.recordRecent ?? !isInsideWorkspace;

            if (shouldRecord) {
              get().addRecent({ path, name: file.name, isDir: false, openedAt: Date.now() });
            }
            try {
              await queueWatch(() => startFileWatch(path));
            } catch (e) {
              console.warn("[lightread] Failed start file watch:", path, e);
            }
          } catch (e) {
            set({ fileLoading: false, fileError: String(e) });
          }
        })();
        inflightOpenFiles.set(path, job);
        try {
          await job;
        } finally {
          inflightOpenFiles.delete(path);
        }
      },

      closeTab: (tabId: string) => {
        const tab = get().tabs.find((t) => t.id === tabId);
        if (isDirty(tab)) {
          set({ pendingClose: { tabIds: [tabId] } });
          return;
        }
        if (tab) queueWatch(() => stopFileWatch(tab.file.path)).catch(() => {});
        const closedPath = tab ? toPosix(tab.file.path) : toPosix(tabId);
        set((state) => {
          const idx = state.tabs.findIndex((t) => t.id === tabId);
          const newTabs = state.tabs.filter((t) => t.id !== tabId);
          let newActive = state.activeTabId;
          if (state.activeTabId === tabId) {
            newActive = newTabs[Math.min(idx, newTabs.length - 1)]?.id ?? null;
          }
          const isClosed = (p: string) => toPosix(p) === closedPath;
          return {
            tabs: newTabs,
            activeTabId: newActive,
            sessionRestored: true,
            changedFiles: filterOutPaths(state.changedFiles, isClosed),
            missingFiles: filterOutPaths(state.missingFiles, isClosed),
          };
        });
      },

      closeOtherTabs: (tabId: string) => {
        const targets = get().tabs.filter((t) => t.id !== tabId);
        const dirty = targets.filter((t) => isDirty(t));
        if (dirty.length > 0) {
          set({
            pendingClose: {
              tabIds: dirty.map((t) => t.id),
              closeTargetIds: targets.map((t) => t.id),
            },
          });
          return;
        }
        for (const tab of targets) queueWatch(() => stopFileWatch(tab.file.path)).catch(() => {});
        const dropSet = new Set(targets.map((t) => toPosix(t.file.path)));
        const keep = get().tabs.find((t) => t.id === tabId);
        set((state) => ({
          tabs: keep ? [keep] : [],
          activeTabId: keep?.id ?? null,
          sessionRestored: true,
          changedFiles: filterOutPaths(state.changedFiles, (p) => dropSet.has(toPosix(p))),
          missingFiles: filterOutPaths(state.missingFiles, (p) => dropSet.has(toPosix(p))),
        }));
      },

      closeAllTabs: () => {
        const targets = get().tabs;
        const dirty = targets.filter((t) => isDirty(t));
        if (dirty.length > 0) {
          set({
            pendingClose: {
              tabIds: dirty.map((t) => t.id),
              closeTargetIds: targets.map((t) => t.id),
            },
          });
          return;
        }
        for (const tab of targets) queueWatch(() => stopFileWatch(tab.file.path)).catch(() => {});
        set({
          tabs: [],
          activeTabId: null,
          sessionRestored: true,
          changedFiles: new Set<string>(),
          missingFiles: new Set<string>(),
        });
      },

      setActiveTab: (tabId: string) => set({ activeTabId: tabId }),

      nextTab: () => {
        const { tabs, activeTabId } = get();
        if (tabs.length === 0) return;
        const idx = tabs.findIndex((t) => t.id === activeTabId);
        const next = tabs[(idx + 1) % tabs.length];
        set({ activeTabId: next.id });
      },

      prevTab: () => {
        const { tabs, activeTabId } = get();
        if (tabs.length === 0) return;
        const idx = tabs.findIndex((t) => t.id === activeTabId);
        const prev = tabs[(idx - 1 + tabs.length) % tabs.length];
        set({ activeTabId: prev.id });
      },

      toggleDir: (path: string) => {
        set((state) => {
          const posix = toPosix(path);
          const next = new Set(state.expandedDirs);
          if (next.has(posix)) {
            next.delete(posix);
          } else {
            next.add(posix);
          }
          return { expandedDirs: next };
        });
      },

      setFileSearch: (query: string) => set({ fileSearch: query }),
      setFindOpen: (open, replace) =>
        set({
          findOpen: open,
          findQuery: open ? get().findQuery : "",
          findReplace: open ? (replace ?? get().findReplace) : false,
        }),
      setFindQuery: (query: string) => set({ findQuery: query }),
      setFindCaseSensitive: (v: boolean) => set({ findCaseSensitive: v }),
      setFindIndex: (i: number) => set({ findIndex: i }),
      setQuickOpenOpen: (open: boolean) => set({ quickOpenOpen: open }),
      setRecentOpen: (open: boolean) => set({ recentOpen: open }),
      setSettingsOpen: (open: boolean) => set({ settingsOpen: open }),
      setProjectSearchOpen: (open: boolean) => set({ projectSearchOpen: open }),
      toggleSidebar: () => set((state) => ({ sidebarVisible: !state.sidebarVisible })),

      reloadFile: async (tabId: string) => {
        const tab = get().tabs.find((t) => t.id === tabId);
        if (!tab) return;
        const prevDraft = tab.draft;
        try {
          const file = await loadFile(tab.file.path);
          if (get().tabs.find((t) => t.id === tabId)?.file !== tab.file) return;
          const normPath = toPosix(tab.file.path);
          const isMatch = (p: string) => toPosix(p) === normPath;
          set((state) => ({
            tabs: state.tabs.map((t) =>
              t.id === tabId
                ? { ...t, file, draft: t.draft !== prevDraft ? t.draft : undefined }
                : t,
            ),
            changedFiles: filterOutPaths(state.changedFiles, isMatch),
            missingFiles: filterOutPaths(state.missingFiles, isMatch),
          }));
        } catch (e) {
          // External delete: banner instead of a raw error (tab keeps content).
          const gone = !(await fileExists(tab.file.path).catch(() => false));
          if (gone) {
            const normPath = toPosix(tab.file.path);
            set((state) => ({
              changedFiles: filterOutPaths(state.changedFiles, (p) => toPosix(p) === normPath),
              missingFiles: new Set(state.missingFiles).add(tab.file.path),
            }));
          } else {
            set({ fileError: String(e) });
          }
        }
      },

      markFileChanged: async (rawPath: string) => {
        const path = toPosix(rawPath);
        const pending = saves.get(saveKey(path));
        if (pending) await pending.catch(() => {});
        const file = get().tabs.find((t) => t.file.path === path)?.file;
        if (!file) return;
        if (file.modified !== undefined) {
          const meta = await getFileMetadata(path, true).catch(() => null);
          if (meta && !meta.is_dir && meta.modified === file.modified && meta.size === file.size)
            return;
        }
        const tab = get().tabs.find((t) => t.file.path === path);
        if (!tab || tab.file !== file) return;
        if (!isDirty(tab) && !file.truncated && get().settings.autoRefresh) {
          await get().reloadFile(tab.id);
          return;
        }
        set((state) => ({ changedFiles: new Set(state.changedFiles).add(path) }));
      },

      clearFileChanged: (rawPath: string) =>
        set((state) => {
          const next = new Set(state.changedFiles);
          next.delete(toPosix(rawPath));
          return { changedFiles: next };
        }),

      clearMissing: (rawPath: string) =>
        set((state) => {
          const next = new Set(state.missingFiles);
          next.delete(toPosix(rawPath));
          return { missingFiles: next };
        }),

      revealLine: (rawPath, line) => set({ pendingReveal: { path: toPosix(rawPath), line } }),

      moveTab: (tabId, toIndex) =>
        set((state) => {
          const from = state.tabs.findIndex((t) => t.id === tabId);
          if (from === -1 || toIndex === from || toIndex < 0 || toIndex >= state.tabs.length) {
            return {};
          }
          const tabs = [...state.tabs];
          const [tab] = tabs.splice(from, 1);
          tabs.splice(toIndex, 0, tab);
          return { tabs };
        }),

      refreshTree: async () => {
        const { rootPath } = get().workspace;
        if (!rootPath) return;
        const tree = await readDirectory(rootPath, 0);
        // Bumping treeVersion makes FileTreeNode drop cached lazyChildren
        // so expanded dirs re-fetch after external changes (delete/rename).
        set((state) => ({
          workspace: { ...state.workspace, tree, treeVersion: state.workspace.treeVersion + 1 },
        }));
        markTreeRead();
      },

      beginCreate: (parentPath, type) => {
        // Expand so the input row (and later the new node) is visible.
        set((state) => ({
          creating: { parentPath, type },
          renamingPath: null,
          expandedDirs: new Set(state.expandedDirs).add(toPosix(parentPath)),
        }));
      },

      commitCreate: async (rawName) => {
        const { creating } = get();
        if (!creating) return;
        const name = rawName.trim();
        set({ creating: null });
        if (!name || name === "." || name === ".." || /[\\/]/.test(name)) {
          set({ fileError: { key: "invalidName", name } });
          return;
        }
        const path = `${toPosix(creating.parentPath)}/${name}`;
        try {
          if (creating.type === "file") await createFile(path);
          else await createDir(path);
          await get().refreshTree();
        } catch (e) {
          set({ fileError: { key: "createFailed", name, reason: String(e) } });
        }
      },

      beginRename: (path) => set({ renamingPath: path, creating: null }),

      commitRename: async (rawName) => {
        const { renamingPath } = get();
        if (!renamingPath) return;
        const name = rawName.trim();
        set({ renamingPath: null });
        if (!name || name === "." || name === ".." || /[\\/]/.test(name)) {
          set({ fileError: { key: "invalidName", name } });
          return;
        }
        const from = renamingPath;
        const posix = toPosix(from);
        const to = `${posix.slice(0, posix.lastIndexOf("/"))}/${name}`;
        if (posix === to) return;
        const fromPrefix = posix.endsWith("/") ? posix : `${posix}/`;
        const toPrefix = to.endsWith("/") ? to : `${to}/`;
        try {
          await renamePath(from, to);
          const meta = await getFileMetadata(to).catch(() => null);
          if (meta) await grantAssetScope(to, meta.is_dir, meta.is_dir).catch(() => {});
          if (meta && !meta.is_dir && detectFileType(name).viewer === "markdown") {
            await grantAssetScope(dirname(to), true, false).catch(() => {});
          }
          // Retarget open tabs whose file/folder moved (keeps draft + dirty state),
          // swap their file watch to the new path, and keep expanded dirs open.
          for (const t of get().tabs) {
            const tp = toPosix(t.file.path);
            if (tp === posix) {
              queueWatch(() => Promise.all([stopFileWatch(t.file.path), startFileWatch(to)])).catch(
                () => {},
              );
            } else if (tp.startsWith(fromPrefix)) {
              const nextPath = `${toPrefix}${tp.slice(fromPrefix.length)}`;
              queueWatch(() =>
                Promise.all([stopFileWatch(t.file.path), startFileWatch(nextPath)]),
              ).catch(() => {});
            }
          }

          const activePosix = toPosix(get().activeTabId ?? "");
          let nextActive = get().activeTabId;
          if (activePosix === posix) {
            nextActive = to;
          } else if (activePosix.startsWith(fromPrefix)) {
            nextActive = `${toPrefix}${activePosix.slice(fromPrefix.length)}`;
          }

          set((state) => {
            const mdPreview = state.settings.markdownDefaultMode === "preview";
            const isRenamedMatch = (p: string) => {
              const np = toPosix(p);
              return np === posix || np.startsWith(fromPrefix);
            };
            return {
              tabs: state.tabs.map((t) => {
                const tp = toPosix(t.file.path);
                if (tp === posix) {
                  const file = withUpdatedPath(t.file, to);
                  const previewMode =
                    file.viewerType === t.file.viewerType
                      ? t.previewMode
                      : file.viewerType === "markdown"
                        ? mdPreview
                        : undefined;
                  return { ...t, id: to, file, previewMode };
                }
                if (tp.startsWith(fromPrefix)) {
                  const nextPath = `${toPrefix}${tp.slice(fromPrefix.length)}`;
                  return {
                    ...t,
                    id: nextPath,
                    file: { ...t.file, path: nextPath, name: basename(nextPath) },
                  };
                }
                return t;
              }),
              activeTabId: nextActive,
              changedFiles: filterOutPaths(state.changedFiles, isRenamedMatch),
              missingFiles: filterOutPaths(state.missingFiles, isRenamedMatch),
              expandedDirs: new Set(
                Array.from(state.expandedDirs).map((p) => {
                  const pp = toPosix(p);
                  if (pp === posix) return to;
                  if (pp.startsWith(fromPrefix)) return `${toPrefix}${pp.slice(fromPrefix.length)}`;
                  return p;
                }),
              ),
            };
          });
          await get().refreshTree();
        } catch (e) {
          set({
            fileError: {
              key: String(e) === "target_exists" ? "targetExists" : "renameFailed",
              name,
              reason: String(e),
            },
          });
        }
      },

      cancelFsEdit: () => set({ creating: null, renamingPath: null }),

      deleteNode: async (path) => {
        const posix = toPosix(path);
        const prefix = posix.endsWith("/") ? posix : `${posix}/`;
        const affected = get().tabs.filter((t) => {
          const tp = toPosix(t.file.path);
          return tp === posix || tp.startsWith(prefix);
        });
        if (affected.some(isDirty)) {
          set({
            fileError: { key: "deleteDirty", name: basename(path) },
          });
          return;
        }
        try {
          await deletePath(path);
          for (const t of affected) get().closeTab(t.id);
          await get().refreshTree();
        } catch (e) {
          set({ fileError: { key: "deleteFailed", name: basename(path), reason: String(e) } });
        }
      },

      collapseAll: () => set({ expandedDirs: new Set<string>() }),

      updateDraft: (tabId: string, content: string) => {
        set((state) => ({
          tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, draft: content } : t)),
        }));
      },

      saveTab: (tabId: string) =>
        queueSave([tabId], async () => {
          const tab = get().tabs.find((t) => t.id === tabId);
          if (!tab || !isDirty(tab)) return true;
          const { file } = tab;
          if (file.truncated || file.lossy) {
            set({
              fileError: { key: file.truncated ? "saveTruncated" : "saveLossy", name: file.name },
            });
            return false;
          }
          const savedDraft = tab.draft!;
          try {
            const write = (expected?: [number, number]) => {
              markTreeRead();
              return writeTextFile(file.path, savedDraft, file.encoding, expected);
            };
            let result: [number, number | null] | undefined;
            if (!get().changedFiles.has(file.path)) {
              try {
                result = await write(
                  file.modified === undefined ? undefined : [file.size, file.modified],
                );
              } catch (e) {
                if (String(e) !== "file_changed") throw e;
                set((state) => ({ changedFiles: new Set(state.changedFiles).add(file.path) }));
              }
            }
            if (!result) {
              if (get().pendingOverwrite) return false;
              const confirmed = await new Promise<boolean>((resolve) => {
                set({
                  pendingOverwrite: {
                    path: file.path,
                    resolve: (ok) => {
                      set({ pendingOverwrite: null });
                      resolve(ok);
                    },
                  },
                });
              });
              const current = get().tabs.find((t) => t.id === tabId);
              if (!confirmed || current?.file !== file || current.draft !== savedDraft)
                return false;
              result = await write();
            }
            const [size, modified] = result;
            if (get().tabs.find((t) => t.id === tabId)?.file !== file) return false;
            // The save is a rename-replace, so the file gets a new inode. Linux inotify
            // follows the old one, which would blind us to later external edits; re-arming
            // swaps in a fresh watch (a cheap no-op on Windows, which watches the folder).
            queueWatch(() => startFileWatch(tab.file.path)).catch(() => {});
            const normPath = toPosix(tab.file.path);
            const isMatch = (p: string) => toPosix(p) === normPath;
            set((state) => ({
              tabs: state.tabs.map((t) =>
                t.id === tabId
                  ? {
                      ...t,
                      file: {
                        ...t.file,
                        content: savedDraft,
                        modified: modified ?? undefined,
                        size,
                        lossy: false,
                      },
                      // Keep any keystrokes typed while `writeTextFile` awaited.
                      draft: t.draft !== savedDraft ? t.draft : undefined,
                    }
                  : t,
              ),
              changedFiles: filterOutPaths(state.changedFiles, isMatch),
              missingFiles: filterOutPaths(state.missingFiles, isMatch),
              fileError: null,
            }));
            return true;
          } catch (e) {
            // Keep dirty state â never lose user input.
            set({ fileError: { key: "saveFailed", name: tab.file.name, reason: String(e) } });
            return false;
          }
        }),

      saveActiveTab: async () => {
        const id = get().activeTabId;
        if (id) await get().saveTab(id);
      },

      saveTabAs: async (tabId: string) => {
        const tab = get().tabs.find((t) => t.id === tabId);
        if (!tab) return;
        if (["image", "media", "unsupported"].includes(tab.file.viewerType)) {
          set({ fileError: "save_text_only" });
          return;
        }
        if (tab.file.truncated || tab.file.lossy) {
          set({
            fileError: {
              key: tab.file.truncated ? "saveTruncated" : "saveLossy",
              name: tab.file.name,
            },
          });
          return;
        }
        let rawNextPath: string | null;
        try {
          rawNextPath = await pickSavePath(tab.file.name);
        } catch (e) {
          set({ fileError: { key: "saveFailed", name: tab.file.name, reason: String(e) } });
          return;
        }
        if (!rawNextPath) return;
        const nextPath = toPosix(rawNextPath);
        if (saveKey(nextPath) === saveKey(tabId)) {
          await get().saveTab(tabId);
          return;
        }
        return queueSave([tabId, nextPath], async () => {
          const current = get().tabs.find((t) => t.id === tabId);
          if (
            !current ||
            current.file.truncated ||
            current.file.lossy ||
            current.file.viewerType !== tab.file.viewerType
          )
            return;
          const destinationOpen = () =>
            get().tabs.some((t) => t.id !== tabId && saveKey(t.file.path) === saveKey(nextPath));
          if (destinationOpen()) {
            set({ fileError: "save_target_open" });
            return;
          }
          const contents = current.draft ?? current.file.content;
          try {
            markTreeRead();
            const [size, modified] = await writeTextFile(nextPath, contents, current.file.encoding);
            await grantAssetScope(nextPath, false).catch(() => {});
            const file = withUpdatedPath(current.file, nextPath, {
              modified: modified ?? undefined,
              content: contents,
              size,
              lossy: false,
            });
            if (file.viewerType === "markdown") {
              await grantAssetScope(dirname(nextPath), true, false).catch(() => {});
            }
            if (destinationOpen() || get().tabs.find((t) => t.id === tabId)?.file !== current.file)
              return;
            queueWatch(() => stopFileWatch(tab.file.path)).catch(() => {});
            set((state) => {
              const mdPreview = state.settings.markdownDefaultMode === "preview";
              const oldPosix = toPosix(tab.file.path);
              const newPosix = toPosix(nextPath);
              const isAffected = (p: string) => {
                const np = toPosix(p);
                return np === oldPosix || np === newPosix;
              };
              return {
                tabs: state.tabs.map((t) => {
                  if (t.id !== tabId) return t;
                  const previewMode =
                    file.viewerType === t.file.viewerType
                      ? t.previewMode
                      : file.viewerType === "markdown"
                        ? mdPreview
                        : undefined;
                  return {
                    ...t,
                    id: nextPath,
                    file,
                    draft: t.draft !== undefined && t.draft !== contents ? t.draft : undefined,
                    previewMode,
                  };
                }),
                activeTabId: state.activeTabId === tabId ? nextPath : state.activeTabId,
                changedFiles: filterOutPaths(state.changedFiles, isAffected),
                missingFiles: filterOutPaths(state.missingFiles, isAffected),
                fileError: null,
              };
            });
            get().addRecent({
              path: nextPath,
              name: file.name,
              isDir: false,
              openedAt: Date.now(),
            });
            try {
              await queueWatch(() => startFileWatch(nextPath));
            } catch (e) {
              console.warn("[lightread] Failed start file watch:", nextPath, e);
            }
          } catch (e) {
            // Keep original tab path and unsaved draft intact on write failure.
            set({ fileError: { key: "saveFailed", name: basename(nextPath), reason: String(e) } });
          }
        });
      },

      setPreviewMode: (tabId: string, preview: boolean) => {
        set((state) => ({
          tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, previewMode: preview } : t)),
        }));
      },
      setEditMode: (tabId: string, editing: boolean) => {
        set((state) => ({
          tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, editMode: editing } : t)),
        }));
      },

      resolvePendingClose: async (action: "save" | "discard" | "cancel") => {
        const pending = get().pendingClose;
        if (!pending) return;
        set({ pendingClose: null });
        if (action === "cancel") return;

        if (action === "save") {
          for (const id of pending.tabIds) {
            // Save failed â abort the close entirely. Tabs stay open with
            // drafts intact; the error banner shows why.
            if (!(await get().saveTab(id))) return;
          }
        }

        // Drop tabs (only reached when every save succeeded or user chose discard).
        const dropIds = pending.closeTargetIds ?? pending.tabIds;
        if (
          action === "save" &&
          get().tabs.some((t) => (pending.exitAfter || dropIds.includes(t.id)) && isDirty(t))
        )
          return;
        const dropPaths = new Set<string>();
        for (const id of dropIds) {
          const tab = get().tabs.find((t) => t.id === id);
          if (tab) {
            dropPaths.add(toPosix(tab.file.path));
            queueWatch(() => stopFileWatch(tab.file.path)).catch(() => {});
          }
        }
        set((state) => {
          const ids = new Set(dropIds);
          const idx = state.tabs.findIndex((t) => state.activeTabId === t.id);
          const newTabs = state.tabs.filter((t) => !ids.has(t.id));
          let newActive = state.activeTabId;
          if (ids.has(state.activeTabId ?? "")) {
            newActive = newTabs[Math.min(idx, newTabs.length - 1)]?.id ?? null;
          }
          return {
            tabs: newTabs,
            activeTabId: newActive,
            sessionRestored: true,
            changedFiles: filterOutPaths(state.changedFiles, (p) => dropPaths.has(toPosix(p))),
            missingFiles: filterOutPaths(state.missingFiles, (p) => dropPaths.has(toPosix(p))),
          };
        });

        if (pending.exitAfter) {
          await flushAppConfig();
          await exit(0);
        }
      },

      checkForUpdates: () => {
        checking ??= (async () => {
          if (!isTauri() || (!isDevBuild && !(await supportsInAppUpdates()))) {
            set({ updateUnsupported: true, updateError: null });
            return false;
          }
          // Already resolved this launch: skip the duplicate network check.
          if (stagedUpdate && get().updateAvailable) {
            set({ updateError: null });
            return true;
          }
          const update = await check({ timeout: UPDATE_CHECK_TIMEOUT_MS });
          if (!update || update.available === false) {
            setStagedUpdate(null, false);
            set({ updateAvailable: null, updatePendingRestart: false, updateUnsupported: false });
            return false;
          }
          if (isDevBuild) {
            // A dev build can inspect available releases without staging an installer.
            await update.close?.().catch(() => {});
          } else {
            setStagedUpdate(update, false);
          }
          set({ updateAvailable: update.version, updateError: null, updateUnsupported: false });
          return true;
        })().finally(() => {
          checking = null;
        });
        return checking;
      },

      downloadUpdate: async () => {
        if (!isTauri() || isDevBuild || updateInFlight) return;
        updateInFlight = true;
        try {
          if (!(await supportsInAppUpdates())) {
            set({ updateUnsupported: true, updateError: null });
            return;
          }
          set({ updateError: null, updateUnsupported: false });
          await ensureDownloaded(set);
        } catch (e) {
          if (!stagedDownloaded) setStagedUpdate(null, false);
          set({ updateProgress: null, updateError: formatError(e) });
        } finally {
          updateInFlight = false;
        }
      },

      installUpdate: async () => {
        if (!isTauri() || isDevBuild || updateInFlight) return;
        updateInFlight = true;
        try {
          if (!stagedDownloaded && !(await supportsInAppUpdates())) {
            set({ updateUnsupported: true, updateError: null });
            return;
          }
          set({ updateError: null });
          const update = await ensureDownloaded(set);
          if (!update) return;
          if (get().tabs.some((t) => isDirty(t))) {
            set({ updateError: DIRTY_UPDATE_ERROR });
            return;
          }
          await update.install();
          await relaunch();
        } catch (e) {
          if (!stagedDownloaded) setStagedUpdate(null, false);
          set({ updateProgress: null, updateError: formatError(e) });
        } finally {
          updateInFlight = false;
        }
      },

      requestAppExit: async () => {
        if (get().pendingOverwrite) return;
        const dirty = get().tabs.filter((t) => isDirty(t));
        if (dirty.length > 0) {
          set({ pendingClose: { tabIds: dirty.map((t) => t.id), exitAfter: true } });
          return;
        }
        await flushAppConfig();
        await exit(0);
      },

      setLastNotifiedVersion: (version) => set({ lastNotifiedVersion: version }),

      updateSettings: (partial: Partial<AppSettings>) =>
        set((state) => ({ settings: { ...state.settings, ...partial } })),

      resetSettings: async () => {
        await resetWindowState();
        set({
          settings: { ...DEFAULT_SETTINGS },
          sidebarVisible: true,
        });
      },

      addRecent: (entry: RecentEntry) =>
        set((state) => {
          const normPath = toPosix(entry.path);
          const normEntry: RecentEntry = { ...entry, path: normPath };
          const others = state.recents.filter((r) => toPosix(r.path) !== normPath);

          const dirs = normEntry.isDir
            ? [normEntry, ...others.filter((r) => r.isDir)].slice(0, 20)
            : others.filter((r) => r.isDir).slice(0, 20);

          const files = !normEntry.isDir
            ? [normEntry, ...others.filter((r) => !r.isDir)].slice(0, 50)
            : others.filter((r) => !r.isDir).slice(0, 50);

          return {
            recents: [...dirs, ...files].sort((a, b) => (b.openedAt ?? 0) - (a.openedAt ?? 0)),
          };
        }),

      removeRecent: (path: string) =>
        set((state) => {
          const normPath = toPosix(path);
          return {
            recents: state.recents.filter((r) => toPosix(r.path) !== normPath),
          };
        }),

      clearRecents: () => set({ recents: [] }),
    }),
    {
      name: STORAGE_KEY,
      storage: createJSONStorage(() => persistentAppStorage),
      // Deep-merge + validate settings so newly added defaults (e.g. lineHeight,
      // locale) keep defaults and unknown or corrupt persisted entries cannot crash IntlProvider.
      merge: (persisted, current) => {
        const p =
          typeof persisted === "object" && persisted !== null
            ? (persisted as Partial<AppState>)
            : {};
        const rawRecents = Array.isArray(p.recents) ? p.recents : current.recents;
        const seen = new Set<string>();
        const sanitized: RecentEntry[] = [];
        for (const r of rawRecents) {
          if (!r || typeof r.path !== "string") continue;
          const norm = toPosix(r.path);
          if (seen.has(norm)) continue;
          seen.add(norm);
          sanitized.push({ ...r, path: norm });
        }
        const rawSettings =
          typeof p.settings === "object" && p.settings !== null
            ? (p.settings as Partial<Record<keyof AppSettings, unknown>>)
            : undefined;
        const lastNotifiedVersion =
          typeof p.lastNotifiedVersion === "string" || p.lastNotifiedVersion === null
            ? p.lastNotifiedVersion
            : current.lastNotifiedVersion;
        return {
          ...current,
          lastNotifiedVersion,
          sessionTabs: Array.isArray(p.sessionTabs)
            ? p.sessionTabs.filter((t): t is string => typeof t === "string").map(toPosix)
            : current.sessionTabs,
          sessionActive: typeof p.sessionActive === "string" ? toPosix(p.sessionActive) : null,
          sessionRootPath:
            typeof p.sessionRootPath === "string" ? toPosix(p.sessionRootPath) : null,
          recents: sanitized,
          settings: sanitizeSettings(rawSettings, current.settings),
        };
      },
      partialize: (state) => ({
        recents: state.recents,
        settings: state.settings,
        lastNotifiedVersion: state.lastNotifiedVersion,
        sessionTabs: state.sessionRestored ? state.tabs.map((t) => t.file.path) : state.sessionTabs,
        sessionActive: state.sessionRestored ? state.activeTabId : state.sessionActive,
        sessionRootPath: state.sessionRestored ? state.workspace.rootPath : state.sessionRootPath,
      }),
    },
  ),
);
