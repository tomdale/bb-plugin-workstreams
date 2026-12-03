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
import { afterEach, expect, it, vi } from "vitest";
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
