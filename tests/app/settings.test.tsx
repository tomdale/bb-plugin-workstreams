// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { hintText } from "./hints.ts";
import { ColorSettings } from "../../src/app/settings/ColorSettings.tsx";
import {
  AdvancedSettings,
  ModelsSettings,
  NewWorkSettings,
  PullRequestsSettings,
  SidebarSettings,
  ThreadsSettings,
  UpNextSettings,
  WorkingIndicatorSettings,
} from "../../src/app/settings/FeatureSettings.tsx";
import { ColorTokenStyle } from "../../src/app/theme/ColorTokenStyle.tsx";
import { mergePrefs, parsePrefs } from "../../src/domain/prefs.ts";

/** What the debug UI shows, each with its own switch. */
const SURFACES = [
  "Inspect trace buttons",
  "Debug thread buttons",
  "Feedback composer",
  "Model traces in Activity",
  "Composer routing diagnostics",
  "Thread Info and context card",
];

/** The model pickers the Models section holds, in order, with their defaults. */
const MODELS = [
  ["Name and organize new threads", "vercel-ai-gateway/openai/gpt-6.2-sol"],
  ["Update threads after each turn", "vercel-ai-gateway/openai/gpt-6.2-sol"],
  ["Arrange categories", "vercel-ai-gateway/anthropic/claude-sonnet-5.5"],
  ["Suggest changes", "vercel-ai-gateway/openai/gpt-6.2-sol"],
] as const;

afterEach(cleanup);

/** The settings row labeled `label`: its label sits two levels inside it. */
function settingRow(slot: Awaited<ReturnType<typeof mount>>, label: string) {
  return slot.getByText(label, { selector: "p" }).parentElement!
    .parentElement as HTMLElement;
}

async function mount(
  sectionId: string,
  options: {
    machines?: { id: string; name: string }[];
    setPrefs?: (
      input: unknown,
    ) => { prefs: unknown } | Promise<{ prefs: unknown }>;
  } = {},
) {
  let prefs = parsePrefs({});
  const components = {
    sidebar: SidebarSettings,
    "up-next": UpNextSettings,
    "working-indicator": WorkingIndicatorSettings,
    colors: ColorSettings,
    threads: ThreadsSettings,
    "pull-requests": PullRequestsSettings,
    "new-work": NewWorkSettings,
    models: ModelsSettings,
    advanced: AdvancedSettings,
  };
  const section = {
    component: components[sectionId as keyof typeof components],
  };
  const slot = renderSlot(
    section,
    {},
    {
      settings: { debug: true },
      rpc: {
        prefs: () => ({ prefs }),
        setPrefs: (input: unknown) => {
          if (options.setPrefs) return options.setPrefs(input);
          prefs = mergePrefs(
            prefs,
            (input as { patch: Parameters<typeof mergePrefs>[1] }).patch,
          );
          return { prefs };
        },
        machines: () => ({ machines: options.machines ?? [] }),
        spinner: () => ({
          spinner: { shape: "spokes", primary: "subtle", secondary: "auto" },
        }),
        setSpinner: (input: unknown) => input as { spinner: unknown },
      },
    },
  );
  return slot;
}

it("renders compact working styles and accessible colored swatches", async () => {
  const slot = await mount("working-indicator");
  const styles = await slot.findByRole("radiogroup", {
    name: "Working indicator style",
  });
  expect(styles.querySelectorAll("input[type=radio]")).toHaveLength(7);
  expect(
    slot.getByText("How a working thread is marked in the sidebar."),
  ).toBeTruthy();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    for (const color of ["Green", "Blue"]) {
      const swatch = slot.getByRole("radio", { name: color });
      const label = swatch.parentElement!;
      expect(label.getAttribute("aria-label")).toBe(color);
      expect(label.getAttribute("title")).toBeNull();
      expect(await hintText(label)).toBe(color);
    }
  } finally {
    vi.useRealTimers();
  }
  expect(
    styles.parentElement?.querySelector('input[type="color"]'),
  ).toBeTruthy();
});

it("renders five compact sidebar toggles and saves their preferences", async () => {
  const slot = await mount("sidebar");
  for (const label of [
    "Up Next",
    "Recents",
    "Snoozed",
    "Archived",
    "Pull requests",
  ]) {
    expect(await slot.findByRole("switch", { name: label })).toBeTruthy();
  }
  const sections = slot.getByRole("region", { name: "Sections" });
  for (const label of ["Timestamp", "Thread count", "Threads that need you"])
    expect(
      within(sections).queryByRole("radiogroup", { name: label }),
    ).toBeNull();
  fireEvent.click(slot.getByRole("switch", { name: "Snoozed" }));
  fireEvent.click(slot.getByRole("switch", { name: "Archived" }));
  fireEvent.click(slot.getByRole("switch", { name: "Pull requests" }));
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls.filter((call) => call.method === "setPrefs"),
    ).toHaveLength(3),
  );
  expect(
    slot.inspection.rpcCalls
      .filter((call) => call.method === "setPrefs")
      .map((call) => call.input),
  ).toEqual([
    { patch: { sidebar: { showSnoozed: false } } },
    { patch: { sidebar: { showArchived: false } } },
    { patch: { sidebar: { showPullRequests: false } } },
  ]);
});

