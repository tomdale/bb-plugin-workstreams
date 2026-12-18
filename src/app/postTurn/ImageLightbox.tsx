import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { usePortalScopeProps } from "../../../lib/portal-scope.ts";
import { isTypingTarget } from "../kits/cards/index.ts";

export interface LightboxImage {
  readonly file: string;
  readonly caption: string;
  readonly alt?: string;
  readonly src: string;
}

export interface ImageDimensions {
  readonly width: number;
  readonly height: number;
}

export type ZoomState = "fit" | number;

export const ZOOM_STEPS = [
  0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4,
] as const;

export const MIN_ZOOM: number = ZOOM_STEPS[0];
export const MAX_ZOOM: number = ZOOM_STEPS[ZOOM_STEPS.length - 1]!;

/** Padding around the image inside the stage (16px on each side = 32px total). */
const STAGE_PADDING = 32;
/** Pointer movement in pixels before a press becomes a pan drag instead of a click. */
const PAN_THRESHOLD = 4;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Scale that fits `natural` inside `stage` without upscaling past 100%, or
 * `null` when either dimension is not yet measured.
 */
export function computeFitScale(
  natural: ImageDimensions | null,
  stage: ImageDimensions | null,
  padding = STAGE_PADDING,
): number | null {
  if (!natural || !stage) return null;
  if (natural.width <= 0 || natural.height <= 0) return null;
  const availWidth = stage.width - padding;
  const availHeight = stage.height - padding;
  if (availWidth <= 0 || availHeight <= 0) return null;
  return Math.min(1, availWidth / natural.width, availHeight / natural.height);
}

/** Next zoom preset strictly above `currentScale` (with a small deadband). */
export function stepZoomIn(currentScale: number | null): number {
  if (currentScale === null) return 1;
  const threshold = currentScale * 1.02;
  for (const step of ZOOM_STEPS) {
    if (step > threshold) return step;
  }
  return MAX_ZOOM;
}

/** Next zoom preset strictly below `currentScale`, falling back to `"fit"` for very tall/wide images. */
export function stepZoomOut(
  currentScale: number | null,
  fitScale: number | null,
): ZoomState {
  if (currentScale === null) return "fit";
  const threshold = currentScale * 0.98;
  for (let i = ZOOM_STEPS.length - 1; i >= 0; i -= 1) {
    const step = ZOOM_STEPS[i]!;
    if (step < threshold) return step;
  }
  if (fitScale !== null && fitScale < MIN_ZOOM - 0.005) {
    return "fit";
  }
  return MIN_ZOOM;
}

/**
 * Target zoom when clicking directly on the lightbox image: Fit switches to
 * full size (100%, or 200% if Fit is already 100%); any zoomed state returns
 * to Fit.
 */
export function clickZoomTarget(
  zoom: ZoomState,
  fitScale: number | null,
): ZoomState {
  if (zoom !== "fit") return "fit";
  return fitScale !== null && fitScale >= 0.995 ? 2 : 1;
}

/** Smooth scale multiplier for Ctrl/Meta+wheel and trackpad pinch gestures. */
export function wheelZoomScale(
  currentScale: number,
  deltaY: number,
  minScale: number,
): number {
  const clampedDelta = clamp(deltaY, -80, 80);
  const next = currentScale * Math.exp(-clampedDelta * 0.01);
  return clamp(next, minScale, MAX_ZOOM);
}

interface ScrollAnchor {
  relX: number;
  relY: number;
  anchorX: number;
  anchorY: number;
}

interface PanGesture {
  pointerId: number;
  startX: number;
  startY: number;
  startScrollLeft: number;
  startScrollTop: number;
  moved: boolean;
}

const CONTROL_BUTTON_CLASS =
  "ws-t-control inline-flex h-6 cursor-pointer items-center justify-center rounded-md border border-border bg-transparent px-2 text-foreground transition-colors duration-150 hover:bg-state-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent";

const ICON_BUTTON_CLASS =
  "ws-t-control inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border border-border bg-transparent text-foreground transition-colors duration-150 hover:bg-state-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent";

