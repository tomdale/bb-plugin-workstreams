import { Profiler, type ProfilerOnRenderCallback } from "react";
import {
  experimental_useSidebarThreads,
  type PluginSidebarThread,
  type PluginThreadListProps,
} from "@get-bb/plugin-sdk/app";
import {
  renderSlot,
  type PluginSdkTestFakes,
} from "@get-bb/plugin-sdk/testing/app";
import { within } from "@testing-library/react";
import { WorkstreamsThreadList } from "../../src/app/sidebar/ThreadList.tsx";
import { ServerStateRealtime } from "../../src/app/serverState.ts";
import { PullRequestsRealtime } from "../../src/app/pullRequests/store.ts";
import type { CategoryGeneration } from "../../src/domain/categories.ts";
import type { LayoutNode } from "../../src/domain/layout.ts";
import type { SnoozePreset, ThreadSnooze } from "../../src/domain/snooze.ts";
import { emptyState, section, sidebarThread } from "./fixtures.ts";

/** Snooze settings listing these presets, the first of them the default. */
export const snoozeSettings = (...presets: SnoozePreset[]) => ({
  presets,
  default: presets[0]!.id,
});
export const threeHours: SnoozePreset = {
  id: "3h",
  label: "",
  rule: { kind: "duration", amount: 3, unit: "hours" },
};
export const thirtyMinutes: SnoozePreset = {
  id: "30m",
  label: "",
  rule: { kind: "duration", amount: 30, unit: "minutes" },
};
export const untilUpdate: SnoozePreset = {
  id: "activity",
  label: "",
  rule: { kind: "activity" },
};
export const weekend: SnoozePreset = {
  id: "weekend",
  label: "This weekend",
  rule: { kind: "time", day: "saturday", hour: 9, minute: 0 },
};

const sections = [
  section("sec_a", "Alpha"),
  section("sec_b", "Beta"),
  section("sec_z", "Zeta"),
];

