import { Clock, FilePlus, FileText, Folder, FolderOpen, X } from "lucide-react";
import { useTranslations } from "use-intl";

import { Button } from "@kumix/ui/ui/button";
import { useStore } from "@/stores/app-store";

const SHORTCUT_KEYS = [
  { keys: "Ctrl+O", keyId: "openFile" },
  { keys: "Ctrl+Shift+O", keyId: "openFolder" },
  { keys: "Ctrl+P", keyId: "quickOpen" },
  { keys: "Ctrl+R", keyId: "openRecent" },
  { keys: "Ctrl+B", keyId: "toggleSidebar" },
  { keys: "Ctrl+F", keyId: "findInFile" },
  { keys: "Ctrl+H", keyId: "findReplace" },
  { keys: "Ctrl+Shift+F", keyId: "projectSearch" },
  { keys: "Ctrl+S", keyId: "save" },
  { keys: "Ctrl+Shift+S", keyId: "saveAs" },
  { keys: "Ctrl+Shift+V", keyId: "markdownPreview" },
  { keys: "Ctrl+W", keyId: "closeTab" },
  { keys: "Ctrl+Tab", keyId: "nextTab" },
  { keys: "Ctrl+Shift+Tab", keyId: "prevTab" },
  { keys: "Ctrl+= / - / 0", keyId: "fontSize" },
  { keys: "Ctrl+,", keyId: "settings" },
  { keys: "F11", keyId: "fullscreen" },
] as const;

export function WelcomeScreen() {
  const t = useTranslations("Welcome");
  const appT = useTranslations("App");
  const recents = useStore((s) => s.recents);
  const openFile = useStore((s) => s.openFile);
  const openFolder = useStore((s) => s.openFolder);
  const openFolderPicker = useStore((s) => s.openFolderPicker);
  const openFilePicker = useStore((s) => s.openFilePicker);
  const removeRecent = useStore((s) => s.removeRecent);

  const recentDirs = recents.filter((r) => r.isDir).slice(0, 5);
  const recentFiles = recents.filter((r) => !r.isDir).slice(0, 5);
  const hasRecents = recentDirs.length > 0 || recentFiles.length > 0;

  return (
    <div className="from-background to-muted/30 flex h-full flex-col items-center justify-center overflow-auto overscroll-none bg-linear-to-b p-8">
      <h1 className="text-4xl font-bold tracking-tight">{appT("name")}</h1>
      <p className="text-muted-foreground mt-1.5 text-base">{appT("tagline")}</p>

      <div className="mt-8 flex gap-2.5">
        <Button size="lg" className="h-10 px-5" onClick={() => void openFilePicker()}>
          <FilePlus className="size-4" />
          {t("openFile")}
        </Button>
        <Button
          size="lg"
          variant="outline"
          className="h-10 px-5"
          onClick={() => void openFolderPicker()}
        >
          <FolderOpen className="size-4" />
          {t("openFolder")}
        </Button>
      </div>

      <div className="mt-12 grid w-full max-w-3xl grid-cols-1 gap-8 md:grid-cols-3">
        {hasRecents && (
          <>
            {recentDirs.length > 0 && (
              <div>
                <h3 className="text-muted-foreground mb-2.5 flex items-center gap-2 text-xs font-semibold tracking-wide uppercase">
                  <Folder className="size-3.5" />
                  {t("recentProjects")}
                </h3>
                <div className="space-y-0.5">
                  {recentDirs.map((r) => (
                    <div
                      key={r.path}
                      className="group hover:bg-accent flex w-full items-center justify-between rounded-md pr-1 transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => openFolder(r.path)}
                        title={r.path}
                        className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-1.5 text-[13px]"
                      >
                        <Folder className="text-muted-foreground size-3.5 shrink-0" />
                        <span className="truncate text-left">{r.name}</span>
                      </button>
                      <button
                        type="button"
                        title={t("removeFromRecents")}
                        aria-label={t("removeFromRecents")}
                        onClick={(e) => {
                          e.stopPropagation();
                          removeRecent(r.path);
                        }}
                        className="text-muted-foreground hover:bg-background/80 hover:text-foreground rounded p-1 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                      >
                        <X className="size-3 shrink-0" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {recentFiles.length > 0 && (
              <div>
                <h3 className="text-muted-foreground mb-2.5 flex items-center gap-2 text-xs font-semibold tracking-wide uppercase">
                  <FileText className="size-3.5" />
                  {t("recentFiles")}
                </h3>
                <div className="space-y-0.5">
                  {recentFiles.map((r) => (
                    <div
                      key={r.path}
                      className="group hover:bg-accent flex w-full items-center justify-between rounded-md pr-1 transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => openFile(r.path)}
                        title={r.path}
                        className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-1.5 text-[13px]"
                      >
                        <FileText className="text-muted-foreground size-3.5 shrink-0" />
                        <span className="truncate text-left">{r.name}</span>
                      </button>
                      <button
                        type="button"
                        title={t("removeFromRecents")}
                        aria-label={t("removeFromRecents")}
                        onClick={(e) => {
                          e.stopPropagation();
                          removeRecent(r.path);
                        }}
                        className="text-muted-foreground hover:bg-background/80 hover:text-foreground rounded p-1 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                      >
                        <X className="size-3 shrink-0" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        <div className={hasRecents ? "" : "md:col-span-3"}>
          <h3 className="text-muted-foreground mb-2.5 flex items-center gap-2 text-xs font-semibold tracking-wide uppercase">
            <Clock className="size-3.5" />
            {t("shortcuts")}
          </h3>
          <div className="space-y-1">
            {SHORTCUT_KEYS.map((s) => (
              <div key={s.keys} className="flex items-center justify-between text-[13px]">
                <span className="text-muted-foreground">{t(`shortcut.${s.keyId}`)}</span>
                <kbd className="border-border bg-muted text-muted-foreground rounded border px-1.5 py-0.5 font-mono text-[10px]">
                  {s.keys}
                </kbd>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