it("saves the phone Home screen preference from its own group", async () => {
  const slot = await mount("sidebar");
  const group = await slot.findByRole("region", { name: "Home screen" });
  const toggle = within(group).getByRole("switch", {
    name: "Up Next and workstreams on phones",
  });
  // Home replaces BB's Recent list unless the user turns it off.
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(toggle);
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls.filter((call) => call.method === "setPrefs"),
    ).toHaveLength(1),
  );
  expect(
    slot.inspection.rpcCalls.find((call) => call.method === "setPrefs")?.input,
  ).toEqual({ patch: { sidebar: { phoneHome: false } } });
});

it.each([
  [
    "Rows",
    "rows",
    [
      ["Full", "full"],
      ["Compact", "compact"],
    ],
  ],
  [
    "Timestamp",
    "timestamps",
    [
      ["On hover", "hover"],
      ["Never", "hide"],
      ["Always", "show"],
    ],
  ],
  [
    "Thread count",
    "threadCount",
    [
      ["Always", "always"],
      ["Never", "never"],
      ["When collapsed", "collapsed"],
    ],
  ],
  [
    "Threads that need you",
    "needsYouCount",
    [
      ["Always", "always"],
      ["Never", "never"],
      ["When collapsed", "collapsed"],
    ],
  ],
] as const)(
  "saves %s from a segmented control in Details",
  async (label, key, choices) => {
    const slot = await mount("sidebar");
    const details = await slot.findByRole("region", { name: "Details" });
    const group = within(details).getByRole("radiogroup", { name: label });
    // Hidden radios stay inside positioned labels (see `SegmentedControl`).
    for (const radio of within(group).getAllByRole("radio"))
      expect(radio.closest("label")?.className).toMatch(/(^|\s)relative(\s|$)/);
    expect(within(details).queryByRole("switch")).toBeNull();
    expect(slot.queryByRole("searchbox")).toBeNull();
    expect(slot.queryByPlaceholderText(/search/i)).toBeNull();
    for (const [option, value] of choices) {
      fireEvent.click(within(group).getByRole("radio", { name: option }));
      await waitFor(() =>
        expect(
          (
            within(group).getByRole("radio", {
              name: option,
            }) as HTMLInputElement
          ).checked,
        ).toBe(true),
      );
      expect(
        slot.inspection.rpcCalls
          .filter((call) => call.method === "setPrefs")
          .at(-1)?.input,
      ).toEqual({ patch: { sidebar: { [key]: value } } });
    }
  },
);

it("clamps the Recent stepper to 1–20 and hides it when Recent is off", async () => {
  const slot = await mount("sidebar");
  const recent = await slot.findByRole("switch", { name: "Recents" });
  const plus = slot.getByRole("button", {
    name: "Increase recent threads shown",
  });
  for (let index = 0; index < 30; index++) fireEvent.click(plus);
  await waitFor(() =>
    expect(
      slot.getByLabelText("recent threads shown", { selector: "output" })
        .textContent,
    ).toBe("20"),
  );
  expect(
    slot
      .getByLabelText("recent threads shown", { selector: "output" })
      .getAttribute("aria-live"),
  ).toBe("polite");
  expect(plus).toHaveProperty("disabled", true);
  fireEvent.click(recent);
  await waitFor(() =>
    expect(
      slot.queryByRole("button", { name: "Increase recent threads shown" }),
    ).toBeNull(),
  );
  expect(
    slot.inspection.rpcCalls.some(
      (call) =>
        call.method === "setPrefs" &&
        JSON.stringify(call.input).includes('"showRecent":false'),
    ),
  ).toBe(true);
});