/** Mounts workstream rows without duplicating them in Up Next and Recent. */
export async function mount(
  threads = [
    sidebarThread("parent", { sectionId: "sec_a", title: "Parent task" }),
    sidebarThread("kid", {
      parentThreadId: "parent",
      sectionId: "sec_b",
      title: "Kid task",
    }),
    sidebarThread("beta", { sectionId: "sec_b", title: "Beta task" }),
    sidebarThread("loose", { title: "Loose task" }),
    sidebarThread("hidden", { isHidden: true, title: "Hidden helper" }),
  ],
  options: {
    activeThreadId?: string | null;
    settings?: Record<string, boolean | string | number>;
    threadPrefs?: Record<string, unknown>;
    spinner?: unknown;
    onNavigate?: () => void;
    onRender?: ProfilerOnRenderCallback;
    /** Mounts the app's `changed` listener, so `emitRealtime` refreshes state. */
    realtime?: boolean;
    analysis?: Record<string, unknown>;
    recaps?: Record<string, unknown>;
    pendingQuestions?: string[];
    pendingQuestionPrompts?: Record<string, string>;
    pendingSuggestions?: number;
    /** Extra RPC handlers, such as the organizing suggestions'. */
    rpc?: Record<string, (input: unknown) => unknown>;
    sdk?: PluginSdkTestFakes;
    assignmentError?: string;
    moveWait?: Promise<void>;
    order?: {
      workstreams: string[];
      threads: Record<string, string[]>;
      focused?: string[];
    };
    snoozes?: Record<string, ThreadSnooze>;
    snoozePrefs?: Record<string, unknown>;
    sections?: ReturnType<typeof section>[];
    /** Each top-level thread's workstream id, as the tree records it. */
    assignments?: Record<string, string>;
    /** The workstream tree and section bindings that nest workstreams. */
    tree?: {
      workstreams: {
        id: string;
        name: string;
        description: string;
        parentId: string | null;
        aliases: string[];
      }[];
      groups: Record<string, string>;
      colors?: Record<
        string,
        import("../../src/domain/workstreamColor.ts").WorkstreamColor
      >;
      layout?: LayoutNode[];
      categories?: Record<string, CategoryGeneration>;
    };
    archived?: {
      status: "loading" | "ready" | "error";
      hasNextPage: boolean;
      isFetchingNextPage: boolean;
      isFetchNextPageError: boolean;
      fetchNextPage: () => Promise<void>;
    };
  } = {},
) {
  // Stateful like the server, so a refetch after a change never undoes it.
  const snoozes = { ...options.snoozes };
  const order = {
    focused: [] as string[],
    ...(options.order ?? { workstreams: [], threads: {} }),
  };
  const list = { component: WorkstreamsThreadList };
  const props: PluginThreadListProps = {
    activeThreadId:
      options.activeThreadId === undefined ? "beta" : options.activeThreadId,
    activeProjectId: null,
    isCompactViewport: false,
    onNavigate: options.onNavigate ?? (() => undefined),
    experimental_scrollElement: document.createElement("div"),
  };
  const Component = list.component;
  let publishedThreads: PluginSidebarThread[] = [];
  function LiveThreadList(props: PluginThreadListProps) {
    // Publish a new array only for an immutable data change, not a parent render.
    if (
      publishedThreads.length !== threads.length ||
      publishedThreads.some((thread, index) => thread !== threads[index])
    )
      publishedThreads = [...threads];
    const snapshot = experimental_useSidebarThreads();
    snapshot.threads = publishedThreads;
    return (
      <Profiler
        id="workstreams-sidebar"
        onRender={options.onRender ?? (() => undefined)}
      >
        <Component {...props} />
        {options.realtime ? (
          <>
            <ServerStateRealtime />
            <PullRequestsRealtime />
          </>
        ) : null}
      </Profiler>
    );
  }
  const slot = renderSlot({ ...list, component: LiveThreadList }, props, {
    sidebarThreads: {
      status: "ready",
      threads,
      sections: options.sections ?? sections,
      projects: [],
      experimental_archived: options.archived ?? null,
    },
    settings: options.settings ?? {},
    sdk: { projects: { list: async () => [] }, ...options.sdk },
    rpc: {
      prefs: () => ({
        prefs: {
          sidebar: {
            showUpNext: options.settings?.showUpNext === true,
            showRecent: options.settings?.showRecent === true,
            showSnoozed: options.settings?.showSnoozed !== false,
            showArchived: options.settings?.showArchived !== false,
            showPullRequests: options.settings?.showPullRequests !== false,
            recentLimit:
              typeof options.settings?.recentLimit === "number"
                ? options.settings.recentLimit
                : 5,
            snoozedLimit:
              typeof options.settings?.snoozedLimit === "number"
                ? options.settings.snoozedLimit
                : 5,
            archivedLimit:
              typeof options.settings?.archivedLimit === "number"
                ? options.settings.archivedLimit
                : 5,
            groupSort: options.settings?.groupSort ?? "alphabetical",
            timestamps: options.settings?.timestamps ?? "show",
            rows: options.settings?.rows ?? "compact",
            threadCount: options.settings?.threadCount ?? "collapsed",
            needsYouCount: options.settings?.needsYouCount ?? "collapsed",
          },
          threads: {
            autoTitle: true,
            analysisModel: {
              kind: "gateway",
              model: "google/gemini-3.1-flash-lite",
            },
            ...options.threadPrefs,
          },
          newWork: {
            homeProjectId: "",
            suggestions: true,
            suggestionsModel: {
              kind: "gateway",
              model: "google/gemini-3.1-flash-lite",
            },
          },
          organize: {
            model: { kind: "gateway", model: "openai/gpt-6-sol-fast" },
          },
          advanced: { hostId: "", debugUi: false },
        },
      }),
      state: () => ({
        ...emptyState(),
        analysis: options.analysis ?? {},
        pendingSuggestions: options.pendingSuggestions ?? 0,
        pendingQuestions: options.pendingQuestions ?? [],
        pendingQuestionPrompts: options.pendingQuestionPrompts ?? {},
        recaps: options.recaps ?? {},
        order: {
          workstreams: [...order.workstreams],
          threads: { ...order.threads },
          focused: [...order.focused],
        },
        snoozes: { ...snoozes },
        snoozePrefs: options.snoozePrefs ?? {},
        ...(options.tree
          ? {
              tree: {
                ...options.tree,
                // Like the server, one for each thread the snapshot covers.
                assignments: Object.fromEntries(
                  threads.map((thread) => [
                    thread.id,
                    {
                      threadId: thread.id,
                      workstreamId: options.assignments?.[thread.id] ?? null,
                      status: options.assignments?.[thread.id]
                        ? "assigned"
                        : "unresolved",
                      provenance: null,
                      label: null,
                      ancestorIds: [],
                      evidence: null,
                      inheritedFrom: null,
                    },
                  ]),
                ),
                revision: 1,
              },
            }
          : {}),
      }),
      moveThread: () => ({ entry: null }),
      threadMoveToGroup: async (raw: unknown) => {
        await options.moveWait;
        if (options.assignmentError) throw new Error(options.assignmentError);
        const { threadId, workstreamId } = raw as {
          threadId: string;
          workstreamId: string;
        };
        const sectionId = Object.entries(options.tree?.groups ?? {}).find(
          ([, workstream]) => workstream === workstreamId,
        )?.[0];
        const leaf = options.tree?.workstreams.find(
          (e) => e.parentId === workstreamId,
        );
        if (!sectionId || !leaf) throw new Error("No destination workstream");
        const index = threads.findIndex((t) => t.id === threadId);
        threads[index] = { ...threads[index]!, sectionId };
        return {
          assignment: {
            threadId,
            workstreamId: leaf.id,
            status: "assigned",
            provenance: "manual",
            label: leaf.name,
            ancestorIds: [leaf.id, workstreamId],
            evidence: null,
            inheritedFrom: null,
          },
        };
      },
      threadMove: (raw: unknown) => {
        if (options.assignmentError) throw new Error(options.assignmentError);
        const { threadId, workstreamId } = raw as {
          threadId: string;
          workstreamId: string | null;
        };
        const sectionId =
          workstreamId === null
            ? null
            : Object.entries(options.tree?.groups ?? {}).find(
                ([, workstream]) => workstream === workstreamId,
              )?.[0];
        if (sectionId === undefined)
          throw new Error("Unknown destination workstream");
        const index = threads.findIndex((t) => t.id === threadId);
        threads[index] = { ...threads[index]!, sectionId };
        return {
          assignment: {
            threadId,
            workstreamId,
            status: workstreamId ? "assigned" : "unresolved",
            provenance: "manual",
            label: workstreamId,
            ancestorIds: [],
            evidence: null,
            inheritedFrom: null,
          },
        };
      },
      snooze: (raw: unknown) => {
        const { threadIds, until } = raw as {
          threadIds: string[];
          until: number | null;
        };
        for (const threadId of threadIds)
          snoozes[threadId] = { until, attentionAt: 0, at: Date.now() };
        return {
          snoozes: Object.fromEntries(threadIds.map((id) => [id, snoozes[id]])),
        };
      },
      unsnooze: (raw: unknown) => {
        const { threadIds } = raw as { threadIds: string[] };
        const woke = threadIds.filter((id) => id in snoozes);
        for (const threadId of woke) delete snoozes[threadId];
        return { woke };
      },
      spinner: () => ({
        spinner: options.spinner ?? {
          shape: "spokes",
          primary: "subtle",
          secondary: "auto",
        },
      }),
      setPrefs: (raw: unknown) => {
        const { patch } = raw as { patch: { sidebar: { groupSort: string } } };
        return {
          prefs: {
            sidebar: {
              showUpNext: options.settings?.showUpNext === true,
              showRecent: options.settings?.showRecent === true,
              showSnoozed: true,
              showArchived: true,
              showPullRequests: options.settings?.showPullRequests !== false,
              recentLimit:
                typeof options.settings?.recentLimit === "number"
                  ? options.settings.recentLimit
                  : 5,
              snoozedLimit:
                typeof options.settings?.snoozedLimit === "number"
                  ? options.settings.snoozedLimit
                  : 5,
              archivedLimit:
                typeof options.settings?.archivedLimit === "number"
                  ? options.settings.archivedLimit
                  : 5,
              groupSort: patch.sidebar.groupSort,
              timestamps: "show",
              threadCount: "collapsed",
              needsYouCount: "collapsed",
            },
            threads: {
              autoTitle: true,
              analysisModel: {
                kind: "gateway",
                model: "google/gemini-3.1-flash-lite",
              },
            },
            newWork: {
              homeProjectId: "",
              suggestions: true,
              suggestionsModel: {
                kind: "gateway",
                model: "google/gemini-3.1-flash-lite",
              },
            },
            organize: {
              model: { kind: "gateway", model: "openai/gpt-6-sol-fast" },
              collapseAt: 3,
            },
            advanced: { hostId: "", debugUi: false },
          },
        };
      },
      reorder: (raw: unknown) => {
        const input = raw as {
          kind: string;
          groupId?: string;
          ids: string[];
        };
        if (input.kind === "workstreams") order.workstreams = input.ids;
        else if (input.kind === "focused") order.focused = input.ids;
        else order.threads[input.groupId!] = input.ids;
        return {
          order: {
            workstreams: [...order.workstreams],
            threads: { ...order.threads },
            focused: [...order.focused],
          },
        };
      },
      ...options.rpc,
    },
  });
  let currentActiveThreadId = props.activeThreadId;
  const rerender = (activeThreadId = currentActiveThreadId) => {
    currentActiveThreadId = activeThreadId;
    return slot.rerender(
      <LiveThreadList {...props} activeThreadId={activeThreadId} />,
    );
  };
  return {
    ...slot,
    rerenderList: () => rerender(),
    replaceThread: (
      id: string,
      change: (thread: PluginSidebarThread) => PluginSidebarThread,
    ) => {
      const index = threads.findIndex((thread) => thread.id === id);
      threads[index] = change(threads[index]!);
      rerender();
    },
    selectThread: rerender,
  };
}

/**
 * dnd-kit stops every click on the document until 50 ms after a drag ends,
 * so a drag test waits it out rather than swallow the next test's clicks.
 */
export const dragGuardRemoved = () =>
  new Promise((resolve) => setTimeout(resolve, 60));

export const groupRows = (
  slot: Awaited<ReturnType<typeof mount>>,
  name: string,
) =>
  within(slot.getByRole("region", { name }))
    .getAllByRole("link")
    .map((a) => a.getAttribute("aria-label"));

/** Requests both overlay bands for tests that exercise their membership or controls. */
export const mountWithBands = (
  threads?: Parameters<typeof mount>[0],
  options?: Parameters<typeof mount>[1],
) =>
  mount(threads, {
    ...options,
    settings: { showUpNext: true, showRecent: true, ...options?.settings },
  });
