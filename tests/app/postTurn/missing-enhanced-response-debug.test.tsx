// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { PostTurnDocuments } from "../../../src/app/postTurn/PostTurnDocuments.tsx";
import { MissingEnhancedResponseDebugBar } from "../../../src/app/postTurn/MissingEnhancedResponseDebugBar.tsx";
import { resetActiveEnhancedResponsesForTest } from "../../../src/app/postTurn/activeEnhancedResponses.ts";
import { clearAllPresentationStatuses } from "../../../src/app/postTurn/enhancedResponseFormState.ts";
import {
  assistantMessageId,
  type PresentationIssue,
} from "../../../src/domain/postTurn/message.ts";
import { parsePrefs } from "../../../src/domain/prefs.ts";

const SAMPLE_ENHANCED_RESPONSE = {
  version: 2,
  kind: "brief",
  verdict: {
    headline: "Regenerated enhanced response",
  },
  lead: "This brief was composed on demand from debug mode.",
  modules: [
    {
      type: "list",
      title: "Summary",
      ordered: false,
      items: [
        {
          text: "Confirmed the regenerated enhanced response renders cleanly.",
        },
      ],
    },
  ],
};

afterEach(() => {
  cleanup();
  resetActiveEnhancedResponsesForTest();
  clearAllPresentationStatuses();
  document.body.innerHTML = "";
  vi.useRealTimers();
});

const T1_M1 = assistantMessageId({
  threadId: "thr_a",
  turnId: "t1",
  itemId: "m1",
});
const T1_M2 = assistantMessageId({
  threadId: "thr_a",
  turnId: "t1",
  itemId: "m2",
});
const T2_M1 = assistantMessageId({
  threadId: "thr_a",
  turnId: "t2",
  itemId: "m3",
});

function row(id: string, parent: HTMLElement = document.body) {
  const element = document.createElement("div");
  element.dataset.timelineRowId = id;
  const message = document.createElement("div");
  message.setAttribute("data-message-column", "");
  message.innerHTML = "<p>Original assistant response.</p>";
  element.append(message);
  parent.append(element);
  return element;
}

function prefsWith(debugUi: boolean, debugInspect = true) {
  return {
    prefs: parsePrefs({
      advanced: {
        debugUi,
        debugInspect,
      },
    }),
  };
}

