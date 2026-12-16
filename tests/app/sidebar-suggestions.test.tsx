import { mount } from "./sidebar-fixture.tsx";
// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SuggestionsStateWire } from "../../src/server/contract.ts";
import { SuggestionMiniatures } from "../../src/app/sidebar/SuggestionMiniatures.tsx";
import type { Miniature } from "../../src/app/sidebar/suggestionMiniatures.ts";
import { suggestionCountLabel } from "../../src/app/sidebar/SuggestionsChip.tsx";

type Suggestion = SuggestionsStateWire["suggestions"][number];

beforeEach(() => {
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const place = (name: string) => [{ name, created: false }];
const suggestion = (
  id: string,
  headline: string,
  change: Suggestion["change"],
  delta: Suggestion["delta"] = null,
  problem: string | null = null,
  reason = "",
  arrivals: Suggestion["arrivals"] = [],
): Suggestion => ({
  id,
  kind: "edit",
  summary: headline,
  reason,
  status: "pending",
  at: 0,
  decidedAt: null,
  problem,
  change,
  delta,
  headline,
  arrivals,
  traceId: null,
});

const merge = suggestion(
  "merge",
  "Merge Alpha into Beta",
  {
    op: "merge",
    moves: [
      {
        from: place("Alpha"),
        to: place("Beta"),
        threads: [{ id: "parent", title: "Parent task" }],
        carried: 0,
      },
    ],
  },
  {
    workstreams: [],
    removed: ["alpha"],
    assignments: [{ threadId: "parent", workstreamId: "beta" }],
    held: [{ threadId: "parent", workstreamId: "alpha", title: "Parent task" }],
    archived: 0,
    touched: [],
  },
);
const rename = suggestion(
  "rename",
  "Rename Beta to Beta site",
  {
    op: "rename",
    moves: [
      {
        from: place("Beta"),
        to: place("Beta site"),
        threads: [],
        carried: 1,
      },
    ],
  },
  {
    workstreams: [{ id: "beta", name: "Beta site", parentId: null }],
    removed: [],
    assignments: [],
    held: [{ threadId: "beta", workstreamId: "beta", title: "Beta task" }],
    archived: 0,
    touched: [],
  },
);
const third = suggestion(
  "third",
  "Move “Loose task” to Beta",
  {
    op: "move-thread",
    moves: [
      {
        from: null,
        to: place("Beta"),
        threads: [{ id: "loose", title: "Loose task" }],
        carried: 0,
      },
    ],
  },
  {
    workstreams: [],
    removed: [],
    assignments: [{ threadId: "loose", workstreamId: "beta" }],
    held: [{ threadId: "beta", workstreamId: "beta", title: "Beta task" }],
    archived: 0,
    touched: [],
  },
);
const outdated = suggestion(
  "old",
  "Move Infra into Platform",
  null,
  null,
  "Infra no longer exists.",
);

const stateOf = (suggestions: Suggestion[]): SuggestionsStateWire => ({
  suggestions,
  running: false,
  lastRunAt: null,
  error: null,
});

/** Alpha and Beta, with the sidebar's threads in them; "loose" is in Other. */
const tree = {
  workstreams: [
    {
      id: "alpha",
      name: "Alpha",
      description: "",
      parentId: null,
      aliases: [],
    },
    { id: "beta", name: "Beta", description: "", parentId: null, aliases: [] },
  ],
  groups: { sec_a: "alpha", sec_b: "beta" },
};
const assignments = { root: "alpha", beta: "beta" };

async function open(
  suggestions: Suggestion[],
  rpc: Record<string, (input: unknown) => unknown> = {},
  options: { realtime?: boolean } = {},
) {
  const slot = await mount(undefined, {
    pendingSuggestions: suggestions.length,
    tree,
    assignments,
    rpc: { suggestions: () => ({ state: stateOf(suggestions) }), ...rpc },
    ...options,
  });
  const count = await slot.findByRole("button", {
    name: suggestionCountLabel(suggestions.length),
  });
  fireEvent.click(count);
  const dialog = await slot.findByRole("dialog", {
    name: "Organizing suggestions",
  });
  const review = within(dialog);
  // Wait for the initial suggestions RPC (started by SuggestionsReview's
  // effect) to settle before callers query dialog content synchronously.
  await waitFor(() => expect(review.queryByText("Loading…")).toBeNull());
  return { slot, count, dialog, review };
}

/** The sentences of the list, top to bottom. */
const rows = (review: ReturnType<typeof within>) =>
  review
    .getAllByRole("listitem")
    .map((item: HTMLElement) => item.textContent?.replace(/\s+/g, " ").trim());

const decideResult = (
  state: Suggestion[],
  applied: string[],
  entries: Record<string, string> = {},
) => ({ applied, failed: [], entries, state: stateOf(state) });

it("shows the waiting count on the Workstreams heading", async () => {
  const slot = await mount(undefined, { pendingSuggestions: 1 });
  await slot.findByRole("button", { name: "1 suggestion" });
});

it("shows no count when nothing waits", async () => {
  const slot = await mount();
  await slot.findByRole("heading", { name: "Workstreams" });
  expect(slot.queryByRole("button", { name: /suggestion/ })).toBeNull();
});

it("lists each suggestion as a sentence, the first selected and titling the pane", async () => {
  const { review } = await open([merge, rename, outdated]);
  expect(rows(review)).toEqual([
    "Merge Alpha into Beta",
    "Rename Beta to Beta site",
  ]);
  const first = review.getByRole("button", { name: "Merge Alpha into Beta" });
  expect(first.getAttribute("aria-current")).toBe("true");
  expect(
    review
      .getByRole("button", { name: "Rename Beta to Beta site" })
      .getAttribute("aria-current"),
  ).toBe("false");
  expect(
    review.getByRole("heading", { name: "Merge Alpha into Beta" }),
  ).toBeTruthy();
  expect(
    review.getByRole("button", { name: "Accept: Merge Alpha into Beta" }),
  ).toBeTruthy();
  expect(
    review.getByRole("button", { name: "Decline: Merge Alpha into Beta" }),
  ).toBeTruthy();
  // Out-of-date suggestions are counted, not listed.
  expect(review.queryByText("Move Infra into Platform")).toBeNull();
  expect(review.getByText("1 out of date")).toBeTruthy();
  expect(review.getByRole("button", { name: "Dismiss" })).toBeTruthy();
});

it("dismisses out-of-date suggestions from the footer without disturbing open ones", async () => {
  const decidedCalls: { ids: string[]; decision: string }[] = [];
  const { review } = await open([merge, rename, outdated], {
    suggestionsDecide: (input) => {
      const call = input as { ids: string[]; decision: "accept" | "decline" };
      decidedCalls.push(call);
      return {
        applied: call.ids,
        failed: [],
        entries: {},
        state: stateOf([merge, rename]),
      };
    },
  });
  expect(review.getByText("1 out of date")).toBeTruthy();
  fireEvent.click(review.getByRole("button", { name: "Dismiss" }));
  await waitFor(() => expect(review.queryByText("1 out of date")).toBeNull());
  expect(decidedCalls).toEqual([{ ids: [outdated.id], decision: "decline" }]);
  // Open suggestions stay intact and selectable.
  expect(
    review.getByRole("heading", { name: "Merge Alpha into Beta" }),
  ).toBeTruthy();
  expect(rows(review)).toEqual([
    "Merge Alpha into Beta",
    "Rename Beta to Beta site",
  ]);
});

it("gives the keys on the buttons", async () => {
  const { review } = await open([merge, rename]);
  const accept = review.getByRole("button", {
    name: "Accept: Merge Alpha into Beta",
  });
  expect(accept.getAttribute("aria-keyshortcuts")).toBe("A");
  expect(accept.textContent).toContain("A");
  expect(
    review.getByRole("button", { name: "Decline: Merge Alpha into Beta" })
      .textContent,
  ).toContain("D");
});

it("reads the suggestions when the pointer reaches the count, so the modal opens complete", async () => {
  const read = vi.fn(() => ({ state: stateOf([merge, rename]) }));
  const slot = await mount(undefined, {
    pendingSuggestions: 2,
    rpc: { suggestions: read },
  });
  const count = await slot.findByRole("button", { name: "2 suggestions" });
  expect(read).not.toHaveBeenCalled();
  fireEvent.pointerEnter(count);
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  // Let the read land before the click, as it does in the moment before one.
  await new Promise((resolve) => setTimeout(resolve, 20));
  fireEvent.click(count);
  const review = within(
    await slot.findByRole("dialog", { name: "Organizing suggestions" }),
  );
  // The first frame already has the suggestions, not a loading line.
  expect(review.queryByText("Loading…")).toBeNull();
  expect(
    review.getByRole("button", { name: "Merge Alpha into Beta" }),
  ).toBeTruthy();
  // Opening right after the read does not read again.
  expect(read).toHaveBeenCalledTimes(1);
});

it("draws the sidebar now and after accepting the selected change", async () => {
  const { review, dialog } = await open([merge, rename]);
  // The drawing in words; its ribbons carry the threads that move.
  expect(
    dialog.textContent?.includes("Merge Alpha into Beta. 1 thread to Beta."),
  ).toBe(true);
  expect(review.getByText("Now")).toBeTruthy();
  expect(review.getByText("After accepting")).toBeTruthy();
  const ribbon = review.getByRole("button", {
    name: "1 thread to Beta: Parent task",
  });
  // On desktop, the moving thread titles show by default beside the ribbon.
  const card = review.getByRole("region", { name: "Moving threads" });
  expect(within(card).getByText("Parent task")).toBeTruthy();
  expect(within(card).getByText("1 thread")).toBeTruthy();
  // Hovering and leaving keeps the default list visible on desktop.
  fireEvent.mouseEnter(ribbon);
  expect(within(card).getByText("Parent task")).toBeTruthy();
  fireEvent.mouseLeave(ribbon);
  expect(
    within(review.getByRole("region", { name: "Moving threads" })).getByText(
      "Parent task",
    ),
  ).toBeTruthy();
  // Thin ribbons expand their transparent hit path vertically above the visual ribbon.
  const visual = dialog.querySelector<SVGPathElement>(".ws-mini-ribbon")!;
  expect(visual.getAttribute("d")).not.toBe(ribbon.getAttribute("d"));
});

it("keeps compact thread titles as an on-hover tooltip so they don't cover the drawing", async () => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("max-width: 767px"),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
    onchange: null,
  }));
  const { review } = await open([merge]);
  expect(review.queryByRole("tooltip")).toBeNull();
  const ribbon = review.getByRole("button", {
    name: "1 thread to Beta: Parent task",
  });
  fireEvent.mouseEnter(ribbon);
  const card = review.getByRole("tooltip");
  expect(within(card).getByText("Parent task")).toBeTruthy();
  fireEvent.mouseLeave(ribbon);
  expect(review.queryByRole("tooltip")).toBeNull();
});

