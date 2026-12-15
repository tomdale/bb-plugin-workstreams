// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { ColorSettings } from "../../src/app/settings/ColorSettings.tsx";
import {
  AdvancedSettings,
  GitHubSettings,
  SidebarSettings,
  StyleSettings,
  ThreadsSettings,
  UpNextSettings,
  WorkingIndicatorSettings,
} from "../../src/app/settings/FeatureSettings.tsx";
import { WorkstreamsSettings } from "../../src/app/settings/WorkstreamsSettings.tsx";
import { ColorTokenStyle } from "../../src/app/theme/ColorTokenStyle.tsx";
import { mergePrefs, parsePrefs } from "../../src/domain/prefs.ts";
import {
  DEFAULT_SNOOZE_PREFS,
  applySnoozePrefsPatch,
  type SnoozePrefsPatch,
} from "../../src/domain/snooze.ts";
import {
  evaluateLimits,
  limitsOf,
  type SpendState,
  type UsageTotalsByWindow,
} from "../../src/domain/usage.ts";
import { emptyState } from "./fixtures.ts";
import { chooseOption } from "./select.ts";

/** What the debug UI shows, each with its own switch. */
const SURFACES = [
  "Inspect trace buttons",
  "Debug thread buttons",
  "Feedback composer",
  "Model traces in Activity",
  "Composer routing diagnostics",
  "Thread Info and context card",
];

/** The 4 co-located model pickers in Threads, in order, with their defaults. */
const THREAD_MODELS = [
  ["Name and organize new threads", "vercel-ai-gateway/openai/gpt-6.2-sol"],
  ["Update threads after each turn", "vercel-ai-gateway/openai/gpt-6.2-sol"],
  ["Suggest changes", "vercel-ai-gateway/openai/gpt-6.2-sol"],
  ["Arrange categories", "vercel-ai-gateway/anthropic/claude-sonnet-5.5"],
] as const;

afterEach(cleanup);

/** The settings row labeled `label`: its label sits two levels inside it. */
function settingRow(slot: Awaited<ReturnType<typeof mount>>, label: string) {
  return slot.getByText(label, { selector: "p" }).parentElement!
    .parentElement as HTMLElement;
}

const NOW = new Date(2026, 6, 16, 15, 42).getTime();
const spendStateFor = (patch: Partial<UsageTotalsByWindow> = {}): SpendState =>
  evaluateLimits(
    limitsOf(parsePrefs({}).usage),
    {
      hour: { cost: 0.5, calls: 20, unmetered: 0 },
      day: { cost: 4, calls: 200, unmetered: 0 },
      month: { cost: 40, calls: 2000, unmetered: 0 },
      ...patch,
    },
    NOW,
  );

