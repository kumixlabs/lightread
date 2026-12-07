import { useCallback, useEffect, useRef, useState } from "react";
import { ScrollArea as BaseScrollArea } from "@base-ui/react/scroll-area";
import { CaseSensitive, FileText, Search, X } from "lucide-react";
import { useTranslations } from "use-intl";

import { Button } from "@kumix/ui/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@kumix/ui/ui/dialog";
import { Input } from "@kumix/ui/ui/input";
import { ScrollArea } from "@kumix/ui/ui/scroll-area";
import { type SearchMatch, searchInProject } from "@/lib/tauri-api";
import { relativePath, toPosix } from "@/lib/utils";
import { useStore } from "@/stores/app-store";

export function ProjectSearch() {
  const t = useTranslations("ProjectSearch");
  const open = useStore((s) => s.projectSearchOpen);
  const setOpen = useStore((s) => s.setProjectSearchOpen);
  const rootPath = useStore((s) => s.workspace.rootPath);
  const openFile = useStore((s) => s.openFile);

  const [query, setQuery] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [results, setResults] = useState<SearchMatch[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const searchSeqRef = useRef(0);

  useEffect(() => {
    if (open) {
      requestAnimationFrame(() => inputRef.current?.focus());
    } else {
      setQuery("");
      setResults([]);
      setSearched(false);
    }
  }, [open]);

  const doSearch = useCallback(async () => {
    clearTimeout(debounceRef.current);
    const seq = ++searchSeqRef.current;
    if (!rootPath || !query.trim()) {
      setResults([]);
      setSearched(true);
      setLoading(false);
      return;
    }
    setLoading(true);
    setSearched(true);
    try {
      const matches = await searchInProject(rootPath, query, caseSensitive);
      if (seq === searchSeqRef.current) setResults(matches);
    } catch {
      if (seq === searchSeqRef.current) setResults([]);
    } finally {
      if (seq === searchSeqRef.current) setLoading(false);
    }
  }, [rootPath, query, caseSensitive]);

  useEffect(() => {
    if (!open) return;
    clearTimeout(debounceRef.current);
    if (!query.trim()) {
      searchSeqRef.current++;
      setResults([]);
      setSearched(false);
      setLoading(false);
      return;
    }
    debounceRef.current = setTimeout(doSearch, 300);
    return () => clearTimeout(debounceRef.current);
  }, [query, open, doSearch]);

  const grouped = results.reduce<Map<string, SearchMatch[]>>((acc, m) => {
    if (!acc.has(m.path)) acc.set(m.path, []);
    acc.get(m.path)!.push(m);
    return acc;
  }, new Map());

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === "Enter") {
      e.preventDefault();
      doSearch();
    }
  };

  const handleClickResult = async (path: string, line: number) => {
    setOpen(false);
    await openFile(path, { recordRecent: false });
    const opened = useStore.getState().tabs.some((tab) => toPosix(tab.file.path) === toPosix(path));
    if (opened) {
      useStore.getState().revealLine(path, line); // ViewerRouter scrolls once active
    }
  };

  if (!open) return null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        showCloseButton={false}
        className="border-border gap-0 overflow-hidden rounded-xl p-0 sm:max-w-3xl"
      >
        <DialogTitle className="sr-only">{t("title")}</DialogTitle>
        <div className="border-border flex items-center gap-2 border-b px-4 py-3">
          <Search className="text-muted-foreground size-4" />
          <Input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={t("placeholder")}
            className="h-9 flex-1 border-0 shadow-none focus-visible:ring-1"
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-8"
            onClick={() => setCaseSensitive((v) => !v)}
            title={t("matchCase")}
            aria-label={t("matchCase")}
            aria-pressed={caseSensitive}
          >
            <CaseSensitive className={`size-4 ${caseSensitive ? "text-primary" : ""}`} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-8"
            onClick={() => setOpen(false)}
            title={t("close")}
            aria-label={t("close")}
          >
            <X className="size-4" />
          </Button>
        </div>

        <div className="border-border text-muted-foreground flex items-center justify-between border-b px-4 py-2 text-xs">
          <span>
            {loading
              ? t("searching")
              : searched
                ? (() => {
                    const countText =
                      results.length === 1
                        ? t("resultSingular", { count: results.length })
                        : t("resultPlural", { count: results.length });
                    return results.length >= 500
                      ? t("showingFirst", { text: countText })
                      : countText;
                  })()
                : t("typeToSearch")}
          </span>
        </div>

        <ScrollArea className="max-h-100">
          {/* Content carries a ResizeObserver: shrinking results (new query)
              must re-evaluate scrollbar visibility without a scroll event. */}
          <BaseScrollArea.Content
            className="py-1"
            // Neutralize Base UI's default min-width:fit-content — match
            // lines truncate; without this they'd overflow horizontally.
            style={{ minWidth: 0 }}
          >
            {grouped.size === 0 && !loading && searched ? (
              <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
                <p className="text-muted-foreground text-sm">{t("noResults")}</p>
              </div>
            ) : (
              Array.from(grouped.entries()).map(([filePath, matches]) => (
                <div key={filePath}>
                  <div className="border-border bg-muted/30 flex items-center gap-2 border-b px-4 py-1.5">
                    <FileText className="text-muted-foreground size-3 shrink-0" />
                    <span className="text-muted-foreground truncate font-mono text-xs">
                      {rootPath ? relativePath(filePath, rootPath) : filePath}
                    </span>
                    <span className="text-muted-foreground/50 text-xs">
                      {matches.length === 1
                        ? t("matchSingular", { count: matches.length })
                        : t("matchPlural", { count: matches.length })}
                    </span>
                  </div>
                  {matches.map((match, idx) => (
                    <button
                      key={`${match.line}-${idx}`}
                      type="button"
                      onClick={() => void handleClickResult(match.path, match.line)}
                      className="hover:bg-accent flex w-full items-baseline gap-3 px-4 py-1.5 text-left transition-colors"
                    >
                      <span className="text-muted-foreground/50 min-w-10 text-right font-mono text-xs">
                        {match.line}
                      </span>
                      <span className="truncate font-mono text-xs">{match.text.trim()}</span>
                    </button>
                  ))}
                </div>
              ))
            )}
          </BaseScrollArea.Content>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
