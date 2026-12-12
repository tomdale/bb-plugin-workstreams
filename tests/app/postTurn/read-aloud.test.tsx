// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { PostTurnDocuments } from "../../../src/app/postTurn/PostTurnDocuments.tsx";
import { resetActiveEnhancedResponsesForTest } from "../../../src/app/postTurn/activeEnhancedResponses.ts";
import {
  READ_ALOUD_BRIDGE_EVENT,
  READ_ALOUD_BRIDGE_KEY,
  type ReadAloudBridge,
  type ReadAloudBridgeRequest,
  type ReadAloudBridgeState,
} from "../../../src/app/postTurn/readAloudBridge.ts";
import { assistantMessageId } from "../../../src/domain/postTurn/message.ts";
import {
  ENHANCED_RESPONSE_VERSION,
  DOCUMENT_VERSION,
  type EnhancedResponseDocument,
  type BlocksDocument,
  type PlanDocument,
} from "../../../src/domain/postTurn/document.ts";

const T1 = assistantMessageId({
  threadId: "thr_a",
  turnId: "t1",
  itemId: "m1",
});

const SAMPLE_ENHANCED_RESPONSE: EnhancedResponseDocument = {
  version: ENHANCED_RESPONSE_VERSION,
  kind: "brief",
  verdict: { label: "Done", headline: "Read Aloud bridge ready" },
  lead: "Both plugins coordinate playback cleanly.",
  modules: [
    {
      type: "prose",
      blocks: [{ type: "paragraph", text: "No fragile DOM selectors needed." }],
    },
  ],
};

const SAMPLE_PLAN: PlanDocument = {
  version: DOCUMENT_VERSION,
  plan: {
    title: "Ship Read Aloud support",
    summary: "Wire both plugins together.",
    steps: [{ title: "Add bridge" }, { title: "Render button" }],
  },
};

const SAMPLE_DOC: BlocksDocument = {
  version: DOCUMENT_VERSION,
  blocks: [
    {
      type: "section",
      title: "Overview",
      blocks: [{ type: "paragraph", text: "Legacy document summary." }],
    },
  ],
};

function clearBridge() {
  delete (window as unknown as Record<symbol, unknown>)[READ_ALOUD_BRIDGE_KEY];
  window.dispatchEvent(new Event(READ_ALOUD_BRIDGE_EVENT));
}

