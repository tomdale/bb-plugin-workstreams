/**
 * Live preview of BB's sidebar row hover actions alongside a thread pane's
 * title bar, scrolling heading, timeline, and composer inside the Threads
 * settings tab. Drives the same `choreograph` and `headingFade` math that
 * `StickyGoalHeader` uses so the Play trigger demos each Title transition style
 * accurately.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { Icon } from "@/components/ui/icon";
import { usePrefersReducedMotion } from "@/components/ui/hooks/use-media-query";
import { cn } from "@/lib/utils";
import type { Prefs } from "../../domain/prefs.ts";
import { workstreamColorStyle } from "../../domain/workstreamColor.ts";
import {
  TITLE_BAR_TITLE_SIZE,
  TITLE_SIZE,
  headingBackdropOpacity,
  headingFade,
} from "../goalHeading.ts";
import {
  RACK,
  choreograph,
  choreographyOf,
  crossfade,
  shadowStrength,
  shadowTuning,
  type Choreographed,
  type Face,
  type HeadingLayout,
  type Letter,
} from "../headingChoreography.ts";
import { SegmentedControl, StatusDot } from "../primitives/index.ts";
import { FoldChevron } from "../sidebar/Fold.tsx";
import { SnoozeIcon } from "../snooze/icons.tsx";
import { WORKSTREAM_ICON } from "../workstream-icon.ts";

export type ThreadPreviewScrollState = "top" | "scrolled";

const BILLING_COLOR = { hue: 215, level: 0 } as const;

const THREAD_WORKSTREAM = "Billing";
const THREAD_TITLE = "Fix retry backoff";
const THREAD_GOAL =
  "Cap retry backoff at 15m and add a timeout regression test";

const SIBLING_THREADS = [
  { id: "refunds", title: "Refund status sync", age: "14m" },
  { id: "invoices", title: "Invoice PDF worker", age: "1h" },
] as const;

const WINDOW_CONTROLS = [
  "bg-(--ws-window-close)", // slop-ok: 1 user asked for macOS traffic lights
  "bg-(--ws-window-minimize)", // slop-ok: 1 user asked for macOS traffic lights
  "bg-(--ws-window-zoom)", // slop-ok: 1 user asked for macOS traffic lights
] as const;

const BAR_HEIGHT = 44;
const BODY_INSET = 16;
const BASE_FONT = 13;
const EXPANDED_EYEBROW_FONT = 12;
const COMPACT_EYEBROW_SCALE = 11 / EXPANDED_EYEBROW_FONT;
const EXPANDED_TITLE_FONT = BASE_FONT * TITLE_SIZE;
const COMPACT_TITLE_FONT = BASE_FONT * TITLE_BAR_TITLE_SIZE;
const GOAL_FONT = 11.5;
const TITLE_EXIT = 44;
const PLAY_HOLD_MS = 80;
const REDUCED_DURATION_MS = 220;

const ORIGIN: Record<Choreographed, string> = {
  current: "0 0",
  morph: "0 0",
  stagger: "0 0",
  flip: "50% 50%",
  rack: "0 50%",
  cascade: "0 0",
};

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const smooth = (t: number) => t * t * (3 - 2 * t);
const wordsOf = (text: string) => text.split(" ");
const TITLE_LETTER_COUNT = wordsOf(THREAD_TITLE).reduce(
  (count, word) => count + Array.from(word).length,
  0,
);

function faceStyle(f: Face, origin: string): CSSProperties {
  let transform = `translate(${f.x.toFixed(2)}px, ${f.y.toFixed(2)}px)`;
  if (f.rotateX)
    transform += ` perspective(700px) rotateX(${f.rotateX.toFixed(2)}deg)`;
  if (f.scale !== 1) transform += ` scale(${f.scale.toFixed(4)})`;
  return {
    transform,
    transformOrigin: origin,
    opacity: f.opacity,
    filter: f.blur > 0.05 ? `blur(${f.blur.toFixed(2)}px)` : undefined,
    ...(f.width === null ? null : { width: f.width }),
  };
}

function PreviewLetters({
  text,
  letters,
}: {
  text: string;
  letters: Letter[] | null;
}) {
  let index = 0;
  return (
    <>
      {wordsOf(text).map((word, wordIndex) => (
        <span key={wordIndex}>
          {wordIndex > 0 ? " " : null}
          <span className="inline-block whitespace-nowrap">
            {Array.from(word).map((char) => {
              const letter = letters?.[index];
              const key = index++;
              return (
                <span
                  key={key}
                  className="inline-block"
                  style={
                    letter
                      ? {
                          transform: `translateY(${letter.y.toFixed(2)}px)`,
                          opacity: letter.opacity,
                        }
                      : undefined
                  }
                >
                  {char}
                </span>
              );
            })}
          </span>
        </span>
      ))}
    </>
  );
}

function durationFor(
  transition: Prefs["threads"]["headingTransition"],
  reduced: boolean,
): number {
  if (reduced) return REDUCED_DURATION_MS;
  if (transition === "rack") return 860;
  if (transition === "fade") return 460;
  return 700;
}

export function ThreadHeaderPreview({
  threads,
  scrollState,
  onScrollStateChange,
  playSignal = 0,
}: {
  threads: Prefs["threads"];
  scrollState: ThreadPreviewScrollState;
  onScrollStateChange: (next: ThreadPreviewScrollState) => void;
  /** Increment to replay the selected Title transition inside the preview. */
  playSignal?: number;
}) {
  const reduced = usePrefersReducedMotion();
  const minimizing = threads.headingScroll === "minimize";
  const scrolled = scrollState === "scrolled";
  const floating = scrolled && threads.headingScroll === "float";

  const restingProgress = minimizing && scrolled ? 1 : 0;
  const [animState, setAnimState] = useState<{
    playing: boolean;
    progress: number;
  }>({ playing: false, progress: restingProgress });

  const activeProgress = minimizing
    ? animState.playing
      ? animState.progress
      : restingProgress
    : 0;
  const playing = minimizing && animState.playing;

  const progressRef = useRef(activeProgress);
  const rafRef = useRef<number | null>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const titleProbeRef = useRef<HTMLSpanElement>(null);
  const [metrics, setMetrics] = useState({ paneWidth: 460, titleWidth: 112 });

  useLayoutEffect(() => {
    progressRef.current = activeProgress;
  }, [activeProgress]);

  const cancelFrame = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const schedulePlayback = useCallback(
    (
      from: number,
      to: number,
      holdMs: number,
      transition: Prefs["threads"]["headingTransition"],
    ) => {
      cancelFrame();
      const duration = durationFor(transition, reduced);
      const start = performance.now();

      const tick = (now: number) => {
        const elapsed = now - start - holdMs;
        if (elapsed < 0) {
          progressRef.current = from;
          setAnimState({ playing: true, progress: from });
          rafRef.current = requestAnimationFrame(tick);
          return;
        }
        const raw = clamp(elapsed / duration);
        // Smooth ease-in-out for demo playback so both launch and settle feel
        // natural inside the preview window.
        const eased = smooth(raw);
        const next = from + (to - from) * eased;
        progressRef.current = next;
        if (raw < 1) {
          setAnimState({ playing: true, progress: next });
          rafRef.current = requestAnimationFrame(tick);
        } else {
          rafRef.current = null;
          setAnimState({ playing: false, progress: to });
        }
      };

      rafRef.current = requestAnimationFrame(tick);
    },
    [cancelFrame, reduced],
  );

  const playTransition = useCallback(() => {
    if (!minimizing) return;
    if (scrollState !== "scrolled") onScrollStateChange("scrolled");
    progressRef.current = 0;
    setAnimState({ playing: true, progress: 0 });
    schedulePlayback(0, 1, PLAY_HOLD_MS, threads.headingTransition);
  }, [
    minimizing,
    onScrollStateChange,
    schedulePlayback,
    scrollState,
    threads.headingTransition,
  ]);

  const handleScrollSelect = useCallback(
    (next: ThreadPreviewScrollState) => {
      onScrollStateChange(next);
      if (!minimizing) return;
      const target = next === "scrolled" ? 1 : 0;
      const from = progressRef.current;
      if (Math.abs(from - target) > 0.001) {
        schedulePlayback(from, target, 0, threads.headingTransition);
      }
    },
    [
      minimizing,
      onScrollStateChange,
      schedulePlayback,
      threads.headingTransition,
    ],
  );

  // Stop any running animation frame when switching to Float mode or unmounting.
  useEffect(() => {
    if (!minimizing) cancelFrame();
  }, [cancelFrame, minimizing]);

  // Replay whenever the parent bumps `playSignal` (e.g. picking a new Title transition).
  const lastSignalRef = useRef(playSignal);
  useEffect(() => {
    if (playSignal === lastSignalRef.current) return;
    lastSignalRef.current = playSignal;
    if (!minimizing) return;
    schedulePlayback(0, 1, PLAY_HOLD_MS, threads.headingTransition);
  }, [minimizing, playSignal, schedulePlayback, threads.headingTransition]);

  useEffect(() => cancelFrame, [cancelFrame]);

  // Measure the right thread pane and natural compact title width so Centered
  // alignment and Morph's horizontal arc land pixel-accurately.
  useLayoutEffect(() => {
    const pane = paneRef.current;
    if (!pane) return;
    const measure = () => {
      const paneWidth = Math.max(200, Math.round(pane.clientWidth));
      const titleWidth = Math.ceil(
        titleProbeRef.current?.getBoundingClientRect().width || 112,
      );
      setMetrics((prev) =>
        prev.paneWidth === paneWidth && prev.titleWidth === titleWidth
          ? prev
          : { paneWidth, titleWidth },
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    return () => observer.disconnect();
  }, []);

  const hasTitleActions =
    threads.showPinButton ||
    threads.showSnoozeButton ||
    threads.showArchiveButton;
  const hasRowActions =
    threads.showRowPinButton ||
    threads.showRowSnoozeButton ||
    threads.showRowArchiveButton;
  const titleActionCount =
    Number(threads.showPinButton) +
    Number(threads.showSnoozeButton) +
    Number(threads.showArchiveButton);
  const actionsReserve =
    titleActionCount > 0
      ? titleActionCount * 28 + (titleActionCount - 1) * 2 + 12
      : 0;

  const billingStyle = workstreamColorStyle(BILLING_COLOR) as CSSProperties;

  const innerWidth = Math.max(120, metrics.paneWidth - BODY_INSET * 2);
  const slotMaxWidth = Math.max(80, innerWidth - actionsReserve);
  const compactTitleWidth = Math.min(metrics.titleWidth, slotMaxWidth);
  const centeredSlot =
    threads.headingAlign === "center" && metrics.paneWidth >= 320;
  const slotX = centeredSlot
    ? clamp(
        (innerWidth - compactTitleWidth) / 2,
        0,
        Math.max(0, slotMaxWidth - compactTitleWidth),
      )
    : 0;

  const choreoKind = minimizing
    ? choreographyOf(threads.headingTransition)
    : null;

  // Layout frame: x from the body's left text edge (`BODY_INSET`), y from the
  // top of the thread body (so the 44px title bar sits at y = -44..0).
  const layout: HeadingLayout = {
    base: BASE_FONT,
    rest: { eyebrow: 12, title: 28, goal: 53 },
    bar: { eyebrow: -37, title: -23 },
    slot: {
      titleX: slotX,
      eyebrowX: slotX,
      titleWidth: compactTitleWidth,
    },
    heights: { eyebrow: 14, title: 24, goal: 17 },
    paneWidth: innerWidth,
    exit: TITLE_EXIT,
    wrapped: false,
    hasEyebrow: true,
    hasGoal: true,
    eyebrowScale: COMPACT_EYEBROW_SCALE,
    letters: choreoKind === "cascade" ? TITLE_LETTER_COUNT : 0,
  };

  const choreoPose = choreoKind
    ? reduced
      ? crossfade(activeProgress, layout)
      : choreograph(
          choreoKind,
          activeProgress,
          layout,
          RACK,
          threads.headingHandoff === "direct",
        )
    : null;
  const fadeMotion = !choreoKind ? headingFade(activeProgress, !reduced) : null;

  // Backdrop tracks the actual remaining expanded lines (via `choreoPose.shadows`
  // for choreographed transitions, so Morph clears the backdrop as the title
  // glides up into the title bar instead of hiding the user bubble).
  const choreoShadows = choreoPose ? Object.values(choreoPose.shadows) : [];
  const choreoBackdropBottom = choreoShadows.reduce(
    (max, shadow) =>
      shadow && shadow.visible > 0.01 ? Math.max(max, shadow.bottom) : max,
    0,
  );
  const choreoBackdropOpacity =
    choreoKind && choreoPose
      ? reduced
        ? 1 - smooth(activeProgress)
        : Math.min(
            shadowStrength(shadowTuning(choreoKind), choreoPose.progress),
            choreoShadows.reduce(
              (max, shadow) => Math.max(max, shadow?.visible ?? 0),
              0,
            ),
          )
      : 0;
  const expandedBackdropHeight = !minimizing
    ? 78
    : choreoPose
      ? choreoBackdropBottom > 0
        ? Math.min(104, choreoBackdropBottom + 20)
        : 0
      : activeProgress < 0.99
        ? 92
        : 0;
  const expandedBackdropOpacity = !minimizing
    ? 1
    : choreoPose
      ? choreoBackdropOpacity
      : headingBackdropOpacity(activeProgress);

  const headingState = floating
    ? "floating"
    : minimizing && scrolled
      ? "minimized"
      : "expanded";

  const titleActions = (
    <div
      data-thread-preview-title-actions=""
      className="flex shrink-0 items-center gap-0.5 text-muted-foreground"
    >
      {threads.showPinButton ? (
        <span
          data-title-action="pin"
          role="img"
          aria-label="Pin in title bar"
          className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground"
        >
          <Icon name="Pin" className="size-4" aria-hidden="true" />
        </span>
      ) : null}
      {threads.showSnoozeButton ? (
        <span
          data-title-action="snooze"
          role="img"
          aria-label="Snooze in title bar"
          className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground"
        >
          <SnoozeIcon className="size-4" />
        </span>
      ) : null}
      {threads.showArchiveButton ? (
        <span
          data-title-action="archive"
          role="img"
          aria-label="Archive in title bar"
          className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground"
        >
          <Icon name="Archive" className="size-4" aria-hidden="true" />
        </span>
      ) : null}
    </div>
  );

  const origin = choreoKind ? ORIGIN[choreoKind] : "0 0";
  const isCascade = choreoKind === "cascade" && !reduced;
  const isMorph = choreoKind === "morph" && !reduced;

  // Timeline message vertical shift: keep messages cleanly below the expanded
  // heading while in-place transitions (Fade, Rack focus) are still clearing,
  // then rise smoothly into the freed body space.
  const messageRevealStart = !choreoKind || choreoKind === "rack" ? 0.35 : 0.12;
  const messageProgress = clamp(
    (activeProgress - messageRevealStart) / (1 - messageRevealStart),
  );
  const messageShiftY = minimizing ? (1 - smooth(messageProgress)) * 72 : 76;

  return (
    <section aria-label="Thread preview" className="space-y-2.5 pt-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-foreground">Preview</h4>
        <div className="flex items-center gap-2">
          {minimizing ? (
            <button
              type="button"
              aria-label="Play transition"
              aria-pressed={playing}
              onClick={playTransition}
              className={cn(
                "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                playing
                  ? "border-foreground bg-foreground text-background"
                  : "border-border bg-background text-foreground hover:bg-accent",
              )}
            >
              <svg
                viewBox="0 0 12 12"
                aria-hidden="true"
                className="size-2.5 shrink-0 fill-current"
              >
                <path d="M3 2.25v7.5L9.75 6 3 2.25Z" />
              </svg>
              Play
            </button>
          ) : null}
          <SegmentedControl
            compact
            label="Preview scroll position"
            value={scrollState}
            options={[
              { value: "top", label: "At top" },
              { value: "scrolled", label: "Scrolled" },
            ]}
            onChange={handleScrollSelect}
          />
        </div>
      </div>

      <div
        data-thread-preview=""
        data-scroll-state={scrollState}
        data-heading-scroll={threads.headingScroll}
        data-heading-align={threads.headingAlign}
        data-heading-transition={threads.headingTransition}
        data-transition-playing={playing ? "true" : "false"}
        data-transition-progress={activeProgress.toFixed(3)}
        className="flex flex-col overflow-hidden rounded-xl border border-border bg-background shadow-xs select-none @min-[44rem]/settings:flex-row"
      >
        <div
          data-thread-preview-row=""
          className="flex flex-col border-b border-border/70 bg-sidebar text-sidebar-foreground @min-[44rem]/settings:w-52 @min-[44rem]/settings:shrink-0 @min-[44rem]/settings:border-r @min-[44rem]/settings:border-b-0"
        >
          <div
            data-thread-preview-chrome=""
            aria-hidden="true"
            className="flex h-11 shrink-0 items-center justify-between border-b border-border/60 px-3"
          >
            <div className="flex items-center gap-1.5">
              {WINDOW_CONTROLS.map((dotClass) => (
                <span
                  key={dotClass}
                  className={cn(
                    "size-2.5 rounded-full ring-1 ring-inset ring-foreground/15",
                    dotClass,
                  )}
                />
              ))}
            </div>
            <Icon name="Plus" className="size-3.5 text-muted-foreground/70" />
          </div>

          <div className="p-2.5">
            <div
              className="ws-workstream-name flex items-center gap-1 px-1.5 py-1 text-xs font-semibold"
              style={billingStyle}
            >
              <FoldChevron open />
              <span className="truncate">{THREAD_WORKSTREAM}</span>
            </div>

            <div className="mt-0.5 space-y-0.5">
              <div className="flex items-center justify-between gap-1.5 rounded-md bg-accent/70 px-1.5 py-1">
                <div className="flex min-w-0 items-center gap-1.5">
                  <StatusDot tone="bg-(--ws-needs-input)" />
                  <span className="truncate text-xs font-medium text-sidebar-foreground">
                    {THREAD_TITLE}
                  </span>
                </div>
                {hasRowActions ? (
                  <div
                    data-thread-preview-row-actions=""
                    className="flex shrink-0 items-center gap-0.5 text-muted-foreground"
                  >
                    {threads.showRowPinButton ? (
                      <span
                        data-row-action="pin"
                        role="img"
                        aria-label="Pin on row hover"
                        className="inline-flex size-5 items-center justify-center rounded text-muted-foreground"
                      >
                        <Icon
                          name="Pin"
                          className="size-3"
                          aria-hidden="true"
                        />
                      </span>
                    ) : null}
                    {threads.showRowSnoozeButton ? (
                      <span
                        data-row-action="snooze"
                        role="img"
                        aria-label="Snooze on row hover"
                        className="inline-flex size-5 items-center justify-center rounded text-muted-foreground"
                      >
                        <SnoozeIcon className="size-3" />
                      </span>
                    ) : null}
                    {threads.showRowArchiveButton ? (
                      <span
                        data-row-action="archive"
                        role="img"
                        aria-label="Archive on row hover"
                        className="inline-flex size-5 items-center justify-center rounded text-muted-foreground"
                      >
                        <Icon
                          name="Archive"
                          className="size-3"
                          aria-hidden="true"
                        />
                      </span>
                    ) : null}
                  </div>
                ) : (
                  <span
                    data-thread-preview-row-age=""
                    className="shrink-0 text-[11px] tabular-nums text-muted-foreground"
                  >
                    2m
                  </span>
                )}
              </div>

              {SIBLING_THREADS.map((item) => (
                <div
                  key={item.id}
                  className="hidden items-center justify-between gap-2 px-1.5 py-1 @min-[44rem]/settings:flex"
                >
                  <span className="truncate pl-3 text-xs text-muted-foreground">
                    {item.title}
                  </span>
                  <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                    {item.age}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div
          ref={paneRef}
          className="relative flex min-w-0 flex-1 flex-col overflow-hidden"
        >
          {/* Hidden width probe for centering the minimized title slot. */}
          <span
            ref={titleProbeRef}
            aria-hidden="true"
            className="pointer-events-none invisible absolute font-medium whitespace-nowrap"
            style={{ fontSize: COMPACT_TITLE_FONT, letterSpacing: "-0.02em" }}
          >
            {THREAD_TITLE}
          </span>

          {/* Title bar */}
          <div
            data-thread-preview-bar=""
            className="relative z-10 flex h-11 shrink-0 items-center justify-end border-b border-border/60 px-3"
          >
            <div className="relative z-30">
              {hasTitleActions ? titleActions : null}
            </div>
          </div>

          {/* Thread timeline + composer */}
          <div className="relative flex min-h-48 flex-1 flex-col justify-end px-4 pb-3">
            <div
              className="pointer-events-none absolute inset-x-0 top-0 bottom-12 overflow-hidden px-4"
              style={{
                maskImage:
                  "linear-gradient(to bottom, black 0%, black calc(100% - 18px), transparent 100%)",
                WebkitMaskImage:
                  "linear-gradient(to bottom, black 0%, black calc(100% - 18px), transparent 100%)",
              }}
            >
              <div
                className="space-y-3 pt-3"
                style={{
                  transform: `translateY(${messageShiftY.toFixed(2)}px)`,
                }}
              >
                {!floating ? (
                  <div className="flex justify-end">
                    <div className="max-w-[85%] rounded-xl bg-muted/70 px-3 py-1.5 text-xs leading-relaxed text-foreground">
                      Retries keep hammering the endpoint after a 500. Cap them
                      at 15 minutes.
                    </div>
                  </div>
                ) : null}
                <p className="max-w-[92%] text-xs leading-relaxed text-muted-foreground">
                  Capped the backoff at 900 seconds in retryDelay and updated
                  the timeout test to cover repeated failures.
                </p>
              </div>
            </div>

            <div className="relative z-20 flex items-center justify-between rounded-lg border border-border/80 bg-background px-3 py-1.5">
              {/* slop-ok: 2 BB's thread composer input inside the embedded thread preview */}
              <span className="text-xs text-muted-foreground">Reply…</span>
              <span
                aria-hidden="true"
                className="inline-flex size-5 items-center justify-center rounded-full bg-foreground/15 text-muted-foreground"
              >
                <Icon name="ArrowUp" className="size-3" />
              </span>
            </div>
          </div>

          {/* Heading overlay: renders both expanded and minimized heading lines
              through the real `choreograph` / `headingFade` math. */}
          <div
            data-thread-preview-heading={headingState}
            data-thread-preview-align={
              headingState === "minimized" ? threads.headingAlign : undefined
            }
            className="pointer-events-none absolute inset-0 z-20"
          >
            {/* Backdrop under the expanded heading so messages never bleed through
                heading letters during transition or Float mode. */}
            {expandedBackdropHeight > 0 && expandedBackdropOpacity > 0.005 ? (
              <div
                aria-hidden="true"
                className={cn(
                  "absolute inset-x-0",
                  floating && "border-b border-border/60 bg-background",
                )}
                style={{
                  top: BAR_HEIGHT,
                  height: expandedBackdropHeight,
                  opacity: clamp(expandedBackdropOpacity),
                  ...(!floating
                    ? {
                        background:
                          "linear-gradient(to bottom, var(--background) 80%, transparent 100%)", // slop-ok: 2 feathered backdrop matching StickyGoalHeader's heading shadow
                      }
                    : null),
                }}
              />
            ) : null}

            {/* Minimized heading clip (inside the 44px title bar). */}
            {minimizing ? (
              <div
                aria-hidden={headingState !== "minimized" ? true : undefined}
                className="absolute inset-x-0 top-0 overflow-hidden"
                style={{
                  height: BAR_HEIGHT,
                  right: actionsReserve + 12,
                }}
              >
                {choreoPose ? (
                  <>
                    {choreoPose.compact.eyebrow ? (
                      <div
                        className="ws-workstream-name absolute top-0 flex items-center gap-1 font-medium leading-tight whitespace-nowrap"
                        style={{
                          left: BODY_INSET,
                          fontSize: EXPANDED_EYEBROW_FONT,
                          maxWidth: slotMaxWidth / COMPACT_EYEBROW_SCALE,
                          ...faceStyle(
                            {
                              ...choreoPose.compact.eyebrow,
                              y: choreoPose.compact.eyebrow.y + BAR_HEIGHT,
                            },
                            origin,
                          ),
                          ...billingStyle,
                        }}
                      >
                        <Icon
                          name={WORKSTREAM_ICON}
                          className="size-3 shrink-0"
                          aria-hidden="true"
                        />
                        <span className="truncate">{THREAD_WORKSTREAM}</span>
                      </div>
                    ) : null}
                    <p
                      className={cn(
                        "absolute top-0 m-0 font-medium leading-tight tracking-tight text-foreground",
                        isCascade ? "whitespace-nowrap" : "truncate",
                      )}
                      style={{
                        left: BODY_INSET,
                        fontSize: COMPACT_TITLE_FONT,
                        maxWidth: slotMaxWidth,
                        ...faceStyle(
                          {
                            ...choreoPose.compact.title,
                            y: choreoPose.compact.title.y + BAR_HEIGHT,
                          },
                          origin,
                        ),
                      }}
                    >
                      {isCascade ? (
                        <PreviewLetters
                          text={THREAD_TITLE}
                          letters={choreoPose.letters?.compact ?? null}
                        />
                      ) : (
                        THREAD_TITLE
                      )}
                    </p>
                  </>
                ) : fadeMotion ? (
                  <div
                    className="absolute top-0"
                    style={{
                      left: BODY_INSET + slotX,
                      width: slotMaxWidth,
                      transform: `translateY(${(
                        BAR_HEIGHT +
                        layout.bar.eyebrow +
                        fadeMotion.compact.y
                      ).toFixed(
                        2,
                      )}px) scale(${fadeMotion.compact.scale.toFixed(4)})`,
                      transformOrigin: "0 0",
                      opacity: fadeMotion.compact.opacity,
                    }}
                  >
                    <div
                      className="ws-workstream-name flex items-center gap-1 font-medium leading-tight whitespace-nowrap"
                      style={{
                        fontSize: EXPANDED_EYEBROW_FONT * COMPACT_EYEBROW_SCALE,
                        ...billingStyle,
                      }}
                    >
                      <Icon
                        name={WORKSTREAM_ICON}
                        className="size-3 shrink-0"
                        aria-hidden="true"
                      />
                      <span className="truncate">{THREAD_WORKSTREAM}</span>
                    </div>
                    <p
                      className="m-0 truncate font-medium leading-tight tracking-tight text-foreground"
                      style={{
                        fontSize: COMPACT_TITLE_FONT,
                        marginTop: 1,
                      }}
                    >
                      {THREAD_TITLE}
                    </p>
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* Expanded heading clip (below the 44px title bar, or unclipped
                across the title bar boundary during Morph). */}
            <div
              aria-hidden={headingState === "minimized" ? true : undefined}
              className="absolute inset-x-0"
              style={{
                top: BAR_HEIGHT,
                height: 112,
                overflow: isMorph ? "visible" : "hidden",
              }}
            >
              {choreoPose ? (
                <>
                  {choreoPose.expanded.eyebrow ? (
                    <div
                      className="ws-workstream-name absolute top-0 flex items-center gap-1 font-medium leading-tight whitespace-nowrap"
                      style={{
                        left: BODY_INSET,
                        fontSize: EXPANDED_EYEBROW_FONT,
                        maxWidth: innerWidth,
                        ...faceStyle(choreoPose.expanded.eyebrow, origin),
                        ...billingStyle,
                      }}
                    >
                      <Icon
                        name={WORKSTREAM_ICON}
                        className="size-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      <span className="truncate">{THREAD_WORKSTREAM}</span>
                    </div>
                  ) : null}
                  <p
                    className={cn(
                      "absolute top-0 m-0 font-medium leading-tight tracking-tight text-foreground",
                      isCascade ? "whitespace-nowrap" : "truncate",
                    )}
                    style={{
                      left: BODY_INSET,
                      fontSize: EXPANDED_TITLE_FONT,
                      width: innerWidth,
                      ...faceStyle(choreoPose.expanded.title, origin),
                    }}
                  >
                    {isCascade ? (
                      <PreviewLetters
                        text={THREAD_TITLE}
                        letters={choreoPose.letters?.expanded ?? null}
                      />
                    ) : (
                      THREAD_TITLE
                    )}
                  </p>
                  {choreoPose.expanded.goal ? (
                    <p
                      className="absolute top-0 m-0 truncate leading-relaxed text-muted-foreground"
                      style={{
                        left: BODY_INSET,
                        fontSize: GOAL_FONT,
                        width: innerWidth,
                        ...faceStyle(choreoPose.expanded.goal, origin),
                      }}
                    >
                      {THREAD_GOAL}
                    </p>
                  ) : null}
                </>
              ) : (
                <div
                  className="absolute top-0"
                  style={{
                    left: BODY_INSET,
                    width: innerWidth,
                    transform: fadeMotion
                      ? `translateY(${(
                          layout.rest.eyebrow + fadeMotion.expanded.y
                        ).toFixed(
                          2,
                        )}px) scale(${fadeMotion.expanded.scale.toFixed(4)})`
                      : `translateY(${layout.rest.eyebrow}px)`,
                    transformOrigin: "0 0",
                    opacity: fadeMotion ? fadeMotion.expanded.opacity : 1,
                  }}
                >
                  <div
                    className="ws-workstream-name flex items-center gap-1 font-medium leading-tight whitespace-nowrap"
                    style={{
                      fontSize: EXPANDED_EYEBROW_FONT,
                      ...billingStyle,
                    }}
                  >
                    <Icon
                      name={WORKSTREAM_ICON}
                      className="size-3.5 shrink-0"
                      aria-hidden="true"
                    />
                    <span className="truncate">{THREAD_WORKSTREAM}</span>
                  </div>
                  <p
                    className="m-0 truncate font-medium leading-tight tracking-tight text-foreground"
                    style={{
                      fontSize: EXPANDED_TITLE_FONT,
                      marginTop: 2,
                    }}
                  >
                    {THREAD_TITLE}
                  </p>
                  <p
                    className="m-0 truncate leading-relaxed text-muted-foreground"
                    style={{
                      fontSize: GOAL_FONT,
                      marginTop: 2,
                    }}
                  >
                    {THREAD_GOAL}
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
