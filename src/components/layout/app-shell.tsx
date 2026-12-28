import { useEffect, useRef, useState } from "react";
import { animate, useReducedMotion } from "motion/react";
import type { PanelImperativeHandle } from "react-resizable-panels";
import { useTranslations } from "use-intl";

import { ConfirmDialog } from "@kumix/ui/custom/confirm-dialog";
import { EASE_DRAWER } from "@kumix/ui/lib/ease";
import { Button } from "@kumix/ui/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@kumix/ui/ui/dialog";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@kumix/ui/ui/resizable";
import { Sidebar } from "@/components/layout/sidebar";
import { TitleBar } from "@/components/layout/title-bar";
import { WelcomeScreen } from "@/components/layout/welcome-screen";
import { FindBar } from "@/components/navigation/find-bar";
import { ProjectSearch } from "@/components/navigation/project-search";
import { QuickOpen } from "@/components/navigation/quick-open";
import { RecentDialog } from "@/components/navigation/recent-dialog";
import { Toolbar } from "@/components/navigation/toolbar";
import { SettingsDialog } from "@/components/settings/settings-dialog";
import { TabBar } from "@/components/tabs/tab-bar";
import { ViewerRouter } from "@/components/viewers/viewer-router";
import { cn } from "@/lib/utils";
import { useStore } from "@/stores/app-store";

function UnsavedChangesDialog() {
  const t = useTranslations("UnsavedDialog");
  const pendingClose = useStore((s) => s.pendingClose);
  const overwrite = useStore((s) => s.pendingOverwrite);
  const resolvePendingClose = useStore((s) => s.resolvePendingClose);
  const tabs = useStore((s) => s.tabs);
  if (overwrite)
    return (
      <ConfirmDialog
        key={overwrite.path}
        open
        onOpenChange={(open) => {
          if (!open) overwrite.resolve(false);
        }}
        title={t("overwriteTitle")}
        description={t("overwriteDescription", { path: overwrite.path })}
        confirmText={t("overwriteConfirm")}
        cancelText={t("cancel")}
        onConfirm={() => overwrite.resolve(true)}
      />
    );
  if (!pendingClose) return null;
  const names = pendingClose.tabIds
    .map((id) => tabs.find((t) => t.id === id)?.file.name)
    .filter(Boolean) as string[];

  return (
    <Dialog open onOpenChange={(o) => !o && resolvePendingClose("cancel")}>
      <DialogContent showCloseButton={false} className="border-border max-w-sm rounded-xl p-0">
        <DialogTitle className="px-5 pt-5 text-base font-semibold">{t("title")}</DialogTitle>
        <DialogDescription className="text-muted-foreground px-5 pt-1.5 pb-2 text-sm">
          {names.length === 1
            ? t("singleDescription", { name: names[0] })
            : t("multiDescription", { count: names.length })}
        </DialogDescription>
        <DialogFooter className="border-border flex-row gap-2 border-t px-5 py-4">
          <Button variant="outline" size="sm" onClick={() => resolvePendingClose("cancel")}>
            {t("cancel")}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => resolvePendingClose("discard")}>
            {t("discard")}
          </Button>
          <Button size="sm" onClick={() => resolvePendingClose("save")}>
            {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SidebarPane({
  visible,
  width,
  onResize,
}: {
  visible: boolean;
  width: number;
  onResize: (px: number) => void;
}) {
  const panelRef = useRef<PanelImperativeHandle | null>(null);
  const clampedWidth = Math.min(450, Math.max(250, width || 280));
  const reduceMotion = useReducedMotion() ?? false;
  const prevVisibleRef = useRef(visible);
  const [animating, setAnimating] = useState(false);

  // Allow 0px while closed or transitioning so resize() isn't clamped at minSize.
  const isTransitioning = animating || prevVisibleRef.current !== visible;
  const allowZero = !visible || isTransitioning;

  // Smoothly animate sidebar width when toggling visibility (Ctrl+B)
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel || prevVisibleRef.current === visible) return;
    prevVisibleRef.current = visible;

    const target = visible ? clampedWidth : 0;
    if (reduceMotion) {
      panel.resize(target);
      setAnimating(false);
      return;
    }

    setAnimating(true);
    const from = panel.getSize().inPixels;
    const controls = animate(from, target, {
      duration: 0.24,
      ease: EASE_DRAWER,
      onUpdate: (v) => panel.resize(v),
      onComplete: () => setAnimating(false),
    });
    return () => {
      controls.stop();
      setAnimating(false);
    };
  }, [visible, clampedWidth, reduceMotion]);

  // Sync panel size if store settings change while visible (e.g. disk load or settings reset)
  useEffect(() => {
    if (!visible || isTransitioning || !panelRef.current) return;
    const current = panelRef.current.getSize().inPixels;
    if (Math.abs(current - clampedWidth) > 2) {
      panelRef.current.resize(clampedWidth);
    }
  }, [clampedWidth, visible, isTransitioning]);

  return (
    <ResizablePanelGroup
      orientation="horizontal"
      onLayoutChanged={(_layout, meta) => {
        // Save layout only when user directly moves or releases the separator
        if (meta.isUserInteraction && visible && !isTransitioning && panelRef.current) {
          const px = panelRef.current.getSize().inPixels;
          if (px > 0) {
            onResize(Math.round(px));
          }
        }
      }}
    >
      <ResizablePanel
        panelRef={panelRef}
        defaultSize={visible ? clampedWidth : 0}
        minSize={allowZero ? 0 : 250}
        maxSize={450}
        groupResizeBehavior="preserve-pixel-size"
        className="overflow-hidden"
      >
        <div
          className="h-full w-full overflow-hidden"
          inert={!visible || undefined}
          aria-hidden={!visible || undefined}
        >
          <div
            className="h-full transition-opacity duration-200"
            style={{
              minWidth: isTransitioning || !visible ? clampedWidth : undefined,
              opacity: visible ? 1 : 0,
            }}
          >
            <Sidebar />
          </div>
        </div>
      </ResizablePanel>
      <ResizableHandle
        disabled={!visible || isTransitioning}
        className={cn(
          "z-10 w-0 bg-transparent transition-opacity duration-200 after:w-2",
          (!visible || isTransitioning) && "pointer-events-none opacity-0 after:hidden",
        )}
      />
      <ResizablePanel>
        <main className="border-border bg-background flex h-full flex-col overflow-hidden rounded-tl-2xl border-t border-l">
          <Toolbar />
          <TabsAndMain />
        </main>
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}

