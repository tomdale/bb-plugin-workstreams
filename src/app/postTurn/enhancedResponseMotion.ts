import { flushSync } from "react-dom";
import { EASE_IN_OUT, EASE_OUT } from "../composer/recapMotion.ts";
import { detachInPlace, findThreadScroller } from "./enhancedResponseScroll.ts";
import {
  beginArrivingEnhancedResponse,
  settleArrivingEnhancedResponse,
} from "./activeEnhancedResponses.ts";

const RECEDE_MS = 110,
  REDUCED_RECEDE_MS = 100,
  RESOLVE_MS = 280,
  RISE_PX = 6,
  GROUP_STAGGER_MS = 35;
/** Matches `[data-ws-expanded-original]`'s top margin in styles.css. */
const HOST_MARGIN_PX = 8;
const SWAP = "ws-enhanced-swap",
  DISCLOSE = "ws-original-disclosure";
const clamp = (min: number, value: number, max: number) =>
  Math.max(min, Math.min(value, max));
const handoffMs = (d: number) => clamp(260, Math.round(200 + 0.5 * d), 460);
const discloseOpenMs = (d: number) =>
  clamp(220, Math.round(180 + 0.45 * d), 420);
const discloseCloseMs = (d: number) =>
  clamp(200, Math.round(160 + 0.4 * d), 360);
const px = (value: number) => `${value}px`;
const pixels = (value: string) => parseFloat(value) || 0;
const reduced = () =>
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
const canAnimate = () =>
  document.visibilityState === "visible" &&
  typeof Element.prototype.animate === "function";

type Band = { top: number; bottom: number };
/**
 * The part of the pane a reader sees: below its sticky heading, above its
 * footer. `pinned` gives the band of a pane BB is about to pin to its bottom,
 * where the footer rests on the pane's lower edge wherever it is drawn now.
 */
function bandFor(pane: HTMLElement | null, pinned = false): Band {
  if (!pane) return { top: 0, bottom: window.innerHeight };
  const rect = pane.getBoundingClientRect();
  const footer = pane
    .querySelector("[data-scroll-footer]")
    ?.getBoundingClientRect();
  return {
    top: rect.top + pixels(getComputedStyle(pane).scrollPaddingTop),
    bottom: !footer
      ? rect.bottom
      : pinned
        ? rect.bottom - footer.height
        : Math.min(rect.bottom, footer.top),
  };
}
function visible(rect: Band, band: Band) {
  return Math.max(
    0,
    Math.min(rect.bottom, band.bottom) - Math.max(rect.top, band.top),
  );
}
export function planHandoff(
  raw: number,
  brief: number,
  bandHeight: number,
  still: boolean,
) {
  const delta = clamp(0, brief, bandHeight) - clamp(0, raw, bandHeight);
  const shape =
    still || Math.abs(delta) < 1 ? "still" : delta > 0 ? "open" : "close";
  return {
    shape,
    distance: shape === "still" ? 0 : Math.abs(delta),
    duration: handoffMs(Math.abs(delta)),
  };
}