it("saves Up Next's row count, fill, unread order, recent window, and Auto toggle visibility", async () => {
  const slot = await mount("up-next");
  const shown = await slot.findByLabelText("threads shown", {
    selector: "output",
  });
  expect(shown.textContent).toBe("5");
  const advanceToggle = slot.getByRole("switch", { name: "Show Auto toggle" });
  expect(advanceToggle.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(slot.getByRole("button", { name: "Increase threads shown" }));
  await waitFor(() => expect(shown.textContent).toBe("6"));
  fireEvent.click(slot.getByRole("switch", { name: "Show read threads" }));
  fireEvent.click(
    slot.getByRole("switch", { name: "Prioritize unread threads" }),
  );
  fireEvent.click(
    slot.getByRole("button", { name: "Prioritize recent threads" }),
  );
  fireEvent.click(await slot.findByRole("option", { name: "Last day" }));
  fireEvent.click(advanceToggle);
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls.filter((call) => call.method === "setPrefs"),
    ).toHaveLength(5),
  );
  expect(
    slot.inspection.rpcCalls
      .filter((call) => call.method === "setPrefs")
      .map((call) => call.input),
  ).toEqual([
    { patch: { upNext: { shown: 6 } } },
    { patch: { upNext: { fill: false } } },
    { patch: { upNext: { unreadFirst: false } } },
    { patch: { upNext: { freshWindow: "1d" } } },
    { patch: { upNext: { showAdvanceToggle: false } } },
  ]);
});

it("describes each Up Next setting as it is set now", async () => {
  const slot = await mount("up-next");
  expect(
    await slot.findByText(
      "Threads you have already read fill the rows left after the ones that need your answer or review.",
    ),
  ).toBeTruthy();
  expect(slot.getByText("Unread threads come before read ones.")).toBeTruthy();
  expect(
    slot.getByText(
      "Shows the Auto switch in the Up Next header to toggle advancing to the next Up Next thread after you start a thread, send a message, or submit a card.",
    ),
  ).toBeTruthy();
  fireEvent.click(slot.getByRole("switch", { name: "Show read threads" }));
  fireEvent.click(
    slot.getByRole("switch", { name: "Prioritize unread threads" }),
  );
  fireEvent.click(slot.getByRole("switch", { name: "Show Auto toggle" }));
  expect(
    await slot.findByText(
      "Skips threads you have read that don't need your answer or review.",
    ),
  ).toBeTruthy();
  expect(
    slot.getByText(
      "Every thread ranks by what it needs from you, so a read question can come before an unread review.",
    ),
  ).toBeTruthy();
  expect(
    slot.getByText(
      "Hides the Auto switch in the Up Next header and keeps the current thread open after you start a thread, send a message, or submit a card.",
    ),
  ).toBeTruthy();
  // The labels hold still while the lines under them follow the setting.
  expect(slot.getByRole("switch", { name: "Show read threads" })).toBeTruthy();
  expect(
    slot.getByRole("switch", { name: "Prioritize unread threads" }),
  ).toBeTruthy();
  expect(slot.getByRole("switch", { name: "Show Auto toggle" })).toBeTruthy();
});

it("describes the recent-thread window it is set to", async () => {
  const slot = await mount("up-next");
  expect(
    await slot.findByText(
      "Threads keep their place, however recently their turn ended.",
    ),
  ).toBeTruthy();
  fireEvent.click(
    slot.getByRole("button", { name: "Prioritize recent threads" }),
  );
  fireEvent.click(await slot.findByRole("option", { name: "Last day" }));
  expect(
    await slot.findByText(
      "Threads whose turn ended in the last day come before older ones. Inside that group, unread threads come first, then the ones that need your answer or review.",
    ),
  ).toBeTruthy();
  // The order inside the window is the unread setting's to decide.
  fireEvent.click(
    slot.getByRole("switch", { name: "Prioritize unread threads" }),
  );
  expect(
    await slot.findByText(
      "Threads whose turn ended in the last day come before older ones. Inside that group, threads rank by what they need from you.",
    ),
  ).toBeTruthy();
});

it("describes title locking accurately", async () => {
  const slot = await mount("threads");
  expect(
    await slot.findByText(
      "Title new threads promptly and update titles to follow their current substantive focus. Titles you edit outside Workstreams stay fixed until you clear them.",
    ),
  ).toBeTruthy();
});

it("chooses any of the title transitions", async () => {
  const slot = await mount("threads");
  const picker = await slot.findByRole("button", { name: "Title transition" });
  expect(picker.textContent).toContain("Fade");
  const patches = () =>
    slot.inspection.rpcCalls
      .filter((call) => call.method === "setPrefs")
      .map((call) => call.input);
  fireEvent.click(picker);
  const options = await slot.findAllByRole("option");
  expect(
    options.map((option) => option.textContent?.split(/(?=[A-Z][a-z])/)[0]),
  ).toHaveLength(7);
  for (const name of [
    "Scroll",
    "Morph",
    "Stagger",
    "Flip",
    "Rack focus",
    "Cascade",
  ]) {
    expect(
      slot.getByRole("option", { name: new RegExp(`^${name}`) }),
    ).toBeTruthy();
  }
  fireEvent.click(slot.getByRole("option", { name: /^Rack focus/ }));
  await waitFor(() => expect(patches()).toHaveLength(1));
  expect(patches()[0]).toEqual({
    patch: { threads: { headingTransition: "rack" } },
  });
  await waitFor(() => expect(picker.textContent).toContain("Rack focus"));
  fireEvent.click(picker);
  fireEvent.click(await slot.findByRole("option", { name: /^Fade/ }));
  await waitFor(() => expect(patches()).toHaveLength(2));
  expect(patches()[1]).toEqual({
    patch: { threads: { headingTransition: "fade" } },
  });
});

