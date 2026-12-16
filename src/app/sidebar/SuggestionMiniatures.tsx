/**
 * The two small sidebars a suggestion is reviewed on (`suggestionMiniatures`):
 * every workstream as its name over one tick per thread, as it is now and as it
 * would be after accepting. A workstream the change touches takes its color and
 * the threads that move are drawn as ribbons from where they are to where they
 * go; the rest is quiet gray, there for context.
 *
 * Ribbons are measured from the laid-out ticks, since names wrap and so a
 * row's height is not known beforehand. When the two sidebars are taller than
 * the pane they scroll together with the touched rows in the middle, and the
 * rows beyond the edge are counted ("3 rows above") rather than cut in half.
 * Beside the sidebars on desktop, the moving threads of the first flow show by
 * default and switch as each ribbon is hovered or focused; thin ribbons use a
 * taller transparent hit area so 1–2 thread moves stay easy to target. On a
 * compact viewport the thread list opens as an overlay on hover or focus.
 */
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { cn } from "@/lib/utils";
import { workstreamColorStyle } from "../../domain/workstreamColor.ts";
import { ThreadChip } from "../thread/ThreadChip.tsx";
import type {
  MiniFlow,
  MiniLink,
  Miniature,
  MiniWorkstream,
} from "./suggestionMiniatures.ts";
import { PATH_SEPARATOR } from "../../domain/workstream-path.ts";

/** Titles the card lists before it gives the rest as a count. */
const TITLES_SHOWN = 12;
/** Height of the "rows above" and "rows below" lines at the pane's edges. */
const NOTE_PX = 17;
/** Minimum vertical hit target for thin ribbons so 1–2 thread flows stay easy to hover. */
const MIN_RIBBON_HIT_PX = 14;

/** Height of the soft vertical fade at clipped scroll edges. */
const FADE_PX = 10;

const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
const total = (flow: MiniFlow) => flow.threads.length;
const labelOf = (to: MiniFlow["to"]) =>
  to.prefix ? `${to.prefix}${PATH_SEPARATOR}${to.name}` : to.name;

type Ribbon = { flow: number; d: string; hitD: string; thin: boolean };
type Connector = { key: string; d: string; color: MiniLink["color"] };
type Notes = { above: [number, number]; below: [number, number] };
type Geometry = {
  ribbons: Ribbon[];
  connectors: Connector[];
  /** Each flow's vertical center in the scrolled content. */
  centers: number[];
  notes: Notes;
};

const NO_NOTES: Notes = { above: [0, 0], below: [0, 0] };

const ribbonPath = (
  x0: number,
  x1: number,
  x2: number,
  x3: number,
  a1: number,
  a2: number,
  b1: number,
  b2: number,
) => {
  const dx = x2 - x1;
  const mx = (x1 + x2) / 2;
  const am = (a1 + a2) / 2;
  const bm = (b1 + b2) / 2;
  const h = (a2 - a1 + (b2 - b1)) / 2;
  // Offset the top and bottom cubic Bezier control points symmetrically along X
  // so perpendicular thickness stays ~h through steep curves instead of pinching
  // down by 1 / sqrt(1 + (dy/dx)^2).
  let shift = 0;
  if (dx > 0 && h > 0) {
    const ty = 1.5 * (bm - am);
    const tLen = Math.hypot(dx, ty);
    shift = (h / 1.5) * (ty / (tLen + dx));
    const cap = dx * 0.45;
    shift = Math.max(-cap, Math.min(cap, shift));
  }
  const topX = mx + shift;
  const botX = mx - shift;
  return `M${x0} ${a1}H${x1}C${topX} ${a1} ${topX} ${b1} ${x2} ${b1}H${x3}V${b2}H${x2}C${botX} ${b2} ${botX} ${a2} ${x1} ${a2}H${x0}Z`;
};

/**
 * Expands each flow's vertical span to at least `MIN_RIBBON_HIT_PX` for easier
 * pointer targeting, clamped to midpoints between neighboring flows on the same
 * side so stacked multi-flow hit paths never overlap and steal hover.
 */
