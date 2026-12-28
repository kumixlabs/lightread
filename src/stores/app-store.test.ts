import { beforeEach, describe, expect, it, mock } from "bun:test";

import type { DownloadEvent } from "@tauri-apps/plugin-updater";

import type { LoadedFile, Tab } from "@/types";

if (typeof window === "undefined" || !globalThis.localStorage) {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, val: string) => {
      store.set(key, val);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => store.clear(),
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    get length() {
      return store.size;
    },
  };
  Object.defineProperty(globalThis, "localStorage", {
    value: mockStorage,
    configurable: true,
    writable: true,
  });
}

let disk = { size: 0, modified: 0 };
let writeTextFileImpl = async (_path: string, _contents: string): Promise<void> => {};
let pickSavePathImpl = async (): Promise<string | null> => null;
let loadFileImpl = (path: string): LoadedFile => makeFile(path);
let isTauriVal = false;
let supportsInAppUpdatesVal = true;
let checkImpl: () => Promise<{
  available: boolean;
  version: string;
  download: (cb?: (e: DownloadEvent) => void) => Promise<void>;
  install: () => Promise<void>;
  close: () => Promise<void>;
} | null> = async () => null;
let relaunchImpl = async () => {};
let startFileWatchImpl = async (_path: string, _recursive?: boolean): Promise<void> => {};
let grantedScopes: [string, boolean, boolean][] = [];
let stopAllWatchesImpl = async (): Promise<void> => {};
let readDirectoryImpl = async (_path: string, _maxDepth?: number) => [] as [];

mock.module("@tauri-apps/plugin-process", () => ({
  exit: async () => {},
  relaunch: () => relaunchImpl(),
}));

mock.module("@tauri-apps/plugin-updater", () => ({
  check: () => checkImpl(),
}));

mock.module("@/lib/tauri-api", () => ({
  readDirectory: (path: string, maxDepth?: number) => readDirectoryImpl(path, maxDepth),
  readTextFile: async () => "",
  readTextFileLossy: async () => "",
  getFileMetadata: async () => ({
    size: disk.size,
    is_dir: false,
    is_binary: false,
    modified: disk.modified,
    extension: null,
  }),
  fileExists: async () => true,
  getCliArgs: async () => [],
  grantAssetScope: async (path: string, isDir: boolean, recursive = false) => {
    grantedScopes.push([path, isDir, recursive]);
  },
  startFileWatch: (path: string, recursive?: boolean) => startFileWatchImpl(path, recursive),
  createFile: async () => {},
  createDir: async () => {},
  renamePath: async () => {},
  deletePath: async () => {},
  stopFileWatch: async () => {},
  stopAllWatches: () => stopAllWatchesImpl(),
  searchInProject: async () => [],
  writeTextFile: async (
    path: string,
    contents: string,
    encoding = "utf8",
    expected?: [number, number],
  ) => {
    if (expected && (expected[0] !== disk.size || expected[1] !== disk.modified))
      throw "file_changed";
    await writeTextFileImpl(path, contents);
    disk = {
      size: encoding.startsWith("utf16") ? 2 + contents.length * 2 : new Blob([contents]).size,
      modified: disk.modified + 1,
    };
    return [disk.size, disk.modified];
  },
  pickFile: async () => null,
  pickSavePath: () => pickSavePathImpl(),
  pickFolder: async () => null,
  openInDefaultApp: async () => {},
  isDevBuild: false,
  isTauri: () => isTauriVal,
  supportsInAppUpdates: async () => supportsInAppUpdatesVal,
  readAppConfig: async () => null,
  writeAppConfig: async () => {},
  resetWindowState: async () => {},
  loadFile: async (path: string) => loadFileImpl(path),
}));

const { canFindInTab, DEFAULT_SETTINGS, DIRTY_UPDATE_ERROR, useStore } = await import(
  "./app-store"
);

function makeFile(path: string, overrides: Partial<LoadedFile> = {}): LoadedFile {
  return {
    path,
    name: path.split("/").pop() ?? path,
    content: "original",
    size: 8,
    extension: ".ts",
    viewerType: "code",
    language: "typescript",
    category: "code",
    ...overrides,
  };
}

