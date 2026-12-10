// @vitest-environment jsdom
import { makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TrackedPullRequest } from "../../src/domain/pullRequests.ts";
import { check, link, trackedPullRequest } from "./pull-request-fixtures.ts";
import { usePrefs } from "../../src/app/prefs.ts";
import { Row } from "../../src/app/sidebar/Row.tsx";
import { sidebarThread } from "./fixtures.ts";
import { mount as mountSidebar } from "./sidebar-fixture.tsx";

afterEach(cleanup);

function LiveRow(props: Parameters<typeof Row>[0]) {
  usePrefs();
  return <Row {...props} />;
}

async function mount(indicator: "none" | "runtime" = "none") {
  return mountThread({ indicator });
}

async function mountThread(overrides: Parameters<typeof sidebarThread>[1]) {
  const thread = sidebarThread("parent", {
    title: "Parent task",
    isPinned: true,
    isUnread: true,
    ...overrides,
  });
  const props = {
    thread,
    active: false,
    depth: 0,
    context: "Alpha",
    onNavigate: vi.fn(),
    disclosure: { expanded: true, toggle: vi.fn() },
  };
  const slot = renderSlot({ component: LiveRow }, props, {
    sidebarThreads: {
      status: "ready",
      threads: [thread],
      sections: [],
      projects: [],
    },
    rpc: {
      prefs: () => ({
        prefs: {
          sidebar: { timestamps: "hover" },
          threads: {},
          newWork: {},
          organize: {},
          advanced: {},
        },
      }),
      spinner: () => ({
        spinner: { shape: "spokes", primary: "subtle", secondary: "auto" },
      }),
    },
  });
  await waitFor(() =>
    expect(
      slot.container
        .querySelector("[data-timestamp]")
        ?.getAttribute("data-timestamp"),
    ).toBe("hover"),
  );
  return { slot, props };
}

it("wires the presented row to native shortcuts, split navigation, disclosure, and Archive", async () => {
  const { slot, props } = await mount();
  const link = slot.getByRole("link", { name: "Parent task" });
  expect(link.getAttribute("href")).toBe("/projects/proj_1/threads/parent");
  expect(link.getAttribute("data-sidebar-thread-id")).toBe("parent");
  expect(link.getAttribute("data-sidebar-thread-shortcut-target")).toBe("");
  expect(slot.getByRole("img", { name: "Pinned" })).toBeTruthy();
  // Unread alone draws no slot mark and no inline dot.
  expect(slot.container.querySelector(".ws-status-slot .ws-mark")).toBeNull();
  expect(slot.container.querySelector(".ws-unread-inline")).toBeNull();
  expect(
    slot.container.querySelector(
      '.ws-row-details > [data-thread-row-metadata="parent"]',
    ),
  ).not.toBeNull();
  fireEvent.click(link, { metaKey: true });
  expect(slot.inspection.navigateCalls.at(-1)).toMatchObject({
    method: "toThread",
    threadId: "parent",
    options: { split: true },
  });
  expect(props.onNavigate).toHaveBeenCalledOnce();
  fireEvent.click(slot.getByRole("button", { name: "Hide child threads" }));
  expect(props.disclosure.toggle).toHaveBeenCalledOnce();
  fireEvent.click(slot.getByRole("button", { name: "Archive" }));
  expect(slot.inspection.experimental_threadRequestCalls.at(-1)).toMatchObject({
    method: "requestArchive",
    threadIds: ["parent"],
  });
  expect(props.onNavigate).toHaveBeenCalledOnce();
  await slot.behavior.emitRealtime("prefs", {
    prefs: { sidebar: { timestamps: "hide" } },
  });
  expect(slot.container.querySelector("[data-timestamp]")).toBeNull();
  expect(slot.getByText("Alpha")).toBeTruthy();
  slot.rerender(<LiveRow {...props} placement="recent" />);
  expect(slot.queryByRole("img", { name: "Pinned" })).toBeNull();
  expect(slot.container.querySelector(".ws-status-slot .ws-mark")).toBeNull();
});

