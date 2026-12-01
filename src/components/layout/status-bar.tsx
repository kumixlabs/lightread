import { useMemo } from "react";
import { AlertCircle, ArrowUpCircle, Loader2, Monitor, Moon, Sun } from "lucide-react";

import { cn, formatBytes, relativePath } from "@/lib/utils";
import { useStore } from "@/stores/app-store";
import type { Theme } from "@/types";

const THEME_CYCLE: Theme[] = ["light", "dark", "system"];
const THEME_ICON: Record<Theme, typeof Sun> = {
  light: Sun,
  dark: Moon,
  system: Monitor,
};

export function StatusBar() {
  const tabs = useStore((s) => s.tabs);
  const activeTabId = useStore((s) => s.activeTabId);
  const rootPath = useStore((s) => s.workspace.rootPath);
  const changedFiles = useStore((s) => s.changedFiles);
  const cursor = useStore((s) => s.cursor);
  const theme = useStore((s) => s.settings.theme);
  const updateSettings = useStore((s) => s.updateSettings);
  const updateAvailable = useStore((s) => s.updateAvailable);
  const updateProgress = useStore((s) => s.updateProgress);
  const updatePendingRestart = useStore((s) => s.updatePendingRestart);
  const updateError = useStore((s) => s.updateError);

  const activeTab = tabs.find((t) => t.id === activeTabId);
  const file = activeTab?.file;
  const content = activeTab ? (activeTab.draft ?? activeTab.file.content) : "";

  // Skip per-keystroke full scans on huge content — they freeze the UI.
  const stats = useMemo(() => {
    if (!content) return { lines: 0, words: 0, big: false };
    if (content.length > 1_000_000) return { lines: 0, words: 0, big: true };
    return {
      lines: content.split("\n").length,
      words: content.match(/\S+/g)?.length ?? 0,
      big: false,
    };
  }, [content]);

  const cycleTheme = () => {
    const next = THEME_CYCLE[(THEME_CYCLE.indexOf(theme) + 1) % THEME_CYCLE.length];
    updateSettings({ theme: next });
  };

  const ThemeIcon = THEME_ICON[theme];

  // Rendered in both bar variants (with/without an active tab) so update
  // notifications stay visible on the welcome screen.
  const UpdateBadge = updateAvailable && (
    <button
      onClick={() => void useStore.getState().installUpdate()}
      disabled={!!updateProgress}
      className={cn(
        "flex shrink-0 items-center gap-1.5 rounded px-1.5 py-0.5 transition-colors",
        updateError ? "text-destructive hover:bg-accent" : "text-primary hover:bg-accent",
      )}
      title={
        updateProgress
          ? `Downloading version ${updateAvailable}…`
          : updatePendingRestart
            ? `Version ${updateAvailable} downloaded — click to install and restart`
            : updateError
              ? updateError
              : `Version ${updateAvailable} available — click to install`
      }
    >
      {updateProgress ? (
        <>
          <Loader2 className="size-3.5 animate-spin" />
          <span className="shrink-0 tabular-nums">
            {formatBytes(updateProgress.received)}
            {updateProgress.total ? ` / ${formatBytes(updateProgress.total)}` : ""}
          </span>
        </>
      ) : updatePendingRestart ? (
        <>
          <ArrowUpCircle className="size-3.5" />
          Restart to update
        </>
      ) : updateError ? (
        <>
          <AlertCircle className="size-3.5" />
          Update failed — click to retry
        </>
      ) : (
        <>
          <ArrowUpCircle className="size-3.5" />v{updateAvailable}
        </>
      )}
    </button>
  );

  const ThemeBtn = (
    <button
      onClick={cycleTheme}
      className="hover:bg-accent flex items-center gap-1.5 rounded px-1.5 py-0.5 transition-colors"
      title={`Theme: ${theme}`}
    >
      <ThemeIcon className="size-3.5" />
      <span className="capitalize">{theme}</span>
    </button>
  );

  if (!activeTab) {
    return (
      <div className="border-border bg-muted/30 text-muted-foreground flex h-7 items-center justify-end gap-2 border-t px-3 text-[11px]">
        {UpdateBadge}
        {ThemeBtn}
      </div>
    );
  }

  if (!file) return null;

  const filePath = rootPath ? relativePath(file.path, rootPath) : file.name;
  const isChanged = changedFiles.has(file.path);

  return (
    <div className="border-border bg-muted/30 text-muted-foreground flex h-7 items-center gap-3 overflow-hidden border-t px-3 text-[11px]">
      {isChanged && (
        <span className="flex shrink-0 items-center gap-1 rounded bg-yellow-500/15 px-1.5 py-0.5 text-yellow-600 dark:text-yellow-500">
          <AlertCircle className="size-3" />
          Changed
        </span>
      )}
      <span className="truncate">{filePath}</span>
      <div className="flex-1" />
      {file.language && (
        <span className="text-foreground/70 shrink-0 font-medium">{file.language}</span>
      )}
      {stats.lines > 0 && (
        <span className="shrink-0 tabular-nums">{stats.lines.toLocaleString()} lines</span>
      )}
      {stats.big && <span className="shrink-0 tabular-nums">1M+ chars</span>}
      {(file.viewerType === "text" || file.viewerType === "markdown") && (
        <>
          <span className="shrink-0 tabular-nums">
            {stats.big
              ? `${Math.round(content.length / 1000).toLocaleString()}k chars`
              : `${stats.words.toLocaleString()} words, ${content.length.toLocaleString()} chars`}
          </span>
          <span className="shrink-0 tabular-nums">
            Ln {cursor.line}, Col {cursor.col}
          </span>
          <span className="shrink-0 tabular-nums">{file.lossy ? "UTF-8 (lossy)" : "UTF-8"}</span>
        </>
      )}
      <span className="shrink-0 tabular-nums">{formatBytes(file.size)}</span>
      <div className="bg-border h-3 w-px" />
      {UpdateBadge}
      {ThemeBtn}
    </div>
  );
}
