import {
  createElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { Code2, Eye, ListTree } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useTranslations } from "use-intl";

import { CopyButton } from "@kumix/ui/motion/copy-button";
import { TextEditor } from "@/components/viewers/text-editor";
import { useIsDark } from "@/hooks/use-is-dark";
import { ensureLang, getHighlighter, themeForDark } from "@/lib/shiki";
import { openSafeExternalUrl } from "@/lib/tauri-api";
import { cn, createSlugger, resolveRelative, slugify } from "@/lib/utils";
import { useStore } from "@/stores/app-store";
import type { LoadedFile } from "@/types";

interface MarkdownViewerProps {
  file: LoadedFile;
  tabId: string;
  draft: string | undefined;
  previewMode: boolean;
}

interface TocEntry {
  level: number;
  text: string;
  id: string;
}

interface FrontmatterData {
  raw: string;
  pairs: [string, string][];
}

/** Split leading `---` YAML frontmatter off the markdown body. */
function splitFrontmatter(md: string): { frontmatter: FrontmatterData | null; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(md);
  if (!m) return { frontmatter: null, body: md };
  const pairs: [string, string][] = [];
  for (const line of m[1].split("\n")) {
    const kv = /^([\w$.-]+):\s*(.*)$/.exec(line.trim());
    if (kv) pairs.push([kv[1], kv[2].replace(/^["']|["']$/g, "")]);
  }
  return { frontmatter: { raw: m[1], pairs }, body: md.slice(m[0].length) };
}

/** Extract h2-h3 (skipping fenced code blocks) with deduplicated anchor IDs across h1-h6. */
function extractToc(md: string): TocEntry[] {
  const out: TocEntry[] = [];
  const nextSlug = createSlugger();
  let inCode = false;
  for (const line of md.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) inCode = !inCode;
    if (inCode) continue;
    const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (m) {
      const level = m[1].length;
      const text = m[2]
        .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
        .replace(/[*_`~]/g, "")
        .trim();
      const id = nextSlug(text);
      if (level === 2 || level === 3) {
        out.push({ level, text, id });
      }
    }
  }
  return out;
}

export function MarkdownViewer({ file, tabId, draft, previewMode }: MarkdownViewerProps) {
  const t = useTranslations("Viewer");
  const setPreviewMode = useStore((s) => s.setPreviewMode);
  const openFile = useStore((s) => s.openFile);
  const fontSize = useStore((s) => s.settings.fontSize);
  const lineHeight = useStore((s) => s.settings.lineHeight);
  const containerRef = useRef<HTMLDivElement>(null);
  const [showToc, setShowToc] = useState(true);
  const [activeId, setActiveId] = useState("");

  const content = draft ?? file.content;

  // Split YAML frontmatter (--- ... ---) off the body before rendering.
  const { frontmatter, body } = useMemo(() => splitFrontmatter(content), [content]);

  const toggle = useCallback(
    (preview: boolean) => setPreviewMode(tabId, preview),
    [setPreviewMode, tabId],
  );

  const handleLinkClick = useCallback(
    (e: React.MouseEvent, href: string) => {
      e.preventDefault();
      if (href.startsWith("#")) {
        const raw = href.slice(1);
        let decoded = raw;
        try {
          decoded = decodeURIComponent(raw);
        } catch {
          // keep raw fragment
        }
        const el =
          containerRef.current?.querySelector(`[data-anchor="${CSS.escape(decoded)}"]`) ??
          containerRef.current?.querySelector(`[data-anchor="${CSS.escape(slugify(decoded))}"]`);
        el?.scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }
      const resolved = resolveRelative(file.path, href.split("#")[0]);
      if (resolved) openFile(resolved, { recordRecent: false });
      else openSafeExternalUrl(href).catch(() => {});
    },
    [file.path, openFile],
  );

  const initialToc = useMemo(() => extractToc(body), [body]);
  const [toc, setToc] = useState<TocEntry[]>(initialToc);

  const scrollToAnchor = useCallback((id: string) => {
    const el = containerRef.current?.querySelector(`[data-anchor="${CSS.escape(id)}"]`);
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
    setActiveId(id); // optimistic: spy confirms once scroll settles
  }, []);

  const components = useMemo(
    () => ({
      a: ({ href, children, ...rest }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
        <a href={href} onClick={(e) => href && handleLinkClick(e, href)} {...rest}>
          {children}
        </a>
      ),
      img: ({ src, alt, ...rest }: React.ImgHTMLAttributes<HTMLImageElement>) => {
        let url = src;
        if (typeof src === "string" && !/^(https?|data|asset):/i.test(src)) {
          // Resolve ./ ../ against the markdown file's directory (client-side;
          // upgrade path: shared Rust resolver if Windows edge cases appear).
          const resolved = resolveRelative(file.path, src);
          if (resolved) url = convertFileSrc(resolved);
        }
        return <img src={url} alt={alt} loading="lazy" {...rest} />;
      },
      // Shiki-highlighted code blocks (fallback: plain pre until ready).
      pre: ({ children }: React.HTMLAttributes<HTMLPreElement>) => (
        <ShikiBlock>{children}</ShikiBlock>
      ),
      h1: heading("h1", t),
      h2: heading("h2", t),
      h3: heading("h3", t),
      h4: heading("h4", t),
      h5: heading("h5", t),
      h6: heading("h6", t),
    }),
    [handleLinkClick, file.path, t],
  );

  const markdown = useMemo(
    () => (
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components as never}>
        {body}
      </ReactMarkdown>
    ),
    [components, body],
  );

  // Assign unique GitHub-style data-anchor IDs across all rendered headings so
  // duplicate titles (e.g. repeated ### subheadings) jump & highlight individually.
  // biome-ignore lint/correctness/useExhaustiveDependencies: markdown changes when body/components update DOM headings
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!previewMode || !container) {
      setToc(initialToc);
      return;
    }
    const nextSlug = createSlugger();
    const domToc: TocEntry[] = [];
    for (const el of container.querySelectorAll<HTMLElement>("[data-base-anchor]")) {
      const id = nextSlug(el.dataset.baseAnchor ?? "", true);
      el.dataset.anchor = id;
      if (el.tagName === "H2" || el.tagName === "H3") {
        domToc.push({
          level: el.tagName === "H2" ? 2 : 3,
          text: el.dataset.headingText ?? "",
          id,
        });
      }
    }
    setToc(domToc);
  }, [previewMode, markdown, initialToc]);

  // Scroll-spy: last heading scrolled past = active TOC entry.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-attach after markdown DOM headings update
  useEffect(() => {
    const container = containerRef.current;
    if (!previewMode || !container) return;
    const update = () => {
      const headings = [...container.querySelectorAll("[data-anchor]")] as HTMLElement[];
      // At/near bottom (short last section can never reach the line): last heading wins.
      if (container.scrollTop + container.clientHeight >= container.scrollHeight - 4) {
        setActiveId(headings[headings.length - 1]?.dataset.anchor ?? "");
        return;
      }
      let current = "";
      for (const h of headings) {
        const top = h.getBoundingClientRect().top - container.getBoundingClientRect().top;
        if (top <= 120) current = h.dataset.anchor ?? "";
        else break;
      }
      setActiveId(current);
    };
    update();
    container.addEventListener("scroll", update, { passive: true });
    return () => container.removeEventListener("scroll", update);
  }, [previewMode, markdown]);

  return (
    <div className="bg-background flex h-full flex-col">
      <div className="border-border flex h-10 shrink-0 items-center gap-1 border-b px-3">
        <ModeButton
          active={previewMode}
          onClick={() => toggle(true)}
          icon={<Eye className="size-3.5" />}
        >
          {t("preview")}
        </ModeButton>
        <ModeButton
          active={!previewMode}
          onClick={() => toggle(false)}
          icon={<Code2 className="size-3.5" />}
        >
          {t("source")}
        </ModeButton>
        {draft !== undefined && draft !== file.content && (
          <span className="text-muted-foreground ml-2 text-xs">{t("unsavedChanges")}</span>
        )}
        {previewMode && toc.length >= 3 && (
          <>
            <span className="flex-1" />
            <ModeButton
              active={showToc}
              onClick={() => setShowToc((v) => !v)}
              icon={<ListTree className="size-3.5" />}
              className="hidden lg:inline-flex"
            >
              {t("outline")}
            </ModeButton>
          </>
        )}
      </div>
      <div className="flex min-h-0 flex-1">
        <div
          ref={containerRef}
          className={cn(
            "min-h-0 flex-1",
            previewMode
              ? "markdown-body prose dark:prose-invert max-w-none overflow-y-auto"
              : "overflow-hidden",
          )}
          data-viewer-content={previewMode || undefined}
        >
          {previewMode ? (
            <div
              className="mx-auto max-w-3xl px-8 py-8"
              style={{ fontSize: `${fontSize}px`, lineHeight }}
            >
              {frontmatter && <Frontmatter data={frontmatter} />}
              {markdown}
            </div>
          ) : (
            <TextEditor tabId={tabId} content={content} readOnly={file.truncated || file.lossy} />
          )}
        </div>
        {previewMode && showToc && toc.length >= 3 && (
          <nav className="border-border hidden w-56 shrink-0 overflow-y-auto border-l px-4 py-6 text-sm lg:block">
            <p className="text-muted-foreground mb-2 text-xs font-semibold tracking-wide uppercase">
              {t("onThisPage")}
            </p>
            <ul className="space-y-1">
              {toc.map((h) => (
                <li key={h.id}>
                  <button
                    type="button"
                    onClick={() => scrollToAnchor(h.id)}
                    className={cn(
                      "text-muted-foreground hover:text-foreground block w-full truncate text-left transition-colors",
                      h.level === 2 && "font-medium",
                      h.level === 3 && "pl-3 text-[13px]",
                      h.id === activeId && "text-primary",
                    )}
                    title={h.text}
                  >
                    {h.text}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </div>
    </div>
  );
}

function ModeButton({
  active,
  onClick,
  icon,
  children,
  className,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors",
        active
          ? "bg-accent text-foreground"
          : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
        className,
      )}
    >
      {icon}
      {children}
    </button>
  );
}

// Build heading renderers that expose data-anchor + hover anchor link (GitHub-style).
function heading(
  tag: "h1" | "h2" | "h3" | "h4" | "h5" | "h6",
  t: ReturnType<typeof useTranslations<"Viewer">>,
) {
  const Component = ({ children, ...rest }: React.HTMLAttributes<HTMLHeadingElement>) => {
    const text = extractText(children);
    const id = slugify(text);
    const headingRef = useRef<HTMLHeadingElement>(null);
    const [copied, setCopied] = useState(false);
    return createElement(
      tag,
      {
        ...rest,
        ref: headingRef,
        "data-base-anchor": id,
        "data-anchor": id,
        "data-heading-text": text,
        className: "group relative inline-block w-full",
      },
      children,
      createElement(
        "button",
        {
          type: "button",
          onClick: () => {
            const anchor = headingRef.current?.dataset.anchor ?? id;
            void navigator.clipboard?.writeText(`#${anchor}`).catch(() => {});
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          },
          className:
            "absolute -left-5 top-1/2 -translate-y-1/2 text-muted-foreground/0 transition-colors group-hover:text-muted-foreground hover:!text-foreground",
          title: t("copySectionLink"),
          "aria-label": t("copyAnchorAria", { text }),
        },
        copied ? "✓" : "#",
      ),
    );
  };
  Component.displayName = tag;
  return Component;
}

/** Collapsed-by-default YAML frontmatter panel. */
function Frontmatter({ data }: { data: FrontmatterData }) {
  const t = useTranslations("Viewer");
  const [open, setOpen] = useState(false);
  return (
    <div className="mb-6">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="text-muted-foreground hover:text-foreground text-xs transition-colors"
      >
        {open ? "▾" : "▸"} {t("frontmatterFields", { count: data.pairs.length })}
      </button>
      {open && (
        <dl className="border-border bg-muted/30 mt-2 grid gap-x-4 gap-y-1 rounded-lg border p-3 text-xs sm:grid-cols-[minmax(0,10rem)_1fr]">
          {data.pairs.map(([k, v], idx) => (
            <div
              key={`${k}-${idx}`}
              className="col-span-full grid grid-cols-[minmax(0,10rem)_1fr] gap-x-4"
            >
              <dt className="text-muted-foreground font-mono font-medium">{k}</dt>
              <dd className="font-mono wrap-break-word">{v || "\u2014"}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

function extractText(node: React.ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractText).join("");
  if (typeof node === "object" && "props" in (node as object)) {
    const props = (node as { props?: { children?: React.ReactNode } }).props;
    return extractText(props?.children);
  }
  return "";
}

/** A fenced code block: shiki HTML once loaded, plain pre before that. */
function ShikiBlock({ children }: { children?: React.ReactNode }) {
  const t = useTranslations("Viewer");
  const isDark = useIsDark();
  const [html, setHtml] = useState<string | null>(null);
  const { code, lang } = useMemo(() => extractCode(children), [children]);

  useEffect(() => {
    let alive = true;
    setHtml(null);
    (async () => {
      try {
        const hl = await getHighlighter();
        await ensureLang(hl, lang);
        if (!alive) return;
        const loaded = hl.getLoadedLanguages();
        const resolved = loaded.includes(lang) ? lang : "plaintext";
        setHtml(hl.codeToHtml(code, { lang: resolved, theme: themeForDark(isDark) }));
      } catch {
        // Keep plain <pre><code> fallback if Shiki initialization fails.
      }
    })();
    return () => {
      alive = false;
    };
  }, [code, lang, isDark]);

  return (
    <div className="group relative my-5">
      {lang !== "text" && (
        <span className="bg-muted text-muted-foreground absolute -top-2 left-3 z-10 rounded px-1.5 font-mono text-[10px] tracking-wide uppercase">
          {lang}
        </span>
      )}
      {html ? (
        <div
          className="overflow-hidden rounded-lg [&>pre]:my-0!"
          // biome-ignore lint/security/noDangerouslySetInnerHtml: HTML generated by shiki syntax highlighter
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : (
        <pre className="bg-muted/40 overflow-x-auto rounded-lg p-4 text-[13px] leading-relaxed">
          <code>{code}</code>
        </pre>
      )}
      <CopyButton
        value={code}
        className="bg-background/80 absolute top-2 right-2 size-7 justify-center rounded-md px-0 opacity-0 shadow-sm transition-opacity group-hover:opacity-100"
        title={t("copyCode")}
      />
    </div>
  );
}

/** Pull raw text + language out of react-markdown's code element. */
function extractCode(children: React.ReactNode): { code: string; lang: string } {
  const child = Array.isArray(children) ? children[0] : children;
  let lang = "text";
  if (child && typeof child === "object" && "props" in (child as object)) {
    const props = (child as { props?: { className?: string; children?: React.ReactNode } }).props;
    const m = props?.className ? /language-([\w-]+)/.exec(props.className) : null;
    if (m) lang = m[1].toLowerCase();
    return { code: extractText(props?.children), lang };
  }
  return { code: extractText(children), lang };
}
