/**
 * Module bridge between the thread header button, the app-wide keyboard
 * command, and the mounted DebugFeedbackOverlay. Mirrors `DebugCommand.tsx`
 * and `NextUpCommand.tsx` so `app.commands.register` can synchronously check
 * availability and open the composer for any thread.
 */
import type { FeedbackClientContext } from "../../domain/debug-feedback.ts";

export type FeedbackOpenRequest = {
  readonly threadId: string;
  readonly clientContext: FeedbackClientContext;
};

type Bridge = {
  enabled: boolean;
  open: (request: FeedbackOpenRequest) => void;
};

let activeBridge: Bridge | null = null;

export function registerFeedbackBridge(bridge: Bridge): () => void {
  activeBridge = bridge;
  return () => {
    if (activeBridge === bridge) activeBridge = null;
  };
}

export function isDebugFeedbackAvailable(): boolean {
  return activeBridge?.enabled ?? false;
}

const threadWindow = "[data-thread-window]";

function isOnScreen(element: Element): boolean {
  const rect = element.getBoundingClientRect();
  let left = Math.max(0, rect.left);
  let top = Math.max(0, rect.top);
  let right = Math.min(window.innerWidth, rect.right);
  let bottom = Math.min(window.innerHeight, rect.bottom);
  if (!(left < right && top < bottom)) return false;
  const visibility = getComputedStyle(element).visibility;
  if (visibility === "hidden" || visibility === "collapse") return false;

  for (
    let ancestor: Element | null = element;
    ancestor;
    ancestor = ancestor.parentElement
  ) {
    if (ancestor.matches('[hidden], [inert], [aria-hidden="true"]'))
      return false;
    const style = getComputedStyle(ancestor);
    if (
      style.display === "none" ||
      style.contentVisibility === "hidden" ||
      style.opacity === "0"
    )
      return false;
    if (ancestor === element) continue;
    const clipsX = /^(auto|scroll|hidden|clip|overlay)$/.test(
      style.overflowX || style.overflow,
    );
    const clipsY = /^(auto|scroll|hidden|clip|overlay)$/.test(
      style.overflowY || style.overflow,
    );
    if (!clipsX && !clipsY) continue;
    const clip = ancestor.getBoundingClientRect();
    if (clipsX) {
      left = Math.max(left, clip.left);
      right = Math.min(right, clip.right);
    }
    if (clipsY) {
      top = Math.max(top, clip.top);
      bottom = Math.min(bottom, clip.bottom);
    }
    if (left >= right || top >= bottom) return false;
  }
  return true;
}

function reportingWindow(threadId: string | undefined): ParentNode | null {
  const windows = Array.from(document.querySelectorAll(threadWindow));
  if (!windows.length) return document;
  const visible = windows.filter(isOnScreen);
  if (threadId) {
    const marked = windows.filter((pane) =>
      Array.from(
        pane.querySelectorAll<HTMLElement>("[data-ws-recap-thread]"),
      ).some(
        (recap) =>
          recap.dataset.wsRecapThread === threadId &&
          recap.closest(threadWindow) === pane,
      ),
    );
    if (marked.length) return marked.find(isOnScreen) ?? null;
  }
  return (
    visible.find((pane) => pane.contains(document.activeElement)) ??
    visible.find((pane) =>
      pane.closest('[data-split-pane-id][data-focused="true"]'),
    ) ??
    (visible.length === 1 ? visible[0]! : null)
  );
}

/** Captures the BB client before opening the feedback composer. */
export function collectClientContext(threadId?: string): FeedbackClientContext {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return {};
  }
  const root = document.documentElement;
  const darkClass =
    root.classList.contains("dark") ||
    root.dataset.theme === "dark" ||
    document.body?.classList.contains("dark");
  const lightClass =
    root.classList.contains("light") ||
    root.dataset.theme === "light" ||
    document.body?.classList.contains("light");
  const prefersDark =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
      : false;
  const theme: "dark" | "light" = darkClass
    ? "dark"
    : lightClass
      ? "light"
      : prefersDark
        ? "dark"
        : "light";

  const compactViewport =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(max-width: 767px)").matches
      : window.innerWidth < 768;
  const pointerCoarse =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(pointer: coarse)").matches
      : false;

  const surfaceChecks: readonly [string, string][] = [
    ["sticky-goal-header", ".ws-goal-overlay"],
    ["recap-card", "[data-ws-recap-thread], [data-ws-composer-crown]"],
    ["reply-block", "[data-ws-reply-block]"],
    ["post-turn-enhanced-response", "[data-ws-enhanced-response]"],
    ["question-card", "[data-ws-question-card]"],
    ["pr-approval-card", "[data-ws-pr-approval-card]"],
    ["pr-review-card", "[data-ws-pr-review-card]"],
    ["workstreams-sidebar", ".ws-list"],
  ];
  const pane = reportingWindow(threadId);
  const visibleSurfaces: string[] = [];
  for (const [name, selector] of surfaceChecks) {
    const scope = name === "workstreams-sidebar" ? document : pane;
    if (
      scope &&
      Array.from(scope.querySelectorAll(selector)).some(isOnScreen)
    ) {
      visibleSurfaces.push(name);
    }
  }

  return {
    pathname: window.location?.pathname || null,
    viewport: {
      width: Math.max(0, Math.round(window.innerWidth)),
      height: Math.max(0, Math.round(window.innerHeight)),
      devicePixelRatio:
        typeof window.devicePixelRatio === "number" &&
        window.devicePixelRatio > 0
          ? Math.min(8, Math.round(window.devicePixelRatio * 100) / 100)
          : 1,
    },
    theme,
    compactViewport,
    pointerCoarse,
    visibleSurfaces,
  };
}

export function openDebugFeedback(threadId: string): boolean {
  if (!activeBridge || !activeBridge.enabled) return false;
  activeBridge.open({
    threadId,
    clientContext: collectClientContext(threadId),
  });
  return true;
}

export function feedbackShortcutLabel(): string {
  if (
    typeof navigator !== "undefined" &&
    /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent)
  ) {
    return "⌘⌥B";
  }
  return "Ctrl+Alt+B";
}
