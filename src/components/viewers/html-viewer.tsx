import { Code2, Eye } from "lucide-react";
import { useTranslations } from "use-intl";

import { CodeViewer } from "@/components/viewers/code-viewer";
import { cn } from "@/lib/utils";
import { useStore } from "@/stores/app-store";

interface HtmlViewerProps {
  content: string;
  tabId?: string;
  draft?: string;
  readOnly?: boolean;
  onCursor?: (line: number, col: number) => void;
}

export function HtmlViewer({ content, tabId, draft, readOnly, onCursor }: HtmlViewerProps) {
  const t = useTranslations("Viewer");
  const settings = useStore((s) => s.settings);
  // Preview/Source mode persists per tab (survives remounts on tab switch).
  const previewMode = useStore((s) =>
    tabId ? (s.tabs.find((t) => t.id === tabId)?.previewMode ?? true) : true,
  );
  const setPreviewMode = useStore((s) => s.setPreviewMode);
  const mode: "preview" | "source" = previewMode ? "preview" : "source";
  const setMode = (m: "preview" | "source") => {
    if (tabId) setPreviewMode(tabId, m === "preview");
  };

  return (
    <div className="bg-background flex h-full flex-col">
      <div className="border-border flex items-center gap-1 border-b px-3 py-1.5">
        <button
          onClick={() => setMode("preview")}
          className={cn(
            "inline-flex h-7 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors",
            mode === "preview"
              ? "bg-accent text-foreground"
              : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
          )}
        >
          <Eye className="size-3.5" />
          {t("preview")}
        </button>
        <button
          onClick={() => setMode("source")}
          className={cn(
            "inline-flex h-7 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors",
            mode === "source"
              ? "bg-accent text-foreground"
              : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
          )}
        >
          <Code2 className="size-3.5" />
          {t("source")}
        </button>
      </div>
      <div className="flex-1 overflow-hidden">
        {mode === "preview" ? (
          // SECURITY: sandbox="" (no permissions) — HTML content is user-supplied.
          // Never add allow-scripts or allow-same-origin.
          <iframe
            srcDoc={draft ?? content}
            sandbox=""
            className="h-full w-full border-0 bg-white"
            title="HTML Preview"
          />
        ) : (
          <CodeViewer
            content={content}
            language="html"
            showLineNumbers={settings.showLineNumbers}
            wordWrap={settings.wordWrap}
            fontSize={settings.fontSize}
            lineHeight={settings.lineHeight}
            codeTheme={settings.codeTheme}
            tabId={tabId}
            draft={draft}
            readOnly={readOnly}
            onCursor={onCursor}
          />
        )}
      </div>
    </div>
  );
}
