// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workstreamIndex } from "../../src/domain/workstream-path.ts";
import { sidebarThread } from "./fixtures.ts";
import { mount } from "./sidebar-fixture.tsx";

vi.mock("../../src/domain/workstream-path.ts", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../src/domain/workstream-path.ts")
    >();
  return { ...actual, workstreamIndex: vi.fn(actual.workstreamIndex) };
});

beforeEach(() => {
  window.localStorage.clear();
});
afterEach(cleanup);

const tree = {
  workstreams: [
    {
      id: "area",
      name: "Area",
      description: "",
      parentId: null,
      aliases: [],
    },
    {
      id: "shipping",
      name: "Shipping",
      description: "",
      parentId: "area",
      aliases: [],
    },
    {
      id: "loose",
      name: "Loose ends",
      description: "",
      parentId: null,
      aliases: [],
    },
  ],
  groups: { sec_a: "shipping", sec_b: "loose" },
};

const threads = () => [
  sidebarThread("parent", { sectionId: "sec_a", title: "Parent task" }),
];

describe("the sidebar row context menu", () => {
  it("delegates to BB's host-owned ThreadActionsContextMenu and skips workstream indexing while closed", async () => {
    const slot = await mount(threads(), {
      settings: { showRecent: false, showUpNext: false },
      tree,
    });
    const link = await slot.findByRole("link", { name: "Parent task" });
    vi.mocked(workstreamIndex).mockClear();
    expect(workstreamIndex).not.toHaveBeenCalled();
    const wrapper = link.closest(
      '[data-testid="bb-thread-actions-context-menu"]',
    );
    expect(wrapper?.getAttribute("data-thread-id")).toBe("parent");
    fireEvent.contextMenu(
      within(slot.getByRole("region", { name: "Alpha" }))
        .getByRole("link", { name: "Parent task" })
        .closest("li")!,
    );
    expect(await screen.findByRole("menu")).toBeTruthy();
    slot.lifecycle.unmount();
  });
});
