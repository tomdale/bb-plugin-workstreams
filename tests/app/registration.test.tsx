// @vitest-environment jsdom
import type { PluginAppBuilder } from "@get-bb/plugin-sdk/app";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ServerStateRealtime } from "../../src/app/serverState.ts";

afterEach(cleanup);

it("binds UI surfaces to the components exercised by the SDK harness", async () => {
  const app = await loadPluginApp(() => import("../../src/app/index.tsx"));
  const { WorkstreamsThreadList } =
    await import("../../src/app/sidebar/ThreadList.tsx");
  const { HomeSection } = await import("../../src/app/home/HomeSection.tsx");
  const { WorkstreamsPage } = await import("../../src/app/page/Page.tsx");
  const { RecapCard } = await import("../../src/app/composer/RecapCard.tsx");
  const { QuestionInteraction, QuestionAnchor } =
    await import("../../src/app/question/QuestionCard.tsx");
  const { PrApprovalInteraction } =
    await import("../../src/app/prApproval/PrApprovalCard.tsx");
  const { PrApprovalHistoryInline } =
    await import("../../src/app/prApproval/PrApprovalHistory.tsx");
  const { PrReviewInteraction } =
    await import("../../src/app/prReview/PrReviewCard.tsx");
  const { PrReviewHistoryInline } =
    await import("../../src/app/prReview/PrReviewHistory.tsx");
  const { DeliveredQuestionCards } =
    await import("../../src/app/question/DeliveredQuestion.tsx");
  const { QuestionHistoryInline } =
    await import("../../src/app/question/QuestionHistory.tsx");
  const { StickyGoalHeader } =
    await import("../../src/app/StickyGoalHeader.tsx");
  const { ArchiveHeaderAction } =
    await import("../../src/app/header/ArchiveHeaderAction.tsx");
  const { PinHeaderAction } =
    await import("../../src/app/header/PinHeaderAction.tsx");
  const { SnoozeHeaderAction } =
    await import("../../src/app/snooze/SnoozeHeaderAction.tsx");
  const { ColorTokenStyle } =
    await import("../../src/app/theme/ColorTokenStyle.tsx");
  const { NewThreadRouting } =
    await import("../../src/app/composer/NewThreadRouting.tsx");
  const features = await import("../../src/app/settings/FeatureSettings.tsx");
  const { ColorSettings } =
    await import("../../src/app/settings/ColorSettings.tsx");
  const { StreamDeckBridge } =
    await import("../../src/app/upNext/StreamDeckBridge.tsx");
  const { AdvanceOnSend } =
    await import("../../src/app/upNext/AdvanceOnSend.tsx");
  const { RecapSettings } =
    await import("../../src/app/recap/RecapSettings.tsx");
  const { SnoozeSettings } =
    await import("../../src/app/snooze/SnoozeSettings.tsx");
  const { DebugCommandBridge } =
    await import("../../src/app/debug/DebugCommand.tsx");
  const { TraceInspectorOverlay } =
    await import("../../src/app/debug/TraceInspectorOverlay.tsx");
  expect(
    app.threadLists.find((entry) => entry.id === "sidebar")?.component,
  ).toBe(WorkstreamsThreadList);
  expect(
    app.homepageSections.find((entry) => entry.id === "home")?.component,
  ).toBe(HomeSection);
  expect(app.navPanels.find((entry) => entry.id === "home")?.component).toBe(
    WorkstreamsPage,
  );
  const recap = app.composerCustomizations.find(
    (entry) => entry.id === "recap",
  );
  expect(recap?.actions).toBeUndefined();
  expect(recap?.banners?.find((entry) => entry.id === "recap")?.component).toBe(
    RecapCard,
  );
  expect(
    recap?.banners?.find((entry) => entry.id === "question")?.component,
  ).toBe(QuestionAnchor);
  const { ThreadPullRequests } =
    await import("../../src/app/pullRequests/ThreadPullRequests.tsx");
  expect(recap?.banners?.find((entry) => entry.id === "pull-requests")).toEqual(
    {
      id: "pull-requests",
      chrome: "bare",
      component: ThreadPullRequests,
    },
  );
  expect(
    app.tabs.find(
      (entry) => entry.id === "pull-request" && entry.context.kind === "thread",
    ),
  ).toBeUndefined();
  expect(app.pendingInteractions[0]?.component).toBe(QuestionInteraction);
  expect(
    app.pendingInteractions.find(
      (entry) => entry.id === "pull-request-approval",
    )?.component,
  ).toBe(PrApprovalInteraction);
  const newWork = app.composerCustomizations.find(
    (entry) => entry.id === "new-work",
  );
  expect(newWork?.actions).toBeUndefined();
  expect(
    newWork?.banners?.find((entry) => entry.id === "routing")?.component,
  ).toBe(NewThreadRouting);
  for (const [id, component] of [
    ["sidebar", features.SidebarSettings],
    ["up-next", features.UpNextSettings],
    ["working-indicator", features.WorkingIndicatorSettings],
    ["colors", ColorSettings],
    ["threads", features.ThreadsSettings],
    ["recap", RecapSettings],
    ["snooze", SnoozeSettings],
    ["new-work", features.NewWorkSettings],
    ["models", features.ModelsSettings],
    ["advanced", features.AdvancedSettings],
  ] as const) {
    expect(
      app.settingsSections.find((entry) => entry.id === id)?.component,
    ).toBe(component);
  }
  expect(
    app.timelineRenderers.find(
      (entry) => entry.kind === "workstreams/ask-user-question",
    )?.component,
  ).toBe(QuestionHistoryInline);
  expect(
    app.timelineRenderers.find(
      (entry) => entry.kind === "workstreams/pull-request-approval",
    )?.component,
  ).toBe(PrApprovalHistoryInline);
  expect(
    app.timelineRenderers.find(
      (entry) => entry.kind === "workstreams/pull-request-review",
    )?.component,
  ).toBe(PrReviewHistoryInline);
  expect(
    app.pendingInteractions.find((entry) => entry.id === "pull-request-review")
      ?.component,
  ).toBe(PrReviewInteraction);
  for (const [id, component] of [
    ["delivered-questions", DeliveredQuestionCards],
    ["sticky-thread-goal", StickyGoalHeader],
    ["color-tokens", ColorTokenStyle],
    ["debug-command", DebugCommandBridge],
    ["trace-inspector", TraceInspectorOverlay],
    ["stream-deck", StreamDeckBridge],
    ["advance-on-send", AdvanceOnSend],
  ] as const) {
    expect(app.appOverlays.find((entry) => entry.id === id)?.component).toBe(
      component,
    );
  }
  for (const [id, component] of [
    ["pin", PinHeaderAction],
    ["snooze", SnoozeHeaderAction],
    ["archive", ArchiveHeaderAction],
  ] as const) {
    expect(
      app.threadHeaderActions.find((entry) => entry.id === id)?.component,
    ).toBe(component);
  }
});