it("chooses between minimizing the title and letting it float", async () => {
  const slot = await mount("threads");
  const group = await slot.findByRole("radiogroup", {
    name: "Title on scroll",
  });
  const minimize = within(group).getByRole("radio", {
    name: "Minimize",
  }) as HTMLInputElement;
  const float = within(group).getByRole("radio", {
    name: "Float",
  }) as HTMLInputElement;
  expect(minimize.checked).toBe(true);
  fireEvent.click(float);
  await waitFor(() => expect(float.checked).toBe(true));
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls.filter((call) => call.method === "setPrefs"),
    ).toHaveLength(1),
  );
  expect(
    slot.inspection.rpcCalls.filter((call) => call.method === "setPrefs")[0]
      ?.input,
  ).toEqual({ patch: { threads: { headingScroll: "float" } } });
  fireEvent.click(minimize);
  await waitFor(() => expect(minimize.checked).toBe(true));
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls.filter((call) => call.method === "setPrefs"),
    ).toHaveLength(2),
  );
  expect(
    slot.inspection.rpcCalls.filter((call) => call.method === "setPrefs")[1]
      ?.input,
  ).toEqual({ patch: { threads: { headingScroll: "minimize" } } });
});

it("shows the minimized title's settings only while the title minimizes", async () => {
  const slot = await mount("threads");
  const scrollRow = () =>
    slot.getByRole("radiogroup", { name: "Title on scroll" });
  const transition = () =>
    slot.queryAllByRole("button", { name: "Title transition" });
  const alignment = () =>
    slot.queryAllByRole("radiogroup", { name: "Title alignment" });
  await slot.findByRole("radiogroup", { name: "Title on scroll" });
  await waitFor(() => expect(transition()).toHaveLength(1));
  expect(alignment()).toHaveLength(1);
  fireEvent.click(within(scrollRow()).getByRole("radio", { name: "Float" }));
  await waitFor(() => expect(transition()).toHaveLength(0));
  expect(alignment()).toHaveLength(0);
  // Their stored choices survive: floating only hides the settings.
  fireEvent.click(within(scrollRow()).getByRole("radio", { name: "Minimize" }));
  await waitFor(() => expect(transition()).toHaveLength(1));
  expect(alignment()).toHaveLength(1);
  expect(transition()[0]!.textContent).toContain("Fade");
});

it("chooses a direct or latching scroll style, except for Fade", async () => {
  const slot = await mount("threads");
  const patches = () =>
    slot.inspection.rpcCalls
      .filter((call) => call.method === "setPrefs")
      .map((call) => call.input);
  // Fade has one behavior, so it offers no choice.
  await slot.findByRole("button", { name: "Title transition" });
  expect(
    slot.queryAllByRole("radiogroup", { name: "Scroll style" }),
  ).toHaveLength(0);
  fireEvent.click(slot.getByRole("button", { name: "Title transition" }));
  fireEvent.click(await slot.findByRole("option", { name: /^Morph/ }));
  const group = await slot.findByRole("radiogroup", { name: "Scroll style" });
  const latch = within(group).getByRole("radio", {
    name: "Latch",
  }) as HTMLInputElement;
  const direct = within(group).getByRole("radio", {
    name: "Direct",
  }) as HTMLInputElement;
  expect(latch.checked).toBe(true);
  fireEvent.click(direct);
  await waitFor(() => expect(direct.checked).toBe(true));
  await waitFor(() =>
    expect(patches()).toContainEqual({
      patch: { threads: { headingHandoff: "direct" } },
    }),
  );
  fireEvent.click(latch);
  await waitFor(() => expect(latch.checked).toBe(true));
  await waitFor(() =>
    expect(patches()).toContainEqual({
      patch: { threads: { headingHandoff: "latch" } },
    }),
  );
});

