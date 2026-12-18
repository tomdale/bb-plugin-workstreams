// @vitest-environment jsdom
import type { ExperimentalThreadContextCardProps } from "@get-bb/plugin-sdk/app";
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import {
  act,
  cleanup,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  ThreadContextDebugSection,
  ThreadInfoDebugSection,
} from "../../src/app/debug/ThreadContextDebug.tsx";
import { ServerStateRealtime } from "../../src/app/serverState.ts";
import { mergePrefs, parsePrefs, type Prefs } from "../../src/domain/prefs.ts";
import { entry, trace } from "./activity-fixtures.ts";

afterEach(cleanup);

const debugPrefs = (debug: boolean | Partial<Prefs["advanced"]>) =>
  mergePrefs(parsePrefs({}), {
    advanced: typeof debug === "boolean" ? { debugUi: debug } : debug,
  });

const stateWith = (
  threadId: string,
  overrides: Partial<{
    traceId: string | null;
    workstreamError: string;
    ask: string | null;
    state: "complete" | "needs-input" | "waiting" | "blocked";
    reported: boolean;
  }> = {},
) => ({
  analysis: {
    [threadId]: {
      recap: "Settled the topic",
      state: overrides.state ?? "complete",
      ask: overrides.ask ?? null,
      title: "Evaluating tidy rename guidance",
      goal: "Evaluate rename guidance across models.",
      digest:
        "The thread evaluates the Workstreams plugin's tidy suggestions across models.",
      ...(overrides.workstreamError
        ? { workstreamError: overrides.workstreamError }
        : {}),
      revision: 1,
      at: Date.now() - 60_000,
      model: "google/gemini-3.8-flash",
      reported: overrides.reported ?? true,
      requestsKey: "abc123",
      traceId: overrides.traceId ?? null,
    },
  },
  tree: {
    workstreams: [
      {
        id: "e1",
        name: "Workstreams Plugin",
        description: "",
        parentId: null,
      },
    ],
    assignments: {
      [threadId]: {
        threadId,
        workstreamId: "e1",
        status: "assigned",
        provenance: "automatic",
        label: "bb: Workstreams Plugin",
        ancestorIds: [],
        evidence: null,
        inheritedFrom: null,
      },
    },
  },
});

const renderSection = (
  debug: boolean | Partial<Prefs["advanced"]>,
  state: unknown,
  component: typeof ThreadContextDebugSection = ThreadContextDebugSection,
  rpc: Record<string, unknown> = {},
) =>
  renderSlot(
    { component },
    { threadId: "t1", projectId: "proj_1", environment: null },
    {
      settings: {},
      rpc: {
        prefs: () => ({ prefs: debugPrefs(debug) }),
        state: () => state,
        threadActivity: () => ({ entries: [], traces: [] }),
        ...rpc,
      } as never,
    },
  );

