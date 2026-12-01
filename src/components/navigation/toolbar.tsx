import {
  ArrowRight,
  FilePlus,
  FolderOpen,
  PanelLeft,
  PanelLeftClose,
  Settings,
} from "lucide-react";
import { useTranslations } from "use-intl";

import { Tooltip, TooltipContent, TooltipTrigger } from "@kumix/ui/motion/tooltip";
import { Button } from "@kumix/ui/ui/button";
import { Breadcrumbs } from "@/components/navigation/breadcrumbs";
import { useStore } from "@/stores/app-store";

export function Toolbar() {
  const t = useTranslations("Toolbar");
  const toggleSidebar = useStore((s) => s.toggleSidebar);
  const sidebarVisible = useStore((s) => s.sidebarVisible);
  const setSettingsOpen = useStore((s) => s.setSettingsOpen);
  const updateAvailable = useStore((s) => s.updateAvailable);
  const updatePendingRestart = useStore((s) => s.updatePendingRestart);
  const installUpdate = useStore((s) => s.installUpdate);

  const PanelIcon = sidebarVisible ? PanelLeftClose : PanelLeft;

  return (
    <div className="border-border bg-background/80 flex h-11 shrink-0 items-center gap-1 border-b px-2.5 backdrop-blur-sm">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label={t("toggleSidebar")}
            onClick={toggleSidebar}
          >
            <PanelIcon className="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{t("toggleSidebar")}</TooltipContent>
      </Tooltip>

      <div className="min-w-0 flex-1 overflow-hidden">
        <Breadcrumbs />
      </div>

      {updatePendingRestart && updateAvailable && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="default"
              size="sm"
              className="mr-1 h-8 gap-1.5 text-xs"
              onClick={() => void installUpdate()}
            >
              {t("restartToUpdate")}
              <ArrowRight className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            {t("restartToUpdateTooltip", { version: updateAvailable })}
          </TooltipContent>
        </Tooltip>
      )}

      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label={t("openFolder")}
            onClick={() => window.__lightread?.openFolder()}
          >
            <FolderOpen className="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{t("openFolder")}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label={t("openFile")}
            onClick={() => window.__lightread?.openFile()}
          >
            <FilePlus className="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{t("openFile")}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="outline"
            size="icon"
            className="ml-0.5 size-8 shrink-0"
            aria-label={t("settings")}
            onClick={() => setSettingsOpen(true)}
          >
            <Settings className="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{t("settingsTooltip")}</TooltipContent>
      </Tooltip>
    </div>
  );
}