async function mount(
  sectionId: string,
  options: {
    machines?: { id: string; name: string }[];
    stored?: unknown;
    spendState?: SpendState;
    setPrefs?: (
      input: unknown,
    ) => { prefs: unknown } | Promise<{ prefs: unknown }>;
  } = {},
) {
  let prefs = parsePrefs(options.stored ?? {});
  let snoozePrefs = DEFAULT_SNOOZE_PREFS;
  let recapPrefs = { required: true, layout: "full" };
  let presentationPrefs = {
    enabled: false,
    model: { kind: "gateway", model: "openai/gpt-6-luna" },
  };
  let usageState = options.spendState ?? spendStateFor();
  const components = {
    workstreams: WorkstreamsSettings,
    sidebar: SidebarSettings,
    "up-next": UpNextSettings,
    "working-indicator": WorkingIndicatorSettings,
    colors: ColorSettings,
    style: StyleSettings,
    threads: ThreadsSettings,
    github: GitHubSettings,
    advanced: AdvancedSettings,
  };
  const section = {
    component: components[sectionId as keyof typeof components],
  };
  return renderSlot(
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
        recapPrefs: () => ({ prefs: recapPrefs }),
        setRecapPrefs: (input: unknown) => {
          recapPrefs = {
            ...recapPrefs,
            ...(input as { patch: Partial<typeof recapPrefs> }).patch,
          };
          return { prefs: recapPrefs };
        },
        presentationPrefs: () => ({ prefs: presentationPrefs }),
        setPresentationPrefs: (input: unknown) => {
          presentationPrefs = {
            ...presentationPrefs,
            ...(input as { patch: Partial<typeof presentationPrefs> }).patch,
          };
          return { prefs: presentationPrefs };
        },
        state: () => ({
          ...emptyState(),
          snoozes: {},
          snoozePrefs,
        }),
        setSnoozePrefs: (input: unknown) => {
          snoozePrefs = applySnoozePrefsPatch(
            snoozePrefs,
            (input as { patch: SnoozePrefsPatch }).patch,
          );
          return { prefs: snoozePrefs };
        },
        tree: () => ({ workstreams: [] }),
        machines: () => ({ machines: options.machines ?? [] }),
        spinner: () => ({
          spinner: { shape: "spokes", primary: "subtle", secondary: "auto" },
        }),
        setSpinner: (input: unknown) => input as { spinner: unknown },
        usage: () => ({ state: usageState }),
        usageResume: () => {
          usageState = spendStateFor();
          return { state: usageState };
        },
      } as never,
    },
  );
}

it("renders compact working indicator shapes and unified color picker", async () => {
  const slot = await mount("working-indicator");
  const styles = await slot.findByRole("radiogroup", {
    name: "Working indicator style",
  });
  expect(styles.querySelectorAll("input[type=radio]")).toHaveLength(7);
  expect(
    slot.getByText("How a working thread is marked in the sidebar."),
  ).toBeTruthy();

  const colorBtn = slot.getByRole("button", { name: "Indicator color" });
  expect(colorBtn.textContent).toContain("Subtle gray");
  fireEvent.click(colorBtn);
  const picker = within(
    await screen.findByRole("radiogroup", { name: "Indicator color" }),
  );
  fireEvent.click(picker.getByRole("radio", { name: "Green" }));
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls.filter((call) => call.method === "setSpinner"),
    ).toHaveLength(1),
  );
});

it("renders four sidebar section toggles (PR badges moved to GitHub) and saves them", async () => {
  const slot = await mount("sidebar");
  for (const label of ["Up Next", "Recents", "Snoozed", "Archived"]) {
    expect(await slot.findByRole("switch", { name: label })).toBeTruthy();
  }
  expect(slot.queryByRole("switch", { name: "Pull requests" })).toBeNull();
  const sections = slot.getByRole("region", { name: "Sections" });
  for (const label of ["Timestamp", "Thread count", "Threads that need you"])
    expect(
      within(sections).queryByRole("radiogroup", { name: label }),
    ).toBeNull();
  fireEvent.click(slot.getByRole("switch", { name: "Snoozed" }));
  fireEvent.click(slot.getByRole("switch", { name: "Archived" }));
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls.filter((call) => call.method === "setPrefs"),
    ).toHaveLength(2),
  );
  expect(
    slot.inspection.rpcCalls
      .filter((call) => call.method === "setPrefs")
      .map((call) => call.input),
  ).toEqual([
    { patch: { sidebar: { showSnoozed: false } } },
    { patch: { sidebar: { showArchived: false } } },
  ]);
});

