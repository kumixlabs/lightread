import { FilePlus, FolderOpen } from "lucide-react";
import { useTranslations } from "use-intl";

import { Tooltip, TooltipContent, TooltipTrigger } from "@kumix/ui/motion/tooltip";
import { Button } from "@kumix/ui/ui/button";
import { Breadcrumbs } from "@/components/navigation/breadcrumbs";
import { useStore } from "@/stores/app-store";

export function Toolbar() {
  const t = useTranslations("Toolbar");
  const openFolderPicker = useStore((s) => s.openFolderPicker);
  const openFilePicker = useStore((s) => s.openFilePicker);

  return (
    <div className="border-border bg-background/80 flex h-10 shrink-0 items-center gap-1 border-b pr-2.5 pl-3.5 backdrop-blur-sm">
      <div className="min-w-0 flex-1 overflow-hidden">
        <Breadcrumbs />
      </div>

      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="text-muted-foreground hover:text-foreground size-8"
            aria-label={t("openFolder")}
            onClick={() => void openFolderPicker()}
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
            className="text-muted-foreground hover:text-foreground size-8"
            aria-label={t("openFile")}
            onClick={() => void openFilePicker()}
          >
            <FilePlus className="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{t("openFile")}</TooltipContent>
      </Tooltip>
    </div>
  );
}