function padSpans(
  spans: readonly (readonly [number, number] | null)[],
): (readonly [number, number] | null)[] {
  const ordered = spans
    .map((span, index) => (span ? { index, from: span[0], to: span[1] } : null))
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((a, b) => a.from - b.from || a.to - b.to);
  const out: (readonly [number, number] | null)[] = spans.map(() => null);
  ordered.forEach((item, at) => {
    const extra = Math.max(0, (MIN_RIBBON_HIT_PX - (item.to - item.from)) / 2);
    const prev = ordered[at - 1];
    const next = ordered[at + 1];
    const minTop = prev ? (prev.to + item.from) / 2 : -Infinity;
    const maxBottom = next ? (item.to + next.from) / 2 : Infinity;
    out[item.index] = [
      Math.min(item.from, Math.max(minTop, item.from - extra)),
      Math.max(item.to, Math.min(maxBottom, item.to + extra)),
    ] as const;
  });
  return out;
}

/**
 * Ratio of post-transform viewport pixels (`getBoundingClientRect`) to local
 * CSS pixels (`offsetWidth`/`offsetHeight`). Dialog enter animations such as
 * `zoom-in-95` temporarily scale the modal, so rect deltas are divided by this
 * ratio before writing SVG paths or comparing with unscaled layout metrics.
 */
function transformScale(el: HTMLElement, rect: DOMRect) {
  return {
    x: el.offsetWidth > 0 && rect.width > 0 ? rect.width / el.offsetWidth : 1,
    y:
      el.offsetHeight > 0 && rect.height > 0
        ? rect.height / el.offsetHeight
        : 1,
  };
}

/** Everything the layout decides, measured from the drawn ticks and labels. */
function measure(
  scroller: HTMLElement,
  flows: readonly MiniFlow[],
  links: readonly MiniLink[],
): Geometry {
  const grid = scroller.firstElementChild as HTMLElement;
  const column = (side: string) =>
    grid.querySelector<HTMLElement>(`[data-side="${side}"]`)!;
  const g = grid.getBoundingClientRect();
  const scale = transformScale(grid, g);
  const nowBox = column("now").getBoundingClientRect();
  const afterBox = column("after").getBoundingClientRect();
  const x0 = (nowBox.left - g.left) / scale.x;
  const x1 = (nowBox.right - g.left) / scale.x;
  const x2 = (afterBox.left - g.left) / scale.x;
  const x3 = (afterBox.right - g.left) / scale.x;
  const span = (side: string, flow: number) => {
    const rects = [
      ...column(side).querySelectorAll<HTMLElement>(`[data-flow="${flow}"]`),
    ].map((tick) => tick.getBoundingClientRect());
    return rects.length
      ? ([
          (Math.min(...rects.map((r) => r.top)) - g.top) / scale.y - 0.5,
          (Math.max(...rects.map((r) => r.bottom)) - g.top) / scale.y + 0.5,
        ] as const)
      : null;
  };
  const labelAnchor = (side: string, key: string) => {
    const el = [
      ...column(side).querySelectorAll<HTMLElement>("[data-mini-key]"),
    ].find((candidate) => candidate.dataset.miniKey === key);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    let textRight = r.right;
    if (side === "now" && typeof document.createRange === "function") {
      try {
        const range = document.createRange();
        range.selectNodeContents(el);
        const tr = range.getBoundingClientRect();
        if (tr.width > 0) textRight = Math.min(r.right, tr.right);
      } catch {
        // Fallback to element box when range measurement is unavailable.
      }
    }
    return {
      y: ((r.top + r.bottom) / 2 - g.top) / scale.y,
      x:
        side === "now"
          ? Math.min(x1 + 4, (textRight - g.left) / scale.x + 8)
          : (r.left - g.left) / scale.x - 6,
    };
  };
  const nowSpans = flows.map((flow) => span("now", flow.index));
  const afterSpans = flows.map((flow) => span("after", flow.index));
  const nowHitSpans = padSpans(nowSpans);
  const afterHitSpans = padSpans(afterSpans);
  const ribbons: Ribbon[] = [];
  const centers: number[] = [];
  flows.forEach((flow, at) => {
    const from = nowSpans[at];
    const to = afterSpans[at];
    const hitFrom = nowHitSpans[at];
    const hitTo = afterHitSpans[at];
    if (!from || !to || !hitFrom || !hitTo) return;
    const [a1, a2] = from;
    const [b1, b2] = to;
    const [ha1, ha2] = hitFrom;
    const [hb1, hb2] = hitTo;
    centers[flow.index] = (b1 + b2) / 2;
    ribbons.push({
      flow: flow.index,
      thin: total(flow) < 3,
      d: ribbonPath(x0, x1, x2, x3, a1, a2, b1, b2),
      hitD: ribbonPath(x0, x1, x2, x3, ha1, ha2, hb1, hb2),
    });
  });
  const connectors: Connector[] = [];
  for (const link of links) {
    const from = labelAnchor("now", link.from);
    const to = labelAnchor("after", link.to);
    if (!from || !to) continue;
    // Run straight out of the Now label to the middle gap, then curve smoothly
    // into the After label so connectors never cut through neighboring names.
    const gapLeft = Math.max(from.x, x1);
    const mx = (gapLeft + to.x) / 2;
    connectors.push({
      key: `${link.from}->${link.to}`,
      color: link.color,
      d: `M${from.x} ${from.y}H${gapLeft}C${mx} ${from.y} ${mx} ${to.y} ${to.x} ${to.y}`,
    });
  }
  return { ribbons, connectors, centers, notes: NO_NOTES };
}