it("registers Info rows and a foldable debug context item on hosts with those slots", async () => {
  const { default: app } = await import("../../src/app/index.tsx");
  const { ThreadGoalRow, ThreadPullRequestsRow, ThreadWorkstreamRow } =
    await import("../../src/app/thread/ThreadInfoRows.tsx");
  const { ThreadSimilarThreadsCardSection, ThreadWorkstreamCardRow } =
    await import("../../src/app/thread/ThreadContextCard.tsx");
  const { ThreadContextDebugSection, ThreadInfoDebugSection } =
    await import("../../src/app/debug/ThreadContextDebug.tsx");
  const { ThreadPullRequestsCardSection } =
    await import("../../src/app/pullRequests/ThreadPullRequests.tsx");
  const slots = {
    experimental_threadInfoRow: vi.fn(),
    experimental_threadInfoSection: vi.fn(),
    experimental_threadContextItem: vi.fn(),
    experimental_threadContextCardSection: vi.fn(),
    experimental_threadHeaderAction: vi.fn(),
    experimental_threadAction: vi.fn(),
  };
  const noop = () => {};
  app.setup({
    slots: new Proxy(slots, {
      get: (target, key) => Reflect.get(target, key) ?? noop,
    }),
    composer: { customize: noop },
    commands: { register: noop },
  } as unknown as PluginAppBuilder);
  expect(slots.experimental_threadInfoRow.mock.calls).toEqual([
    [
      {
        id: "workstream",
        group: "1_thread",
        order: 35,
        component: ThreadWorkstreamRow,
      },
    ],
    [{ id: "goal", group: "1_thread", order: 40, component: ThreadGoalRow }],
    [
      {
        id: "pull-requests",
        group: "1_thread",
        order: 45,
        component: ThreadPullRequestsRow,
      },
    ],
  ]);
  expect(slots.experimental_threadInfoSection.mock.calls).toEqual([
    [
      {
        id: "workstreams-debug",
        group: "4_debug",
        order: 10,
        component: ThreadInfoDebugSection,
      },
    ],
  ]);
  expect(slots.experimental_threadContextItem.mock.calls).toEqual([
    [
      {
        id: "workstream",
        title: "Workstream",
        group: "1_thread",
        order: 35,
        card: { row: ThreadWorkstreamCardRow },
      },
    ],
    [
      {
        id: "pull-requests",
        title: "Pull requests",
        group: "1_related",
        order: 5,
        card: { section: ThreadPullRequestsCardSection },
      },
    ],
    [
      {
        id: "similar-threads",
        title: "Similar threads",
        group: "1_related",
        order: 10,
        card: { section: ThreadSimilarThreadsCardSection },
      },
    ],
    [
      {
        id: "workstreams-debug",
        title: "Workstreams debug",
        group: "4_debug",
        order: 10,
        card: { section: ThreadContextDebugSection },
      },
    ],
  ]);
  expect(slots.experimental_threadContextCardSection).not.toHaveBeenCalled();
  expect(
    slots.experimental_threadHeaderAction.mock.calls.map(
      ([action]) => action.id,
    ),
  ).toEqual(["pin", "snooze", "archive"]);
  expect(
    slots.experimental_threadAction.mock.calls.map(([action]) => action.id),
  ).toEqual([
    "snooze",
    "open-parent",
    "move-to-workstream",
    "dismiss-up-next-protection",
    "inspect-model-calls",
    "debug-feedback",
  ]);
  expect(
    slots.experimental_threadAction.mock.calls.find(
      ([action]) => action.id === "debug-feedback",
    )?.[0]?.placement,
  ).toBe("header");
});