async function expandDebug(slot: ReturnType<typeof renderSection>) {
  const heading = await slot.findByRole("button", {
    name: "Workstreams debug",
  });
  expect(heading.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(heading);
  expect(heading.getAttribute("aria-expanded")).toBe("true");
  return heading;
}

async function expandSubsection(
  slot: ReturnType<typeof renderSection>,
  label: string,
) {
  const toggle = await slot.findByRole("button", {
    name: new RegExp(`^${label}`),
  });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  return toggle;
}

it("renders collapsed by default and shows classification facts, clamped Goal and Digest, and actions when expanded", async () => {
  const threadActivity = vi.fn(() => ({ entries: [], traces: [] }));
  const slot = renderSection(
    true,
    stateWith("t1", { traceId: "tr_latest" }),
    ThreadContextDebugSection,
    { threadActivity },
  );
  const heading = await slot.findByRole("button", {
    name: "Workstreams debug",
  });
  expect(heading.getAttribute("aria-expanded")).toBe("false");
  expect(slot.baseElement.querySelector("[data-ws-context-debug]")).toBeNull();
  expect(threadActivity).not.toHaveBeenCalled();

  fireEvent.click(heading);
  // Every subsection starts collapsed with its summary and glance preview visible.
  const classificationBtn = await slot.findByRole("button", {
    name: /^Classification/,
  });
  expect(classificationBtn.getAttribute("aria-expanded")).toBe("false");
  expect(classificationBtn.textContent).toContain("Complete");
  expect(classificationBtn.textContent).toContain("bb: Workstreams Plugin");
  expect(classificationBtn.textContent).toContain("Reported");
  const recapBtn = slot.getByRole("button", { name: /^Recap/ });
  expect(recapBtn.getAttribute("aria-expanded")).toBe("false");
  expect(recapBtn.textContent).toContain("Not called");

  fireEvent.click(classificationBtn);
  await waitFor(() => {
    expect(slot.baseElement.textContent).toContain(
      "Evaluate rename guidance across models.",
    );
  });
  const text = slot.baseElement.textContent ?? "";
  expect(text).toContain("Complete");
  expect(text).toContain("Reported by agent");
  expect(text).toContain("bb: Workstreams Plugin");
  expect(text).toContain("Chosen automatically");
  expect(text).toContain("Evaluating tidy rename guidance");
  expect(text).toContain("google/gemini-3.8-flash");
  expect(text).toContain(
    "The thread evaluates the Workstreams plugin's tidy suggestions across models.",
  );

  // Labeled action buttons carry Inspect trace and Debug thread inside the pane.
  expect(slot.getByRole("button", { name: "Inspect trace" })).toBeTruthy();
  expect(slot.getByRole("button", { name: "Debug thread" })).toBeTruthy();

  // Context card prose rows start clamped to 2 lines without a chevron and expand on click.
  const goalBtn = slot.getByRole("button", { name: /Goal/ });
  expect(goalBtn.getAttribute("aria-expanded")).toBe("false");
  expect(goalBtn.querySelector("[data-icon='ChevronRight']")).toBeNull();
  expect(goalBtn.querySelector(".line-clamp-2")).not.toBeNull();
  fireEvent.click(goalBtn);
  expect(goalBtn.getAttribute("aria-expanded")).toBe("true");
  expect(goalBtn.querySelector(".line-clamp-2")).toBeNull();

  const digestBtn = slot.getByRole("button", { name: /Digest/ });
  expect(digestBtn.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(digestBtn);
  expect(digestBtn.getAttribute("aria-expanded")).toBe("true");

  expect(
    slot.baseElement
      .querySelector("[data-ws-context-debug]")
      ?.classList.contains("px-2"),
  ).toBe(true);
  for (const item of slot.baseElement.querySelectorAll("dt, dd")) {
    expect(item.closest("dl")).not.toBeNull();
  }
});

it("renders Goal and Digest expanded in full in the Info tab", async () => {
  const slot = renderSection(
    true,
    stateWith("t1", { workstreamError: "Unknown workstream ws_bad" }),
    ThreadInfoDebugSection,
  );
  await expandDebug(slot);
  await expandSubsection(slot, "Classification");
  const section = await slot.findByRole("region", {
    name: "Workstreams debug",
  });
  expect(section.getAttribute("data-count")).toBeNull();
  expect(
    section
      .querySelector("[data-ws-context-debug]")
      ?.classList.contains("px-2"),
  ).toBe(false);

  // Info tab renders prose directly, not as collapsible buttons.
  const goal = section.querySelector("[data-ws-context-debug-entry='Goal']");
  const digest = section.querySelector(
    "[data-ws-context-debug-entry='Digest']",
  );
  expect(goal?.tagName).toBe("DIV");
  expect(digest?.tagName).toBe("DIV");
  expect(goal?.querySelector(".line-clamp-2")).toBeNull();
  expect(digest?.querySelector(".line-clamp-2")).toBeNull();

  // Workstream error renders as an alert at the top of the section.
  const alert = within(section).getByRole("alert");
  expect(alert.textContent).toContain("Unknown workstream ws_bad");

  // Without analysis.traceId, only the Debug thread action button renders.
  expect(
    within(section).queryByRole("button", { name: "Inspect trace" }),
  ).toBeNull();
  expect(
    within(section).getByRole("button", { name: "Debug thread" }),
  ).toBeTruthy();
});

it("keeps Activity collapsed by default and unmounts it when the section folds", async () => {
  const threadActivity = vi.fn(() => ({ entries: [], traces: [] }));
  const slot = renderSection(true, stateWith("t1"), ThreadContextDebugSection, {
    threadActivity,
  });
  const heading = await expandDebug(slot);
  const activityToggle = await slot.findByRole("button", {
    name: /Activity/,
  });
  expect(activityToggle.getAttribute("aria-expanded")).toBe("false");
  expect(slot.queryByText("No activity recorded for this thread.")).toBeNull();

  fireEvent.click(activityToggle);
  await slot.findByText("No activity recorded for this thread.");

  fireEvent.click(heading);
  expect(slot.queryByRole("button", { name: /Activity/ })).toBeNull();
  await slot.behavior.emitRealtime("changed", {});
  expect(threadActivity).toHaveBeenCalledTimes(1);

  fireEvent.click(heading);
  await waitFor(() => expect(threadActivity).toHaveBeenCalledTimes(2));
});

it("collapses Activity past 5 items and opens every transcript behind an event", async () => {
  const now = Date.now();
  const analysis = trace("analysis", {
    at: now - 1_000,
    label: "Evaluate rename guidance",
    summary:
      "complete · title “Evaluate rename guidance” · goal “Keep titles current”",
    threads: ["t1"],
  });
  const placement = trace("workstream-choice", {
    at: now - 3_000,
    kind: "workstream-choice",
    label: "Evaluate rename guidance",
    summary: "Workstreams",
    threads: ["t1"],
  });
  const older = [4, 5, 6, 7].map((i) =>
    trace(`older-${i}`, {
      at: now - i * 1_000,
      kind: "turn-end",
      label: `Older call ${i}`,
      summary: "complete",
      threads: ["t1"],
    }),
  );
  const journal = {
    ...entry,
    action: "title-updated" as const,
    at: now - 2_000,
    rationale: "Retitled from Old focus",
    traceIds: [analysis.id, placement.id],
  };
  const unrelated = trace("unrelated", {
    at: now - 9_000,
    label: "Unrelated request",
    threads: ["t2"],
  });
  const calls = [analysis, placement, ...older];
  const fullTrace = (summary: (typeof calls)[number], prompt: string) => ({
    ...summary,
    provider: "test",
    thinking: "off",
    system: "Analyze",
    prompt,
    input: null,
    response: `Raw response for ${prompt}`,
    reasoning: null,
    stopReason: "stop",
    parsed: {},
    outcome: {},
    links: [],
    replays: [],
  });
  const slot = renderSection(true, stateWith("t1"), ThreadContextDebugSection, {
    threadActivity: () => ({ entries: [journal], traces: calls }),
    traces: ({
      ids,
      link,
    }: {
      ids?: string[];
      link?: { kind: string; ref: string };
    }) => ({
      traces:
        link?.kind === "entry" && link.ref === journal.id
          ? [analysis, placement]
          : [analysis, placement, ...older, unrelated].filter((call) =>
              ids?.includes(call.id),
            ),
    }),
    trace: ({ id }: { id: string }) => ({
      trace:
        id === analysis.id
          ? fullTrace(analysis, "Exact analysis prompt")
          : fullTrace(placement, "Exact placement prompt"),
    }),
  });

  await expandDebug(slot);

  // Activity starts collapsed showing the total count (7 items).
  const toggle = await slot.findByRole("button", { name: /Activity\s*7/ });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(toggle);

  const activity = toggle.closest("[data-ws-thread-activity]") as HTMLElement;
  expect(
    within(activity).getByRole("list", {
      name: "Thread activity",
    }),
  ).toBeTruthy();

  // Only the first 5 rows show initially, with a "Show 2 more" button.
  const initialRows = [
    ...activity.querySelectorAll<HTMLElement>(
      "li > button[aria-haspopup='dialog']",
    ),
  ];
  expect(initialRows).toHaveLength(5);
  expect(initialRows[0]?.textContent).not.toContain("·");
  expect(initialRows[0]?.textContent).toContain("Work status: complete");

  const showMore = within(activity).getByRole("button", {
    name: "Show 2 more",
  });
  fireEvent.click(showMore);
  const allRows = [
    ...activity.querySelectorAll<HTMLElement>(
      "li > button[aria-haspopup='dialog']",
    ),
  ];
  expect(allRows).toHaveLength(7);

  const chevrons = activity.querySelectorAll("[data-activity-chevron]");
  expect(chevrons).toHaveLength(7);
  for (const chevron of chevrons)
    expect(chevron.getAttribute("aria-hidden")).toBe("true");
  expect(allRows.slice(0, 3).map((row) => row.textContent)).toEqual([
    expect.stringContaining("Turn end"),
    expect.stringContaining("Title updated"),
    expect.stringContaining("Workstream choice"),
  ]);

  fireEvent.click(
    within(activity).getByRole("button", {
      name: /Title updated/,
    }),
  );
  const pane = await within(document.body).findByRole("dialog");
  expect(
    await within(pane).findByRole("button", { name: /Turn end/ }),
  ).toBeTruthy();
  expect(
    within(pane).getByRole("button", { name: /Workstream choice/ }),
  ).toBeTruthy();
  expect(
    slot.inspection.rpcCalls.some(
      (call) =>
        call.method === "traces" &&
        JSON.stringify(call.input) ===
          JSON.stringify({
            link: { kind: "entry", ref: journal.id },
            limit: 201,
          }),
    ),
  ).toBe(true);
  expect(within(pane).queryByText("Unrelated request")).toBeNull();

  const reveal = async (name: string) => {
    const heading = await within(pane).findByText(name);
    const trigger = heading.closest("button")!;
    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
  };
  await reveal("Raw response");
  await reveal("Prompt");
  expect(await within(pane).findByLabelText("Prompt")).toHaveProperty(
    "textContent",
    "Exact analysis prompt",
  );
  expect(within(pane).getByLabelText("Raw response")).toHaveProperty(
    "textContent",
    "Raw response for Exact analysis prompt",
  );

  fireEvent.click(
    within(pane).getByRole("button", { name: /Workstream choice/ }),
  );
  await reveal("Raw response");
  await reveal("Prompt");
  expect(await within(pane).findByLabelText("Prompt")).toHaveProperty(
    "textContent",
    "Exact placement prompt",
  );
  expect(within(pane).getByLabelText("Raw response")).toHaveProperty(
    "textContent",
    "Raw response for Exact placement prompt",
  );
});

it("coalesces realtime bursts into one active request and one trailing refresh", async () => {
  const pending: (() => void)[] = [];
  const threadActivity = vi.fn(
    () =>
      new Promise<{ entries: []; traces: [] }>((resolve) => {
        pending.push(() => resolve({ entries: [], traces: [] }));
      }),
  );
  const slot = renderSection(true, stateWith("t1"), ThreadContextDebugSection, {
    threadActivity,
  });
  await expandDebug(slot);
  await waitFor(() => expect(threadActivity).toHaveBeenCalledTimes(1));

  await slot.behavior.emitRealtime("changed", {});
  await slot.behavior.emitRealtime("changed", {});
  await slot.behavior.emitRealtime("changed", {});
  expect(threadActivity).toHaveBeenCalledTimes(1);

  await act(async () => pending.shift()!());
  await waitFor(() => expect(threadActivity).toHaveBeenCalledTimes(2));
  await act(async () => pending.shift()!());
  fireEvent.click(await slot.findByRole("button", { name: /Activity/ }));
  await slot.findByText("No activity recorded for this thread.");
  expect(threadActivity).toHaveBeenCalledTimes(2);
});

it("restores focus to the Activity toggle when a refresh removes the originating row", async () => {
  let entries = [entry];
  const slot = renderSection(true, stateWith("t1"), ThreadContextDebugSection, {
    threadActivity: () => ({ entries, traces: [] }),
    traces: () => ({ traces: [] }),
  });
  await expandDebug(slot);
  const toggle = await slot.findByRole("button", { name: /Activity/ });
  fireEvent.click(toggle);
  const activity = toggle.closest("[data-ws-thread-activity]") as HTMLElement;
  fireEvent.click(within(activity).getByRole("button", { name: /Move/ }));
  const pane = await within(document.body).findByRole("dialog");

  entries = [];
  await slot.behavior.emitRealtime("changed", {});
  await slot.findByText("No activity recorded for this thread.");
  fireEvent.keyDown(pane, { key: "Escape" });
  await waitFor(() => expect(document.activeElement).toBe(toggle));
});

it("reports an activity loading failure without hiding the metadata", async () => {
  const slot = renderSection(true, stateWith("t1"), ThreadContextDebugSection, {
    threadActivity: () => Promise.reject(new Error("Activity unavailable")),
  });
  await expandDebug(slot);
  expect(await slot.findByRole("alert")).toHaveProperty(
    "textContent",
    "Activity unavailable",
  );
  await expandSubsection(slot, "Classification");
  expect(slot.baseElement.textContent).toContain(
    "Evaluate rename guidance across models.",
  );
});

it("renders nothing outside Debug mode", async () => {
  const threadActivity = vi.fn();
  const slot = renderSection(
    false,
    stateWith("t1"),
    ThreadContextDebugSection,
    { threadActivity },
  );
  await waitFor(() => {
    expect(
      slot.inspection.rpcCalls.some((call) => call.method === "prefs"),
    ).toBe(true);
  });
  expect(slot.queryByRole("region", { name: "Workstreams debug" })).toBeNull();
  expect(threadActivity).not.toHaveBeenCalled();
});

it("renders nothing when its own switch is off under Debug mode", async () => {
  const slot = renderSection(
    { debugUi: true, debugThreadInfo: false },
    stateWith("t1"),
  );
  await waitFor(() => {
    expect(
      slot.inspection.rpcCalls.some((call) => call.method === "prefs"),
    ).toBe(true);
  });
  expect(slot.baseElement.textContent ?? "").not.toContain(
    "Evaluate rename guidance across models.",
  );
});

it("says when a thread has no analysis recorded", async () => {
  const slot = renderSection(true, { analysis: {}, tree: {} });
  await expandDebug(slot);
  await waitFor(() => {
    expect(slot.baseElement.textContent).toContain(
      "No analysis recorded for this thread.",
    );
  });
});

it("explains escalation origin, timing, and ranking impact in the thread debug panel", async () => {
  const now = Date.now();
  const endedAt = now - 25 * 60_000;
  const slot = renderSlot(
    { component: ThreadInfoDebugSection },
    { threadId: "t1", projectId: "p1", environment: null },
    {
      sidebarThreads: {
        status: "ready",
        threads: [
          {
            id: "t1",
            title: "Reviewing secret scrubbing",
            displayTitle: "Reviewing secret scrubbing",
            status: "idle",
            indicator: "none",
            isUnread: false,
            isArchived: false,
            isHidden: false,
            isPinned: false,
            hasPendingInteraction: false,
            sectionId: "sec_a",
            parentThreadId: null,
            latestAttentionAt: endedAt,
            updatedAt: endedAt,
            createdAt: endedAt,
            projectId: "p1",
            environmentId: null,
          } as never,
        ],
        sections: [],
      },
      rpc: {
        prefs: () => ({
          prefs: {
            upNext: {
              shown: 5,
              unreadFirst: true,
              fill: true,
              freshWindow: "off",
              protectWaiting: true,
            },
            advanced: {
              hostId: "",
              debugUi: true,
              debugThreadInfo: true,
              debugInspect: true,
            },
          },
        }),
        state: () => ({
          ...stateWith("t1"),
          recaps: {},
          snoozes: {},
          upNextSignals: {
            t1: {
              probs: {
                reviewingOthersWork: 1,
                replyOwedToPerson: 0.9,
                undeliveredHandoff: 0.96,
                activelyBroken: 0,
                quickActionRemaining: 0.95,
                midTaskUnblock: 0,
                alreadyCompleted: 0,
                exploratoryOrIterative: 0,
              },
              revision: endedAt,
              at: endedAt + 5_000,
              model: "openai/gpt-6-luna-decisions",
              traceId: "tr_sig1",
            },
          },
        }),
        threadActivity: () => ({ entries: [], traces: [] }),
      },
    },
  );
  await expandDebug(slot as never);
  await expandSubsection(slot as never, "Up Next priority");
  const section = await slot.findByRole("region", {
    name: "Workstreams debug",
  });
  await waitFor(() => {
    expect(
      section.querySelector(
        "[data-ws-context-debug-entry='Up Next escalation']",
      ),
    ).not.toBeNull();
  });
  const esc = section.querySelector(
    "[data-ws-context-debug-entry='Up Next escalation']",
  ) as HTMLElement;
  expect(esc.textContent).toContain("Escalated (colleague-waiting)");
  expect(esc.textContent).toContain("Origin:");
  expect(esc.textContent).toContain("replyOwedToPerson (0.90 >= 0.70)");
  expect(esc.textContent).toContain("Timing:");
  expect(esc.textContent).toContain("past the 15m escalation delay");
  expect(esc.textContent).toContain("Promoted into the Escalated tier");
  expect(esc.textContent).toContain("even after BB marked it read");
});

it("shows Up Next priority score diagnostics and expandable 8-signal breakdown", async () => {
  const now = Date.now();
  const slot = renderSection(
    true,
    {
      ...stateWith("t1"),
      upNextSignals: {
        t1: {
          probs: {
            reviewingOthersWork: 1,
            replyOwedToPerson: 0.88,
            undeliveredHandoff: 0.96,
            activelyBroken: 0,
            quickActionRemaining: 0.95,
            midTaskUnblock: 0,
            alreadyCompleted: 0,
            exploratoryOrIterative: 0,
          },
          revision: now - 20 * 60_000,
          at: now - 19 * 60_000,
          model: "openai/gpt-6-luna-decisions",
          traceId: "tr_sig1",
        },
      },
    },
    ThreadInfoDebugSection,
  );
  await expandDebug(slot);
  await expandSubsection(slot, "Up Next priority");
  const section = await slot.findByRole("region", {
    name: "Workstreams debug",
  });
  const diag = section.querySelector(
    "[data-ws-context-debug-entry='Up Next priority']",
  );
  expect(diag).not.toBeNull();
  expect(diag?.textContent).toContain("colleague-waiting");

  const toggle = within(diag as HTMLElement).getByRole("button", {
    name: /Show all 8 System One signals/,
  });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(diag?.textContent).toContain("reviewingOthersWork");
  expect(diag?.textContent).toContain("1.00");
  expect(
    within(section).getByRole("button", { name: "Signals trace" }),
  ).toBeTruthy();
});

it("does not crash when upNextSignals arrives before analysis on an open thread", async () => {
  const now = Date.now();
  const signals = {
    t1: {
      probs: {
        reviewingOthersWork: 1,
        replyOwedToPerson: 0.2,
        undeliveredHandoff: 0,
        activelyBroken: 0,
        quickActionRemaining: 0.96,
        midTaskUnblock: 0,
        alreadyCompleted: 0,
        exploratoryOrIterative: 0,
      },
      revision: now - 5_000,
      at: now - 4_000,
      model: "openai/gpt-6-luna-decisions",
      traceId: "tr_sig_first",
    },
  };
  let currentState: Record<string, unknown> = {
    analysis: {},
    upNextSignals: signals,
    tree: stateWith("t1").tree,
  };

  function Harness(props: ExperimentalThreadContextCardProps) {
    return (
      <>
        <ServerStateRealtime />
        <ThreadContextDebugSection {...props} />
      </>
    );
  }

  const slot = renderSlot(
    { component: Harness },
    { threadId: "t1", projectId: "proj_1", environment: null },
    {
      settings: {},
      rpc: {
        prefs: () => ({ prefs: debugPrefs(true) }),
        state: () => currentState,
        threadActivity: () => ({ entries: [], traces: [] }),
      } as never,
    },
  );

  await expandDebug(slot as never);

  // First render after signals arrive: Signals trace is shown while analysis is still absent.
  await waitFor(() => {
    expect(slot.getByRole("button", { name: "Signals trace" })).toBeTruthy();
  });
  expect(slot.queryByRole("button", { name: "Debug thread" })).toBeNull();

  // Turn-end analysis arrives next; hooks must stay in the same order without throwing.
  currentState = {
    ...stateWith("t1", { traceId: "tr_turn_end" }),
    upNextSignals: signals,
  };
  await slot.behavior.emitRealtime("changed", {});

  await waitFor(() => {
    expect(slot.getByRole("button", { name: "Inspect trace" })).toBeTruthy();
    expect(slot.getByRole("button", { name: "Debug thread" })).toBeTruthy();
  });
  expect(slot.getByRole("button", { name: "Signals trace" })).toBeTruthy();
});

it("labels manual No workstream as Set by you instead of Moved by you", async () => {
  const base = stateWith("t1");
  const slot = renderSlot(
    { component: ThreadContextDebugSection },
    { threadId: "t1", projectId: "proj_1", environment: null },
    {
      settings: {},
      rpc: {
        prefs: () => ({ prefs: debugPrefs(true) }),
        state: () => ({
          ...base,
          tree: {
            ...base.tree,
            assignments: {
              t1: {
                threadId: "t1",
                workstreamId: null,
                status: "none",
                provenance: "manual",
                label: null,
                ancestorIds: [],
                evidence: null,
                inheritedFrom: null,
              },
            },
          },
        }),
        threadActivity: () => ({ entries: [], traces: [] }),
      } as never,
    },
  );
  await expandDebug(slot as never);
  await expandSubsection(slot as never, "Classification");
  await waitFor(() => {
    const row = slot.container.querySelector(
      '[data-ws-context-debug-entry="Workstream"]',
    );
    expect(row?.textContent).toContain("No workstream");
    expect(row?.textContent).toContain("Set by you");
    expect(row?.textContent).not.toContain("Moved by you");
  });
});

it("shows agent WorkstreamsRecap diagnostics including crown surface, links, and next actions", async () => {
  const base = stateWith("t1", { state: "complete", reported: true });
  const slot = renderSection(
    true,
    {
      ...base,
      recaps: {
        t1: {
          id: "rec_1",
          turnId: "turn_1",
          at: Date.now() - 30_000,
          state: "complete",
          headline: "Shipped the fix",
          latest: ["Updated tests"],
          review: [],
          links: [{ title: "PR #42", location: "https://example.com/pr/42" }],
          next: [
            { title: "Merge PR", message: "Merge PR #42 once checks pass" },
          ],
        },
      },
      dismissedRecaps: [],
      enhancedResponseRecaps: ["rec_1"],
    },
    ThreadContextDebugSection,
  );
  await expandDebug(slot);
  await expandSubsection(slot, "Recap");
  await waitFor(() => {
    const recapEntry = slot.baseElement.querySelector(
      '[data-ws-context-debug-entry="Recap"]',
    );
    expect(recapEntry).not.toBeNull();
    expect(recapEntry?.textContent).toContain("WorkstreamsRecap");
    expect(recapEntry?.textContent).toContain("Composer crown");
    expect(recapEntry?.textContent).toContain("Merge PR");
    expect(recapEntry?.textContent).toContain("Merge PR #42 once checks pass");
    expect(recapEntry?.textContent).toContain("PR #42");
  });
});

it("shows turn-end fallback next-action diagnostics and suppression reasons when WorkstreamsRecap was not called", async () => {
  const base = stateWith("t1", {
    state: "needs-input",
    reported: false,
    ask: "Approve Batch 1?",
  });
  const fallbackSlot = renderSection(
    true,
    {
      ...base,
      analysis: {
        t1: {
          ...base.analysis.t1,
          next: [
            {
              title: "Approve Batch 1",
              message: "Approve archiving Batch 1",
            },
          ],
        },
      },
      recaps: {},
    },
    ThreadContextDebugSection,
  );
  await expandDebug(fallbackSlot);
  await expandSubsection(fallbackSlot, "Recap");
  await waitFor(() => {
    const recapEntry = fallbackSlot.baseElement.querySelector(
      '[data-ws-context-debug-entry="Recap"]',
    );
    expect(recapEntry?.textContent).toContain("Turn-end fallback");
    expect(recapEntry?.textContent).toContain("WorkstreamsRecap not called");
    expect(recapEntry?.textContent).toContain("Composer crown");
    expect(recapEntry?.textContent).toContain("Approve Batch 1");
    expect(recapEntry?.textContent).toContain("Approve archiving Batch 1");
  });
  fallbackSlot.lifecycle.unmount();

  // Reports Settings suppression when End turns with a recap is disabled.
  const disabledSlot = renderSection(
    true,
    { ...base, recaps: {} },
    ThreadContextDebugSection,
    {
      recapPrefs: () => ({ prefs: { required: false, layout: "full" } }),
    },
  );
  await expandDebug(disabledSlot);
  await expandSubsection(disabledSlot, "Recap");
  await waitFor(() => {
    const entryEl = disabledSlot.baseElement.querySelector(
      '[data-ws-context-debug-entry="Recap"]',
    );
    expect(entryEl?.textContent).toContain("Disabled");
    expect(entryEl?.textContent).toContain("End turns with a recap is off");
  });
});

it("shows Similar threads embedding diagnostics, match reasons, and collapsible near misses", async () => {
  const base = stateWith("t1");
  const slot = renderSlot(
    { component: ThreadContextDebugSection },
    { threadId: "t1", projectId: "proj_1", environment: null },
    {
      settings: {},
      rpc: {
        prefs: () => ({ prefs: debugPrefs(true) }),
        state: () => base,
        threadActivity: () => ({ entries: [], traces: [] }),
        similarThreadsDebug: () => ({
          eligible: true,
          ineligibleReason: null,
          embedding: {
            status: "embedded",
            model: "openai/text-embedding-3-large",
            dimensions: 1024,
            embeddedAt: Date.now() - 60_000,
            docChars: 420,
            indexEmbedded: 1200,
            indexTotal: 1200,
            backfillRunning: false,
            backfillDeferred: false,
          },
          signals: {
            pullRequests: 1,
            outgoingMentions: ["t_src"],
            incomingMentions: ["t_followup"],
          },
          threshold: 0.28,
          matches: [
            {
              threadId: "t_sem",
              title: "Fixing reply alignment",
              isArchived: false,
              score: 0.62,
              semanticScore: 0.37,
              reasons: ["semantic", "shared-pr"],
            },
            {
              threadId: "t_arch",
              title: "Header redesign",
              isArchived: true,
              score: 0.55,
              semanticScore: 0.12,
              reasons: ["mention"],
            },
          ],
          nearMisses: [
            {
              threadId: "t_near",
              title: "Sidebar typography",
              isArchived: false,
              score: 0.26,
              semanticScore: 0.26,
              reasons: [],
            },
          ],
        }),
      } as never,
    },
  );

  await expandDebug(slot as never);
  await expandSubsection(slot as never, "Similar threads");
  await waitFor(() => {
    const block = slot.container.querySelector(
      '[data-ws-context-debug-entry="Similar threads"]',
    );
    expect(block).toBeTruthy();
    expect(block?.textContent).toContain("2 matches");
    expect(block?.textContent).toContain("Indexed");
    expect(block?.textContent).toContain("openai/text-embedding-3-large");
    expect(block?.textContent).toContain("1,200/1,200 indexed");
    expect(block?.textContent).toContain("Fixing reply alignment");
    expect(block?.textContent).toContain("Semantic, Shared PR");
    expect(block?.textContent).toContain("Header redesign");
    expect(block?.textContent).toContain("Mentioned (Archived, promoted)");
    expect(block?.textContent).toContain(
      "archived promoted at 0.55 (0.60 PR, max 3)",
    );
  });

  const block = slot.container.querySelector(
    '[data-ws-context-debug-entry="Similar threads"]',
  ) as HTMLElement;
  expect(block.textContent).not.toContain("Sidebar typography");
  fireEvent.click(within(block).getByRole("button", { name: /Near misses/ }));
  expect(block.textContent).toContain("Sidebar typography");
  expect(block.textContent).toContain("0.26");

  fireEvent.click(
    within(block).getByRole("button", { name: "Fixing reply alignment" }),
  );
  expect(slot.inspection.navigateCalls).toContainEqual({
    method: "toThread",
    threadId: "t_sem",
    options: undefined,
  });
});

it("explains child-thread exclusion in Similar threads diagnostics", async () => {
  const base = stateWith("t_child");
  const slot = renderSlot(
    { component: ThreadContextDebugSection },
    { threadId: "t_child", projectId: "proj_1", environment: null },
    {
      settings: {},
      rpc: {
        prefs: () => ({ prefs: debugPrefs(true) }),
        state: () => base,
        threadActivity: () => ({ entries: [], traces: [] }),
        similarThreadsDebug: () => ({
          eligible: false,
          ineligibleReason: "Child threads are excluded from Similar threads.",
          embedding: {
            status: "empty",
            model: "openai/text-embedding-3-large",
            dimensions: 1024,
            embeddedAt: null,
            docChars: 0,
            indexEmbedded: 1200,
            indexTotal: 1200,
            backfillRunning: false,
            backfillDeferred: false,
          },
          signals: {
            pullRequests: 0,
            outgoingMentions: [],
            incomingMentions: [],
          },
          threshold: 0.28,
          matches: [],
          nearMisses: [],
        }),
      } as never,
    },
  );

  await expandDebug(slot as never);
  await expandSubsection(slot as never, "Similar threads");
  await waitFor(() => {
    const block = slot.container.querySelector(
      '[data-ws-context-debug-entry="Similar threads"]',
    );
    expect(block?.textContent).toContain("Excluded");
    expect(block?.textContent).toContain(
      "Child threads are excluded from Similar threads.",
    );
  });
});