it("says so when a change moves no thread, and lists planned moves and arrivals when delta is null", async () => {
  const quiet = suggestion("quiet", "Create Ops", merge.change, {
    workstreams: [{ id: "new:/ops", name: "Ops", parentId: null }],
    removed: [],
    assignments: [],
    held: [],
    archived: 0,
    touched: [],
  });
  const undrawn = suggestion(
    "undrawn",
    "Split Alpha into Triage and Fixes",
    {
      op: "split",
      moves: [
        {
          from: place("Alpha"),
          to: [
            { name: "Alpha", created: false },
            { name: "Triage", created: true },
          ],
          threads: [{ id: "parent", title: "Parent task" }],
          carried: 0,
        },
        {
          from: place("Alpha"),
          to: [
            { name: "Alpha", created: false },
            { name: "Fixes", created: true },
          ],
          threads: [{ id: "bug-1", title: "Fix login timeout" }],
          carried: 0,
        },
      ],
    },
    null,
    null,
    "Separates incoming triage from active bug fixes.",
    [{ id: "new-1", title: "Investigate webhook retry" }],
  );
  const { review, dialog } = await open([quiet, undrawn]);
  // Sorted by weight: undrawn (2 threads) is selected first.
  expect(
    review.queryByText("The sidebar can't be drawn for this suggestion."),
  ).toBeNull();
  const moves = within(review.getByRole("list", { name: "Planned moves" }));
  expect(moves.getByText("Parent task")).toBeTruthy();
  expect(moves.getByText("Fix login timeout")).toBeTruthy();
  expect(moves.getAllByText("new")).toHaveLength(2);
  const arrivalsSection = within(
    review.getByRole("region", { name: "Threads that joined since" }),
  );
  expect(
    arrivalsSection.getByText(
      "Accepting also places 1 thread that joined since:",
    ),
  ).toBeTruthy();
  expect(arrivalsSection.getByText("Investigate webhook retry")).toBeTruthy();
  // It can still be decided.
  expect(
    (
      review.getByRole("button", {
        name: "Accept: Split Alpha into Triage and Fixes",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(false);
  fireEvent.click(review.getByRole("button", { name: "Create Ops" }));
  expect(dialog.textContent).toContain("No thread moves.");
});

it("steps between changes with J and K and the arrow keys", async () => {
  const { review } = await open([merge, rename, third]);
  const selected = () =>
    review
      .getAllByRole("button")
      .find((b) => b.getAttribute("aria-current") === "true")?.textContent;
  // Focus follows the selection, so the arrow keys continue from the row.
  const settle = () =>
    waitFor(() => expect(document.activeElement?.textContent).toBe(selected()));
  await settle();
  expect(selected()).toBe("Merge Alpha into Beta");
  await userEvent.keyboard("j");
  expect(selected()).toBe("Rename Beta to Beta site");
  expect(
    review.getByRole("heading", { name: "Rename Beta to Beta site" }),
  ).toBeTruthy();
  await settle();
  await userEvent.keyboard("k");
  expect(selected()).toBe("Merge Alpha into Beta");
  await settle();
  await userEvent.keyboard("k");
  expect(selected()).toBe("Move “Loose task” to Beta");
  await settle();
  await userEvent.keyboard("{ArrowDown}");
  expect(selected()).toBe("Merge Alpha into Beta");
  await settle();
  await userEvent.keyboard("{ArrowUp}");
  expect(selected()).toBe("Move “Loose task” to Beta");
});

it("selects a change when its row is clicked", async () => {
  const { review } = await open([merge, rename]);
  fireEvent.click(
    review.getByRole("button", { name: "Rename Beta to Beta site" }),
  );
  expect(
    review.getByRole("heading", { name: "Rename Beta to Beta site" }),
  ).toBeTruthy();
});

it("leaves suggestions waiting when closed", async () => {
  const decide = vi.fn();
  const { slot, count, review } = await open([merge, rename], {
    suggestionsDecide: decide,
  });
  await userEvent.keyboard("{Escape}");
  await waitFor(() =>
    expect(
      slot.queryByRole("dialog", { name: "Organizing suggestions" }),
    ).toBeNull(),
  );
  fireEvent.click(count);
  const again = within(
    await slot.findByRole("dialog", { name: "Organizing suggestions" }),
  );
  await again.findByRole("button", { name: "Merge Alpha into Beta" });
  fireEvent.click(again.getByRole("button", { name: "Close" }));
  await waitFor(() =>
    expect(
      slot.queryByRole("dialog", { name: "Organizing suggestions" }),
    ).toBeNull(),
  );
  expect(decide).not.toHaveBeenCalled();
  expect(review).toBeTruthy();
});

it("accepts the selected change with A: its row keeps its place, with Undo, and the next is selected", async () => {
  const decide = vi.fn((_input: unknown) =>
    decideResult([{ ...merge, status: "accepted" }, rename, third], ["merge"], {
      merge: "entry",
    }),
  );
  const { review } = await open([merge, rename, third], {
    suggestionsDecide: decide,
  });
  await userEvent.keyboard("a");
  await waitFor(() =>
    expect(decide).toHaveBeenCalledWith({ ids: ["merge"], decision: "accept" }),
  );
  const undo = await review.findByRole("button", { name: /Undo/ });
  // The latest decision shows the key that undoes it.
  expect(undo.textContent).toContain("U");
  // Nothing below the decided row moved.
  expect(rows(review)).toEqual([
    "Accepted: Merge Alpha into BetaUndoU",
    "Rename Beta to Beta site",
    "Move “Loose task” to Beta",
  ]);
  expect(
    review
      .getByRole("button", { name: "Rename Beta to Beta site" })
      .getAttribute("aria-current"),
  ).toBe("true");
  expect(
    review.getByRole("heading", { name: "Rename Beta to Beta site" }),
  ).toBeTruthy();
});

it("declines the selected change with D", async () => {
  const decide = vi.fn((_input: unknown) =>
    decideResult([{ ...merge, status: "declined" }, rename], ["merge"]),
  );
  const { review } = await open([merge, rename], { suggestionsDecide: decide });
  await userEvent.keyboard("d");
  await waitFor(() =>
    expect(decide).toHaveBeenCalledWith({
      ids: ["merge"],
      decision: "decline",
    }),
  );
  await review.findByText("Merge Alpha into Beta", { selector: "span" });
  expect(rows(review)[0]).toContain("Declined: Merge Alpha into Beta");
});

it("decides with the buttons too", async () => {
  const decide = vi.fn((_input: unknown) =>
    decideResult([merge, { ...rename, status: "accepted" }], ["rename"], {
      rename: "entry",
    }),
  );
  const { review } = await open([merge, rename], { suggestionsDecide: decide });
  fireEvent.click(
    review.getByRole("button", { name: "Rename Beta to Beta site" }),
  );
  fireEvent.click(
    review.getByRole("button", { name: "Accept: Rename Beta to Beta site" }),
  );
  await waitFor(() =>
    expect(decide).toHaveBeenCalledWith({
      ids: ["rename"],
      decision: "accept",
    }),
  );
});

it("undoes the latest decision with U, putting the change back up for review", async () => {
  const decide = vi.fn((_input: unknown) =>
    decideResult([{ ...merge, status: "accepted" }, rename], ["merge"], {
      merge: "entry",
    }),
  );
  const reopen = vi.fn((_input: unknown) => ({
    state: stateOf([merge, rename]),
  }));
  const { review } = await open([merge, rename], {
    suggestionsDecide: decide,
    suggestionsReopen: reopen,
  });
  await userEvent.keyboard("a");
  await review.findByRole("button", { name: /Undo/ });
  await userEvent.keyboard("u");
  await waitFor(() =>
    expect(reopen).toHaveBeenCalledWith({ id: "merge", entryId: "entry" }),
  );
  await review.findByRole("button", { name: "Accept: Merge Alpha into Beta" });
  expect(
    review
      .getByRole("button", { name: "Merge Alpha into Beta" })
      .getAttribute("aria-current"),
  ).toBe("true");
});

it("undoes a decision with its Undo button", async () => {
  const decide = vi.fn((_input: unknown) =>
    decideResult([{ ...merge, status: "accepted" }, rename], ["merge"], {
      merge: "entry",
    }),
  );
  const reopen = vi.fn((_input: unknown) => ({
    state: stateOf([merge, rename]),
  }));
  const { review } = await open([merge, rename], {
    suggestionsDecide: decide,
    suggestionsReopen: reopen,
  });
  fireEvent.click(
    await review.findByRole("button", {
      name: "Accept: Merge Alpha into Beta",
    }),
  );
  fireEvent.click(await review.findByRole("button", { name: /Undo/ }));
  await waitFor(() =>
    expect(reopen).toHaveBeenCalledWith({ id: "merge", entryId: "entry" }),
  );
});

it("dims a decided row once its Undo has gone, and closes after the last one", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const decide = vi.fn((_input: unknown) =>
    decideResult([{ ...merge, status: "accepted" }, rename], ["merge"], {
      merge: "entry",
    }),
  );
  const decideRest = vi.fn((_input: unknown) =>
    decideResult(
      [
        { ...merge, status: "accepted" },
        { ...rename, status: "declined" },
      ],
      ["rename"],
    ),
  );
  let calls = 0;
  const { slot, review } = await open([merge, rename], {
    suggestionsDecide: (input: unknown) =>
      ++calls === 1 ? decide(input) : decideRest(input),
  });
  await userEvent.keyboard("a");
  await review.findByRole("button", { name: /Undo/ });
  await userEvent.keyboard("d");
  await waitFor(() => expect(decideRest).toHaveBeenCalled());
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5_900);
  });
  // Still within six seconds of the first decision.
  expect(slot.queryByRole("dialog")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300);
  });
  // The first Undo has gone, and the row stays.
  expect(rows(review)[0]).toBe("Accepted: Merge Alpha into Beta");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(6_000);
  });
  // The last decision's Undo has gone too: nothing is left to review.
  await waitFor(() => expect(slot.queryByRole("dialog")).toBeNull());
});

