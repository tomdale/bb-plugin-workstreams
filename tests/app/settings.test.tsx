// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import {
  act,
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
import { SETTINGS_INDEX } from "../../src/app/settings/settingsIndex.ts";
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
import type { Workstream } from "../../src/domain/workstreams.ts";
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

/** The 2 co-located model pickers in Threads, in order, with their defaults. */
const THREAD_MODELS = [
  ["Thread model", "vercel-ai-gateway/openai/gpt-6.2-sol"],
  ["Organize model", "vercel-ai-gateway/openai/gpt-6.2-sol"],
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
    workstreams?: () => readonly Workstream[];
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
        tree: () => ({ workstreams: options.workstreams?.() ?? [] }),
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
    for (const [option, value] of choices) {
      fireEvent.click(within(group).getByRole("radio", { name: option }));
      await waitFor(() =>
        expect(
          within(group)
            .getByRole("radio", { name: option })
            .getAttribute("aria-checked"),
        ).toBe("true"),
      );
      expect(
        slot.inspection.rpcCalls
          .filter((call) => call.method === "setPrefs")
          .at(-1)?.input,
      ).toEqual({ patch: { sidebar: { [key]: value } } });
    }
  },
);

it("toggles Category hairlines in Row details and updates the sidebar preview live", async () => {
  const slot = await mount("sidebar");
  const details = await slot.findByRole("region", { name: "Row details" });
  const preview = slot.container.querySelector(
    "[data-sidebar-preview]",
  ) as HTMLElement;
  const toggle = within(details).getByRole("switch", {
    name: "Category hairlines",
  });
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  expect(preview.hasAttribute("data-hide-category-hairlines")).toBe(false);

  // Expand Search in the preview to verify its categorized headings appear.
  fireEvent.click(
    within(preview).getByRole("button", { name: /^Expand Search/ }),
  );
  expect(preview.querySelectorAll(".ws-category-heading").length).toBe(2);

  fireEvent.click(toggle);
  await waitFor(() =>
    expect(toggle.getAttribute("aria-checked")).toBe("false"),
  );
  expect(
    slot.inspection.rpcCalls.filter((call) => call.method === "setPrefs").at(-1)
      ?.input,
  ).toEqual({ patch: { sidebar: { showCategoryHairlines: false } } });
  expect(preview.hasAttribute("data-hide-category-hairlines")).toBe(true);
});

it("clamps the Recent stepper to 1–20, supports inline editing, and hides it while preserving its count when Recent is off", async () => {
  const slot = await mount("sidebar");
  const recent = await slot.findByRole("switch", { name: "Recents" });
  const plus = slot.getByRole("button", {
    name: "Increase recent threads shown",
  });
  const minus = slot.getByRole("button", {
    name: "Decrease recent threads shown",
  });
  const spin = slot.getByRole("spinbutton", { name: "recent threads shown" });
  expect(spin.getAttribute("aria-valuetext")).toBe("5 threads");

  // Toggle switch sits to the right of the section label, before the stepper.
  expect(
    recent.compareDocumentPosition(spin) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();

  // Direct inline edit clamps out-of-range input and renders singular at 1.
  fireEvent.click(
    slot.getByRole("button", { name: "Edit recent threads shown" }),
  );
  const input = slot.getByRole("textbox", { name: "recent threads shown" });
  fireEvent.change(input, { target: { value: "1" } });
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() =>
    expect(spin.getAttribute("aria-valuetext")).toBe("1 thread"),
  );
  expect(minus).toHaveProperty("disabled", true);

  for (let index = 0; index < 25; index++) fireEvent.click(plus);
  await waitFor(() =>
    expect(
      slot.getByLabelText("recent threads shown", { selector: "output" })
        .textContent,
    ).toBe("20"),
  );
  expect(plus).toHaveProperty("disabled", true);

  // Turning Recents off hides the stepper while preserving its remembered count.
  const stepperSlot = slot.container.querySelector(
    '[data-section-stepper-slot="recent"]',
  ) as HTMLElement;
  expect(stepperSlot.getAttribute("data-visible")).toBe("true");
  fireEvent.click(recent);
  await waitFor(() =>
    expect(stepperSlot.getAttribute("data-visible")).toBe("false"),
  );
  expect(stepperSlot.getAttribute("aria-hidden")).toBe("true");
  expect(
    slot.queryByRole("spinbutton", { name: "recent threads shown" }),
  ).toBeNull();
  // One click restores Recents and reveals its stepper at the remembered count.
  fireEvent.click(recent);
  await waitFor(() =>
    expect(stepperSlot.getAttribute("data-visible")).toBe("true"),
  );
  expect(stepperSlot.getAttribute("aria-hidden")).toBeNull();
  expect(
    slot.getByLabelText("recent threads shown", { selector: "output" })
      .textContent,
  ).toBe("20");
});

