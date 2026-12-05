import { useCallback, useEffect, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { Maximize, Minimize, ZoomIn, ZoomOut } from "lucide-react";
import { useTranslations } from "use-intl";

import { cn, formatBytes } from "@/lib/utils";
import type { LoadedFile } from "@/types";

interface ImageViewerProps {
  file: LoadedFile;
}

export function ImageViewer({ file }: ImageViewerProps) {
  const t = useTranslations("Viewer");
  const src = `${convertFileSrc(file.path)}?v=${file.modified ?? file.size}`;
  const containerRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [userZoomed, setUserZoomed] = useState(false);
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);

  const dragStart = useRef({ x: 0, y: 0, ox: 0, oy: 0 });

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset load/error/pan state whenever the image source updates
  useEffect(() => {
    setLoading(true);
    setError(false);
    setDims(null);
    setUserZoomed(false);
    setOffset({ x: 0, y: 0 });
  }, [file.path, file.modified, file.size]);

  const fitToWindow = useCallback(() => {
    if (!containerRef.current || !dims) return;
    const cw = containerRef.current.clientWidth;
    const ch = containerRef.current.clientHeight;
    const scale = Math.min(cw / dims.w, ch / dims.h, 1);
    setZoom(scale);
    setOffset({ x: 0, y: 0 });
  }, [dims]);

  const handleLoad = () => {
    setLoading(false);
    if (imgRef.current) {
      setDims({ w: imgRef.current.naturalWidth, h: imgRef.current.naturalHeight });
    }
  };

  const handleError = () => {
    setLoading(false);
    setError(true);
  };

  useEffect(() => {
    if (!loading && dims && !userZoomed) {
      fitToWindow();
    }
  }, [loading, dims, userZoomed, fitToWindow]);

  // Window resizes re-fit unless the user chose a zoom of their own.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const ro = new ResizeObserver(() => {
      if (!userZoomed) fitToWindow();
    });
    ro.observe(container);
    return () => ro.disconnect();
  }, [userZoomed, fitToWindow]);

  const canPan =
    zoom > 1 ||
    (dims !== null &&
      containerRef.current !== null &&
      (dims.w * zoom > containerRef.current.clientWidth ||
        dims.h * zoom > containerRef.current.clientHeight));

  const handleMouseDown = (e: React.MouseEvent) => {
    if (!canPan) return;
    setDragging(true);
    dragStart.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!dragging) return;
    setOffset({
      x: dragStart.current.ox + (e.clientX - dragStart.current.x),
      y: dragStart.current.oy + (e.clientY - dragStart.current.y),
    });
  };

  const handleMouseUp = () => setDragging(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      setUserZoomed(true);
      const factor = e.deltaY < 0 ? 1.15 : 0.85;
      setZoom((z) => Math.min(Math.max(z * factor, 0.1), 10));
    };
    container.addEventListener("wheel", onWheel, { passive: false });
    return () => container.removeEventListener("wheel", onWheel);
  }, []);

  const zoomIn = () => {
    setUserZoomed(true);
    setZoom((z) => Math.min(z * 1.25, 10));
  };
  const zoomOut = () => {
    setUserZoomed(true);
    setZoom((z) => Math.max(z / 1.25, 0.1));
  };
  const actualSize = () => {
    setUserZoomed(true);
    setZoom(1);
    setOffset({ x: 0, y: 0 });
  };
  const reset = () => {
    setUserZoomed(false);
    fitToWindow();
  };

  return (
    <div className="bg-background flex h-full flex-col">
      <div className="border-border flex items-center justify-between gap-2 border-b px-3 py-1.5">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={zoomOut}
            aria-label={t("zoomOut")}
            className="text-muted-foreground hover:bg-accent hover:text-foreground inline-flex h-7 w-7 items-center justify-center rounded transition-colors"
            title={t("zoomOut")}
          >
            <ZoomOut className="size-4" />
          </button>
          <span className="text-muted-foreground min-w-12 text-center text-xs tabular-nums">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={zoomIn}
            aria-label={t("zoomIn")}
            className="text-muted-foreground hover:bg-accent hover:text-foreground inline-flex h-7 w-7 items-center justify-center rounded transition-colors"
            title={t("zoomIn")}
          >
            <ZoomIn className="size-4" />
          </button>
          <div className="bg-border mx-1 h-4 w-px" />
          <button
            type="button"
            onClick={actualSize}
            aria-label={t("actualSize")}
            className="text-muted-foreground hover:bg-accent hover:text-foreground inline-flex h-7 w-7 items-center justify-center rounded transition-colors"
            title={t("actualSize")}
          >
            <Minimize className="size-4" />
          </button>
          <button
            type="button"
            onClick={reset}
            aria-label={t("fitToWindow")}
            className="text-muted-foreground hover:bg-accent hover:text-foreground inline-flex h-7 w-7 items-center justify-center rounded transition-colors"
            title={t("fitToWindow")}
          >
            <Maximize className="size-4" />
          </button>
        </div>
        <span className="text-muted-foreground text-xs">
          {dims ? `${dims.w} \u00D7 ${dims.h} px` : ""}
          {dims ? " \u00B7 " : ""}
          {formatBytes(file.size)}
        </span>
      </div>
      <div
        ref={containerRef}
        className={cn(
          "relative flex flex-1 items-center justify-center overflow-hidden",
          canPan && (dragging ? "cursor-grabbing" : "cursor-grab"),
        )}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
      >
        {loading && (
          <div className="absolute inset-0 flex items-center justify-center">
            <div className="border-muted-foreground h-8 w-8 animate-spin rounded-full border-2 border-t-transparent" />
          </div>
        )}
        {error ? (
          <div className="text-muted-foreground text-sm">{t("imageFailed")}</div>
        ) : (
          <img
            ref={imgRef}
            src={src}
            alt={file.name}
            onLoad={handleLoad}
            onError={handleError}
            draggable={false}
            className="max-w-none select-none"
            style={{
              transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom})`,
              transition: dragging ? "none" : "transform 0.15s ease-out",
              visibility: loading ? "hidden" : "visible",
            }}
          />
        )}
      </div>
    </div>
  );
}