it("accepts all from the list's foot in one call", async () => {
  const decide = vi.fn((_input: unknown) =>
    decideResult(
      [
        { ...merge, status: "accepted" },
        { ...rename, status: "accepted" },
      ],
      ["merge", "rename"],
      { merge: "a", rename: "b" },
    ),
  );
  const { review } = await open([merge, rename], { suggestionsDecide: decide });
  fireEvent.click(review.getByRole("button", { name: "Accept all" }));
  await waitFor(() =>
    expect(decide).toHaveBeenCalledWith({
      ids: ["merge", "rename"],
      decision: "accept",
    }),
  );
  await review.findAllByRole("button", { name: /Undo/ });
});

it("holds Accept all, Decline all and Open Organize in the header menu", async () => {
  const decide = vi.fn((_input: unknown) =>
    decideResult(
      [
        { ...merge, status: "declined" },
        { ...rename, status: "declined" },
      ],
      ["merge", "rename"],
    ),
  );
  const { slot, review } = await open([merge, rename], {
    suggestionsDecide: decide,
  });
  const menu = () =>
    userEvent.click(review.getByRole("button", { name: "More actions" }));
  await menu();
  const items = (await slot.findAllByRole("menuitem")).map(
    (item) => item.textContent,
  );
  expect(items).toEqual(["Accept all", "Decline all", "Open Organize"]);
  await userEvent.click(
    await slot.findByRole("menuitem", { name: "Decline all" }),
  );
  await waitFor(() =>
    expect(decide).toHaveBeenCalledWith({
      ids: ["merge", "rename"],
      decision: "decline",
    }),
  );
});