it("chooses between left aligned and centered titles", async () => {
  const slot = await mount("threads");
  const group = await slot.findByRole("radiogroup", {
    name: "Title alignment",
  });
  const left = within(group).getByRole("radio", {
    name: "Left",
  }) as HTMLInputElement;
  const centered = within(group).getByRole("radio", {
    name: "Centered",
  }) as HTMLInputElement;
  expect(left.checked).toBe(true);
  fireEvent.click(centered);
  await waitFor(() => expect(centered.checked).toBe(true));
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls.filter((call) => call.method === "setPrefs"),
    ).toHaveLength(1),
  );
  expect(
    slot.inspection.rpcCalls.filter((call) => call.method === "setPrefs")[0]
      ?.input,
  ).toEqual({ patch: { threads: { headingAlign: "center" } } });
});

it("saves the Keep titles current switch", async () => {
  const slot = await mount("threads");
  fireEvent.click(
    await slot.findByRole("switch", { name: "Keep titles current" }),
  );
  await waitFor(() =>
    expect(slot.inspection.rpcCalls).toContainEqual({
      method: "setPrefs",
      input: { patch: { threads: { autoTitle: false } } },
    }),
  );
});

it("saves the thread context card toggle under Context card, on by default", async () => {
  const slot = await mount("threads");
  const group = await slot.findByRole("region", { name: "Context card" });
  const toggle = within(group).getByRole("switch", {
    name: "Workstream and similar threads",
  });
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(toggle);
  await waitFor(() =>
    expect(slot.inspection.rpcCalls).toContainEqual({
      method: "setPrefs",
      input: { patch: { threads: { showContextCard: false } } },
    }),
  );
});

it("surfaces settings save failures and reverts optimistic state", async () => {
  const slot = await mount("threads", {
    setPrefs: async () => {
      throw new Error("Save failed");
    },
  });
  const toggle = await slot.findByRole("switch", {
    name: "Keep titles current",
  });
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(toggle);
  await waitFor(() =>
    expect(slot.getByRole("alert").textContent).toContain("Save failed"),
  );
  expect(toggle.getAttribute("aria-checked")).toBe("true");
});

it("saves each title bar and row hover switch under Action buttons, all on by default", async () => {
  const slot = await mount("threads");
  const group = await slot.findByRole("region", { name: "Action buttons" });
  expect(
    within(group)
      .getAllByRole("switch")
      .map((toggle) => toggle.getAttribute("aria-label")),
  ).toEqual([
    "Pin in title bar",
    "Pin on row hover",
    "Snooze in title bar",
    "Snooze on row hover",
    "Archive in title bar",
    "Archive on row hover",
  ]);

  for (const [label, key] of [
    ["Pin in title bar", "showPinButton"],
    ["Pin on row hover", "showRowPinButton"],
    ["Snooze in title bar", "showSnoozeButton"],
    ["Snooze on row hover", "showRowSnoozeButton"],
    ["Archive in title bar", "showArchiveButton"],
    ["Archive on row hover", "showRowArchiveButton"],
  ] as const) {
    const toggle = within(group).getByRole("switch", { name: label });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(toggle.getAttribute("aria-checked")).toBe("false"),
    );
    expect(
      slot.inspection.rpcCalls
        .filter((call) => call.method === "setPrefs")
        .map((call) => call.input),
    ).toContainEqual({ patch: { threads: { [key]: false } } });
  }
});

it("saves Pull requests preferences", async () => {
  const slot = await mount("pull-requests");
  const toggle = await slot.findByRole("switch", {
    name: "Watch opened and reviewed pull requests",
  });
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  expect(
    slot.getByText(
      "Tells agents to watch open pull requests they open or submit a review on with WatchPullRequest, and leave pull requests they only read or reference unwatched unless you ask. New sessions pick up changes.",
    ),
  ).toBeTruthy();
  fireEvent.click(toggle);
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls.filter((call) => call.method === "setPrefs"),
    ).toHaveLength(1),
  );
  expect(
    slot.inspection.rpcCalls
      .filter((call) => call.method === "setPrefs")
      .map((call) => call.input),
  ).toEqual([{ patch: { pullRequests: { watchByDefault: false } } }]);
  await waitFor(() =>
    expect(
      slot.getByText(
        "Off: agents watch pull requests only when you ask. New sessions pick up changes.",
      ),
    ).toBeTruthy(),
  );
});

