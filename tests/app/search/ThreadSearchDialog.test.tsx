// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThreadSearchOverlay } from "../../../src/app/search/ThreadSearchDialog.tsx";
import { openThreadSearch } from "../../../src/app/search/searchStore.ts";
import { ServerStateRealtime } from "../../../src/app/serverState.ts";
import { WorkstreamsThreadList } from "../../../src/app/sidebar/ThreadList.tsx";
import { parsePrefs } from "../../../src/domain/prefs.ts";
import type { ThreadSearchResponse } from "../../../src/domain/threadSearch.ts";
import { emptyState, sidebarThread } from "../fixtures.ts";

afterEach(cleanup);

function makeSearchResponse(
  overrides: Partial<ThreadSearchResponse> = {},
): ThreadSearchResponse {
  return {
    query: "budget",
    mode: "hybrid",
    notice: null,
    index: {
      embedded: 12,
      totalAnalyzed: 12,
      model: "openai/text-embedding-3-large",
      dimensions: 1024,
    },
    active: [],
    archived: [],
    ...overrides,
  };
}

describe("ThreadSearchDialog and sidebar trigger", () => {
  it("opens from the sidebar trigger, shows recent threads, blends local + semantic results, and navigates via keyboard", async () => {
    const searchThreads = vi.fn(async (input: unknown) => {
      const { query } = input as { query: string };
      return makeSearchResponse({
        query,
        active: [
          {
            threadId: "t_sem",
            title: "Daily spend cap guard",
            score: 0.82,
            semanticScore: 0.82,
            signals: ["semantic"],
            matchKind: "semantic",
            status: "idle",
            workstreamId: "ws_usage",
            workstream: "Usage",
            projectId: "proj_1",
            branchName: null,
            parentThreadId: null,
            updatedAt: Date.now() - 120_000,
            archivedAt: null,
            goal: "Pause provider calls when spending reaches the limit",
            digest: null,
            recap: null,
            state: "complete",
            pullRequests: [
              {
                url: "https://github.com/tomdale/bb-plugin-workstreams/pull/88",
                ref: "tomdale/bb-plugin-workstreams#88",
                title: "Enforce daily spend cap",
                state: "open",
              },
            ],
          },
        ],
        archived: [
          {
            threadId: "t_arch",
            title: "Archived budget notes",
            score: 0.65,
            semanticScore: 0.65,
            signals: ["semantic"],
            matchKind: "semantic",
            status: "idle",
            workstreamId: "ws_usage",
            workstream: "Usage",
            projectId: "proj_1",
            branchName: null,
            parentThreadId: null,
            updatedAt: Date.now() - 86_400_000,
            archivedAt: Date.now() - 86_400_000,
            goal: "Early cost tracking exploration",
            digest: null,
            recap: null,
            state: "complete",
            pullRequests: [],
          },
        ],
      });
    });

    const onSidebarNavigate = vi.fn();
    const now = Date.now();
    const slot = renderSlot(
      {
        component: () => (
          <>
            <ServerStateRealtime />
            <WorkstreamsThreadList
              activeThreadId={null}
              activeProjectId={null}
              isCompactViewport={false}
              experimental_scrollElement={document.body}
              onNavigate={onSidebarNavigate}
            />
            <ThreadSearchOverlay />
          </>
        ),
      },
      {},
      {
        sidebarThreads: {
          sections: [
            { id: "sec_usage", name: "Usage", createdAt: 0, updatedAt: 0 },
          ],
          threads: [
            sidebarThread("t_local", {
              title: "Budget summary card",
              sectionId: "sec_usage",
              latestAttentionAt: now - 30_000,
            }),
            sidebarThread("t_sem", {
              title: "Daily spend cap guard",
              sectionId: "sec_usage",
              latestAttentionAt: now - 120_000,
            }),
          ],
        },
        rpc: {
          state: () => ({
            ...emptyState(),
            tree: {
              workstreams: [
                {
                  id: "ws_usage",
                  name: "Usage",
                  description: "",
                  parentId: null,
                },
              ],
              groups: { sec_usage: "ws_usage" },
              colors: {},
            },
          }),
          prefs: () => ({ prefs: parsePrefs({}) }),
          searchThreads,
        },
      },
    );

    // Click the sidebar trigger to open the dialog.
    const trigger = await slot.findByRole("button", { name: "Search threads" });
    fireEvent.click(trigger);

    const input = await slot.findByRole("combobox", { name: "Search threads" });
    // Empty query lists recent active threads immediately.
    expect(slot.getByText("Recent")).toBeTruthy();
    expect(slot.getAllByRole("option")).toHaveLength(2);

    // Typing immediately yields instant local keyword hits before RPC resolves.
    fireEvent.change(input, { target: { value: "budget" } });
    expect(slot.getAllByRole("option")[0]?.textContent).toContain(
      "Budget summary card",
    );

    // After debounce, semantic + archived results merge in.
    await waitFor(() => {
      expect(searchThreads).toHaveBeenCalledWith({
        query: "budget",
        scope: "all",
        limit: 20,
      });
      const options = slot.getAllByRole("option");
      expect(
        options.some((opt) =>
          opt.textContent?.includes("Archived budget notes"),
        ),
      ).toBe(true);
      expect(slot.getByText("#88")).toBeTruthy();
    });

    // Toggling scope to Archived filters locally without issuing another RPC.
    fireEvent.click(slot.getByRole("radio", { name: "Archived" }));
    expect(slot.getAllByRole("option")).toHaveLength(1);
    expect(slot.getAllByRole("option")[0]?.textContent).toContain(
      "Archived budget notes",
    );
    expect(searchThreads).toHaveBeenCalledTimes(1);

    // Switch back to All, arrow down to second result, press Enter to open it.
    fireEvent.click(slot.getByRole("radio", { name: "All" }));
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(slot.inspection.navigateCalls).toContainEqual(
      expect.objectContaining({
        method: "toThread",
        threadId: "t_sem",
      }),
    );
    expect(onSidebarNavigate).toHaveBeenCalledTimes(1);
  });

  it("shows a spend-cap fallback notice with an Open Usage action", async () => {
    const searchThreads = vi.fn(async (input: unknown) => {
      const { query } = input as { query: string };
      return makeSearchResponse({
        query,
        mode: "keyword",
        notice: {
          kind: "spend-cap",
          message:
            "Workstreams is paused: today's spend reached the $30.00 limit.",
        },
        active: [],
        archived: [],
      });
    });

    const slot = renderSlot(
      {
        component: () => (
          <>
            <ServerStateRealtime />
            <ThreadSearchOverlay />
          </>
        ),
      },
      {},
      {
        sidebarThreads: {
          threads: [sidebarThread("t1", { title: "Usage alert copy" })],
        },
        rpc: {
          state: () => emptyState(),
          prefs: () => ({ prefs: parsePrefs({}) }),
          searchThreads,
        },
      },
    );

    openThreadSearch();
    const input = await slot.findByRole("combobox", { name: "Search threads" });
    fireEvent.change(input, { target: { value: "usage" } });

    const usageButton = await slot.findByRole("button", { name: "Open Usage" });
    expect(slot.getByText(/today's spend reached/i)).toBeTruthy();
    fireEvent.click(usageButton);

    expect(slot.inspection.navigateCalls).toContainEqual({
      method: "toPluginPanel",
      path: "home",
      options: { subPath: "usage" },
    });
  });

  it("omits unbound BB sections from the Workstream filter menu", async () => {
    const slot = renderSlot(
      {
        component: () => (
          <>
            <ServerStateRealtime />
            <ThreadSearchOverlay />
          </>
        ),
      },
      {},
      {
        sidebarThreads: {
          sections: [
            { id: "sec_bb_bound", name: "bb", createdAt: 0, updatedAt: 0 },
            { id: "sec_bb_unbound", name: "bb", createdAt: 0, updatedAt: 0 },
          ],
          threads: [
            sidebarThread("t1", {
              title: "Search UI polish",
              sectionId: "sec_bb_bound",
            }),
          ],
        },
        rpc: {
          state: () => ({
            ...emptyState(),
            tree: {
              workstreams: [
                { id: "ws_bb", name: "bb", description: "", parentId: null },
              ],
              groups: { sec_bb_bound: "ws_bb" },
              colors: {},
            },
          }),
          prefs: () => ({ prefs: parsePrefs({}) }),
        },
      },
    );

    openThreadSearch();
    const filterButton = await slot.findByRole("button", {
      name: "Filter by workstream",
    });
    fireEvent.pointerDown(filterButton);
    const items = await slot.findAllByRole("menuitemradio");
    const labels = items.map((item) => item.textContent?.trim());
    expect(labels).toEqual(["All workstreams", "bb"]);
  });
});