it("offers no bulk actions for a single suggestion", async () => {
  const { slot, review } = await open([merge]);
  expect(review.queryByRole("button", { name: "Accept all" })).toBeNull();
  await userEvent.click(review.getByRole("button", { name: "More actions" }));
  expect(
    (await slot.findAllByRole("menuitem")).map((item) => item.textContent),
  ).toEqual(["Open Organize"]);
});

it("opens Organize from the menu", async () => {
  const { slot, review } = await open([merge]);
  await userEvent.click(review.getByRole("button", { name: "More actions" }));
  await userEvent.click(
    await slot.findByRole("menuitem", { name: "Open Organize" }),
  );
  expect(slot.inspection.navigateCalls).toContainEqual({
    method: "toPluginPanel",
    path: "home",
    options: { subPath: "organize" },
  });
});

it("acquires a review pause lease on open and releases it on close", async () => {
  const calls: { id: string; active: boolean }[] = [];
  const { slot, review } = await open([merge], {
    suggestionsReviewing: (input) => {
      calls.push(input as { id: string; active: boolean });
      return {};
    },
  });
  await waitFor(() => expect(calls).toHaveLength(1));
  expect(calls[0]!.active).toBe(true);
  fireEvent.click(review.getByRole("button", { name: "Close" }));
  await waitFor(() =>
    expect(
      slot.queryByRole("dialog", { name: "Organizing suggestions" }),
    ).toBeNull(),
  );
  expect(calls).toHaveLength(2);
  expect(calls[1]).toEqual({ id: calls[0]!.id, active: false });
});

it("explains why a suggestion went out of date and offers Next suggestion or Close", async () => {
  let current = [merge, rename];
  const { slot, review } = await open(
    [merge, rename],
    { suggestions: () => ({ state: stateOf(current) }) },
    { realtime: true },
  );
  await review.findByRole("button", { name: "Merge Alpha into Beta" });
  current = [
    { ...merge, problem: "Alpha no longer exists.", delta: null },
    rename,
  ];
  await act(async () => {
    await slot.emitRealtime("changed", {});
  });
  const row = await review.findByRole("button", {
    name: /Merge Alpha into Beta.*out of date/,
  });
  // It stays where it was.
  expect(rows(review)[0]).toContain("Merge Alpha into Beta");
  fireEvent.click(row);
  await review.findByText("This suggestion is out of date");
  expect(review.getByText("Alpha no longer exists.")).toBeTruthy();
  expect(review.getByText("1 out of date")).toBeTruthy();
  // Replaces disabled Accept/Decline with Next suggestion, which dismisses the
  // outdated row and advances to the remaining open change.
  fireEvent.click(review.getByRole("button", { name: "Next suggestion" }));
  await review.findByRole("heading", { name: "Rename Beta to Beta site" });
  expect(
    review.queryByRole("button", { name: /Merge Alpha into Beta/ }),
  ).toBeNull();

  // When the last open suggestion retires because its thread was archived, the
  // pane explains why and offers Close.
  current = [
    {
      ...rename,
      status: "stale",
      problem: "Nothing left to change: That thread is no longer open.",
      delta: null,
    },
  ];
  await act(async () => {
    await slot.emitRealtime("changed", {});
  });
  await review.findByText("That thread was archived or closed.");
  const closeButtons = review.getAllByRole("button", { name: "Close" });
  fireEvent.click(closeButtons.at(-1)!);
  await waitFor(() =>
    expect(
      slot.queryByRole("dialog", { name: "Organizing suggestions" }),
    ).toBeNull(),
  );
});

it("says so when nothing is left to review", async () => {
  const slot = await mount(undefined, {
    pendingSuggestions: 1,
    rpc: { suggestions: () => ({ state: stateOf([]) }) },
  });
  fireEvent.click(await slot.findByRole("button", { name: "1 suggestion" }));
  const review = within(
    await slot.findByRole("dialog", { name: "Organizing suggestions" }),
  );
  await review.findByText("No suggestions waiting");
});

it("shows each selected suggestion's rationale on desktop and compact viewports", async () => {
  const first = {
    ...merge,
    reason: "Alpha duplicates Beta's scope across the same active threads.",
  };
  const second = {
    ...rename,
    reason: "Beta site distinguishes the website from the core Beta library.",
  };
  const { review } = await open([first, second]);
  expect(
    review.getByText(
      "Alpha duplicates Beta's scope across the same active threads.",
    ),
  ).toBeTruthy();
  expect(
    review.queryByText(
      "Beta site distinguishes the website from the core Beta library.",
    ),
  ).toBeNull();
  fireEvent.click(
    review.getByRole("button", { name: "Rename Beta to Beta site" }),
  );
  expect(
    review.getByText(
      "Beta site distinguishes the website from the core Beta library.",
    ),
  ).toBeTruthy();

  cleanup();
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("max-width: 767px"),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
    onchange: null,
  }));
  const compact = await open([first, second]);
  expect(
    compact.review.getByText(
      "Alpha duplicates Beta's scope across the same active threads.",
    ),
  ).toBeTruthy();
});

it("is a drawer on a compact viewport, with the list as a drop-down and the buttons above the drawing", async () => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("max-width: 767px"),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
    onchange: null,
  }));
  const { slot, review } = await open([merge, rename]);
  const trigger = await review.findByRole("button", {
    name: /^Merge Alpha into Beta.*1 of 2/,
  });
  expect(trigger.textContent).toContain("1 of 2");
  // The list is closed; both buttons are there.
  expect(slot.queryByRole("menuitem")).toBeNull();
  expect(
    review.getByRole("button", { name: "Accept: Merge Alpha into Beta" }),
  ).toBeTruthy();
  await userEvent.click(trigger);
  await userEvent.click(
    await slot.findByRole("menuitem", { name: "Rename Beta to Beta site" }),
  );
  expect(
    await review.findByRole("button", {
      name: "Accept: Rename Beta to Beta site",
    }),
  ).toBeTruthy();
});

