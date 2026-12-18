// @vitest-environment jsdom
import type {
  ExperimentalThreadState,
  PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FixedClock } from "../../src/app/clock.ts";
import { ServerStateRealtime } from "../../src/app/serverState.ts";
import {
  ThreadSimilarThreadsCardSection,
  ThreadWorkstreamCardRow,
} from "../../src/app/thread/ThreadContextCard.tsx";
import { mergePrefs, parsePrefs } from "../../src/domain/prefs.ts";
import type { SimilarThreadItem } from "../../src/domain/similarThreads.ts";
import type { WorkstreamAssignment } from "../../src/domain/workstreams.ts";
import { sidebarThread } from "./fixtures.ts";

const NOW = Date.UTC(2026, 11, 14, 18, 0, 0);

afterEach(cleanup);

const assignment = (
  threadId: string,
  workstreamId: string | null,
  overrides: Partial<WorkstreamAssignment> = {},
): WorkstreamAssignment => ({
  threadId,
  workstreamId,
  status: workstreamId ? "assigned" : "none",
  provenance: workstreamId ? "automatic" : null,
  label: workstreamId ? "bb › Workstreams" : null,
  ancestorIds: workstreamId ? ["g_bb"] : [],
  evidence: null,
  inheritedFrom: null,
  ...overrides,
});

const similarItem = (
  threadId: string,
  overrides: Partial<SimilarThreadItem> = {},
): SimilarThreadItem => ({
  threadId,
  projectId: "proj_1",
  title: `Thread ${threadId}`,
  status: "idle",
  isArchived: false,
  updatedAt: NOW - 2 * 60_000,
  archivedAt: null,
  score: 0.6,
  reasons: ["semantic"],
  ...overrides,
});

function mountCard({
  threadId = "t1",
  showContextCard = true,
  threads = [],
  fetchedThreads,
  assignments = { t1: assignment("t1", "ws1") },
  analysis = {},
  similarItems = [],
  onSimilarCall,
  snoozes = {},
}: {
  threadId?: string;
  showContextCard?: boolean;
  threads?: PluginSidebarThread[];
  fetchedThreads?: Record<string, ExperimentalThreadState>;
  assignments?: Record<string, WorkstreamAssignment>;
  analysis?: Record<string, { goal?: string | null }>;
  similarItems?:
    | SimilarThreadItem[]
    | ((input: { threadId: string }) => SimilarThreadItem[]);
  onSimilarCall?: (threadId: string) => void;
  snoozes?: Record<string, { until: number | null }>;
} = {}) {
  const prefs = mergePrefs(parsePrefs({}), {
    threads: { showContextCard },
  });
  return renderSlot(
    {
      component: () => (
        <FixedClock.Provider value={NOW}>
          <ThreadWorkstreamCardRow
            threadId={threadId}
            projectId="proj_1"
            environment={null}
          />
          <ThreadSimilarThreadsCardSection
            threadId={threadId}
            projectId="proj_1"
            environment={null}
          />
          <ServerStateRealtime />
        </FixedClock.Provider>
      ),
    },
    {},
    {
      sidebarThreads: { threads },
      ...(fetchedThreads ? { threads: fetchedThreads } : {}),
      rpc: {
        prefs: () => ({ prefs }),
        similarThreads: (input: { threadId: string }) => {
          onSimilarCall?.(input.threadId);
          const items =
            typeof similarItems === "function"
              ? similarItems(input)
              : similarItems;
          return { items };
        },
        state: () => ({
          analysis,
          recaps: {},
          snoozes,
          tree: {
            workstreams: [
              { id: "g_bb", name: "bb", description: "", parentId: null },
              {
                id: "ws1",
                name: "Workstreams",
                description: "",
                parentId: "g_bb",
              },
              {
                id: "ws2",
                name: "Other stream",
                description: "",
                parentId: null,
              },
            ],
            groups: { sec_ws1: "ws1", sec_ws2: "ws2" },
            assignments,
            revision: 1,
          },
        }),
      } as never,
    },
  );
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 25));