it("opens a thread when its metadata is clicked", async () => {
  const { slot, props } = await mount();
  fireEvent.click(slot.container.querySelector("[data-thread-row-metadata]")!);
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "parent", options: { split: false } },
  ]);
  expect(props.onNavigate).toHaveBeenCalledOnce();
});

it("uses BB's thread requests, pin mutation, and unified context menu on sidebar rows", async () => {
  const thread = sidebarThread("t1", {
    title: "Original title",
    sectionId: "sec_a",
    isUnread: true,
  });
  const error = new Error("The thread could not be pinned");
  const slot = await mountSidebar([thread], {
    sdk: {
      threads: {
        pin: async () => {
          throw error;
        },
      },
    },
  });
  const region = slot.getByRole("region", { name: "Alpha" });
  const link = within(region).getByRole("link", { name: thread.displayTitle });
  const row = link.closest(".group\\/row") as HTMLElement;
  // Right-click opens BB's host-owned thread actions context menu.
  expect(
    link
      .closest('[data-testid="bb-thread-actions-context-menu"]')
      ?.getAttribute("data-thread-id"),
  ).toBe(thread.id);
  fireEvent.click(within(row).getByRole("button", { name: "Archive" }));
  expect(slot.inspection.experimental_threadRequestCalls).toEqual([
    { method: "requestArchive", threadIds: [thread.id] },
  ]);
  fireEvent.click(within(row).getByRole("button", { name: "Pin" }));
  await waitFor(() =>
    expect(slot.inspection.experimental_errorToasts).toContainEqual(
      expect.objectContaining({ fallbackMessage: "Failed to pin thread." }),
    ),
  );
  expect(slot.inspection.sdkCalls).toContainEqual({
    method: "threads.pin",
    args: [{ threadId: thread.id }],
  });
});

it("keeps the failure mark on a read thread whose last turn failed", async () => {
  // BB reports the error as a row indicator only while unread; the thread's
  // own status carries it afterwards.
  const { slot } = await mountThread({ isUnread: false, status: "error" });
  const link = slot.getByRole("link", { name: "Parent task, Failed" });
  expect(link).toBeTruthy();
  const mark = slot.getByRole("img", { name: "Failed" });
  expect(mark.className).toContain("ws-failed");
  expect(slot.container.querySelector(".ws-unread-inline")).toBeNull();
});

it("uses the default working indicator and follows live spinner preferences", async () => {
  const { slot } = await mount("runtime");
  const mark = () => slot.getByRole("img", { name: "Working" });
  await waitFor(() => expect(mark().className).toContain("ws-spin-spokes"));
  await slot.behavior.emitRealtime("spinner", {
    spinner: { shape: "orbit", primary: "green", secondary: "none" },
  });
  expect(mark().className).toContain("ws-spin-orbit");
  expect(mark().style.getPropertyValue("--ws-spin-track")).toBe("transparent");
  await slot.behavior.emitRealtime("spinner", {
    spinner: { shape: "dots", primary: "#ff0000", secondary: "auto" },
  });
  expect(mark().className).toContain("ws-spin-dots");
  expect(mark().style.getPropertyValue("--ws-spin-primary")).toBe("#ff0000");
});

