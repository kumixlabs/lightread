import { Component, type ReactNode, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CircleAlert, RefreshCw, X } from "lucide-react";
import { useTranslations } from "use-intl";

import { ConfirmDialog } from "@kumix/ui/custom/confirm-dialog";
import { Button } from "@kumix/ui/ui/button";
import { Skeleton } from "@kumix/ui/ui/skeleton";
import { CodeViewer } from "@/components/viewers/code-viewer";
import { CsvViewer } from "@/components/viewers/csv-viewer";
import { HtmlViewer } from "@/components/viewers/html-viewer";
import { ImageViewer } from "@/components/viewers/image-viewer";
import { MarkdownViewer } from "@/components/viewers/markdown-viewer";
import { MediaViewer } from "@/components/viewers/media-viewer";
import { SvgViewer } from "@/components/viewers/svg-viewer";
import { TextEditor } from "@/components/viewers/text-editor";
import { UnsupportedViewer } from "@/components/viewers/unsupported-viewer";
import { toPosix, useStore } from "@/stores/app-store";
import type { Tab } from "@/types";

function ViewerErrorFallback({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const t = useTranslations("Viewer");
  return (
    <div className="bg-background flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
      <CircleAlert className="text-destructive size-8" />
      <p className="text-sm font-medium">{t("renderFailed")}</p>
      <p className="text-muted-foreground max-w-md text-xs">{String(error)}</p>
      <Button size="sm" variant="outline" onClick={onRetry}>
        {t("tryAgain")}
      </Button>
    </div>
  );
}

/** A render crash in one viewer must not white-screen the whole app. */
class ViewerErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <ViewerErrorFallback
          error={this.state.error}
          onRetry={() => this.setState({ error: null })}
        />
      );
    }
    return this.props.children;
  }
}

function lineStartOffset(text: string, line: number): number {
  if (line <= 1) return 0;
  let current = 1;
  let idx = 0;
  while (current < line) {
    const next = text.indexOf("\n", idx);
    if (next === -1) return text.length;
    idx = next + 1;
    current++;
  }
  return idx;
}