/**
 * Scrolls the touched rows to the middle when the sidebars overflow, and
 * hides each workstream that an edge would cut, returning the counts of the
 * rows hidden beyond each edge, per sidebar. A workstream goes whole, name
 * and ticks together, so no edge shows ticks without the name they belong to.
 */
function crop(scroller: HTMLElement, initial: boolean) {
  const grid = scroller.firstElementChild as HTMLElement;
  for (const group of grid.querySelectorAll<HTMLElement>(".ws-mini-group"))
    group.style.visibility = "";
  const height = scroller.clientHeight;
  if (grid.offsetHeight <= height + 1) return NO_NOTES;
  const g = grid.getBoundingClientRect();
  const scaleY = transformScale(grid, g).y;
  if (initial) {
    const hot = [
      ...grid.querySelectorAll<HTMLElement>("[data-hot-row], [data-flow]"),
    ].map((row) => row.getBoundingClientRect());
    if (hot.length) {
      const top = (Math.min(...hot.map((r) => r.top)) - g.top) / scaleY;
      const bottom = (Math.max(...hot.map((r) => r.bottom)) - g.top) / scaleY;
      scroller.scrollTop =
        bottom - top > height - 80 ? top - 40 : (top + bottom) / 2 - height / 2;
    }
  }
  const box = scroller.getBoundingClientRect();
  const scrolled = scroller.scrollTop > 0;
  const more = scroller.scrollTop + height < grid.offsetHeight - 1;
  const notes: Notes = { above: [0, 0], below: [0, 0] };
  (["now", "after"] as const).forEach((side, at) => {
    const column = grid.querySelector<HTMLElement>(`[data-side="${side}"]`)!;
    for (const group of column.children as Iterable<HTMLElement>) {
      const r = group.getBoundingClientRect();
      const above = scrolled && (r.top - box.top) / scaleY < NOTE_PX;
      const below = more && (box.bottom - r.bottom) / scaleY < NOTE_PX;
      if (!above && !below) continue;
      group.style.visibility = "hidden";
      const rows = group.querySelectorAll("[data-row]").length;
      if (above) notes.above[at]! += rows;
      else notes.below[at]! += rows;
    }
  });
  return notes;
}

/** The sole flow a workstream's moving ticks belong to, or null when none or mixed. */
function singleFlowOf(node: MiniWorkstream): number | null {
  let found: number | null = null;
  for (const tick of node.ticks) {
    if (tick.flow === null) continue;
    if (found !== null && found !== tick.flow) return null;
    found = tick.flow;
  }
  return found;
}

