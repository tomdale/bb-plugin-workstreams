// @vitest-environment jsdom
import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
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
  assignments = { t1: assignment("t1", "ws1") },
  similarItems = [],
  onSimilarCall,
  snoozes = {},
}: {
  threadId?: string;
  showContextCard?: boolean;
  threads?: PluginSidebarThread[];
  assignments?: Record<string, WorkstreamAssignment>;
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
          analysis: {},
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
    expect(row.getAttribute("data-icon")).toBe("workstreams/workstream");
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
    expect(slot.queryByRole("region", { name: /Similar threads/ })).toBeNull();

    await slot.behavior.emitRealtime("prefs", {
      prefs: mergePrefs(parsePrefs({}), {
        threads: { showContextCard: true },
      }),
    });
    await slot.findByRole("region", { name: /Similar threads/ });
    expect(slot.getAllByTestId("bb-thread-context-card-row").length).toBe(2);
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