export function ViewerRouter() {
  const t = useTranslations("Viewer");
  const activeTabId = useStore((s) => s.activeTabId);
  const tabs = useStore((s) => s.tabs);
  const fileLoading = useStore((s) => s.fileLoading);
  const fileError = useStore((s) => s.fileError);
  function errorText() {
    if (fileError && typeof fileError === "object") {
      return t(fileError.key, { name: fileError.name, reason: fileError.reason ?? "" });
    }
    switch (fileError) {
      case "binary_file":
        return t("binaryFile");
      case "encoding_error":
        return t("encodingError");
      case "file_too_large":
        return t("fileTooLarge");
      case "not_directory":
        return t("notDirectory");
      case "save_text_only":
        return t("saveTextOnly");
      case "save_target_open":
        return t("saveTargetOpen");
      default:
        return fileError;
    }
  }
  const fileErrorText = errorText();
  const changedFiles = useStore((s) => s.changedFiles);
  const missingFiles = useStore((s) => s.missingFiles);
  const settings = useStore((s) => s.settings);
  const reloadFile = useStore((s) => s.reloadFile);
  const clearFileChanged = useStore((s) => s.clearFileChanged);
  const closeTab = useStore((s) => s.closeTab);
  const clearMissing = useStore((s) => s.clearMissing);
  const setPreviewMode = useStore((s) => s.setPreviewMode);
  const findOpen = useStore((s) => s.findOpen);
  const projectSearchOpen = useStore((s) => s.projectSearchOpen);
  const pendingReveal = useStore((s) => s.pendingReveal);

  const activeTab = tabs.find((t) => t.id === activeTabId);

  // Keep-alive: mount a tab's viewer on first activation, keep it mounted
  // (hidden) afterwards so scroll / zoom / mode survive tab switches.
  // Prune closed tabs so the set doesn't grow unbounded.
  const [mounted, setMounted] = useState<Set<string>>(() => new Set());
  const [confirmReload, setConfirmReload] = useState(false);
  const tabIds = useMemo(() => new Set(tabs.map((t) => t.id)), [tabs]);
  useEffect(() => {
    if (!activeTabId) return;
    setMounted((m) => {
      // Add active tab + prune ids no longer in open tabs.
      const next = new Set<string>();
      for (const id of m) if (tabIds.has(id)) next.add(id);
      next.add(activeTabId);
      return next.size === m.size && m.has(activeTabId) ? m : next;
    });
  }, [activeTabId, tabIds]);

  // Switching to a kept-alive tab: pause hidden media and refocus the editing
  // surface (mirrors the old remount-focus behavior; find bar keeps its focus).
  useEffect(() => {
    if (!activeTabId) return;
    const id = activeTabId;
    const raf = requestAnimationFrame(() => {
      document.querySelectorAll("[data-tab]").forEach((wrapper) => {
        if (wrapper.getAttribute("data-tab") === id) return;
        wrapper.querySelectorAll("video, audio").forEach((m) => {
          const media = m as HTMLMediaElement;
          if (!media.paused) media.pause();
        });
      });
      if (findOpen || projectSearchOpen || useStore.getState().pendingReveal) return;
      const wrap = document.querySelector(`[data-tab="${CSS.escape(id)}"]`);
      wrap?.querySelector("textarea")?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(raf);
  }, [activeTabId, findOpen, projectSearchOpen]);

  // Project-search jump: scroll the active viewer to a line once mounted, loaded,
  // and modal-closed (switching previewable tabs to Source, moving caret so
  // subsequent focus never snaps back to line 1).
  useEffect(() => {
    if (!pendingReveal || !activeTabId || fileLoading || projectSearchOpen) return;
    if (!mounted.has(activeTabId)) return;
    if (toPosix(pendingReveal.path) !== toPosix(activeTabId)) return;
    if (
      activeTab &&
      (activeTab.file.viewerType === "markdown" ||
        activeTab.file.viewerType === "html" ||
        activeTab.file.viewerType === "svg" ||
        activeTab.file.viewerType === "csv") &&
      activeTab.previewMode !== false
    ) {
      setPreviewMode(activeTabId, false);
      return;
    }

    const { line } = pendingReveal;
    const id = activeTabId;
    let cancelled = false;
    let raf = 0;
    let observer: MutationObserver | null = null;

    const tryReveal = (): boolean => {
      if (cancelled) return true;
      const wrap = document.querySelector(`[data-tab="${CSS.escape(id)}"]`);
      if (!wrap) return false;
      const ta = wrap.querySelector("textarea");
      if (ta) {
        const offset = lineStartOffset(ta.value, line);
        ta.setSelectionRange(offset, offset);
        const gutter = wrap.querySelector<HTMLElement>("[data-gutter]");
        const gutterRow = gutter?.children[Math.max(0, line - 1)] as HTMLElement | undefined;
        const lh = Number.parseFloat(getComputedStyle(ta).lineHeight) || 20;
        const targetTop = gutterRow
          ? Math.max(0, gutterRow.offsetTop - ta.clientHeight / 3)
          : Math.max(0, (line - 1) * lh + 16 - ta.clientHeight / 3);
        ta.scrollTop = targetTop;
        if (gutter) gutter.scrollTop = ta.scrollTop;
        ta.focus({ preventScroll: true });
        useStore.setState({ pendingReveal: null });
        return true;
      }
      const codeLines = wrap.querySelectorAll<HTMLElement>(".code-line");
      if (codeLines.length > 0) {
        const target = codeLines[Math.min(Math.max(0, line - 1), codeLines.length - 1)];
        target?.scrollIntoView({ block: "center" });
        useStore.setState({ pendingReveal: null });
        return true;
      }
      return false;
    };

    raf = requestAnimationFrame(() => {
      if (cancelled || tryReveal()) return;
      const wrap = document.querySelector(`[data-tab="${CSS.escape(id)}"]`);
      if (!wrap) return;
      observer = new MutationObserver(() => {
        if (tryReveal()) {
          observer?.disconnect();
          observer = null;
        }
      });
      observer.observe(wrap, { childList: true, subtree: true });
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      observer?.disconnect();
    };
  }, [
    pendingReveal,
    activeTabId,
    activeTab,
    fileLoading,
    projectSearchOpen,
    mounted,
    setPreviewMode,
  ]);

  if (fileLoading && !activeTab) {
    return (
      <div className="bg-background flex h-full flex-col gap-3 p-6">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-4 w-48" />
        <div className="mt-4 space-y-2">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-5/6" />
        </div>
      </div>
    );
  }

  if (fileError && !activeTab) {
    return (
      <div className="bg-background flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <AlertTriangle className="text-destructive size-8" />
        <p className="text-sm font-medium">{t("openFailed")}</p>
        <p className="text-muted-foreground max-w-md text-xs">{fileErrorText}</p>
      </div>
    );
  }

  if (!activeTab) return null;

  const { file } = activeTab;
  const isChanged = changedFiles.has(file.path);
  const dirty = activeTab.draft !== undefined && activeTab.draft !== file.content;
  const isMissing = missingFiles.has(file.path);

  const renderViewer = (tab: Tab) => {
    const { file } = tab;
    switch (file.viewerType) {
      case "markdown":
        return (
          <MarkdownViewer
            file={file}
            tabId={tab.id}
            draft={tab.draft}
            previewMode={!!tab.previewMode}
          />
        );
      case "text":
        return (
          <TextEditor
            tabId={tab.id}
            content={tab.draft ?? file.content}
            readOnly={!!file.truncated || !!file.lossy}
          />
        );
      case "code":
        return (
          <CodeViewer
            content={file.content}
            language={file.language ?? "plaintext"}
            showLineNumbers={settings.showLineNumbers}
            wordWrap={settings.wordWrap}
            fontSize={settings.fontSize}
            lineHeight={settings.lineHeight}
            codeTheme={settings.codeTheme}
            tabId={tab.id}
            draft={tab.draft}
            readOnly={!!file.truncated || !!file.lossy}
          />
        );
      case "html":
        return (
          <HtmlViewer
            content={file.content}
            tabId={tab.id}
            draft={tab.draft}
            readOnly={!!file.truncated || !!file.lossy}
          />
        );
      case "svg":
        return (
          <SvgViewer
            content={file.content}
            tabId={tab.id}
            draft={tab.draft}
            readOnly={!!file.truncated || !!file.lossy}
          />
        );
      case "csv":
        return (
          <CsvViewer
            content={file.content}
            tabId={tab.id}
            draft={tab.draft}
            fontSize={settings.fontSize}
            readOnly={!!file.truncated || !!file.lossy}
          />
        );
      case "image":
        return <ImageViewer file={file} />;
      case "media":
        return <MediaViewer file={file} />;
      default:
        return <UnsupportedViewer file={file} />;
    }
  };

  return (
    <div className="bg-background flex h-full flex-col">
      {fileError && (
        <div className="flex items-center justify-between gap-2 border-b border-red-500/30 bg-red-500/10 px-4 py-2 text-[13px] text-red-700 dark:text-red-400">
          <div className="flex min-w-0 items-center gap-2">
            <AlertTriangle className="size-3.5 shrink-0" />
            <span className="truncate">{fileErrorText}</span>
          </div>
          <button
            type="button"
            onClick={() => useStore.setState({ fileError: null })}
            aria-label={t("dismiss")}
            className="shrink-0 rounded p-0.5 opacity-70 transition-opacity hover:opacity-100"
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}
      {isMissing && (
        <div className="flex items-center justify-between gap-2 border-b border-red-500/30 bg-red-500/10 px-4 py-2 text-[13px] text-red-700 dark:text-red-400">
          <span className="flex items-center gap-2">
            <AlertTriangle className="size-3.5" />
            {t("deletedBanner")}
          </span>
          <div className="flex items-center gap-1">
            <Button
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-xs"
              onClick={() => closeTab(activeTab.id)}
            >
              {t("closeTab")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-xs opacity-60"
              onClick={() => clearMissing(file.path)}
            >
              {t("keep")}
            </Button>
          </div>
        </div>
      )}
      {isChanged && (
        <div className="flex items-center justify-between gap-2 border-b border-yellow-500/30 bg-yellow-500/10 px-4 py-2 text-[13px] text-yellow-700 dark:text-yellow-400">
          <span className="flex items-center gap-2">
            <AlertTriangle className="size-3.5" />
            {dirty ? t("changedDirtyBanner") : t("changedBanner")}
          </span>
          <div className="flex items-center gap-1">
            <Button
              size="sm"
              variant="ghost"
              className="h-6 gap-1.5 px-2 text-xs"
              onClick={() => (dirty ? setConfirmReload(true) : reloadFile(activeTab.id))}
            >
              <RefreshCw className="size-3" />
              {t("reloadFromDisk")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-xs opacity-60"
              onClick={() => clearFileChanged(file.path)}
            >
              {t("keepMine")}
            </Button>
          </div>
        </div>
      )}
      {file.truncated && (
        <div className="flex items-center gap-2 border-b border-blue-500/30 bg-blue-500/10 px-4 py-2 text-[13px] text-blue-700 dark:text-blue-400">
          <AlertTriangle className="size-3.5" />
          {t("truncatedBanner")}
        </div>
      )}
      {file.lossy && (
        <div className="flex items-center gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-[13px] text-amber-700 dark:text-amber-400">
          <AlertTriangle className="size-3.5" />
          {t("lossyBanner")}
        </div>
      )}
      <div className="relative min-h-0 flex-1">
        {tabs
          .filter((t) => mounted.has(t.id))
          .map((tab) => (
            <div
              key={tab.id}
              data-tab={tab.id}
              className={tab.id === activeTabId ? "h-full" : "hidden"}
            >
              <ViewerErrorBoundary>{renderViewer(tab)}</ViewerErrorBoundary>
            </div>
          ))}
        {fileLoading && (
          <div className="bg-background absolute inset-0 z-10 flex h-full flex-col gap-3 p-6">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-4 w-48" />
            <div className="mt-4 space-y-2">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-4 w-5/6" />
            </div>
          </div>
        )}
      </div>
      <ConfirmDialog
        open={confirmReload}
        onOpenChange={setConfirmReload}
        title={t("reloadDiscardTitle")}
        description={t("reloadDiscardDescription", { name: file.name })}
        confirmText={t("reloadDiscardConfirm")}
        cancelText={t("reloadDiscardCancel")}
        onConfirm={() => {
          setConfirmReload(false);
          reloadFile(activeTab.id);
        }}
      />
    </div>
  );
}
