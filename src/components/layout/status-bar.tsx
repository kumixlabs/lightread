import { useMemo } from "react";
import { AlertCircle, ArrowUpCircle, Loader2, Monitor, Moon, Sun } from "lucide-react";
import { useTranslations } from "use-intl";

import { cn, formatBytes, relativePath } from "@/lib/utils";
import { DIRTY_UPDATE_ERROR, useStore } from "@/stores/app-store";
import type { Theme } from "@/types";

const THEME_CYCLE: Theme[] = ["light", "dark", "system"];
const THEME_ICON: Record<Theme, typeof Sun> = {
  light: Sun,
  dark: Moon,
  system: Monitor,
};

export function StatusBar() {
  const t = useTranslations("StatusBar");
  const appT = useTranslations("App");
  const settingsT = useTranslations("Settings");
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
  const themeLabel = appT(`mode.${theme}`);

  const handleUpdateClick = () => {
    const store = useStore.getState();
    if (updatePendingRestart) void store.installUpdate();
    else void store.downloadUpdate();
  };

  const resolvedErrorTitle =
    updateError === DIRTY_UPDATE_ERROR ? settingsT("updateDirtyError") : updateError;

  // Rendered in both bar variants (with/without an active tab) so update
  // notifications stay visible on the welcome screen.
  const UpdateBadge = updateAvailable && (
    <button
      onClick={handleUpdateClick}
      disabled={!!updateProgress}
      className={cn(
        "flex shrink-0 items-center gap-1.5 rounded px-1.5 py-0.5 transition-colors",
        updateError ? "text-destructive hover:bg-accent" : "text-primary hover:bg-accent",
      )}
      title={
        updateProgress
          ? t("downloadingTitle", { version: updateAvailable })
          : updateError
            ? (resolvedErrorTitle ?? undefined)
            : updatePendingRestart
              ? t("restartTitle", { version: updateAvailable })
              : t("availableTitle", { version: updateAvailable })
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
      ) : updatePendingRestart && !updateError ? (
        <>
          <ArrowUpCircle className="size-3.5" />
          {t("restartToUpdate")}
        </>
      ) : updateError ? (
        <>
          <AlertCircle className="size-3.5" />
          {t("updateFailed")}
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
      title={t("themeTitle", { theme: themeLabel })}
    >
      <ThemeIcon className="size-3.5" />
      <span>{themeLabel}</span>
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
          {t("changed")}
        </span>
      )}
      <span className="truncate">{filePath}</span>
      <div className="flex-1" />
      {file.language && (
        <span className="text-foreground/70 shrink-0 font-medium">{file.language}</span>
      )}
      {stats.lines > 0 && (
        <span className="shrink-0 tabular-nums">
          {t("lines", { count: stats.lines.toLocaleString() })}
        </span>
      )}
      {stats.big && <span className="shrink-0 tabular-nums">{t("bigChars")}</span>}
      {(file.viewerType === "text" || file.viewerType === "markdown") && (
        <>
          <span className="shrink-0 tabular-nums">
            {stats.big
              ? t("kChars", { count: Math.round(content.length / 1000).toLocaleString() })
              : t("wordsAndChars", {
                  words: stats.words.toLocaleString(),
                  chars: content.length.toLocaleString(),
                })}
          </span>
          <span className="shrink-0 tabular-nums">
            {t("cursorPos", { line: cursor.line, col: cursor.col })}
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