function Workstream({
  node,
  flowStyles,
  activeFlow,
  pinnedFlow,
  multiFlow,
  onHoverFlow,
  onLeaveFlow,
  onToggleFlow,
  sub = false,
}: {
  node: MiniWorkstream;
  flowStyles: readonly CSSProperties[];
  activeFlow: number | null;
  pinnedFlow: number | null;
  multiFlow: boolean;
  onHoverFlow: (flow: number) => void;
  onLeaveFlow: (flow: number) => void;
  onToggleFlow: (flow: number) => void;
  sub?: boolean;
}) {
  const nodeFlow = singleFlowOf(node);
  const dimmed =
    multiFlow &&
    activeFlow !== null &&
    nodeFlow !== null &&
    activeFlow !== nodeFlow;
  const labelContent = (
    <>
      {node.prefix ? (
        <span className="ws-mini-prefix">{node.prefix}: </span>
      ) : null}
      {node.name}
      {node.emptied ? <span className="ws-mini-empty"> empty</span> : null}
    </>
  );
  return (
    <div
      className={cn(
        "ws-mini-group",
        sub && "ws-mini-sub",
        node.hot && node.color && "ws-mini-accent",
      )}
      data-hot={node.hot ? "" : undefined}
      data-emptied={node.emptied ? "" : undefined}
      data-flow-dim={dimmed ? "" : undefined}
      data-flow-interactive={nodeFlow !== null ? "" : undefined}
      style={
        node.hot && node.color
          ? (workstreamColorStyle(node.color) as CSSProperties)
          : undefined
      }
      onMouseEnter={nodeFlow !== null ? () => onHoverFlow(nodeFlow) : undefined}
      onMouseLeave={nodeFlow !== null ? () => onLeaveFlow(nodeFlow) : undefined}
    >
      {nodeFlow !== null ? (
        <button
          type="button"
          className="ws-mini-name w-full cursor-pointer border-0 bg-transparent p-0 text-left font-sans focus-visible:outline-2 focus-visible:outline-ring"
          data-row
          data-mini-key={node.key}
          data-hot-row={node.hot ? "" : undefined}
          aria-pressed={pinnedFlow === nodeFlow ? true : undefined}
          onClick={() => onToggleFlow(nodeFlow)}
          onFocus={() => onHoverFlow(nodeFlow)}
          onBlur={() => onLeaveFlow(nodeFlow)}
        >
          {labelContent}
        </button>
      ) : (
        <span
          className="ws-mini-name"
          data-row
          data-mini-key={node.key}
          data-hot-row={node.hot ? "" : undefined}
        >
          {labelContent}
        </span>
      )}
      {node.ticks.map((tick, at) => (
        <i
          key={at}
          data-row
          data-flow={tick.flow ?? undefined}
          data-hidden={tick.hidden ? "" : undefined}
          className={cn("ws-mini-tick", tick.flow !== null && "ws-mini-accent")}
          style={
            {
              width: tick.width,
              ...(tick.flow !== null ? flowStyles[tick.flow] : null),
            } as CSSProperties
          }
        />
      ))}
      {node.subs.map((child) => (
        <Workstream
          key={child.key}
          node={child}
          flowStyles={flowStyles}
          activeFlow={activeFlow}
          pinnedFlow={pinnedFlow}
          multiFlow={multiFlow}
          onHoverFlow={onHoverFlow}
          onLeaveFlow={onLeaveFlow}
          onToggleFlow={onToggleFlow}
          sub
        />
      ))}
    </div>
  );
}