export function ImageLightbox({
  items,
  activeIndex,
  onIndexChange,
  onClose,
  contentPane,
  renderFileAction,
}: {
  items: readonly LightboxImage[];
  activeIndex: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  contentPane: HTMLElement | null;
  renderFileAction?: (file: string) => ReactNode;
}) {
  const active = items[activeIndex] ?? null;
  const portalScope = usePortalScopeProps();
  const dialogRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const panRef = useRef<PanGesture | null>(null);
  const suppressClickRef = useRef(false);
  const suppressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingAnchorRef = useRef<ScrollAnchor | null>(null);

  const [zoom, setZoom] = useState<ZoomState>("fit");
  const [naturalSize, setNaturalSize] = useState<ImageDimensions | null>(null);
  const [stageSize, setStageSize] = useState<ImageDimensions | null>(null);
  const [dragging, setDragging] = useState(false);

  const fitScale = computeFitScale(naturalSize, stageSize);
  const effectiveScale = typeof zoom === "number" ? zoom : fitScale;
  const minZoom = fitScale !== null ? Math.min(MIN_ZOOM, fitScale) : MIN_ZOOM;

  const canZoomIn =
    effectiveScale === null ? true : effectiveScale < MAX_ZOOM - 0.005;
  const canZoomOut =
    effectiveScale === null
      ? zoom !== "fit"
      : zoom !== "fit" && effectiveScale > minZoom + 0.005
        ? true
        : zoom === "fit"
          ? effectiveScale > MIN_ZOOM + 0.005
          : false;
  const alreadyFullSizeInFit =
    zoom === "fit" && fitScale !== null && fitScale >= 0.995;

  const zoomLabel =
    typeof zoom === "number"
      ? `${Math.round(zoom * 100)}%`
      : fitScale !== null
        ? `${Math.round(fitScale * 100)}%`
        : "Fit";

  // Move keyboard focus into the lightbox when opened and clean up timers.
  useEffect(() => {
    dialogRef.current?.focus({ preventScroll: true });
    return () => {
      if (suppressTimerRef.current !== null) {
        clearTimeout(suppressTimerRef.current);
      }
    };
  }, []);

  // Reset zoom and natural dimensions when switching images.
  const [prevSrc, setPrevSrc] = useState(active?.src);
  if (prevSrc !== active?.src) {
    setPrevSrc(active?.src);
    setZoom("fit");
    setDragging(false);
    setNaturalSize(null);
  }
  useLayoutEffect(() => {
    panRef.current = null;
    suppressClickRef.current = false;
    pendingAnchorRef.current = null;
    if (stageRef.current) {
      stageRef.current.scrollLeft = 0;
      stageRef.current.scrollTop = 0;
    }
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
      const width = img.naturalWidth;
      const height = img.naturalHeight;
      queueMicrotask(() => setNaturalSize({ width, height }));
    }
  }, [active?.src]);

  // Track available stage dimensions for fit-scale and percentage readout.
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const measure = () => {
      if (stage.clientWidth > 0 && stage.clientHeight > 0) {
        setStageSize((prev) =>
          prev &&
          prev.width === stage.clientWidth &&
          prev.height === stage.clientHeight
            ? prev
            : { width: stage.clientWidth, height: stage.clientHeight },
        );
      }
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [active?.src]);

  // Keep the focal point steady when zoom changes.
  useLayoutEffect(() => {
    const stage = stageRef.current;
    const img = imgRef.current;
    if (!stage) return;
    if (zoom === "fit") {
      pendingAnchorRef.current = null;
      stage.scrollLeft = 0;
      stage.scrollTop = 0;
      return;
    }
    const anchor = pendingAnchorRef.current;
    pendingAnchorRef.current = null;
    if (!anchor || !img) return;
    const stageRect = stage.getBoundingClientRect();
    const imgRect = img.getBoundingClientRect();
    if (imgRect.width <= 0 || imgRect.height <= 0) return;
    const targetClientX = stageRect.left + anchor.anchorX;
    const targetClientY = stageRect.top + anchor.anchorY;
    const currentPointX = imgRect.left + anchor.relX * imgRect.width;
    const currentPointY = imgRect.top + anchor.relY * imgRect.height;
    stage.scrollLeft += currentPointX - targetClientX;
    stage.scrollTop += currentPointY - targetClientY;
  }, [zoom, naturalSize]);

  const applyZoom = useCallback(
    (next: ZoomState, pointer?: { clientX: number; clientY: number }) => {
      const stage = stageRef.current;
      const img = imgRef.current;
      if (next !== "fit" && stage && img) {
        const stageRect = stage.getBoundingClientRect();
        const imgRect = img.getBoundingClientRect();
        const anchorX = pointer
          ? pointer.clientX - stageRect.left
          : stageRect.width / 2;
        const anchorY = pointer
          ? pointer.clientY - stageRect.top
          : stageRect.height / 2;
        if (imgRect.width > 0 && imgRect.height > 0) {
          const anchorClientX = stageRect.left + anchorX;
          const anchorClientY = stageRect.top + anchorY;
          pendingAnchorRef.current = {
            relX: clamp((anchorClientX - imgRect.left) / imgRect.width, 0, 1),
            relY: clamp((anchorClientY - imgRect.top) / imgRect.height, 0, 1),
            anchorX,
            anchorY,
          };
        }
      } else {
        pendingAnchorRef.current = null;
      }
      setZoom(next);
    },
    [],
  );

  const zoomIn = useCallback(() => {
    applyZoom(stepZoomIn(effectiveScale));
  }, [applyZoom, effectiveScale]);

  const zoomOut = useCallback(() => {
    applyZoom(stepZoomOut(effectiveScale, fitScale));
  }, [applyZoom, effectiveScale, fitScale]);

  const toggleFitOrFullSize = useCallback(() => {
    applyZoom(zoom === "fit" ? 1 : "fit");
  }, [applyZoom, zoom]);

  const goPrev = useCallback(() => {
    if (items.length <= 1) return;
    onIndexChange((activeIndex - 1 + items.length) % items.length);
  }, [activeIndex, items.length, onIndexChange]);

  const goNext = useCallback(() => {
    if (items.length <= 1) return;
    onIndexChange((activeIndex + 1) % items.length);
  }, [activeIndex, items.length, onIndexChange]);

  // Keyboard shortcuts: Escape, arrows, +/-, 0 (Fit), 1 (100%).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (isTypingTarget(event.target)) return;
      if (event.key === "ArrowRight" && items.length > 1) {
        event.preventDefault();
        goNext();
        return;
      }
      if (event.key === "ArrowLeft" && items.length > 1) {
        event.preventDefault();
        goPrev();
        return;
      }
      if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        zoomIn();
        return;
      }
      if (event.key === "-" || event.key === "_") {
        event.preventDefault();
        zoomOut();
        return;
      }
      if (event.key === "0") {
        event.preventDefault();
        applyZoom("fit");
        return;
      }
      if (event.key === "1") {
        event.preventDefault();
        applyZoom(1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [applyZoom, goNext, goPrev, items.length, onClose, zoomIn, zoomOut]);

  // Ctrl/Meta+wheel (and trackpad pinch) zooms smoothly around the cursor.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const base = effectiveScale ?? 1;
      const next = wheelZoomScale(base, event.deltaY, minZoom);
      applyZoom(next, { clientX: event.clientX, clientY: event.clientY });
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, [applyZoom, effectiveScale, minZoom]);

  const handleStagePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (zoom === "fit" || event.button !== 0) return;
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    // Leave native scrollbar clicks and drags to the browser.
    if (
      event.clientX >= rect.left + stage.clientWidth ||
      event.clientY >= rect.top + stage.clientHeight
    ) {
      return;
    }
    panRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startScrollLeft: stage.scrollLeft,
      startScrollTop: stage.scrollTop,
      moved: false,
    };
  };

  const handleStagePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const pan = panRef.current;
    const stage = stageRef.current;
    if (!pan || !stage || pan.pointerId !== event.pointerId) return;
    const dx = event.clientX - pan.startX;
    const dy = event.clientY - pan.startY;
    if (!pan.moved && Math.hypot(dx, dy) > PAN_THRESHOLD) {
      pan.moved = true;
      setDragging(true);
      stage.setPointerCapture?.(pan.pointerId);
    }
    if (pan.moved) {
      stage.scrollLeft = pan.startScrollLeft - dx;
      stage.scrollTop = pan.startScrollTop - dy;
    }
  };

  const finishPan = (event: PointerEvent<HTMLDivElement>) => {
    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    const stage = stageRef.current;
    if (pan.moved) {
      suppressClickRef.current = true;
      if (suppressTimerRef.current !== null) {
        clearTimeout(suppressTimerRef.current);
      }
      suppressTimerRef.current = setTimeout(() => {
        suppressClickRef.current = false;
        suppressTimerRef.current = null;
      }, 0);
      setDragging(false);
      if (stage?.hasPointerCapture?.(pan.pointerId)) {
        stage.releasePointerCapture(pan.pointerId);
      }
    }
    panRef.current = null;
  };

  const handleImageClick = (event: MouseEvent<HTMLImageElement>) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    const target = clickZoomTarget(zoom, fitScale);
    applyZoom(target, { clientX: event.clientX, clientY: event.clientY });
  };

  if (!active) return null;

  const isZoomed = zoom !== "fit";
  const scaledStyle: CSSProperties | undefined =
    typeof zoom === "number" &&
    naturalSize !== null &&
    naturalSize.width > 0 &&
    naturalSize.height > 0
      ? {
          width: Math.round(naturalSize.width * zoom),
          height: Math.round(naturalSize.height * zoom),
        }
      : undefined;

  const lightbox = (
    <div
      {...(contentPane ? portalScope : undefined)}
      role="presentation"
      data-doc-image-lightbox=""
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className={
        contentPane
          ? "ws-lightbox-scrim-in absolute inset-0 z-[60] flex items-center justify-center rounded-[inherit] bg-surface-scrim p-4"
          : "ws-lightbox-scrim-in fixed inset-0 z-[60] flex items-center justify-center bg-surface-scrim p-4"
      }
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={active.caption}
        tabIndex={-1}
        className="ws-lightbox-dialog-in flex h-full w-full flex-col overflow-hidden rounded-lg border border-border bg-background shadow-lg focus:outline-none"
      >
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b border-border px-3.5 py-2 text-[12px]">
          <span className="min-w-0 truncate font-medium text-foreground">
            {active.caption}
          </span>
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
            <div
              role="group"
              aria-label="Zoom controls"
              className="flex items-center gap-1"
            >
              <button
                type="button"
                aria-label="Zoom out"
                disabled={!canZoomOut}
                onClick={zoomOut}
                className={ICON_BUTTON_CLASS}
              >
                −
              </button>
              <span
                data-doc-image-zoom=""
                className="ws-t-label min-w-10 text-center font-normal tabular-nums text-muted-foreground"
              >
                {zoomLabel}
              </span>
              <button
                type="button"
                aria-label="Zoom in"
                disabled={!canZoomIn}
                onClick={zoomIn}
                className={ICON_BUTTON_CLASS}
              >
                +
              </button>
              <button
                type="button"
                onClick={toggleFitOrFullSize}
                disabled={alreadyFullSizeInFit}
                className={CONTROL_BUTTON_CLASS}
              >
                {zoom === "fit" ? "Full size" : "Fit"}
              </button>
            </div>
            <span aria-hidden="true" className="mx-1 h-4 w-px bg-border" />
            {renderFileAction ? (
              <span className="mr-1">{renderFileAction(active.file)}</span>
            ) : null}
            {items.length > 1 ? (
              <>
                <button
                  type="button"
                  onClick={goPrev}
                  className={CONTROL_BUTTON_CLASS}
                >
                  Prev
                </button>
                <span
                  data-doc-image-position=""
                  className="ws-t-label px-1 font-normal tabular-nums text-muted-foreground"
                >
                  {activeIndex + 1} of {items.length}
                </span>
                <button
                  type="button"
                  onClick={goNext}
                  className={CONTROL_BUTTON_CLASS}
                >
                  Next
                </button>
              </>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              className="ws-t-control inline-flex h-6 cursor-pointer items-center justify-center rounded-md border border-border bg-transparent px-2 text-muted-foreground hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              Close
            </button>
          </div>
        </div>
        <div
          ref={stageRef}
          data-doc-image-stage=""
          onPointerDown={handleStagePointerDown}
          onPointerMove={handleStagePointerMove}
          onPointerUp={finishPan}
          onPointerCancel={finishPan}
          className={
            dragging
              ? "relative flex min-h-0 flex-1 cursor-grabbing overflow-auto bg-surface-recessed select-none"
              : "relative flex min-h-0 flex-1 overflow-auto bg-surface-recessed"
          }
        >
          <div
            className={
              isZoomed
                ? "m-auto shrink-0 p-4"
                : "flex h-full w-full items-center justify-center p-4"
            }
          >
            {/* Keyboard zoom (+/-/0) is handled at the dialog level; click zooms at the pointer. */}
            {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions */}
            <img
              ref={imgRef}
              src={active.src}
              alt={active.alt ?? active.caption}
              draggable={false}
              data-doc-image-zoom-mode={isZoomed ? "zoomed" : "fit"}
              style={scaledStyle}
              onLoad={(event) => {
                const img = event.currentTarget;
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  setNaturalSize({
                    width: img.naturalWidth,
                    height: img.naturalHeight,
                  });
                }
              }}
              onClick={handleImageClick}
              className={
                isZoomed
                  ? dragging
                    ? "block max-h-none max-w-none cursor-grabbing select-none rounded-md border border-border"
                    : "block max-h-none max-w-none cursor-zoom-out select-none rounded-md border border-border"
                  : "block h-auto max-h-full w-auto max-w-full cursor-zoom-in select-none rounded-md border border-border object-contain"
              }
            />
          </div>
        </div>
      </div>
    </div>
  );

  return contentPane ? createPortal(lightbox, contentPane) : lightbox;
}
