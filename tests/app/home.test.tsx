// @vitest-environment jsdom
import { cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HOME_STATE_KEY } from "../../src/app/home/useHomeState.ts";
import {
  decisionFor,
  mountHome,
  recapOf,
  section,
  sidebarThread,
} from "./home-mount.tsx";

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

type Slot = Awaited<ReturnType<typeof mountHome>>;

const minutes = (count: number) => Date.now() - count * 60_000 - 5_000;
/** A recent, fixed time: analysis is current only for the revision it saw. */
const RECENT = Date.now() - 60_000;
const region = (slot: Slot, name: string) => slot.getByRole("region", { name });
/** The title each row in `element` shows, in order. */
const links = (element: HTMLElement) =>
  within(element)
    .queryAllByRole("link")
    .map((link) => link.querySelector(".ws-home-title")?.textContent ?? null);
const regionNames = (slot: Slot) =>
  [...slot.container.querySelectorAll("section[aria-label]")].map((element) =>
    element.getAttribute("aria-label"),
  );
const open = (slot: Slot, name: string | RegExp) =>
  fireEvent.click(slot.getByRole("button", { name }));

/** Two workstreams, a loose thread, and one thread waiting on the user. */
const sample = () => [
  sidebarThread("ask", {
    sectionId: "sec_a",
    title: "Asking task",
    hasPendingInteraction: true,
    indicator: "waiting-for-input",
    latestAttentionAt: minutes(3),
  }),
  sidebarThread("a1", {
    sectionId: "sec_a",
    title: "Alpha one",
    latestAttentionAt: minutes(30),
  }),
  sidebarThread("b1", {
    sectionId: "sec_b",
    title: "Beta one",
    latestAttentionAt: minutes(60),
  }),
  sidebarThread("loose", {
    title: "Loose task",
    latestAttentionAt: minutes(90),
  }),
];

