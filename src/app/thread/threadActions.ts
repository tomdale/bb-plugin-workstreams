/**
 * Workstreams' BB thread actions, registered alongside Snooze so every BB
 * thread menu (the thread header's menu, sidebar right-click, Overview, phone
 * Home long-press, and the Quick Actions ring) offers the same set:
 *
 * - Open parent: shown on child threads in BB's Open group.
 * - Move to workstream: switches between Automatic and any leaf workstream in
 *   BB's Organize group.
 * - Inspect model traces…: shown while the debug UI is on, in BB's Settings
 *   group, opening the app-wide trace inspector.
 * - Feedback: shown as a thread header button (`placement: "header"`) while
 *   the debug UI and feedback composer switch are on, opening the feedback
 *   composer for that thread.
 */
import { useMemo } from "react";
import {
  experimental_THREAD_ACTION_GROUPS,
  experimental_showErrorToast,
  type PluginAppSlots,
  type PluginSidebarThread,
  type PluginThreadAction,
  type PluginThreadActionChoice,
  type PluginThreadActionRegistration,
  type PluginThreadActionTarget,
} from "@get-bb/plugin-sdk/app";
import type { WorkstreamState } from "../../domain/workstreams.ts";
import { workstreamIndex } from "../../domain/workstream-path.ts";
import {
  deriveProtectionTier,
  type StoredUpNextSignals,
} from "../../domain/upNextSignals.ts";
import { useDebugMode } from "../debug/debug.ts";
import { usePrefsSelector } from "../prefs.ts";
import {
  feedbackShortcutLabel,
  openDebugFeedback,
} from "../debug/feedbackStore.ts";
import { openTraceInspector } from "../debug/TraceInspectorOverlay.tsx";
import {
  useSharedServerActions,
  useSharedServerStateSelector,
} from "../serverState.ts";
import { useSidebarThreadsById } from "../useStableSidebarThreads.ts";
import { isAutomaticWorkstream } from "./ThreadWorkstream.tsx";
import { TRACE_ICON, WORKSTREAM_ICON } from "../workstream-icon.ts";

/** The choice that hands a thread's workstream back to Workstreams. */
export const AUTOMATIC_WORKSTREAM_CHOICE = "__automatic__";
const FOLLOWS_PARENT_CHOICE = "__follows_parent__";
const NO_WORKSTREAMS_CHOICE = "__empty__";

export type WorkstreamActionData = {
  tree: WorkstreamState | undefined;
  index: ReturnType<typeof workstreamIndex>;
  move: (threadId: string, workstreamId: string) => Promise<void>;
  automatic: (threadId: string) => Promise<void>;
};

export type InspectActionData = {
  debug: boolean;
  listed: ReadonlyMap<string, PluginSidebarThread>;
};

export type FeedbackActionData = {
  debug: boolean;
};

export type DismissUpNextActionData = {
  protectWaiting: boolean;
  signals: Readonly<Record<string, StoredUpNextSignals>> | undefined;
  listed: ReadonlyMap<string, PluginSidebarThread>;
  dismiss: (threadId: string, revision: number) => Promise<void>;
};

export function dismissUpNextProtectionThreadAction(
  thread: Pick<PluginThreadActionTarget, "id">,
  data: DismissUpNextActionData,
  now = Date.now(),
): PluginThreadAction | null {
  if (!data.protectWaiting) return null;
  const listed = data.listed.get(thread.id);
  const stored = data.signals?.[thread.id];
  if (!listed || !stored) return null;
  if (deriveProtectionTier(stored, listed, now) === "normal") return null;
  const revision = listed.latestAttentionAt;
  return {
    label: "Dismiss from Up Next",
    icon: "Check",
    run: () => {
      void data.dismiss(thread.id, revision).catch((error) =>
        experimental_showErrorToast({
          error,
          fallbackMessage: "Failed to dismiss thread from Up Next.",
        }),
      );
    },
  };
}