it("saves New threads preferences", async () => {
  const slot = await mount("new-work");
  await slot.findByRole("switch", { name: "Name and organize as you write" });
  expect(
    slot.getByText(
      "Preview a new thread's workstream in the composer after you pause typing, using the new-thread model. Sending the previewed draft reuses that result without a second call.",
    ),
  ).toBeTruthy();
  fireEvent.click(
    slot.getByRole("switch", { name: "Name and organize as you write" }),
  );
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls.filter((call) => call.method === "setPrefs"),
    ).toHaveLength(1),
  );
  expect(
    slot.inspection.rpcCalls
      .filter((call) => call.method === "setPrefs")
      .map((call) => call.input),
  ).toEqual([{ patch: { newWork: { organizeAsYouWrite: false } } }]);
  fireEvent.click(await slot.findByRole("button", { name: "Default project" }));
  fireEvent.click(await slot.findByRole("option", { name: "No project" }));
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls
        .filter((call) => call.method === "setPrefs")
        .map((call) => call.input),
    ).toEqual([
      { patch: { newWork: { organizeAsYouWrite: false } } },
      { patch: { newWork: { defaultProjectId: "" } } },
    ]),
  );
});

it("saves the worker project in Advanced", async () => {
  const slot = await mount("advanced");
  fireEvent.click(await slot.findByRole("button", { name: "Worker project" }));
  fireEvent.click(await slot.findByRole("option", { name: "First project" }));
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls
        .filter((call) => call.method === "setPrefs")
        .map((call) => call.input),
    ).toEqual([{ patch: { advanced: { workerProjectId: "" } } }]),
  );
});

it("turns Suggest changes off and on from its model row", async () => {
  const slot = await mount("models");
  fireEvent.click(await slot.findByRole("switch", { name: "Suggest changes" }));
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls
        .filter((call) => call.method === "setPrefs")
        .map((call) => call.input),
    ).toEqual([{ patch: { organize: { suggestions: false } } }]),
  );
});

it("keeps every model picker in Models, none in the feature sections", async () => {
  for (const [id, toggle] of [
    ["threads", "Keep titles current"],
    ["new-work", "Name and organize as you write"],
  ] as const) {
    const section = await mount(id);
    await section.findByRole("switch", { name: toggle });
    expect(section.queryByTestId("bb-provider-model-picker")).toBeNull();
    section.lifecycle.unmount();
  }
  const models = await mount("models");
  const pickers = await models.findAllByTestId("bb-provider-model-picker");
  expect(pickers).toHaveLength(MODELS.length);
  MODELS.forEach(([label, model], index) => {
    const picker = within(settingRow(models, label)).getByTestId(
      "bb-provider-model-picker",
    );
    // Rows follow a thread's life: named, updated, then organized.
    expect(picker).toBe(pickers[index]);
    expect(
      (within(picker).getByLabelText("Model") as HTMLInputElement).value,
    ).toBe(model);
  });
});

it("saves each model to its own preference", async () => {
  const slot = await mount("models");
  await slot.findAllByTestId("bb-provider-model-picker");
  const keys = [
    { analysis: "newThreadModel" },
    { analysis: "turnEndModel" },
    { organize: "categoryModel" },
    { organize: "suggestionModel" },
  ];
  for (const [label] of MODELS) {
    const row = within(settingRow(slot, label));
    fireEvent.change(row.getByLabelText("Provider ID"), {
      target: { value: "openai" },
    });
    fireEvent.change(row.getByLabelText("Model"), {
      target: { value: "gpt-4.1" },
    });
    fireEvent.click(
      row.getByRole("button", { name: "Apply execution selection" }),
    );
  }
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls.filter((call) => call.method === "setPrefs"),
    ).toHaveLength(keys.length),
  );
  const patches = slot.inspection.rpcCalls
    .filter((call) => call.method === "setPrefs")
    .map((call) => (call.input as { patch: Record<string, object> }).patch);
  keys.forEach((key, index) => {
    const [group, pref] = Object.entries(key)[0]!;
    expect(Object.keys(patches[index]!)).toEqual([group]);
    expect(
      (patches[index]![group] as Record<string, { model: string }>)[pref]
        ?.model,
    ).toBe("gpt-4.1");
  });
});

it("shows the worker-thread note for a non-gateway analysis model", async () => {
  const slot = await mount("models");
  await slot.findAllByTestId("bb-provider-model-picker");
  const note = /hidden worker thread and takes several seconds longer/i;
  expect(slot.queryByText(note)).toBeNull();
  const row = within(settingRow(slot, "Update threads after each turn"));
  fireEvent.change(row.getByLabelText("Provider ID"), {
    target: { value: "openai" },
  });
  fireEvent.change(row.getByLabelText("Model"), {
    target: { value: "gpt-4.1" },
  });
  fireEvent.click(
    row.getByRole("button", { name: "Apply execution selection" }),
  );
  // Only the row whose model changed gains the note.
  await waitFor(() => expect(slot.getAllByText(note)).toHaveLength(1));
  expect(row.getByText(note)).toBeTruthy();
});

