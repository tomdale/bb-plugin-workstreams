/**
 * Module bridge between the sidebar search trigger, the app-wide keyboard
 * command (`Cmd/Ctrl+Alt+K`), and the mounted `ThreadSearchOverlay`.
 *
 * Follows the same synchronous bridge pattern as `debug/feedbackStore.ts` and
 * `upNext/NextUpCommand.tsx` so `app.commands.register` and the sidebar can
 * open or toggle the search dialog without coupling to React tree ancestry.
 */

export type ThreadSearchOpenOptions = {
  /** Optional callback run after a result is selected (e.g. closing mobile sidebar). */
  readonly onNavigate?: () => void;
};

type SearchBridge = {
  open: (options?: ThreadSearchOpenOptions) => void;
  toggle: (options?: ThreadSearchOpenOptions) => void;
};

let activeBridge: SearchBridge | null = null;

export function registerThreadSearchBridge(bridge: SearchBridge): () => void {
  activeBridge = bridge;
  return () => {
    if (activeBridge === bridge) activeBridge = null;
  };
}

export function openThreadSearch(options?: ThreadSearchOpenOptions): void {
  activeBridge?.open(options);
}

export function toggleThreadSearch(options?: ThreadSearchOpenOptions): void {
  activeBridge?.toggle(options);
}

export function searchShortcutLabel(): string {
  if (
    typeof navigator !== "undefined" &&
    /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent)
  ) {
    return "⌘⌥K";
  }
  return "Ctrl+Alt+K";
}