describe("a row's tracked pull request", () => {
  async function mountLinked(
    items: TrackedPullRequest[],
    sidebar: Record<string, unknown> = {},
  ) {
    const thread = sidebarThread("t1", { title: "Harbor work" });
    const slot = renderSlot(
      { component: LiveRow },
      { thread, active: false, depth: 0, onNavigate: vi.fn() },
      {
        sidebarThreads: {
          status: "ready",
          threads: [thread],
          sections: [],
          projects: [],
        },
        rpc: {
          prefs: () => ({
            prefs: {
              sidebar: { timestamps: "hide", ...sidebar },
              threads: {},
              newWork: {},
              organize: {},
              advanced: {},
            },
          }),
          spinner: () => ({
            spinner: { shape: "spokes", primary: "subtle", secondary: "auto" },
          }),
          pullRequests: () => ({ items }),
        } as never,
      },
    );
    await waitFor(() =>
      expect(slot.inspection.rpcCalls.map(({ method }) => method)).toEqual(
        expect.arrayContaining(["prefs", "pullRequests"]),
      ),
    );
    return slot;
  }
  const linked = (overrides: Partial<TrackedPullRequest>) =>
    trackedPullRequest({ links: [link("t1")], ...overrides });

  it("shows the pull request's glyph and number as a clickable button in place of BB's row metadata", async () => {
    const slot = await mountLinked([
      linked({
        id: "pr_46",
        number: 46,
        title: "Add graceful drain timeout",
        repository: "acme/runtime-api",
        status: "ready",
        reason: "Ready to merge",
        checks: [check("build", "passed")],
        reviewDecision: "APPROVED",
      }),
    ]);
    const badge = await slot.findByRole("button", {
      name: "Pull request 46, Ready",
    });
    expect(badge.textContent).toBe("#46");
    expect(badge.dataset.tone).toBe("ready");
    expect(
      slot.container.querySelector("[data-thread-row-metadata]"),
    ).toBeNull();

    // Focusing the PR badge opens the floating details popover.
    fireEvent.focus(badge);
    const popover = await screen.findByRole("tooltip");
    expect(badge.getAttribute("aria-describedby")).toBe(popover.id);
    expect(popover.textContent).toContain("Add graceful drain timeout");
    expect(popover.textContent).toContain("runtime-api");
    expect(popover.textContent).toContain("#46");
    expect(popover.textContent).toContain("Ready to merge");
    expect(popover.textContent?.match(/Ready to merge/g)).toHaveLength(1);
    expect(popover.textContent).toContain("1 passed");
    expect(popover.textContent).toContain("Approved");
    fireEvent.blur(badge);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());

    // Clicking the PR badge opens the GitHub URL without navigating to the thread.
    fireEvent.click(badge);
    expect(slot.inspection.navigateCalls).toEqual([
      {
        method: "openUrl",
        url: "https://github.example/acme/runtime-api/pull/46",
      },
    ]);
  });

  it("shows the most urgent of several and how many more", async () => {
    const slot = await mountLinked([
      linked({ number: 40, status: "waiting" }),
      linked({
        number: 41,
        status: "failing",
        checks: [check("test", "failed")],
      }),
      linked({ number: 42, status: "merged" }),
    ]);
    const badge = await slot.findByRole("button", {
      name: "Pull request 41, 1 failing, and 2 more",
    });
    expect(badge.textContent).toBe("#41+2");
    expect(badge.dataset.tone).toBe("failing");
  });

  it("puts a re-review the viewer owes first, in the attention tone", async () => {
    const slot = await mountLinked([
      linked({ number: 50, status: "ready" }),
      linked({
        number: 51,
        viewerLogin: "reviewer",
        author: "octo",
        reviewRequests: ["reviewer"],
      }),
    ]);
    const badge = await slot.findByRole("button", {
      name: "Pull request 51, Re-review, and 1 more",
    });
    expect(badge.dataset.tone).toBe("attention");
  });

  it("drops a merged pull request from the badge an hour after it ended", async () => {
    const slot = await mountLinked([
      linked({
        number: 70,
        status: "merged",
        expiresAt: Date.now() - 60_000,
        links: [link("t1", { position: 0 })],
      }),
      linked({
        number: 71,
        status: "closed",
        expiresAt: Date.now() + 30 * 60_000,
        links: [link("t1", { position: 1 })],
      }),
    ]);
    const badge = await slot.findByRole("button", {
      name: "Pull request 71, Closed",
    });
    expect(badge.textContent).toBe("#71");
  });

  it("falls back to BB's row metadata once every pull request has left", async () => {
    const slot = await mountLinked([
      linked({ number: 72, status: "merged", expiresAt: Date.now() - 1 }),
    ]);
    await waitFor(() =>
      expect(
        slot.container.querySelector("[data-thread-row-metadata]"),
      ).not.toBeNull(),
    );
    expect(slot.queryByRole("button", { name: /Pull request/ })).toBeNull();
  });

  it("keeps BB's row metadata for a thread without one", async () => {
    const slot = await mountLinked([
      trackedPullRequest({ number: 60, links: [link("other")] }),
    ]);
    expect(
      slot.container.querySelector("[data-thread-row-metadata]"),
    ).not.toBeNull();
    expect(slot.queryByRole("button", { name: /Pull request/ })).toBeNull();
  });

  it("keeps BB's row metadata while Sidebar hides pull requests", async () => {
    const slot = await mountLinked([linked({ number: 46, status: "ready" })], {
      showPullRequests: false,
    });
    await waitFor(() =>
      expect(
        slot.container.querySelector("[data-thread-row-metadata]"),
      ).not.toBeNull(),
    );
    expect(slot.queryByRole("button", { name: /Pull request/ })).toBeNull();
  });
});

