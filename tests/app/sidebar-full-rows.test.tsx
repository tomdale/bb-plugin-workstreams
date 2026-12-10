// @vitest-environment jsdom
import { cleanup, fireEvent, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { section, sidebarThread } from "./fixtures.ts";
import { mountWithBands } from "./sidebar-fixture.tsx";

beforeEach(() => {
  window.localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const sections = [section("sec_a", "Alpha")];
// Every row also carries its recap as a hidden description.
const shown = { ignore: "[hidden]" };

async function mountRows(rows: "compact" | "full") {
  const at = Date.now();
  const stored = { title: null, revision: at, at, model: "m" };
  const slot = await mountWithBands(
    [
      sidebarThread("done", {
        sectionId: "sec_a",
        title: "Done task",
        latestAttentionAt: at,
      }),
      sidebarThread("asks", {
        sectionId: "sec_a",
        title: "Asking task",
        latestAttentionAt: at,
      }),
      sidebarThread("fresh", { sectionId: "sec_a", title: "Fresh task" }),
    ],
    {
      sections,
      settings: { rows },
      analysis: {
        done: {
          ...stored,
          recap: "Shipped the checkout",
          state: "complete",
          ask: null,
        },
        asks: {
          ...stored,
          recap: "Asked.",
          state: "needs-input",
          ask: "Which region?",
        },
      },
    },
  );
  return { slot, group: await slot.findByRole("region", { name: "Alpha" }) };
}

it("adds a description line in Full mode and keeps consistent row height when detail is empty", async () => {
  const { slot, group } = await mountRows("full");
  expect(within(group).getByText("Shipped the checkout", shown)).toBeTruthy();
  expect(within(group).getByText("Which region?", shown)).toBeTruthy();
  // The title line keeps one locked height whether or not the row's age shows,
  // so an age revealed on hover does not move the rows below.
  const askingRow = group
    .querySelector('[data-sidebar-thread-id="asks"]')!
    .closest(".ws-row")!;
  expect(askingRow.querySelector(".ws-row-title-line")?.className).toMatch(
    /(^|\s)h-\[19px\](\s|$)/,
  );
  // Workstream group rows omit the redundant inline workstream label.
  expect(askingRow.querySelector(".ws-row-workstream")).toBeNull();
  // Even a fresh thread with no detail stays multi-line in Full mode so rows
  // never collapse and jump when analysis clears.
  const fresh = group
    .querySelector('[data-sidebar-thread-id="fresh"]')!
    .closest(".ws-row")!;
  expect(fresh.hasAttribute("data-multiline")).toBe(true);
  expect(fresh.querySelector(".ws-row-sub")).not.toBeNull();
  slot.lifecycle.unmount();
});

it("keeps workstream rows to one line when rows are Compact", async () => {
  const { slot, group } = await mountRows("compact");
  expect(within(group).queryByText("Shipped the checkout", shown)).toBeNull();
  expect(within(group).queryByText("Which region?", shown)).toBeNull();
  slot.lifecycle.unmount();
});

it("names a mentioned thread by its title instead of its id", async () => {
  const at = Date.now();
  const slot = await mountWithBands(
    [
      sidebarThread("asks", {
        sectionId: "sec_a",
        title: "Asking task",
        latestAttentionAt: at,
      }),
      sidebarThread("thr_other", { sectionId: "sec_a", title: "Other task" }),
    ],
    {
      sections,
      settings: { rows: "full" },
      analysis: {
        asks: {
          title: null,
          revision: at,
          at,
          model: "m",
          recap: "@thread:thr_other owns the fix; @thread:thr_gone is done",
          state: "complete",
          ask: null,
        },
      },
    },
  );
  const group = await slot.findByRole("region", { name: "Alpha" });
  const row = group
    .querySelector('[data-sidebar-thread-id="asks"]')!
    .closest(".ws-row")!;
  const line = row.querySelector(".ws-row-sub")!;
  expect(line.textContent).toBe("Other task owns the fix;  is done");
  // A thread the sidebar doesn't hold has no title; CSS names it instead.
  const mentions = line.querySelectorAll(".ws-row-mention");
  expect(mentions).toHaveLength(2);
  expect(mentions[1]!.childNodes).toHaveLength(0);
  expect(row.textContent).not.toContain("@thread:");
  slot.lifecycle.unmount();
});

it("keeps archived rows single-line in Full mode", async () => {
  const at = Date.now();
  const slot = await mountWithBands(
    [
      sidebarThread("live", {
        sectionId: "sec_a",
        title: "Live task",
        latestAttentionAt: at,
      }),
      sidebarThread("arch", {
        sectionId: "sec_a",
        title: "Archived task",
        isArchived: true,
        archivedAt: at,
        latestAttentionAt: at,
      }),
      sidebarThread("arch-err", {
        sectionId: "sec_a",
        title: "Failed archived task",
        status: "error",
        isArchived: true,
        archivedAt: at - 10,
        latestAttentionAt: at - 10,
      }),
    ],
    {
      sections,
      settings: { rows: "full", showArchived: true },
      archived: {
        status: "ready",
        hasNextPage: false,
        isFetchingNextPage: false,
        isFetchNextPageError: false,
        fetchNextPage: async () => undefined,
      },
    },
  );
  const group = await slot.findByRole("region", { name: "Alpha" });
  const liveRow = group
    .querySelector('[data-sidebar-thread-id="live"]')!
    .closest(".ws-row")!;
  expect(liveRow.hasAttribute("data-multiline")).toBe(true);

  fireEvent.click(slot.getByRole("button", { name: /^Archived\d*$/ }));
  const archivedRegion = slot.getByRole("region", { name: "Archived" });
  fireEvent.click(
    within(archivedRegion).getByRole("button", { name: /^Alpha/ }),
  );
  for (const id of ["arch", "arch-err"]) {
    const row = archivedRegion
      .querySelector(`[data-sidebar-thread-id="${id}"]`)!
      .closest(".ws-row")!;
    expect(row.hasAttribute("data-multiline")).toBe(false);
    expect(row.querySelector(".ws-row-sub")).toBeNull();
    expect(row.className).toMatch(/(^|\s)h-6(\s|$)/);
  }
  slot.lifecycle.unmount();
});
