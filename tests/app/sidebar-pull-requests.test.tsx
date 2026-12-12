// @vitest-environment jsdom
import { cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrackedPullRequest } from "../../src/domain/pullRequests.ts";
import { section, sidebarThread } from "./fixtures.ts";
import { mount } from "./sidebar-fixture.tsx";
import {
  NOW,
  check,
  link,
  trackedPullRequest,
  workstream,
} from "./pull-request-fixtures.ts";

/** A pull request linked from `t1`, a Harbor thread, unless it says otherwise. */
const pr = (overrides: Partial<TrackedPullRequest> = {}) =>
  trackedPullRequest({ links: [link("t1")], ...overrides });

beforeEach(() => {
  window.localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const tree = {
  workstreams: [
    workstream("ws_harbor", "Harbor", null),
    workstream("ws_quay", "Quay", null),
  ],
  groups: { sec_harbor: "ws_harbor", sec_quay: "ws_quay" },
};
const sections = [section("sec_harbor", "Harbor"), section("sec_quay", "Quay")];
const threads = () => [
  sidebarThread("t1", { sectionId: "sec_harbor", title: "Harbor work" }),
  sidebarThread("t2", { sectionId: "sec_harbor", title: "More harbor work" }),
];

async function mountWith(
  items: TrackedPullRequest[],
  options: Parameters<typeof mount>[1] = {},
  rows = threads(),
) {
  return mount(rows, {
    activeThreadId: null,
    sections,
    tree,
    realtime: true,
    settings: { showRecent: false, showUpNext: false },
    ...options,
    rpc: { pullRequests: () => ({ items }), ...options.rpc },
  });
}

const region = (slot: Awaited<ReturnType<typeof mountWith>>, name: string) =>
  slot.findByRole("region", { name });

const threadRow = (container: HTMLElement, threadId: string) =>
  container
    .querySelector(`[data-sidebar-thread-id="${threadId}"]`)!
    .closest(".ws-row") as HTMLElement;

const badgeOf = (container: HTMLElement, threadId: string) =>
  threadRow(container, threadId).querySelector<HTMLButtonElement>(
    "[data-pr-badge]",
  );

describe("thread-attached pull requests in the sidebar", () => {
  it("shows pull requests on their linked thread rows and never renders workstream-attached lists", async () => {
    const slot = await mountWith(
      [
        pr({ number: 46, title: "Serve the dial", status: "ready" }),
        pr({
          number: 47,
          title: "Unfiled PR",
          links: [link("loose")],
          status: "waiting",
        }),
      ],
      {},
      [...threads(), sidebarThread("loose", { title: "Loose work" })],
    );
    const harbor = await region(slot, "Harbor");
    const other = await region(slot, "Other");
    await waitFor(() => expect(badgeOf(harbor, "t1")?.textContent).toBe("#46"));
    expect(badgeOf(harbor, "t2")).toBeNull();
    expect(badgeOf(other, "loose")?.textContent).toBe("#47");

    // No workstream-level "Pull requests" lists anywhere in the sidebar.
    expect(slot.queryAllByRole("list", { name: "Pull requests" })).toHaveLength(
      0,
    );
    expect(slot.container.querySelectorAll(".ws-pr-row")).toHaveLength(0);
  });

  it("shows one pull request on every thread linked to it, within and across workstreams", async () => {
    const onNavigate = vi.fn();
    const shared = pr({
      number: 4,
      title: "Dockside fix",
      links: [link("t1"), link("t2"), link("q1")],
      status: "failing",
      checks: [check("test", "failed")],
    });
    const slot = await mountWith(
      [
        shared,
        pr({ number: 5, title: "Archived only", links: [link("t_archived")] }),
      ],
      { onNavigate },
      [
        ...threads(),
        sidebarThread("q1", { sectionId: "sec_quay", title: "Quay work" }),
        sidebarThread("q2", { sectionId: "sec_quay", title: "Quay other" }),
      ],
    );
    const harbor = await region(slot, "Harbor");
    const quay = await region(slot, "Quay");

    await waitFor(() => expect(badgeOf(harbor, "t1")?.textContent).toBe("#4"));
    expect(badgeOf(harbor, "t2")?.textContent).toBe("#4");
    expect(badgeOf(quay, "q1")?.textContent).toBe("#4");
    expect(badgeOf(quay, "q2")).toBeNull();
    expect(
      within(harbor).queryByRole("list", { name: "Pull requests" }),
    ).toBeNull();
    expect(
      within(quay).queryByRole("list", { name: "Pull requests" }),
    ).toBeNull();

    // Clicking any linked thread's badge opens the pull request on GitHub.
    fireEvent.click(badgeOf(quay, "q1")!);
    expect(slot.inspection.navigateCalls).toContainEqual({
      method: "openUrl",
      url: shared.url,
    });
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("moves a pull request badge with its thread when the thread changes workstream", async () => {
    const slot = await mountWith([
      pr({ number: 30, title: "Follows t1", links: [link("t1")] }),
    ]);
    const harbor = await region(slot, "Harbor");
    await waitFor(() => expect(badgeOf(harbor, "t1")?.textContent).toBe("#30"));

    slot.replaceThread("t1", (t) => ({ ...t, sectionId: "sec_quay" }));
    const quay = await waitFor(() =>
      slot.getByRole("region", { name: "Quay" }),
    );
    await waitFor(() => expect(badgeOf(quay, "t1")?.textContent).toBe("#30"));
    expect(slot.queryAllByRole("list", { name: "Pull requests" })).toHaveLength(
      0,
    );
  });

  it("updates linked thread badges when pull requests change and hides them when the setting is off", async () => {
    let items = [
      pr({ number: 60, title: "Harbor PR", status: "running" }),
      pr({
        number: 61,
        title: "Quay PR",
        links: [link("q1")],
        status: "failing",
        checks: [check("test", "failed")],
      }),
    ];
    let renders = 0;
    const slot = await mountWith(
      items,
      {
        onRender: () => renders++,
        settings: {
          showRecent: false,
          showUpNext: false,
          showPullRequests: false,
        },
        rpc: { pullRequests: () => ({ items }) },
      },
      [
        ...threads(),
        sidebarThread("q1", { sectionId: "sec_quay", title: "Quay work" }),
      ],
    );
    const harbor = await region(slot, "Harbor");
    const quay = await region(slot, "Quay");
    await waitFor(() =>
      expect(
        slot.inspection.rpcCalls.some((call) => call.method === "prefs"),
      ).toBe(true),
    );
    expect(badgeOf(harbor, "t1")).toBeNull();
    expect(badgeOf(quay, "q1")).toBeNull();

    // Background PR updates do not rerender the sidebar while hidden.
    const before = renders;
    items = [{ ...items[0]!, status: "ready" }, items[1]!];
    await slot.emitRealtime("pull-requests-changed", {});
    expect(renders).toBe(before);

    // Turning the setting back on restores the thread badges, still with no workstream lists.
    await slot.behavior.emitRealtime("prefs", {
      prefs: {
        sidebar: {
          showRecent: false,
          showUpNext: false,
          showPullRequests: true,
        },
      },
    });
    await waitFor(() =>
      expect(badgeOf(harbor, "t1")?.dataset.tone).toBe("ready"),
    );
    expect(badgeOf(quay, "q1")?.dataset.tone).toBe("failing");
    expect(slot.queryAllByRole("list", { name: "Pull requests" })).toHaveLength(
      0,
    );

    // Turning it off again removes the thread badges cleanly.
    await slot.behavior.emitRealtime("prefs", {
      prefs: {
        sidebar: {
          showRecent: false,
          showUpNext: false,
          showPullRequests: false,
        },
      },
    });
    await waitFor(() => expect(badgeOf(harbor, "t1")).toBeNull());
    expect(badgeOf(quay, "q1")).toBeNull();
  });

  it("drops merged review-only PR threads from Up Next while keeping open review and authored PRs", async () => {
    const items: TrackedPullRequest[] = [
      trackedPullRequest({
        id: "pr_rev_merged",
        number: 201,
        status: "merged",
        author: "teammate",
        viewerLogin: "tom",
        links: [link("t_rev_merged", { role: "review" })],
      }),
      trackedPullRequest({
        id: "pr_rev_open",
        number: 202,
        status: "ready",
        author: "teammate",
        viewerLogin: "tom",
        reviewRequests: ["tom"],
        links: [link("t_rev_open", { role: "review" })],
      }),
      trackedPullRequest({
        id: "pr_authored_merged",
        number: 203,
        status: "merged",
        author: "tom",
        viewerLogin: "tom",
        links: [link("t_authored_merged", { role: "author" })],
      }),
    ];
    const slot = await mountWith(
      items,
      {
        settings: {
          showRecent: false,
          showUpNext: true,
          showPullRequests: true,
        },
      },
      [
        sidebarThread("t_rev_merged", {
          sectionId: "sec_harbor",
          title: "Merged review PR",
          isUnread: true,
        }),
        sidebarThread("t_rev_open", {
          sectionId: "sec_harbor",
          title: "Open review PR",
          isUnread: true,
        }),
        sidebarThread("t_authored_merged", {
          sectionId: "sec_harbor",
          title: "Merged authored PR",
          isUnread: true,
        }),
      ],
    );

    const upNext = await region(slot, "Up Next");
    await waitFor(() => {
      expect(
        upNext.querySelector('[data-sidebar-thread-id="t_rev_merged"]'),
      ).toBeNull();
    });
    expect(
      upNext.querySelector('[data-sidebar-thread-id="t_rev_open"]'),
    ).not.toBeNull();
    expect(
      upNext.querySelector('[data-sidebar-thread-id="t_authored_merged"]'),
    ).not.toBeNull();
  });
});