describe("Multi-line row layout", () => {
  it("renders the two-tone Owner › Area workstream inline to the right of the title and places PR status and hover actions on the bottom right row", async () => {
    const thread = sidebarThread("t_over", {
      title: "Fix connection pool leak",
      isUnread: true,
    });
    const pr = trackedPullRequest({
      id: "pr_46",
      number: 46,
      status: "ready",
      links: [link("t_over")],
    });
    const slot = renderSlot(
      { component: LiveRow },
      {
        thread,
        depth: 0,
        active: false,
        placement: "up-next",
        multiline: true,
        subtitle: "Approve the 30s drain timeout before tagging 2.4",
        workstream: {
          name: "Platform Runtime › Builds",
          color: { hue: 48, level: 0 },
          prefixColor: { hue: 48, level: 0 },
        },
        onNavigate: vi.fn(),
      },
      {
        sidebarThreads: {
          status: "ready",
          threads: [thread],
          sections: [],
          projects: [],
        },
        rpc: {
          prefs: () => ({
            prefs: {
              sidebar: { timestamps: "show", showPullRequests: true },
              threads: {},
              newWork: {},
              organize: {},
              advanced: {},
            },
          }),
          spinner: () => ({
            spinner: { shape: "spokes", primary: "subtle", secondary: "auto" },
          }),
          pullRequests: () => ({ items: [pr] }),
        } as never,
      },
    );
    const row = slot.container.querySelector(".ws-row")!;
    const titleLine = row.querySelector(".ws-row-title-line")!;
    const workstreamLabel = titleLine.querySelector(".ws-row-workstream")!;
    expect(workstreamLabel).not.toBeNull();
    expect(workstreamLabel.textContent).toContain("Platform Runtime ›");
    expect(workstreamLabel.textContent).toContain("Builds");
    // No separate eyebrow row above the title line.
    expect(row.querySelector(".ws-row-eyebrow")).toBeNull();
    // PR badge and floating hover actions both live on the bottom row.
    const bottomRow = row.querySelector(".ws-row-sub-row")!;
    await waitFor(() =>
      expect(bottomRow.querySelector("[data-pr-badge]")).not.toBeNull(),
    );
    expect(titleLine.querySelector("[data-pr-badge]")).toBeNull();
    expect(bottomRow.querySelector(".ws-row-floating-actions")).not.toBeNull();
    expect(titleLine.querySelector(".ws-row-floating-actions")).toBeNull();
    // Up Next description wraps up to 2 lines.
    expect(bottomRow.querySelector(".ws-row-sub")?.className).toContain(
      "ws-upnext-clamp",
    );

    // Unfiled overlay thread omits the inline workstream label.
    slot.rerender(
      <LiveRow
        thread={thread}
        depth={0}
        active={false}
        placement="pinned"
        multiline
        subtitle="Added migration notes"
        onNavigate={vi.fn()}
      />,
    );
    expect(row.querySelector(".ws-row-workstream")).toBeNull();
    // Pinned description truncates to a single line and keeps the PR badge on line 2.
    expect(row.querySelector(".ws-row-sub")?.className).toContain("truncate");
    expect(row.querySelector(".ws-row-sub")?.className).not.toContain(
      "ws-upnext-clamp",
    );
    expect(bottomRow.querySelector("[data-pr-badge]")).not.toBeNull();
    expect(titleLine.querySelector("[data-pr-badge]")).toBeNull();
  });
});