it("shows the Analysis machine only when more than one machine is connected", async () => {
  const alone = await mount("models", {
    machines: [{ id: "m1", name: "Laptop" }],
  });
  await alone.findAllByTestId("bb-provider-model-picker");
  await waitFor(() =>
    expect(
      alone.inspection.rpcCalls.some((call) => call.method === "machines"),
    ).toBe(true),
  );
  expect(alone.queryByRole("button", { name: "Analysis machine" })).toBeNull();
  alone.lifecycle.unmount();
  const several = await mount("models", {
    machines: [
      { id: "m1", name: "Laptop" },
      { id: "m2", name: "Studio" },
    ],
  });
  expect(
    await several.findByRole("button", { name: "Analysis machine" }),
  ).toBeTruthy();
  fireEvent.click(several.getByRole("button", { name: "Analysis machine" }));
  fireEvent.click(await several.findByRole("option", { name: "Studio" }));
  await waitFor(() =>
    expect(
      several.inspection.rpcCalls
        .filter((call) => call.method === "setPrefs")
        .map((call) => call.input),
    ).toEqual([{ patch: { advanced: { hostId: "m2" } } }]),
  );
});

it("records on its own, and shows the debug UI only while its switch is on", async () => {
  const slot = await mount("advanced");
  // Recording is separate from the UI, and on by default.
  const recording = await slot.findByRole("switch", {
    name: "Record model traces",
  });
  expect(recording.getAttribute("aria-checked")).toBe("true");
  const master = slot.getByRole("switch", { name: "Debug UI" });
  expect(master.getAttribute("aria-checked")).toBe("false");
  for (const label of SURFACES)
    expect(slot.queryByRole("switch", { name: label })).toBeNull();

  fireEvent.click(master);
  for (const label of SURFACES) {
    const toggle = await slot.findByRole("switch", { name: label });
    // Turning the UI on leaves every surface on.
    expect(toggle.getAttribute("aria-checked")).toBe("true");
  }

  // One panel holds recording, the debug UI, and the surfaces it turns on.
  const panel = recording.closest(".bg-card")!;
  expect(
    slot.getByRole("switch", { name: "Debug UI" }).closest(".bg-card"),
  ).toBe(panel);
  for (const label of SURFACES)
    expect(panel.contains(slot.getByRole("switch", { name: label }))).toBe(
      true,
    );

  fireEvent.click(
    slot.getByRole("switch", { name: "Composer routing diagnostics" }),
  );
  await waitFor(() =>
    expect(
      slot
        .getByRole("switch", { name: "Composer routing diagnostics" })
        .getAttribute("aria-checked"),
    ).toBe("false"),
  );
  expect(
    slot.inspection.rpcCalls
      .filter((call) => call.method === "setPrefs")
      .map((call) => call.input),
  ).toEqual([
    { patch: { advanced: { debugUi: true } } },
    { patch: { advanced: { debugComposer: false } } },
  ]);
  // The other surfaces keep the debug UI they were given.
  expect(
    slot
      .getByRole("switch", { name: "Inspect trace buttons" })
      .getAttribute("aria-checked"),
  ).toBe("true");
});

it("keeps experimental Todos off by default in Advanced and saves toggles", async () => {
  const slot = await mount("advanced");
  const experimental = await slot.findByRole("region", {
    name: "Experimental",
  });
  const toggle = within(experimental).getByRole("switch", { name: "Todos" });
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  expect(
    within(experimental).getByText(
      "Experimental. Off: hides todo UI, leaves todos out of Up Next, and disables the WorkstreamsTodo tool and CLI.",
    ),
  ).toBeTruthy();

  fireEvent.click(toggle);
  await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
  expect(
    slot.inspection.rpcCalls
      .filter((call) => call.method === "setPrefs")
      .map((call) => call.input),
  ).toEqual([{ patch: { todos: { enabled: true } } }]);
  expect(
    within(experimental).getByText(
      "Experimental. Shows the Todos tab and Up Next quick-add, ranks todos in Up Next, and enables the WorkstreamsTodo tool and CLI. New sessions pick up changes.",
    ),
  ).toBeTruthy();
});

it("lists every color token with what it draws with now", async () => {
  const slot = await mount("colors");
  for (const name of [
    "Complete",
    "Blocked",
    "Needs input",
    "Waiting",
    "Failed",
    "Automatic",
  ])
    expect(
      await slot.findByRole("button", { name: `${name} color` }),
    ).toBeTruthy();
  expect(
    slot.container.querySelector('[data-ws-color-caption="complete"]')
      ?.textContent,
  ).toBe("Default (Success)");
  expect(
    slot
      .getByRole("switch", { name: "Use vivid colors" })
      .getAttribute("aria-checked"),
  ).toBe("true");
  expect(slot.container.querySelector('input[type="color"]')).toBeNull();
});

