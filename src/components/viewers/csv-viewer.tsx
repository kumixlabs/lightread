import { useMemo, useState } from "react";
import { ChevronDown, Code2, Table } from "lucide-react";
import { useTranslations } from "use-intl";

import { TextEditor } from "@/components/viewers/text-editor";
import { parseCsv } from "@/lib/csv";
import { cn } from "@/lib/utils";
import { useStore } from "@/stores/app-store";

interface CsvViewerProps {
  content: string;
  tabId?: string;
  draft?: string;
  fontSize: number;
  readOnly?: boolean;
}

export function CsvViewer({ content, tabId, draft, fontSize, readOnly }: CsvViewerProps) {
  const t = useTranslations("Viewer");
  const previewMode = useStore((s) =>
    tabId ? (s.tabs.find((t) => t.id === tabId)?.previewMode ?? true) : true,
  );
  const setPreviewMode = useStore((s) => s.setPreviewMode);
  const mode: "table" | "source" = previewMode ? "table" : "source";
  const setMode = (m: "table" | "source") => {
    if (tabId) setPreviewMode(tabId, m === "table");
  };
  const effective = draft ?? content;

  const delimiter = useMemo(() => {
    const firstLine = effective.split("\n")[0] ?? "";
    return (firstLine.match(/\t/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0)
      ? "\t"
      : ",";
  }, [effective]);

  const rows = useMemo(() => parseCsv(effective, delimiter), [effective, delimiter]);
  const [header, ...body] = rows;
  // Render cap: 100k-row CSVs must not freeze the DOM (Load more grows it).
  const [rowLimit, setRowLimit] = useState(1000);
  const visibleBody = body.slice(0, rowLimit);

  return (
    <div className="bg-background flex h-full flex-col">
      {tabId && (
        <div className="border-border flex items-center gap-1 border-b px-3 py-1.5">
          <button
            type="button"
            onClick={() => setMode("table")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
              mode === "table"
                ? "bg-accent text-accent-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Table className="size-3.5" />
            {t("table")}
          </button>
          <button
            type="button"
            onClick={() => setMode("source")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
              mode === "source"
                ? "bg-accent text-accent-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Code2 className="size-3.5" />
            {t("source")}
          </button>
        </div>
      )}
      {mode === "source" && tabId ? (
        <TextEditor tabId={tabId} content={effective} readOnly={readOnly} />
      ) : (
        <div className="min-h-0 flex-1 overflow-auto p-4" data-viewer-content>
          <table className="w-max border-collapse text-left" style={{ fontSize }}>
            {header && (
              <thead className="bg-background sticky top-0 shadow-[0_1px_0_0_var(--border)]">
                <tr>
                  {header.map((cell, i) => (
                    <th
                      key={i}
                      className="border-border border-b px-3 py-1.5 font-semibold whitespace-nowrap"
                    >
                      {cell || "\u00A0"}
                    </th>
                  ))}
                </tr>
              </thead>
            )}
            <tbody>
              {visibleBody.map((r, ri) => (
                <tr key={ri} className={cn(ri % 2 === 1 && "bg-muted/40")}>
                  {r.map((cell, ci) => (
                    <td key={ci} className="border-border px-3 py-1.5 whitespace-nowrap">
                      {cell || "\u00A0"}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {body.length > rowLimit && (
            <button
              type="button"
              onClick={() => setRowLimit((l) => l + 5000)}
              className="border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground mx-auto mt-4 flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs transition-colors"
            >
              <ChevronDown className="size-3.5" />
              {t("showMoreRows", { count: (body.length - rowLimit).toLocaleString() })}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
