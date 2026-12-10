// @vitest-environment jsdom
import { cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { section, sidebarThread } from "./fixtures.ts";
import { dragGuardRemoved, mount } from "./sidebar-fixture.tsx";

beforeEach(() => {
  window.localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** One thread in Alpha and one in Beta, so both keep their headers. */
const threads = () => [
  sidebarThread("a1", {
    sectionId: "sec_a",
    title: "Alpha task",
    latestAttentionAt: Date.now(),
  }),
  sidebarThread("b1", {
    sectionId: "sec_b",
    title: "Beta task",
    latestAttentionAt: Date.now() - 1_000,
  }),
];

/**
 * Drags a workstream's header from one row's center to another's, laid out
 * as `layoutGroups` does (row 0 centers at 14px, row 1 at 42px).
 */
const dragHeader = (
  slot: Awaited<ReturnType<typeof mount>>,
  name: string,
  fromY: number,
  toY: number,
) => {
  const header = slot
    .getByRole("region", { name })
    .querySelector(".group\\/row")!;
  fireEvent.mouseDown(header, { button: 0, clientX: 10, clientY: fromY });
  fireEvent.mouseMove(document, { clientX: 10, clientY: fromY + 10 });
  fireEvent.mouseMove(document, { clientX: 10, clientY: toY });
  fireEvent.mouseUp(document, { clientX: 10, clientY: toY });
};

/**
 * jsdom has no layout. Lays the workstream groups out 28px apart in document
 * order, 200px wide, and gives every element containing them their union.
 */
function layoutGroups(): () => void {
  const original = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const groups = [
      ...document.querySelectorAll('section[data-flip-key^="group:"]'),
    ];
    const inside = groups.filter(
      (group) => this === group || this.contains(group),
    );
    if (!inside.length) return new DOMRect(0, 0, 0, 0);
    const first = groups.indexOf(inside[0]!);
    const last = groups.indexOf(inside.at(-1)!);
    return new DOMRect(0, first * 28, 200, (last - first + 1) * 28);
  };
  return () => {
    Element.prototype.getBoundingClientRect = original;
  };
}

describe("workstream headers", () => {
  it("reorders workstreams by dragging a header in manual order", async () => {
    const restore = layoutGroups();
    try {
      const slot = await mount(threads(), {
        settings: {
          showRecent: false,
          showUpNext: false,
          groupSort: "manual",
        },
      });
      await slot.findByRole("region", { name: "Alpha" });
      dragHeader(slot, "Alpha", 14, 42);
      await waitFor(() =>
        expect(
          slot.inspection.rpcCalls.find((c) => c.method === "reorder")?.input,
        ).toEqual({
          kind: "workstreams",
          ids: ["sec_b", "sec_a", "sec_z"],
        }),
      );
      await dragGuardRemoved();
      slot.lifecycle.unmount();
    } finally {
      restore();
    }
  });

  it("does not store a dragged order the name sort would hide", async () => {
    const restore = layoutGroups();
    try {
      const slot = await mount(threads(), {
        settings: { showRecent: false, showUpNext: false },
      });
      await slot.findByRole("region", { name: "Alpha" });
      dragHeader(slot, "Alpha", 14, 42);
      expect(slot.inspection.rpcCalls.some((c) => c.method === "reorder")).toBe(
        false,
      );
      expect(
        slot.getAllByRole("region").map((r) => r.getAttribute("aria-label")),
      ).toEqual(["Alpha", "Beta"]);
      await dragGuardRemoved();
      slot.lifecycle.unmount();
    } finally {
      restore();
    }
  });

  it("folds a workstream only from the chevron beside its name", async () => {
    const slot = await mount(threads(), {
      settings: { showRecent: false, showUpNext: false },
    });
    const alpha = within(await slot.findByRole("region", { name: "Alpha" }));
    // The row is the workstream's drag handle, so a press on the name is
    // not a fold.
    fireEvent.click(alpha.getByText("Alpha"));
    expect(alpha.getByRole("link", { name: "Alpha task" })).toBeTruthy();
    fireEvent.click(alpha.getByRole("button", { name: "Collapse Alpha" }));
    expect(alpha.queryAllByRole("link")).toHaveLength(0);
    expect(
      alpha
        .getByRole("button", { name: "Expand Alpha" })
        .getAttribute("aria-expanded"),
    ).toBe("false");
    slot.lifecycle.unmount();
  });

  it("expands or collapses all top-level sibling workstreams when holding Shift", async () => {
    const slot = await mount(
      [
        ...threads(),
        sidebarThread("z1", {
          sectionId: "sec_z",
          title: "Zeta task",
          latestAttentionAt: Date.now() - 2_000,
        }),
        sidebarThread("o1", {
          title: "Other task",
          latestAttentionAt: Date.now() - 3_000,
        }),
      ],
      {
        settings: { showRecent: false, showUpNext: false },
      },
    );
    const region = (name: string) => within(slot.getByRole("region", { name }));
    await slot.findByRole("region", { name: "Alpha" });

    // Collapse Beta individually so siblings are in a mixed state.
    fireEvent.click(
      region("Beta").getByRole("button", { name: "Collapse Beta" }),
    );
    expect(region("Beta").queryAllByRole("link")).toHaveLength(0);

    // Shift-clicking an expanded sibling (Alpha) collapses every sibling, including Other.
    fireEvent.click(
      region("Alpha").getByRole("button", { name: "Collapse Alpha" }),
      { shiftKey: true },
    );
    for (const name of ["Alpha", "Beta", "Zeta", "Other"]) {
      expect(region(name).queryAllByRole("link")).toHaveLength(0);
      expect(
        region(name)
          .getByRole("button", { name: `Expand ${name}` })
          .getAttribute("aria-expanded"),
      ).toBe("false");
    }

    // Re-open Zeta individually, then Shift-click a collapsed sibling (Other) to expand all.
    fireEvent.click(
      region("Zeta").getByRole("button", { name: "Expand Zeta" }),
    );
    fireEvent.click(
      region("Other").getByRole("button", { name: "Expand Other" }),
      { shiftKey: true },
    );
    for (const name of ["Alpha", "Beta", "Zeta", "Other"]) {
      expect(region(name).getAllByRole("link")).toHaveLength(1);
      expect(
        region(name)
          .getByRole("button", { name: `Collapse ${name}` })
          .getAttribute("aria-expanded"),
      ).toBe("true");
    }
    slot.lifecycle.unmount();
  });

  it("scopes Shift-click to the focused tier, lower tier, and Dormant band independently", async () => {
    const slot = await mount(
      [
        sidebarThread("a1", { sectionId: "sec_a", title: "Alpha task" }),
        sidebarThread("b1", { sectionId: "sec_b", title: "Beta task" }),
        sidebarThread("c1", { sectionId: "sec_c", title: "Gamma task" }),
        sidebarThread("d1", { sectionId: "sec_d", title: "Delta task" }),
        sidebarThread("e1", {
          sectionId: "sec_e",
          title: "Epsilon quiet task",
          latestAttentionAt: Date.now() - 60 * 24 * 3_600_000,
        }),
        sidebarThread("f1", {
          sectionId: "sec_f",
          title: "Foxtrot quiet task",
          latestAttentionAt: Date.now() - 60 * 24 * 3_600_000,
        }),
        sidebarThread("o1", { title: "Other task" }),
      ],
      {
        sections: [
          section("sec_a", "Alpha"),
          section("sec_b", "Beta"),
          section("sec_c", "Gamma"),
          section("sec_d", "Delta"),
          section("sec_e", "Epsilon"),
          section("sec_f", "Foxtrot"),
        ],
        order: {
          workstreams: ["sec_a", "sec_b", "sec_c", "sec_d", "sec_e", "sec_f"],
          threads: {},
          focused: ["sec_a", "sec_b"],
        },
        settings: { showRecent: false, showUpNext: false },
      },
    );
    const region = (name: string) => within(slot.getByRole("region", { name }));
    await slot.findByRole("region", { name: "Alpha" });

    // Reveal the lower tier (Gamma, Delta, Other) and Dormant (Epsilon, Foxtrot).
    fireEvent.click(
      slot.getByRole("button", { name: /Show other workstreams/ }),
    );
    await slot.findByRole("region", { name: "Gamma" });

    // Lower-tier groups start collapsed; Shift-clicking Gamma expands Gamma, Delta, and Other.
    fireEvent.click(
      region("Gamma").getByRole("button", { name: "Expand Gamma" }),
      { shiftKey: true },
    );
    for (const name of ["Gamma", "Delta", "Other"]) {
      expect(region(name).getAllByRole("link")).toHaveLength(1);
    }

    // Shift-clicking focused Alpha collapses Alpha and Beta, leaving lower-tier groups open.
    fireEvent.click(
      region("Alpha").getByRole("button", { name: "Collapse Alpha" }),
      { shiftKey: true },
    );
    expect(region("Alpha").queryAllByRole("link")).toHaveLength(0);
    expect(region("Beta").queryAllByRole("link")).toHaveLength(0);
    for (const name of ["Gamma", "Delta", "Other"]) {
      expect(region(name).getAllByRole("link")).toHaveLength(1);
    }

    // Shift-clicking lower-tier Delta collapses Gamma, Delta, and Other together.
    fireEvent.click(
      region("Delta").getByRole("button", { name: "Collapse Delta" }),
      { shiftKey: true },
    );
    for (const name of ["Gamma", "Delta", "Other"]) {
      expect(region(name).queryAllByRole("link")).toHaveLength(0);
    }

    // Open Dormant band: Epsilon and Foxtrot start collapsed.
    fireEvent.click(slot.getByRole("button", { name: /^Dormant/ }));
    await slot.findByRole("region", { name: "Epsilon" });
    expect(region("Epsilon").queryAllByRole("link")).toHaveLength(0);
    expect(region("Foxtrot").queryAllByRole("link")).toHaveLength(0);
    fireEvent.click(
      region("Epsilon").getByRole("button", { name: "Expand Epsilon" }),
      { shiftKey: true },
    );
    expect(region("Epsilon").getAllByRole("link")).toHaveLength(1);
    expect(region("Foxtrot").getAllByRole("link")).toHaveLength(1);
    expect(
      region("Epsilon")
        .getByRole("button", { name: "Collapse Epsilon" })
        .getAttribute("aria-expanded"),
    ).toBe("true");
    expect(
      region("Foxtrot")
        .getByRole("button", { name: "Collapse Foxtrot" })
        .getAttribute("aria-expanded"),
    ).toBe("true");
    // Focused Alpha remains collapsed.
    expect(
      region("Alpha")
        .getByRole("button", { name: "Expand Alpha" })
        .getAttribute("aria-expanded"),
    ).toBe("false");

    slot.lifecycle.unmount();
  });

  it("expands or collapses all workstream groups in a grouped band when holding Shift", async () => {
    window.localStorage.setItem(
      "workstreams:v1:band-options",
      JSON.stringify({ recent: { sort: "activity", grouped: true } }),
    );
    const slot = await mount(threads(), {
      settings: { showRecent: true, showUpNext: false },
    });
    const recentAlpha = await slot.findByRole("region", {
      name: "Recents Alpha",
    });
    const recentBeta = slot.getByRole("region", { name: "Recents Beta" });
    const mainAlpha = slot.getByRole("region", { name: "Alpha" });

    // Shift-clicking Recents Alpha collapses both Recents Alpha and Recents Beta,
    // without collapsing the main Alpha workstream.
    const alphaToggle = () =>
      within(recentAlpha).getByRole("button", { name: /Alpha/ });
    const betaToggle = () =>
      within(recentBeta).getByRole("button", { name: /Beta/ });
    fireEvent.click(alphaToggle(), { shiftKey: true });
    expect(alphaToggle().getAttribute("aria-expanded")).toBe("false");
    expect(betaToggle().getAttribute("aria-expanded")).toBe("false");
    expect(within(mainAlpha).getAllByRole("link")).toHaveLength(1);

    // Shift-clicking Recents Beta expands both groups in Recents.
    fireEvent.click(betaToggle(), { shiftKey: true });
    expect(alphaToggle().getAttribute("aria-expanded")).toBe("true");
    expect(betaToggle().getAttribute("aria-expanded")).toBe("true");
    slot.lifecycle.unmount();
  });
});
