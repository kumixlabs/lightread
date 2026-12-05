import { useEffect } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";

import { isTauri, pickFile, pickFolder } from "@/lib/tauri-api";
import { DEFAULT_SETTINGS, useStore } from "@/stores/app-store";

export function useKeyboardShortcuts() {
  useEffect(() => {
    // Escape closes the topmost dialog (browser dev included — no Tauri APIs).
    const closeTopDialog = () => {
      const s = useStore.getState();
      if (s.settingsOpen) {
        s.setSettingsOpen(false);
        return;
      }
      if (s.pendingClose) return; // dialog handles its own keys
      if (s.projectSearchOpen) {
        s.setProjectSearchOpen(false);
        return;
      }
      if (s.quickOpenOpen) {
        s.setQuickOpenOpen(false);
        return;
      }
      if (s.recentOpen) {
        s.setRecentOpen(false);
        return;
      }
      if (s.findOpen) {
        s.setFindOpen(false);
      }
    };

    const prodDesktop = isTauri() && !import.meta.env.DEV;
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      const s = useStore.getState();
      const ctrl = e.ctrlKey || e.metaKey;
      const shift = e.shiftKey;
      const key = e.key.toLowerCase(); // CapsLock/layout must not break letters

      if (
        prodDesktop &&
        (e.key === "F3" ||
          e.key === "F5" ||
          e.key === "F12" ||
          (ctrl && !e.altKey && (key === "g" || key === "u")) ||
          (ctrl && shift && !e.altKey && (key === "i" || key === "j")))
      ) {
        e.preventDefault();
        return;
      }

      // Dialog inputs own their keystrokes — don't steal open/find shortcuts
      // while a modal (quick open, settings, project search, open recent) has focus.
      const inModal =
        s.quickOpenOpen ||
        s.settingsOpen ||
        s.projectSearchOpen ||
        s.recentOpen ||
        Boolean(
          document.querySelector(
            '[role="dialog"][aria-modal="true"]:not([data-closed]), [role="alertdialog"]:not([data-closed])',
          ),
        );

      if (ctrl && shift && key === "o" && !inModal) {
        e.preventDefault();
        pickFolder().then((p) => {
          if (p) s.openFolder(p);
        });
        return;
      }
      if (ctrl && !shift && key === "o" && !inModal) {
        e.preventDefault();
        pickFile().then((p) => {
          if (p) s.openFile(p);
        });
        return;
      }
      if (ctrl && !shift && key === "s" && !inModal) {
        e.preventDefault();
        s.saveActiveTab();
        return;
      }
      if (ctrl && shift && key === "s" && !inModal) {
        if (s.activeTabId) {
          e.preventDefault();
          s.saveTabAs(s.activeTabId);
        }
        return;
      }
      if (ctrl && shift && key === "v" && !inModal) {
        const tab = s.tabs.find((t) => t.id === s.activeTabId);
        if (tab?.file.viewerType === "markdown") {
          e.preventDefault();
          s.setPreviewMode(tab.id, !tab.previewMode);
        }
        return;
      }
      if (ctrl && !shift && key === "p" && !inModal) {
        e.preventDefault();
        s.setQuickOpenOpen(true);
        return;
      }
      if (ctrl && !shift && key === "r" && !inModal) {
        e.preventDefault();
        s.setRecentOpen(!s.recentOpen);
        return;
      }
      if (ctrl && !shift && key === "f" && !inModal) {
        if (s.activeTabId) {
          e.preventDefault();
          s.setFindOpen(true);
          window.dispatchEvent(new CustomEvent("lightread:focus-find"));
        } else if (prodDesktop) {
          e.preventDefault();
        }
        return;
      }
      if (ctrl && !shift && key === "h" && !inModal) {
        if (s.activeTabId) {
          e.preventDefault();
          s.setFindOpen(true, true);
          window.dispatchEvent(new CustomEvent("lightread:focus-find"));
        } else if (prodDesktop) {
          e.preventDefault();
        }
        return;
      }
      if (ctrl && shift && key === "f" && !inModal) {
        e.preventDefault();
        s.setProjectSearchOpen(true);
        return;
      }
      if (ctrl && !shift && key === "w" && !inModal) {
        e.preventDefault();
        if (s.activeTabId) s.closeTab(s.activeTabId);
        return;
      }
      if (ctrl && (e.code === "Tab" || e.key === "Tab") && !inModal) {
        e.preventDefault();
        if (shift) s.prevTab();
        else s.nextTab();
        return;
      }
      if (ctrl && (e.key === "=" || e.key === "+" || e.key === "-" || e.key === "0") && !inModal) {
        e.preventDefault();
        const { fontSize } = s.settings;
        const next =
          e.key === "0"
            ? DEFAULT_SETTINGS.fontSize
            : Math.min(28, Math.max(10, fontSize + (e.key === "-" ? -1 : 1)));
        if (next !== fontSize) {
          s.updateSettings({ fontSize: next });
        }
        return;
      }
      if (ctrl && key === "b" && !inModal) {
        e.preventDefault();
        s.toggleSidebar();
        return;
      }
      if (ctrl && !e.altKey && !shift && e.key === "," && !inModal) {
        e.preventDefault();
        s.setSettingsOpen(true);
        return;
      }
      if (e.key === "F11") {
        if (!isTauri()) return; // browser dev: F11 = native browser fullscreen
        e.preventDefault();
        const win = getCurrentWindow();
        win.isFullscreen().then((fs) => win.setFullscreen(!fs));
        return;
      }
      if (e.key === "Escape") {
        // When a modal dialog is open, let its own Escape handler dismiss it
        // without also closing FindBar or exiting fullscreen underneath.
        if (inModal) return;
        // Fullscreen first: Esc returns to windowed and consumes the key —
        // FindBar must not also close underneath the un-fullscreen animation.
        if (isTauri()) {
          const win = getCurrentWindow();
          win.isFullscreen().then((fs) => {
            if (fs) win.setFullscreen(false);
            else closeTopDialog();
          });
        } else {
          closeTopDialog();
        }
        return;
      }
      if (
        prodDesktop &&
        ctrl &&
        !e.altKey &&
        (key === "r" ||
          key === "s" ||
          key === "p" ||
          key === "o" ||
          key === "f" ||
          key === "h" ||
          key === "w")
      ) {
        e.preventDefault();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
}
