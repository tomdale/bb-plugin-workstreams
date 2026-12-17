/**
 * Module bridge between the thread header button, the app-wide keyboard
 * command, and the mounted DebugFeedbackOverlay. Mirrors `DebugCommand.tsx`
 * and `NextUpCommand.tsx` so `app.commands.register` can synchronously check
 * availability and open the composer for any thread.
 */
import type { FeedbackClientContext } from "../../domain/debug-feedback.ts";

export type FeedbackOpenRequest = {
  readonly threadId: string | null;
  readonly clientContext: FeedbackClientContext;
};

export type ParsedFeedbackShortcut = {
  readonly meta: boolean;
  readonly control: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
  readonly key: string;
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

  const surfaceChecks: readonly {
    readonly name: string;
    readonly selector: string;
    readonly scope: "pane" | "document";
  }[] = [
    { name: "sticky-goal-header", selector: ".ws-goal-overlay", scope: "pane" },
    {
      name: "recap-card",
      selector: "[data-ws-recap-thread], [data-ws-composer-crown]",
      scope: "pane",
    },
    {
      name: "post-turn-enhanced-response",
      selector: "[data-ws-enhanced-response]",
      scope: "pane",
    },
    {
      name: "question-card",
      selector: "[data-ws-question-card]",
      scope: "pane",
    },
    {
      name: "pr-approval-card",
      selector: "[data-ws-pr-approval-card]",
      scope: "pane",
    },
    {
      name: "pr-review-card",
      selector: "[data-ws-pr-review-card]",
      scope: "pane",
    },
    {
      name: "pr-review-modal",
      selector: '[data-ws-pr-review-layout="dialog"]',
      scope: "document",
    },
    {
      name: "review-triage-modal",
      selector: '[data-ws-review-triage-layout="dialog"]',
      scope: "document",
    },
    {
      name: "pr-approval-modal",
      selector: '[role="dialog"] [data-ws-pr-approval-form]',
      scope: "document",
    },
    {
      name: "thread-search-dialog",
      selector: "[data-ws-search-dialog]",
      scope: "document",
    },
    {
      name: "workstreams-sidebar",
      selector: ".ws-list",
      scope: "document",
    },
  ];
  const pane = reportingWindow(threadId);
  const visibleSurfaces: string[] = [];
  for (const { name, selector, scope } of surfaceChecks) {
    const root = scope === "document" ? document : pane;
    if (root && Array.from(root.querySelectorAll(selector)).some(isOnScreen)) {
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

export function openDebugFeedback(threadId: string | null = null): boolean {
  if (!activeBridge || !activeBridge.enabled) return false;
  activeBridge.open({
    threadId,
    clientContext: collectClientContext(threadId ?? undefined),
  });
  return true;
}

export function isMacPlatform(): boolean {
  return (
    typeof navigator !== "undefined" &&
    /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent)
  );
}

export function feedbackShortcutLabel(): string {
  return isMacPlatform() ? "⌘⌥B" : "Ctrl+Alt+B";
}

export function defaultFeedbackShortcut(
  mac: boolean = isMacPlatform(),
): ParsedFeedbackShortcut {
  return {
    meta: mac,
    control: !mac,
    alt: true,
    shift: false,
    key: "b",
  };
}

/** Parses an `aria-keyshortcuts` string such as `"Meta+Alt+B"` or `"Control+Shift+F"`. */
export function parseAriaShortcut(
  ariaKeyshortcuts: string,
): ParsedFeedbackShortcut | null {
  const trimmed = ariaKeyshortcuts.trim();
  if (!trimmed) return null;
  const chord = trimmed.split(/\s+/)[0] ?? "";
  if (!chord) return null;

  let meta = false;
  let control = false;
  let alt = false;
  let shift = false;
  let key: string | null = null;

  const parts = chord.endsWith("++")
    ? [...chord.slice(0, -2).split("+"), "+"]
    : chord.split("+");

  for (let i = 0; i < parts.length; i += 1) {
    const token = parts[i] ?? "";
    const lower = token.toLowerCase();
    const isLast = i === parts.length - 1;
    if (
      !isLast &&
      (lower === "meta" || lower === "command" || lower === "cmd")
    ) {
      meta = true;
    } else if (!isLast && (lower === "control" || lower === "ctrl")) {
      control = true;
    } else if (!isLast && (lower === "alt" || lower === "option")) {
      alt = true;
    } else if (!isLast && lower === "shift") {
      shift = true;
    } else if (isLast && token) {
      key = lower === "plus" ? "+" : lower === "space" ? "Space" : token;
    } else {
      return null;
    }
  }

  if (!key) return null;
  const isFunctionKey = /^F\d{1,2}$/i.test(key);
  if (!meta && !control && !alt && !isFunctionKey) return null;

  return { meta, control, alt, shift, key };
}

const FALLBACK_PUNCTUATION_BY_CODE: Record<string, string> = {
  Backquote: "`",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
};

function fallbackMatchesKey(
  event: Pick<KeyboardEvent, "key" | "code" | "altKey">,
  expectedKey: string,
): boolean {
  const expected = expectedKey.toLowerCase();
  const rawKey =
    event.key === " " || event.key === "Spacebar"
      ? "space"
      : event.key.toLowerCase();
  if (rawKey === expected) return true;
  // On macOS, Option/Alt emits a layout symbol (e.g. Option+B -> "∫") while
  // `event.code` still identifies the physical key ("KeyB").
  if (event.altKey && event.code) {
    if (/^Key[A-Z]$/.test(event.code)) {
      return event.code.slice(3).toLowerCase() === expected;
    }
    if (/^Digit[0-9]$/.test(event.code)) {
      return event.code.slice(5) === expected;
    }
    const punct = FALLBACK_PUNCTUATION_BY_CODE[event.code];
    if (punct !== undefined) return punct === expected;
  }
  return false;
}

export function matchesFeedbackShortcut(
  event: Pick<
    KeyboardEvent,
    | "key"
    | "code"
    | "metaKey"
    | "ctrlKey"
    | "altKey"
    | "shiftKey"
    | "repeat"
    | "isComposing"
  >,
  shortcut: ParsedFeedbackShortcut,
  matchesKey?: (
    event: Pick<KeyboardEvent, "key" | "code" | "altKey" | "shiftKey">,
    key: string,
  ) => boolean,
): boolean {
  if (event.repeat || event.isComposing) return false;
  if (
    event.metaKey !== shortcut.meta ||
    event.ctrlKey !== shortcut.control ||
    event.altKey !== shortcut.alt ||
    event.shiftKey !== shortcut.shift
  ) {
    return false;
  }
  return matchesKey
    ? matchesKey(event, shortcut.key)
    : fallbackMatchesKey(event, shortcut.key);
}
