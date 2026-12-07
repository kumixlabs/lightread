import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";

import { cn, findMatches } from "@/lib/utils";
import { useStore } from "@/stores/app-store";

interface TextEditorProps {
  tabId: string;
  content: string;
  readOnly?: boolean;
}

const MAX_MIRROR_CONTENT_LENGTH = 500_000;
const MAX_MIRROR_LINES = 10_000;

/**
 * Plain notepad-style editing surface with optional synchronized line numbers
 * and find-bar match highlights rendered in a transparent-text overlay layer.
 */
export function TextEditor({ tabId, content, readOnly }: TextEditorProps) {
  const updateDraft = useStore((s) => s.updateDraft);
  const fontSize = useStore((s) => s.settings.fontSize);
  const lineHeight = useStore((s) => s.settings.lineHeight);
  const wordWrap = useStore((s) => s.settings.wordWrap);
  const showLineNumbers = useStore((s) => s.settings.showLineNumbers);
  const findOpen = useStore((s) => s.findOpen);
  const findQuery = useStore((s) => s.findQuery);
  const caseSensitive = useStore((s) => s.findCaseSensitive);
  const findIndex = useStore((s) => s.findIndex);
  const ref = useRef<HTMLTextAreaElement>(null);
  const highlightRef = useRef<HTMLDivElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const lastClientWidthRef = useRef<number>(0);

  // ponytail: skip overlay mirrors for huge contents/line-counts (regex + DOM/measure cost);
  // if it ever matters, highlight/measure only the visible viewport.
  const withinMirrorLimit = useMemo(() => {
    if (content.length >= MAX_MIRROR_CONTENT_LENGTH) return false;
    let count = 1;
    for (let i = 0; i < content.length; i++) {
      if (content.charCodeAt(i) === 10 && ++count > MAX_MIRROR_LINES) return false;
    }
    return true;
  }, [content]);
  const showHighlight = findOpen && !!findQuery && withinMirrorLimit;
  const showGutter = showLineNumbers && withinMirrorLimit;
  const matches = useMemo(
    () => (showHighlight ? findMatches(content, findQuery, caseSensitive) : []),
    [showHighlight, content, findQuery, caseSensitive],
  );
  const lines = useMemo(() => (showGutter ? content.split("\n") : []), [showGutter, content]);

  // Native undo/redo must survive external content swaps (tab switches reuse
  // this component via keys, so a mount-focus is enough — skip if FindBar or ProjectSearch is active).
  useEffect(() => {
    const state = useStore.getState();
    if (!state.findOpen && !state.projectSearchOpen && !state.pendingReveal) {
      ref.current?.focus({ preventScroll: true });
    }
  }, []);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Tab inserts 2 spaces (notepad-like, keeps focus + preserves native undo).
    if (e.key === "Tab" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && !readOnly) {
      e.preventDefault();
      const el = e.currentTarget;
      if (!document.execCommand("insertText", false, "  ")) {
        const { selectionStart: s, selectionEnd: en } = el;
        const next = `${el.value.slice(0, s)}  ${el.value.slice(en)}`;
        updateDraft(tabId, next);
        requestAnimationFrame(() => {
          el.selectionStart = el.selectionEnd = s + 2;
        });
      }
    }
  };

  // Keep overlays aligned with the textarea viewport (including reserving the
  // scrollbar gutters so highlights and line numbers don't drift).
  const syncScroll = useCallback(() => {
    const ta = ref.current;
    if (!ta) return;
    const hl = highlightRef.current;
    if (hl) {
      hl.scrollTop = ta.scrollTop;
      hl.scrollLeft = ta.scrollLeft;
      hl.style.paddingRight = `calc(1rem + ${ta.offsetWidth - ta.clientWidth}px)`;
    }
    const gutter = gutterRef.current;
    if (gutter) {
      gutter.scrollTop = ta.scrollTop;
      gutter.style.paddingBottom = `calc(1rem + ${ta.offsetHeight - ta.clientHeight}px)`;
    }
  }, []);

  // Match each gutter row to its wrapped textarea line height without React re-renders.
  const syncGutterHeights = useCallback(() => {
    const ta = ref.current;
    const gutter = gutterRef.current;
    if (!ta || !gutter || !showGutter) return;

    const gutterItems = gutter.children;
    if (!wordWrap) {
      for (let i = 0; i < gutterItems.length; i++) {
        (gutterItems[i] as HTMLElement).style.height = "";
      }
      syncScroll();
      return;
    }

    const measure = measureRef.current;
    if (!measure) return;
    lastClientWidthRef.current = ta.clientWidth;
    measure.style.width = `${ta.clientWidth}px`;
    const measureItems = measure.children;
    const count = Math.min(gutterItems.length, measureItems.length);
    const heights = new Array<number>(count);
    for (let i = 0; i < count; i++) {
      heights[i] = (measureItems[i] as HTMLElement).getBoundingClientRect().height;
    }
    for (let i = 0; i < count; i++) {
      (gutterItems[i] as HTMLElement).style.height = `${heights[i]}px`;
    }
    syncScroll();
  }, [showGutter, wordWrap, syncScroll]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure wrapped line heights when text or typography changes
  useLayoutEffect(() => {
    syncGutterHeights();
  }, [lines, fontSize, lineHeight, syncGutterHeights]);

  useEffect(() => {
    const ta = ref.current;
    if (!ta || !showGutter) return;
    const observer = new ResizeObserver(() => {
      syncGutterHeights();
    });
    observer.observe(ta);
    return () => observer.disconnect();
  }, [showGutter, syncGutterHeights]);

  const handleScroll = useCallback(() => {
    const ta = ref.current;
    if (ta && showGutter && wordWrap && ta.clientWidth !== lastClientWidthRef.current) {
      syncGutterHeights();
      return;
    }
    syncScroll();
  }, [showGutter, wordWrap, syncGutterHeights, syncScroll]);

  let highlightBody: React.ReactNode = null;
  if (matches.length > 0) {
    const nodes: React.ReactNode[] = [];
    let last = 0;
    for (let i = 0; i < matches.length; i++) {
      const start = matches[i];
      const end = start + findQuery.length;
      if (start > last) nodes.push(content.slice(last, start));
      nodes.push(
        <mark
          key={start}
          data-current={i === findIndex || undefined}
          className="data-current:bg-primary/70 rounded-xs bg-yellow-300/40 text-transparent dark:bg-yellow-500/30"
        >
          {content.slice(start, end)}
        </mark>,
      );
      last = end;
    }
    if (last < content.length) nodes.push(content.slice(last));
    highlightBody = nodes;
  }

  const sharedTypo = showGutter ? "py-4 pr-4 pl-0 font-mono" : "p-4 font-mono";

  return (
    <div data-viewer-content className="bg-background relative flex h-full w-full overflow-hidden">
      {showGutter && (
        <div
          ref={gutterRef}
          data-gutter
          aria-hidden
          onWheel={(e) => {
            if (ref.current) ref.current.scrollTop += e.deltaY;
          }}
          className="text-muted-foreground/50 relative min-w-12 shrink-0 overflow-hidden py-4 pr-4 pl-2 text-right font-mono tabular-nums select-none"
          style={{ fontSize: `${fontSize}px`, lineHeight }}
        >
          {lines.map((_, i) => (
            <div key={i}>{i + 1}</div>
          ))}
        </div>
      )}
      <div className="relative min-w-0 flex-1 overflow-hidden">
        {showGutter && wordWrap && (
          <div
            ref={measureRef}
            aria-hidden
            className="pointer-events-none invisible absolute top-0 left-0 overflow-hidden py-4 pr-4 pl-0 font-mono wrap-break-word whitespace-pre-wrap"
            style={{ fontSize: `${fontSize}px`, lineHeight }}
          >
            {lines.map((line, i) => (
              <div key={i}>{line || "\u200b"}</div>
            ))}
          </div>
        )}
        {showHighlight && (
          <div
            ref={highlightRef}
            aria-hidden
            className={cn(
              "pointer-events-none absolute inset-0 overflow-hidden text-transparent select-none",
              wordWrap && "wrap-break-word",
              sharedTypo,
            )}
            style={{
              fontSize: `${fontSize}px`,
              lineHeight,
              whiteSpace: wordWrap ? "pre-wrap" : "pre",
            }}
          >
            {highlightBody}
            {/* trailing newline so the layer scrolls as tall as the textarea */}
            {"\n"}
          </div>
        )}
        <textarea
          ref={ref}
          data-viewer-content
          value={content}
          onChange={(e) => {
            updateDraft(tabId, e.target.value);
          }}
          onKeyDown={handleKeyDown}
          onScroll={handleScroll}
          spellCheck={false}
          readOnly={readOnly}
          wrap={wordWrap ? "soft" : "off"}
          className={cn(
            "text-foreground absolute inset-0 h-full w-full resize-none bg-transparent outline-none",
            wordWrap && "wrap-break-word",
            sharedTypo,
          )}
          style={{ fontSize: `${fontSize}px`, lineHeight }}
        />
      </div>
    </div>
  );
}