it("draws a change to a workstream whose threads are snoozed, as dashed ticks with their titles", async () => {
  const gamma = suggestion(
    "gamma",
    "Rename Gamma to Gamma site",
    {
      op: "rename",
      moves: [
        {
          from: place("Gamma"),
          to: place("Gamma site"),
          threads: [],
          carried: 0,
        },
      ],
    },
    {
      workstreams: [{ id: "gamma", name: "Gamma site", parentId: null }],
      removed: [],
      assignments: [],
      // A thread the sidebar does not list: the server names it.
      held: [
        { threadId: "snoozed", workstreamId: "gamma", title: "Snoozed work" },
      ],
      archived: 0,
      touched: [],
    },
  );
  const { dialog, review } = await openWith([gamma]);
  await review.findByRole("button", {
    name: "1 thread to Gamma site: Snoozed work",
  });
  expect(dialog.textContent).toContain("1 thread to Gamma site.");
  expect(dialog.textContent).toContain("Dashed ticks are snoozed threads");
  expect(dialog.querySelectorAll("[data-hidden]").length).toBeGreaterThan(0);
});

it("draws a workstream whose threads are all archived as a name, and counts them", async () => {
  const gamma = suggestion(
    "gamma",
    "Rename Gamma to Gamma site",
    {
      op: "rename",
      moves: [
        {
          from: place("Gamma"),
          to: place("Gamma site"),
          threads: [],
          carried: 0,
        },
      ],
    },
    {
      workstreams: [{ id: "gamma", name: "Gamma site", parentId: null }],
      removed: [],
      assignments: [],
      held: [],
      archived: 5,
      touched: ["gamma"],
    },
  );
  const { dialog } = await openWith([gamma]);
  // Both sidebars name it, with no tick and no ribbon.
  expect(
    [...dialog.querySelectorAll(".ws-mini-name")].map((n) => n.textContent),
  ).toEqual(expect.arrayContaining(["Gamma", "Gamma site"]));
  expect(dialog.querySelectorAll("[data-hidden]").length).toBe(0);
  expect(dialog.querySelectorAll(".ws-mini-ribbon").length).toBe(0);
  expect(dialog.querySelectorAll(".ws-mini-link").length).toBe(1);
  expect(dialog.textContent).toContain(
    "5 archived threads move and aren't drawn.",
  );
  expect(dialog.textContent).not.toContain("also move");
  expect(dialog.textContent).toContain(
    "5 archived threads move, which aren't drawn.",
  );
});

it("uses singular grammar for one archived thread and includes 'also' only when visible threads move too", async () => {
  const archivedOnly = suggestion(
    "archived-only",
    "Rename Gamma to Gamma site",
    {
      op: "rename",
      moves: [
        {
          from: place("Gamma"),
          to: place("Gamma site"),
          threads: [],
          carried: 0,
        },
      ],
    },
    {
      workstreams: [{ id: "gamma", name: "Gamma site", parentId: null }],
      removed: [],
      assignments: [],
      held: [],
      archived: 1,
      touched: ["gamma"],
    },
  );
  const withVisible = suggestion(
    "with-visible",
    "Merge Alpha into Beta",
    {
      op: "merge",
      moves: [
        {
          from: place("Alpha"),
          to: place("Beta"),
          threads: [{ id: "parent", title: "Parent task" }],
          carried: 0,
        },
      ],
    },
    {
      workstreams: [],
      removed: ["alpha"],
      assignments: [{ threadId: "parent", workstreamId: "beta" }],
      held: [
        { threadId: "parent", workstreamId: "alpha", title: "Parent task" },
      ],
      archived: 1,
      touched: ["alpha", "beta"],
    },
  );
  const { dialog, review } = await openWith([archivedOnly, withVisible]);
  // Sorted by weight: withVisible (1 visible thread) is selected first.
  expect(dialog.textContent).toContain(
    "1 archived thread also moves and isn't drawn.",
  );
  fireEvent.click(
    review.getByRole("button", { name: "Rename Gamma to Gamma site" }),
  );
  expect(dialog.textContent).toContain(
    "1 archived thread moves and isn't drawn.",
  );
  expect(dialog.textContent).not.toContain("also moves");
  expect(dialog.textContent).toContain(
    "1 archived thread moves, which isn't drawn.",
  );
});

async function openWith(suggestions: Suggestion[]) {
  const slot = await mount(undefined, {
    pendingSuggestions: suggestions.length,
    tree: {
      ...tree,
      workstreams: [
        ...tree.workstreams,
        {
          id: "gamma",
          name: "Gamma",
          description: "",
          parentId: null,
          aliases: [],
        },
      ],
    },
    assignments,
    rpc: { suggestions: () => ({ state: stateOf(suggestions) }) },
  });
  fireEvent.click(
    await slot.findByRole("button", {
      name: suggestionCountLabel(suggestions.length),
    }),
  );
  const dialog = await slot.findByRole("dialog", {
    name: "Organizing suggestions",
  });
  const review = within(dialog);
  await waitFor(() => expect(review.queryByText("Loading…")).toBeNull());
  return { slot, dialog, review };
}

function scaledRect(
  scale: number,
  originX: number,
  originY: number,
  left: number,
  top: number,
  width: number,
  height: number,
): DOMRect {
  const x = originX + left * scale;
  const y = originY + top * scale;
  const w = width * scale;
  const h = height * scale;
  return {
    x,
    y,
    left: x,
    top: y,
    right: x + w,
    bottom: y + h,
    width: w,
    height: h,
    toJSON: () => ({}),
  };
}