export function openParentThreadAction(
  thread: Pick<PluginThreadActionTarget, "parentThreadId">,
  open: (threadId: string) => void,
): PluginThreadAction | null {
  const parentId = thread.parentThreadId;
  if (!parentId) return null;
  return {
    label: "Open parent",
    icon: "ArrowTurnBackward",
    run: () => open(parentId),
  };
}

export function moveToWorkstreamThreadAction(
  thread: Pick<PluginThreadActionTarget, "id" | "sectionId" | "isHidden">,
  data: WorkstreamActionData,
): PluginThreadAction | null {
  if (thread.isHidden || !data.tree) return null;
  const { tree, index } = data;
  const assignment = tree.assignments[thread.id] ?? null;
  const currentId =
    assignment?.workstreamId ??
    (thread.sectionId ? (tree.groups[thread.sectionId] ?? null) : null);
  const currentWorkstream = currentId
    ? (index.byId.get(currentId) ?? null)
    : null;
  const currentLabel = currentWorkstream
    ? index.path(currentWorkstream.id)
    : "No workstream";
  const isFork = Boolean(assignment?.inheritedFrom);
  const automatic = assignment
    ? isAutomaticWorkstream(assignment)
    : currentWorkstream === null;

  let items: PluginThreadActionChoice[];
  if (isFork) {
    items = [
      {
        id: FOLLOWS_PARENT_CHOICE,
        label: `${currentLabel} (follows its parent thread)`,
        disabled: true,
      },
    ];
  } else {
    items = [
      {
        id: AUTOMATIC_WORKSTREAM_CHOICE,
        label: "Automatic",
        selected: automatic,
        disabled: automatic,
      },
      ...(index.leafWorkstreams.length
        ? index.leafWorkstreams.map(({ workstream }) => {
            const isChosen =
              !automatic && workstream.id === currentWorkstream?.id;
            return {
              id: workstream.id,
              label: index.path(workstream.id),
              selected: isChosen,
              disabled: isChosen,
            };
          })
        : [
            {
              id: NO_WORKSTREAMS_CHOICE,
              label: "No workstreams yet",
              disabled: true,
            },
          ]),
    ];
  }

  return {
    label: "Move to workstream",
    icon: WORKSTREAM_ICON,
    detail: automatic ? `Automatic (${currentLabel})` : currentLabel,
    choices: {
      hint: isFork
        ? undefined
        : automatic
          ? `Automatic: ${currentLabel}`
          : currentLabel,
      items,
    },
    run: ({ value }) => {
      if (
        !value ||
        value === FOLLOWS_PARENT_CHOICE ||
        value === NO_WORKSTREAMS_CHOICE
      ) {
        return;
      }
      const mutation =
        value === AUTOMATIC_WORKSTREAM_CHOICE
          ? data.automatic(thread.id)
          : data.move(thread.id, value);
      void mutation.catch((error) =>
        experimental_showErrorToast({
          error,
          fallbackMessage: "Failed to move thread.",
        }),
      );
    },
  };
}

export function inspectModelCallsThreadAction(
  thread: Pick<PluginThreadActionTarget, "id">,
  data: InspectActionData,
  open: (threadId: string, title: string) => void = openTraceInspector,
): PluginThreadAction | null {
  if (!data.debug) return null;
  const title = data.listed.get(thread.id)?.displayTitle ?? thread.id;
  return {
    label: "Inspect model traces…",
    icon: TRACE_ICON,
    run: () => open(thread.id, title),
  };
}

export function debugFeedbackThreadAction(
  thread: Pick<PluginThreadActionTarget, "id">,
  data: FeedbackActionData,
  open: (threadId: string) => void = openDebugFeedback,
): PluginThreadAction | null {
  if (!data.debug) return null;
  return {
    label: "Feedback",
    icon: "Bug",
    detail: `Workstreams feedback (${feedbackShortcutLabel()})`,
    run: () => open(thread.id),
  };
}

