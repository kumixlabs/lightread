import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CaseSensitive, ChevronDown, ChevronUp, Replace, ReplaceAll, X } from "lucide-react";
import { useTranslations } from "use-intl";

import { Button } from "@kumix/ui/ui/button";
import { Input } from "@kumix/ui/ui/input";
import { cn, findMatches, replaceAllMatches } from "@/lib/utils";
import { canFindInTab, useStore } from "@/stores/app-store";

export function FindBar() {
  const t = useTranslations("FindBar");
  const findOpen = useStore((s) => s.findOpen);
  const setFindOpen = useStore((s) => s.setFindOpen);
  const findQuery = useStore((s) => s.findQuery);
  const setFindQuery = useStore((s) => s.setFindQuery);
  const findReplace = useStore((s) => s.findReplace);
  const caseSensitive = useStore((s) => s.findCaseSensitive);
  const setCaseSensitive = useStore((s) => s.setFindCaseSensitive);
  const currentIndex = useStore((s) => s.findIndex);
  const setCurrentIndex = useStore((s) => s.setFindIndex);
  const updateDraft = useStore((s) => s.updateDraft);
  const activeTabId = useStore((s) => s.activeTabId);
  const tabs = useStore((s) => s.tabs);

  const [replacement, setReplacement] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const activeTab = tabs.find((t) => t.id === activeTabId);
  const searchable = canFindInTab(activeTab);
  const content = activeTab ? (activeTab.draft ?? activeTab.file.content) : "";
  const canEditActiveSurface =
    !!activeTab &&
    !activeTab.file.lossy &&
    !activeTab.file.truncated &&
    (activeTab.file.viewerType === "text" ||
      (activeTab.file.viewerType === "code" && Boolean(activeTab.editMode)) ||
      ((activeTab.file.viewerType === "html" || activeTab.file.viewerType === "svg") &&
        activeTab.previewMode === false &&
        Boolean(activeTab.editMode)) ||
      ((activeTab.file.viewerType === "markdown" || activeTab.file.viewerType === "csv") &&
        activeTab.previewMode === false));
  const canReplace = canEditActiveSurface;

  // Skip per-keystroke full scans on huge content — they freeze the UI.
  const tooBig = content.length > 2_000_000;
  const matches = useMemo(
    () => (tooBig ? [] : findMatches(content, findQuery, caseSensitive)),
    [tooBig, findQuery, content, caseSensitive],
  );

  useEffect(() => {
    if (currentIndex >= matches.length) setCurrentIndex(0);
  }, [matches, currentIndex, setCurrentIndex]);

  useEffect(() => {
    if (findOpen && !searchable) setFindOpen(false);
  }, [findOpen, searchable, setFindOpen]);

  useEffect(() => {
    if (findOpen && searchable) {
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
    }
  }, [findOpen, searchable]);

  useEffect(() => {
    const onFocusFind = () => {
      inputRef.current?.focus();
      inputRef.current?.select();
    };
    window.addEventListener("lightread:focus-find", onFocusFind);
    return () => window.removeEventListener("lightread:focus-find", onFocusFind);
  }, []);

  const scrollToMatch = useCallback(
    (idx: number) => {
      if (matches.length === 0) return;
      const clamped = ((idx % matches.length) + matches.length) % matches.length;
      const pos = matches[clamped];
      // Scope to the ACTIVE tab — keep-alive keeps hidden viewers mounted.
      const viewer = activeTabId
        ? (document
            .querySelector(`[data-tab="${CSS.escape(activeTabId)}"]`)
            ?.querySelector("[data-viewer-content]") ?? null)
        : document.querySelector("[data-viewer-content]");
      if (!viewer) return;
      const line = content.slice(0, pos).split("\n").length;
      const ta = viewer.querySelector("textarea");
      if (ta) {
        ta.setSelectionRange(pos, pos);
        const gutter = viewer.querySelector<HTMLElement>("[data-gutter]");
        const gutterRow = gutter?.children[Math.max(0, line - 1)] as HTMLElement | undefined;
        const lh = Number.parseFloat(getComputedStyle(ta).lineHeight) || 20;
        ta.scrollTop = gutterRow
          ? Math.max(0, gutterRow.offsetTop - ta.clientHeight / 3)
          : Math.max(0, (line - 1) * lh + 16 - ta.clientHeight / 3);
        if (gutter) gutter.scrollTop = ta.scrollTop;
        return;
      }
      const codeLine = viewer.querySelectorAll<HTMLElement>(".code-line")[line - 1];
      if (codeLine) {
        codeLine.scrollIntoView({ block: "center" });
        return;
      }
      // Media/other viewers: approximate ratio scroll.
      const total = viewer.scrollHeight;
      const ratio = content.length > 0 ? pos / content.length : 0;
      viewer.scrollTop = Math.min(ratio * total, total);
    },
    [matches, content, activeTabId],
  );

  const handleNext = () => {
    const next = currentIndex + 1;
    const wrapped = next >= matches.length ? 0 : next;
    setCurrentIndex(wrapped);
    scrollToMatch(wrapped);
  };

  const handlePrev = () => {
    const prev = currentIndex - 1;
    const wrapped = prev < 0 ? matches.length - 1 : prev;
    setCurrentIndex(wrapped);
    scrollToMatch(wrapped);
  };

  const handleClose = () => setFindOpen(false);

  const replaceCurrent = () => {
    if (!activeTabId || !canReplace || matches.length === 0) return;
    const pos = matches[Math.min(currentIndex, matches.length - 1)];
    const next = content.slice(0, pos) + replacement + content.slice(pos + findQuery.length);
    updateDraft(activeTabId, next);
  };

  const replaceAll = () => {
    if (!activeTabId || !canReplace || matches.length === 0) return;
    updateDraft(activeTabId, replaceAllMatches(content, findQuery, replacement, caseSensitive));
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      handleClose();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (e.shiftKey) handlePrev();
      else handleNext();
    }
  };

  const handleReplaceKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      handleClose();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (e.shiftKey || e.altKey) replaceAll();
      else replaceCurrent();
    }
  };

  if (!findOpen || !searchable) return null;

  return (
    <div className="animate-fade-in border-border bg-background/95 absolute top-3 right-3 z-30 flex flex-col items-start gap-1 rounded-lg border p-1 shadow-lg backdrop-blur">
      <div className="flex items-center gap-1">
        <div className="relative flex items-center">
          <Input
            ref={inputRef}
            value={findQuery}
            onChange={(e) => setFindQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={t("findPlaceholder")}
            className={cn(
              "border-border bg-muted/50 h-8 w-52 rounded-md border pr-8 text-sm shadow-none focus-visible:ring-1",
              findQuery &&
                matches.length === 0 &&
                "border-destructive/40 bg-destructive/10 text-destructive focus-visible:ring-destructive/40",
            )}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="absolute right-0 size-7"
            onClick={() => setCaseSensitive(!caseSensitive)}
            title={t("matchCase")}
            aria-label={t("matchCase")}
            aria-pressed={caseSensitive}
          >
            <CaseSensitive className={cn("size-4", caseSensitive && "text-primary")} />
          </Button>
        </div>

        <span
          className={cn(
            "min-w-15 px-1 text-center text-xs tabular-nums",
            findQuery && matches.length === 0 ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {matches.length > 0
            ? t("countOf", { current: currentIndex + 1, total: matches.length })
            : findQuery
              ? tooBig
                ? t("fileTooLarge")
                : t("noResults")
              : ""}
        </span>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-7"
          onClick={handlePrev}
          disabled={matches.length === 0}
          title={t("prevMatch")}
          aria-label={t("prevMatch")}
        >
          <ChevronUp className="size-4" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-7"
          onClick={handleNext}
          disabled={matches.length === 0}
          title={t("nextMatch")}
          aria-label={t("nextMatch")}
        >
          <ChevronDown className="size-4" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-7"
          onClick={handleClose}
          title={t("close")}
          aria-label={t("close")}
        >
          <X className="size-4" />
        </Button>
      </div>

      {findReplace && (
        <div className="flex items-center gap-1">
          <Input
            value={replacement}
            onChange={(e) => setReplacement(e.target.value)}
            onKeyDown={handleReplaceKeyDown}
            placeholder={canReplace ? t("replacePlaceholder") : t("readOnlyFile")}
            disabled={!canReplace}
            className="border-border bg-muted/50 h-8 w-52 rounded-md border text-sm shadow-none focus-visible:ring-1"
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={replaceCurrent}
            disabled={!canReplace || matches.length === 0}
            title={t("replace")}
            aria-label={t("replace")}
          >
            <Replace className="size-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={replaceAll}
            disabled={!canReplace || matches.length === 0}
            title={t("replaceAll")}
            aria-label={t("replaceAll")}
          >
            <ReplaceAll className="size-4" />
          </Button>
        </div>
      )}
    </div>
  );
}