describe("Home screen", () => {
  it("shows the same contextual categories without introducing workstream identities", async () => {
    const slot = await mountHome({
      threads: Array.from({ length: 6 }, (_, i) =>
        sidebarThread(`t${i}`, { title: `Task ${i}`, sectionId: "sec_vertex" }),
      ),
      sections: [section("sec_vertex", "Vertex")],
      prefs: { showUpNext: false, showRecent: false },
      tree: {
        workstreams: [
          {
            id: "vertex",
            name: "Vertex",
            description: "Product",
            parentId: null,
            aliases: [],
          },
        ],
        groups: { sec_vertex: "vertex" },
        colors: { vertex: { hue: 110, level: -1 } },
        assignments: {},
        revision: 1,
        categories: {
          vertex: {
            id: "generation",
            categories: [
              { id: "billing", name: "Billing", threadIds: ["t0", "t1", "t2"] },
              {
                id: "access",
                name: "Access Control",
                threadIds: ["t3", "t4", "t5"],
              },
            ],
          },
        },
      },
    });
    await slot.findByRole("heading", { name: "Billing" });
    expect(slot.getByRole("heading", { name: "Access Control" })).toBeTruthy();
    expect(slot.queryByRole("region", { name: "Billing" })).toBeNull();
    expect(links(region(slot, "Vertex"))).toHaveLength(6);
    const dot = region(slot, "Vertex").querySelector(
      ".ws-dot-workstream",
    ) as HTMLElement;
    expect(dot.style.getPropertyValue("--ws-hue")).toBe("110");
    expect(dot.style.getPropertyValue("--ws-color-dot")).toContain("60.00%");
    slot.lifecycle.unmount();
  });
  it("uses the same workstream color in Home's Up Next label and workstream dot", async () => {
    const slot = await mountHome({
      threads: sample(),
      tree: {
        workstreams: [
          {
            id: "alpha",
            name: "Alpha",
            description: "",
            parentId: null,
            aliases: [],
          },
        ],
        groups: { sec_a: "alpha" },
        colors: { alpha: { hue: 120, level: 1 } },
        assignments: {},
        revision: 1,
      },
    });
    const upNext = await slot.findByRole("region", { name: "Up Next" });
    const row = within(upNext).getByRole("link", { name: /Asking task/ });
    await waitFor(() =>
      expect(row.querySelector(".ws-home-ws")).not.toBeNull(),
    );
    const label = row.querySelector(".ws-home-ws") as HTMLElement;
    const group = await slot.findByRole("region", { name: "Alpha" });
    const dot = group.querySelector(".ws-dot-workstream") as HTMLElement;
    expect(label.style.getPropertyValue("--ws-color-light")).toContain(
      "50.00%",
    );
    expect(label.style.getPropertyValue("--ws-hue")).toBe("120");
    expect(dot.style.getPropertyValue("--ws-hue")).toBe("120");
    slot.lifecycle.unmount();
  });
  it("takes BB's place inside its compact home", async () => {
    const slot = await mountHome({ threads: sample() });
    await slot.findByRole("region", { name: "Up Next" });
    const root = slot.container.querySelector("[data-ws-home]");
    expect(root?.getAttribute("data-ws-home")).toBe("takeover");
    expect(regionNames(slot)).toEqual([
      "Up Next",
      "Workstreams",
      "Alpha",
      "Beta",
      "Other",
    ]);
  });

  describe("Up Next", () => {
    it("renders unread threads first, then questions, with accessible context", async () => {
      const threads = [
        ...sample(),
        sidebarThread("done", {
          sectionId: "sec_b",
          title: "Finished work",
          isUnread: true,
          latestAttentionAt: minutes(10),
        }),
      ];
      const slot = await mountHome({
        threads,
        analysis: {
          a1: decisionFor(threads[1]!.latestAttentionAt, "Ship it?"),
        },
        recaps: { done: recapOf("complete") },
      });
      const band = await slot.findByRole("region", { name: "Up Next" });
      expect(links(band)).toEqual([
        "Finished work",
        "Asking task",
        "Alpha one",
        "Beta one",
        "Loose task",
      ]);
      const row = within(band).getByRole("link", { name: /Asking task/ });
      expect(row.getAttribute("href")).toBe("/projects/proj_1/threads/ask");
      expect(row.textContent).toContain("Alpha");
      expect(row.textContent).toContain("3m");
      expect(
        row
          .querySelector<HTMLElement>(".ws-home-ws")
          ?.style.getPropertyValue("--ws-hue"),
      ).toMatch(/^\d+$/);
      const question = within(band).getByRole("link", { name: /Alpha one/ });
      expect(within(question).getByText("Ship it?")).toBeTruthy();
      // A read needs-you row draws the open ring.
      expect(
        within(question).getByRole("img", { name: "Needs input" }),
      ).toBeTruthy();
      // An unread completion draws the green dot, and no inline unread dot.
      expect(
        within(band).getByRole("link", {
          name: /Finished work.*Beta.*10 minutes ago/,
        }),
      ).toBeTruthy();
      const done = within(band).getByRole("link", { name: /Finished work/ });
      expect(
        done.querySelector(".ws-home-mark > .ws-dot-complete"),
      ).not.toBeNull();
      expect(done.querySelector(".ws-unread-inline")).toBeNull();
      expect(within(band).getByText("5")).toBeTruthy();
    });

    it("shows the recap headline instead of a generic protection label on read protected Up Next rows", async () => {
      const attentionAt = minutes(20);
      const slot = await mountHome({
        threads: [
          sidebarThread("prot", {
            sectionId: "sec_a",
            title: "Explaining merge",
            isUnread: false,
            latestAttentionAt: attentionAt,
          }),
        ],
        recaps: {
          prot: {
            ...recapOf("complete"),
            headline: "Drafted reply explaining how the merge landed",
          },
        },
        upNextSignals: {
          prot: {
            probs: {
              reviewingOthersWork: 0,
              replyOwedToPerson: 0.95,
              undeliveredHandoff: 0.95,
              activelyBroken: 0,
              quickActionRemaining: 0.95,
              midTaskUnblock: 0,
              alreadyCompleted: 0,
              exploratoryOrIterative: 0,
            },
            revision: attentionAt,
            at: attentionAt + 1_000,
            model: "openai/gpt-6-luna-decisions",
            traceId: "tr_1",
          },
        },
      });
      const band = await slot.findByRole("region", { name: "Up Next" });
      const row = within(band).getByRole("link", { name: /Explaining merge/ });
      expect(
        within(row).getByText("Drafted reply explaining how the merge landed"),
      ).toBeTruthy();
      expect(row.textContent).not.toContain("Colleague waiting");
      slot.lifecycle.unmount();
    });

    it("lists trimmed unread threads behind Show more", async () => {
      const slot = await mountHome({
        threads: [1, 2, 3, 4, 5, 6, 7].map((n) =>
          sidebarThread(`u${n}`, {
            sectionId: "sec_a",
            title: `Unread ${n}`,
            isUnread: true,
            latestAttentionAt: minutes(n),
          }),
        ),
      });
      const band = await slot.findByRole("region", { name: "Up Next" });
      expect(links(band)).toHaveLength(5);
      fireEvent.click(
        within(band).getByRole("button", { name: "Show 2 more" }),
      );
      expect(links(band)).toEqual(
        [1, 2, 3, 4, 5, 6, 7].map((n) => `Unread ${n}`),
      );
      fireEvent.click(within(band).getByRole("button", { name: "Show less" }));
      expect(links(band)).toHaveLength(5);
    });

    it("leaves snoozed threads out of the block and every group", async () => {
      const threads = sample();
      const slot = await mountHome({
        threads,
        snoozes: {
          ask: { until: Date.now() + 3_600_000, attentionAt: 0, at: 0 },
        },
      });
      await slot.findByRole("region", { name: "Workstreams" });
      expect(links(region(slot, "Up Next"))).not.toContain("Asking task");
      open(slot, /^Alpha/);
      expect(links(region(slot, "Alpha"))).toEqual(["Alpha one"]);
      open(slot, /^Snoozed/);
      expect(links(region(slot, "Snoozed"))).toEqual(["Asking task"]);
    });

    it("can be turned off in the sidebar settings", async () => {
      const slot = await mountHome({
        threads: sample(),
        prefs: { showUpNext: false },
      });
      await slot.findByRole("region", { name: "Workstreams" });
      expect(slot.queryByRole("region", { name: "Up Next" })).toBeNull();
    });

    it("names the thread by its BB title, never the analysis goal", async () => {
      const slot = await mountHome({
        threads: [
          sidebarThread("t", {
            sectionId: "sec_a",
            title: "Fix the parser",
            hasPendingInteraction: true,
            latestAttentionAt: RECENT,
          }),
        ],
        analysis: {
          t: { ...decisionFor(RECENT), goal: "A different goal sentence" },
        },
      });
      const band = await slot.findByRole("region", { name: "Up Next" });
      expect(links(band)).toEqual(["Fix the parser"]);
      expect(slot.container.textContent).not.toContain("different goal");
    });
  });

  describe("workstream groups", () => {
    it("starts them closed, with the thread count, and opens one on tap", async () => {
      const slot = await mountHome({ threads: sample() });
      await slot.findByRole("region", { name: "Workstreams" });
      const alpha = region(slot, "Alpha");
      const header = within(alpha).getByRole("button", { name: /^Alpha/ });
      expect(header.getAttribute("aria-expanded")).toBe("false");
      // Closed headers carry the waiting count and the total.
      expect(within(alpha).getByText(/1 needs you/)).toBeTruthy();
      expect(header.textContent).toContain("2");
      expect(links(alpha)).toEqual([]);
      fireEvent.click(header);
      expect(header.getAttribute("aria-expanded")).toBe("true");
      expect(links(alpha)).toEqual(["Asking task", "Alpha one"]);
    });

    it("shows the pin marker on pinned threads", async () => {
      const slot = await mountHome({
        threads: [
          sidebarThread("pinned", {
            sectionId: "sec_a",
            title: "Pinned task",
            isPinned: true,
            latestAttentionAt: minutes(5),
          }),
        ],
      });
      const alpha = await slot.findByRole("region", { name: "Alpha" });
      expect(within(alpha).getByLabelText("Pinned")).toBeTruthy();
    });

    it("lists pinned threads under Up Next, without a pin marker in the Pinned list", async () => {
      const slot = await mountHome({
        threads: [
          ...sample(),
          sidebarThread("pinned", {
            sectionId: "sec_b",
            title: "Pinned task",
            isPinned: true,
            pinnedAt: 1,
            latestAttentionAt: minutes(4),
          }),
        ],
      });
      const pinned = await slot.findByRole("region", { name: "Pinned" });
      expect(links(pinned)).toEqual(["Pinned task"]);
      // The heading already says Pinned.
      expect(within(pinned).queryByLabelText("Pinned")).toBeNull();
      // Between Up Next and the workstreams.
      expect(regionNames(slot).slice(0, 2)).toEqual(["Up Next", "Pinned"]);
    });

    it("remembers what was opened on this device", async () => {
      const first = await mountHome({ threads: sample() });
      await first.findByRole("region", { name: "Workstreams" });
      open(first, /^Beta/);
      expect(JSON.parse(window.localStorage.getItem(HOME_STATE_KEY)!)).toEqual({
        "group:sec_b": true,
      });
      first.lifecycle.unmount();
      const second = await mountHome({ threads: sample() });
      await second.findByRole("region", { name: "Workstreams" });
      expect(links(region(second, "Beta"))).toEqual(["Beta one"]);
      expect(links(region(second, "Alpha"))).toEqual([]);
    });

    it("opens and closes every workstream at once", async () => {
      const slot = await mountHome({ threads: sample() });
      await slot.findByRole("region", { name: "Workstreams" });
      open(slot, "Expand all");
      expect(links(region(slot, "Alpha"))).toHaveLength(2);
      expect(links(region(slot, "Beta"))).toEqual(["Beta one"]);
      expect(links(region(slot, "Other"))).toEqual(["Loose task"]);
      open(slot, "Collapse all");
      expect(links(region(slot, "Alpha"))).toEqual([]);
      expect(slot.getByRole("button", { name: "Expand all" })).toBeTruthy();
    });

    it("opens the only workstream there is, so a first look is never a lone closed header", async () => {
      const slot = await mountHome({
        threads: [
          sidebarThread("one", { title: "First", latestAttentionAt: 20 }),
          sidebarThread("two", { title: "Second", latestAttentionAt: 10 }),
        ],
      });
      await slot.findByRole("region", { name: "Other" });
      expect(links(region(slot, "Other"))).toEqual(["First", "Second"]);
    });

    it("lists whole trees under the parent thread's workstream, with the children toggled by a count", async () => {
      const slot = await mountHome({
        threads: [
          sidebarThread("parent", {
            sectionId: "sec_a",
            title: "Manager",
            latestAttentionAt: minutes(3),
          }),
          sidebarThread("kid", {
            parentThreadId: "parent",
            sectionId: "sec_b",
            title: "Child",
            latestAttentionAt: minutes(4),
          }),
          sidebarThread("other", {
            sectionId: "sec_b",
            title: "Other",
            latestAttentionAt: minutes(5),
          }),
        ],
        prefs: { threadCount: "always" },
      });
      await slot.findByRole("region", { name: "Workstreams" });
      open(slot, "Expand all");
      const alpha = region(slot, "Alpha");
      expect(links(alpha)).toEqual(["Manager", "Child"]);
      expect(links(region(slot, "Beta"))).toEqual(["Other"]);
      const fold = within(alpha).getByRole("button", {
        name: "Hide 1 thread under Manager",
      });
      fireEvent.click(fold);
      expect(links(alpha)).toEqual(["Manager"]);
      fireEvent.click(
        within(alpha).getByRole("button", {
          name: "Show 1 thread under Manager",
        }),
      );
      expect(links(alpha)).toEqual(["Manager", "Child"]);
    });

    it("pins a focused workstream open and hides the rest behind a toggle", async () => {
      const slot = await mountHome({
        threads: [
          sidebarThread("zask", {
            sectionId: "sec_z",
            title: "Zeta asks",
            hasPendingInteraction: true,
            latestAttentionAt: minutes(3),
          }),
          sidebarThread("z1", {
            sectionId: "sec_z",
            title: "Zeta quiet",
            latestAttentionAt: minutes(5),
          }),
          sidebarThread("bask", {
            sectionId: "sec_b",
            title: "Beta asks",
            hasPendingInteraction: true,
            latestAttentionAt: minutes(4),
          }),
          sidebarThread("a1", { sectionId: "sec_a", title: "Alpha one" }),
          sidebarThread("loose", { title: "Unfiled quiet" }),
        ],
        order: { focused: ["sec_z"] },
      });
      const band = await slot.findByRole("region", { name: "Up Next" });
      // Focus: only the focused workstream's threads show.
      expect(links(band)).toEqual(["Zeta asks", "Zeta quiet"]);
      expect(
        within(band).getByRole("img", {
          name: "Showing focused workstreams",
        }),
      ).toBeTruthy();
      expect(regionNames(slot)).toEqual(["Up Next", "Workstreams", "Zeta"]);
      expect(links(region(slot, "Zeta"))).toEqual(["Zeta asks", "Zeta quiet"]);
      const toggle = slot.getByRole("button", {
        name: "Show other workstreams, 1 needs you, 3 threads",
      });
      const count = toggle.querySelector(".ws-needs-input-pill");
      expect(count?.textContent).toBe("1");
      expect(
        count?.nextElementSibling?.classList.contains("ws-home-total"),
      ).toBe(true);
      expect(count?.nextElementSibling?.textContent).toBe("3");
      fireEvent.click(toggle);
      expect(regionNames(slot)).toEqual([
        "Up Next",
        "Workstreams",
        "Zeta",
        "Alpha",
        "Beta",
        "Other",
      ]);
      // Revealed workstreams start closed.
      expect(links(region(slot, "Alpha"))).toEqual([]);
      fireEvent.click(
        slot.getByRole("button", { name: "Hide other workstreams" }),
      );
      expect(regionNames(slot)).toEqual(["Up Next", "Workstreams", "Zeta"]);
    });

    it("orders workstreams by the sidebar's sort setting", async () => {
      const threads = [
        sidebarThread("a1", {
          sectionId: "sec_a",
          latestAttentionAt: minutes(30),
        }),
        sidebarThread("z1", {
          sectionId: "sec_z",
          latestAttentionAt: minutes(10),
        }),
        sidebarThread("b1", {
          sectionId: "sec_b",
          latestAttentionAt: minutes(20),
        }),
      ];
      const byName = await mountHome({ threads });
      await byName.findByRole("region", { name: "Workstreams" });
      expect(regionNames(byName).slice(2)).toEqual(["Alpha", "Beta", "Zeta"]);
      byName.lifecycle.unmount();
      const byActivity = await mountHome({
        threads,
        prefs: { groupSort: "activity" },
      });
      await byActivity.findByRole("region", { name: "Workstreams" });
      expect(regionNames(byActivity).slice(2)).toEqual([
        "Zeta",
        "Beta",
        "Alpha",
      ]);
    });

    it("leaves workstreams with no threads off the screen", async () => {
      const slot = await mountHome({
        threads: [
          sidebarThread("a1", { sectionId: "sec_a", title: "Alpha one" }),
        ],
      });
      await slot.findByRole("region", { name: "Workstreams" });
      expect(regionNames(slot)).toEqual(["Up Next", "Workstreams", "Alpha"]);
    });

    it("tucks quiet workstreams into a closed Dormant fold", async () => {
      const slot = await mountHome({
        threads: [
          sidebarThread("a1", { sectionId: "sec_a", title: "Alpha one" }),
          sidebarThread("old", {
            sectionId: "sec_b",
            title: "Old work",
            latestAttentionAt: Date.now() - 60 * 24 * 3_600_000,
          }),
        ],
      });
      await slot.findByRole("region", { name: "Workstreams" });
      expect(regionNames(slot)).toEqual([
        "Up Next",
        "Workstreams",
        "Alpha",
        "Dormant",
      ]);
      expect(slot.queryByRole("region", { name: "Beta" })).toBeNull();
      open(slot, /^Dormant/);
      open(slot, /^Beta/);
      expect(links(region(slot, "Beta"))).toEqual(["Old work"]);
    });

    it("lists snoozed threads in a closed Snoozed fold with their wake times", async () => {
      const until = Date.now() + 2 * 24 * 3_600_000;
      const slot = await mountHome({
        threads: [
          sidebarThread("a1", { sectionId: "sec_a", title: "Alpha one" }),
          sidebarThread("later", {
            sectionId: "sec_a",
            title: "Later",
            latestAttentionAt: 5,
          }),
        ],
        snoozes: { later: { until, attentionAt: 5, at: 0 } },
      });
      await slot.findByRole("region", { name: "Workstreams" });
      const fold = region(slot, "Snoozed");
      expect(links(fold)).toEqual([]);
      fireEvent.click(within(fold).getByRole("button", { name: /^Snoozed/ }));
      expect(links(fold)).toEqual(["Later"]);
      expect(within(fold).queryByText(/^\d+w$/)).toBeNull();
    });

    it("can hide the Snoozed fold", async () => {
      const slot = await mountHome({
        threads: [
          sidebarThread("a1", { sectionId: "sec_a" }),
          sidebarThread("later", { sectionId: "sec_a" }),
        ],
        snoozes: {
          later: { until: Date.now() + 3_600_000, attentionAt: 0, at: 0 },
        },
        prefs: { showSnoozed: false },
      });
      await slot.findByRole("region", { name: "Workstreams" });
      expect(slot.queryByRole("region", { name: "Snoozed" })).toBeNull();
    });
  });

  describe("details settings", () => {
    it.each([
      ["show", true],
      ["hover", false],
      ["hide", false],
    ] as const)(
      "shows ages when Timestamp is %s: %s",
      async (timestamps, shown) => {
        const slot = await mountHome({
          threads: sample(),
          prefs: { timestamps },
        });
        const band = await slot.findByRole("region", { name: "Up Next" });
        expect(band.querySelector(".ws-home-age") !== null).toBe(shown);
      },
    );

    const closedHeaderCounts = async (prefs: {
      threadCount: "always" | "collapsed" | "never";
      needsYouCount: "always" | "collapsed" | "never";
    }) => {
      const slot = await mountHome({ threads: sample(), prefs });
      await slot.findByRole("region", { name: "Workstreams" });
      const alpha = region(slot, "Alpha");
      return {
        slot,
        waiting: () => within(alpha).queryByText(/needs? you/) !== null,
        total: () => alpha.querySelector(".ws-home-total") !== null,
      };
    };

    it.each([
      ["always", [true, true]],
      ["collapsed", [false, true]],
      ["never", [false, false]],
    ] as const)(
      "shows the thread count %s, apart from the waiting count",
      async (when, [opened, closed]) => {
        const { slot, waiting, total } = await closedHeaderCounts({
          threadCount: when,
          needsYouCount: "never",
        });
        expect([total(), waiting()]).toEqual([closed, false]);
        open(slot, /^Alpha/);
        expect([total(), waiting()]).toEqual([opened, false]);
      },
    );

    it.each([
      ["always", [true, true]],
      ["collapsed", [false, true]],
      ["never", [false, false]],
    ] as const)(
      "shows the waiting count %s, apart from the thread count",
      async (when, [opened, closed]) => {
        const { slot, waiting, total } = await closedHeaderCounts({
          threadCount: "never",
          needsYouCount: when,
        });
        expect([waiting(), total()]).toEqual([closed, false]);
        open(slot, /^Alpha/);
        expect([waiting(), total()]).toEqual([opened, false]);
      },
    );
  });

  describe("states", () => {
    it("holds BB's place with a placeholder while threads load", async () => {
      const slot = await mountHome({ status: "loading" });
      const status = await slot.findByRole("status");
      expect(status.textContent).toContain("Loading threads");
      expect(
        slot.container
          .querySelector("[data-ws-home]")
          ?.getAttribute("data-ws-home"),
      ).toBe("takeover");
    });

    it("steps aside, leaving BB's list, when threads fail to load", async () => {
      const slot = await mountHome({ status: "error" });
      const alert = await slot.findByRole("alert");
      expect(alert.textContent).toContain("Couldn't load threads");
      expect(
        slot.container
          .querySelector("[data-ws-home]")
          ?.getAttribute("data-ws-home"),
      ).toBe("inline");
    });

    it("renders nothing, and hides BB's heading, when there is nothing to list", async () => {
      const slot = await mountHome({ threads: [] });
      await waitFor(() =>
        expect(
          slot.container
            .querySelector("[data-ws-home]")
            ?.getAttribute("data-ws-home"),
        ).toBe("hidden"),
      );
      expect(slot.queryByRole("region")).toBeNull();
    });

    it("does nothing for hidden helper threads", async () => {
      const slot = await mountHome({
        threads: [sidebarThread("h", { isHidden: true, sectionId: "sec_a" })],
      });
      await waitFor(() =>
        expect(
          slot.container
            .querySelector("[data-ws-home]")
            ?.getAttribute("data-ws-home"),
        ).toBe("hidden"),
      );
    });

    it("steps aside entirely when the phone Home preference is off", async () => {
      const slot = await mountHome({
        threads: sample(),
        prefs: { phoneHome: false },
      });
      await waitFor(() =>
        expect(
          slot.container
            .querySelector("[data-ws-home]")
            ?.getAttribute("data-ws-home"),
        ).toBe("hidden"),
      );
      expect(slot.queryByRole("region", { name: "Up Next" })).toBeNull();
    });
  });

  it("keeps a section element per workstream so sticky headers stay in their group", async () => {
    const slot = await mountHome({ threads: sample() });
    await slot.findByRole("region", { name: "Workstreams" });
    const alpha = region(slot, "Alpha");
    expect(alpha.querySelector("h3")).toBeTruthy();
    expect(alpha.firstElementChild?.tagName).toBe("H3");
  });
});