it("keeps the sidebar preview pure and updates it live for every section toggle and count", async () => {
  const slot = await mount("sidebar");
  const sections = (await slot.findByRole("region", {
    name: "Sections",
  })) as HTMLElement;
  const preview = slot.container.querySelector(
    "[data-sidebar-preview]",
  ) as HTMLElement;
  expect(preview).not.toBeNull();

  // Pure sidebar preview: zero navigation links, switches, or steppers inside it.
  expect(preview.querySelectorAll("a[href]")).toHaveLength(0);
  expect(within(preview).queryAllByRole("switch")).toHaveLength(0);
  expect(within(preview).queryAllByRole("spinbutton")).toHaveLength(0);

  // Sections lists only the four toggleable sections, in sidebar order, under a
  // plain header with no column label.
  expect(
    within(sections)
      .getAllByRole("switch")
      .map((el) => el.getAttribute("aria-label")),
  ).toEqual(["Up Next", "Recents", "Archived", "Snoozed"]);
  expect(within(sections).queryByText("Before Show more")).toBeNull();
  expect(within(sections).queryByText("Workstreams")).toBeNull();
  expect(within(sections).queryByText("Always shown")).toBeNull();

  // Default counts render in Up Next and Recents, with Show more footers.
  expect(
    preview.querySelectorAll('[data-row-location="up-next"]'),
  ).toHaveLength(5);
  expect(preview.querySelectorAll('[data-row-location="recent"]')).toHaveLength(
    5,
  );

  // Stepping Up Next, Recents, Archived, and Snoozed updates preview counts live.
  fireEvent.click(
    within(sections).getByRole("button", {
      name: "Decrease Up Next threads shown",
    }),
  );
  await waitFor(() =>
    expect(
      preview.querySelectorAll('[data-row-location="up-next"]'),
    ).toHaveLength(4),
  );

  fireEvent.click(
    within(sections).getByRole("button", {
      name: "Increase recent threads shown",
    }),
  );
  await waitFor(() =>
    expect(
      preview.querySelectorAll('[data-row-location="recent"]'),
    ).toHaveLength(6),
  );

  // Stepping Archived and Snoozed unfolds those sections in the preview and updates row count.
  fireEvent.click(
    within(sections).getByRole("button", {
      name: "Decrease archived threads shown",
    }),
  );
  await waitFor(() =>
    expect(
      preview.querySelectorAll('[data-row-location="archived"]'),
    ).toHaveLength(4),
  );
  fireEvent.click(
    within(sections).getByRole("button", {
      name: "Decrease snoozed threads shown",
    }),
  );
  await waitFor(() =>
    expect(
      preview.querySelectorAll('[data-row-location="snoozed"]'),
    ).toHaveLength(4),
  );

  // Toggling each switch off hides its section cleanly from the pure preview.
  for (const [label, key] of [
    ["Up Next", "up-next"],
    ["Recents", "recent"],
    ["Archived", "archived"],
    ["Snoozed", "snoozed"],
  ] as const) {
    fireEvent.click(within(sections).getByRole("switch", { name: label }));
    await waitFor(() =>
      expect(
        preview.querySelector(`[data-preview-section="${key}"]`),
      ).toBeNull(),
    );
  }
});

