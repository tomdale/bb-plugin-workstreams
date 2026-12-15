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
import type { CategoryGeneration } from "../../src/domain/categories.ts";
import { mergePrefs, parsePrefs } from "../../src/domain/prefs.ts";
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

function mountCard({
  threadId = "t1",
  showContextCard = true,
  threads = [],
  assignments = { t1: assignment("t1", "ws1") },
  categories,
  snoozes = {},
}: {
  threadId?: string;
  showContextCard?: boolean;
  threads?: PluginSidebarThread[];
  assignments?: Record<string, WorkstreamAssignment>;
  categories?: Record<string, CategoryGeneration>;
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
            ...(categories ? { categories } : {}),
            revision: 1,
          },
        }),
      } as never,
    },
  );
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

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
    // No other threads -> Similar threads section is omitted.
    expect(slot.queryByRole("region", { name: /Similar threads/ })).toBeNull();
    // Non-fork thread exposes the Move to picker trigger.
    expect(slot.getByRole("button", { name: "Move to" })).toBeTruthy();

    fireEvent.click(row);
    expect(slot.inspection.navigateCalls).toContainEqual({
      method: "toPluginPanel",
      path: "home",
      options: { subPath: "overview/ws1" },
    });
  });

  it("shows peer threads from the same category and labels the section with that category", async () => {
    const slot = mountCard({
      threads: [
        sidebarThread("t1", {
          title: "Current task",
          sectionId: "sec_ws1",
          latestAttentionAt: NOW - 5 * 60_000,
        }),
        sidebarThread("t2", {
          title: "Card polish",
          sectionId: "sec_ws1",
          latestAttentionAt: NOW - 2 * 60_000,
        }),
        sidebarThread("t3", {
          title: "Card settings",
          sectionId: "sec_ws1",
          latestAttentionAt: NOW - 15 * 60_000,
        }),
        sidebarThread("t4", {
          title: "Sidebar sorting",
          sectionId: "sec_ws1",
          latestAttentionAt: NOW - 60_000,
        }),
      ],
      categories: {
        ws1: {
          id: "gen_1",
          categories: [
            { id: "c1", name: "Context card", threadIds: ["t1", "t2", "t3"] },
            { id: "c2", name: "Sidebar", threadIds: ["t4"] },
          ],
        },
      },
    });

    const section = await slot.findByRole("region", {
      name: /Similar threads/,
    });
    expect(section.textContent).toContain("Similar threads");
    expect(section.textContent).toContain("2");
    expect(section.textContent).toContain("Context card");
    expect(section.textContent).not.toContain("Sidebar sorting");

    const rows = within(section).getAllByTestId("bb-thread-context-card-row");
    expect(rows.map((row) => row.textContent)).toEqual([
      "Card polish2m",
      "Card settings15m",
    ]);

    const list = within(section).getByRole("list");
    expect(list.getAttribute("data-limit")).toBe("5");

    fireEvent.click(rows[0]!);
    expect(slot.inspection.navigateCalls).toContainEqual({
      method: "toThread",
      threadId: "t2",
      options: undefined,
    });
  });

  it("falls back to threads from other categories when the current category has no other threads", async () => {
    const slot = mountCard({
      threads: [
        sidebarThread("t1", {
          title: "Solo thread",
          sectionId: "sec_ws1",
          latestAttentionAt: NOW - 5 * 60_000,
        }),
        sidebarThread("t2", {
          title: "Sidebar sorting",
          sectionId: "sec_ws1",
          latestAttentionAt: NOW - 2 * 60_000,
        }),
        sidebarThread("t3", {
          title: "Recap polish",
          sectionId: "sec_ws1",
          latestAttentionAt: NOW - 10 * 60_000,
        }),
      ],
      categories: {
        ws1: {
          id: "gen_1",
          categories: [
            { id: "c1", name: "Solo theme", threadIds: ["t1"] },
            { id: "c2", name: "Sidebar", threadIds: ["t2"] },
            { id: "c3", name: "Recap", threadIds: ["t3"] },
          ],
        },
      },
    });

    const section = await slot.findByRole("region", {
      name: /Similar threads/,
    });
    expect(section.textContent).not.toContain("Solo theme");
    const rows = within(section).getAllByTestId("bb-thread-context-card-row");
    expect(rows.map((row) => row.textContent)).toEqual([
      "Sidebar sorting2m",
      "Recap polish10m",
    ]);
  });

  it("caps large workstreams through InfoList limit=5", async () => {
    const threads = [
      sidebarThread("t1", {
        title: "Current",
        sectionId: "sec_ws1",
        latestAttentionAt: NOW,
      }),
      ...Array.from({ length: 8 }, (_, index) =>
        sidebarThread(`peer_${index + 1}`, {
          title: `Peer ${index + 1}`,
          sectionId: "sec_ws1",
          latestAttentionAt: NOW - (index + 1) * 60_000,
        }),
      ),
    ];
    const slot = mountCard({ threads });
    const section = await slot.findByRole("region", {
      name: /Similar threads/,
    });
    expect(section.textContent).toContain("8");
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
    });
    await waitFor(() =>
      expect(
        slot.inspection.rpcCalls.some((call) => call.method === "prefs"),
      ).toBe(true),
    );
    await settle();
    expect(slot.queryByTestId("bb-thread-context-card-row")).toBeNull();
    expect(slot.queryByRole("region", { name: /Similar threads/ })).toBeNull();

    // Turning the setting on via realtime broadcast renders both items.
    await slot.behavior.emitRealtime("prefs", {
      prefs: mergePrefs(parsePrefs({}), {
        threads: { showContextCard: true },
      }),
    });
    await slot.findByRole("region", { name: /Similar threads/ });
    expect(slot.getAllByTestId("bb-thread-context-card-row").length).toBe(2);
  });

  it("resolves inherited workstream for child threads without showing a Move to button", async () => {
    const slot = mountCard({
      threadId: "t_child",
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
    });

    const section = await slot.findByRole("region", {
      name: /Similar threads/,
    });
    expect(slot.queryByRole("button", { name: "Move to" })).toBeNull();
    const rows = within(section).getAllByTestId("bb-thread-context-card-row");
    expect(rows.map((row) => row.textContent)).toEqual(["Peer2m"]);
  });

  it("renders nothing when the thread has no assigned workstream", async () => {
    const slot = mountCard({
      assignments: { t1: assignment("t1", null) },
      threads: [
        sidebarThread("t1", { title: "Unclassified", sectionId: null }),
      ],
    });
    await waitFor(() =>
      expect(
        slot.inspection.rpcCalls.some((call) => call.method === "state"),
      ).toBe(true),
    );
    await settle();
    expect(slot.queryByTestId("bb-thread-context-card-row")).toBeNull();
    expect(slot.queryByRole("region", { name: /Similar threads/ })).toBeNull();
  });
});