describe("Home screen first frame", () => {
  const gate = () => {
    let release!: () => void;
    const promise = new Promise<void>((resolve) => (release = resolve));
    return { promise, release };
  };

  it("holds the placeholder, not a frame drawn from defaults, until preferences and plugin state arrive", async () => {
    const hold = gate();
    const later = Date.now() + 3_600_000;
    const slot = await mountHome({
      threads: [
        sidebarThread("a1", { sectionId: "sec_a", title: "Alpha one" }),
        sidebarThread("later", {
          sectionId: "sec_a",
          title: "Snoozed one",
        }),
      ],
      snoozes: { later: { until: later, attentionAt: 0, at: 0 } },
      gates: { prefs: hold.promise, state: hold.promise },
    });
    // The threads are in, but their workstreams and what is snoozed are not.
    expect((await slot.findByRole("status")).textContent).toContain("Loading");
    expect(slot.queryByRole("region", { name: "Alpha" })).toBeNull();
    expect(
      slot.container
        .querySelector("[data-ws-home]")
        ?.getAttribute("data-ws-home"),
    ).toBe("takeover");
    hold.release();
    await slot.findAllByRole("region", { name: "Workstreams" });
    // Alpha is the only workstream with threads, so it starts open.
    expect(links(region(slot, "Alpha"))).toEqual(["Alpha one"]);
    expect(links(region(slot, "Snoozed"))).toEqual([]);
    expect(slot.queryByRole("status")).toBeNull();
  });

  it("then steps aside for a user who turned the section off", async () => {
    const hold = gate();
    const slot = await mountHome({
      threads: sample(),
      prefs: { phoneHome: false },
      gates: { prefs: hold.promise },
    });
    expect(await slot.findByRole("status")).toBeTruthy();
    hold.release();
    await waitFor(() =>
      expect(
        slot.container
          .querySelector("[data-ws-home]")
          ?.getAttribute("data-ws-home"),
      ).toBe("hidden"),
    );
  });
});

