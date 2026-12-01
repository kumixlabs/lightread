import { useRef } from "react";
import { ScrollArea as BaseScrollArea } from "@base-ui/react/scroll-area";
import { ChevronsDownUp, FolderOpen, FolderX, Search, X } from "lucide-react";
import { useTranslations } from "use-intl";

import { Tooltip, TooltipContent, TooltipTrigger } from "@kumix/ui/motion/tooltip";
import { Badge } from "@kumix/ui/reui/badge";
import { Button } from "@kumix/ui/ui/button";
import { Input } from "@kumix/ui/ui/input";
import { ScrollArea } from "@kumix/ui/ui/scroll-area";
import { FileTree } from "@/components/explorer/file-tree";
import { cn } from "@/lib/utils";
import { useStore } from "@/stores/app-store";

const lr = () => window.__lightread;

export function Sidebar() {
  const t = useTranslations("Sidebar");
  const appT = useTranslations("App");
  const rootPath = useStore((s) => s.workspace.rootPath);
  const fileSearch = useStore((s) => s.fileSearch);
  const setFileSearch = useStore((s) => s.setFileSearch);
  const collapseAll = useStore((s) => s.collapseAll);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const hasFolder = !!rootPath;

  return (
    <div className="bg-sidebar text-sidebar-foreground flex h-full flex-col">
      <div className="border-sidebar-border flex h-11 shrink-0 items-center gap-2 border-b px-2.5">
        <img
          src="/logo.png"
          alt={appT("name")}
          className="size-6 shrink-0 select-none"
          draggable={false}
        />
        <span className="truncate text-sm font-semibold">
          Light<span className="text-primary">Read</span>
        </span>
        <span className="flex-1" />
        <Badge variant="secondary" size="xs" className="px-1.5 text-[10px]">
          v{__APP_VERSION__}
        </Badge>
      </div>

      {hasFolder && (
        <div className="border-sidebar-border flex items-center gap-1 border-b px-2.5 py-2">
          <div className="relative flex-1">
            <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2" />
            <Input
              ref={searchInputRef}
              value={fileSearch}
              onChange={(e) => setFileSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && fileSearch) {
                  e.preventDefault();
                  setFileSearch("");
                }
              }}
              placeholder={t("searchPlaceholder")}
              className={cn(
                "border-sidebar-border bg-background/50 h-8 pl-8 text-xs",
                fileSearch ? "pr-7" : "pr-2",
              )}
            />
            {fileSearch && (
              <button
                type="button"
                onClick={() => {
                  setFileSearch("");
                  searchInputRef.current?.focus();
                }}
                aria-label={t("clearSearch")}
                className="text-muted-foreground hover:text-foreground absolute top-1/2 right-1.5 inline-flex size-5 -translate-y-1/2 items-center justify-center rounded transition-colors"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="text-sidebar-foreground/70 hover:text-sidebar-foreground size-7 shrink-0"
                aria-label={t("collapseAll")}
                onClick={collapseAll}
              >
                <ChevronsDownUp className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">{t("collapseAll")}</TooltipContent>
          </Tooltip>
        </div>
      )}

      {hasFolder ? (
        <ScrollArea className="min-h-0 flex-1">
          {/* Content wrapper carries a ResizeObserver: collapsing tree nodes
              shrinks content without viewport resize/scroll events, so without
              this the scrollbar lingers after collapse. */}
          <BaseScrollArea.Content
            className="flex min-h-full flex-col"
            // Neutralize Base UI's default min-width:fit-content — the tree
            // must truncate long names, not overflow horizontally.
            style={{ minWidth: 0 }}
          >
            <FileTree />
          </BaseScrollArea.Content>
        </ScrollArea>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <div className="bg-sidebar-accent flex size-16 items-center justify-center rounded-2xl">
            <FolderX className="text-muted-foreground/60 size-8" />
          </div>
          <div>
            <p className="text-sm font-medium">{t("noFolder")}</p>
            <p className="text-muted-foreground mt-0.5 text-xs">{t("noFolderHint")}</p>
          </div>
          <Button variant="outline" size="sm" className="mt-1" onClick={() => lr()?.openFolder()}>
            <FolderOpen className="size-4" />
            {t("openFolder")}
          </Button>
        </div>
      )}
    </div>
  );
}