export function SuggestionMiniatures({
  model,
  summary,
  compact = false,
}: {
  model: Miniature;
  /** Narrow layout: the thread titles cover the drawing's foot, not its side. */
  compact?: boolean;
  /** The drawing in words, for a screen reader. */
  summary: string;
}) {
  const svgId = useId();
  const wrap = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const centered = useRef(false);
  const [geometry, setGeometry] = useState<Geometry>({
    ribbons: [],
    connectors: [],
    centers: [],
    notes: NO_NOTES,
  });
  const [hovered, setHovered] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const [cardHeight, setCardHeight] = useState(0);
  const [wrapHeight, setWrapHeight] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const flowStyles = useMemo(
    () => model.flows.map((flow) => workstreamColorStyle(flow.color)),
    [model.flows],
  );
  const hasHidden = [...model.now, ...model.after].some(function some(
    node: MiniWorkstream,
  ): boolean {
    return node.ticks.some((tick) => tick.hidden) || node.subs.some(some);
  });

  useLayoutEffect(() => {
    const box = wrap.current;
    const pane = scroller.current;
    if (!box || !pane) return;
    const run = () => {
      const next = measure(pane, model.flows, model.links);
      next.notes = crop(pane, !centered.current);
      centered.current = true;
      setGeometry(next);
      setScrollTop(pane.scrollTop);
      setWrapHeight(box.clientHeight);
      setCardHeight(card.current?.offsetHeight ?? 0);
    };
    run();
    const onScroll = () => {
      const notes = crop(pane, false);
      setGeometry((was) => ({ ...was, notes }));
      setScrollTop(pane.scrollTop);
    };
    pane.addEventListener("scroll", onScroll, { passive: true });
    const resize =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(run);
    resize?.observe(box);
    void document.fonts?.ready.then(run);
    return () => {
      pane.removeEventListener("scroll", onScroll);
      resize?.disconnect();
    };
  }, [model]);

  const multiFlow = model.flows.length > 1;
  const shown = compact
    ? (pinned ?? hovered)
    : (hovered ?? pinned ?? (model.flows.length > 0 ? 0 : null));
  const flow = shown === null ? null : (model.flows[shown] ?? null);
  useLayoutEffect(() => {
    setCardHeight(card.current?.offsetHeight ?? 0);
    setWrapHeight(wrap.current?.clientHeight ?? 0);
  }, [shown, model]);
  const cardTop =
    flow && geometry.centers[flow.index] !== undefined
      ? Math.max(
          0,
          Math.min(
            geometry.centers[flow.index]! - scrollTop - cardHeight / 2,
            wrapHeight - cardHeight,
          ),
        )
      : 0;

  const revealFlow = (flowIndex: number) => {
    const pane = scroller.current;
    const center = geometry.centers[flowIndex];
    if (!pane || center === undefined || pane.clientHeight <= 0) return;
    const safeTop = pane.scrollTop + NOTE_PX + 12;
    const safeBottom = pane.scrollTop + pane.clientHeight - NOTE_PX - 12;
    if (center < safeTop || center > safeBottom) {
      pane.scrollTop = Math.max(0, center - pane.clientHeight / 2);
    }
  };

  const toggleFlow = (flowIndex: number) => {
    setPinned((was) => (was === flowIndex ? null : flowIndex));
  };

  useEffect(() => {
    if (pinned === null) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest("[data-flow-interactive]")
      )
        return;
      setPinned(null);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (!compact || event.key !== "Escape") return;
      event.stopPropagation();
      setPinned(null);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [compact, pinned]);

  const stepBand = (
    event: KeyboardEvent<SVGPathElement>,
    flowIndex: number,
  ) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      toggleFlow(flowIndex);
      return;
    }
    if (event.key === "Escape" && pinned !== null) {
      event.preventDefault();
      event.stopPropagation();
      setPinned(null);
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const bands = [
      ...(wrap.current?.querySelectorAll<SVGPathElement>("path[tabindex]") ??
        []),
    ];
    const at = bands.indexOf(event.currentTarget);
    bands[
      (at + (event.key === "ArrowDown" ? 1 : -1) + bands.length) % bands.length
    ]?.focus();
  };

  const hasAbove = geometry.notes.above[0] > 0 || geometry.notes.above[1] > 0;
  const hasBelow = geometry.notes.below[0] > 0 || geometry.notes.below[1] > 0;
  const clipTop = hasAbove ? NOTE_PX : 0;
  const clipBottom = hasBelow ? NOTE_PX : 0;
  const clipHeight = Math.max(0, wrapHeight - clipTop - clipBottom);
  const clipY = scrollTop + clipTop;
  const shouldClip = (hasAbove || hasBelow) && wrapHeight > 0 && clipHeight > 0;
  const fadeTopRatio = hasAbove ? Math.min(0.25, FADE_PX / clipHeight) : 0;
  const fadeBottomRatio = hasBelow
    ? Math.max(0.75, 1 - FADE_PX / clipHeight)
    : 1;
  const clipId = `${svgId}-clip`;
  const maskId = `${svgId}-mask`;
  const gradId = `${svgId}-grad`;

  const titlesCard = flow ? (
    <div
      ref={card}
      role={compact ? "tooltip" : "region"}
      aria-label={compact ? undefined : "Moving threads"}
      data-flow-interactive=""
      style={{ top: cardTop }}
      className={cn(
        "ws-mini-titles absolute animate-in fade-in-0 text-xs leading-[17px] text-foreground duration-100 motion-reduce:animate-none",
        compact
          ? "pointer-events-none"
          : "inset-x-0 max-h-full overflow-y-auto",
      )}
    >
      <p className="m-0 mb-1.5 text-foreground text-pretty">
        {flow.to.prefix ? (
          <span className="text-muted-foreground">{flow.to.prefix}: </span>
        ) : null}
        {flow.to.name}
        <span className="ml-1.5 whitespace-nowrap text-muted-foreground">
          {plural(total(flow), "thread")}
        </span>
      </p>
      {compact ? (
        flow.threads.slice(0, TITLES_SHOWN).map((thread) => (
          <p key={thread.id} className="m-0 mb-0.5 text-pretty">
            {thread.title}
          </p>
        ))
      ) : (
        <div className="space-y-1">
          {flow.threads.slice(0, TITLES_SHOWN).map((thread) => (
            <div
              key={thread.id}
              className="min-w-0 text-[13px] leading-[18px] text-foreground"
            >
              <ThreadChip threadId={thread.id} fallback={thread.title} inline />
            </div>
          ))}
        </div>
      )}
      {flow.threads.length > TITLES_SHOWN ? (
        <p className="m-0 mt-1 text-muted-foreground">
          and {flow.threads.length - TITLES_SHOWN} more
        </p>
      ) : null}
    </div>
  ) : null;

  return (
    <div
      data-compact={compact ? "" : undefined}
      data-flows={model.flows.length ? "" : undefined}
      className="ws-mini flex min-h-0 flex-1 flex-col"
    >
      <p className="sr-only">{summary}</p>
      <div className="flex min-h-0 flex-1 gap-4">
        <div className="ws-mini-stage flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="ws-mini-caps mb-1.5 grid h-7 shrink-0 items-center text-xs text-muted-foreground">
            <span>Now</span>
            <span className="col-start-3">After accepting</span>
          </div>
          <div ref={wrap} className="ws-mini-wrap relative min-h-0 flex-1">
            <div
              ref={scroller}
              className="ws-mini-scroll absolute inset-0 overflow-y-auto rounded-sm"
            >
              <div className="ws-mini-grid relative">
                <div data-side="now" className="min-w-0">
                  {model.now.map((node) => (
                    <Workstream
                      key={node.key}
                      node={node}
                      flowStyles={flowStyles}
                      activeFlow={shown}
                      pinnedFlow={pinned}
                      multiFlow={multiFlow}
                      onHoverFlow={setHovered}
                      onLeaveFlow={(f) =>
                        setHovered((now) => (now === f ? null : now))
                      }
                      onToggleFlow={toggleFlow}
                    />
                  ))}
                </div>
                <div data-side="after" className="col-start-3 min-w-0">
                  {model.after.map((node) => (
                    <Workstream
                      key={node.key}
                      node={node}
                      flowStyles={flowStyles}
                      activeFlow={shown}
                      pinnedFlow={pinned}
                      multiFlow={multiFlow}
                      onHoverFlow={setHovered}
                      onLeaveFlow={(f) =>
                        setHovered((now) => (now === f ? null : now))
                      }
                      onToggleFlow={toggleFlow}
                    />
                  ))}
                </div>
                <svg
                  aria-hidden={geometry.ribbons.length ? undefined : true}
                  className="pointer-events-none absolute inset-0 size-full overflow-visible"
                >
                  {shouldClip ? (
                    <defs>
                      <clipPath id={clipId}>
                        <rect
                          x={-8}
                          y={clipY}
                          width={9999}
                          height={clipHeight}
                        />
                      </clipPath>
                      <linearGradient
                        id={gradId}
                        gradientUnits="userSpaceOnUse"
                        x1={0}
                        y1={clipY}
                        x2={0}
                        y2={clipY + clipHeight}
                      >
                        <stop
                          offset="0"
                          stopColor="white"
                          stopOpacity={hasAbove ? 0 : 1}
                        />
                        {hasAbove ? (
                          <stop
                            offset={fadeTopRatio}
                            stopColor="white"
                            stopOpacity={1}
                          />
                        ) : null}
                        {hasBelow ? (
                          <stop
                            offset={fadeBottomRatio}
                            stopColor="white"
                            stopOpacity={1}
                          />
                        ) : null}
                        <stop
                          offset="1"
                          stopColor="white"
                          stopOpacity={hasBelow ? 0 : 1}
                        />
                      </linearGradient>
                      <mask
                        id={maskId}
                        maskUnits="userSpaceOnUse"
                        x={-8}
                        y={clipY}
                        width={9999}
                        height={clipHeight}
                      >
                        <rect
                          x={-8}
                          y={clipY}
                          width={9999}
                          height={clipHeight}
                          fill={`url(#${gradId})`}
                        />
                      </mask>
                    </defs>
                  ) : null}
                  <g
                    clipPath={shouldClip ? `url(#${clipId})` : undefined}
                    mask={shouldClip ? `url(#${maskId})` : undefined}
                  >
                    {geometry.connectors.map((connector) => (
                      <path
                        key={connector.key}
                        d={connector.d}
                        aria-hidden
                        className="ws-mini-link ws-mini-accent"
                        style={
                          workstreamColorStyle(connector.color) as CSSProperties
                        }
                      />
                    ))}
                    {geometry.ribbons.map((ribbon) => {
                      const f = model.flows[ribbon.flow]!;
                      const on =
                        shown === ribbon.flow &&
                        (multiFlow ||
                          hovered === ribbon.flow ||
                          pinned === ribbon.flow);
                      const dim =
                        multiFlow && shown !== null && shown !== ribbon.flow;
                      return (
                        <g key={ribbon.flow} className="ws-mini-ribbon-group">
                          <path
                            d={ribbon.d}
                            aria-hidden
                            data-thin={ribbon.thin ? "" : undefined}
                            data-on={on ? "" : undefined}
                            data-dim={dim ? "" : undefined}
                            className="ws-mini-ribbon ws-mini-accent"
                            style={flowStyles[ribbon.flow] as CSSProperties}
                          />
                          <path
                            d={ribbon.hitD}
                            tabIndex={0}
                            role="button"
                            data-flow-interactive=""
                            aria-pressed={
                              pinned === ribbon.flow ? true : undefined
                            }
                            aria-label={`${plural(total(f), "thread")} to ${labelOf(f.to)}: ${f.threads.map((t) => t.title).join(", ")}`}
                            className="ws-mini-ribbon-hit"
                            onClick={() => toggleFlow(ribbon.flow)}
                            onMouseEnter={() => setHovered(ribbon.flow)}
                            onMouseLeave={() =>
                              setHovered((now) =>
                                now === ribbon.flow ? null : now,
                              )
                            }
                            onFocus={() => {
                              setHovered(ribbon.flow);
                              revealFlow(ribbon.flow);
                            }}
                            onBlur={() =>
                              setHovered((now) =>
                                now === ribbon.flow ? null : now,
                              )
                            }
                            onKeyDown={(event) => stepBand(event, ribbon.flow)}
                          />
                        </g>
                      );
                    })}
                  </g>
                </svg>
              </div>
            </div>
            {(
              [
                ["top", "now", geometry.notes.above[0]!, "above"],
                ["bottom", "now", geometry.notes.below[0]!, "below"],
                ["top", "after", geometry.notes.above[1]!, "above"],
                ["bottom", "after", geometry.notes.below[1]!, "below"],
              ] as const
            ).map(([edge, side, count, where]) =>
              count > 0 ? (
                <span
                  key={`${edge}${side}`}
                  className={cn(
                    "ws-mini-note absolute h-[17px] bg-background text-[11px] leading-[17px] tabular-nums text-muted-foreground",
                    edge === "top" ? "top-0" : "bottom-0",
                    side === "now" ? "ws-mini-note-now" : "ws-mini-note-after",
                  )}
                >
                  {plural(count, "row")} {where}
                </span>
              ) : null,
            )}
            {compact ? titlesCard : null}
          </div>
        </div>
        {!compact && model.flows.length > 0 ? (
          <div className="ws-mini-aside relative mt-[34px] shrink-0">
            {titlesCard}
          </div>
        ) : null}
      </div>
      {hasHidden || model.archived > 0 ? (
        <p className="m-0 shrink-0 pt-1.5 text-[11px] leading-4 text-muted-foreground">
          {hasHidden
            ? "Dashed ticks are snoozed threads, which the sidebar doesn't list."
            : null}
          {hasHidden && model.archived > 0 ? " " : null}
          {model.archived > 0
            ? `${plural(model.archived, "archived thread")}${model.flows.length > 0 ? " also" : ""} ${model.archived === 1 ? "moves" : "move"} and ${model.archived === 1 ? "isn't" : "aren't"} drawn.`
            : null}
        </p>
      ) : null}
    </div>
  );
}
