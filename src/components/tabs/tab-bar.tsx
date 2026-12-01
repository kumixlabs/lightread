import { useEffect, useLayoutEffect, useRef } from "react";
import { ScrollArea as BaseScrollArea } from "@base-ui/react/scroll-area";
import {
  FileImage,
  FileText,
  FileVideo,
  FileVolume2,
  FileWarning,
  Globe,
  Layers,
  type LucideIcon,
  Plus,
  SquareX,
  X,
} from "lucide-react";
import { useTranslations } from "use-intl";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@kumix/ui/motion/context-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@kumix/ui/motion/tooltip";
import { ScrollArea, ScrollBar } from "@kumix/ui/ui/scroll-area";
import { getFileIcon as getExtFileIcon } from "@/components/explorer/file-tree-node";
import { AUDIO_EXTENSIONS } from "@/lib/file-types/registry";
import { cn } from "@/lib/utils";
import { useStore } from "@/stores/app-store";
import type { LoadedFile } from "@/types";

function getFileIcon(file: LoadedFile): LucideIcon {
  switch (file.viewerType) {
    case "markdown":
    case "text":
      return FileText;
    case "image":
    case "svg":
      return FileImage;
    case "media":
      return AUDIO_EXTENSIONS.has(file.extension.toLowerCase()) ? FileVolume2 : FileVideo;
    case "html":
      return Globe;
    case "unsupported":
      return FileWarning;
    default:
      // Extension-based icon shared with the explorer tree (code/data files).
      return getExtFileIcon(file.name);
  }
}

export function TabBar() {
  const t = useTranslations("TabBar");
  const tabs = useStore((s) => s.tabs);
  const activeTabId = useStore((s) => s.activeTabId);
  const setActiveTab = useStore((s) => s.setActiveTab);
  const closeTab = useStore((s) => s.closeTab);
  const closeOtherTabs = useStore((s) => s.closeOtherTabs);
  const closeAllTabs = useStore((s) => s.closeAllTabs);
  const moveTab = useStore((s) => s.moveTab);

  const dragIndex = useRef<number | null>(null);

  const scrollerRef = useRef<HTMLElement | null>(null);
  const scrollAreaRef = useRef<HTMLDivElement | null>(null);

  // Keep the active tab visible when switching tabs (VS Code behavior).
  // biome-ignore lint/correctness/useExhaustiveDependencies: activeTabId triggers the scroll on tab switch
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    const active = el?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (el && active) {
      const left = active.offsetLeft;
      const right = left + active.offsetWidth;
      if (left < el.scrollLeft) el.scrollTo({ left: left - 8, behavior: "smooth" });
      else if (right > el.scrollLeft + el.clientWidth)
        el.scrollTo({ left: right - el.clientWidth + 8, behavior: "smooth" });
    }
  }, [activeTabId]);

  // Hover the tab bar + mouse wheel = horizontal tab scrolling (VS Code style).
  useEffect(() => {
    const root = scrollAreaRef.current;
    if (!root) return;
    const vp = root.querySelector<HTMLElement>("[data-slot=scroll-area-viewport]") ?? root;
    scrollerRef.current = vp;
    const onWheel = (e: WheelEvent) => {
      if (vp.scrollWidth <= vp.clientWidth) return; // nothing to scroll
      e.preventDefault();
      vp.scrollLeft += e.deltaY + e.deltaX;
    };
    root.addEventListener("wheel", onWheel, { passive: false, capture: true });
    return () => root.removeEventListener("wheel", onWheel, { capture: true });
  }, []);

  if (tabs.length === 0) return null;

  return (
    <div
      role="tablist"
      aria-label={t("openFilesAria")}
      className="border-border bg-muted/40 flex h-9 shrink-0 items-stretch border-b"
    >
      <div ref={scrollAreaRef} className="min-w-0 flex-1">
        <ScrollArea className="h-9">
          {/* Content carries a ResizeObserver: closing tabs shrinks content
              without viewport resize/scroll events; without this the
              horizontal scrollbar lingers after tabs close. */}
          <BaseScrollArea.Content className="flex items-stretch">
            {tabs.map((tab, index) => {
              const Icon = getFileIcon(tab.file);
              const isActive = tab.id === activeTabId;
              const isDirty = tab.draft !== undefined && tab.draft !== tab.file.content;
              return (
                <ContextMenu key={tab.id}>
                  <ContextMenuTrigger>
                    <div
                      role="tab"
                      tabIndex={0}
                      aria-selected={isActive}
                      draggable
                      onDragStart={() => {
                        dragIndex.current = index;
                      }}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (dragIndex.current !== null && dragIndex.current !== index) {
                          const draggedId = tabs[dragIndex.current]?.id;
                          if (draggedId) moveTab(draggedId, index);
                        }
                        dragIndex.current = null;
                      }}
                      onDragEnd={() => {
                        dragIndex.current = null;
                      }}
                      onClick={() => setActiveTab(tab.id)}
                      onMouseDown={(e) => {
                        if (e.button === 1) {
                          e.preventDefault();
                          closeTab(tab.id);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setActiveTab(tab.id);
                        }
                      }}
                      className={cn(
                        "group border-border relative flex h-9 min-w-0 shrink-0 cursor-pointer items-center gap-2 border-r px-3 text-[13px] transition-all",
                        isActive
                          ? "bg-background text-foreground"
                          : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                      )}
                    >
                      {isActive && <span className="bg-primary absolute inset-x-0 top-0 h-0.5" />}
                      <Icon
                        className={cn(
                          "size-3.5 shrink-0",
                          isActive ? "text-primary" : "opacity-70",
                        )}
                      />
                      <span className="truncate">{tab.file.name}</span>
                      {isDirty && (
                        <span
                          className="bg-primary ml-1 inline-block size-1.5 shrink-0 rounded-full"
                          aria-label={t("unsavedChanges")}
                        />
                      )}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          closeTab(tab.id);
                        }}
                        className={cn(
                          "ml-auto inline-flex size-4 shrink-0 items-center justify-center rounded transition-all",
                          isActive
                            ? "hover:bg-accent opacity-60 hover:opacity-100"
                            : "hover:bg-accent opacity-0 group-hover:opacity-60 group-hover:hover:opacity-100",
                        )}
                        aria-label={t("closeTab")}
                      >
                        <X className="size-3" />
                      </button>
                    </div>
                  </ContextMenuTrigger>
                  <ContextMenuContent>
                    <ContextMenuItem onSelect={() => closeTab(tab.id)}>
                      <X aria-hidden="true" className="size-4" />
                      {t("close")}
                    </ContextMenuItem>
                    <ContextMenuItem onSelect={() => closeOtherTabs(tab.id)}>
                      <SquareX aria-hidden="true" className="size-4" />
                      {t("closeOthers")}
                    </ContextMenuItem>
                    <ContextMenuItem onSelect={() => closeAllTabs()}>
                      <Layers aria-hidden="true" className="size-4" />
                      {t("closeAll")}
                    </ContextMenuItem>
                  </ContextMenuContent>
                </ContextMenu>
              );
            })}
          </BaseScrollArea.Content>
          <ScrollBar orientation="horizontal" className="h-1.5" />
        </ScrollArea>
      </div>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={() => window.__lightread?.openFile()}
            className="text-muted-foreground hover:bg-background hover:text-foreground flex w-8 shrink-0 items-center justify-center transition-colors"
            aria-label={t("openFileTooltip")}
          >
            <Plus className="size-4" />
          </button>
        </TooltipTrigger>
        <TooltipContent>{t("openFileTooltip")}</TooltipContent>
      </Tooltip>
    </div>
  );
}