function TabsAndMain() {
  const tabs = useStore((s) => s.tabs);
  const activeTabId = useStore((s) => s.activeTabId);
  const findOpen = useStore((s) => s.findOpen);
  return (
    <>
      {tabs.length > 0 && <TabBar />}
      <div className="relative flex-1 overflow-hidden">
        {findOpen && activeTabId && <FindBar />}
        {activeTabId ? <ViewerRouter /> : <WelcomeScreen />}
      </div>
    </>
  );
}

export function AppShell() {
  const sidebarVisible = useStore((s) => s.sidebarVisible);
  const sidebarWidth = useStore((s) => s.settings.sidebarWidth);
  const updateSettings = useStore((s) => s.updateSettings);
  const quickOpenOpen = useStore((s) => s.quickOpenOpen);
  const recentOpen = useStore((s) => s.recentOpen);
  const projectSearchOpen = useStore((s) => s.projectSearchOpen);

  return (
    <>
      {quickOpenOpen && <QuickOpen />}
      {recentOpen && <RecentDialog />}
      <SettingsDialog />
      {projectSearchOpen && <ProjectSearch />}
      <UnsavedChangesDialog />
      <div className="bg-muted/60 dark:bg-sidebar text-foreground flex h-full w-full flex-col overflow-hidden">
        <TitleBar />
        <div className="min-h-0 flex-1 overflow-hidden">
          <SidebarPane
            visible={sidebarVisible}
            width={sidebarWidth}
            onResize={(px) => updateSettings({ sidebarWidth: px })}
          />
        </div>
      </div>
    </>
  );
}