function installFakeBridge() {
  let state: ReadAloudBridgeState = { messageId: null, state: null };
  const listeners = new Set<(next: ReadAloudBridgeState) => void>();
  const toggleCalls: ReadAloudBridgeRequest[] = [];
  const emit = (next: ReadAloudBridgeState) => {
    state = next;
    for (const listener of listeners) listener(state);
  };
  const bridge: ReadAloudBridge = {
    toggle: vi.fn((request) => {
      toggleCalls.push(request);
      if (state.messageId === request.messageId) {
        emit({ messageId: null, state: null });
      } else {
        emit({ messageId: request.messageId, state: "playing" });
      }
    }),
    stop: vi.fn(() => emit({ messageId: null, state: null })),
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  (window as unknown as Record<symbol, unknown>)[READ_ALOUD_BRIDGE_KEY] =
    bridge;
  window.dispatchEvent(new Event(READ_ALOUD_BRIDGE_EVENT));
  return { bridge, toggleCalls, emit };
}

function createRow(id: string) {
  const element = document.createElement("div");
  element.dataset.timelineRowId = id;
  const column = document.createElement("div");
  column.setAttribute("data-message-column", "");
  column.innerHTML = "<p>Original response.</p>";
  element.append(column);
  document.body.append(element);
  return { element, column };
}

function mountDocuments(documentPayload: unknown) {
  const presentations = vi.fn(async ({ threadId }: { threadId: string }) => ({
    enabled: true,
    items:
      threadId === "thr_a"
        ? [
            {
              messageId: T1,
              workstream: { name: "Workstreams", color: null },
              document: documentPayload,
            },
          ]
        : [],
  }));
  return renderSlot(
    { component: PostTurnDocuments },
    {},
    { rpc: { presentations } as never },
  );
}

afterEach(() => {
  cleanup();
  resetActiveEnhancedResponsesForTest();
  clearBridge();
  document.body.innerHTML = "";
});

describe("PostTurnDocuments Read Aloud integration", () => {
  it("hides Read Aloud controls when the bridge is absent and reacts live on mount/unmount", async () => {
    const { element } = createRow(T1);
    const slot = mountDocuments(SAMPLE_ENHANCED_RESPONSE);

    await waitFor(() =>
      expect(
        element.querySelector("[data-ws-enhanced-response]"),
      ).not.toBeNull(),
    );
    expect(element.querySelector("[data-ws-read-aloud]")).toBeNull();
    // Player host is placed inside the post-turn anchor, outside Workstreams' plugin root.
    const host = element.querySelector<HTMLElement>(
      "[data-ws-post-turn-anchor] > [data-tts-player-host]",
    );
    expect(host).not.toBeNull();
    expect(host!.closest("[data-bb-plugin-root]")).toBeNull();

    // Bridge mounts dynamically (Read Aloud loads after Workstreams).
    let fake!: ReturnType<typeof installFakeBridge>;
    act(() => {
      fake = installFakeBridge();
    });

    const button = await waitFor(() => {
      const found = element.querySelector<HTMLButtonElement>(
        "[data-ws-read-aloud]",
      );
      expect(found).not.toBeNull();
      return found!;
    });
    expect(button.textContent).toContain("Read aloud");
    expect(button.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(button);
    expect(fake.toggleCalls).toEqual([
      {
        messageId: T1,
        threadId: "thr_a",
        text: "Done. Read Aloud bridge ready. Both plugins coordinate playback cleanly. No fragile DOM selectors needed.",
      },
    ]);
    await waitFor(() => {
      expect(button.textContent).toContain("Stop reading");
      expect(button.getAttribute("aria-pressed")).toBe("true");
    });

    // Clicking again stops playback.
    fireEvent.click(button);
    await waitFor(() => {
      expect(button.textContent).toContain("Read aloud");
      expect(button.getAttribute("aria-pressed")).toBe("false");
    });

    // Bridge unmounts (Read Aloud disabled/reloaded).
    act(() => clearBridge());
    await waitFor(() =>
      expect(element.querySelector("[data-ws-read-aloud]")).toBeNull(),
    );
    slot.lifecycle.unmount();
  });

  it("exposes Read Aloud on Plans and removes the player host while viewing Original", async () => {
    const fake = installFakeBridge();
    const { element } = createRow(T1);
    const slot = mountDocuments(SAMPLE_PLAN);

    const button = await waitFor(() => {
      const found = element.querySelector<HTMLButtonElement>(
        "[data-ws-read-aloud]",
      );
      expect(found).not.toBeNull();
      return found!;
    });
    expect(element.querySelector("[data-tts-player-host]")).not.toBeNull();

    fireEvent.click(button);
    expect(fake.toggleCalls[0]?.text).toBe(
      "Plan: Ship Read Aloud support. Wire both plugins together. Step 1: Add bridge. Step 2: Render button.",
    );

    const originalButton = Array.from(element.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "Original",
    );
    expect(originalButton).toBeDefined();
    fireEvent.click(originalButton!);

    await waitFor(() =>
      expect(element.querySelector("[data-tts-player-host]")).toBeNull(),
    );
    slot.lifecycle.unmount();
  });

  it("exposes Read Aloud on legacy Documents", async () => {
    const fake = installFakeBridge();
    const { element } = createRow(T1);
    const slot = mountDocuments(SAMPLE_DOC);

    const button = await waitFor(() => {
      const found = element.querySelector<HTMLButtonElement>(
        "[data-ws-read-aloud]",
      );
      expect(found).not.toBeNull();
      return found!;
    });

    fireEvent.click(button);
    expect(fake.toggleCalls[0]?.text).toBe(
      "Overview. Legacy document summary.",
    );
    slot.lifecycle.unmount();
  });
});
