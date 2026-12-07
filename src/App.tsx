import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { FileUp, FolderDown } from "lucide-react";
import { useTranslations } from "use-intl";

import { ToastContainer, toastSuccess } from "@kumix/ui/custom/toast";
import { SoundProvider } from "@kumix/ui/lib/sound";
import { TooltipProvider } from "@kumix/ui/motion/tooltip";
import { AppShell } from "@/components/layout/app-shell";
import { useFileWatcher } from "@/hooks/use-file-watcher";
import { useKeyboardShortcuts } from "@/hooks/use-keyboard-shortcuts";
import { useTheme } from "@/hooks/use-theme";
import {
  getCliArgs,
  getFileMetadata,
  isTauri,
  pickFile,
  pickFolder,
  readAppConfig,
  supportsInAppUpdates,
} from "@/lib/tauri-api";
import { sanitizeSettings, toPosix, useStore } from "@/stores/app-store";

export default function App() {
  useTheme();
  useKeyboardShortcuts();
  useFileWatcher();

  const t = useTranslations("App");
  const updaterT = useTranslations("Updater");
  const [isDragOver, setIsDragOver] = useState(false);
  const [configHydrated, setConfigHydrated] = useState(!isTauri());
  const openFile = useStore((s) => s.openFile);
  const openFolder = useStore((s) => s.openFolder);

  const handleOpenFile = useCallback(async () => {
    const path = await pickFile();
    if (path) await openFile(path);
  }, [openFile]);

  const handleOpenFolder = useCallback(async () => {
    const path = await pickFolder();
    if (path) await openFolder(path);
  }, [openFolder]);

  useEffect(() => {
    window.__lightread = {
      openFile: handleOpenFile,
      openFolder: handleOpenFolder,
    };
  }, [handleOpenFile, handleOpenFolder]);

  // Restore last session's workspace folder + tabs (or open path from CLI arg)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      // 0. Synchronize store from OS config file if available (survives webview cache wipes)
      if (isTauri()) {
        try {
          const disk = await readAppConfig();
          if (disk && !cancelled) {
            const parsed = JSON.parse(disk);
            const diskState = parsed?.state;
            if (diskState && typeof diskState === "object") {
              useStore.setState((current) => {
                const currentRecents = current.recents;
                const seen = new Set(currentRecents.map((r) => toPosix(r.path)));
                const mergedRecents = [...currentRecents];
                if (Array.isArray(diskState.recents)) {
                  for (const r of diskState.recents) {
                    if (!r || typeof r.path !== "string") continue;
                    const norm = toPosix(r.path);
                    if (!seen.has(norm)) {
                      seen.add(norm);
                      mergedRecents.push({ ...r, path: norm });
                    }
                  }
                }
                return {
                  recents: mergedRecents.sort((a, b) => (b.openedAt ?? 0) - (a.openedAt ?? 0)),
                  settings: sanitizeSettings(diskState.settings, current.settings),
                  lastNotifiedVersion:
                    current.lastNotifiedVersion ??
                    (typeof diskState.lastNotifiedVersion === "string"
                      ? diskState.lastNotifiedVersion
                      : null),
                  sessionRootPath:
                    current.sessionRootPath ??
                    (typeof diskState.sessionRootPath === "string"
                      ? toPosix(diskState.sessionRootPath)
                      : null),
                  sessionTabs:
                    current.sessionTabs.length > 0
                      ? current.sessionTabs
                      : Array.isArray(diskState.sessionTabs)
                        ? diskState.sessionTabs
                            .filter((t: unknown): t is string => typeof t === "string")
                            .map(toPosix)
                        : [],
                  sessionActive:
                    current.sessionActive ??
                    (typeof diskState.sessionActive === "string"
                      ? toPosix(diskState.sessionActive)
                      : null),
                };
              });
            }
          }
        } catch (e) {
          console.warn("[lightread] failed to sync disk config on startup:", e);
        } finally {
          if (!cancelled) setConfigHydrated(true);
        }

        // Silent update check once per launch on supported packaged builds;
        // auto-downloads in the background and waits for a manual user click on
        // "Restart to update" before installing.
        if (!import.meta.env.DEV && !cancelled) {
          void supportsInAppUpdates()
            .then((supported) =>
              supported && !cancelled ? useStore.getState().checkForUpdates() : false,
            )
            .then((available) =>
              available && !cancelled ? useStore.getState().downloadUpdate() : undefined,
            )
            .catch(() => {});
        }
      }

      if (cancelled) return;
      const s = useStore.getState();
      // 1. Check if launched with a file/folder arg ("Open with LightRead" cold start)
      try {
        const args = await getCliArgs();
        const targetPath = args.find((a) => !a.startsWith("-"));
        if (targetPath) {
          const meta = await getFileMetadata(targetPath).catch(() => null);
          if (meta) {
            if (meta.is_dir) {
              await s.openFolder(targetPath);
            } else {
              await s.openFile(targetPath);
            }
            useStore.setState({ fileError: null });
            return;
          }
        }
      } catch {
        // ignore cli arg parsing errors, fallback to session restore
      }

      if (cancelled || s.tabs.length > 0) return;

      if (s.sessionRootPath)
        await s.openFolder(s.sessionRootPath, { recordRecent: false }).catch(() => {});
      if (cancelled) return;
      for (const p of s.sessionTabs) {
        if (cancelled) return;
        await s.openFile(p, { recordRecent: false }).catch(() => {});
      }
      if (cancelled) return;
      if (s.sessionActive && useStore.getState().tabs.some((t) => t.id === s.sessionActive)) {
        useStore.setState({ activeTabId: s.sessionActive });
      }
      useStore.setState({ fileError: null, sessionRestored: true });
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // "Open with LightRead" from Explorer: second instance forwards here.
  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    listen<string[]>("single-instance", async (e) => {
      // argv from second instance includes binary path at index 0, so skip argv[0]
      const args = e.payload.slice(1);
      const targetPath = args.find((a) => !a.startsWith("-"));
      if (!targetPath) return;
      const meta = await getFileMetadata(targetPath).catch(() => null);
      if (meta?.is_dir) {
        useStore.getState().openFolder(targetPath);
      } else if (meta) {
        useStore.getState().openFile(targetPath);
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  // macOS: Finder "Open with LightRead" while running (single-instance plugin
  // is Windows/Linux only — Rust forwards the file URLs as mac-open events).
  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    listen<string[]>("mac-open", async (e) => {
      for (const p of e.payload) {
        const meta = await getFileMetadata(p).catch(() => null);
        if (meta?.is_dir) {
          await useStore.getState().openFolder(p);
        } else if (meta) {
          await useStore.getState().openFile(p);
        }
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  // Intercept window close: prompt for unsaved tabs before exit.
  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;

    getCurrentWindow()
      .onCloseRequested((event) => {
        event.preventDefault();
        useStore.getState().requestAppExit();
      })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  // Native Tauri v2 window drag-and-drop listener for external files/folders.
  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;

    getCurrentWindow()
      .onDragDropEvent(async (event) => {
        const payload = event.payload;
        if (payload.type === "enter") {
          setIsDragOver(true);
        } else if (payload.type === "leave") {
          setIsDragOver(false);
        } else if (payload.type === "drop") {
          setIsDragOver(false);
          for (const p of payload.paths) {
            try {
              const meta = await getFileMetadata(p);
              if (meta.is_dir) {
                await openFolder(p);
              } else {
                await openFile(p);
              }
            } catch {
              await openFile(p);
            }
          }
        }
      })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [openFile, openFolder]);

  // Show a one-time confirmation toast after restarting into a newly installed version,
  // waiting until OS config hydration completes so disk `lastNotifiedVersion` isn't raced.
  useEffect(() => {
    if (!isTauri() || !configHydrated) return;
    let active = true;
    const frame = requestAnimationFrame(() => {
      if (!active) return;
      const state = useStore.getState();
      const previous = state.lastNotifiedVersion;
      if (previous === __APP_VERSION__) return;
      if (previous === null) {
        state.setLastNotifiedVersion(__APP_VERSION__);
        return;
      }
      const shown = toastSuccess({
        id: "updater-updated",
        message: updaterT("updated", { version: __APP_VERSION__ }),
        duration: 6000,
      });
      if (shown) state.setLastNotifiedVersion(__APP_VERSION__);
    });
    return () => {
      active = false;
      cancelAnimationFrame(frame);
    };
  }, [configHydrated, updaterT]);

  // Suppress WebView's browser context menu (Reload/Save As/Inspect) in packaged
  // production builds while keeping dev tools available and native Copy/Paste
  // working inside editable fields or selected text.
  useEffect(() => {
    if (import.meta.env.DEV || !isTauri()) return;
    const onContextMenu = (event: MouseEvent) => {
      if (event.defaultPrevented) return;
      const target =
        event.target instanceof HTMLElement
          ? event.target
          : event.target instanceof Node
            ? event.target.parentElement
            : null;
      if (
        target?.isContentEditable ||
        target?.closest(
          'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="button"]):not([type="submit"]):not([type="reset"]), textarea',
        ) ||
        window.getSelection()?.toString().trim()
      ) {
        return;
      }
      event.preventDefault();
    };
    window.addEventListener("contextmenu", onContextMenu);
    return () => window.removeEventListener("contextmenu", onContextMenu);
  }, []);

  return (
    <SoundProvider>
      <TooltipProvider delay={300}>
        <div className="relative h-full w-full overflow-hidden">
          <AppShell />
          {isDragOver && (
            <div className="fade-in-0 animate-in border-primary bg-background/85 pointer-events-none absolute inset-0 z-50 flex flex-col items-center justify-center gap-3 border-2 border-dashed backdrop-blur-sm duration-150">
              <div className="text-primary flex items-center gap-3">
                <FolderDown className="size-10 stroke-[1.5]" />
                <FileUp className="size-10 stroke-[1.5]" />
              </div>
              <div className="text-center">
                <p className="text-foreground text-base font-semibold">{t("dropHere")}</p>
                <p className="text-muted-foreground text-xs">{t("dropHint")}</p>
              </div>
            </div>
          )}
        </div>
        <ToastContainer position="bottom-right" />
      </TooltipProvider>
    </SoundProvider>
  );
}