describe("Home screen with a focused workstream", () => {
  const zeta = (id: string, title: string, overrides = {}) =>
    sidebarThread(id, {
      sectionId: "sec_z",
      title,
      latestAttentionAt: minutes(5),
      ...overrides,
    });

  it("pins nothing, and hides nothing, while the focused workstream has no active threads", async () => {
    const until = Date.now() + 3_600_000;
    const slot = await mountHome({
      threads: [
        zeta("z1", "Zeta snoozed"),
        sidebarThread("a1", { sectionId: "sec_a", title: "Alpha one" }),
        sidebarThread("b1", { sectionId: "sec_b", title: "Beta one" }),
      ],
      snoozes: { z1: { until, attentionAt: 0, at: 0 } },
      order: { focused: ["sec_z"] },
    });
    await slot.findAllByRole("region", { name: "Workstreams" });
    expect(regionNames(slot)).toEqual([
      "Up Next",
      "Workstreams",
      "Alpha",
      "Beta",
      "Snoozed",
    ]);
    expect(
      slot.queryByRole("button", { name: /other workstreams/ }),
    ).toBeNull();
  });

  it.each([
    [
      { needsYouCount: "collapsed", threadCount: "collapsed" },
      "Show other workstreams, 1 needs you, 2 threads",
    ],
    [
      { needsYouCount: "never", threadCount: "always" },
      "Show other workstreams, 2 threads",
    ],
    [
      { needsYouCount: "always", threadCount: "never" },
      "Show other workstreams, 1 needs you",
    ],
    [
      { needsYouCount: "never", threadCount: "never" },
      "Show other workstreams",
    ],
  ] as const)(
    "respects count settings on the collapsed toggle: %j",
    async (prefs, name) => {
      const slot = await mountHome({
        threads: [
          zeta("z", "Focused quiet"),
          sidebarThread("a1", {
            sectionId: "sec_a",
            hasPendingInteraction: true,
          }),
          sidebarThread("a2", { sectionId: "sec_a" }),
        ],
        prefs,
        order: { focused: ["sec_z"] },
      });
      const toggle = await slot.findByRole("button", { name });
      fireEvent.click(toggle);
      const hide = slot.getByRole("button", { name: "Hide other workstreams" });
      expect(hide.querySelector(".ws-home-counts")).toBeNull();
    },
  );

  it("keeps the attention treatment for waiting counts when Up Next is switched off", async () => {
    const slot = await mountHome({
      threads: [
        zeta("zask", "Zeta asks", { hasPendingInteraction: true }),
        sidebarThread("bask", {
          sectionId: "sec_b",
          title: "Beta asks",
          hasPendingInteraction: true,
          latestAttentionAt: minutes(4),
        }),
      ],
      prefs: { showUpNext: false },
      order: { focused: ["sec_z"] },
    });
    await slot.findAllByRole("region", { name: "Workstreams" });
    expect(slot.queryByRole("region", { name: "Up Next" })).toBeNull();
    // What focus left out is still counted on the toggle...
    const toggle = slot.getByRole("button", {
      name: /Show other workstreams/,
    });
    expect(toggle.textContent).toContain("1");
    fireEvent.click(toggle);
    // ...and the other workstream's waiting count uses the same treatment.
    const pill = within(region(slot, "Beta")).getByText(
      /needs? you/,
    ).parentElement!;
    expect(pill.classList.contains("ws-needs-input-pill")).toBe(true);
    const total = pill.nextElementSibling;
    expect(total?.classList.contains("ws-home-total")).toBe(true);
    expect(total?.classList.contains("ws-needs-input-pill")).toBe(false);
  });
});

