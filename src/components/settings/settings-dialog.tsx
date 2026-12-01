import { useState } from "react";
import {
  CheckCircle2,
  Download,
  Loader2,
  Palette,
  RefreshCw,
  RotateCcw,
  Ruler,
  Save,
  Settings,
  Sparkles,
  Type,
} from "lucide-react";

import { BubbleSlider } from "@kumix/ui/motion/range-slider-bubble";
import {
  MorphSelect,
  MorphSelectContent,
  MorphSelectItem,
  MorphSelectTrigger,
  MorphSelectValue,
} from "@kumix/ui/motion/select-morph";
import { Switch } from "@kumix/ui/motion/switch";
import { Button } from "@kumix/ui/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@kumix/ui/ui/dialog";
import { formatBytes } from "@/lib/utils";
import { useStore } from "@/stores/app-store";
import type { CodeTheme } from "@/types";

const CODE_THEME_OPTIONS: { value: CodeTheme; label: string }[] = [
  { value: "auto", label: "Auto (follow theme)" },
  { value: "github-dark", label: "GitHub Dark" },
  { value: "github-light", label: "GitHub Light" },
  { value: "one-dark-pro", label: "One Dark Pro" },
  { value: "dracula", label: "Dracula" },
  { value: "nord", label: "Nord" },
  { value: "vitesse-dark", label: "Vitesse Dark" },
  { value: "vitesse-light", label: "Vitesse Light" },
  { value: "catppuccin-mocha", label: "Catppuccin Mocha" },
  { value: "catppuccin-latte", label: "Catppuccin Latte" },
  { value: "monokai", label: "Monokai" },
];

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-muted-foreground pt-4 pb-1 text-xs font-medium tracking-wide uppercase">
      {children}
    </p>
  );
}