it("saves the phone Home screen preference from SidebarSettings", async () => {
  const slot = await mount("sidebar");
  const group = await slot.findByRole("region", { name: "Home screen" });
  const toggle = within(group).getByRole("switch", {
    name: "Up Next and workstreams on phones",
  });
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
  "saves %s from a segmented control in Row details",
  async (label, key, choices) => {
    const slot = await mount("sidebar");
    const details = await slot.findByRole("region", { name: "Row details" });
    const group = within(details).getByRole("radiogroup", { name: label });
    for (const radio of within(group).getAllByRole("radio"))
      expect(radio.closest("label")?.className).toMatch(/(^|\s)relative(\s|$)/);
    expect(within(details).queryByRole("switch")).toBeNull();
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
  expect(plus).toHaveProperty("disabled", true);
  fireEvent.click(recent);
  await waitFor(() =>
    expect(
      slot.queryByRole("button", { name: "Increase recent threads shown" }),
    ).toBeNull(),
  );
});

it("updates the inert sidebar preview live for every section toggle and Recents limit", async () => {
  const slot = await mount("sidebar");
  const sections = (await slot.findByRole("region", {
    name: "Sections",
  })) as HTMLElement;
  const preview = sections.querySelector(
    "[data-sidebar-preview]",
  ) as HTMLElement;
  expect(preview).not.toBeNull();

  // Inert: preview renders no navigation links.
  expect(preview.querySelectorAll("a[href]")).toHaveLength(0);

  // All 4 optional sections are integrated with switches and enabled at defaults.
  expect(
    preview.querySelector(
      '[data-preview-section="up-next"][data-enabled="true"]',
    ),
  ).not.toBeNull();
  const recentSection = () =>
    preview.querySelector('[data-preview-section="recent"]');
  expect(
    recentSection()?.querySelectorAll('[data-row-location="recent"]'),
  ).toHaveLength(5);
  expect(
    preview.querySelector(
      '[data-preview-section="archived"][data-enabled="true"]',
    ),
  ).not.toBeNull();
  expect(
    preview.querySelector(
      '[data-preview-section="snoozed"][data-enabled="true"]',
    ),
  ).not.toBeNull();

  // Stepping Recents count inside the preview immediately changes the number of Recents rows.
  fireEvent.click(
    within(preview).getByRole("button", {
      name: "Increase recent threads shown",
    }),
  );
  await waitFor(() =>
    expect(
      recentSection()?.querySelectorAll('[data-row-location="recent"]'),
    ).toHaveLength(6),
  );
  fireEvent.click(
    within(preview).getByRole("button", {
      name: "Decrease recent threads shown",
    }),
  );
  fireEvent.click(
    within(preview).getByRole("button", {
      name: "Decrease recent threads shown",
    }),
  );
  await waitFor(() =>
    expect(
      recentSection()?.querySelectorAll('[data-row-location="recent"]'),
    ).toHaveLength(4),
  );

  // Toggling each integrated switch off disables the section in place and hides its rows.
  for (const [label, key, rowLocation] of [
    ["Up Next", "up-next", "up-next"],
    ["Recents", "recent", "recent"],
    ["Archived", "archived", "archived"],
    ["Snoozed", "snoozed", "snoozed"],
  ] as const) {
    fireEvent.click(within(preview).getByRole("switch", { name: label }));
    await waitFor(() =>
      expect(
        preview
          .querySelector(`[data-preview-section="${key}"]`)
          ?.getAttribute("data-enabled"),
      ).toBe("false"),
    );
    expect(
      preview.querySelectorAll(`[data-row-location="${rowLocation}"]`),
    ).toHaveLength(0);
    // Switch remains reachable in the dimmed header so the user can turn it back on.
    expect(
      within(preview)
        .getByRole("switch", { name: label })
        .getAttribute("aria-checked"),
    ).toBe("false");
  }
});

it("updates the sidebar preview live for Rows, Timestamp, Thread count, and Threads that need you, with spotlight linkage", async () => {
  const slot = await mount("sidebar");
  const sections = (await slot.findByRole("region", {
    name: "Sections",
  })) as HTMLElement;
  const preview = sections.querySelector(
    "[data-sidebar-preview]",
  ) as HTMLElement;
  const details = slot.getByRole("region", { name: "Row details" });

  // Hovering/focusing a Row details control spotlights the matching target in the preview.
  const timestampGroup = within(details).getByRole("radiogroup", {
    name: "Timestamp",
  });
  fireEvent.mouseEnter(timestampGroup.parentElement!);
  expect(preview.getAttribute("data-spotlight")).toBe("timestamps");
  fireEvent.mouseLeave(timestampGroup.parentElement!);
  expect(preview.getAttribute("data-spotlight")).toBeNull();

  // Compact rows: Up Next stays multi-line; Recents and Workstreams stay 1-line.
  expect(
    preview.querySelectorAll('[data-row-location="up-next"][data-multiline]'),
  ).toHaveLength(1);
  expect(
    preview.querySelectorAll('[data-row-location="group"][data-multiline]'),
  ).toHaveLength(0);
  expect(
    preview.querySelectorAll('[data-row-location="recent"][data-multiline]'),
  ).toHaveLength(0);

  // Switching to Full turns Recents and Workstream rows multi-line while keeping Archived 1-line.
  fireEvent.click(
    within(within(details).getByRole("radiogroup", { name: "Rows" })).getByRole(
      "radio",
      { name: "Full" },
    ),
  );
  await waitFor(() =>
    expect(
      preview.querySelectorAll('[data-row-location="group"][data-multiline]'),
    ).toHaveLength(2),
  );
  expect(
    preview.querySelectorAll('[data-row-location="recent"][data-multiline]'),
  ).toHaveLength(5);

  // Expand Archived locally and confirm its rows remain 1-line even in Full mode.
  const callsBeforeLocalToggle = slot.inspection.rpcCalls.length;
  fireEvent.click(within(preview).getByRole("button", { name: /^Archived/ }));
  expect(
    preview.querySelectorAll('[data-row-location="archived"]'),
  ).toHaveLength(2);
  expect(
    preview.querySelectorAll('[data-row-location="archived"][data-multiline]'),
  ).toHaveLength(0);
  expect(slot.inspection.rpcCalls).toHaveLength(callsBeforeLocalToggle);

  // Timestamps: Always -> On hover -> Never.
  expect(
    preview.querySelectorAll('[data-timestamp="show"]').length,
  ).toBeGreaterThan(0);
  expect(preview.querySelector("[data-preview-hover]")).toBeNull();

  fireEvent.click(
    within(timestampGroup).getByRole("radio", { name: "On hover" }),
  );
  await waitFor(() =>
    expect(
      preview.querySelectorAll('[data-timestamp="hover"]').length,
    ).toBeGreaterThan(0),
  );
  expect(preview.querySelectorAll('[data-timestamp="show"]')).toHaveLength(0);
  expect(preview.querySelectorAll("[data-preview-hover]")).toHaveLength(1);

  fireEvent.click(within(timestampGroup).getByRole("radio", { name: "Never" }));
  await waitFor(() =>
    expect(preview.querySelectorAll("[data-timestamp]")).toHaveLength(0),
  );
  expect(preview.querySelector("[data-preview-hover]")).toBeNull();

  // Thread count & Threads that need you: Billing starts expanded, Search starts collapsed.
  const billing = () =>
    preview.querySelector('[data-preview-workstream="billing"]')!;
  const search = () =>
    preview.querySelector('[data-preview-workstream="search"]')!;

  // Default ("When collapsed"): Search shows both counts, Billing shows neither.
  expect(billing().querySelector("[data-preview-total]")).toBeNull();
  expect(billing().querySelector("[data-preview-needs-you]")).toBeNull();
  expect(search().querySelector("[data-preview-total]")?.textContent).toBe("4");
  expect(search().querySelector("[data-preview-needs-you]")?.textContent).toBe(
    "2",
  );

  // Local collapse toggle updates When collapsed counts without any RPC write.
  const callsBeforeFold = slot.inspection.rpcCalls.length;
  fireEvent.click(
    within(preview).getByRole("button", { name: "Collapse Billing" }),
  );
  expect(billing().querySelector("[data-preview-total]")?.textContent).toBe(
    "2",
  );
  expect(billing().querySelector("[data-preview-needs-you]")?.textContent).toBe(
    "1",
  );
  fireEvent.click(
    within(preview).getByRole("button", { name: "Expand Billing" }),
  );
  expect(billing().querySelector("[data-preview-total]")).toBeNull();
  expect(slot.inspection.rpcCalls).toHaveLength(callsBeforeFold);

  // Thread count: Always shows on expanded Billing too; Never hides both.
  const threadCountGroup = within(details).getByRole("radiogroup", {
    name: "Thread count",
  });
  fireEvent.click(
    within(threadCountGroup).getByRole("radio", { name: "Always" }),
  );
  await waitFor(() =>
    expect(billing().querySelector("[data-preview-total]")?.textContent).toBe(
      "2",
    ),
  );
  expect(search().querySelector("[data-preview-total]")?.textContent).toBe("4");

  fireEvent.click(
    within(threadCountGroup).getByRole("radio", { name: "Never" }),
  );
  await waitFor(() =>
    expect(preview.querySelectorAll("[data-preview-total]")).toHaveLength(0),
  );

  // Threads that need you: Always shows on expanded Billing too; Never hides both.
  const needsYouGroup = within(details).getByRole("radiogroup", {
    name: "Threads that need you",
  });
  fireEvent.click(within(needsYouGroup).getByRole("radio", { name: "Always" }));
  await waitFor(() =>
    expect(
      billing().querySelector("[data-preview-needs-you]")?.textContent,
    ).toBe("1"),
  );
  expect(search().querySelector("[data-preview-needs-you]")?.textContent).toBe(
    "2",
  );

  fireEvent.click(within(needsYouGroup).getByRole("radio", { name: "Never" }));
  await waitFor(() =>
    expect(preview.querySelectorAll("[data-preview-needs-you]")).toHaveLength(
      0,
    ),
  );
});

it("saves Up Next settings and uses a non-searchable SelectField for Prioritize recent threads", async () => {
  const slot = await mount("up-next");
  const shown = await slot.findByLabelText("threads shown", {
    selector: "output",
  });
  expect(shown.textContent).toBe("5");
  fireEvent.click(slot.getByRole("button", { name: "Increase threads shown" }));
  await waitFor(() => expect(shown.textContent).toBe("6"));
  fireEvent.click(slot.getByRole("switch", { name: "Show read threads" }));
  fireEvent.click(
    slot.getByRole("switch", { name: "Prioritize unread threads" }),
  );
  chooseOption(slot.getByLabelText("Prioritize recent threads"), "Last day");
  fireEvent.click(slot.getByRole("switch", { name: "Show Auto toggle" }));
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

it("describes the recent-thread window dynamically in Up Next", async () => {
  const slot = await mount("up-next");
  expect(
    await slot.findByText(
      "Threads keep their place, however recently their turn ended.",
    ),
  ).toBeTruthy();
  chooseOption(slot.getByLabelText("Prioritize recent threads"), "Last day");
  expect(
    await slot.findByText(
      "Threads whose turn ended in the last day come before older ones. Inside that group, unread threads come first, then the ones that need your answer or review.",
    ),
  ).toBeTruthy();
  fireEvent.click(
    slot.getByRole("switch", { name: "Prioritize unread threads" }),
  );
  expect(
    await slot.findByText(
      "Threads whose turn ended in the last day come before older ones. Inside that group, threads rank by what they need from you.",
    ),
  ).toBeTruthy();
});

it("co-locates New threads, Titles & organizing (with 4 models), Action buttons, Heading, and Context card inside Threads", async () => {
  const slot = await mount("threads");
  await slot.findByRole("switch", { name: "Name and organize as you write" });
  const pickers = await slot.findAllByTestId("bb-provider-model-picker");
  expect(pickers).toHaveLength(THREAD_MODELS.length);
  THREAD_MODELS.forEach(([label, model], index) => {
    const picker = within(settingRow(slot, label)).getByTestId(
      "bb-provider-model-picker",
    );
    expect(picker).toBe(pickers[index]);
    expect(
      (within(picker).getByLabelText("Model") as HTMLInputElement).value,
    ).toBe(model);
  });

  // Action buttons matrix saves all 6 switches.
  const actionsGroup = slot.getByRole("region", { name: "Action buttons" });
  expect(
    within(actionsGroup)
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

  // Context card has a self-contained label.
  const contextGroup = slot.getByRole("region", { name: "Context card" });
  expect(
    within(contextGroup).getByRole("switch", {
      name: "Show workstream and similar threads in context card",
    }),
  ).toBeTruthy();
});

it("tucks Heading transition and Scroll style inside Transition and motion disclosure and hides them on Float", async () => {
  const slot = await mount("threads");
  await slot.findByRole("radiogroup", { name: "Title on scroll" });
  // Collapsed by default.
  expect(slot.queryByRole("button", { name: "Title transition" })).toBeNull();
  fireEvent.click(slot.getByRole("button", { name: /Transition and motion/i }));
  const picker = await slot.findByRole("button", { name: "Title transition" });
  expect(picker.textContent).toContain("Fade");
  // ChoiceDropdown has no search input.
  fireEvent.click(picker);
  expect(screen.queryByPlaceholderText(/search title transition/i)).toBeNull();
  fireEvent.click(await screen.findByRole("option", { name: /^Morph/ }));
  const handoff = await slot.findByRole("radiogroup", { name: "Scroll style" });
  fireEvent.click(within(handoff).getByRole("radio", { name: "Direct" }));
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls
        .filter((call) => call.method === "setPrefs")
        .map((call) => call.input),
    ).toEqual([
      { patch: { threads: { headingTransition: "morph" } } },
      { patch: { threads: { headingHandoff: "direct" } } },
    ]),
  );

  // Switching to Float hides Title alignment and Transition and motion.
  fireEvent.click(
    within(slot.getByRole("radiogroup", { name: "Title on scroll" })).getByRole(
      "radio",
      { name: "Float" },
    ),
  );
  await waitFor(() =>
    expect(
      slot.queryByRole("radiogroup", { name: "Title alignment" }),
    ).toBeNull(),
  );
  expect(
    slot.queryByRole("button", { name: /Transition and motion/i }),
  ).toBeNull();
});

it("unifies PR watching, sidebar PR badges, and PR snooze wake events inside GitHubSettings", async () => {
  const slot = await mount("github");
  const watch = await slot.findByRole("switch", {
    name: "Watch opened and reviewed pull requests",
  });
  const badges = slot.getByRole("switch", {
    name: "Show pull request badges in sidebar",
  });
  const checksFailed = await slot.findByRole("switch", {
    name: "Wake on pull request events: Checks failed",
  });
  fireEvent.click(watch);
  fireEvent.click(badges);
  fireEvent.click(checksFailed);
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls
        .filter((call) => call.method === "setPrefs")
        .map((call) => call.input),
    ).toEqual([
      { patch: { pullRequests: { watchByDefault: false } } },
      { patch: { sidebar: { showPullRequests: false } } },
    ]),
  );
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls
        .filter((call) => call.method === "setSnoozePrefs")
        .map((call) => call.input),
    ).toEqual([{ patch: { events: { "checks-failed": false } } }]),
  );
});