it("registers Pin and Archive actions in the thread header", async () => {
  const app = await loadPluginApp(() => import("../../src/app/index.tsx"));
  expect(
    app.threadHeaderActions.find((action) => action.id === "pin")?.title,
  ).toBe("Pin");
  expect(
    app.threadHeaderActions.find((action) => action.id === "archive")?.title,
  ).toBe("Archive");
});

it("registers the debug UI command under its long-standing id", async () => {
  const app = await loadPluginApp(() => import("../../src/app/index.tsx"));
  // The id predates the split between recording and the UI, and keyboard
  // bindings name it, so it keeps saying what it said.
  expect(app.commands).toContainEqual({
    id: "toggle-debug-mode",
    title: "Workstreams: toggle debug UI",
    run: expect.any(Function),
  });
  expect(app.commands).toContainEqual({
    id: "toggle-advance-on-send",
    title: "Workstreams: toggle Advance after sending",
    isAvailable: expect.any(Function),
    run: expect.any(Function),
  });
});

it("registers settings in feature order", async () => {
  const app = await loadPluginApp(() => import("../../src/app/index.tsx"));
  expect(app.settingsSections.map(({ id, title }) => [id, title])).toEqual([
    ["sidebar", "Sidebar"],
    ["up-next", "Up Next"],
    ["working-indicator", "Working indicator"],
    ["colors", "Colors"],
    ["threads", "Threads"],
    ["recap", "Recap"],
    ["pull-requests", "Pull requests"],
    ["snooze", "Snooze"],
    ["new-work", "New threads"],
    ["models", "Models"],
    ["usage", "Usage"],
    ["advanced", "Advanced"],
  ]);
});

it("registers one homepage section titled Workstreams", async () => {
  const app = await loadPluginApp(() => import("../../src/app/index.tsx"));
  expect(app.homepageSections.map(({ id, title }) => ({ id, title }))).toEqual([
    { id: "home", title: "Workstreams" },
  ]);
});

it("registers one app-wide realtime bridge", async () => {
  const app = await loadPluginApp(() => import("../../src/app/index.tsx"));
  expect(
    app.appOverlays.filter((entry) => entry.id === "server-state"),
  ).toEqual([{ id: "server-state", component: ServerStateRealtime }]);
});

it("leaves vanilla New thread empty of Workstreams controls and side effects", async () => {
  const app = await loadPluginApp(() => import("../../src/app/index.tsx"));
  const route = vi.fn();
  const customizations = app.composerCustomizations.filter(
    (c) => !c.scopes || c.scopes.includes("new-thread"),
  );
  const slot = renderSlot(
    {
      component: function NativeSlots() {
        return customizations.flatMap((c) =>
          [...(c.banners ?? []), ...(c.actions ?? [])].map((item) => {
            const Component = item.component;
            return <Component key={`${c.id}:${item.id}`} />;
          }),
        );
      },
    },
    {},
    {
      composer: {
        text: "Fix the parser in my selected project",
        scope: { kind: "new-thread", projectId: "proj_selected" },
      },
      rpc: { route },
    },
  );
  await slot.behavior.setComposerText("Changed vanilla draft");
  expect(slot.container.innerHTML).toBe("");
  expect(slot.inspection.rpcCalls).toEqual([]);
  expect(slot.inspection.sdkCalls).toEqual([]);
  expect(slot.inspection.composer.selections).toEqual([]);
  expect(slot.inspection.composer.submits).toEqual([]);
  expect(route).not.toHaveBeenCalled();
});