export function createEnhancedResponseMotion({
  row,
  host,
  anchor,
  absorbed,
  threadId,
  turnId,
  arrive,
  alignment,
}: {
  row: HTMLElement;
  host: HTMLElement;
  anchor: HTMLElement;
  absorbed: HTMLElement[];
  threadId: string;
  turnId: string;
  arrive: boolean;
  alignment: (freshForm: boolean) => (() => void) | null;
}) {
  const pane = findThreadScroller(row);
  let nodes = [host, ...absorbed];
  let expanded = false;
  const originalDisplay = new Map<
    HTMLElement,
    { value: string; priority: string }
  >();
  function hideHost(el: HTMLElement) {
    if (!originalDisplay.has(el))
      originalDisplay.set(el, {
        value: el.style.display,
        priority: el.style.getPropertyPriority("display"),
      });
    el.removeAttribute("data-ws-expanded-original");
    el.setAttribute("data-ws-replaced-original", "");
    el.style.display = "none";
  }
  function restoreHost(el: HTMLElement, expanded = false) {
    el.removeAttribute("data-ws-replaced-original");
    el.toggleAttribute("data-ws-expanded-original", expanded);
    const original = originalDisplay.get(el);
    if (original) {
      if (original.value) {
        el.style.setProperty("display", original.value, original.priority);
      } else {
        el.style.removeProperty("display");
      }
      if (!el.style.length) el.removeAttribute("style");
    }
  }
  const animations = new Map<Animation, HTMLElement>();
  const inBand = () => {
    const band = bandFor(pane);
    return [row, ...nodes].some(
      (el) => visible(el.getBoundingClientRect(), band) > 0,
    );
  };
  let pending = arrive && canAnimate() && inBand();
  if (pending) {
    anchor.dataset.wsSwap = "pending";
    beginArrivingEnhancedResponse(threadId, turnId, pane);
  }
  let generation = 0;
  let disposed = false;
  const disclosing = new Set<HTMLElement>();
  function settle() {
    if (!pending) return;
    pending = false;
    delete anchor.dataset.wsSwap;
    settleArrivingEnhancedResponse(threadId, turnId, pane);
  }
  function stop() {
    generation++;
    disclosing.clear();
    for (const animation of animations.keys()) {
      animation.onfinish = null;
      animation.cancel();
    }
    animations.clear();
  }
  function play(
    el: HTMLElement,
    id: string,
    frames: Keyframe[],
    timing: KeyframeAnimationOptions,
    finish?: () => void,
    hold = false,
  ) {
    const token = generation;
    const animation = el.animate(frames, { id, ...timing });
    animations.set(animation, el);
    animation.onfinish = () => {
      if (generation !== token || !animations.has(animation)) return;
      if (!hold) {
        animations.delete(animation);
        animation.cancel();
      }
      finish?.();
    };
    return animation;
  }
  function recap() {
    return [
      ...(pane?.querySelectorAll<HTMLElement>("[data-ws-enhanced-recap]") ??
        []),
    ].find(
      (el) =>
        el.dataset.wsEnhancedRecap === turnId &&
        el.dataset.wsRecapThread === threadId,
    );
  }
  function mount(open = false, brief = true) {
    disposed = false;
    expanded = open;
    if (open) {
      settle();
      nodes.forEach((el) => restoreHost(el, brief && el === host));
      return;
    }
    if (!pending) {
      nodes.forEach(hideHost);
      return;
    }
    const band = bandFor(pane);
    if (
      !canAnimate() ||
      ![row, ...nodes].some(
        (el) => visible(el.getBoundingClientRect(), band) > 0,
      )
    ) {
      settle();
      nodes.forEach(hideHost);
      return;
    }
    const ink = [
      host,
      ...absorbed.filter((el) => visible(el.getBoundingClientRect(), band) > 0),
    ];
    const card = recap();
    if (card) ink.push(card);
    function swap() {
      const wrapper = anchor.querySelector<HTMLElement>("[data-ws-post-turn]");
      if (!wrapper || !row.isConnected) {
        dispose();
        return;
      }
      const before = bandFor(pane);
      const attached = Boolean(row.closest("[data-scroll-attached]"));
      const rawRects = nodes.map((el) => el.getBoundingClientRect());
      const rawHeights = rawRects.map((rect) => visible(rect, before));
      const rawTop = Math.min(
        ...rawRects.filter((_, i) => rawHeights[i]! > 0).map((r) => r.top),
      );
      const freshForm = Boolean(anchor.querySelector("[data-ws-inline-form]"));
      let align = alignment(freshForm);
      nodes.forEach(hideHost);
      stop();
      flushSync(settle);
      if (disposed) return;
      align?.();
      // BB pins an attached pane to its new bottom before the next paint,
      // after this measurement, and until then props the scroll extent up at
      // its old height. Measure the brief where it will be painted: at the
      // end of the pane's content as it is now laid out.
      const measureEnhancedResponse = (isPinned: boolean) => {
        const content = isPinned ? pane?.firstElementChild : null;
        const pin =
          pane && content
            ? Math.max(
                0,
                content.getBoundingClientRect().height - pane.clientHeight,
              ) - pane.scrollTop
            : 0;
        const bandAfter = bandFor(pane, isPinned);
        const box = wrapper.getBoundingClientRect();
        const r = {
          top: box.top - pin,
          bottom: box.bottom - pin,
          height: box.height,
        };
        const st = getComputedStyle(wrapper);
        const mt = pixels(st.marginTop);
        const mb = pixels(st.marginBottom);
        return {
          after: bandAfter,
          rect: r,
          pin,
          marginTop: mt,
          marginBottom: mb,
          occupied: { top: r.top - mt, bottom: r.bottom + mb },
        };
      };
      let measured = measureEnhancedResponse(attached && !align);
      // When the raw response already filled the viewport and the incoming
      // brief is taller than the band, land on the brief's masthead inside
      // this blank swap frame so the reader sees the title instead of the tail.
      if (
        attached &&
        !align &&
        rawTop <= measured.after.top &&
        measured.occupied.top < measured.after.top
      ) {
        const landTop = alignment(true);
        if (landTop) {
          align = landTop;
          landTop();
          measured = measureEnhancedResponse(false);
        }
      }
      const { after, rect, pin, marginTop, marginBottom, occupied } = measured;
      const calm = reduced();
      const still = calm || Boolean(align) || freshForm;
      // An attached pane pins the brief's bottom, so the handoff is the travel
      // of the edge above it, from the raw response's top to the brief's. The
      // footer changes height in the same frame, so visible heights taken
      // before and after it would not describe that edge. An edge above the
      // band counts as resting at the band's top inset so a brief taller than
      // the band stops cleanly with its masthead below the sticky heading.
      const floor = after.top;
      const edge = (y: number) => clamp(floor, y, after.bottom);
      const plan = attached
        ? planHandoff(
            after.bottom - edge(rawTop),
            after.bottom - edge(occupied.top),
            after.bottom - floor,
            still,
          )
        : planHandoff(
            rawHeights.reduce((a, b) => a + b, 0),
            visible(occupied, after),
            Math.max(0, before.bottom - before.top),
            still,
          );
      const timing = { duration: plan.duration, easing: EASE_IN_OUT };
      if (plan.shape === "close") {
        let padding = plan.distance;
        for (const [i, el] of absorbed.entries()) {
          const height = Math.min(rawHeights[i + 1]!, padding);
          if (height <= 0) continue;
          padding -= height;
          restoreHost(el);
          play(
            el,
            SWAP,
            [
              { height: px(height), opacity: 0, overflow: "clip" },
              { height: "0px", opacity: 0, overflow: "clip" },
            ],
            { ...timing, fill: "both" },
            () => hideHost(el),
          );
        }
        const side = attached ? "paddingTop" : "paddingBottom";
        if (padding)
          play(
            wrapper,
            SWAP,
            [{ [side]: px(padding) }, { [side]: "0px" }],
            timing,
          );
      } else if (plan.shape === "open") {
        // Only the part inside the band opens. Keep the brief top-aligned so
        // its headline and lead appear immediately as the sheet glides upward.
        // If an attached brief is taller than the band, stop when its masthead
        // reaches the top inset and detach in place before releasing the clip
        // so the headline stays visible while the tail extends below the fold.
        const clipped = clamp(
          0,
          attached
            ? after.top + marginTop - rect.top
            : rect.bottom - after.bottom,
          rect.height,
        );
        const inner = rect.height - clipped;
        const sheet: Keyframe = { overflow: "clip" };
        if (!attached && clipped)
          sheet.marginBottom = px(marginBottom + clipped);
        const shouldDetach = attached && clipped > 0 && Boolean(pane);
        const sheetAnim = play(
          wrapper,
          SWAP,
          [
            {
              ...sheet,
              height: px(Math.max(0, inner - plan.distance)),
            },
            { ...sheet, height: px(inner) },
          ],
          shouldDetach ? { ...timing, fill: "both" } : timing,
          shouldDetach
            ? () => {
                const detach = pane ? detachInPlace(pane) : null;
                animations.delete(sheetAnim);
                sheetAnim.cancel();
                detach?.();
              }
            : undefined,
          shouldDetach,
        );
      }
      const resolve = (el: HTMLElement, delay: number) =>
        play(
          el,
          SWAP,
          [
            {
              opacity: 0,
              ...(calm ? {} : { transform: `translateY(${RISE_PX}px)` }),
            },
            { opacity: 1, ...(calm ? {} : { transform: "translateY(0)" }) },
          ],
          {
            duration: calm ? 150 : RESOLVE_MS,
            easing: calm ? "linear" : EASE_OUT,
            delay: calm ? 0 : delay,
            fill: "backwards",
          },
        );
      const header = wrapper.querySelector<HTMLElement>(".ws-enhanced-header");
      if (header) resolve(header, 0);
      const headerRect = header?.getBoundingClientRect();
      const headerVisible =
        Boolean(header) &&
        (plan.shape === "open" ||
          !headerRect ||
          headerRect.height === 0 ||
          visible(
            { top: headerRect.top - pin, bottom: headerRect.bottom - pin },
            after,
          ) > 0);
      const bodyDelay = headerVisible ? GROUP_STAGGER_MS : 0;
      const group = [
        ...wrapper.querySelectorAll<HTMLElement>(
          "[data-ws-enhanced-response] > :not(.ws-enhanced-header), [data-ws-inline-form]",
        ),
      ];
      const toggle = wrapper.querySelector(
        "[data-ws-toggle-original]",
      )?.parentElement;
      const crown = recap()?.querySelector<HTMLElement>(
        "[data-ws-composer-crown]",
      );
      for (const el of [...group, toggle, crown])
        if (el) resolve(el, bodyDelay);
    }
    ink.forEach((el, i) =>
      play(
        el,
        SWAP,
        [{ opacity: 1 }, { opacity: 0 }],
        {
          duration: reduced() ? REDUCED_RECEDE_MS : RECEDE_MS,
          easing: "linear",
          fill: "forwards",
        },
        i === 0 ? swap : undefined,
        true,
      ),
    );
  }
  function disclose(open: boolean, brief = true) {
    if (disposed) return;
    expanded = open;
    const calm = reduced();
    if (!brief || !canAnimate()) {
      stop();
      settle();
      nodes.forEach((el) =>
        open ? restoreHost(el, brief && el === host) : hideHost(el),
      );
      return;
    }
    const band = bandFor(pane);
    const samples = nodes.map((el) => ({
      rect: el.getBoundingClientRect(),
      reversing: disclosing.has(el),
      opacity:
        el.style.display === "none"
          ? 0
          : Number(getComputedStyle(el).opacity || "1"),
      margin: pixels(getComputedStyle(el).marginTop),
      hidden: el.style.display === "none",
    }));
    stop();
    settle();
    const limit = Math.max(0, band.bottom - band.top);
    let remaining = limit;
    const attached = Boolean(row.closest("[data-scroll-attached]"));
    // With reduced motion the response opens in one step, so the pane leaves
    // the bottom before the response takes its space.
    const place = calm && open && attached && pane ? detachInPlace(pane) : null;
    // Measure the open group at its expanded width before installing effects on any row.
    if (open) nodes.forEach((el) => restoreHost(el, el === host));
    const rects = open
      ? nodes.map((el) => el.getBoundingClientRect())
      : samples.map((s) => s.rect);
    const parts = nodes.map((el, i) => {
      const s = samples[i]!,
        r = rects[i]!;
      const room = clamp(
        0,
        Math.max(band.bottom - r.top, attached && el === host ? limit / 2 : 0),
        limit,
      );
      const cap = Math.min(
        remaining,
        el === host ? Math.min(r.height, room) : visible(r, band),
      );
      remaining -= cap;
      return { el, s, cap };
    });
    const distance = Math.min(
      limit,
      parts.reduce((sum, p) => sum + p.cap, 0),
    );
    const duration = open
      ? discloseOpenMs(distance)
      : discloseCloseMs(distance);
    // Reduced motion ends where the animated opening does, without the travel.
    // The wrapper's bottom margin collapses with `[data-ws-expanded-original]`'s
    // top margin, so only the uncollapsed excess adds scroll height.
    const wrapper = anchor.querySelector<HTMLElement>("[data-ws-post-turn]");
    const marginDelta = Math.max(
      0,
      HOST_MARGIN_PX -
        (wrapper ? pixels(getComputedStyle(wrapper).marginBottom) : 0),
    );
    const opened = parts.find((p) => p.el === host)?.cap;
    place?.(opened ? opened + marginDelta : 0);
    for (const { el, s, cap } of parts) {
      if (!cap) {
        if (!open) hideHost(el);
        continue;
      }
      const targetMargin =
        el === host ? HOST_MARGIN_PX : pixels(getComputedStyle(el).marginTop);
      const fade = play(
        el,
        DISCLOSE,
        [{ opacity: s.opacity }, { opacity: open ? 1 : 0 }],
        {
          duration: calm ? 150 : open ? 200 : 120,
          delay: open && s.hidden && !calm ? 60 : 0,
          easing: "linear",
          fill: open ? "backwards" : "forwards",
        },
        calm && !open
          ? () => {
              hideHost(el);
              animations.delete(fade);
              fade.cancel();
            }
          : undefined,
        !open,
      );
      if (!calm) {
        disclosing.add(el);
        const size = play(
          el,
          DISCLOSE,
          [
            {
              height: px(
                s.hidden ? 0 : open || s.reversing ? s.rect.height : cap,
              ),
              marginTop: px(s.hidden ? 0 : s.margin),
              overflow: "clip",
            },
            {
              height: px(open ? cap : 0),
              marginTop: px(open ? targetMargin : 0),
              overflow: "clip",
            },
          ],
          { duration, easing: EASE_IN_OUT, fill: "both" },
          () => {
            disclosing.delete(el);
            if (!open) {
              hideHost(el);
              fade.cancel();
              animations.delete(fade);
            }
            // The rest of a tall response lands below the fold. An attached
            // pane would follow it down and carry the toggle out of view, so
            // the pane leaves the bottom before the clip lets go.
            const settle = open && pane ? detachInPlace(pane) : null;
            animations.delete(size);
            size.cancel();
            settle?.();
          },
          true,
        );
      }
    }
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    stop();
    settle();
    nodes.forEach((el) => restoreHost(el));
  }
  function syncAbsorbed(next: HTMLElement[]) {
    if (disposed) return;
    for (const el of absorbed) {
      if (next.includes(el)) continue;
      for (const [animation, target] of animations)
        if (target === el) {
          animations.delete(animation);
          animation.onfinish = null;
          animation.cancel();
        }
      disclosing.delete(el);
      restoreHost(el);
      originalDisplay.delete(el);
    }
    for (const el of next)
      if (!absorbed.includes(el) && !expanded) hideHost(el);
    absorbed = next;
    nodes = [host, ...next];
  }
  return { mount, disclose, dispose, syncAbsorbed };
}
export type EnhancedResponseMotion = ReturnType<
  typeof createEnhancedResponseMotion
>;