it("keeps Where models run (Analysis machine + Worker project) and compact Debug UI in AdvancedSettings", async () => {
  const slot = await mount("advanced", {
    machines: [
      { id: "m1", name: "Laptop" },
      { id: "m2", name: "Studio" },
    ],
  });
  const machineBtn = await slot.findByRole("button", {
    name: "Analysis machine",
  });
  fireEvent.click(machineBtn);
  fireEvent.click(await slot.findByRole("option", { name: "Studio" }));
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls
        .filter((call) => call.method === "setPrefs")
        .map((call) => call.input),
    ).toContainEqual({ patch: { advanced: { hostId: "m2" } } }),
  );

  const recording = slot.getByRole("switch", { name: "Record model traces" });
  expect(recording.getAttribute("aria-checked")).toBe("true");
  const master = slot.getByRole("switch", { name: "Debug UI" });
  expect(master.getAttribute("aria-checked")).toBe("false");
  for (const label of SURFACES)
    expect(slot.queryByRole("switch", { name: label })).toBeNull();
  fireEvent.click(master);
  for (const label of SURFACES) {
    const toggle = await slot.findByRole("switch", { name: label });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
  }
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

it("collapses status color rows under Customize status colors and supports picking and resetting", async () => {
  const slot = await mount("colors");
  expect(
    (
      await slot.findByRole("switch", { name: "Use vivid colors" })
    ).getAttribute("aria-checked"),
  ).toBe("true");
  // Individual token pickers start collapsed.
  expect(slot.queryByRole("button", { name: "Blocked color" })).toBeNull();
  fireEvent.click(
    slot.getByRole("button", { name: /Customize status colors/i }),
  );
  const blockedBtn = await slot.findByRole("button", { name: "Blocked color" });
  expect(blockedBtn.textContent).toContain("Default (Destructive)");

  fireEvent.click(blockedBtn);
  const picker = within(
    await screen.findByRole("radiogroup", { name: "Blocked color" }),
  );
  fireEvent.click(picker.getByRole("radio", { name: "Warning" }));
  await waitFor(() =>
    expect(
      slot.container.querySelector('[data-ws-color-caption="blocked"]')
        ?.textContent,
    ).toContain("Warning"),
  );
  // Summary reflects customization and offers Reset.
  expect(slot.getByText("1 customized")).toBeTruthy();
  fireEvent.click(slot.getByRole("button", { name: "Reset status colors" }));
  await waitFor(() => expect(slot.getByText("Default")).toBeTruthy());
});