/** Opens a token's swatch picker and returns it. */
async function openPicker(
  slot: Awaited<ReturnType<typeof mount>>,
  name: string,
) {
  fireEvent.click(await slot.findByRole("button", { name: `${name} color` }));
  return within(
    await screen.findByRole("radiogroup", { name: `${name} color` }),
  );
}

const setPrefsInputs = (slot: Awaited<ReturnType<typeof mount>>) =>
  slot.inspection.rpcCalls
    .filter((call) => call.method === "setPrefs")
    .map((call) => call.input);

it("picks a default, theme, or custom color from a token's swatches", async () => {
  const slot = await mount("colors");
  let picker = await openPicker(slot, "Blocked");
  expect(
    picker.getByRole("radio", { name: "Default (Destructive)" }),
  ).toHaveProperty("checked", true);
  fireEvent.click(picker.getByRole("radio", { name: "Warning" }));
  await waitFor(() => expect(setPrefsInputs(slot)).toHaveLength(1));
  await waitFor(() =>
    expect(
      slot.container.querySelector('[data-ws-color-caption="blocked"]')
        ?.textContent,
    ).toBe("Warning"),
  );
  fireEvent.click(picker.getByRole("radio", { name: "Custom color" }));
  const hex = await screen.findByLabelText("Blocked hex color");
  fireEvent.change(hex, { target: { value: "AA3366" } });
  fireEvent.keyDown(hex, { key: "Enter" });
  fireEvent.change(hex, { target: { value: "#12" } });
  fireEvent.blur(hex);
  expect((hex as HTMLInputElement).value).toBe("#aa3366");
  fireEvent.change(screen.getByLabelText("Blocked custom color"), {
    target: { value: "#336699" },
  });
  await waitFor(() => expect(setPrefsInputs(slot)).toHaveLength(4));
  picker = within(screen.getByRole("radiogroup", { name: "Blocked color" }));
  fireEvent.click(picker.getByRole("radio", { name: "Default (Destructive)" }));
  await waitFor(() => expect(setPrefsInputs(slot)).toHaveLength(5));
  expect(setPrefsInputs(slot)).toEqual([
    { patch: { colors: { blocked: { kind: "theme", color: "warning" } } } },
    // jsdom can't paint, so the picker starts from the neutral fallback.
    { patch: { colors: { blocked: { kind: "custom", color: "#808080" } } } },
    { patch: { colors: { blocked: { kind: "custom", color: "#aa3366" } } } },
    { patch: { colors: { blocked: { kind: "custom", color: "#336699" } } } },
    { patch: { colors: { blocked: { kind: "default" } } } },
  ]);
});

it("switches the default set and names each defaulted token's theme color", async () => {
  const slot = await mount("colors");
  fireEvent.click(
    await slot.findByRole("switch", { name: "Use vivid colors" }),
  );
  await waitFor(() =>
    expect(
      slot.container.querySelector('[data-ws-color-caption="complete"]')
        ?.textContent,
    ).toBe("Default (Success)"),
  );
  expect(setPrefsInputs(slot)).toEqual([
    { patch: { colors: { vivid: false } } },
  ]);
  const picker = await openPicker(slot, "Needs input");
  // The Default swatch now names the theme color it stands for.
  expect(
    picker.getByRole("radio", { name: "Default (Attention)" }),
  ).toHaveProperty("checked", true);
  expect(picker.getByRole("radio", { name: "Attention" })).toHaveProperty(
    "checked",
    false,
  );
});

it("installs scoped theme colors and removes them on unmount", async () => {
  const overlay = { component: ColorTokenStyle };
  const styles = () =>
    document.head.querySelectorAll("style[data-ws-color-tokens]");
  let prefs = parsePrefs({});
  const atDefaults = renderSlot(
    overlay,
    {},
    { rpc: { prefs: () => ({ prefs }) } },
  );
  await waitFor(() =>
    expect(
      atDefaults.inspection.rpcCalls.some((call) => call.method === "prefs"),
    ).toBe(true),
  );
  await waitFor(() => expect(styles()).toHaveLength(1));
  expect(styles()[0]!.textContent).toContain(
    "--ws-blocked: var(--destructive);",
  );
  atDefaults.lifecycle.unmount();

  prefs = mergePrefs(prefs, {
    colors: { complete: { kind: "custom", color: "#228833" } },
  });
  const custom = renderSlot(overlay, {}, { rpc: { prefs: () => ({ prefs }) } });
  await waitFor(() => expect(styles()).toHaveLength(1));
  expect(styles()[0]!.textContent).toContain("--ws-complete: #228833;");
  custom.lifecycle.unmount();
  expect(styles()).toHaveLength(0);
});