function SettingRow({
  icon: Icon,
  label,
  hint,
  children,
}: {
  icon: typeof Type;
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <div className="flex items-center gap-3">
        <div className="bg-muted/60 flex size-8 items-center justify-center rounded-lg">
          <Icon className="text-muted-foreground size-4" />
        </div>
        <div>
          <p className="text-sm font-medium">{label}</p>
          {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
        </div>
      </div>
      {children}
    </div>
  );
}

export function SettingsDialog() {
  const open = useStore((s) => s.settingsOpen);
  const setOpen = useStore((s) => s.setSettingsOpen);
  const settings = useStore((s) => s.settings);
  const updateSettings = useStore((s) => s.updateSettings);
  const resetSettings = useStore((s) => s.resetSettings);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        showCloseButton
        className="border-border w-140 max-w-[92vw] gap-0 overflow-hidden rounded-xl p-0 sm:max-w-[92vw]"
      >
        <DialogTitle className="sr-only">Settings</DialogTitle>
        <div className="border-border flex items-center gap-2 border-b px-5 py-4">
          <Settings className="text-muted-foreground size-5" />
          <h2 className="text-base font-semibold">Settings</h2>
        </div>

        <div className="max-h-[70vh] overflow-y-auto px-5 pb-4">
          <SectionTitle>Editor</SectionTitle>
          <SettingRow icon={Type} label="Font size" hint={`${settings.fontSize}px`}>
            <div className="w-52">
              <BubbleSlider
                aria-label="Font size"
                value={settings.fontSize}
                onValueChange={(fontSize) => updateSettings({ fontSize })}
                min={10}
                max={28}
                step={1}
                format={(v) => `${v}px`}
                className="h-12 px-3 pb-3"
              />
            </div>
          </SettingRow>
          <div className="border-border border-t" />
          <SettingRow icon={Ruler} label="Line height" hint={`${settings.lineHeight.toFixed(2)}`}>
            <div className="w-52">
              <BubbleSlider
                aria-label="Line height"
                value={settings.lineHeight}
                onValueChange={(lineHeight) => updateSettings({ lineHeight })}
                min={1}
                max={3}
                step={0.05}
                format={(v) => v.toFixed(2)}
                className="h-12 px-3 pb-3"
              />
            </div>
          </SettingRow>
          <div className="border-border border-t" />
          <SettingRow icon={Type} label="Line numbers" hint="Show line numbers in code viewer">
            <Switch
              ariaLabel="Line numbers"
              checked={settings.showLineNumbers}
              onCheckedChange={(v) => updateSettings({ showLineNumbers: v })}
            />
          </SettingRow>
          <div className="border-border border-t" />
          <SettingRow icon={Type} label="Word wrap" hint="Wrap long lines">
            <Switch
              ariaLabel="Word wrap"
              checked={settings.wordWrap}
              onCheckedChange={(v) => updateSettings({ wordWrap: v })}
            />
          </SettingRow>
          <div className="border-border border-t" />
          <SettingRow icon={Type} label="Auto refresh" hint="Reload files on external change">
            <Switch
              ariaLabel="Auto refresh"
              checked={settings.autoRefresh}
              onCheckedChange={(v) => updateSettings({ autoRefresh: v })}
            />
          </SettingRow>
          <div className="border-border border-t" />
          <SettingRow icon={Save} label="Markdown default mode" hint="Initial mode for .md files">
            <div className="w-52">
              <MorphSelect
                value={settings.markdownDefaultMode}
                onValueChange={(v) =>
                  updateSettings({
                    markdownDefaultMode: v as "source" | "preview",
                  })
                }
              >
                <MorphSelectTrigger>
                  <MorphSelectValue />
                </MorphSelectTrigger>
                <MorphSelectContent>
                  <MorphSelectItem value="source">Editable source</MorphSelectItem>
                  <MorphSelectItem value="preview">Rendered preview</MorphSelectItem>
                </MorphSelectContent>
              </MorphSelect>
            </div>
          </SettingRow>

          <SectionTitle>Code Theme</SectionTitle>
          <SettingRow icon={Palette} label="Syntax highlighting" hint="Shiki color scheme">
            <div className="w-52">
              <MorphSelect
                value={settings.codeTheme}
                onValueChange={(v) => updateSettings({ codeTheme: v as CodeTheme })}
              >
                <MorphSelectTrigger>
                  <MorphSelectValue placeholder="Select theme..." />
                </MorphSelectTrigger>
                <MorphSelectContent className="**:[[role=listbox]]:max-h-44 **:[[role=listbox]]:overflow-y-auto **:[[role=listbox]]:overscroll-none">
                  {CODE_THEME_OPTIONS.map((item) => (
                    <MorphSelectItem key={item.value} value={item.value}>
                      {item.label}
                    </MorphSelectItem>
                  ))}
                </MorphSelectContent>
              </MorphSelect>
            </div>
          </SettingRow>

          <SectionTitle>Application & Updates</SectionTitle>
          <SettingRow
            icon={RefreshCw}
            label="Auto-update"
            hint="Check on launch, download & install in the background, restart when ready"
          >
            <Switch
              ariaLabel="Auto-update"
              checked={settings.autoUpdate}
              onCheckedChange={(v) => updateSettings({ autoUpdate: v })}
            />
          </SettingRow>
          <div className="border-border border-t" />
          <UpdateCheckerRow />
        </div>

        <div className="border-border bg-muted/20 flex items-center justify-between border-t px-5 py-3">
          <Button
            variant="ghost"
            size="sm"
            onClick={resetSettings}
            className="text-muted-foreground hover:text-foreground text-xs"
          >
            <RotateCcw className="mr-1.5 size-3.5" />
            Reset to defaults
          </Button>
          <Button variant="outline" size="sm" onClick={() => setOpen(false)}>
            Close
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function UpdateCheckerRow() {
  // Local state only covers the manual check; download/install/relaunch go
  // through the store's installUpdate (shared with the status-bar badge),
  // which enforces the dirty-tab guard before relaunching.
  const [status, setStatus] = useState<"idle" | "checking" | "latest">("idle");
  const [checkError, setCheckError] = useState<string | null>(null);
  const updateAvailable = useStore((s) => s.updateAvailable);
  const updateProgress = useStore((s) => s.updateProgress);
  const updatePendingRestart = useStore((s) => s.updatePendingRestart);
  const updateError = useStore((s) => s.updateError);
  const checkForUpdates = useStore((s) => s.checkForUpdates);
  const installUpdate = useStore((s) => s.installUpdate);

  const handleCheckUpdate = async () => {
    setStatus("checking");
    setCheckError(null);
    try {
      const available = await checkForUpdates();
      setStatus(available ? "idle" : "latest");
    } catch (err) {
      setStatus("idle");
      setCheckError(err instanceof Error ? err.message : "Failed to check for updates");
    }
  };

  const busy = !!updateProgress;
  const statusText =
    status === "checking"
      ? "Checking for new releases..."
      : checkError
        ? checkError
        : updateError
          ? updateError
          : updateProgress
            ? `Downloading update — ${formatBytes(updateProgress.received)}${
                updateProgress.total ? ` / ${formatBytes(updateProgress.total)}` : ""
              }`
            : updatePendingRestart
              ? `v${updateAvailable} downloaded — restart to install`
              : updateAvailable
                ? `Update available: v${updateAvailable}`
                : status === "latest"
                  ? "You're on the latest version"
                  : "Check GitHub Releases for updates";

  return (
    <div className="flex flex-col gap-2 py-3">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="bg-muted/60 flex size-8 items-center justify-center rounded-lg">
            <Sparkles className="text-muted-foreground size-4" />
          </div>
          <div>
            <p className="text-sm font-medium">LightRead v{__APP_VERSION__}</p>
            <p className="text-muted-foreground text-xs">{statusText}</p>
          </div>
        </div>
        <div>
          {updateAvailable && !busy ? (
            <Button size="sm" onClick={() => void installUpdate()} className="gap-1.5">
              {updatePendingRestart ? (
                <>
                  <RotateCcw className="size-3.5" />
                  Restart to update
                </>
              ) : (
                <>
                  <Download className="size-3.5" />
                  Update to v{updateAvailable}
                </>
              )}
            </Button>
          ) : (
            <Button
              variant="outline"
              size="sm"
              disabled={status === "checking" || busy}
              onClick={handleCheckUpdate}
              className="gap-1.5"
            >
              {status === "checking" || busy ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : status === "latest" ? (
                <CheckCircle2 className="size-3.5 text-emerald-500" />
              ) : (
                <RefreshCw className="size-3.5" />
              )}
              {status === "checking"
                ? "Checking..."
                : busy
                  ? "Updating..."
                  : status === "latest"
                    ? "Up to date"
                    : "Check updates"}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