describe("MissingEnhancedResponseDebugBar in PostTurnDocuments", () => {
  it("arms the row before generation can broadcast a stored brief and disarms a failed attempt", async () => {
    const order: string[] = [];
    const slot = renderSlot(
      {
        component: () => (
          <MissingEnhancedResponseDebugBar
            threadId="thr_a"
            turnId="t1"
            issue={null}
            isPending={false}
            isChecking={false}
            isLatestRow
            armGeneration={() => {
              order.push("arm");
              return () => order.push("disarm");
            }}
          />
        ),
      },
      {},
      {
        rpc: {
          presentation_generate: async () => {
            order.push("rpc");
            throw new Error("offline");
          },
        } as never,
      },
    );
    fireEvent.click(await slot.findByRole("button", { name: "Generate" }));
    await waitFor(() => expect(order).toEqual(["arm", "rpc", "disarm"]));
  });
  it("renders nothing when debugUi is off", async () => {
    const target = row(T1_M1);
    const presentations = vi.fn(async () => ({
      enabled: true,
      eligible: true,
      items: [],
      issues: [
        {
          messageId: T1_M1,
          turnId: "t1",
          kind: "failed" as const,
          reason: "host plugin worker exited (0)",
          traceId: "trace-1",
          updatedAt: 1000,
        },
      ],
    }));

    renderSlot(
      { component: PostTurnDocuments },
      {},
      {
        rpc: {
          presentations,
          prefs: async () => prefsWith(false),
        } as never,
      },
    );

    await waitFor(() => expect(presentations).toHaveBeenCalledTimes(1));
    expect(target.querySelector("[data-ws-post-turn-debug]")).toBeNull();
  });

  it("shows failed error, trace inspect button, and Retry button, and swaps brief immediately on regeneration", async () => {
    const target = row(T1_M1);
    let storedItems: {
      messageId: string;
      workstream: null;
      document: unknown;
      outcome: null;
    }[] = [];
    let issues: PresentationIssue[] = [
      {
        messageId: T1_M1,
        turnId: "t1",
        kind: "failed",
        reason: "host plugin worker exited (0)",
        traceId: "trace-exit-1",
        updatedAt: 1000,
      },
    ];
    const presentations = vi.fn(async () => ({
      enabled: true,
      eligible: true,
      items: storedItems,
      pendingTurns: [],
      checking: false,
      issues,
    }));
    const presentation_generate = vi.fn(async () => {
      storedItems = [
        {
          messageId: T1_M1,
          workstream: null,
          document: SAMPLE_ENHANCED_RESPONSE,
          outcome: null,
        },
      ];
      issues = [];
      return { outcome: { kind: "stored" as const, messageId: T1_M1 } };
    });

    const slot = renderSlot(
      { component: PostTurnDocuments },
      {},
      {
        rpc: {
          presentations,
          presentation_generate,
          prefs: async () => prefsWith(true, true),
        } as never,
      },
    );

    const debugBar = await waitFor(() => {
      const el = target.querySelector<HTMLElement>("[data-ws-post-turn-debug]");
      expect(el).not.toBeNull();
      return el!;
    });
    expect(debugBar.dataset.wsEnhancedDebugState).toBe("failed");
    expect(debugBar.textContent).toContain("Enhanced response failed:");
    expect(debugBar.textContent).toContain("host plugin worker exited (0)");
    expect(debugBar.querySelector("[data-workstreams-inspect]")).not.toBeNull();

    const retry = debugBar.querySelector<HTMLButtonElement>(
      "[data-ws-regenerate-enhanced-response]",
    )!;
    expect(retry.textContent).toBe("Retry");

    // The newly generated brief should replace the message column immediately.
    fireEvent.click(retry);
    await waitFor(() =>
      expect(presentation_generate).toHaveBeenCalledWith({
        threadId: "thr_a",
        turnId: "t1",
      }),
    );
    await act(async () => {
      await slot.emitRealtime("presentations", { threadId: "thr_a" });
    });

    await waitFor(() => {
      expect(target.querySelector("[data-ws-post-turn-debug]")).toBeNull();
      expect(
        target.querySelector("[data-ws-enhanced-response]"),
      ).not.toBeNull();
      expect(target.querySelector("[data-ws-original-bar]")).toBeNull();
    });
  });

  it("starts Retry motion when realtime delivers the document before the generate RPC returns", async () => {
    const target = row(T1_M1);
    target.getBoundingClientRect = () => new DOMRect(0, 16, 300, 100);
    let stored = false;
    let finish!: () => void;
    const presentation_generate = vi.fn(
      () =>
        new Promise((resolve) => {
          finish = () =>
            resolve({ outcome: { kind: "stored", messageId: T1_M1 } });
        }),
    );
    const animate = vi.fn(() => ({
      onfinish: null as (() => void) | null,
      cancel: vi.fn(),
    }));
    const previous = Object.getOwnPropertyDescriptor(
      Element.prototype,
      "animate",
    );
    Object.defineProperty(Element.prototype, "animate", {
      configurable: true,
      value: animate,
    });
    try {
      const slot = renderSlot(
        { component: PostTurnDocuments },
        {},
        {
          rpc: {
            prefs: () => prefsWith(true),
            presentation_generate,
            presentations: () => ({
              enabled: true,
              eligible: true,
              items: stored
                ? [
                    {
                      messageId: T1_M1,
                      document: SAMPLE_ENHANCED_RESPONSE,
                      workstream: null,
                      outcome: null,
                    },
                  ]
                : [],
              issues: stored
                ? []
                : [
                    {
                      messageId: T1_M1,
                      turnId: "t1",
                      kind: "failed",
                      reason: "Unavailable",
                      updatedAt: 1,
                    },
                  ],
            }),
          } as never,
        },
      );
      fireEvent.click(await slot.findByRole("button", { name: "Retry" }));
      await act(async () => {
        await slot.emitRealtime("presentations", { threadId: "thr_a" });
      });
      stored = true;
      await act(async () => {
        await slot.emitRealtime("presentations", { threadId: "thr_a" });
      });
      expect(target.querySelector('[data-ws-swap="pending"]')).not.toBeNull();
      expect(animate).toHaveBeenCalledOnce();
      await act(async () => {
        finish();
      });
      expect(animate).toHaveBeenCalledOnce();
      act(() => animate.mock.results[0]!.value.onfinish!());
      expect(target.querySelector("[data-ws-swap]")).toBeNull();
      expect(
        target.querySelector<HTMLElement>("[data-message-column]")!.style
          .display,
      ).toBe("none");
    } finally {
      if (previous)
        Object.defineProperty(Element.prototype, "animate", previous);
      else Reflect.deleteProperty(Element.prototype, "animate");
    }
  });
  it("shows retrying state when a failed issue exists while the turn is pending", async () => {
    const target = row(T1_M1);
    const presentations = vi.fn(async () => ({
      enabled: true,
      eligible: true,
      items: [],
      pendingTurns: ["t1"],
      checking: false,
      issues: [
        {
          messageId: T1_M1,
          turnId: "t1",
          kind: "failed" as const,
          reason: "host plugin worker exited (0)",
          traceId: "trace-retry-1",
          updatedAt: 1000,
        },
      ],
    }));

    renderSlot(
      { component: PostTurnDocuments },
      {},
      {
        rpc: {
          presentations,
          prefs: async () => prefsWith(true),
        } as never,
      },
    );

    const debugBar = await waitFor(() => {
      const el = target.querySelector<HTMLElement>("[data-ws-post-turn-debug]");
      expect(el).not.toBeNull();
      return el!;
    });
    expect(debugBar.dataset.wsEnhancedDebugState).toBe("retrying");
    expect(debugBar.textContent).toContain("Retrying enhanced response:");
    expect(debugBar.textContent).toContain("host plugin worker exited (0)");
    expect(
      debugBar.querySelector("[data-ws-regenerate-enhanced-response]"),
    ).toBeNull();
  });

  it("attaches missing-brief chrome only to the last assistant row of a turn without a brief", async () => {
    const list = document.createElement("div");
    list.setAttribute("data-timeline-row-list", "top-level");
    document.body.append(list);

    const earlierSameTurn = row(T1_M1, list);
    const finalSameTurn = row(T1_M2, list);
    const turnWithEnhancedResponse = row(T2_M1, list);

    const presentations = vi.fn(async () => ({
      enabled: true,
      eligible: true,
      items: [
        {
          messageId: T2_M1,
          workstream: null,
          document: SAMPLE_ENHANCED_RESPONSE,
          outcome: null,
        },
      ],
      pendingTurns: [],
      checking: false,
      issues: [],
    }));

    const slot = renderSlot(
      { component: PostTurnDocuments },
      {},
      {
        rpc: {
          presentations,
          prefs: async () => prefsWith(true),
        } as never,
      },
    );

    await waitFor(() => {
      expect(
        finalSameTurn.querySelector("[data-ws-post-turn-debug]"),
      ).not.toBeNull();
      expect(
        turnWithEnhancedResponse.querySelector("[data-ws-enhanced-response]"),
      ).not.toBeNull();
    });
    expect(
      earlierSameTurn.querySelector("[data-ws-post-turn-debug]"),
    ).toBeNull();
    expect(
      turnWithEnhancedResponse.querySelector("[data-ws-post-turn-debug]"),
    ).toBeNull();
    expect(
      finalSameTurn.querySelector("[data-ws-post-turn-debug]")?.textContent,
    ).toContain("No enhanced response");

    // Toggling Debug UI off removes the debug bar and anchor cleanly.
    await act(async () => {
      await slot.emitRealtime("prefs", prefsWith(false));
    });
    await waitFor(() => {
      expect(
        finalSameTurn.querySelector("[data-ws-post-turn-debug]"),
      ).toBeNull();
      expect(
        finalSameTurn.querySelector("[data-ws-post-turn-debug-anchor]"),
      ).toBeNull();
    });
  });

  it("shows skipped reason inline and surfaces manual regeneration failure", async () => {
    const target = row(T1_M1);
    const presentations = vi.fn(async () => ({
      enabled: true,
      eligible: true,
      items: [],
      pendingTurns: [],
      checking: false,
      issues: [
        {
          messageId: T1_M1,
          turnId: "t1",
          kind: "skipped" as const,
          reason: "The response is a short plain reply.",
          updatedAt: 1000,
        },
      ],
    }));
    const presentation_generate = vi.fn(async () => ({
      outcome: {
        kind: "skipped" as const,
        reason: "No recent root turn has that id.",
      },
    }));

    renderSlot(
      { component: PostTurnDocuments },
      {},
      {
        rpc: {
          presentations,
          presentation_generate,
          prefs: async () => prefsWith(true),
        } as never,
      },
    );

    const debugBar = await waitFor(() => {
      const el = target.querySelector<HTMLElement>("[data-ws-post-turn-debug]");
      expect(el).not.toBeNull();
      return el!;
    });
    expect(debugBar.dataset.wsEnhancedDebugState).toBe("skipped");
    expect(debugBar.textContent).toContain(
      "No enhanced response: The response is a short plain reply.",
    );

    fireEvent.click(
      debugBar.querySelector<HTMLButtonElement>(
        "[data-ws-regenerate-enhanced-response]",
      )!,
    );
    await waitFor(() => {
      expect(debugBar.dataset.wsEnhancedDebugState).toBe("failed");
      expect(debugBar.textContent).toContain(
        "No recent root turn has that id.",
      );
    });
  });

  it("omits missing-brief chrome on ineligible threads (child or hidden)", async () => {
    const target = row(T1_M1);
    const presentations = vi.fn(async () => ({
      enabled: true,
      eligible: false,
      items: [],
      pendingTurns: [],
      checking: false,
      issues: [],
    }));

    renderSlot(
      { component: PostTurnDocuments },
      {},
      {
        rpc: {
          presentations,
          prefs: async () => prefsWith(true),
        } as never,
      },
    );

    await waitFor(() => expect(presentations).toHaveBeenCalledTimes(1));
    expect(target.querySelector("[data-ws-post-turn-debug]")).toBeNull();
  });

  it("surfaces feedback when server reports an existing brief that does not load on refresh", async () => {
    const target = row(T1_M1);
    const presentations = vi.fn(async () => ({
      enabled: true,
      eligible: true,
      items: [],
      pendingTurns: [],
      checking: false,
      issues: [],
    }));
    const presentation_generate = vi.fn(async () => ({
      outcome: {
        kind: "skipped" as const,
        reason: "This response already has one.",
      },
    }));

    renderSlot(
      { component: PostTurnDocuments },
      {},
      {
        rpc: {
          presentations,
          presentation_generate,
          prefs: async () => prefsWith(true),
        } as never,
      },
    );

    const debugBar = await waitFor(() => {
      const el = target.querySelector<HTMLElement>("[data-ws-post-turn-debug]");
      expect(el).not.toBeNull();
      return el!;
    });
    expect(debugBar.dataset.wsEnhancedDebugState).toBe("missing");

    fireEvent.click(
      debugBar.querySelector<HTMLButtonElement>(
        "[data-ws-regenerate-enhanced-response]",
      )!,
    );
    await waitFor(() => {
      expect(debugBar.dataset.wsEnhancedDebugState).toBe("failed");
      expect(debugBar.textContent).toContain(
        "Server reported an existing enhanced response, but none could be loaded for this turn.",
      );
    });
  });

  it("mounts the existing brief without error when already-exists refresh finds it", async () => {
    const target = row(T1_M1);
    let stored = false;
    const presentations = vi.fn(async () => ({
      enabled: true,
      eligible: true,
      items: stored
        ? [
            {
              messageId: T1_M1,
              workstream: null,
              document: SAMPLE_ENHANCED_RESPONSE,
              outcome: null,
            },
          ]
        : [],
      pendingTurns: [],
      checking: false,
      issues: [],
    }));
    const presentation_generate = vi.fn(async () => {
      stored = true;
      return {
        outcome: {
          kind: "skipped" as const,
          reason: "This response already has one.",
        },
      };
    });

    renderSlot(
      { component: PostTurnDocuments },
      {},
      {
        rpc: {
          presentations,
          presentation_generate,
          prefs: async () => prefsWith(true),
        } as never,
      },
    );

    const debugBar = await waitFor(() => {
      const el = target.querySelector<HTMLElement>("[data-ws-post-turn-debug]");
      expect(el).not.toBeNull();
      return el!;
    });

    fireEvent.click(
      debugBar.querySelector<HTMLButtonElement>(
        "[data-ws-regenerate-enhanced-response]",
      )!,
    );
    await waitFor(() => {
      expect(target.querySelector("[data-ws-post-turn-debug]")).toBeNull();
      expect(
        target.querySelector("[data-ws-enhanced-response]"),
      ).not.toBeNull();
    });
  });

  it("surfaces feedback when stored outcome does not display after refresh", async () => {
    const target = row(T1_M1);
    const presentations = vi.fn(async () => ({
      enabled: true,
      eligible: true,
      items: [],
      pendingTurns: [],
      checking: false,
      issues: [],
    }));
    const presentation_generate = vi.fn(async () => ({
      outcome: { kind: "stored" as const, messageId: T1_M1 },
    }));

    renderSlot(
      { component: PostTurnDocuments },
      {},
      {
        rpc: {
          presentations,
          presentation_generate,
          prefs: async () => prefsWith(true),
        } as never,
      },
    );

    const debugBar = await waitFor(() => {
      const el = target.querySelector<HTMLElement>("[data-ws-post-turn-debug]");
      expect(el).not.toBeNull();
      return el!;
    });

    fireEvent.click(
      debugBar.querySelector<HTMLButtonElement>(
        "[data-ws-regenerate-enhanced-response]",
      )!,
    );
    await waitFor(() => {
      expect(debugBar.dataset.wsEnhancedDebugState).toBe("failed");
      expect(debugBar.textContent).toContain(
        "Enhanced response was saved, but could not be displayed for this turn.",
      );
    });
  });
});