it("updates the sidebar preview live for Rows, Timestamp, Thread count, and Threads that need you", async () => {
  const slot = await mount("sidebar");
  const details = (await slot.findByRole("region", {
    name: "Row details",
  })) as HTMLElement;
  const preview = slot.container.querySelector(
    "[data-sidebar-preview]",
  ) as HTMLElement;
  const timestampGroup = within(details).getByRole("radiogroup", {
    name: "Timestamp",
  });

  // Compact rows: Up Next stays multi-line; Recents and Workstreams stay 1-line.
  expect(
    preview.querySelectorAll('[data-row-location="up-next"][data-multiline]'),
  ).toHaveLength(5);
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
  ).toHaveLength(5);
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

it("co-locates New threads, Titles & organizing (with 2 models), Action buttons, Heading, and Context card inside Threads", async () => {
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

it("saves Arrival notices and shows its sub-settings only while enabled", async () => {
  const slot = await mount("threads");
  const group = await slot.findByRole("region", { name: "Arrival notices" });
  const names = () =>
    within(group)
      .getAllByRole("switch")
      .map((toggle) => toggle.getAttribute("aria-label"));
  expect(names()).toEqual([
    "Arrival notices",
    "Unseen background threads",
    "Unsnoozed threads",
    "Stale threads with new activity",
  ]);
  expect(
    within(group).getByRole("spinbutton", { name: "Stale after (hours)" }),
  ).toBeTruthy();

  fireEvent.click(
    within(group).getByRole("switch", {
      name: "Stale threads with new activity",
    }),
  );
  await waitFor(() =>
    expect(
      within(group).queryByRole("spinbutton", { name: "Stale after (hours)" }),
    ).toBeNull(),
  );
  fireEvent.click(
    within(group).getByRole("switch", { name: "Unseen background threads" }),
  );
  fireEvent.click(
    within(group).getByRole("switch", { name: "Arrival notices" }),
  );
  await waitFor(() => expect(names()).toEqual(["Arrival notices"]));
  expect(
    slot.inspection.rpcCalls
      .filter((call) => call.method === "setPrefs")
      .map((call) => call.input),
  ).toEqual([
    { patch: { arrivals: { staleActive: false } } },
    { patch: { arrivals: { unseen: false } } },
    { patch: { arrivals: { enabled: false } } },
  ]);
});

it("steps Stale after hours within its bounds", async () => {
  const slot = await mount("threads", {
    stored: { arrivals: { staleHours: 168 } },
  });
  const stepper = await slot.findByRole("spinbutton", {
    name: "Stale after (hours)",
  });
  expect(stepper.getAttribute("aria-valuemin")).toBe("1");
  expect(stepper.getAttribute("aria-valuemax")).toBe("168");
  expect(stepper.getAttribute("aria-valuenow")).toBe("168");
  fireEvent.keyDown(stepper, { key: "ArrowDown" });
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls.find((call) => call.method === "setPrefs")
        ?.input,
    ).toEqual({ patch: { arrivals: { staleHours: 167 } } }),
  );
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

it("updates the live Thread preview for title bar actions, row hover actions, heading scroll, and alignment", async () => {
  const slot = await mount("threads");
  const preview = await slot.findByRole("region", { name: "Thread preview" });
  const heading = () =>
    preview
      .querySelector("[data-thread-preview-heading]")
      ?.getAttribute("data-thread-preview-heading");
  const align = () =>
    preview
      .querySelector("[data-thread-preview-align]")
      ?.getAttribute("data-thread-preview-align");
  const titleActions = () =>
    Array.from(preview.querySelectorAll("[data-title-action]")).map((node) =>
      node.getAttribute("data-title-action"),
    );
  const rowActions = () =>
    Array.from(preview.querySelectorAll("[data-row-action]")).map((node) =>
      node.getAttribute("data-row-action"),
    );

  // Starts scrolled in Minimize + Left alignment with all 3 title bar and 3 row hover buttons.
  expect(heading()).toBe("minimized");
  expect(align()).toBe("left");
  expect(titleActions()).toEqual(["pin", "snooze", "archive"]);
  expect(rowActions()).toEqual(["pin", "snooze", "archive"]);

  // Toggle Title bar actions live.
  const actionsGroup = slot.getByRole("region", { name: "Action buttons" });
  fireEvent.click(
    within(actionsGroup).getByRole("switch", { name: "Pin in title bar" }),
  );
  await waitFor(() => expect(titleActions()).toEqual(["snooze", "archive"]));

  // Toggle all Row hover actions off -> falls back to the resting timestamp.
  fireEvent.click(
    within(actionsGroup).getByRole("switch", { name: "Pin on row hover" }),
  );
  fireEvent.click(
    within(actionsGroup).getByRole("switch", { name: "Snooze on row hover" }),
  );
  fireEvent.click(
    within(actionsGroup).getByRole("switch", { name: "Archive on row hover" }),
  );
  await waitFor(() => expect(rowActions()).toEqual([]));
  expect(preview.querySelector("[data-thread-preview-row-age]")).toBeTruthy();

  // Switch Title alignment to Centered.
  fireEvent.click(
    within(slot.getByRole("radiogroup", { name: "Title alignment" })).getByRole(
      "radio",
      { name: "Centered" },
    ),
  );
  await waitFor(() => expect(align()).toBe("center"));

  // Toggle scroll state locally to At top without writing prefs.
  const callsBeforeScrollToggle = slot.inspection.rpcCalls.length;
  fireEvent.click(
    within(
      within(preview).getByRole("radiogroup", {
        name: "Preview scroll position",
      }),
    ).getByRole("radio", { name: "At top" }),
  );
  expect(heading()).toBe("expanded");
  expect(slot.inspection.rpcCalls).toHaveLength(callsBeforeScrollToggle);

  // Switching Title on scroll to Float snaps the preview back to Scrolled so Float is visible at once.
  fireEvent.click(
    within(slot.getByRole("radiogroup", { name: "Title on scroll" })).getByRole(
      "radio",
      { name: "Float" },
    ),
  );
  await waitFor(() => expect(heading()).toBe("floating"));
  expect(
    preview
      .querySelector("[data-thread-preview]")
      ?.getAttribute("data-scroll-state"),
  ).toBe("scrolled");
});

it("plays the selected Title transition in ThreadHeaderPreview and hides Play on Float", async () => {
  const slot = await mount("threads");
  const preview = await slot.findByRole("region", { name: "Thread preview" });
  const box = () => preview.querySelector("[data-thread-preview]")!;
  const playButton = within(preview).getByRole("button", {
    name: "Play transition",
  });

  // Clicking Play starts playback locally without writing prefs.
  const callsBeforePlay = slot.inspection.rpcCalls.length;
  fireEvent.click(playButton);
  expect(box().getAttribute("data-transition-playing")).toBe("true");
  expect(slot.inspection.rpcCalls).toHaveLength(callsBeforePlay);

  // Choosing Cascade updates the active transition style and renders letter spans.
  fireEvent.click(slot.getByRole("button", { name: /Transition and motion/i }));
  fireEvent.click(
    await slot.findByRole("button", { name: "Title transition" }),
  );
  fireEvent.click(await screen.findByRole("option", { name: /^Cascade/ }));
  await waitFor(() =>
    expect(box().getAttribute("data-heading-transition")).toBe("cascade"),
  );

  // Switching to Float hides the Play trigger.
  fireEvent.click(
    within(slot.getByRole("radiogroup", { name: "Title on scroll" })).getByRole(
      "radio",
      { name: "Float" },
    ),
  );
  await waitFor(() =>
    expect(
      within(preview).queryByRole("button", { name: "Play transition" }),
    ).toBeNull(),
  );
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

it("displays Automatic for a non-leaf debugWorkstreamId and refreshes options live after a split", async () => {
  const ws = (
    id: string,
    name: string,
    parentId: string | null = null,
  ): Workstream => ({
    id,
    name,
    description: "",
    parentId,
    aliases: [],
    origin: "user",
  });

  let currentWorkstreams: Workstream[] = [
    ws("ws_plugin", "Workstreams Plugin"),
    ws("ws_other", "Cloud Workstreams"),
  ];

  const slot = await mount("advanced", {
    workstreams: () => currentWorkstreams,
    stored: {
      advanced: {
        debugUi: true,
        debugWorkstreamId: "ws_plugin",
      },
    },
  });

  const picker = await slot.findByRole("button", {
    name: "Debug threads workstream",
  });
  await waitFor(() =>
    expect(picker.textContent).toContain("Workstreams Plugin"),
  );

  // Simulate splitting Workstreams Plugin into a group with two child leaves.
  currentWorkstreams = [
    ws("ws_plugin", "Workstreams Plugin"),
    ws("ws_child_1", "Enhanced Responses", "ws_plugin"),
    ws("ws_child_2", "Sidebar & Organization", "ws_plugin"),
    ws("ws_other", "Cloud Workstreams"),
  ];
  await act(async () => {
    await slot.emitRealtime("changed", {
      epoch: "e1",
      revisions: {
        analysis: 0,
        upNextSignals: 0,
        lastViewedAt: 0,
        arrivals: 0,
        recaps: 0,
        questions: 0,
        order: 0,
        snoozes: 0,
        tree: 2,
        suggestions: 0,
        todos: 0,
      },
    });
  });

  // Even before a prefs broadcast arrives, the non-leaf ID renders as Automatic, not the placeholder.
  await waitFor(() => expect(picker.textContent).toContain("Automatic"));
  expect(picker.textContent).not.toContain("Choose a workstream");

  // Emitting the server's cleared prefs keeps Automatic and lists only leaf workstreams.
  await act(async () => {
    await slot.emitRealtime("prefs", {
      prefs: parsePrefs({
        advanced: { debugUi: true, debugWorkstreamId: "" },
      }),
    });
  });
  fireEvent.click(picker);
  const options = await screen.findAllByRole("option");
  expect(options.map((option) => option.textContent?.trim())).toEqual([
    "Automatic",
    "Cloud Workstreams",
    "Workstreams Plugin › Enhanced Responses",
    "Workstreams Plugin › Sidebar & Organization",
  ]);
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

it("shows one section at a time and searches across all sections", async () => {
  const paused = spendStateFor({
    day: { cost: 31, calls: 900, unmetered: 0 },
  });
  const slot = await mount("workstreams", {
    stored: { sidebar: { rows: "full" } },
    spendState: paused,
  });

  const nav = await slot.findByRole("navigation", {
    name: "Settings sections",
  });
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

  const active = () =>
    slot.container
      .querySelector("[data-ws-settings-section]")
      ?.getAttribute("data-ws-settings-section");
  expect(active()).toBe("sidebar");
  fireEvent.click(within(nav).getByRole("button", { name: "Threads" }));
  expect(active()).toBe("threads");
  expect(slot.queryByRole("region", { name: "Sections" })).toBeNull();
  expect(
    within(nav).getByRole("button", { name: "Threads", current: "page" }),
  ).toBeTruthy();

  const pausedHeading = await slot.findByText("Model calls are paused");
  expect(pausedHeading.closest('[role="status"]')?.textContent).toContain(
    "Today's spend reached the $30.00 limit.",
  );
  fireEvent.click(slot.getByRole("button", { name: "Adjust limits" }));
  expect(active()).toBe("usage");
  expect(slot.queryByRole("button", { name: "Adjust limits" })).toBeNull();

  // Search "phone" surfaces Sidebar -> Home screen directly.
  const search = slot.getByRole("searchbox", {
    name: "Search Workstreams settings",
  });
  fireEvent.change(search, { target: { value: "phone" } });
  expect(await slot.findByText("1 matching setting")).toBeTruthy();
  expect(
    slot.getByRole("switch", { name: "Up Next and workstreams on phones" }),
  ).toBeTruthy();

  // Search "hairline" surfaces Category hairlines (verifies exhaustive renderItem).
  fireEvent.change(search, { target: { value: "hairline" } });
  expect(await slot.findByText("1 matching setting")).toBeTruthy();
  expect(slot.getByRole("switch", { name: "Category hairlines" })).toBeTruthy();

  // Search "model" surfaces all co-located models + Where models run together.
  fireEvent.change(search, { target: { value: "model" } });
  expect(await slot.findByText("Thread model", { selector: "p" })).toBeTruthy();
  expect(slot.getByText("Organize model", { selector: "p" })).toBeTruthy();
  expect(slot.getByText("Enhanced responses", { selector: "p" })).toBeTruthy();

  // Clear search and test Modified filter (stored sidebar.rows = "full").
  fireEvent.click(slot.getByRole("button", { name: "Clear search" }));
  expect(active()).toBe("usage");
  fireEvent.click(slot.getByRole("button", { name: "Modified" }));
  expect(await slot.findByText("1 matching setting")).toBeTruthy();
  expect(slot.getByRole("radiogroup", { name: "Rows" })).toBeTruthy();
  fireEvent.click(slot.getByRole("button", { name: "Show in Sidebar" }));
  expect(active()).toBe("sidebar");
  expect(
    slot.getByRole("button", { name: "Modified" }).getAttribute("aria-pressed"),
  ).toBe("false");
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

it("keeps every SETTINGS_INDEX id unique", () => {
  const ids = SETTINGS_INDEX.map((entry) => entry.id);
  expect(new Set(ids).size).toBe(ids.length);
});

it("indexes every arrivals preference under Threads > Arrival notices", () => {
  const entries = SETTINGS_INDEX.filter((entry) =>
    entry.id.startsWith("arrivals."),
  );
  expect(entries.map((entry) => entry.id)).toEqual([
    "arrivals.enabled",
    "arrivals.unseen",
    "arrivals.unsnoozed",
    "arrivals.staleActive",
    "arrivals.staleHours",
  ]);
  for (const entry of entries) {
    expect(entry.section).toBe("threads");
    expect(entry.group).toBe("Arrival notices");
  }
  const snapshot = (stored: unknown) => ({
    prefs: parsePrefs(stored),
    recap: null,
    presentation: null,
    spinner: "braille" as never,
    snooze: null,
  });
  const modified = (stored: unknown) =>
    entries
      .filter((entry) => entry.isModified(snapshot(stored)))
      .map((entry) => entry.id);
  expect(modified({})).toEqual([]);
  expect(modified({ arrivals: { enabled: false } })).toEqual([
    "arrivals.enabled",
  ]);
  expect(modified({ arrivals: { unseen: false, staleHours: 12 } })).toEqual([
    "arrivals.unseen",
    "arrivals.staleHours",
  ]);
});

it("searches and filters Modified Arrival notices in Workstreams settings", async () => {
  const slot = await mount("workstreams", {
    stored: { arrivals: { enabled: false, staleHours: 48 } },
  });
  const search = await slot.findByRole("searchbox", {
    name: "Search Workstreams settings",
  });
  fireEvent.change(search, { target: { value: "arrival crown" } });
  expect(await slot.findByText("5 matching settings")).toBeTruthy();
  // The master switch is off, so its sub-settings render disabled.
  expect(
    (
      slot.getByRole("switch", {
        name: "Unseen background threads",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  expect(slot.getByRole("switch", { name: "Arrival notices" })).toBeTruthy();

  fireEvent.click(slot.getByRole("button", { name: "Clear search" }));
  fireEvent.click(slot.getByRole("button", { name: "Modified" }));
  expect(await slot.findByText("2 matching settings")).toBeTruthy();
  expect(slot.getByRole("switch", { name: "Arrival notices" })).toBeTruthy();
  expect(
    slot.getByRole("spinbutton", { name: "Stale after (hours)" }),
  ).toBeTruthy();
});
