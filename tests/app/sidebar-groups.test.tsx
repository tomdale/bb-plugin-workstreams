// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workstreamHue } from "../../src/domain/workstreamHue.ts";
import { childIndent } from "../../src/app/sidebar/statusSlot.ts";
import { section, sidebarThread } from "./fixtures.ts";
import { groupRows, mount } from "./sidebar-fixture.tsx";
beforeEach(() => {
  window.localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("groups and their workstreams", () => {
  const workstream = (id: string, name: string, parentId: string | null) => ({
    id,
    name,
    description: "",
    parentId,
    aliases: [],
  });
  const tree = {
    workstreams: [
      workstream("va", "Beacon", null),
      workstream("auto", "Automations", "va"),
      workstream("alerts", "Alert Investigations", "auto"),
      workstream("cli", "CLI", "auto"),
    ],
    groups: {
      sec_alerts: "alerts",
      sec_cli: "cli",
    },
    layout: [
      {
        workstreamId: "auto",
        name: "Automations",
        prefix: ["Beacon"],
        lists: false,
        total: 6,
        children: [
          {
            workstreamId: "alerts",
            name: "Alert Investigations",
            prefix: [],
            lists: true,
            total: 3,
            children: [],
          },
          {
            workstreamId: "cli",
            name: "CLI",
            prefix: [],
            lists: true,
            total: 3,
            children: [],
          },
        ],
      },
    ],
  };
  const nestedSections = [
    section("sec_alerts", "Beacon › Automations › Alert Investigations"),
    section("sec_cli", "Beacon › Automations › CLI"),
  ];
  // Each subgroup shows enough threads for its own header (`GROUP_MIN`).
  const nestedThreads = () => [
    sidebarThread("rebase", {
      sectionId: "sec_alerts",
      title: "Rebase alerts PR",
    }),
    sidebarThread("verify", {
      sectionId: "sec_alerts",
      title: "Verify alerts in staging",
    }),
    sidebarThread("triage", {
      sectionId: "sec_alerts",
      title: "Triage alert noise",
    }),
    sidebarThread("commands", {
      sectionId: "sec_cli",
      title: "Design CLI commands",
    }),
    sidebarThread("flags", { sectionId: "sec_cli", title: "Add CLI flags" }),
    sidebarThread("docs", { sectionId: "sec_cli", title: "Write CLI docs" }),
  ];
  const options = {
    activeThreadId: null,
    sections: nestedSections,
    tree,
    settings: { showRecent: false, showUpNext: false },
  };

  it("draws a group's workstreams as subgroups", async () => {
    const slot = await mount(nestedThreads(), options);
    // The tree arrives after the first frame, which draws flat groups.
    const top = () =>
      slot.getByRole("region", { name: "Beacon › Automations" });
    const alerts = () =>
      within(top()).getByRole("region", {
        name: "Beacon › Automations › Alert Investigations",
      });
    await waitFor(() => alerts());
    // One top-level group holds both subgroups.
    expect(
      slot
        .getAllByRole("region")
        .filter((region) => !region.parentElement?.closest("section"))
        .map((region) => region.getAttribute("aria-label")),
    ).toEqual(["Beacon › Automations"]);
    expect(within(alerts()).getByText("Alert Investigations")).toBeTruthy();
    expect(groupRows(slot, "Beacon › Automations")).toEqual([
      "Rebase alerts PR",
      "Triage alert noise",
      "Verify alerts in staging",
      "Design CLI commands",
      "Write CLI docs",
      "Add CLI flags",
    ]);
    fireEvent.click(
      slot.getByRole("button", { name: "Focus on Beacon › Automations" }),
    );
    await waitFor(() =>
      expect(
        slot.getByRole("button", {
          name: "Stop focusing on Beacon › Automations",
        }),
      ).toBeTruthy(),
    );
    expect(
      slot.queryByRole("button", {
        name: "Focus on Beacon › Automations › CLI",
      }),
    ).toBeNull();
    fireEvent.click(
      slot.getByRole("button", {
        name: "Stop focusing on Beacon › Automations",
      }),
    );
    // Collapsing a subgroup leaves its parent's other threads showing.
    fireEvent.click(
      within(alerts()).getByRole("button", {
        name: "Collapse Alert Investigations",
      }),
    );
    await waitFor(() =>
      expect(groupRows(slot, "Beacon › Automations")).toEqual([
        "Design CLI commands",
        "Write CLI docs",
        "Add CLI flags",
      ]),
    );
    slot.lifecycle.unmount();
  });

  it("expands or collapses all nested sibling workstreams in a group when holding Shift", async () => {
    const twoGroupTree = {
      workstreams: [
        ...tree.workstreams,
        workstream("reports", "Reports", "auto"),
        workstream("other_group", "Platform", null),
        workstream("api", "API", "other_group"),
        workstream("sdk", "SDK", "other_group"),
      ],
      groups: {
        ...tree.groups,
        sec_reports: "reports",
        sec_api: "api",
        sec_sdk: "sdk",
      },
      layout: [
        {
          ...tree.layout[0]!,
          total: 9,
          children: [
            ...tree.layout[0]!.children,
            {
              workstreamId: "reports",
              name: "Reports",
              prefix: [],
              lists: true,
              total: 3,
              children: [],
            },
          ],
        },
        {
          workstreamId: "other_group",
          name: "Platform",
          prefix: [],
          lists: false,
          total: 6,
          children: [
            {
              workstreamId: "api",
              name: "API",
              prefix: [],
              lists: true,
              total: 3,
              children: [],
            },
            {
              workstreamId: "sdk",
              name: "SDK",
              prefix: [],
              lists: true,
              total: 3,
              children: [],
            },
          ],
        },
      ],
    };
    const slot = await mount(
      [
        ...nestedThreads(),
        sidebarThread("r1", { sectionId: "sec_reports", title: "Report 1" }),
        sidebarThread("r2", { sectionId: "sec_reports", title: "Report 2" }),
        sidebarThread("r3", { sectionId: "sec_reports", title: "Report 3" }),
        sidebarThread("p1", { sectionId: "sec_api", title: "API 1" }),
        sidebarThread("p2", { sectionId: "sec_api", title: "API 2" }),
        sidebarThread("p3", { sectionId: "sec_api", title: "API 3" }),
        sidebarThread("s1", { sectionId: "sec_sdk", title: "SDK 1" }),
        sidebarThread("s2", { sectionId: "sec_sdk", title: "SDK 2" }),
        sidebarThread("s3", { sectionId: "sec_sdk", title: "SDK 3" }),
      ],
      {
        activeThreadId: null,
        sections: [
          ...nestedSections,
          section("sec_reports", "Beacon › Automations › Reports"),
          section("sec_api", "Platform › API"),
          section("sec_sdk", "Platform › SDK"),
        ],
        tree: twoGroupTree,
        settings: { showRecent: false, showUpNext: false },
      },
    );
    const automations = () =>
      slot.getByRole("region", { name: "Beacon › Automations" });
    const platform = () => slot.getByRole("region", { name: "Platform" });
    await waitFor(() =>
      within(automations()).getByRole("region", {
        name: "Beacon › Automations › Alert Investigations",
      }),
    );

    const sub = (parent: () => HTMLElement, name: string) =>
      within(within(parent()).getByRole("region", { name }));

    // Collapse CLI individually so siblings start mixed.
    fireEvent.click(
      sub(automations, "Beacon › Automations › CLI").getByRole("button", {
        name: "Collapse CLI",
      }),
    );

    // Shift-clicking Alert Investigations collapses all three nested siblings under Automations,
    // leaving Automations itself and Platform's subgroups expanded.
    fireEvent.click(
      sub(automations, "Beacon › Automations › Alert Investigations").getByRole(
        "button",
        { name: "Collapse Alert Investigations" },
      ),
      { shiftKey: true },
    );
    await waitFor(() =>
      expect(within(automations()).queryAllByRole("link")).toHaveLength(0),
    );
    expect(
      within(automations())
        .getByRole("button", { name: "Collapse Beacon › Automations" })
        .getAttribute("aria-expanded"),
    ).toBe("true");
    expect(groupRows(slot, "Platform")).toHaveLength(6);

    // Shift-clicking collapsed Reports expands all three nested siblings under Automations.
    fireEvent.click(
      sub(automations, "Beacon › Automations › Reports").getByRole("button", {
        name: "Expand Reports",
      }),
      { shiftKey: true },
    );
    await waitFor(() =>
      expect(groupRows(slot, "Beacon › Automations")).toHaveLength(9),
    );
    slot.lifecycle.unmount();
  });

  it.each([false, true])(
    "uses the leaf workstream's hue for categories when inline is %s",
    async (inline) => {
      const threads = inline
        ? nestedThreads().filter((thread) => thread.id !== "flags")
        : nestedThreads();
      const slot = await mount(threads, {
        ...options,
        tree: {
          ...tree,
          colors: { alerts: { hue: 35, level: 1 } },
          categories: {
            alerts: {
              id: "generation",
              categories: [
                { id: "empty", name: "Empty", threadIds: ["absent"] },
                {
                  id: "triage",
                  name: "Triage",
                  threadIds: ["rebase", "verify", "triage"],
                },
              ],
            },
          },
        },
      });
      const heading = await slot.findByRole("heading", {
        name: inline ? "Alert Investigations › Triage" : "Triage",
      });
      expect(heading.textContent).toBe(
        inline ? "Alert Investigations › Triage" : "Triage",
      );
      expect(Number(heading.style.getPropertyValue("--ws-hue"))).toBe(35);
      expect(heading.style.getPropertyValue("--ws-color-light")).toContain(
        "50.00%",
      );
      if (!inline) {
        const workstream = slot.getByRole("region", {
          name: "Beacon › Automations › Alert Investigations",
        });
        expect(
          workstream.querySelector(".ws-workstream-name")?.textContent,
        ).toBe("Alert Investigations");
        expect(
          (workstream as HTMLElement).style.getPropertyValue("--ws-hue"),
        ).toBe("35");
      }
      slot.lifecycle.unmount();
    },
  );

  it("flattens subgroup headers when the parent also holds threads", async () => {
    const slot = await mount(
      [
        sidebarThread("mvp", { sectionId: "sec_auto", title: "Design MVP" }),
        ...nestedThreads(),
      ],
      {
        ...options,
        sections: [
          section("sec_auto", "Beacon › Automations"),
          ...nestedSections,
        ],
        tree: {
          ...tree,
          groups: { ...tree.groups, sec_auto: "auto" },
          layout: [{ ...tree.layout[0]!, lists: true, total: 7 }],
        },
      },
    );
    await waitFor(() =>
      expect(groupRows(slot, "Beacon › Automations")).toHaveLength(7),
    );
    expect(
      within(
        slot.getByRole("region", { name: "Beacon › Automations" }),
      ).queryAllByRole("region"),
    ).toEqual([]);
    expect(
      within(
        slot.getByRole("region", { name: "Beacon › Automations" }),
      ).getByRole("link", { name: "Design MVP" }),
    ).toBeTruthy();
    for (const name of [
      "Design CLI commands",
      "Add CLI flags",
      "Write CLI docs",
    ]) {
      const row = within(
        slot.getByRole("region", { name: "Beacon › Automations" }),
      )
        .getByRole("link", { name })
        .closest("li")!;
      fireEvent.click(
        within(row).getByRole("button", { name: /^Snooze until/ }),
      );
    }
    await waitFor(() =>
      expect(groupRows(slot, "Beacon › Automations")).toHaveLength(4),
    );
    const top = slot.getByRole("region", { name: "Beacon › Automations" });
    expect(within(top).queryAllByRole("region")).toEqual([]);
    expect(within(top).queryByText("CLI")).toBeNull();
    fireEvent.contextMenu(top.querySelector(".group\\/row")!);
    await screen.findByRole("menuitem", { name: "New work" });
    expect(
      screen.queryByRole("menuitem", {
        name: "New work in Beacon › Automations › CLI",
      }),
    ).toBeNull();
    slot.lifecycle.unmount();
  });

  it("snoozes a top-level group with its subgroups, and a subgroup alone", async () => {
    const slot = await mount(nestedThreads(), options);
    const top = () =>
      slot.getByRole("region", { name: "Beacon › Automations" });
    await waitFor(() =>
      within(top()).getByRole("region", { name: "Beacon › Automations › CLI" }),
    );
    fireEvent.click(
      within(top()).getByRole("button", {
        name: /^Snooze 3 threads in Beacon › Automations › CLI until/,
      }),
    );
    await waitFor(() =>
      expect(
        slot.queryByRole("region", { name: "Beacon › Automations › CLI" }),
      ).toBeNull(),
    );
    expect(
      within(top()).queryByRole("button", {
        name: "New work in Beacon › Automations › CLI",
      }),
    ).toBeNull();
    fireEvent.click(
      within(top()).getByRole("button", {
        name: /^Snooze 3 threads in Beacon › Automations until/,
      }),
    );
    await waitFor(() =>
      expect(
        slot.queryByRole("region", { name: "Beacon › Automations" }),
      ).toBeNull(),
    );
    expect(
      slot.inspection.rpcCalls
        .filter((call) => call.method === "snooze")
        .map((call) => [...(call.input as { threadIds: string[] }).threadIds]),
    ).toEqual([
      ["commands", "docs", "flags"],
      ["rebase", "triage", "verify"],
    ]);
    slot.lifecycle.unmount();
  });
});

describe("small groups", () => {
  it("labels inline subgroup rows without introducing another region", async () => {
    const workstream = (id: string, name: string, parentId: string | null) => ({
      id,
      name,
      description: "",
      parentId,
      aliases: [],
    });
    const node = (workstreamId: string, name: string, total: number) => ({
      workstreamId,
      name,
      prefix: [],
      lists: true,
      total,
      children: [],
    });
    const slot = await mount(
      [
        sidebarThread("a1", { sectionId: "sec_alerts", title: "Rebase PR" }),
        sidebarThread("a2", { sectionId: "sec_alerts", title: "Verify" }),
        sidebarThread("a3", { sectionId: "sec_alerts", title: "Triage" }),
        sidebarThread("c1", { sectionId: "sec_cli", title: "Add flags" }),
      ],
      {
        sections: [
          section("sec_alerts", "Automations › Alert Investigations"),
          section("sec_cli", "Automations › CLI"),
        ],
        tree: {
          workstreams: [
            workstream("auto", "Automations", null),
            workstream("alerts", "Alert Investigations", "auto"),
            workstream("cli", "CLI", "auto"),
          ],
          groups: {
            sec_alerts: "alerts",
            sec_cli: "cli",
          },
          layout: [
            {
              ...node("auto", "Automations", 4),
              lists: false,
              children: [
                node("alerts", "Alert Investigations", 3),
                node("cli", "CLI", 1),
              ],
            },
          ],
        },
        settings: { showRecent: false, showUpNext: false },
      },
    );
    const top = () => slot.getByRole("region", { name: "Automations" });
    await waitFor(() =>
      expect(groupRows(slot, "Automations")).toEqual([
        "Rebase PR",
        "Verify",
        "Triage",
        "Add flags",
      ]),
    );
    expect(
      within(top())
        .queryAllByRole("region")
        .map((r) => r.getAttribute("aria-label")),
    ).toEqual([]);
    const row = within(top())
      .getByRole("link", { name: "Add flags" })
      .closest("li")!;
    expect(row.closest("section")).toBe(top());
    expect(within(row).getByText("CLI")).toBeTruthy();
    expect(row.querySelector("[data-timestamp]")?.textContent).toBe("now");
    slot.lifecycle.unmount();
  });

  it("renders categories as row headings within the same workstream and keeps child threads with their parents", async () => {
    const threads = Array.from({ length: 7 }, (_, i) =>
      sidebarThread(`t${i}`, { title: `Task ${i}`, sectionId: "sec_vertex" }),
    );
    threads.push(
      sidebarThread("child", {
        title: "Delegated task",
        parentThreadId: "t0",
        sectionId: "sec_vertex",
      }),
    );
    const slot = await mount(threads, {
      sections: [section("sec_vertex", "Vertex")],
      settings: { showRecent: false, showUpNext: false },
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
    const group = slot.getByRole("region", { name: "Vertex" });
    expect(
      within(group).getByRole("link", { name: "Delegated task" }),
    ).toBeTruthy();
    expect(within(group).getByRole("link", { name: "Task 6" })).toBeTruthy();
    expect(within(group).getAllByRole("link")).toHaveLength(8);
    const root = within(group)
      .getByRole("link", { name: "Task 0" })
      .closest(".ws-row") as HTMLElement;
    const child = within(group)
      .getByRole("link", { name: "Delegated task" })
      .closest(".ws-row") as HTMLElement;
    const arrival = within(group)
      .getByRole("link", { name: "Task 6" })
      .closest(".ws-row") as HTMLElement;
    const tree = (row: HTMLElement) =>
      row.closest("li")!.parentElement!.closest("li")!;
    expect(tree(child)).toBe(tree(root));
    // A category is a heading over its threads, not a level of nesting: a
    // thread in one sits where a thread outside any category sits, and the
    // heading starts at their titles' edge.
    expect(tree(root).className).toBe(tree(arrival).className);
    expect(root.style.paddingLeft).toBe(arrival.style.paddingLeft);
    const list = root.closest<HTMLElement>(".ws-list")!;
    expect(
      slot.getByRole("heading", { name: "Billing" }).parentElement!.style
        .paddingLeft,
    ).toContain("var(--ws-group-slot-title-inset");
    expect(list.style.getPropertyValue("--ws-group-slot-title-inset")).toBe(
      `${parseFloat(root.style.paddingLeft) + childIndent(8)}px`,
    );
    expect(child.style.paddingLeft).toContain(
      `calc(${parseFloat(root.style.paddingLeft)}px + 1 * var(--ws-group-slot-indent`,
    );
    expect(list.style.getPropertyValue("--ws-group-slot-indent")).toBe(
      `${childIndent(8)}px`,
    );
    slot.lifecycle.unmount();
  });

  it("colors the workstream name and category labels without pills or markers", async () => {
    const threads = Array.from({ length: 6 }, (_, i) =>
      sidebarThread(`t${i}`, { title: `Task ${i}`, sectionId: "sec_ws" }),
    );
    const slot = await mount(threads, {
      sections: [section("sec_ws", "bb › Workstreams Plugin")],
      settings: { showRecent: false, showUpNext: false },
      tree: {
        workstreams: [
          {
            id: "ws",
            name: "bb",
            description: "Product",
            parentId: null,
            aliases: [],
          },
        ],
        groups: { sec_ws: "ws" },
        categories: {
          ws: {
            id: "generation",
            categories: [
              {
                id: "replies",
                name: "Reply Block",
                threadIds: ["t0", "t1", "t2"],
              },
              { id: "sidebar", name: "Sidebar", threadIds: ["t3", "t4", "t5"] },
            ],
          },
        },
      },
    });
    await slot.findByRole("heading", { name: "Reply Block" });
    const group = slot.getByRole("region", { name: "bb › Workstreams Plugin" });
    const header = within(group).getByRole("button", {
      name: "Collapse bb › Workstreams Plugin",
    });
    expect(group.querySelector(".ws-workstream-name")?.textContent).toBe(
      "Workstreams Plugin",
    );
    expect(group.querySelector(".ws-text-prefix")?.textContent).toBe("bb");
    expect(
      Number((group as HTMLElement).style.getPropertyValue("--ws-hue")),
    ).toBe(workstreamHue("sec_ws"));
    expect(group.querySelector(".ws-workstream-tile")).toBeNull();
    expect(
      [...group.querySelectorAll(".ws-category-label")].every(
        (heading) => heading.children.length === 0,
      ),
    ).toBe(true);
    expect(group.querySelector(".ws-category-label")?.textContent).toBe(
      "Reply Block",
    );
    slot.lifecycle.unmount();
  });

  it("colors a one-level workstream's name", async () => {
    const slot = await mount(
      [sidebarThread("v1", { sectionId: "sec_vertex", title: "Vertex task" })],
      {
        sections: [section("sec_vertex", "Vertex")],
        settings: { showRecent: false, showUpNext: false },
      },
    );
    const group = await slot.findByRole("region", { name: "Vertex" });
    expect(group.querySelector(".ws-workstream-name")?.textContent).toBe(
      "Vertex",
    );
    expect(group.querySelector(".ws-workstream-tile")).toBeNull();
    slot.lifecycle.unmount();
  });

  it("keeps small top-level workstreams under their own headers", async () => {
    const slot = await mount(
      [
        sidebarThread("b1", { sectionId: "sec_big", title: "Big one" }),
        sidebarThread("b2", { sectionId: "sec_big", title: "Big two" }),
        sidebarThread("b3", { sectionId: "sec_big", title: "Big three" }),
        sidebarThread("x1", { sectionId: "sec_x", title: "X task" }),
        sidebarThread("y1", { sectionId: "sec_y", title: "Y task" }),
        sidebarThread("z1", { sectionId: "sec_z", title: "Z task" }),
      ],
      {
        sections: [
          section("sec_big", "Big"),
          section("sec_x", "Xylophone"),
          section("sec_y", "Yak"),
          section("sec_z", "Zebra"),
        ],
        settings: { showRecent: false, showUpNext: false },
      },
    );
    await waitFor(() => expect(groupRows(slot, "Yak")).toEqual(["Y task"]));
    expect(
      slot
        .getAllByRole("region")
        .filter((region) => !region.parentElement?.closest("section"))
        .map((region) => region.getAttribute("aria-label")),
    ).toEqual(["Big", "Xylophone", "Yak", "Zebra"]);
    expect(slot.queryByRole("region", { name: "Other" })).toBeNull();
    expect(groupRows(slot, "Xylophone")).toEqual(["X task"]);
    expect(groupRows(slot, "Zebra")).toEqual(["Z task"]);
    const row = within(slot.getByRole("region", { name: "Yak" }))
      .getByRole("link", { name: "Y task" })
      .closest("li")!;
    expect(within(row).queryByText("Yak")).toBeNull();
    expect(row.querySelector("[data-timestamp]")?.textContent).toBe("now");
    expect(slot.getByRole("button", { name: "Focus on Yak" })).toBeTruthy();
    slot.lifecycle.unmount();
  });

  it("applies the playground spacing, row heights, and inline boundary gaps", async () => {
    const slot = await mount(
      [
        sidebarThread("a1", {
          sectionId: "sec_studio_app",
          title: "Studio App thread",
        }),
        sidebarThread("a2", {
          sectionId: "sec_studio_app",
          parentThreadId: "a1",
          title: "Studio App child",
        }),
        sidebarThread("w1", {
          sectionId: "sec_studio_ws",
          title: "Studio Workstreams thread",
        }),
        sidebarThread("c1", {
          sectionId: "sec_tools_cli",
          title: "Tools CLI thread",
        }),
        sidebarThread("p1", {
          sectionId: "sec_prompting",
          title: "Prompting thread",
        }),
        sidebarThread("q1", {
          sectionId: "sec_quality",
          title: "Quality thread",
        }),
      ],
      {
        sections: [
          section("sec_studio_app", "Studio › App"),
          section("sec_studio_ws", "Studio › Workstreams"),
          section("sec_tools_cli", "Tools › CLI"),
          section("sec_prompting", "Prompting"),
          section("sec_quality", "Quality"),
        ],
        settings: { showRecent: false, showUpNext: false },
      },
    );
    await waitFor(() =>
      expect(groupRows(slot, "Studio › App")).toEqual([
        "Studio App thread",
        "Studio App child",
      ]),
    );

    // Section heading: Workstreams
    const heading = slot.getByRole("heading", { name: "Workstreams" });
    expect(heading.parentElement?.style.height).toBe("13px");
    expect(heading.parentElement?.style.marginTop).toBe("8px");
    expect(heading.parentElement?.style.marginBottom).toBe("9px");
    expect(heading.parentElement?.style.paddingLeft).toBe("10px");

    // Workstream header: 22px tall, its chevron a 20px target after the name
    const studioApp = slot.getByRole("region", { name: "Studio › App" });
    const studioAppHeader = within(studioApp).getByRole("button", {
      name: "Collapse Studio › App",
    });
    const studioAppRow = studioAppHeader.closest(".group\\/row") as HTMLElement;
    expect(studioAppRow.style.height).toBe("22px");
    expect(studioAppRow.className).not.toContain("hover:bg-sidebar-accent");
    expect(studioAppHeader.className).toContain("size-5");
    // One arrow that turns as the group opens, like BB's own sidebar, rather
    // than an icon swapped for another, transitioning CSS `rotate` (which
    // Tailwind v4's `rotate-90` sets).
    const chevron = studioAppHeader.querySelector(
      '[data-icon="ChevronRight"]',
    )!;
    expect(chevron.getAttribute("class")).toContain(
      "transition-[color,rotate]",
    );
    expect(chevron.classList.contains("rotate-90")).toBe(true);

    // Thread row heights: compact root and nested child rows share one uniform 24px height (h-6)
    const rootRow = within(studioApp)
      .getByRole("link", { name: "Studio App thread" })
      .closest(".ws-row") as HTMLElement;
    expect(rootRow.className).toContain("h-6");
    const childRow = within(studioApp)
      .getByRole("link", { name: "Studio App child" })
      .closest(".ws-row") as HTMLElement;
    expect(childRow.className).toContain("h-6");

    // Workstream gaps (alphabetical order: Prompting, Quality, Studio: App, Studio: Workstreams, Tools: CLI):
    const prompting = slot.getByRole("region", { name: "Prompting" });
    const quality = slot.getByRole("region", { name: "Quality" });
    const studioWs = slot.getByRole("region", { name: "Studio › Workstreams" });
    const toolsCli = slot.getByRole("region", { name: "Tools › CLI" });

    // Prompting is first (marginTop 0)
    expect(parseFloat((prompting as HTMLElement).style.marginTop || "0")).toBe(
      0,
    );

    // Quality follows Prompting (neither has inline parent -> other boundary -> 9px gap)
    expect(parseFloat((quality as HTMLElement).style.marginTop)).toBe(9);

    // Studio: App follows Quality (diff owner -> inline boundary -> 22px gap)
    expect(parseFloat((studioApp as HTMLElement).style.marginTop)).toBe(22);

    // Studio › Workstreams follows Studio › App (same parent "Studio" -> 9px gap)
    expect(parseFloat((studioWs as HTMLElement).style.marginTop)).toBe(9);

    // Tools: CLI follows Studio: Workstreams (different parent -> inline boundary -> 22px gap)
    expect(parseFloat((toolsCli as HTMLElement).style.marginTop)).toBe(22);

    // Collapse Studio: Workstreams and verify Tools: CLI gap drops to 4px (collapsed inline boundary)
    const studioWsHeader = within(studioWs).getByRole("button", {
      name: "Collapse Studio › Workstreams",
    });
    fireEvent.click(studioWsHeader);
    await waitFor(() =>
      expect(parseFloat((toolsCli as HTMLElement).style.marginTop)).toBe(4),
    );

    slot.lifecycle.unmount();
  });
});
