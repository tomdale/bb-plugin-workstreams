/**
 * Optional client bridge to BB's Read Aloud (`tts`) plugin.
 *
 * When Read Aloud is active in the same window, it publishes a controller on
 * `window[Symbol.for("bb.readAloud.v1")]` and dispatches `bb:read-aloud-bridge`
 * on mount/unmount. Workstreams renders no Read Aloud controls when the bridge
 * is absent and reacts live when Read Aloud loads, reloads, or stops.
 */
import { useCallback, useEffect, useState } from "react";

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

export function useReadAloud(messageId: string): {
  available: boolean;
  status: ReadAloudPlaybackState;
  toggle: (threadId: string, text: string) => void;
} {
  const [bridge, setBridge] = useState<ReadAloudBridge | null>(() =>
    readBridge(),
  );
  const [status, setStatus] = useState<ReadAloudPlaybackState>(() =>
    statusForMessage(readBridge()?.getState(), messageId),
  );

  useEffect(() => {
    const syncBridge = () => {
      const next = readBridge();
      setBridge(next);
      setStatus(statusForMessage(next?.getState(), messageId));
    };
    syncBridge();
    window.addEventListener(READ_ALOUD_BRIDGE_EVENT, syncBridge);
    return () =>
      window.removeEventListener(READ_ALOUD_BRIDGE_EVENT, syncBridge);
  }, [messageId]);

  useEffect(() => {
    if (!bridge) {
      setStatus(null);
      return;
    }
    setStatus(statusForMessage(bridge.getState(), messageId));
    return bridge.subscribe((next) => {
      setStatus(statusForMessage(next, messageId));
    });
  }, [bridge, messageId]);

  const toggle = useCallback(
    (threadId: string, text: string) => {
      const activeBridge = readBridge();
      if (!activeBridge) return;
      activeBridge.toggle({ messageId, threadId, text });
    },
    [messageId],
  );

  return { available: bridge !== null, status, toggle };
}