it("normalizes ribbon, connector, and card coordinates when the dialog is CSS-scaled", () => {
  const scale = 0.95;
  const ox = 100;
  const oy = 200;
  const color = { hue: 260, level: 0 as const };
  const model: Miniature = {
    archived: 0,
    flows: [
      {
        index: 0,
        color,
        to: { prefix: "Atlas", name: "Editorial" },
        threads: [{ id: "t1", title: "Parent task" }],
      },
    ],
    links: [{ from: "old-name", to: "new-name", color }],
    now: [
      {
        key: "old-name",
        prefix: null,
        name: "Old Name",
        hot: true,
        color,
        ticks: [],
        subs: [],
      },
      {
        key: "alpha",
        prefix: null,
        name: "Alpha",
        hot: true,
        color,
        ticks: [{ flow: 0, threads: 1, hidden: false, width: 90 }],
        subs: [],
      },
    ],
    after: [
      {
        key: "editorial",
        prefix: "Atlas",
        name: "Editorial",
        hot: true,
        color,
        ticks: [{ flow: 0, threads: 1, hidden: false, width: 90 }],
        subs: [],
      },
      {
        key: "new-name",
        prefix: null,
        name: "New Name",
        hot: true,
        color,
        ticks: [],
        subs: [],
      },
    ],
  };

  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      if (this.classList.contains("ws-mini-grid")) return 440;
      return 0;
    },
  );
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      if (this.classList.contains("ws-mini-grid")) return 300;
      if (this.classList.contains("ws-mini-titles")) return 50;
      return 0;
    },
  );
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      if (
        this.classList.contains("ws-mini-wrap") ||
        this.classList.contains("ws-mini-scroll")
      )
        return 400;
      return 0;
    },
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      if (this.classList.contains("ws-mini-grid"))
        return scaledRect(scale, ox, oy, 0, 0, 440, 300);
      if (this.dataset.side === "now")
        return scaledRect(scale, ox, oy, 0, 0, 188, 300);
      if (this.dataset.side === "after")
        return scaledRect(scale, ox, oy, 252, 0, 188, 300);
      if (this.dataset.flow === "0") {
        const side = this.closest<HTMLElement>("[data-side]")?.dataset.side;
        return side === "now"
          ? scaledRect(scale, ox, oy, 8, 170, 90, 2)
          : scaledRect(scale, ox, oy, 260, 68, 90, 2);
      }
      if (this.dataset.miniKey === "old-name")
        return scaledRect(scale, ox, oy, 0, 20, 120, 14);
      if (this.dataset.miniKey === "new-name")
        return scaledRect(scale, ox, oy, 252, 80, 120, 14);
      return scaledRect(scale, ox, oy, 0, 0, 0, 0);
    },
  );

  const view = renderSlot(
    {
      component: () => (
        <SuggestionMiniatures model={model} summary="Move 1 thread." />
      ),
    },
    {},
  );
  const numbers = (d: string | null) =>
    [...(d ?? "").matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
  const ribbon =
    view.container.querySelector<SVGPathElement>(".ws-mini-ribbon")!;
  const ribbonCoords = numbers(ribbon.getAttribute("d"));
  const expectedRibbon = [
    0, 169.5, 188, 218.6687, 169.5, 218.6687, 67.5, 252, 67.5, 440, 70.5, 252,
    221.3313, 70.5, 221.3313, 172.5, 188, 172.5, 0,
  ];
  expect(ribbonCoords).toHaveLength(expectedRibbon.length);
  ribbonCoords.forEach((n, i) => expect(n).toBeCloseTo(expectedRibbon[i]!, 3));

  const link = view.container.querySelector<SVGPathElement>(".ws-mini-link")!;
  const linkCoords = numbers(link.getAttribute("d"));
  const expectedLink = [128, 27, 188, 217, 27, 217, 87, 246, 87];
  expect(linkCoords).toHaveLength(expectedLink.length);
  linkCoords.forEach((n, i) => expect(n).toBeCloseTo(expectedLink[i]!, 4));

  const card = view.getByRole("region", { name: "Moving threads" });
  expect(Number.parseFloat(card.style.top)).toBeCloseTo(44, 4);
  const chip = card.querySelector<HTMLAnchorElement>('a[data-doc-thread="t1"]');
  expect(chip?.getAttribute("href")).toBe("/threads/t1");
  expect(chip?.textContent).toContain("Parent task");
});

it("normalizes crop scroll centering and edge-hiding thresholds when CSS-scaled", () => {
  const scale = 0.95;
  const ox = 100;
  const oy = 200;
  const color = { hue: 200, level: 0 as const };
  const group = (key: string, hot = false) => ({
    key,
    prefix: null,
    name: key,
    hot,
    color: hot ? color : null,
    ticks: [{ flow: null, threads: 1, hidden: false, width: 80 }],
    subs: [],
  });
  const model: Miniature = {
    archived: 0,
    flows: [],
    links: [],
    now: [
      group("top-cut"),
      group("mid-hot", true),
      group("near-bottom-visible"),
      group("bottom-cut"),
    ],
    after: [
      group("top-cut"),
      group("mid-hot", true),
      group("near-bottom-visible"),
      group("bottom-cut"),
    ],
  };

  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      if (this.classList.contains("ws-mini-grid")) return 440;
      return 0;
    },
  );
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      if (this.classList.contains("ws-mini-grid")) return 500;
      return 0;
    },
  );
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      if (
        this.classList.contains("ws-mini-wrap") ||
        this.classList.contains("ws-mini-scroll")
      )
        return 200;
      return 0;
    },
  );
  // Layout coordinates relative to the grid's top edge. When `scroller.scrollTop`
  // is applied, each element's viewport rect shifts up by `scrollTop * scale`.
  const groupTops: Record<string, [number, number]> = {
    "top-cut": [0, 20],
    "mid-hot": [240, 20],
    // After centering to scrollTop = 150, bottom in viewport is 332.5 - 150 = 182.5,
    // leaving 17.5px (>= NOTE_PX=17) unscaled, vs 16.625px (< 17) when 0.95-scaled.
    "near-bottom-visible": [312.5, 20],
    "bottom-cut": [335, 20],
  };
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      const scroller = this.closest<HTMLElement>(".ws-mini-scroll");
      const st = scroller?.scrollTop ?? 0;
      if (this.classList.contains("ws-mini-scroll"))
        return scaledRect(scale, ox, oy, 0, 0, 440, 200);
      if (this.classList.contains("ws-mini-grid"))
        return scaledRect(scale, ox, oy, 0, -st, 440, 500);
      if (this.dataset.side === "now")
        return scaledRect(scale, ox, oy, 0, -st, 188, 500);
      if (this.dataset.side === "after")
        return scaledRect(scale, ox, oy, 252, -st, 188, 500);
      if (this.classList.contains("ws-mini-group")) {
        const key =
          this.querySelector<HTMLElement>("[data-mini-key]")?.dataset.miniKey ??
          "";
        const [top, h] = groupTops[key] ?? [0, 0];
        return scaledRect(scale, ox, oy, 0, top - st, 188, h);
      }
      if (this.dataset.miniKey === "mid-hot")
        return scaledRect(scale, ox, oy, 0, 240 - st, 188, 20);
      return scaledRect(scale, ox, oy, 0, 0, 0, 0);
    },
  );

  const view = render(
    <SuggestionMiniatures model={model} summary="No moves." />,
  );
  const scroller =
    view.container.querySelector<HTMLElement>(".ws-mini-scroll")!;
  // Hot row spans 240..260 (center 250); centering in 200px viewport sets scrollTop = 150.
  expect(scroller.scrollTop).toBe(150);
  const nowGroups = [
    ...view.container.querySelectorAll<HTMLElement>(
      '[data-side="now"] > .ws-mini-group',
    ),
  ];
  expect(nowGroups[0]!.style.visibility).toBe("hidden");
  expect(nowGroups[1]!.style.visibility).toBe("");
  expect(nowGroups[2]!.style.visibility).toBe("");
  expect(nowGroups[3]!.style.visibility).toBe("hidden");
  // Only `bottom-cut` (2 rows: name + tick) is counted below, not `near-bottom-visible`.
  expect(view.getAllByText("2 rows below")).toHaveLength(2);
  expect(view.getAllByText("2 rows above")).toHaveLength(2);
  // Ribbons and connectors clip strictly to [scrollTop + NOTE_PX, scrollTop + wrapHeight - NOTE_PX].
  const clipRect =
    view.container.querySelector<SVGRectElement>("svg clipPath rect")!;
  expect(Number(clipRect.getAttribute("y"))).toBe(150 + 17);
  expect(Number(clipRect.getAttribute("height"))).toBe(200 - 34);
});