describe("Home screen accessibility", () => {
  it("names a row by everything it shows, so a screen reader hears what a sighted user reads", async () => {
    const slot = await mountHome({
      threads: [
        sidebarThread("t", {
          sectionId: "sec_a",
          title: "Needs a call",
          latestAttentionAt: RECENT,
        }),
      ],
      analysis: { t: decisionFor(RECENT, "Ship it?") },
    });
    const band = await slot.findByRole("region", { name: "Up Next" });
    const row = within(band).getByRole("link");
    expect(row.getAttribute("aria-label")).toBeNull();
    expect(
      within(band).getByRole("link", {
        name: /Needs a call.*Alpha.*Ship it\?.*minute/,
      }),
    ).toBeTruthy();
  });

  it("states a closed header's counts in words and says when a workstream is focused", async () => {
    const slot = await mountHome({
      threads: [
        sidebarThread("a1", {
          sectionId: "sec_a",
          title: "Alpha ask",
          hasPendingInteraction: true,
          latestAttentionAt: minutes(3),
        }),
        sidebarThread("a2", {
          sectionId: "sec_a",
          title: "Alpha two",
          latestAttentionAt: minutes(9),
        }),
        sidebarThread("z1", { sectionId: "sec_z", title: "Zeta one" }),
      ],
      order: { focused: ["sec_z"] },
    });
    await slot.findAllByRole("region", { name: "Workstreams" });
    expect(slot.getByRole("button", { name: /^Zeta, focused/ })).toBeTruthy();
    fireEvent.click(
      slot.getByRole("button", { name: /Show other workstreams/ }),
    );
    expect(
      slot.getByRole("button", {
        name: /^Alpha.*1 needs you.*2 threads/,
      }),
    ).toBeTruthy();
  });

  it("marks an unsent draft", async () => {
    const slot = await mountHome({
      threads: [
        sidebarThread("a1", { sectionId: "sec_a", title: "Alpha one" }),
        sidebarThread("a2", { sectionId: "sec_a", title: "Alpha two" }),
      ],
      drafts: ["a2"],
    });
    await slot.findAllByRole("region", { name: "Alpha" });
    const rows = within(region(slot, "Alpha")).getAllByRole("link");
    const draft = (title: string) =>
      rows
        .find((row) => row.textContent?.includes(title))
        ?.querySelector('[role="img"][aria-label="Unsent draft"]');
    expect(draft("Alpha two")).toBeTruthy();
    expect(draft("Alpha one")).toBeNull();
  });
});

