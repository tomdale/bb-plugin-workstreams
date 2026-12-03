import {
  mountOneWorkstream as mount,
  mountOneWorkstreamWithBands as mountWithBands,
} from "./sidebar-action-fixture.tsx";
// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { section as sidebarSection, sidebarThread } from "./fixtures.ts";
import { hintText } from "./hints.ts";
import {
  snoozeSettings,
  thirtyMinutes,
  threeHours,
  weekend,
} from "./sidebar-fixture.tsx";
beforeEach(() => {
  window.localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("row hover buttons", () => {
  const rowOf = async (slot: Awaited<ReturnType<typeof mount>>) =>
    (
      await waitFor(() =>
        within(slot.getByRole("region", { name: "Alpha" })).getByRole("link", {
          name: "Parent task",
        }),
      )
    ).parentElement!;

  const snoozeButton = (row: HTMLElement) =>
    within(row).getByRole("button", { name: /^Snooze until/ });

  it("cancels a passing hover, then opens presets without moving focus and closes after leaving", async () => {
    const slot = await mount(undefined, {
      settings: { showRecent: false },
      snoozePrefs: snoozeSettings(thirtyMinutes, weekend),
    });
    const composer = document.createElement("textarea");
    document.body.append(composer);
    composer.focus();
    try {
      const button = snoozeButton(await rowOf(slot));
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      fireEvent.pointerEnter(button, { pointerType: "mouse" });
      fireEvent.pointerLeave(button, { pointerType: "mouse" });
      await act(async () => vi.advanceTimersByTimeAsync(500));
      expect(screen.queryByRole("menu")).toBeNull();
      fireEvent.pointerEnter(button, { pointerType: "mouse" });
      await act(async () => vi.advanceTimersByTimeAsync(349));
      expect(screen.queryByRole("menu")).toBeNull();
      await act(async () => vi.advanceTimersByTimeAsync(1));
      const menu = screen.getByRole("menu");
      expect(document.activeElement).toBe(composer);
      expect(button.getAttribute("data-state")).toBe("open");
      expect(
        within(menu)
          .getAllByRole("menuitem")
          .map((item) => item.textContent),
      ).toEqual([
        expect.stringMatching(/^30 minutes/),
        expect.stringMatching(/^This weekend/),
        "Custom…",
      ]);
      fireEvent.pointerLeave(button, { pointerType: "mouse" });
      fireEvent.pointerEnter(menu, { pointerType: "mouse" });
      await act(async () => vi.advanceTimersByTimeAsync(300));
      expect(screen.queryByRole("menu")).not.toBeNull();
      fireEvent.pointerLeave(menu, { pointerType: "mouse" });
      await act(async () => vi.advanceTimersByTimeAsync(199));
      expect(screen.queryByRole("menu")).not.toBeNull();
      await act(async () => vi.advanceTimersByTimeAsync(1));
      expect(screen.queryByRole("menu")).toBeNull();
      fireEvent.pointerEnter(button, { pointerType: "mouse" });
      await act(async () => vi.advanceTimersByTimeAsync(350));
      fireEvent.click(
        within(screen.getByRole("menu")).getByRole("menuitem", {
          name: /^30 minutes/,
        }),
      );
      await act(async () => vi.advanceTimersByTimeAsync(300));
      expect(screen.queryByRole("menu")).toBeNull();
      expect(
        slot.inspection.rpcCalls.find((call) => call.method === "snooze")
          ?.input,
      ).toMatchObject({ threadIds: ["parent"] });
    } finally {
      composer.remove();
      slot.lifecycle.unmount();
    }
  });

  it("snoozes on click, and opens the menu from the keyboard with ArrowDown", async () => {
    const slot = await mount(undefined, { settings: { showRecent: false } });
    const button = snoozeButton(await rowOf(slot));
    button.focus();
    fireEvent.keyDown(button, { key: "ArrowDown" });
    const menu = await screen.findByRole("menu");
    const [first, second] = within(menu).getAllByRole("menuitem");
    await waitFor(() => expect(document.activeElement).toBe(first));
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(menu, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    await waitFor(() =>
      expect(slot.inspection.rpcCalls.some((c) => c.method === "snooze")).toBe(
        true,
      ),
    );
    slot.lifecycle.unmount();
  });

  it("opens the Custom… dialog from the hover menu and snoozes until there's an update", async () => {
    const slot = await mount(undefined, {
      settings: { showRecent: false },
      snoozePrefs: snoozeSettings(thirtyMinutes),
    });
    const button = snoozeButton(await rowOf(slot));
    button.focus();
    fireEvent.keyDown(button, { key: "ArrowDown" });
    const menu = await screen.findByRole("menu");
    const custom = within(menu).getByRole("menuitem", { name: "Custom…" });
    // Arrow keys move among the menu's items, ending on Custom….
    fireEvent.keyDown(menu, { key: "End" });
    expect(document.activeElement).toBe(custom);
    fireEvent.click(custom);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("radio", { name: "On update" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Snooze" }));
    await waitFor(() =>
      expect(
        slot.inspection.rpcCalls.find((c) => c.method === "snooze")?.input,
      ).toMatchObject({ threadIds: ["parent"], until: null }),
    );
    slot.lifecycle.unmount();
  });

  it("pins and unpins a thread from its row hover button", async () => {
    const slot = await mount(
      [sidebarThread("parent", { sectionId: "sec_a", title: "Parent task" })],
      {
        settings: { showRecent: false },
        sdk: {
          threads: {
            pin: async () => ({ id: "parent" }) as never,
          },
        },
      },
    );
    const row = await rowOf(slot);
    fireEvent.click(within(row).getByRole("button", { name: "Pin" }));
    await waitFor(() =>
      expect(slot.inspection.sdkCalls).toContainEqual({
        method: "threads.pin",
        args: [{ threadId: "parent" }],
      }),
    );
    slot.lifecycle.unmount();
  });

  it("hides individual row hover buttons when turned off in Threads settings", async () => {
    const slot = await mount(undefined, {
      settings: { showRecent: false },
      threadPrefs: {
        showRowPinButton: false,
        showRowArchiveButton: false,
      },
    });
    const row = await rowOf(slot);
    await waitFor(() =>
      expect(within(row).queryByRole("button", { name: "Pin" })).toBeNull(),
    );
    expect(within(row).queryByRole("button", { name: "Archive" })).toBeNull();
    expect(snoozeButton(row)).toBeTruthy();
    slot.lifecycle.unmount();
  });

  it("puts the age right after the title and pin, snooze, and archive at the end", async () => {
    const slot = await mount(undefined, { settings: { showRecent: false } });
    const row = await rowOf(slot);
    expect(
      within(row)
        .getAllByRole("button")
        .map((b) => b.getAttribute("aria-label"))
        .filter(
          (label) =>
            label === "Pin" ||
            label === "Archive" ||
            /^Snooze/.test(label ?? ""),
        ),
    ).toEqual(["Pin", expect.stringMatching(/^Snooze until/), "Archive"]);
    const age = row.querySelector("[data-timestamp]")!;
    expect(age.textContent).toBe("now");
    expect(age.previousElementSibling!.textContent).toBe("Parent task");
    // The hover buttons are the row's last element, as on a header.
    expect(
      row.lastElementChild!.contains(
        within(row).getByRole("button", { name: "Archive" }),
      ),
    ).toBe(true);
    slot.lifecycle.unmount();
  });

  it.each([false, true])(
    "keeps a populated workstream's Focus after its hover-only actions (focused: %s)",
    async (focused) => {
      const slot = await mount(
        [
          sidebarThread("parent", { sectionId: "sec_a", title: "Parent task" }),
          sidebarThread("kid", {
            parentThreadId: "parent",
            sectionId: "sec_a",
            title: "Kid task",
          }),
        ],
        {
          settings: { showRecent: false },
          order: {
            workstreams: [],
            threads: {},
            focused: focused ? ["sec_a"] : [],
          },
        },
      );
      if (focused)
        await slot.findByRole("button", { name: "Stop focusing on Alpha" });
      const header = (await rowOf(slot))
        .closest("section")!
        .querySelector(".group\\/row")!;
      const actions = within(header as HTMLElement)
        .getAllByRole("button")
        // After the name, which opens the Overview, and the fold chevron.
        .slice(2);
      expect(
        actions.map((button) => button.getAttribute("aria-label")),
      ).toEqual([
        "New work in Alpha",
        expect.stringMatching(/^Snooze 2 threads in Alpha until/),
        focused ? "Stop focusing on Alpha" : "Focus on Alpha",
      ]);
      expect(actions[2]!.hasAttribute("data-revealed")).toBe(focused);
      slot.lifecycle.unmount();
    },
  );

  it("keeps only a focused workstream's Focus in view, and draws no workstream without threads", async () => {
    const slot = await mount(
      [
        sidebarThread("alpha", { sectionId: "sec_a", title: "Alpha task" }),
        sidebarThread("beta", { sectionId: "sec_b", title: "Beta task" }),
      ],
      {
        settings: { showRecent: false, showUpNext: false },
        sections: [
          sidebarSection("sec_a", "Alpha"),
          sidebarSection("sec_b", "Beta"),
          sidebarSection("sec_z", "Zeta"),
        ],
        order: { workstreams: [], threads: {}, focused: ["sec_b"] },
      },
    );
    const revealed = () =>
      [...slot.container.querySelectorAll("button[data-revealed]")].map((b) =>
        b.getAttribute("aria-label"),
      );
    await waitFor(() => expect(revealed()).toEqual(["Stop focusing on Beta"]));
    fireEvent.click(
      slot.getByRole("button", { name: /^Show other workstreams/ }),
    );
    await slot.findByRole("region", { name: "Alpha" });
    // Nothing among the revealed workstreams stays in view on its own.
    expect(revealed()).toEqual(["Stop focusing on Beta"]);
    expect(slot.queryByRole("region", { name: "Zeta" })).toBeNull();
    slot.lifecycle.unmount();
  });

  it("offers New work on a Dormant workstream, as on any other", async () => {
    const long = Date.now() - 60 * 24 * 3_600_000;
    const slot = await mount(
      [
        sidebarThread("old", {
          sectionId: "sec_b",
          title: "Old task",
          latestAttentionAt: long,
        }),
      ],
      {
        activeThreadId: null,
        settings: { showRecent: false },
        sections: [sidebarSection("sec_b", "Beta")],
      },
    );
    fireEvent.click(
      await waitFor(() => slot.getByRole("button", { name: /^Dormant/ })),
    );
    const beta = within(slot.getByRole("region", { name: "Beta" }));
    expect(beta.getByRole("button", { name: "Focus on Beta" })).toBeTruthy();
    expect(beta.getByRole("button", { name: "New work in Beta" })).toBeTruthy();
    slot.lifecycle.unmount();
  });

  it("cancels a passing hint hover and ignores pointer focus", async () => {
    const slot = await mount(undefined, { settings: { showRecent: false } });
    const archive = within(await rowOf(slot)).getByRole("button", {
      name: "Archive",
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.pointerMove(archive, { pointerType: "mouse" });
    await act(async () => vi.advanceTimersByTimeAsync(499));
    fireEvent.pointerLeave(archive, { pointerType: "mouse" });
    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(screen.queryByRole("tooltip")).toBeNull();

    fireEvent.pointerDown(document, { pointerType: "mouse" });
    fireEvent.focus(archive);
    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.blur(archive);
    fireEvent.keyDown(document, { key: "Tab" });
    fireEvent.focus(archive);
    expect(screen.getByRole("tooltip").textContent).toBe("Archive");
    slot.lifecycle.unmount();
  });

  it("keeps the hint skip delay and quiets a menu until its trigger loses hover", async () => {
    const slot = await mount(undefined, { settings: { showRecent: false } });
    const sort = await slot.findByRole("button", { name: "Sort workstreams" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fireEvent.pointerMove(sort, { pointerType: "mouse" });
    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(screen.getByRole("tooltip").textContent).toBe("Sort workstreams");

    fireEvent.blur(sort);
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.pointerLeave(sort, { pointerType: "mouse" });
    await act(async () => vi.advanceTimersByTimeAsync(100));
    fireEvent.pointerMove(sort, { pointerType: "mouse" });
    expect(screen.getByRole("tooltip").textContent).toBe("Sort workstreams");

    fireEvent.pointerDown(sort, { pointerType: "mouse", button: 0 });
    fireEvent.click(sort);
    expect(screen.getByRole("menu", { name: "Sort workstreams" })).toBeTruthy();
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.keyDown(screen.getByRole("menu", { name: "Sort workstreams" }), {
      key: "Escape",
    });
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(screen.queryByRole("menu")).toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(screen.queryByRole("tooltip")).toBeNull();

    fireEvent.pointerLeave(sort, { pointerType: "mouse" });
    fireEvent.pointerMove(sort, { pointerType: "mouse" });
    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(screen.getByRole("tooltip").textContent).toBe("Sort workstreams");
    slot.lifecycle.unmount();
  });

  it("names the view menus and archive action in hints", async () => {
    const slot = await mountWithBands(undefined, {
      settings: { showUpNext: false },
    });
    const recent = await slot.findByRole("button", { name: "Recents options" });
    const sort = slot.getByRole("button", { name: "Sort workstreams" });
    const archive = within(await rowOf(slot)).getByRole("button", {
      name: "Archive",
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    for (const [target, name] of [
      [recent, "Recents options"],
      [sort, "Sort workstreams"],
      [archive, "Archive"],
    ] as const)
      expect(await hintText(target)).toBe(name);
    slot.lifecycle.unmount();
  });
});