it("keeps steep ribbon thickness uniform and clamps stacked multi-flow hit targets without overlap", () => {
  const color = { hue: 280, level: 0 as const };
  const model: Miniature = {
    archived: 0,
    flows: [0, 1, 2].map((index) => ({
      index,
      color,
      to: { prefix: "Support", name: `Area ${index}` },
      threads: [{ id: `t${index}`, title: `Task ${index}` }],
    })),
    links: [],
    now: [
      {
        key: "support",
        prefix: null,
        name: "Support",
        hot: true,
        color,
        ticks: [0, 1, 2].map((flow) => ({
          flow,
          threads: 1,
          hidden: false,
          width: 90,
        })),
        subs: [],
      },
    ],
    after: [0, 1, 2].map((index) => ({
      key: `area-${index}`,
      prefix: "Support",
      name: `Area ${index}`,
      hot: true,
      color,
      ticks: [{ flow: index, threads: 1, hidden: false, width: 90 }],
      subs: [],
    })),
  };

  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.classList.contains("ws-mini-grid") ? 440 : 0;
    },
  );
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      if (this.classList.contains("ws-mini-grid")) return 360;
      if (this.classList.contains("ws-mini-titles")) return 50;
      return 0;
    },
  );
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.classList.contains("ws-mini-wrap") ||
        this.classList.contains("ws-mini-scroll")
        ? 400
        : 0;
    },
  );
  const nowTops = [100, 103, 106];
  const afterTops = [40, 100, 276];
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      if (this.classList.contains("ws-mini-grid"))
        return scaledRect(1, 0, 0, 0, 0, 440, 360);
      if (this.dataset.side === "now")
        return scaledRect(1, 0, 0, 0, 0, 188, 360);
      if (this.dataset.side === "after")
        return scaledRect(1, 0, 0, 252, 0, 188, 360);
      if (this.dataset.flow !== undefined) {
        const idx = Number(this.dataset.flow);
        const side = this.closest<HTMLElement>("[data-side]")?.dataset.side;
        return side === "now"
          ? scaledRect(1, 0, 0, 8, nowTops[idx]!, 90, 2)
          : scaledRect(1, 0, 0, 260, afterTops[idx]!, 90, 2);
      }
      return scaledRect(1, 0, 0, 0, 0, 0, 0);
    },
  );

  const view = renderSlot(
    {
      component: () => <SuggestionMiniatures model={model} summary="Split." />,
    },
    {},
  );
  const numbers = (d: string | null) =>
    [...(d ?? "").matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));

  // Flow 2 jumps +170px across a 64px gap with 3px vertical height; verify
  // perpendicular thickness at t=0.5 stays 3px instead of pinching to ~0.73px.
  const visual = [
    ...view.container.querySelectorAll<SVGPathElement>(".ws-mini-ribbon"),
  ];
  const c2 = numbers(visual[2]!.getAttribute("d"));
  const topX = c2[3]!;
  const botX = c2[12]!;
  const dx = 64;
  const dy = 170;
  const ty = 1.5 * dy;
  const tLen = Math.hypot(dx, ty);
  const sepX = 0.75 * (botX - topX);
  const sepY = 3;
  const perpThickness = (sepX * -ty + sepY * dx) / tLen;
  expect(perpThickness).toBeCloseTo(3, 2);

  // Stacked Now hit paths must never overlap each other, while spaced After hit paths reach 14px.
  const hits = [
    ...view.container.querySelectorAll<SVGPathElement>(".ws-mini-ribbon-hit"),
  ].map((el) => {
    const n = numbers(el.getAttribute("d"));
    return { a1: n[1]!, a2: n[15]!, b1: n[6]!, b2: n[10]! };
  });
  expect(hits[0]!.a2).toBeLessThanOrEqual(hits[1]!.a1 + 1e-6);
  expect(hits[1]!.a2).toBeLessThanOrEqual(hits[2]!.a1 + 1e-6);
  // Outer edges still expand freely into open space.
  expect(hits[0]!.a1).toBeLessThan(nowTops[0]! - 0.5);
  expect(hits[2]!.a2).toBeGreaterThan(nowTops[2]! + 2.5);
  for (const hit of hits) expect(hit.b2 - hit.b1).toBeCloseTo(14, 4);
});

it("supports workstream label hover, click-to-pin on desktop, and tap-to-toggle on compact", () => {
  const color = { hue: 220, level: 0 as const };
  const model: Miniature = {
    archived: 0,
    flows: [
      {
        index: 0,
        color,
        to: { prefix: null, name: "Docs" },
        threads: [{ id: "t0", title: "Doc thread" }],
      },
      {
        index: 1,
        color,
        to: { prefix: null, name: "Infra" },
        threads: [{ id: "t1", title: "Infra thread" }],
      },
    ],
    links: [],
    now: [
      {
        key: "src",
        prefix: null,
        name: "Source",
        hot: true,
        color,
        ticks: [
          { flow: 0, threads: 1, hidden: false, width: 80 },
          { flow: 1, threads: 1, hidden: false, width: 80 },
        ],
        subs: [],
      },
    ],
    after: [
      {
        key: "docs",
        prefix: null,
        name: "Docs",
        hot: true,
        color,
        ticks: [{ flow: 0, threads: 1, hidden: false, width: 80 }],
        subs: [],
      },
      {
        key: "infra",
        prefix: null,
        name: "Infra",
        hot: true,
        color,
        ticks: [{ flow: 1, threads: 1, hidden: false, width: 80 }],
        subs: [],
      },
    ],
  };

  // Desktop: hover destination label switches card and dims inactive ribbon; click pins across mouseLeave.
  const desktop = renderSlot(
    {
      component: () => (
        <SuggestionMiniatures
          model={model}
          summary="Split into Docs and Infra."
        />
      ),
    },
    {},
  );
  const card = () => desktop.getByRole("region", { name: "Moving threads" });
  expect(within(card()).getByText("Doc thread")).toBeTruthy();

  const infraButton = desktop.getByRole("button", { name: "Infra" });
  fireEvent.mouseEnter(infraButton);
  expect(within(card()).getByText("Infra thread")).toBeTruthy();
  const ribbons = [
    ...desktop.container.querySelectorAll<SVGPathElement>(".ws-mini-ribbon"),
  ];
  expect(ribbons[0]!.hasAttribute("data-dim")).toBe(true);
  expect(ribbons[1]!.hasAttribute("data-on")).toBe(true);

  fireEvent.click(infraButton);
  fireEvent.mouseLeave(infraButton);
  // Pinned: still showing Infra after leaving.
  expect(within(card()).getByText("Infra thread")).toBeTruthy();

  // Clicking again unpins and falls back to Flow 0.
  fireEvent.click(infraButton);
  expect(within(card()).getByText("Doc thread")).toBeTruthy();
  desktop.unmount();

  // Compact: tapping a ribbon toggles the tooltip without hover; Escape dismisses it.
  const compact = renderSlot(
    {
      component: () => (
        <SuggestionMiniatures
          model={model}
          compact
          summary="Split into Docs and Infra."
        />
      ),
    },
    {},
  );
  expect(compact.queryByRole("tooltip")).toBeNull();
  const infraRibbon = compact.getByRole("button", {
    name: "1 thread to Infra: Infra thread",
  });
  fireEvent.click(infraRibbon);
  expect(
    within(compact.getByRole("tooltip")).getByText("Infra thread"),
  ).toBeTruthy();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(compact.queryByRole("tooltip")).toBeNull();
});

