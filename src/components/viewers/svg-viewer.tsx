import { Code2, Eye } from "lucide-react";
import { useTranslations } from "use-intl";

import { CodeViewer } from "@/components/viewers/code-viewer";
import { cn } from "@/lib/utils";
import { useStore } from "@/stores/app-store";

interface SvgViewerProps {
  content: string;
  tabId?: string;
  draft?: string;
  readOnly?: boolean;
  onCursor?: (line: number, col: number) => void;
}

export function SvgViewer({ content, tabId, draft, readOnly, onCursor }: SvgViewerProps) {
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
          <div className="flex h-full items-center justify-center overflow-auto p-8">
            {/* ponytail: srcDoc iframe defaults 300×150; svg fills via viewBox or
                stretches. Full-size iframe keeps it sandboxed while using the
                whole viewport. Upgrade path: zoom controls if ever needed. */}
            {/* SECURITY: sandbox="" (no permissions) — SVG content is user-supplied
                and may contain <script>, event handlers, or external references.
                Never add allow-scripts or allow-same-origin. */}
            <iframe
              srcDoc={`<!DOCTYPE html><html><head><style>html,body{margin:0;height:100%;background:transparent}body{display:flex;align-items:center;justify-content:center;overflow:hidden}svg{width:100%;height:100%;max-width:100%;max-height:100%}svg:not([viewBox]){width:auto;height:auto}</style></head><body>${draft ?? content}</body></html>`}
              sandbox=""
              className="h-full w-full border-0 bg-transparent"
              title="SVG Preview"
            />
          </div>
        ) : (
          <CodeViewer
            content={content}
            language="xml"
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
