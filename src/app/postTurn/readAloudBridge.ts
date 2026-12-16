/**
 * Optional client bridge to BB's Read Aloud (`tts`) plugin.
 *
 * When Read Aloud is active in the same window, it publishes a controller on
 * `window[Symbol.for("bb.readAloud.v1")]` and dispatches `bb:read-aloud-bridge`
 * on mount/unmount. Workstreams renders no Read Aloud controls when the bridge
 * is absent and reacts live when Read Aloud loads, reloads, or stops.
 */
import { useCallback, useSyncExternalStore } from "react";

export const READ_ALOUD_BRIDGE_KEY = Symbol.for("bb.readAloud.v1");
export const READ_ALOUD_BRIDGE_EVENT = "bb:read-aloud-bridge";

export type ReadAloudPlaybackState = "loading" | "playing" | "paused" | null;

export type ReadAloudBridgeState = {
  messageId: string | null;
  state: ReadAloudPlaybackState;
};

export type ReadAloudBridgeRequest = {
  messageId: string;
  threadId: string;
  text: string;
};

export type ReadAloudBridge = {
  toggle(request: ReadAloudBridgeRequest): void;
  stop(): void;
  getState(): ReadAloudBridgeState;
  subscribe(listener: (state: ReadAloudBridgeState) => void): () => void;
};

function readBridge(): ReadAloudBridge | null {
  if (typeof window === "undefined") return null;
  const candidate = (window as unknown as Record<symbol, unknown>)[
    READ_ALOUD_BRIDGE_KEY
  ];
  if (typeof candidate !== "object" || candidate === null) return null;
  const record = candidate as Partial<ReadAloudBridge>;
  if (
    typeof record.toggle !== "function" ||
    typeof record.stop !== "function" ||
    typeof record.getState !== "function" ||
    typeof record.subscribe !== "function"
  ) {
    return null;
  }
  return record as ReadAloudBridge;
}

function statusForMessage(
  state: ReadAloudBridgeState | null | undefined,
  messageId: string,
): ReadAloudPlaybackState {
  if (!state || state.messageId !== messageId) return null;
  return state.state === "loading" ||
    state.state === "playing" ||
    state.state === "paused"
    ? state.state
    : null;
}

function subscribeReadAloud(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  let unsubscribeBridge = readBridge()?.subscribe(onStoreChange);
  const onBridgeEvent = () => {
    unsubscribeBridge?.();
    unsubscribeBridge = readBridge()?.subscribe(onStoreChange);
    onStoreChange();
  };
  window.addEventListener(READ_ALOUD_BRIDGE_EVENT, onBridgeEvent);
  return () => {
    unsubscribeBridge?.();
    window.removeEventListener(READ_ALOUD_BRIDGE_EVENT, onBridgeEvent);
  };
}

type ReadAloudSnapshot = "absent" | "idle" | "loading" | "playing" | "paused";

function readSnapshot(messageId: string): ReadAloudSnapshot {
  const bridge = readBridge();
  if (!bridge) return "absent";
  return statusForMessage(bridge.getState(), messageId) ?? "idle";
}

export function useReadAloud(messageId: string): {
  available: boolean;
  status: ReadAloudPlaybackState;
  toggle: (threadId: string, text: string) => void;
} {
  const snapshot = useSyncExternalStore(
    subscribeReadAloud,
    () => readSnapshot(messageId),
    () => "absent" as const,
  );
  const available = snapshot !== "absent";
  const status: ReadAloudPlaybackState =
    snapshot === "absent" || snapshot === "idle" ? null : snapshot;

  const toggle = useCallback(
    (threadId: string, text: string) => {
      const activeBridge = readBridge();
      if (!activeBridge) return;
      activeBridge.toggle({ messageId, threadId, text });
    },
    [messageId],
  );

  return { available, status, toggle };
}
