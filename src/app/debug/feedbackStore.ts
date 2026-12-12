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

/**
 * Captures a lightweight snapshot of the current BB client UI before opening
 * the feedback composer so the spawned thread knows the viewport, theme, route,
 * and which Workstreams surfaces were mounted on screen.
 */
export function collectClientContext(): FeedbackClientContext {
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
    ["sticky-goal-header", ".ws-goal-overlay, [data-ws-goal-header]"],
    [
      "recap-card",
      '[data-ws-recap-card], .ws-recap-card, [data-ws-composer-crown], [aria-label="Latest recap"]',
    ],
    ["reply-block", "[data-ws-reply-block], .ws-reply-block"],
    [
      "post-turn-enhanced-response",
      "[data-ws-post-turn-enhanced-response], [data-ws-document]",
    ],
    ["question-card", "[data-ws-question-card]"],
    ["pr-approval-card", "[data-ws-pr-approval]"],
    ["pr-review-card", "[data-ws-pr-review]"],
    ["workstreams-sidebar", "[data-ws-sidebar]"],
  ];
  const visibleSurfaces: string[] = [];
  for (const [name, selector] of surfaceChecks) {
    try {
      if (document.querySelector(selector)) visibleSurfaces.push(name);
    } catch {
      // Ignore invalid selector in unusual DOMs.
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
    clientContext: collectClientContext(),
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