it("preserves user scroll position when model refreshes on the same suggestion", () => {
  const color = { hue: 200, level: 0 as const };
  const makeModel = (): Miniature => ({
    archived: 0,
    flows: [],
    links: [],
    now: [
      {
        key: "mid",
        prefix: null,
        name: "Mid",
        hot: true,
        color,
        ticks: [{ flow: null, threads: 1, hidden: false, width: 80 }],
        subs: [],
      },
    ],
    after: [
      {
        key: "mid",
        prefix: null,
        name: "Mid",
        hot: true,
        color,
        ticks: [{ flow: null, threads: 1, hidden: false, width: 80 }],
        subs: [],
      },
    ],
  });

  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.classList.contains("ws-mini-grid") ? 500 : 0;
    },
  );
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.classList.contains("ws-mini-wrap") ||
        this.classList.contains("ws-mini-scroll")
        ? 200
        : 0;
    },
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      const scroller = this.closest<HTMLElement>(".ws-mini-scroll");
      const st = scroller?.scrollTop ?? 0;
      if (this.classList.contains("ws-mini-scroll"))
        return scaledRect(1, 0, 0, 0, 0, 440, 200);
      if (this.classList.contains("ws-mini-grid"))
        return scaledRect(1, 0, 0, 0, -st, 440, 500);
      if (this.dataset.miniKey === "mid")
        return scaledRect(1, 0, 0, 0, 240 - st, 188, 20);
      return scaledRect(1, 0, 0, 0, 0, 0, 0);
    },
  );

  const view = render(
    <SuggestionMiniatures model={makeModel()} summary="No moves." />,
  );
  const scroller =
    view.container.querySelector<HTMLElement>(".ws-mini-scroll")!;
  // Initial mount centers hot row (240..260) in 200px viewport -> scrollTop = 150.
  expect(scroller.scrollTop).toBe(150);

  // User scrolls manually to top; a refreshed model instance must not reset scrollTop.
  scroller.scrollTop = 10;
  fireEvent.scroll(scroller);
  view.rerender(
    <SuggestionMiniatures model={makeModel()} summary="No moves." />,
  );
  expect(scroller.scrollTop).toBe(10);
});

it("keeps ArrowDown and ArrowUp stepping after deciding moves focus to Accept, while ribbons keep their own arrows", async () => {
  const decide = vi.fn((_input: unknown) =>
    decideResult([{ ...merge, status: "accepted" }, rename, third], ["merge"], {
      merge: "entry",
    }),
  );
  const { dialog, review } = await open([merge, rename, third], {
    suggestionsDecide: decide,
  });
  // Responsive list rail width avoids squeezing miniature columns on medium windows.
  const listPane = dialog.querySelector<HTMLElement>("[data-list-pane]")!;
  expect(listPane.className).toContain("w-[clamp(240px,34%,380px)]");

  const selected = () =>
    review
      .getAllByRole("button")
      .find((b) => b.getAttribute("aria-current") === "true")?.textContent;
  await waitFor(() =>
    expect(document.activeElement?.textContent).toBe("Merge Alpha into Beta"),
  );

  // Accepting moves focus to the Accept button for the next suggestion.
  await userEvent.keyboard("a");
  await waitFor(() => expect(selected()).toBe("Rename Beta to Beta site"));
  await waitFor(() =>
    expect(document.activeElement).toBe(
      review.getByRole("button", { name: "Accept: Rename Beta to Beta site" }),
    ),
  );

  // ArrowDown / ArrowUp still step suggestions from the Accept button.
  await userEvent.keyboard("{ArrowDown}");
  expect(selected()).toBe("Move “Loose task” to Beta");
  await waitFor(() =>
    expect(document.activeElement?.textContent).toBe(
      "Move “Loose task” to Beta",
    ),
  );
  await userEvent.keyboard("{ArrowUp}");
  expect(selected()).toBe("Rename Beta to Beta site");
  await waitFor(() =>
    expect(document.activeElement?.textContent).toBe(
      "Rename Beta to Beta site",
    ),
  );

  // Focusing a ribbon keeps ArrowDown inside the miniature instead of changing suggestions.
  const ribbon = dialog.querySelector<SVGPathElement>(".ws-mini-ribbon-hit")!;
  fireEvent.keyDown(ribbon, { key: "ArrowDown", bubbles: true });
  expect(selected()).toBe("Rename Beta to Beta site");
});

it("marks emptied source workstreams in After accepting without marking archived-only renames", () => {
  const color = { hue: 190, level: 0 as const };
  const model: Miniature = {
    archived: 0,
    flows: [
      {
        index: 0,
        color,
        to: { prefix: null, name: "Build Tools" },
        threads: [{ id: "t1", title: "Caching test runs" }],
      },
    ],
    links: [{ from: "legacy", to: "legacy", color }],
    now: [
      {
        key: "infra",
        prefix: null,
        name: "Infra",
        hot: true,
        color,
        ticks: [{ flow: 0, threads: 1, hidden: false, width: 80 }],
        subs: [],
      },
      {
        key: "legacy",
        prefix: null,
        name: "Legacy",
        hot: true,
        color,
        ticks: [],
        subs: [],
      },
    ],
    after: [
      {
        key: "build",
        prefix: null,
        name: "Build Tools",
        hot: true,
        color,
        ticks: [{ flow: 0, threads: 1, hidden: false, width: 80 }],
        subs: [],
      },
      {
        key: "infra",
        prefix: null,
        name: "Infra",
        hot: true,
        emptied: true,
        color,
        ticks: [],
        subs: [],
      },
      {
        key: "legacy",
        prefix: null,
        name: "Retired",
        hot: true,
        color,
        ticks: [],
        subs: [],
      },
    ],
  };

  const view = renderSlot(
    {
      component: () => (
        <SuggestionMiniatures model={model} summary="Move 1 thread." />
      ),
    },
    {},
  );
  const afterGroups = [
    ...view.container.querySelectorAll<HTMLElement>(
      '[data-side="after"] > .ws-mini-group',
    ),
  ];
  expect(afterGroups[0]!.hasAttribute("data-emptied")).toBe(false);
  expect(afterGroups[1]!.hasAttribute("data-emptied")).toBe(true);
  expect(afterGroups[1]!.textContent).toBe("Infra empty");
  expect(afterGroups[2]!.hasAttribute("data-emptied")).toBe(false);
  expect(afterGroups[2]!.textContent).toBe("Retired");
});