it("renders all 9 sections in WorkstreamsSettings, pins spend-paused banner at top, and searches across sections + Mobile", async () => {
  const paused = spendStateFor({
    day: { cost: 31, calls: 900, unmetered: 0 },
  });
  const slot = await mount("workstreams", {
    stored: { sidebar: { rows: "full" } },
    spendState: paused,
  });

  // All 9 section jump buttons are present in order.
  const nav = await slot.findByRole("navigation", { name: "Jump to section" });
  expect(
    within(nav)
      .getAllByRole("button")
      .map((button) => button.textContent?.trim()),
  ).toEqual([
    "Sidebar",
    "Up Next",
    "Threads",
    "Recaps",
    "GitHub",
    "Snooze",
    "Style",
    "Usage",
    "Advanced",
  ]);

  // Paused spend banner renders at the top with Resume and Adjust limits.
  const pausedHeading = await slot.findByText("Model calls are paused");
  expect(pausedHeading.closest('[role="status"]')?.textContent).toContain(
    "Today's spend reached the $30.00 limit.",
  );
  expect(slot.getByRole("button", { name: "Adjust limits" })).toBeTruthy();

  // Search "phone" surfaces Sidebar -> Home screen directly.
  const search = slot.getByRole("searchbox", {
    name: "Search Workstreams settings",
  });
  fireEvent.change(search, { target: { value: "phone" } });
  expect(await slot.findByText("1 matching setting")).toBeTruthy();
  expect(
    slot.getByRole("switch", { name: "Up Next and workstreams on phones" }),
  ).toBeTruthy();

  // Search "model" surfaces all co-located models + Where models run together.
  fireEvent.change(search, { target: { value: "model" } });
  expect(
    await slot.findByText("Name and organize new threads", { selector: "p" }),
  ).toBeTruthy();
  expect(slot.getByText("Enhanced responses", { selector: "p" })).toBeTruthy();

  // Clear search and test Modified filter (stored sidebar.rows = "full").
  fireEvent.click(slot.getByRole("button", { name: "Clear search" }));
  fireEvent.click(slot.getByRole("button", { name: "Modified" }));
  expect(await slot.findByText("1 matching setting")).toBeTruthy();
  expect(slot.getByRole("radiogroup", { name: "Rows" })).toBeTruthy();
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