function useWorkstreamActionData(): WorkstreamActionData {
  const tree = useSharedServerStateSelector((server) => server.tree);
  const { rpc, refresh } = useSharedServerActions();
  const workstreams = tree?.workstreams;
  const index = useMemo(
    () => workstreamIndex(workstreams ?? []),
    [workstreams],
  );
  return useMemo(
    () => ({
      tree,
      index,
      move: async (threadId, workstreamId) => {
        await rpc.call("threadMove", { threadId, workstreamId });
        await refresh();
      },
      automatic: async (threadId) => {
        await rpc.call("threadAutomatic", { threadId });
        await refresh();
      },
    }),
    [tree, index, rpc, refresh],
  );
}

function useInspectActionData({
  threadIds,
}: {
  threadIds: readonly string[];
}): InspectActionData {
  const debug = useDebugMode("inspect");
  const listed = useSidebarThreadsById(threadIds);
  return { debug, listed };
}

function useFeedbackActionData(): FeedbackActionData {
  const debug = useDebugMode("feedback");
  return { debug };
}

function useDismissUpNextActionData({
  threadIds,
}: {
  threadIds: readonly string[];
}): DismissUpNextActionData {
  const protectWaiting = usePrefsSelector(
    (prefs) => prefs?.upNext.protectWaiting ?? true,
  );
  const signals = useSharedServerStateSelector(
    (server) => server.upNextSignals,
  );
  const listed = useSidebarThreadsById(threadIds);
  const { rpc, refresh } = useSharedServerActions();
  return useMemo(
    () => ({
      protectWaiting,
      signals,
      listed,
      dismiss: async (threadId, revision) => {
        await rpc.call("dismissUpNextProtection", { threadId, revision });
        await refresh();
      },
    }),
    [protectWaiting, signals, listed, rpc, refresh],
  );
}

/** Registers Workstreams' non-snooze BB thread actions. */
export function registerWorkstreamsThreadActions(app: {
  slots: Partial<Pick<PluginAppSlots, "experimental_threadAction">>;
}): void {
  const openParent: PluginThreadActionRegistration = {
    id: "open-parent",
    title: "Open parent",
    icon: "ArrowTurnBackward",
    group: experimental_THREAD_ACTION_GROUPS.open,
    item: ({ thread, navigate }) =>
      openParentThreadAction(thread, (id) => navigate.toThread(id)),
  };
  const moveToWorkstream: PluginThreadActionRegistration<WorkstreamActionData> =
    {
      id: "move-to-workstream",
      title: "Move to workstream",
      icon: WORKSTREAM_ICON,
      group: experimental_THREAD_ACTION_GROUPS.organize,
      order: 50,
      useData: useWorkstreamActionData,
      item: ({ thread, data }) => moveToWorkstreamThreadAction(thread, data),
    };
  const inspectModelCalls: PluginThreadActionRegistration<InspectActionData> = {
    id: "inspect-model-calls",
    title: "Inspect model traces…",
    icon: TRACE_ICON,
    group: experimental_THREAD_ACTION_GROUPS.settings,
    useData: useInspectActionData,
    item: ({ thread, data }) => inspectModelCallsThreadAction(thread, data),
  };
  const debugFeedback: PluginThreadActionRegistration<FeedbackActionData> = {
    id: "debug-feedback",
    title: "Workstreams feedback",
    icon: "Bug",
    group: experimental_THREAD_ACTION_GROUPS.settings,
    placement: "header",
    useData: useFeedbackActionData,
    item: ({ thread, data }) => debugFeedbackThreadAction(thread, data),
  };
  const dismissUpNextProtection: PluginThreadActionRegistration<DismissUpNextActionData> =
    {
      id: "dismiss-up-next-protection",
      title: "Dismiss from Up Next",
      icon: "Check",
      group: experimental_THREAD_ACTION_GROUPS.organize,
      order: 60,
      useData: useDismissUpNextActionData,
      item: ({ thread, data }) =>
        dismissUpNextProtectionThreadAction(thread, data),
    };
  app.slots.experimental_threadAction?.(openParent);
  app.slots.experimental_threadAction?.(moveToWorkstream);
  app.slots.experimental_threadAction?.(dismissUpNextProtection);
  app.slots.experimental_threadAction?.(inspectModelCalls);
  app.slots.experimental_threadAction?.(debugFeedback);
}
