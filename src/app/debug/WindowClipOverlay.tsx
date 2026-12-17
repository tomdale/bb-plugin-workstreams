/**
 * Full-window crosshair overlay for clipping a screenshot of the current BB
 * window. Drag to select a region, click "Full window" to capture the whole
 * viewport, or press Escape to cancel and return to the feedback composer.
 */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { usePortalScopeProps } from "@/lib/portal-scope";
import type { ClipRect } from "./windowClip.ts";

const MIN_SELECTION_PX = 12;

type Point = { x: number; y: number };

function normalizeRect(start: Point, current: Point): ClipRect {
  const x = Math.min(start.x, current.x);
  const y = Math.min(start.y, current.y);
  const width = Math.abs(current.x - start.x);
  const height = Math.abs(current.y - start.y);
  return { x, y, width, height };
}

export function WindowClipOverlay({
  onSelect,
  onFullWindow,
  onCancel,
}: {
  onSelect: (rect: ClipRect) => void;
  onFullWindow: () => void;
  onCancel: () => void;
}) {
  const portalScope = usePortalScopeProps();
  const [start, setStart] = useState<Point | null>(null);
  const [current, setCurrent] = useState<Point | null>(null);
  const startRef = useRef<Point | null>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onCancel]);

  // Keep pointer and focus events inside the clip overlay from reaching
  // `document`, where an open modal's Radix DismissableLayer or FocusScope
  // (in Workstreams or BB itself) would otherwise treat them as an outside
  // click and close the modal being screenshotted.
  useEffect(() => {
    const stopIfInside = (event: Event) => {
      const root = overlayRef.current;
      if (!root) return;
      const target =
        event.type === "focusout"
          ? (event as FocusEvent).relatedTarget
          : event.target;
      if (target instanceof Node && root.contains(target)) {
        event.stopPropagation();
      }
    };
    const docEl = document.documentElement;
    docEl.addEventListener("pointerdown", stopIfInside);
    docEl.addEventListener("focusin", stopIfInside);
    docEl.addEventListener("focusout", stopIfInside);
    return () => {
      docEl.removeEventListener("pointerdown", stopIfInside);
      docEl.removeEventListener("focusin", stopIfInside);
      docEl.removeEventListener("focusout", stopIfInside);
    };
  }, []);

  const rect = start && current ? normalizeRect(start, current) : null;

  const content = (
    <div
      ref={overlayRef}
      {...portalScope}
      data-ws-feedback-capture-ignore="true"
      data-ws-clip-overlay=""
      role="region"
      aria-label="Clip window screenshot"
      className="pointer-events-auto fixed inset-0 z-[90] cursor-crosshair select-none touch-none"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        if (toolbarRef.current?.contains(event.target as Node)) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        const point = { x: event.clientX, y: event.clientY };
        startRef.current = point;
        setStart(point);
        setCurrent(point);
      }}
      onPointerMove={(event) => {
        if (!startRef.current) return;
        setCurrent({ x: event.clientX, y: event.clientY });
      }}
      onPointerUp={(event) => {
        const origin = startRef.current;
        if (!origin) return;
        const end = { x: event.clientX, y: event.clientY };
        const finalRect = normalizeRect(origin, end);
        startRef.current = null;
        setStart(null);
        setCurrent(null);
        if (
          finalRect.width >= MIN_SELECTION_PX &&
          finalRect.height >= MIN_SELECTION_PX
        ) {
          onSelect(finalRect);
        }
      }}
    >
      {/* Dimmed backdrop while idle; while dragging, the cutout's box-shadow dims everything outside it. */}
      {!rect ? (
        <div className="pointer-events-none fixed inset-0 bg-foreground/20 dark:bg-background/60" />
      ) : null}

      {rect ? (
        <div
          data-ws-clip-selection=""
          className="pointer-events-none fixed rounded-[2px] border-2 border-foreground/85 bg-foreground/[0.05] shadow-[0_0_0_9999px_color-mix(in_oklab,var(--foreground)_22%,transparent)] dark:shadow-[0_0_0_9999px_color-mix(in_oklab,var(--background)_70%,transparent)]"
          style={{
            left: rect.x,
            top: rect.y,
            width: rect.width,
            height: rect.height,
          }}
        >
          {rect.width >= 44 && rect.height >= 24 ? (
            <span className="absolute -bottom-6 right-0 rounded bg-popover/95 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-popover-foreground shadow-sm border border-border">
              {Math.round(rect.width)} × {Math.round(rect.height)}
            </span>
          ) : null}
        </div>
      ) : null}

      {/* Compact top HUD matching BB popover chrome */}
      <div
        ref={toolbarRef}
        className="fixed top-4 left-1/2 z-10 flex -translate-x-1/2 cursor-default items-center gap-2 rounded-lg border border-border bg-popover/95 px-3 py-1.5 text-xs text-popover-foreground shadow-lg backdrop-blur-sm"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <span className="text-muted-foreground">Drag to clip a region</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-6 px-2 text-xs"
          onClick={() => onFullWindow()}
        >
          Full window
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-6 px-1.5 text-xs text-muted-foreground hover:text-foreground"
          aria-label="Cancel window clip"
          onClick={() => onCancel()}
        >
          <Icon name="X" className="size-3.5" aria-hidden />
          <span>Cancel</span>
        </Button>
      </div>
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(content, document.body);
}