describe("Workstreams thread context card", () => {
  it("shows the assigned workstream row and opens its Overview on click", async () => {
    const slot = mountCard({
      threads: [
        sidebarThread("t1", {
          title: "Current task",
          sectionId: "sec_ws1",
          latestAttentionAt: NOW - 60_000,
        }),
      ],
    });

    const row = await slot.findByTestId("bb-thread-context-card-row");
    const icon = row.querySelector('[data-icon="workstreams/workstream"]');
    expect(icon).not.toBeNull();
    expect(icon?.className).toContain("ws-workstream-name");
    expect(row.textContent).toContain("bb");
    expect(row.textContent).toContain("Workstreams");
    await settle();
    expect(slot.queryByRole("region", { name: /Similar threads/ })).toBeNull();
    expect(slot.getByRole("button", { name: "Move to" })).toBeTruthy();

    fireEvent.click(row);
    expect(slot.inspection.navigateCalls).toContainEqual({
      method: "toPluginPanel",
      path: "home",
      options: { subPath: "overview/ws1" },
    });
  });

  it("renders active and archived similar threads from the similarThreads RPC and navigates on click", async () => {
    const slot = mountCard({
      threads: [
        sidebarThread("t1", {
          title: "Current task",
          sectionId: "sec_ws1",
          latestAttentionAt: NOW - 5 * 60_000,
        }),
        sidebarThread("t2", {
          title: "Card polish",
          sectionId: "sec_ws2",
          latestAttentionAt: NOW - 2 * 60_000,
        }),
      ],
      similarItems: [
        similarItem("t2", {
          title: "Card polish",
          reasons: ["semantic", "shared-pr"],
        }),
        similarItem("t_arch", {
          title: "Archived header redesign",
          isArchived: true,
          archivedAt: NOW - 3 * 3_600_000,
          updatedAt: NOW - 3 * 3_600_000,
          reasons: ["mention"],
        }),
      ],
    });

    const section = await slot.findByRole("region", {
      name: /Similar threads/,
    });
    expect(section.textContent).toContain("Similar threads");
    expect(section.textContent).toContain("2");

    const rows = within(section).getAllByTestId("bb-thread-context-card-row");
    expect(rows.map((row) => row.textContent)).toEqual([
      "Card polish2m",
      "Archived header redesign3h",
    ]);

    const list = within(section).getByRole("list");
    expect(list.getAttribute("data-limit")).toBe("5");

    fireEvent.click(rows[0]!);
    fireEvent.click(rows[1]!);
    expect(slot.inspection.navigateCalls).toContainEqual({
      method: "toThread",
      threadId: "t2",
      options: undefined,
    });
    expect(slot.inspection.navigateCalls).toContainEqual({
      method: "toThread",
      threadId: "t_arch",
      options: undefined,
    });
  });

  it("caps long similar lists through InfoList limit=5 and updates on similarThreads realtime events", async () => {
    let callCount = 0;
    const slot = mountCard({
      threads: [
        sidebarThread("t1", { title: "Current", sectionId: "sec_ws1" }),
        ...Array.from({ length: 7 }, (_, index) =>
          sidebarThread(`peer_${index + 1}`, {
            title: `Peer ${index + 1}`,
            sectionId: "sec_ws1",
            latestAttentionAt: NOW - (index + 1) * 60_000,
          }),
        ),
      ],
      similarItems: () => {
        callCount++;
        if (callCount === 1) return [];
        return Array.from({ length: 7 }, (_, index) =>
          similarItem(`peer_${index + 1}`, {
            title: `Peer ${index + 1}`,
            updatedAt: NOW - (index + 1) * 60_000,
          }),
        );
      },
    });

    await settle();
    expect(slot.queryByRole("region", { name: /Similar threads/ })).toBeNull();

    await slot.behavior.emitRealtime("similarThreads", {});
    const section = await slot.findByRole("region", {
      name: /Similar threads/,
    });
    expect(section.textContent).toContain("7");
    expect(within(section).getByRole("list").getAttribute("data-limit")).toBe(
      "5",
    );
  });

  it("separates lower-relevance archived matches behind a toggle while keeping active and high-relevance archived matches primary", async () => {
    const slot = mountCard({
      threads: [
        sidebarThread("t1", {
          title: "Current task",
          sectionId: "sec_ws1",
          latestAttentionAt: NOW - 5 * 60_000,
        }),
        sidebarThread("t_active", {
          title: "Active peer",
          sectionId: "sec_ws1",
          latestAttentionAt: NOW - 2 * 60_000,
        }),
      ],
      similarItems: [
        similarItem("t_active", {
          title: "Active peer",
          score: 0.34,
          reasons: ["semantic"],
        }),
        similarItem("t_arch_high", {
          title: "Promoted archived peer",
          isArchived: true,
          archivedAt: NOW - 24 * 3_600_000,
          updatedAt: NOW - 24 * 3_600_000,
          score: 0.61,
          reasons: ["semantic", "shared-pr"],
        }),
        similarItem("t_arch_pr_floor", {
          title: "Incidental PR collision",
          isArchived: true,
          archivedAt: NOW - 36 * 3_600_000,
          updatedAt: NOW - 36 * 3_600_000,
          score: 0.55,
          reasons: ["shared-pr"],
        }),
        similarItem("t_arch_low_1", {
          title: "Older archived neighbor",
          isArchived: true,
          archivedAt: NOW - 48 * 3_600_000,
          updatedAt: NOW - 48 * 3_600_000,
          score: 0.44,
          reasons: ["semantic"],
        }),
        similarItem("t_arch_low_2", {
          title: "Distant archived neighbor",
          isArchived: true,
          archivedAt: NOW - 72 * 3_600_000,
          updatedAt: NOW - 72 * 3_600_000,
          score: 0.33,
          reasons: ["semantic"],
        }),
      ],
    });

    const section = await slot.findByRole("region", {
      name: /Similar threads/,
    });
    // Primary shows active peer + promoted archived match; lower archived rows stay collapsed.
    expect(section.textContent).toContain("Active peer");
    expect(section.textContent).toContain("Promoted archived peer");
    expect(section.textContent).not.toContain("Incidental PR collision");
    expect(section.textContent).not.toContain("Older archived neighbor");
    expect(
      section.querySelector('[data-ws-similar-reason="shared-pr"]'),
    ).not.toBeNull();

    const toggle = within(section).getByRole("button", {
      name: "3 more archived",
    });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.textContent).toContain("Hide archived");
    expect(section.textContent).toContain("Incidental PR collision");
    expect(section.textContent).toContain("Older archived neighbor");
    expect(section.textContent).toContain("Distant archived neighbor");

    fireEvent.click(toggle);
    expect(section.textContent).not.toContain("Older archived neighbor");
  });

  it("keeps archived-only matches collapsed behind an N archived toggle and enriches archived hover popovers", async () => {
    const slot = mountCard({
      threads: [
        sidebarThread("t1", {
          title: "Current task",
          sectionId: "sec_ws1",
          latestAttentionAt: NOW - 5 * 60_000,
        }),
      ],
      similarItems: [
        similarItem("t_arch_only", {
          title: "Archived prior investigation",
          isArchived: true,
          archivedAt: NOW - 48 * 3_600_000,
          updatedAt: NOW - 48 * 3_600_000,
          score: 0.42,
          reasons: ["semantic"],
          goal: "Keep hover previews informative for archived matches.",
          digest: "Investigated missing analysis fields in archived popovers.",
          workstreamId: "ws1",
          workstreamName: "Workstreams",
        }),
      ],
    });

    const section = await slot.findByRole("region", {
      name: /Similar threads/,
    });
    const toggle = within(section).getByRole("button", { name: "1 archived" });
    expect(section.textContent).not.toContain("Archived prior investigation");

    fireEvent.click(toggle);
    const row = within(section).getByTestId("bb-thread-context-card-row");

    fireEvent.focus(row);
    const popover = await screen.findByRole("tooltip");
    expect(popover.textContent).toContain("Archived prior investigation");
    expect(popover.textContent).toContain("bb › Workstreams");
    expect(popover.textContent).toContain("2 days ago");
    expect(popover.textContent).toContain(
      "Investigated missing analysis fields in archived popovers.",
    );
    expect(popover.textContent).toContain(
      "Keep hover previews informative for archived matches.",
    );
  });

  it("promotes direct @thread: archived mentions and shows link reason in their hover popover", async () => {
    const slot = mountCard({
      threads: [
        sidebarThread("t1", {
          title: "Current task",
          sectionId: "sec_ws1",
          latestAttentionAt: NOW - 5 * 60_000,
        }),
      ],
      similarItems: [
        similarItem("t_arch_mention", {
          title: "Referenced prior thread",
          isArchived: true,
          archivedAt: NOW - 48 * 3_600_000,
          updatedAt: NOW - 48 * 3_600_000,
          score: 0.55,
          reasons: ["mention"],
          goal: "Track the original design notes.",
          digest: "Captured the original design notes.",
          workstreamId: "ws1",
          workstreamName: "Workstreams",
        }),
      ],
    });

    const section = await slot.findByRole("region", {
      name: /Similar threads/,
    });
    expect(
      section.querySelector('[data-ws-similar-reason="mention"]'),
    ).not.toBeNull();
    const row = within(section).getByTestId("bb-thread-context-card-row");
    fireEvent.focus(row);
    const popover = await screen.findByRole("tooltip");
    expect(popover.textContent).toContain("Referenced prior thread");
    expect(popover.textContent).toContain("Direct thread reference");
  });

  it("copies @thread:<id> from the row hover action without navigating", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const slot = mountCard({
      threads: [
        sidebarThread("t1", { title: "Current", sectionId: "sec_ws1" }),
        sidebarThread("t2", { title: "Peer thread", sectionId: "sec_ws1" }),
      ],
      similarItems: [similarItem("t2", { title: "Peer thread" })],
    });

    const section = await slot.findByRole("region", {
      name: /Similar threads/,
    });
    const copyButton = within(section).getByRole("button", {
      name: /Copy @thread reference for Peer thread/,
    });
    fireEvent.click(copyButton);

    await waitFor(() => expect(writeText).toHaveBeenCalledWith("@thread:t2"));
    expect(slot.inspection.navigateCalls).toEqual([]);
  });

  it("shows ThreadPopover on focus and closes on blur", async () => {
    const slot = mountCard({
      threads: [
        sidebarThread("t1", { title: "Current", sectionId: "sec_ws1" }),
        sidebarThread("t2", {
          title: "Peer thread",
          sectionId: "sec_ws1",
          latestAttentionAt: NOW - 3 * 60_000,
        }),
      ],
      similarItems: [similarItem("t2", { title: "Peer thread" })],
    });
    const section = await slot.findByRole("region", {
      name: /Similar threads/,
    });
    const peerRow = within(section).getByTestId("bb-thread-context-card-row");
    fireEvent.focus(peerRow);
    const popover = await screen.findByRole("tooltip");
    expect(popover.textContent).toContain("Peer thread");
    fireEvent.blur(peerRow);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  });

  it("renders nothing when showContextCard is turned off and updates live over realtime prefs", async () => {
    const slot = mountCard({
      showContextCard: false,
      threads: [
        sidebarThread("t1", { title: "Current", sectionId: "sec_ws1" }),
        sidebarThread("t2", { title: "Peer", sectionId: "sec_ws1" }),
      ],
      similarItems: [similarItem("t2", { title: "Peer" })],
    });
    await waitFor(() =>
      expect(
        slot.inspection.rpcCalls.some((call) => call.method === "prefs"),
      ).toBe(true),
    );
    await settle();
    expect(slot.queryByTestId("bb-thread-context-card-row")).toBeNull();
    expect(
      slot.container.querySelector("[data-ws-thread-timestamps]"),
    ).toBeNull();
    expect(slot.queryByRole("region", { name: /Similar threads/ })).toBeNull();

    await slot.behavior.emitRealtime("prefs", {
      prefs: mergePrefs(parsePrefs({}), {
        threads: { showContextCard: true },
      }),
    });
    await slot.findByRole("region", { name: /Similar threads/ });
    expect(slot.getAllByTestId("bb-thread-context-card-row").length).toBe(2);
    expect(
      slot.container.querySelector("[data-ws-thread-timestamps]"),
    ).not.toBeNull();
  });

  it("shows Created and Updated metadata below the workstream row using turn timestamps", async () => {
    const createdAt = NOW - 3 * 86_400_000;
    const latestAttentionAt = NOW - 5 * 60_000;
    const slot = mountCard({
      threads: [
        sidebarThread("t1", {
          title: "Current task",
          sectionId: "sec_ws1",
          createdAt,
          latestAttentionAt,
          // Non-turn updates (read/rename/move) must not replace last turn age.
          updatedAt: NOW - 10_000,
        }),
      ],
    });

    await slot.findByTestId("bb-thread-context-card-row");
    const meta = slot.container.querySelector("[data-ws-thread-timestamps]");
    expect(meta).not.toBeNull();
    expect(meta?.textContent).toBe("Created 3d agoUpdated 5m ago");
    expect(meta?.className).toContain("px-2");
    expect(meta?.className).not.toContain("pl-7.5");

    const times = meta?.querySelectorAll("time");
    expect(times?.length).toBe(2);
    expect(times?.[0]?.getAttribute("dateTime")).toBe(
      new Date(createdAt).toISOString(),
    );
    expect(times?.[0]?.getAttribute("aria-label")).toBe("3 days ago");
    expect(times?.[1]?.getAttribute("dateTime")).toBe(
      new Date(latestAttentionAt).toISOString(),
    );
    expect(times?.[1]?.getAttribute("aria-label")).toBe("5 minutes ago");
  });

  it("shows the thread goal clamped to 3 lines beneath the workstream and above timestamps", async () => {
    const slot = mountCard({
      threads: [
        sidebarThread("t1", {
          title: "Current task",
          sectionId: "sec_ws1",
          createdAt: NOW - 86_400_000,
          latestAttentionAt: NOW - 60_000,
        }),
      ],
      analysis: {
        t1: {
          goal: "Help users see a thread's assigned workstream and find related threads.",
        },
      },
    });

    const row = await slot.findByTestId("bb-thread-context-card-row");
    const goal = slot.container.querySelector("[data-ws-thread-goal]");
    const goalText = slot.container.querySelector("[data-ws-thread-goal-text]");
    const meta = slot.container.querySelector("[data-ws-thread-timestamps]");
    expect(goal).not.toBeNull();
    expect(goal?.tagName).toBe("P");
    expect(goal?.getAttribute("role")).toBeNull();
    expect(goal?.textContent).toBe(
      "Help users see a thread's assigned workstream and find related threads.",
    );
    expect(goal?.className).toContain("px-2");
    expect(goalText?.className).toContain("line-clamp-3");
    expect(
      Boolean(
        row.compareDocumentPosition(goal!) & Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);
    expect(
      Boolean(
        goal!.compareDocumentPosition(meta!) & Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);
  });

  it("expands and collapses a truncated goal on click or keyboard without blocking thread chips", async () => {
    const scrollHeightSpy = vi
      .spyOn(HTMLElement.prototype, "scrollHeight", "get")
      .mockImplementation(function (this: HTMLElement) {
        return this.hasAttribute("data-ws-thread-goal-text") ? 80 : 0;
      });
    const clientHeightSpy = vi
      .spyOn(HTMLElement.prototype, "clientHeight", "get")
      .mockImplementation(function (this: HTMLElement) {
        if (!this.hasAttribute("data-ws-thread-goal-text")) return 0;
        return this.classList.contains("line-clamp-3") ? 48 : 80;
      });

    try {
      const slot = mountCard({
        threads: [
          sidebarThread("t1", {
            title: "Current task",
            sectionId: "sec_ws1",
            createdAt: NOW - 86_400_000,
            latestAttentionAt: NOW - 60_000,
          }),
          sidebarThread("t2", {
            title: "Linked thread",
            sectionId: "sec_ws1",
            latestAttentionAt: NOW - 30_000,
          }),
        ],
        analysis: {
          t1: {
            goal: "Track the full context card redesign from @thread:t2 so long thread goals stay readable in the narrow sidebar pane without losing detail.",
          },
        },
      });

      await slot.findByTestId("bb-thread-context-card-row");
      const goal = slot.container.querySelector<HTMLElement>(
        "[data-ws-thread-goal]",
      );
      const goalText = slot.container.querySelector<HTMLElement>(
        "[data-ws-thread-goal-text]",
      );
      expect(goal?.getAttribute("role")).toBe("button");
      expect(goal?.getAttribute("aria-expanded")).toBe("false");
      expect(goalText?.className).toContain("line-clamp-3");

      // Clicking a nested thread chip must not toggle goal expansion.
      const chip = slot.container.querySelector<HTMLElement>(
        '[data-doc-thread="t2"]',
      );
      expect(chip).not.toBeNull();
      fireEvent.click(chip!);
      expect(goal?.getAttribute("aria-expanded")).toBe("false");

      // Clicking the goal expands it and removes the 3-line clamp.
      fireEvent.click(goal!);
      expect(goal?.getAttribute("aria-expanded")).toBe("true");
      expect(goalText?.className).not.toContain("line-clamp-3");

      // Pressing Enter collapses it back to 3 lines.
      fireEvent.keyDown(goal!, { key: "Enter" });
      expect(goal?.getAttribute("aria-expanded")).toBe("false");
      expect(goalText?.className).toContain("line-clamp-3");

      // Pressing Space expands it again.
      fireEvent.keyDown(goal!, { key: " " });
      expect(goal?.getAttribute("aria-expanded")).toBe("true");
      expect(goalText?.className).not.toContain("line-clamp-3");
    } finally {
      scrollHeightSpy.mockRestore();
      clientHeightSpy.mockRestore();
    }
  });

  it("animates goal height on expand and collapse, deferring line-clamp until collapse finishes", async () => {
    const animateCalls: Array<{
      keyframes: Keyframe[];
      options: KeyframeAnimationOptions;
      animation: {
        playState: AnimationPlayState;
        onfinish: (() => void) | null;
        cancel: ReturnType<typeof vi.fn>;
      };
    }> = [];
    let currentAnimatedHeight: number | null = null;
    const origAnimate = Element.prototype.animate;
    Object.defineProperty(Element.prototype, "animate", {
      configurable: true,
      writable: true,
      value(
        keyframes: Keyframe[],
        options: KeyframeAnimationOptions = {},
      ): Animation {
        const animation = {
          playState: "running" as AnimationPlayState,
          onfinish: null as (() => void) | null,
          cancel: vi.fn(() => {
            animation.playState = "idle";
            currentAnimatedHeight = null;
          }),
        };
        animateCalls.push({ keyframes, options, animation });
        return animation as unknown as Animation;
      },
    });

    const scrollHeightSpy = vi
      .spyOn(HTMLElement.prototype, "scrollHeight", "get")
      .mockImplementation(function (this: HTMLElement) {
        return this.hasAttribute("data-ws-thread-goal-text") ? 80 : 0;
      });
    const clientHeightSpy = vi
      .spyOn(HTMLElement.prototype, "clientHeight", "get")
      .mockImplementation(function (this: HTMLElement) {
        if (!this.hasAttribute("data-ws-thread-goal-text")) return 0;
        return this.classList.contains("line-clamp-3") ? 48 : 80;
      });
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        let height = 0;
        if (this.hasAttribute("data-ws-thread-goal-clip")) {
          const inner = this.querySelector("[data-ws-thread-goal-text]");
          height =
            currentAnimatedHeight ??
            (inner?.classList.contains("line-clamp-3") ? 48 : 80);
        } else if (this.hasAttribute("data-ws-thread-goal-text")) {
          height = this.classList.contains("line-clamp-3") ? 48 : 80;
        }
        return {
          x: 0,
          y: 0,
          top: 0,
          left: 0,
          right: 250,
          bottom: height,
          width: 250,
          height,
          toJSON: () => ({}),
        } as DOMRect;
      });

    try {
      const slot = mountCard({
        threads: [
          sidebarThread("t1", {
            title: "Current task",
            sectionId: "sec_ws1",
          }),
        ],
        analysis: {
          t1: {
            goal: "Animate expanding and collapsing long thread goals cleanly in the context card without jumping or leaving blank space.",
          },
        },
      });

      await slot.findByTestId("bb-thread-context-card-row");
      const goal = slot.container.querySelector<HTMLElement>(
        "[data-ws-thread-goal]",
      )!;
      const goalText = slot.container.querySelector<HTMLElement>(
        "[data-ws-thread-goal-text]",
      )!;

      // Expand: removes line-clamp immediately and animates 48px -> 80px.
      fireEvent.click(goal);
      expect(goal.getAttribute("aria-expanded")).toBe("true");
      expect(goalText.className).not.toContain("line-clamp-3");
      expect(animateCalls).toHaveLength(1);
      expect(animateCalls[0]!.keyframes).toEqual([
        { height: "48px", overflow: "clip" },
        { height: "80px", overflow: "clip" },
      ]);
      act(() => {
        animateCalls[0]!.animation.playState = "finished";
        animateCalls[0]!.animation.onfinish?.();
      });

      // Collapse: animates 80px -> 48px while keeping line-clamp-3 off until finish.
      fireEvent.click(goal);
      expect(goal.getAttribute("aria-expanded")).toBe("false");
      expect(goalText.className).not.toContain("line-clamp-3");
      expect(animateCalls).toHaveLength(2);
      expect(animateCalls[1]!.keyframes).toEqual([
        { height: "80px", overflow: "clip" },
        { height: "48px", overflow: "clip" },
      ]);
      expect(animateCalls[1]!.options.fill).toBe("forwards");

      // Mid-flight reversal while closing at 62px: retargets 62px -> 80px.
      currentAnimatedHeight = 62;
      fireEvent.click(goal);
      expect(animateCalls[1]!.animation.cancel).toHaveBeenCalledTimes(1);
      expect(animateCalls).toHaveLength(3);
      expect(animateCalls[2]!.keyframes).toEqual([
        { height: "62px", overflow: "clip" },
        { height: "80px", overflow: "clip" },
      ]);
      act(() => {
        animateCalls[2]!.animation.playState = "finished";
        animateCalls[2]!.animation.onfinish?.();
      });

      // Full collapse to finish: re-applies line-clamp-3 and releases forwards lock.
      fireEvent.click(goal);
      expect(animateCalls).toHaveLength(4);
      expect(goalText.className).not.toContain("line-clamp-3");
      act(() => {
        animateCalls[3]!.animation.playState = "finished";
        animateCalls[3]!.animation.onfinish?.();
      });
      expect(goalText.className).toContain("line-clamp-3");
      expect(animateCalls[3]!.animation.cancel).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(Element.prototype, "animate", {
        configurable: true,
        writable: true,
        value: origAnimate,
      });
      scrollHeightSpy.mockRestore();
      clientHeightSpy.mockRestore();
      rectSpy.mockRestore();
    }
  });

  it("uses just now for sub-minute ages and picks up newer status transitions", async () => {
    const slot = mountCard({
      threads: [
        sidebarThread("t1", {
          title: "Running task",
          sectionId: "sec_ws1",
          createdAt: NOW - 2 * 3_600_000,
          latestAttentionAt: NOW - 45 * 60_000,
          experimental_statusChangedAt: NOW - 20_000,
        }),
      ],
    });

    await slot.findByTestId("bb-thread-context-card-row");
    const meta = slot.container.querySelector("[data-ws-thread-timestamps]");
    expect(meta?.textContent).toBe("Created 2h agoUpdated just now");
  });

  it("reads timestamps via experimental_useThread for archived threads outside the sidebar", async () => {
    const createdAt = NOW - 6 * 86_400_000;
    const latestAttentionAt = NOW - 2 * 86_400_000;
    const slot = mountCard({
      threadId: "t_arch",
      assignments: { t_arch: assignment("t_arch", "ws1") },
      threads: [],
      fetchedThreads: {
        t_arch: {
          status: "ready",
          thread: {
            id: "t_arch",
            projectId: "proj_1",
            title: "Archived task",
            titleFallback: null,
            parentThreadId: null,
            lifecycleOwnerThreadId: null,
            parentNotifications: "auto",
            sourceThreadId: null,
            sectionId: "sec_ws1",
            originKind: null,
            originPluginId: null,
            providerId: "pi",
            status: "idle",
            environmentId: null,
            visibility: "visible",
            pinnedAt: null,
            archivedAt: NOW - 86_400_000,
            deletedAt: null,
            lastReadAt: latestAttentionAt,
            latestAttentionAt,
            createdAt,
            updatedAt: NOW - 30_000,
            runtime: { displayStatus: "idle", failure: null },
          },
        },
      },
    });

    await slot.findByTestId("bb-thread-context-card-row");
    const meta = slot.container.querySelector("[data-ws-thread-timestamps]");
    expect(meta?.textContent).toBe("Created 6d agoUpdated 2d ago");
  });

  it("renders unindented timestamps when no workstream is assigned", async () => {
    const slot = mountCard({
      assignments: { t1: assignment("t1", null) },
      threads: [
        sidebarThread("t1", {
          title: "Unclassified",
          sectionId: null,
          createdAt: NOW - 25 * 60_000,
          latestAttentionAt: NOW - 10 * 60_000,
        }),
      ],
    });

    await waitFor(() =>
      expect(
        slot.container.querySelector("[data-ws-thread-timestamps]"),
      ).not.toBeNull(),
    );
    expect(slot.queryByTestId("bb-thread-context-card-row")).toBeNull();
    const meta = slot.container.querySelector("[data-ws-thread-timestamps]");
    expect(meta?.textContent).toBe("Created 25m agoUpdated 10m ago");
    expect(meta?.className).toContain("px-2");
    expect(meta?.className).not.toContain("pl-7.5");
  });

  it("shows inherited workstream row on child threads but omits Similar threads", async () => {
    const similarCalls: string[] = [];
    const slot = mountCard({
      threadId: "t_child",
      onSimilarCall: (id) => similarCalls.push(id),
      threads: [
        sidebarThread("t_parent", {
          title: "Parent",
          sectionId: "sec_ws1",
          latestAttentionAt: NOW - 5 * 60_000,
        }),
        sidebarThread("t_child", {
          title: "Child",
          parentThreadId: "t_parent",
          sectionId: "sec_ws1",
          latestAttentionAt: NOW - 60_000,
        }),
        sidebarThread("t_peer", {
          title: "Peer",
          sectionId: "sec_ws1",
          latestAttentionAt: NOW - 2 * 60_000,
        }),
      ],
      assignments: {
        t_parent: assignment("t_parent", "ws1"),
        t_child: assignment("t_child", "ws1", {
          provenance: "inherited",
          inheritedFrom: "t_parent",
        }),
      },
      similarItems: [similarItem("t_peer", { title: "Peer" })],
    });

    await slot.findByTestId("bb-thread-context-card-row");
    await settle();
    expect(slot.queryByRole("button", { name: "Move to" })).toBeNull();
    expect(slot.queryByRole("region", { name: /Similar threads/ })).toBeNull();
    expect(similarCalls).toEqual([]);
  });

  it("still shows Similar threads for an unassigned top-level thread when linked by PR or embeddings", async () => {
    const slot = mountCard({
      assignments: { t1: assignment("t1", null) },
      threads: [
        sidebarThread("t1", { title: "Unclassified", sectionId: null }),
        sidebarThread("t2", {
          title: "Companion PR thread",
          sectionId: "sec_ws2",
          latestAttentionAt: NOW - 4 * 60_000,
        }),
      ],
      similarItems: [
        similarItem("t2", {
          title: "Companion PR thread",
          reasons: ["shared-pr"],
        }),
      ],
    });
    const section = await slot.findByRole("region", {
      name: /Similar threads/,
    });
    expect(section.textContent).toContain("Companion PR thread");
  });
});