describe("Home screen placement", () => {
  it("renders nothing in a wide window", async () => {
    const slot = await mountHome({ threads: sample(), placement: "bare" });
    await waitFor(() =>
      expect(
        slot.container
          .querySelector("[data-ws-home]")
          ?.getAttribute("data-ws-home"),
      ).toBe("hidden"),
    );
    expect(slot.queryByRole("region", { name: "Up Next" })).toBeNull();
  });

  it("renders below BB's list in a narrow window where BB's viewport isn't found", async () => {
    const original = Object.getOwnPropertyDescriptor(window, "matchMedia");
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: (query: string) => ({
        matches: query === "(max-width: 767px)",
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }),
    });
    try {
      const slot = await mountHome({ threads: sample(), placement: "bare" });
      await slot.findByRole("region", { name: "Up Next" });
      expect(
        slot.container
          .querySelector("[data-ws-home]")
          ?.getAttribute("data-ws-home"),
      ).toBe("inline");
    } finally {
      if (original) Object.defineProperty(window, "matchMedia", original);
      else delete (window as { matchMedia?: unknown }).matchMedia;
    }
  });

  it("wraps each Home thread row in BB's thread context menu", async () => {
    const slot = await mountHome({ threads: sample() });
    const upNext = await slot.findByRole("region", { name: "Up Next" });
    const link = within(upNext).getByRole("link", { name: /Asking task/ });
    expect(
      link
        .closest('[data-testid="bb-thread-actions-context-menu"]')
        ?.getAttribute("data-thread-id"),
    ).toBe("ask");
  });
});
