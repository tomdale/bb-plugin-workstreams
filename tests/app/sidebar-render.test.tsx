import { SIDEBAR_GEOMETRY } from "../../src/app/sidebar/tokens.ts";
import {
  mountWithBands,
  groupRows,
  mount,
  snoozeSettings,
  thirtyMinutes,
} from "./sidebar-fixture.tsx";
// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sidebarThread } from "./fixtures.ts";
beforeEach(() => {
  window.localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("applies the hover timestamp preference without hiding band context", async () => {
  const timestamps = "hover";
  const slot = await mountWithBands(undefined, { settings: { timestamps } });
  const alpha = slot.getByRole("region", { name: "Alpha" });
  const upNext = slot.getByRole("region", { name: "Up Next" });
  await waitFor(() => {
    const ages = alpha.querySelectorAll("[data-timestamp]");
    expect(ages).toHaveLength(2);
    for (const age of ages)
      expect(age.getAttribute("data-timestamp")).toBe(timestamps);
    const bandAges = upNext.querySelectorAll("[data-timestamp]");
    expect(bandAges).toHaveLength(3);
    for (const age of bandAges)
      expect(age.getAttribute("data-timestamp")).toBe(timestamps);
  });
  expect(within(upNext).getByText("Alpha")).toBeTruthy();
  slot.lifecycle.unmount();
});

it("separates the workstreams from Archived and Snoozed without splitting those bands", async () => {
  const slot = await mount(
    [
      sidebarThread("active", { title: "Active task" }),
      sidebarThread("archived", {
        title: "Archived task",
        isArchived: true,
        archivedAt: 100,
      }),
      sidebarThread("nap", { title: "Snoozed task" }),
    ],
    {
      snoozes: {
        nap: { until: Date.now() + 3_600_000, attentionAt: 0, at: 0 },
      },
    },
  );
  await waitFor(() => {
    expect(slot.getByRole("region", { name: "Archived" })).toBeTruthy();
    expect(slot.getByRole("region", { name: "Snoozed" })).toBeTruthy();
  });
  const archived = slot.getByRole("region", { name: "Archived" });
  const snoozed = slot.getByRole("region", { name: "Snoozed" });
  expect(archived.style.marginTop).toBe(
    `${SIDEBAR_GEOMETRY.gaps.betweenSections}px`,
  );
  expect(snoozed.style.marginTop).toBe("");
  slot.lifecycle.unmount();
});

it("keeps the boundary gap before Snoozed when Archived is hidden", async () => {
  const slot = await mount([sidebarThread("nap", { title: "Snoozed task" })], {
    settings: { showArchived: false },
    snoozes: {
      nap: { until: Date.now() + 3_600_000, attentionAt: 0, at: 0 },
    },
  });
  await waitFor(() =>
    expect(slot.getByRole("region", { name: "Snoozed" })).toBeTruthy(),
  );
  expect(slot.getByRole("region", { name: "Snoozed" }).style.marginTop).toBe(
    `${SIDEBAR_GEOMETRY.gaps.betweenSections}px`,
  );
  slot.lifecycle.unmount();
});

it("samples snooze choices when a menu opens rather than when its row rendered", async () => {
  vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
  const slot = await mount(
    [sidebarThread("parent", { sectionId: "sec_a", title: "Parent task" })],
    {
      settings: { showRecent: false, showUpNext: false },
      snoozePrefs: snoozeSettings(thirtyMinutes),
    },
  );
  const row = within(slot.getByRole("region", { name: "Alpha" }))
    .getByRole("link", { name: "Parent task" })
    .closest(".ws-row")!;
  const button = within(row as HTMLElement).getByRole("button", {
    name: /^Snooze until/,
  });
  button.focus();
  fireEvent.keyDown(button, { key: "ArrowDown" });
  let menu = slot.getByRole("menu");
  const before = within(menu).getAllByRole("menuitem")[0]!.textContent;
  fireEvent.keyDown(menu, { key: "Escape" });
  await waitFor(() => expect(slot.queryByRole("menu")).toBeNull());
  vi.setSystemTime(Date.now() + 60_000);
  fireEvent.keyDown(button, { key: "ArrowDown" });
  menu = slot.getByRole("menu");
  const after = within(menu).getAllByRole("menuitem")[0]!.textContent;
  expect(after).not.toBe(before);
  slot.lifecycle.unmount();
});

it("updates header counts when the group is collapsed", async () => {
  const when = "collapsed",
    expanded = false,
    collapsed = true;
  const slot = await mount(
    [
      sidebarThread("ask", {
        sectionId: "sec_a",
        title: "Asking task",
        hasPendingInteraction: true,
        indicator: "waiting-for-input",
      }),
    ],
    { settings: { threadCount: when, needsYouCount: when } },
  );
  const alpha = within(slot.getByRole("region", { name: "Alpha" }));
  const counts = () => [
    alpha.queryByTitle("1 needs you") !== null,
    alpha.queryAllByText("1", { selector: "span" }).length,
  ];
  await waitFor(() => expect(counts()).toEqual([expanded, expanded ? 2 : 0]));
  fireEvent.click(alpha.getByRole("button", { name: "Collapse Alpha" }));
  expect(counts()).toEqual([collapsed, collapsed ? 2 : 0]);
  slot.lifecycle.unmount();
});

it("does not request or render archived threads when their fold is hidden", async () => {
  const fetchNextPage = vi.fn(async () => undefined);
  const slot = await mount(
    [
      sidebarThread("archived", {
        title: "Archived task",
        isArchived: true,
        archivedAt: 100,
      }),
      sidebarThread("active", { title: "Active task" }),
    ],
    {
      settings: { showArchived: false },
      archived: {
        status: "ready",
        hasNextPage: true,
        isFetchingNextPage: false,
        isFetchNextPageError: false,
        fetchNextPage,
      },
    },
  );
  await waitFor(() =>
    expect(slot.queryByRole("button", { name: /^Archived\d*$/ })).toBeNull(),
  );
  expect(slot.queryByText("Archived task")).toBeNull();
  expect(fetchNextPage).not.toHaveBeenCalled();
  slot.lifecycle.unmount();
});

it("shows archived threads grouped by workstream and loads another page", async () => {
  const fetchNextPage = vi.fn(async () => undefined);
  const slot = await mount(
    [
      sidebarThread("arch-alpha", {
        sectionId: "sec_a",
        title: "Archived Alpha task",
        isArchived: true,
        archivedAt: 300,
      }),
      sidebarThread("arch-alpha-old", {
        sectionId: "sec_a",
        title: "Older Alpha task",
        isArchived: true,
        archivedAt: 100,
      }),
      sidebarThread("arch-beta", {
        sectionId: "sec_b",
        title: "Archived task",
        isArchived: true,
        archivedAt: 200,
      }),
      sidebarThread("arch-beta-child", {
        parentThreadId: "arch-alpha",
        sectionId: "sec_b",
        title: "Archived child task",
        isArchived: true,
        archivedAt: 250,
      }),
      sidebarThread("arch-loose", {
        title: "Archived loose task",
        isArchived: true,
        archivedAt: 50,
      }),
      sidebarThread("arch-hidden", {
        sectionId: "sec_a",
        title: "Hidden archived task",
        isArchived: true,
        isHidden: true,
        archivedAt: 400,
      }),
      sidebarThread("active", { sectionId: "sec_a", title: "Active task" }),
    ],
    {
      settings: { showRecent: false, showArchived: true },
      archived: {
        status: "ready",
        hasNextPage: true,
        isFetchingNextPage: false,
        isFetchNextPageError: false,
        fetchNextPage,
      },
    },
  );
  const archived = slot.getByRole("button", { name: /^Archived\d*$/ });
  expect(archived.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(archived);
  const alpha = within(slot.getByRole("region", { name: "Archived Alpha" }));
  fireEvent.click(alpha.getByRole("button", { name: /Alpha/ }));
  expect(
    alpha.getAllByRole("link").map((link) => link.getAttribute("aria-label")),
  ).toEqual(["Archived Alpha task", "Archived child task", "Older Alpha task"]);
  const beta = within(slot.getByRole("region", { name: "Archived Beta" }));
  fireEvent.click(beta.getByRole("button", { name: /Beta/ }));
  expect(groupRows(slot, "Archived Beta")).toEqual(["Archived task"]);
  const betaRow = within(slot.getByRole("region", { name: "Archived Beta" }))
    .getByRole("link", { name: "Archived task" })
    .closest(".ws-row")!;
  expect(betaRow.textContent).not.toContain("Beta");
  const other = within(slot.getByRole("region", { name: "Archived Other" }));
  fireEvent.click(other.getByRole("button", { name: /Other/ }));
  expect(groupRows(slot, "Archived Other")).toEqual(["Archived loose task"]);
  const archivedRegion = slot.getByRole("region", { name: "Archived" });
  expect(
    archivedRegion.querySelector('[data-sidebar-thread-id="active"]'),
  ).toBeNull();
  expect(
    archivedRegion.querySelector('[data-sidebar-thread-id="arch-hidden"]'),
  ).toBeNull();
  fireEvent.click(
    slot.getByRole("button", { name: "Load more archived threads" }),
  );
  expect(fetchNextPage).toHaveBeenCalledOnce();
  slot.lifecycle.unmount();
});

it("sorts workstreams alphabetically by default and lets the view menu change sorting", async () => {
  const slot = await mountWithBands(
    [
      sidebarThread("parent", {
        sectionId: "sec_a",
        title: "Parent task",
        latestAttentionAt: Date.now() - 1_000,
      }),
      sidebarThread("kid", {
        parentThreadId: "parent",
        sectionId: "sec_b",
        title: "Kid task",
        latestAttentionAt: Date.now() - 1_000,
      }),
      sidebarThread("beta", {
        sectionId: "sec_b",
        title: "Beta task",
        latestAttentionAt: Date.now() - 2_000,
      }),
      sidebarThread("loose", { title: "Loose task" }),
    ],
    {
      settings: { showRecent: false, showUpNext: false },
      order: { workstreams: ["sec_z", "sec_b", "sec_a"], threads: {} },
    },
  );
  await waitFor(() =>
    expect(
      slot.getAllByRole("region").map((r) => r.getAttribute("aria-label")),
    ).toEqual(["Alpha", "Beta", "Other"]),
  );
  // The sort lives on the heading over the workstreams.
  expect(slot.getByRole("heading", { name: "Workstreams" })).toBeTruthy();
  fireEvent.pointerDown(
    slot.getByRole("button", { name: "Sort workstreams" }),
    { button: 0, ctrlKey: false },
  );
  const menu = await screen.findByRole("menu", {
    name: "Sort workstreams",
  });
  expect(within(menu).getByText("Sort workstreams")).toBeTruthy();
  fireEvent.click(
    within(menu).getByRole("menuitemradio", { name: "Recent activity" }),
  );
  await waitFor(() =>
    expect(
      slot.getAllByRole("region").map((r) => r.getAttribute("aria-label")),
    ).toEqual(["Alpha", "Beta", "Other"]),
  );
  expect(slot.inspection.rpcCalls).toContainEqual(
    expect.objectContaining({
      method: "setPrefs",
      input: { patch: { sidebar: { groupSort: "activity" } } },
    }),
  );
  slot.lifecycle.unmount();
});

it("shows Other after the populated workstreams, and nothing for an emptied one", async () => {
  const slot = await mount(undefined, {
    settings: { showRecent: false, showUpNext: false, groupSort: "manual" },
    order: { workstreams: ["sec_z", "sec_b", "sec_a"], threads: {} },
  });
  await waitFor(() =>
    expect(
      slot.getAllByRole("region").map((r) => r.getAttribute("aria-label")),
    ).toEqual(["Beta", "Alpha", "Other"]),
  );
  expect(slot.queryByRole("button", { name: /Dormant/ })).toBeNull();
  // A workstream with no visible thread draws no header at all.
  expect(slot.queryByRole("region", { name: "Zeta" })).toBeNull();
  expect(
    within(slot.getByRole("region", { name: "Beta" }))
      .getByRole("button", { name: "Collapse Beta" })
      .querySelector('[data-icon="ChevronRight"].rotate-90'),
  ).not.toBeNull();
  expect(
    within(slot.getByRole("region", { name: "Beta" })).queryByText("1"),
  ).toBeNull();
  fireEvent.click(slot.getByRole("button", { name: "New work in Beta" }));
  // New work happens in BB's own New thread view.
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toCompose", options: { focusPrompt: true } },
  ]);
  slot.lifecycle.unmount();
});

it("draws Recents as a section with a heading like Workstreams, not a card", async () => {
  const slot = await mountWithBands(
    [
      sidebarThread("a", {
        sectionId: "sec_a",
        title: "Older task",
        latestAttentionAt: 100,
      }),
      sidebarThread("b", {
        sectionId: "sec_b",
        title: "Newer task",
        latestAttentionAt: 200,
      }),
    ],
    // Up Next off, so only Recents lists these threads above the workstreams.
    { settings: { showUpNext: false } },
  );
  const recent = await slot.findByRole("region", { name: "Recents" });
  const heading = within(recent).getByRole("heading", { name: "Recents" });
  const workstreams = slot.getByRole("heading", { name: "Workstreams" });
  expect(heading.className).toBe(workstreams.className);
  expect(recent.closest(".ws-pinned, .ws-needs")).toBeNull();
  expect(groupRows(slot, "Recents")).toEqual(["Newer task", "Older task"]);
  expect(
    within(recent).getByRole("button", { name: "Recents options" }),
  ).toBeTruthy();
  slot.lifecycle.unmount();
});

it("folds Recents and Workstreams from their headings, counting Recents while folded", async () => {
  const slot = await mountWithBands(
    [
      sidebarThread("a", { sectionId: "sec_a", title: "Alpha task" }),
      sidebarThread("b", { sectionId: "sec_b", title: "Beta task" }),
    ],
    { settings: { showUpNext: false } },
  );
  const recents = await slot.findByRole("region", { name: "Recents" });
  // Recents sits above the workstreams, a section gap from them.
  expect(recents.style.marginBottom).toBe(
    `${SIDEBAR_GEOMETRY.gaps.betweenSections}px`,
  );
  const recentsFold = within(recents).getByRole("button", {
    name: /^Recents\d*$/,
  });
  expect(recentsFold.getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(recentsFold);
  await waitFor(() =>
    expect(within(recents).queryAllByRole("link")).toEqual([]),
  );
  expect(recentsFold.getAttribute("aria-expanded")).toBe("false");
  expect(recentsFold.textContent).toBe("Recents2");

  const workstreamsFold = within(
    slot.getByRole("heading", { name: "Workstreams" }),
  ).getByRole("button");
  fireEvent.click(workstreamsFold);
  await waitFor(() =>
    expect(slot.queryByRole("region", { name: "Alpha" })).toBeNull(),
  );
  expect(workstreamsFold.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(workstreamsFold);
  expect(await slot.findByRole("region", { name: "Alpha" })).toBeTruthy();
  slot.lifecycle.unmount();
});

it("sorts and groups Recents from its section menu and persists the preference", async () => {
  const slot = await mountWithBands(
    [
      sidebarThread("a", {
        sectionId: "sec_a",
        title: "Zulu task",
        latestAttentionAt: 300,
      }),
      sidebarThread("b", {
        sectionId: "sec_b",
        title: "Alpha task",
        latestAttentionAt: 200,
      }),
    ],
    { settings: { showUpNext: false } },
  );
  const menuButton = await slot.findByRole("button", {
    name: "Recents options",
  });
  fireEvent.pointerDown(menuButton, { button: 0, ctrlKey: false });
  const menu = await screen.findByRole("menu");
  fireEvent.click(
    within(menu).getByRole("menuitemradio", { name: "Title A–Z" }),
  );
  expect(groupRows(slot, "Recents")).toEqual(["Alpha task", "Zulu task"]);
  fireEvent.pointerDown(slot.getByRole("button", { name: "Recents options" }), {
    button: 0,
    ctrlKey: false,
  });
  fireEvent.click(
    within(await screen.findByRole("menu")).getByRole("menuitemcheckbox", {
      name: "Show by workstream",
    }),
  );
  expect(groupRows(slot, "Recents Alpha")).toEqual(["Zulu task"]);
  expect(groupRows(slot, "Recents Beta")).toEqual(["Alpha task"]);
  // A grouped band folds each group from its header, as Archived does.
  const alpha = within(slot.getByRole("region", { name: "Recents Alpha" }));
  fireEvent.click(alpha.getByRole("button", { name: /^Alpha/ }));
  await waitFor(() => expect(alpha.queryByText("Zulu task")).toBeNull());
  expect(groupRows(slot, "Recents Beta")).toEqual(["Alpha task"]);
  expect(
    JSON.parse(window.localStorage.getItem("workstreams:v1:band-options")!)
      .recent,
  ).toEqual({
    sort: "title",
    grouped: true,
  });
  slot.lifecycle.unmount();
});

it("shows more recent threads one group at a time and collapses with Show less", async () => {
  const base = Date.now();
  const threads = Array.from({ length: 8 }, (_, index) =>
    sidebarThread(`r${index + 1}`, {
      sectionId: "sec_a",
      title: `Recent ${index + 1}`,
      latestAttentionAt: base - index * 1_000,
    }),
  );
  const slot = await mountWithBands(threads, {
    settings: { showUpNext: false, recentLimit: 3 },
  });
  const recents = await slot.findByRole("region", { name: "Recents" });
  expect(groupRows(slot, "Recents")).toEqual([
    "Recent 1",
    "Recent 2",
    "Recent 3",
  ]);
  expect(
    within(recents).queryByRole("button", { name: "Show less" }),
  ).toBeNull();

  // First click reveals the next group of 3; 2 remain, and Show less appears.
  const firstMore = within(recents).getByRole("button", {
    name: "Show 3 more",
  });
  fireEvent.click(firstMore);
  expect(groupRows(slot, "Recents")).toEqual([
    "Recent 1",
    "Recent 2",
    "Recent 3",
    "Recent 4",
    "Recent 5",
    "Recent 6",
  ]);
  const secondMore = within(recents).getByRole("button", {
    name: "Show 2 more",
  });
  expect(
    within(recents).getByRole("button", { name: "Show less" }),
  ).toBeTruthy();

  // Revealing the last group removes Show more and hands keyboard focus to Show less.
  secondMore.focus();
  fireEvent.click(secondMore);
  expect(groupRows(slot, "Recents")).toEqual(
    Array.from({ length: 8 }, (_, index) => `Recent ${index + 1}`),
  );
  expect(
    within(recents).queryByRole("button", { name: /Show \d+ more/ }),
  ).toBeNull();
  const showLess = within(recents).getByRole("button", { name: "Show less" });
  expect(document.activeElement).toBe(showLess);

  // Show less returns to the initial group and hands focus back to Show more.
  fireEvent.click(showLess);
  expect(groupRows(slot, "Recents")).toEqual([
    "Recent 1",
    "Recent 2",
    "Recent 3",
  ]);
  expect(
    within(recents).queryByRole("button", { name: "Show less" }),
  ).toBeNull();
  expect(document.activeElement).toBe(
    within(recents).getByRole("button", { name: "Show 3 more" }),
  );
  slot.lifecycle.unmount();
});

it("shows more recent threads while Recents is grouped by workstream", async () => {
  const base = Date.now();
  const threads = [
    sidebarThread("r1", {
      sectionId: "sec_a",
      title: "Alpha 1",
      latestAttentionAt: base - 1_000,
    }),
    sidebarThread("r2", {
      sectionId: "sec_b",
      title: "Beta 1",
      latestAttentionAt: base - 2_000,
    }),
    sidebarThread("r3", {
      sectionId: "sec_a",
      title: "Alpha 2",
      latestAttentionAt: base - 3_000,
    }),
    sidebarThread("r4", {
      sectionId: "sec_b",
      title: "Beta 2",
      latestAttentionAt: base - 4_000,
    }),
    sidebarThread("r5", {
      sectionId: "sec_a",
      title: "Alpha 3",
      latestAttentionAt: base - 5_000,
    }),
  ];
  const slot = await mountWithBands(threads, {
    settings: { showUpNext: false, recentLimit: 2 },
  });
  const menuButton = await slot.findByRole("button", {
    name: "Recents options",
  });
  fireEvent.pointerDown(menuButton, { button: 0, ctrlKey: false });
  fireEvent.click(
    within(await screen.findByRole("menu")).getByRole("menuitemcheckbox", {
      name: "Show by workstream",
    }),
  );

  const recents = slot.getByRole("region", { name: "Recents" });
  expect(groupRows(slot, "Recents Alpha")).toEqual(["Alpha 1"]);
  expect(groupRows(slot, "Recents Beta")).toEqual(["Beta 1"]);

  fireEvent.click(within(recents).getByRole("button", { name: "Show 2 more" }));
  expect(groupRows(slot, "Recents Alpha")).toEqual(["Alpha 1", "Alpha 2"]);
  expect(groupRows(slot, "Recents Beta")).toEqual(["Beta 1", "Beta 2"]);
  expect(
    within(recents).getByRole("button", { name: "Show 1 more" }),
  ).toBeTruthy();

  fireEvent.click(within(recents).getByRole("button", { name: "Show less" }));
  expect(groupRows(slot, "Recents Alpha")).toEqual(["Alpha 1"]);
  expect(groupRows(slot, "Recents Beta")).toEqual(["Beta 1"]);
  slot.lifecycle.unmount();
});

it("shows Up Next and Recents as overlays without removing group rows", async () => {
  const slot = await mountWithBands([
    sidebarThread("ask", {
      sectionId: "sec_a",
      title: "Asking task",
      hasPendingInteraction: true,
      indicator: "waiting-for-input",
      isPinned: true,
      latestAttentionAt: Date.now() - 60_000,
    }),
    ...[1, 2, 3, 4, 5].map((n) =>
      sidebarThread(`other${n}`, {
        sectionId: "sec_b",
        title: `Other ${n}`,
        isPinned: n === 5,
        latestAttentionAt: Date.now() - n * 1_000,
      }),
    ),
    sidebarThread("other5-child", {
      parentThreadId: "other5",
      sectionId: "sec_b",
      title: "Other 5 child",
      latestAttentionAt: Date.now() - 500,
    }),
  ]);
  // Up Next takes the question and the four newest others; Recents orders by
  // activity alone, so it lists the newest five whether or not Up Next does.
  expect(groupRows(slot, "Up Next")).toEqual([
    "Asking task, Needs input",
    "Other 1",
    "Other 2",
    "Other 3",
    "Other 4",
  ]);
  expect(groupRows(slot, "Recents")).toEqual([
    "Other 1",
    "Other 2",
    "Other 3",
    "Other 4",
    "Other 5",
  ]);
  expect(groupRows(slot, "Recents")).not.toContain("Other 5 child");
  expect(
    within(slot.getByRole("region", { name: "Recents" })).queryByRole("img", {
      name: "Pinned",
    }),
  ).toBeNull();
  expect(
    within(slot.getByRole("region", { name: "Up Next" })).queryByRole("img", {
      name: "Pinned",
    }),
  ).toBeNull();
  expect(
    within(slot.getByRole("region", { name: "Alpha" })).getByRole("img", {
      name: "Pinned",
    }),
  ).toBeTruthy();
  const recents = within(slot.getByRole("region", { name: "Recents" }));
  fireEvent.click(recents.getByRole("button", { name: "Show child threads" }));
  expect(groupRows(slot, "Recents")).toEqual([
    "Other 1",
    "Other 2",
    "Other 3",
    "Other 4",
    "Other 5",
    "Other 5 child",
  ]);
  fireEvent.click(recents.getByRole("button", { name: "Hide child threads" }));
  expect(groupRows(slot, "Recents")).toEqual([
    "Other 1",
    "Other 2",
    "Other 3",
    "Other 4",
    "Other 5",
  ]);
  expect(groupRows(slot, "Beta")).toContain("Other 5 child");
  expect(groupRows(slot, "Beta")).toHaveLength(6);
  expect(groupRows(slot, "Alpha")).toEqual(["Asking task, Needs input"]);
  const alpha = within(slot.getByRole("region", { name: "Alpha" }));
  expect(alpha.queryByTitle("1 needs you")).toBeNull();
  expect(alpha.queryByText("1", { selector: "span" })).toBeNull();
  fireEvent.click(alpha.getByRole("button", { name: "Collapse Alpha" }));
  expect(alpha.getByTitle("1 needs you")).toBeTruthy();
  expect(alpha.getAllByText("1", { selector: "span" })).toHaveLength(2);
  fireEvent.click(alpha.getByRole("button", { name: "Expand Alpha" }));
  expect(alpha.queryByTitle("1 needs you")).toBeNull();
  slot.lifecycle.unmount();
});

it("lists an open question in Recents while Up Next holds it", async () => {
  const base = Date.now();
  const slot = await mountWithBands(
    [
      sidebarThread("ask", {
        sectionId: "sec_a",
        title: "Asking task",
        hasPendingInteraction: true,
        indicator: "waiting-for-input",
        latestAttentionAt: base,
      }),
      ...[1, 2, 3].map((n) =>
        sidebarThread(`other${n}`, {
          sectionId: "sec_b",
          title: `Other ${n}`,
          latestAttentionAt: base - n * 1_000,
        }),
      ),
    ],
    { activeThreadId: "ask" },
  );
  // Up Next holds the open thread's row, and Recents lists it by activity too.
  await waitFor(() =>
    expect(groupRows(slot, "Up Next")).toEqual([
      "Asking task, Needs input",
      "Other 1",
      "Other 2",
      "Other 3",
    ]),
  );
  expect(groupRows(slot, "Recents")).toEqual([
    "Asking task, Needs input",
    "Other 1",
    "Other 2",
    "Other 3",
  ]);
  slot.lifecycle.unmount();
});

it("expands and collapses child threads in Recents while grouped by workstream", async () => {
  const base = Date.now();
  const slot = await mountWithBands(
    [
      sidebarThread("parent", {
        sectionId: "sec_a",
        title: "Parent task",
        latestAttentionAt: base - 1_000,
      }),
      sidebarThread("child", {
        parentThreadId: "parent",
        sectionId: "sec_a",
        title: "Child task",
        latestAttentionAt: base - 500,
      }),
    ],
    { settings: { showUpNext: false, rows: "full" } },
  );
  fireEvent.pointerDown(slot.getByRole("button", { name: "Recents options" }), {
    button: 0,
    ctrlKey: false,
  });
  fireEvent.click(
    await screen.findByRole("menuitemcheckbox", {
      name: "Show by workstream",
    }),
  );
  const recentAlpha = within(
    slot.getByRole("region", { name: "Recents Alpha" }),
  );
  expect(groupRows(slot, "Recents Alpha")).toEqual(["Parent task"]);
  const showButton = recentAlpha.getByRole("button", {
    name: "Show child threads",
  });
  expect(showButton.className).toContain("pointer-events-auto");
  fireEvent.click(showButton);
  expect(groupRows(slot, "Recents Alpha")).toEqual([
    "Parent task",
    "Child task",
  ]);
  fireEvent.click(
    recentAlpha.getByRole("button", { name: "Hide child threads" }),
  );
  expect(groupRows(slot, "Recents Alpha")).toEqual(["Parent task"]);
  // Group fold state stays independent of Recents.
  expect(groupRows(slot, "Alpha")).toEqual(["Parent task", "Child task"]);
  slot.lifecycle.unmount();
});

it("collapses a parent's children in its group", async () => {
  const slot = await mount();
  expect(groupRows(slot, "Alpha")).toEqual(["Parent task", "Kid task"]);
  const alpha = within(slot.getByRole("region", { name: "Alpha" }));
  fireEvent.click(alpha.getByRole("button", { name: "Hide child threads" }));
  expect(groupRows(slot, "Alpha")).toEqual(["Parent task"]);
  fireEvent.click(alpha.getByRole("button", { name: "Show child threads" }));
  expect(groupRows(slot, "Alpha")).toEqual(["Parent task", "Kid task"]);
  slot.lifecycle.unmount();
});

it("keeps child disclosures beneath the sticky Up Next card", async () => {
  const slot = await mountWithBands([
    sidebarThread("parent", {
      sectionId: "sec_a",
      title: "Waiting parent",
      hasPendingInteraction: true,
      indicator: "waiting-for-input",
      latestAttentionAt: Date.now() - 2_000,
    }),
    sidebarThread("child", {
      parentThreadId: "parent",
      sectionId: "sec_a",
      title: "Child thread",
      latestAttentionAt: Date.now() - 1_000,
    }),
    sidebarThread("other", {
      sectionId: "sec_b",
      title: "Other task",
      latestAttentionAt: Date.now() - 3_000,
    }),
  ]);
  const band = slot.getByRole("region", { name: "Up Next" });
  const disclosure = within(band).getByRole("button", {
    name: "Show child threads",
  });
  expect(disclosure.className).not.toContain("z-10");
  slot.lifecycle.unmount();
});

it("keeps focus and menus out of a folded group", async () => {
  const slot = await mount(
    [sidebarThread("parent", { sectionId: "sec_a", title: "Parent task" })],
    { settings: { showRecent: false, showUpNext: false } },
  );
  const region = slot.getByRole("region", { name: "Alpha" });
  const header = within(region).getByRole("button", {
    name: /^(Collapse|Expand) Alpha$/,
  });
  const link = within(region).getByRole("link", { name: "Parent task" });
  link.focus();
  fireEvent.click(header);
  expect(within(region).queryAllByRole("link")).toHaveLength(0);
  expect(document.activeElement).toBe(header);

  fireEvent.click(header);
  const snooze = within(region).getByRole("button", {
    name: /^Snooze until/,
  });
  snooze.focus();
  fireEvent.keyDown(snooze, { key: "ArrowDown" });
  expect(slot.getByRole("menu")).toBeTruthy();
  fireEvent.click(header);
  expect(slot.queryByRole("menu")).toBeNull();
  expect(document.activeElement).toBe(header);
  fireEvent.click(header);
  expect(
    within(region).getByRole("link", { name: "Parent task" }),
  ).toBeTruthy();
  slot.lifecycle.unmount();
});

it("persists collapse state per group", async () => {
  const first = await mount(undefined, { settings: { showRecent: false } });
  fireEvent.click(
    within(first.getByRole("region", { name: "Alpha" })).getByRole("button", {
      name: "Collapse Alpha",
    }),
  );
  expect(
    within(first.getByRole("region", { name: "Alpha" })).queryAllByRole("link"),
  ).toHaveLength(0);
  first.lifecycle.unmount();
  const second = await mount(undefined, { settings: { showRecent: false } });
  expect(
    within(second.getByRole("region", { name: "Alpha" })).queryAllByRole(
      "link",
    ),
  ).toHaveLength(0);
  expect(
    second.getByRole("region", { name: "Alpha" }).querySelector(":scope > ul"),
  ).toBeNull();
  second.lifecycle.unmount();
});

it("attaches BB's unified thread context menu to each row", async () => {
  const slot = await mount(undefined, { settings: { showRecent: false } });
  const link = within(slot.getByRole("region", { name: "Alpha" })).getByRole(
    "link",
    {
      name: "Parent task",
    },
  );
  fireEvent.contextMenu(link.closest("li")!);
  expect(await slot.findByRole("menu")).toBeTruthy();
  slot.lifecycle.unmount();
});

it("folds the status slot away only when no row in the group has a mark", async () => {
  const collapsed = (slot: Awaited<ReturnType<typeof mount>>, name: string) => {
    const region = slot.getByRole("region", { name });
    const listCollapsed =
      region.closest(".ws-list")?.hasAttribute("data-group-slot-collapsed") ??
      false;
    return [...region.querySelectorAll(".ws-status-slot")].map(
      (el) => el.hasAttribute("data-collapsed") || listCollapsed,
    );
  };
  const quiet = await mount(
    [
      sidebarThread("a", { sectionId: "sec_a", title: "A" }),
      sidebarThread("b", { sectionId: "sec_a", title: "B" }),
    ],
    { settings: { showRecent: false } },
  );
  await quiet.findByRole("region", { name: "Alpha" });
  expect(collapsed(quiet, "Alpha")).toEqual([true, true]);
  quiet.lifecycle.unmount();
  // Unread alone no longer opens the slot; a slot mark does.
  const unread = await mount(
    [
      sidebarThread("a", { sectionId: "sec_a", title: "A", isUnread: true }),
      sidebarThread("b", { sectionId: "sec_a", title: "B" }),
    ],
    { settings: { showRecent: false } },
  );
  await unread.findByRole("region", { name: "Alpha" });
  expect(collapsed(unread, "Alpha")).toEqual([true, true]);
  unread.lifecycle.unmount();
  const marked = await mount(
    [
      sidebarThread("a", {
        sectionId: "sec_a",
        title: "A",
        hasPendingInteraction: true,
      }),
      sidebarThread("b", { sectionId: "sec_a", title: "B" }),
    ],
    { settings: { showRecent: false } },
  );
  await marked.findByRole("region", { name: "Alpha" });
  expect(collapsed(marked, "Alpha")).toEqual([false, false]);
  marked.lifecycle.unmount();
});

it("keeps thread titles at their default color in workstreams and Up Next", async () => {
  const slot = await mountWithBands();
  for (const [region, name] of [
    ["Alpha", "Parent task"],
    ["Up Next", "Parent task"],
    ["Other", "Loose task"],
  ]) {
    const row = within(slot.getByRole("region", { name: region })).getByRole(
      "link",
      { name },
    );
    expect(
      row?.closest(".ws-row")?.querySelector(".ws-thread-title"),
    ).toBeNull();
  }
  slot.lifecycle.unmount();
});

it("paginates Archived and Snoozed with Show more and Show less using their configured limits", async () => {
  const future = Date.now() + 24 * 60 * 60 * 1000;
  const archivedThreads = [1, 2, 3, 4, 5].map((index) =>
    sidebarThread(`arch-${index}`, {
      title: `Archived ${index}`,
      isArchived: true,
      archivedAt: 1000 - index * 10,
    }),
  );
  const snoozedThreads = [1, 2, 3, 4, 5].map((index) =>
    sidebarThread(`nap-${index}`, {
      title: `Snoozed ${index}`,
    }),
  );
  const slot = await mount([...archivedThreads, ...snoozedThreads], {
    settings: {
      showUpNext: false,
      showRecent: false,
      showArchived: true,
      showSnoozed: true,
      archivedLimit: 2,
      snoozedLimit: 2,
    },
    snoozes: Object.fromEntries(
      snoozedThreads.map((thread, index) => [
        thread.id,
        {
          until: future + index * 60_000,
          attentionAt: 0,
          at: 500,
        },
      ]),
    ),
  });

  // Expand Archived (grouped by default, so open its Other group too):
  // shows 2 rows initially, Show 2 more reveals 4, Show less collapses back to 2.
  fireEvent.click(slot.getByRole("button", { name: /^Archived\d*$/ }));
  const archivedRegion = slot.getByRole("region", { name: "Archived" });
  const archivedMore = await within(archivedRegion).findByRole("button", {
    name: "Show 2 more",
  });
  fireEvent.click(
    within(archivedRegion).getByRole("button", { name: /^Other\d*$/ }),
  );
  expect(within(archivedRegion).getAllByRole("link")).toHaveLength(2);
  fireEvent.click(archivedMore);
  expect(within(archivedRegion).getAllByRole("link")).toHaveLength(4);
  fireEvent.click(
    within(archivedRegion).getByRole("button", { name: "Show less" }),
  );
  expect(within(archivedRegion).getAllByRole("link")).toHaveLength(2);

  // Expand Snoozed: shows 2 rows initially, Show 2 more reveals 4, Show less collapses back to 2.
  fireEvent.click(slot.getByRole("button", { name: /^Snoozed\d*$/ }));
  const snoozedRegion = slot.getByRole("region", { name: "Snoozed" });
  const snoozedMore = await within(snoozedRegion).findByRole("button", {
    name: "Show 2 more",
  });
  expect(within(snoozedRegion).getAllByRole("link")).toHaveLength(2);
  fireEvent.click(snoozedMore);
  expect(within(snoozedRegion).getAllByRole("link")).toHaveLength(4);
  fireEvent.click(
    within(snoozedRegion).getByRole("button", { name: "Show less" }),
  );
  expect(within(snoozedRegion).getAllByRole("link")).toHaveLength(2);
  slot.lifecycle.unmount();
});