function seedTab(tab: Tab) {
  useStore.setState({
    tabs: [tab],
    activeTabId: tab.id,
    changedFiles: new Set(),
    missingFiles: new Set(),
    pendingClose: null,
    fileError: null,
  });
}

describe("app-store save, close, and watcher invariants", () => {
  beforeEach(async () => {
    disk = { size: 0, modified: 0 };
    writeTextFileImpl = async () => {};
    pickSavePathImpl = async () => null;
    loadFileImpl = (path: string) => makeFile(path);
    startFileWatchImpl = async () => {};
    stopAllWatchesImpl = async () => {};
    readDirectoryImpl = async () => [];
    grantedScopes = [];
    isTauriVal = false;
    checkImpl = async () => null;
    relaunchImpl = async () => {};
    useStore.setState({
      tabs: [],
      activeTabId: null,
      changedFiles: new Set(),
      missingFiles: new Set(),
      pendingClose: null,
      fileError: null,
      updateAvailable: null,
      updateProgress: null,
      updatePendingRestart: false,
      updateError: null,
    });
    // Reset module-level stagedUpdate handle
    isTauriVal = true;
    await useStore.getState().checkForUpdates();
    isTauriVal = false;
  });

  it("shares concurrent update checks", async () => {
    isTauriVal = true;
    const check = mock(async () => null);
    checkImpl = check;
    const { checkForUpdates } = useStore.getState();
    const first = checkForUpdates();
    expect(checkForUpdates()).toBe(first);
    await first;
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("refuses to save truncated or lossy files (no file loss)", async () => {
    let written = false;
    writeTextFileImpl = async () => {
      written = true;
    };

    seedTab({
      id: "D:/ws/bad.txt",
      file: makeFile("D:/ws/bad.txt", { lossy: true }),
      draft: "edited",
    });

    const ok = await useStore.getState().saveTab("D:/ws/bad.txt");
    expect(ok).toBe(false);
    expect(written).toBe(false);
    expect(useStore.getState().fileError).toMatchObject({ key: "saveLossy" });
    expect(useStore.getState().tabs[0].draft).toBe("edited");
  });

  it("blocks Save As for non-text tabs before prompting", async () => {
    const pick = mock(async () => "D:/copy");
    pickSavePathImpl = pick;
    for (const viewerType of ["image", "media", "unsupported"] as const) {
      seedTab({ id: "D:/source", file: makeFile("D:/source", { viewerType, content: "" }) });
      await useStore.getState().saveTabAs("D:/source");
      expect(useStore.getState().fileError).toBe("save_text_only");
    }
    expect(pick).not.toHaveBeenCalled();
  });

  it("keeps destination drafts intact even with different Windows path casing", async () => {
    const tabs = ["D:/a.txt", "D:/b.txt"].map((id) => ({ id, file: makeFile(id), draft: id }));
    useStore.setState({ tabs, activeTabId: tabs[0].id });
    pickSavePathImpl = async () => "D:\\B.txt";
    const write = mock(async () => {});
    writeTextFileImpl = write;
    await useStore.getState().saveTabAs(tabs[0].id);
    expect(write).not.toHaveBeenCalled();
    expect(useStore.getState().tabs).toEqual(tabs);
    expect(useStore.getState().fileError).toBe("save_target_open");
  });

  it("keeps original tab and draft intact when saveTabAs fails", async () => {
    pickSavePathImpl = async () => "D:\\ws\\copy.txt";
    writeTextFileImpl = async () => {
      throw new Error("permission denied");
    };

    seedTab({
      id: "D:/ws/orig.txt",
      file: makeFile("D:/ws/orig.txt"),
      draft: "edited",
    });

    await useStore.getState().saveTabAs("D:/ws/orig.txt");
    expect(useStore.getState().tabs[0].id).toBe("D:/ws/orig.txt");
    expect(useStore.getState().tabs[0].draft).toBe("edited");
    expect(useStore.getState().fileError).toMatchObject({
      key: "saveFailed",
      reason: expect.stringContaining("permission denied"),
    });
  });

  it("saves dirty tab, clears draft, and suppresses self-write watcher echoes", async () => {
    const saved: { path: string; contents: string }[] = [];
    writeTextFileImpl = async (path, contents) => {
      saved.push({ path, contents });
    };

    seedTab({
      id: "D:/ws/app.ts",
      file: makeFile("D:/ws/app.ts"),
      draft: "updated content",
    });

    const ok = await useStore.getState().saveTab("D:/ws/app.ts");
    expect(ok).toBe(true);
    expect(saved).toEqual([{ path: "D:/ws/app.ts", contents: "updated content" }]);
    expect(useStore.getState().tabs[0].draft).toBeUndefined();
    expect(useStore.getState().tabs[0].file.content).toBe("updated content");

    // Immediate watcher event (even with Windows backslashes) is suppressed
    useStore.getState().updateDraft("D:/ws/app.ts", "more edits");
    await useStore.getState().markFileChanged("D:\\ws\\app.ts");
    expect(useStore.getState().changedFiles.size).toBe(0);
    disk.modified++;
    await useStore.getState().markFileChanged("D:/ws/app.ts");
    expect(useStore.getState().changedFiles.has("D:/ws/app.ts")).toBe(true);
  });

  it("marks dirty tab as changed on external modification without overwriting draft", () => {
    seedTab({
      id: "D:/ws/dirty.ts",
      file: makeFile("D:/ws/dirty.ts"),
      draft: "unsaved work",
    });

    useStore.getState().markFileChanged("D:\\ws\\dirty.ts");
    expect(useStore.getState().changedFiles.has("D:/ws/dirty.ts")).toBe(true);
    expect(useStore.getState().tabs[0].draft).toBe("unsaved work");
  });

  it("aborts close when save fails during resolvePendingClose, and drops tab on discard", async () => {
    writeTextFileImpl = async () => {
      throw new Error("disk full");
    };

    seedTab({
      id: "D:/ws/note.md",
      file: makeFile("D:/ws/note.md"),
      draft: "unsaved",
    });

    useStore.getState().closeTab("D:/ws/note.md");
    expect(useStore.getState().pendingClose).toEqual({ tabIds: ["D:/ws/note.md"] });

    await useStore.getState().resolvePendingClose("save");
    expect(useStore.getState().tabs.length).toBe(1);
    expect(useStore.getState().tabs[0].draft).toBe("unsaved");
    expect(useStore.getState().fileError).toMatchObject({
      key: "saveFailed",
      reason: expect.stringContaining("disk full"),
    });

    useStore.getState().closeTab("D:/ws/note.md");
    await useStore.getState().resolvePendingClose("discard");
    expect(useStore.getState().tabs.length).toBe(0);
    expect(useStore.getState().activeTabId).toBeNull();
  });

  it("deep-merges settings and guards invalid or corrupt persisted entries", () => {
    const merge = useStore.persist.getOptions().merge!;
    const invalid = {
      settings: { theme: "neon", locale: "fr", codeTheme: "missing" },
    } as unknown as Parameters<typeof merge>[0];
    expect(merge(invalid, useStore.getState()).settings).toEqual(DEFAULT_SETTINGS);

    const corrupt = "not-an-object" as unknown as Parameters<typeof merge>[0];
    const mergedCorrupt = merge(corrupt, useStore.getState());
    expect(mergedCorrupt.settings).toEqual(DEFAULT_SETTINGS);

    const staleEphemeral = {
      settingsOpen: true,
      lastNotifiedVersion: "0.3.1",
      settings: { theme: "dark" },
    } as unknown as Parameters<typeof merge>[0];
    const mergedStale = merge(staleEphemeral, useStore.getState());
    expect(mergedStale.settingsOpen).toBe(false);
    expect(mergedStale.lastNotifiedVersion).toBe("0.3.1");
    expect(mergedStale.settings.theme).toBe("dark");

    const invalidNotified = {
      lastNotifiedVersion: 123,
      settings: { theme: "dark" },
    } as unknown as Parameters<typeof merge>[0];
    expect(merge(invalidNotified, useStore.getState()).lastNotifiedVersion).toBeNull();
  });

  it("marks updateUnsupported when in-app updates are unavailable", async () => {
    isTauriVal = true;
    supportsInAppUpdatesVal = false;
    useStore.setState({ updateAvailable: null, updateUnsupported: false });
    expect(await useStore.getState().checkForUpdates()).toBe(false);
    expect(useStore.getState().updateUnsupported).toBe(true);
    supportsInAppUpdatesVal = true;
  });

  it("downloads update in background without auto-installing, holds dirty tabs, then installs on manual click", async () => {
    isTauriVal = true;
    let checks = 0;
    let downloads = 0;
    let installs = 0;
    let relaunches = 0;

    checkImpl = async () => {
      checks++;
      return {
        available: true,
        version: "0.2.8",
        download: async (cb) => {
          downloads++;
          cb?.({ event: "Started", data: { contentLength: 100 } });
          cb?.({ event: "Progress", data: { chunkLength: 100 } });
          cb?.({ event: "Finished" });
        },
        install: async () => {
          installs++;
        },
        close: async () => {},
      };
    };
    relaunchImpl = async () => {
      relaunches++;
    };

    const found = await useStore.getState().checkForUpdates();
    expect(found).toBe(true);
    expect(checks).toBe(1);
    expect(useStore.getState().updateAvailable).toBe("0.2.8");

    // Background download stages the update without auto-installing even when clean
    await useStore.getState().downloadUpdate();
    expect(downloads).toBe(1);
    expect(installs).toBe(0);
    expect(relaunches).toBe(0);
    expect(useStore.getState().updatePendingRestart).toBe(true);
    expect(useStore.getState().updateProgress).toBeNull();

    // Dirty tab still blocks explicit manual install without re-downloading
    seedTab({
      id: "D:/ws/unsaved.md",
      file: makeFile("D:/ws/unsaved.md"),
      draft: "edited",
    });
    await useStore.getState().installUpdate();
    expect(downloads).toBe(1);
    expect(installs).toBe(0);
    expect(useStore.getState().updateError).toBe(DIRTY_UPDATE_ERROR);

    // Once saved, explicit click installs staged update and relaunches without re-downloading
    await useStore.getState().saveTab("D:/ws/unsaved.md");
    await useStore.getState().installUpdate();
    expect(downloads).toBe(1);
    expect(installs).toBe(1);
    expect(relaunches).toBe(1);
  });

  it("deduplicates concurrent downloadUpdate and installUpdate calls", async () => {
    isTauriVal = true;
    let downloads = 0;
    let installs = 0;
    let releaseDownload!: () => void;

    checkImpl = async () => ({
      available: true,
      version: "0.2.8",
      download: async () => {
        downloads++;
        await new Promise<void>((resolve) => {
          releaseDownload = resolve;
        });
      },
      install: async () => {
        installs++;
      },
      close: async () => {},
    });

    const p1 = useStore.getState().downloadUpdate();
    const p2 = useStore.getState().installUpdate();
    await new Promise((r) => setTimeout(r, 10));
    releaseDownload();
    await Promise.all([p1, p2]);

    expect(downloads).toBe(1);
    expect(installs).toBe(0);
    expect(useStore.getState().updatePendingRestart).toBe(true);
  });

  it("initializes previewMode undefined for html/svg and respects markdownDefaultMode for markdown", async () => {
    loadFileImpl = (path: string) => {
      if (path.endsWith(".html")) return makeFile(path, { viewerType: "html", category: "html" });
      if (path.endsWith(".svg")) return makeFile(path, { viewerType: "svg", category: "svg" });
      if (path.endsWith(".md")) {
        return makeFile(path, {
          viewerType: "markdown",
          category: "document",
          language: "markdown",
        });
      }
      return makeFile(path);
    };

    await useStore.getState().openFile("D:/ws/index.html", { recordRecent: false });
    await useStore.getState().openFile("D:/ws/icon.svg", { recordRecent: false });
    await useStore.getState().openFile("D:/ws/readme.md", { recordRecent: false });

    const tabs = useStore.getState().tabs;
    expect(tabs.find((t) => t.id === "D:/ws/index.html")?.previewMode).toBeUndefined();
    expect(tabs.find((t) => t.id === "D:/ws/icon.svg")?.previewMode).toBeUndefined();
    expect(tabs.find((t) => t.id === "D:/ws/readme.md")?.previewMode).toBe(true);
  });

  it("refreshes viewerType and clears stale flags on saveTabAs extension change", async () => {
    pickSavePathImpl = async () => "D:/ws/notes.md";
    seedTab({
      id: "D:/ws/notes.txt",
      file: makeFile("D:/ws/notes.txt"),
      draft: "# Title",
    });
    useStore.getState().markFileChanged("D:/ws/notes.txt");

    await useStore.getState().saveTabAs("D:/ws/notes.txt");
    const savedTab = useStore.getState().tabs[0];
    expect(grantedScopes).toContainEqual(["D:/ws", true, false]);
    expect(savedTab.id).toBe("D:/ws/notes.md");
    expect(savedTab.file.viewerType).toBe("markdown");
    expect(savedTab.previewMode).toBe(true);
    expect(useStore.getState().changedFiles.has("D:/ws/notes.txt")).toBe(false);
  });

  it("closeOtherTabs drops clean siblings after resolving dirty confirmation", async () => {
    useStore.setState({
      tabs: [
        { id: "D:/ws/a.ts", file: makeFile("D:/ws/a.ts") },
        { id: "D:/ws/b.ts", file: makeFile("D:/ws/b.ts") },
        {
          id: "D:/ws/c.ts",
          file: makeFile("D:/ws/c.ts", { content: "orig" }),
          draft: "dirty",
        },
      ],
      activeTabId: "D:/ws/a.ts",
    });

    useStore.getState().closeOtherTabs("D:/ws/a.ts");
    expect(useStore.getState().pendingClose?.tabIds).toEqual(["D:/ws/c.ts"]);
    await useStore.getState().resolvePendingClose("discard");
    expect(useStore.getState().tabs.map((t) => t.id)).toEqual(["D:/ws/a.ts"]);
  });

  it("preserves concurrent edits made while saveTab awaits and clears stale watcher flags", async () => {
    let resolveWrite!: () => void;
    writeTextFileImpl = async () => {
      await new Promise<void>((r) => {
        resolveWrite = r;
      });
    };
    seedTab({
      id: "D:/ws/concurrent.ts",
      file: makeFile("D:/ws/concurrent.ts", { content: "v1" }),
      draft: "v2",
    });
    await useStore.getState().markFileChanged("D:/ws/concurrent.ts");

    const saving = useStore.getState().saveTab("D:/ws/concurrent.ts");
    useStore.getState().pendingOverwrite?.resolve(true);
    await Promise.resolve();
    useStore.getState().updateDraft("D:/ws/concurrent.ts", "v3");
    resolveWrite();
    expect(await saving).toBe(true);

    const updated = useStore.getState().tabs[0];
    expect(updated.file.content).toBe("v2");
    expect(updated.draft).toBe("v3");
    expect(useStore.getState().changedFiles.size).toBe(0);
  });

  it("aborts close on overwrite cancellation, saves only after confirmation", async () => {
    const id = "D:/ws/external.txt";
    seedTab({ id, file: makeFile(id), draft: "mine" });
    const write = mock(async () => {});
    writeTextFileImpl = write;
    const s = useStore.getState();
    await s.markFileChanged(id);
    s.closeTab(id);
    const closing = s.resolvePendingClose("save");
    expect(useStore.getState().pendingOverwrite?.path).toBe(id);
    useStore.getState().pendingOverwrite?.resolve(false);
    await closing;
    expect(write).not.toHaveBeenCalled();
    expect(useStore.getState().tabs[0]?.draft).toBe("mine");
    const retry = s.saveTab(id);
    useStore.getState().pendingOverwrite?.resolve(true);
    expect(await retry).toBe(true);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("checks the disk version even before the watcher fires", async () => {
    const id = "D:/stale.txt";
    seedTab({ id, file: makeFile(id, { modified: 1 }), draft: "mine" });
    const saving = useStore.getState().saveTab(id);
    await Promise.resolve();
    expect(useStore.getState().pendingOverwrite?.path).toBe(id);
    useStore.getState().pendingOverwrite?.resolve(false);
    expect(await saving).toBe(false);
    expect(useStore.getState().changedFiles.has(id)).toBe(true);
  });

  it("cancels app exit when a same-path Save conflicts", async () => {
    const id = "D:/exit.txt";
    seedTab({ id, file: makeFile(id), draft: "unsaved" });
    const s = useStore.getState();
    await s.markFileChanged(id);
    await s.requestAppExit();
    const closing = s.resolvePendingClose("save");
    expect(useStore.getState().pendingOverwrite?.path).toBe(id);
    useStore.getState().pendingOverwrite?.resolve(false);
    await closing;
    expect(useStore.getState().tabs[0]?.draft).toBe("unsaved");
    expect(disk.size).toBe(0);
  });

  it("serializes writes per file and saves the latest draft", async () => {
    const id = "D:/serial.txt";
    seedTab({ id, file: makeFile(id), draft: "one" });
    const writes: string[] = [];
    let release!: () => void;
    writeTextFileImpl = async (_, contents) => {
      writes.push(contents);
      if (contents === "one")
        await new Promise<void>((resolve) => {
          release = resolve;
        });
    };
    const s = useStore.getState();
    const first = s.saveTab(id);
    s.updateDraft(id, "two");
    const second = s.saveTab(id);
    expect(writes).toEqual(["one"]);
    release();
    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(writes).toEqual(["one", "two"]);
    expect(useStore.getState().tabs[0]?.file.content).toBe("two");
  });

  it("keeps a tab open if a new draft arrives while saving on close", async () => {
    const id = "D:/ws/close.txt";
    seedTab({ id, file: makeFile(id, { encoding: "utf16le" }), draft: "ABC" });
    writeTextFileImpl = async () => useStore.getState().updateDraft(id, "ABCD");
    useStore.getState().closeTab(id);
    await useStore.getState().resolvePendingClose("save");
    expect(useStore.getState().tabs[0]?.draft).toBe("ABCD");
    expect(useStore.getState().tabs[0]?.file.size).toBe(8);
  });

  it("deduplicates concurrent openFile calls for the same path", async () => {
    await Promise.all([
      useStore.getState().openFile("D:/ws/same.ts", { recordRecent: false }),
      useStore.getState().openFile("D:/ws/same.ts", { recordRecent: false }),
    ]);
    expect(useStore.getState().tabs.length).toBe(1);
  });

  it("clears stale changedFiles and missingFiles when tabs close or reopen", async () => {
    seedTab({ id: "D:/ws/stale.ts", file: makeFile("D:/ws/stale.ts") });
    useStore.setState({
      changedFiles: new Set(["D:/ws/stale.ts"]),
      missingFiles: new Set(["D:/ws/stale.ts"]),
    });

    useStore.getState().closeTab("D:/ws/stale.ts");
    expect(useStore.getState().changedFiles.size).toBe(0);
    expect(useStore.getState().missingFiles.size).toBe(0);

    // Reopening also clears any lingering flags matching the file path.
    useStore.setState({
      changedFiles: new Set(["D:/ws/reopen.ts"]),
      missingFiles: new Set(["D:/ws/reopen.ts"]),
    });
    await useStore.getState().openFile("D:/ws/reopen.ts", { recordRecent: false });
    expect(useStore.getState().changedFiles.has("D:/ws/reopen.ts")).toBe(false);
    expect(useStore.getState().missingFiles.has("D:/ws/reopen.ts")).toBe(false);
  });

  it("serializes openFolder watcher teardown/setup and ignores stale folder loads", async () => {
    const events: string[] = [];
    let releaseFirstRead!: () => void;
    readDirectoryImpl = (path: string) => {
      if (path === "D:/ws/first") {
        return new Promise<[]>((resolve) => {
          releaseFirstRead = () => resolve([]);
        });
      }
      return Promise.resolve([]);
    };
    stopAllWatchesImpl = async () => {
      events.push("stopAll");
    };
    startFileWatchImpl = async (path: string) => {
      events.push(`start:${path}`);
    };

    const first = useStore.getState().openFolder("D:/ws/first", { recordRecent: false });
    const second = useStore.getState().openFolder("D:/ws/second", { recordRecent: false });
    await second;
    releaseFirstRead();
    await first;
    // Allow queued watcher microtasks to settle.
    await new Promise((r) => setTimeout(r, 10));

    expect(useStore.getState().workspace.rootPath).toBe("D:/ws/second");
    expect(events).toEqual(["stopAll", "start:D:/ws/second"]);
  });

  it("opens markdown files with their directory in asset scope for relative images", async () => {
    loadFileImpl = (path: string) => makeFile(path, { extension: ".md", viewerType: "markdown" });
    await useStore.getState().openFile("D:/docs/readme.md");
    expect(grantedScopes).toEqual([
      ["D:/docs/readme.md", false, false],
      ["D:/docs", true, false],
    ]);
  });

  it("background opens add tabs without stealing the active tab", async () => {
    await useStore.getState().openFile("D:/ws/first.ts");
    await useStore.getState().openFile("D:/ws/second.ts", { background: true });
    expect(useStore.getState().tabs.map((t) => t.id)).toEqual([
      "D:/ws/first.ts",
      "D:/ws/second.ts",
    ]);
    expect(useStore.getState().activeTabId).toBe("D:/ws/first.ts");

    // With nothing active there is nothing to protect; it still becomes active.
    useStore.setState({ tabs: [], activeTabId: null });
    await useStore.getState().openFile("D:/ws/only.ts", { background: true });
    expect(useStore.getState().activeTabId).toBe("D:/ws/only.ts");
  });

  it("re-arms the file watch after saving (rename-replace gives the file a new inode)", async () => {
    const watches: string[] = [];
    startFileWatchImpl = async (path: string) => {
      watches.push(path);
    };
    seedTab({ id: "D:/ws/dirty.ts", file: makeFile("D:/ws/dirty.ts"), draft: "changed" });
    expect(await useStore.getState().saveTab("D:/ws/dirty.ts")).toBe(true);
    await new Promise((r) => setTimeout(r, 10));
    expect(watches).toEqual(["D:/ws/dirty.ts"]);
  });

  it("preserves session fields in persisted JSON until sessionRestored is true", () => {
    useStore.setState({
      tabs: [],
      activeTabId: null,
      workspace: { rootPath: null, rootName: null, tree: [], loading: false, treeVersion: 0 },
      sessionRestored: false,
      sessionRootPath: "D:/ws/saved",
      sessionTabs: ["D:/ws/saved/a.md"],
      sessionActive: "D:/ws/saved/a.md",
    });

    const beforeRestore = JSON.parse(localStorage.getItem("lightread-store") ?? "{}");
    expect(beforeRestore.state.sessionRootPath).toBe("D:/ws/saved");
    expect(beforeRestore.state.sessionTabs).toEqual(["D:/ws/saved/a.md"]);
    expect(beforeRestore.state.sessionActive).toBe("D:/ws/saved/a.md");

    useStore.setState({ sessionRestored: true });
    const afterRestore = JSON.parse(localStorage.getItem("lightread-store") ?? "{}");
    expect(afterRestore.state.sessionRootPath).toBeNull();
    expect(afterRestore.state.sessionTabs).toEqual([]);
  });

  it("canFindInTab disables FindBar on preview/table/media tabs and enables it on source/text/code", () => {
    expect(canFindInTab(undefined)).toBe(false);
    expect(canFindInTab({ id: "a", file: makeFile("a.txt", { viewerType: "text" }) })).toBe(true);
    expect(canFindInTab({ id: "b", file: makeFile("b.ts", { viewerType: "code" }) })).toBe(true);
    expect(
      canFindInTab({
        id: "c",
        file: makeFile("c.md", { viewerType: "markdown" }),
        previewMode: true,
      }),
    ).toBe(false);
    expect(
      canFindInTab({
        id: "c",
        file: makeFile("c.md", { viewerType: "markdown" }),
        previewMode: false,
      }),
    ).toBe(true);
    expect(canFindInTab({ id: "d", file: makeFile("d.html", { viewerType: "html" }) })).toBe(false);
    expect(
      canFindInTab({
        id: "d",
        file: makeFile("d.html", { viewerType: "html" }),
        previewMode: false,
      }),
    ).toBe(true);
    expect(canFindInTab({ id: "e", file: makeFile("e.csv", { viewerType: "csv" }) })).toBe(false);
    expect(
      canFindInTab({ id: "e", file: makeFile("e.csv", { viewerType: "csv" }), previewMode: false }),
    ).toBe(true);
    expect(canFindInTab({ id: "f", file: makeFile("f.png", { viewerType: "image" }) })).toBe(false);
  });
});
