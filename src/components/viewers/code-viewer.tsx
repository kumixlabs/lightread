import { useEffect, useMemo, useState } from "react";
import { Eye, Pencil } from "lucide-react";
import type { Highlighter } from "shiki";
import { useTranslations } from "use-intl";

import { Button } from "@kumix/ui/motion/button";
import { CopyButton } from "@kumix/ui/motion/copy-button";
import { TextEditor } from "@/components/viewers/text-editor";
import { useIsDark } from "@/hooks/use-is-dark";
import { CORE_LANGS, ensureLang, ensureTheme, getHighlighter } from "@/lib/shiki";
import { cn } from "@/lib/utils";
import { useStore } from "@/stores/app-store";

const MAX_HIGHLIGHT_LENGTH = 500_000;

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

interface CodeViewerProps {
  content: string;
  language: string;
  showLineNumbers: boolean;
  wordWrap: boolean;
  fontSize: number;
  lineHeight: number;
  codeTheme: string;
  /** Pass to enable the Edit toggle (plain notepad-style editing surface). */
  tabId?: string;
  draft?: string;
  readOnly?: boolean;
}

export function CodeViewer({
  content,
  language,
  showLineNumbers,
  wordWrap,
  fontSize,
  lineHeight,
  codeTheme,
  tabId,
  draft,
  readOnly,
}: CodeViewerProps) {
  const t = useTranslations("Viewer");
  const [highlighter, setHighlighter] = useState<Highlighter | null>(null);
  const isDark = useIsDark();
  const [themeReady, setThemeReady] = useState(true);
  const [highlightFailed, setHighlightFailed] = useState(false);
  const [langReady, setLangReady] = useState(true);
  // Edit mode persists per tab — survives viewer remounts on tab switch.
  const editMode = useStore((s) =>
    tabId ? (s.tabs.find((t) => t.id === tabId)?.editMode ?? false) : false,
  );
  const setEditMode = useStore((s) => s.setEditMode);
  const editing = editMode;
  const setEditing = (v: boolean) => {
    if (tabId) setEditMode(tabId, v);
  };
  // View mode shows the draft (unsaved edits) so it never lags behind edits.
  // Minified JSON is pretty-printed for VIEW ONLY — the edit surface always
  // gets the raw file bytes so saving never silently reformats the file.
  const viewContent = useMemo(() => {
    if (
      language === "json" &&
      draft === undefined &&
      !content.includes("\n") &&
      content.length < 2_000_000
    ) {
      try {
        return JSON.stringify(JSON.parse(content), null, 2);
      } catch {
        // not valid JSON — show as-is
      }
    }
    return draft ?? content;
  }, [language, draft, content]);
  const editContent = draft ?? content;
  const tooLargeToHighlight = viewContent.length >= MAX_HIGHLIGHT_LENGTH;

  useEffect(() => {
    if (tooLargeToHighlight) return;
    getHighlighter()
      .then(setHighlighter)
      .catch(() => setHighlightFailed(true));
  }, [tooLargeToHighlight]);

  const activeTheme = codeTheme === "auto" ? (isDark ? "github-dark" : "github-light") : codeTheme;

  useEffect(() => {
    if (!highlighter || tooLargeToHighlight) return;
    if (activeTheme === "github-dark" || activeTheme === "github-light") {
      setThemeReady(true);
      return;
    }
    let alive = true;
    setThemeReady(false);
    ensureTheme(highlighter, activeTheme).then(() => {
      if (alive) setThemeReady(true);
    });
    return () => {
      alive = false;
    };
  }, [highlighter, activeTheme, tooLargeToHighlight]);

  useEffect(() => {
    if (!highlighter || tooLargeToHighlight) return;
    if (CORE_LANGS.includes(language)) {
      setLangReady(true);
      return;
    }
    let alive = true;
    setLangReady(false);
    ensureLang(highlighter, language).then(() => {
      if (alive) setLangReady(true);
    });
    return () => {
      alive = false;
    };
  }, [highlighter, language, tooLargeToHighlight]);

  const { lines } = useMemo(() => {
    if (highlightFailed || tooLargeToHighlight)
      return {
        lines: viewContent
          .split("\n")
          .map((l, i) => ({ num: i + 1, html: escapeHtml(l) || "&#8203;" })),
      };
    if (!highlighter || !themeReady || !langReady)
      return { lines: [] as { num: number; html: string }[] };
    const loaded = highlighter.getLoadedLanguages();
    const lang = loaded.includes(language) ? language : "plaintext";
    try {
      const result = highlighter.codeToTokens(viewContent, {
        lang: lang as never,
        theme: activeTheme as never,
      });
      return {
        lines: result.tokens.map((line, i) => ({
          num: i + 1,
          html:
            line.length === 0
              ? "&#8203;"
              : line
                  .map((token) => {
                    const escaped = escapeHtml(token.content);
                    const style = token.htmlStyle || (token.color ? `color:${token.color}` : "");
                    return style ? `<span style="${style}">${escaped}</span>` : escaped;
                  })
                  .join(""),
        })),
      };
    } catch {
      return {
        lines: viewContent
          .split("\n")
          .map((l, i) => ({ num: i + 1, html: escapeHtml(l) || "&#8203;" })),
      };
    }
  }, [
    highlighter,
    highlightFailed,
    tooLargeToHighlight,
    viewContent,
    language,
    activeTheme,
    themeReady,
    langReady,
  ]);

  if (
    !highlightFailed &&
    !tooLargeToHighlight &&
    !editing &&
    (!highlighter || !themeReady || !langReady)
  ) {
    return (
      <div className="text-muted-foreground flex h-full items-center justify-center gap-2 text-sm">
        <div className="border-muted-foreground size-4 animate-spin rounded-full border-2 border-t-transparent" />
        {t("loading")}
      </div>
    );
  }

  if (editing && tabId) {
    return (
      <div className="bg-background relative h-full overflow-hidden">
        <Button
          variant="outline"
          size="sm"
          pressScale={0.95}
          onClick={() => setEditing(false)}
          className="bg-background/90 text-muted-foreground hover:text-foreground absolute top-3 right-3 z-10 h-7 rounded-md px-2.5 shadow-sm backdrop-blur"
        >
          <Eye className="size-3.5" />
          {t("view")}
        </Button>
        <TextEditor tabId={tabId} content={editContent} readOnly={readOnly} />
      </div>
    );
  }

  return (
    <div className="bg-background relative h-full overflow-hidden">
      <div className="absolute top-3 right-3 z-10 flex items-center gap-1.5">
        {tabId && !readOnly && (
          <Button
            variant="outline"
            size="sm"
            pressScale={0.95}
            onClick={() => setEditing(true)}
            className="bg-background/90 text-muted-foreground hover:text-foreground h-7 rounded-md px-2.5 shadow-sm backdrop-blur"
          >
            <Pencil className="size-3.5" />
            {t("edit")}
          </Button>
        )}
        <CopyButton
          value={() => viewContent}
          showLabel
          className="bg-background/90 h-7 rounded-md px-2.5 text-xs shadow-sm backdrop-blur"
        />
      </div>
      <div
        className={cn("h-full overflow-auto", wordWrap ? "overflow-x-hidden" : "overflow-x-auto")}
        data-viewer-content
      >
        <pre
          className="min-w-full py-4 font-mono"
          style={{ fontSize: `${fontSize}px`, lineHeight }}
        >
          <code className="block">
            {lines.map((line) => (
              <div key={line.num} className="code-line">
                {showLineNumbers && (
                  <span className="code-line-number select-none">{line.num}</span>
                )}
                <span
                  className={cn(
                    "code-line-content flex-1 pr-4",
                    !showLineNumbers && "pl-4",
                    wordWrap ? "wrap-break-word whitespace-pre-wrap" : "whitespace-pre",
                  )}
                  // biome-ignore lint/security/noDangerouslySetInnerHtml: HTML pre-sanitized by syntax highlighter
                  dangerouslySetInnerHTML={{ __html: line.html }}
                />
              </div>
            ))}
          </code>
        </pre>
      </div>
    </div>
  );
}
