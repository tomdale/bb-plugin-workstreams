/**
 * Workstreams server entry. Organizes BB threads into workstreams (native
 * sections), records every change in the journal, and reconciles with changes
 * made elsewhere.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { registerCli } from "./cli.ts";
import type { ThreadListing } from "../domain/analysis.ts";
import { workstreamPath } from "../domain/workstream-path.ts";
import { displayTitle, listActiveThreads, listSections } from "./inventory.ts";
import { registerAgentInstructions } from "./agents.ts";
import { Analyzer } from "./analyzer.ts";
import { UpNextSignalsRunner } from "./upNextSignals.ts";
import { ThreadEmbeddingService } from "./embeddings/service.ts";
import { RecapArchive } from "./archive.ts";
import { Organizer } from "./organizer.ts";
import { Categories } from "./categories.ts";
import { categoryEvidence } from "./categoryEvidence.ts";
import { WorkstreamMigration } from "./workstreamMigration.ts";
import { buildForest } from "../domain/tree.ts";
import { WorkstreamChoice } from "./workstreamChoice.ts";
import {
  isSubstantiveRequest,
  requestEvidence,
  senderOfStart,
} from "./requests.ts";
import { withoutSubagentDeliveries } from "./requestProvenance.ts";
import { Suggestions } from "./suggestions.ts";
import { unanimousThreadProjects } from "../domain/workstreamProject.ts";
import { Repair } from "./reclassification.ts";
import { hasActiveSectionMembers } from "./cleanup.ts";
import { ComposerPreview, type Preview } from "./preview.ts";
import { GitHubContextFetcher } from "./githubContext/fetcher.ts";
import { WorkstreamStore, workstreamBasis } from "./workstreams.ts";
import { WorkstreamColors } from "./workstreamColors.ts";
import { ComposedDrafts, type ComposedIdentity } from "./composed-drafts.ts";
import {
  debugFeedbackMessage,
  debugFeedbackTitle,
  omitThreadClientContext,
  type FeedbackDiagnosticSnapshot,
  type FeedbackScreenshot,
} from "../domain/debug-feedback.ts";
import {
  workstreamAncestors,
  takesThreads,
  type Workstream,
  type WorkstreamAssignment,
} from "../domain/workstreams.ts";
import { assignmentEvidence, threadEvidence } from "./evidence.ts";
import type { CommitMetadata } from "../domain/commit.ts";
import { parseGitHubCommitUrl } from "../domain/commitHash.ts";
import { rpcContract } from "./contract.ts";
import { hostContract } from "./inference/contract.ts";
import { getMeta, openDatabase, setMeta } from "./db.ts";
import { Journal } from "./journal.ts";
import { Inference } from "./model.ts";
import { ThreadStart, type OpeningThread } from "./start.ts";
import { agentReport, reportedStatus } from "../domain/recap.ts";
import { loadOrder, saveOrder } from "./order.ts";
import { loadSpinner, saveSpinner } from "./spinner.ts";
import { UserError, WorkstreamService } from "./service.ts";
import type { RetitleBasis } from "../domain/titles.ts";
import { boundedJson, TraceStore } from "./trace.ts";
import { AgentRecaps } from "./recap.ts";
import { WaitingWatchdog } from "./waitingWatchdog.ts";
import { ChangeFeed } from "./changes.ts";
import {
  ARCHIVE_REFRESH_CHANNEL,
  archiveChannel,
  type StateSlice,
} from "../domain/changes.ts";
import { registerQuestionTool } from "./questions/tool.ts";
import {
  PR_REVIEW_RENDERER_ID,
  type PrReviewCode,
  type PrReviewTarget,
} from "./prReview/contracts.ts";
import { reviewTarget } from "./prReview/target.ts";
import { registerPrReviewTools } from "./prReview/tool.ts";
import {
  reviewDrift,
  type ReviewContext,
} from "./prReview/pending-snapshot.ts";
import { PrReviewSessionStore } from "./prReview/session-store.ts";
import { REVIEW_TRIAGE_RENDERER_ID } from "./reviewTriage/contracts.ts";
import { ReviewTriageSessionStore } from "./reviewTriage/session-store.ts";
import { registerReviewTriageTool } from "./reviewTriage/tool.ts";
import { QuestionStore } from "./questions/store.ts";
import { ASK_USER_QUESTION_RENDERER_ID } from "./questions/contracts.ts";
import { existingPrUrl, registerPrApprovalTool } from "./prApproval/tool.ts";
import { PR_APPROVAL_RENDERER_ID } from "./prApproval/contracts.ts";
import { loadRecapPrefs, saveRecapPrefs } from "./recapPrefs.ts";
import {
  ThreadSnoozes,
  createSnoozeController,
  loadSnoozePrefs,
  publicSnoozes,
  saveSnoozePrefs,
} from "./snooze.ts";
import {
  defaultPreset,
  isSnoozed,
  MAX_SNOOZE_MS,
  presetLabel,
  presetWhen,
} from "../domain/snooze.ts";
import { wakesOnEvents, type WakeEvent } from "../domain/wake.ts";
import { workView } from "../domain/status.ts";
import { SnoozeWaker } from "./snoozeWake.ts";
import { ThreadArrivals } from "./arrivals.ts";
import { resolveAutomationName } from "./automationOrigin.ts";
import { deriveUnseenOrigin } from "../domain/arrival.ts";
import { loadPrefs, savePrefs, seedPrefs } from "./prefs.ts";
import {
  gatewayModel,
  isArrivalEnabled,
  type ModelChoice,
} from "../domain/prefs.ts";
import { costText, type Usage } from "../domain/trace.ts";
import type { UsageStatus } from "../domain/usage.ts";
import { runWorker as completeWithWorker } from "./inference/worker.ts";
import { registerQueueLab } from "./queueLab.ts";
import { PrWatchStore } from "./prWatch/store.ts";
import { prWatchWake, isPrivateWorkstreamsInput } from "./internalDispatch.ts";
import { PrWatchService } from "./prWatch/service.ts";
import { PullRequestStore } from "./pullRequests/store.ts";
import { parsePullRequestUrl } from "../domain/pullRequests.ts";
import {
  PullRequestError,
  PullRequestTracker,
} from "./pullRequests/tracker.ts";
import { collectPullRequestDebugSnapshot } from "./pullRequests/debug.ts";
import { registerStreamDeck, type StreamDeck } from "./streamDeck.ts";
import {
  PRESENTATION_SYSTEM_PROMPT,
  presentationRequest,
} from "./inference/presentation/prompt.ts";
import { PROVIDER, THINKING } from "./inference/gateway.ts";
import { isEnhancedResponseDocument } from "../domain/postTurn/document.ts";
import { pullRequestSummary } from "../domain/postTurn/message.ts";
import { buildPullRequestTriggerModules } from "../domain/postTurn/pullRequestTrigger.ts";
import type { TrackedPullRequest } from "../domain/pullRequests.ts";
import {
  PRESENTATION_HOST_TIMEOUT_MS,
  PRESENTATION_LIMITS,
} from "../domain/postTurn/limits.ts";
import { PresentationStore } from "./postTurn/store.ts";
import { registerEnhancedResponseImageRoute } from "./postTurn/images.ts";
import { PlanOutcomes } from "./postTurn/planOutcomes.ts";
import { ThreadAgentResponses } from "./postTurn/threadAgent.ts";
import { responseMode } from "../domain/postTurn/prefs.ts";
import { PostTurnPresenter, type Compose } from "./postTurn/presenter.ts";
import { SpendCapError, SpendGuard } from "./spendGuard.ts";
import {
  UsageLedger,
  promptHash,
  threadTurnUsage,
  type UsageGate,
} from "./usage.ts";
import { UsageMonitor } from "./usageMonitor.ts";
import { buildUsageReport, type UsageReportDeps } from "./usageReport.ts";
import {
  loadPresentationPrefs,
  savePresentationPrefs,
} from "./postTurn/prefs.ts";
import { TODOS_DISABLED_MESSAGE } from "../domain/todos.ts";
import { TodoError, TodoStore } from "./todos/store.ts";

export { rpcContract } from "./contract.ts";

const RECONCILE_EVERY_MS = 60_000;
const RECONCILE_DEBOUNCE_MS = 1_500;

const pullRequestRowsSchema = z.record(
  z.string(),
  z.discriminatedUnion("outcome", [
    z.object({
      outcome: z.literal("available"),
      pullRequest: z.object({ attention: z.string() }),
    }),
    z.object({ outcome: z.literal("absent") }),
    z.object({ outcome: z.literal("unavailable") }),
  ]),
);

export default async function plugin(bb: BbPluginApi) {
  registerQueueLab(bb);
  const db = openDatabase(bb);
  seedPrefs(db);
  let lastViewedAt: Record<string, number> = JSON.parse(
    getMeta(db, "last-viewed-at") ?? "{}",
  );
  let currentViewingThreadId: string | null = null;
  const saveViews = () =>
    setMeta(db, "last-viewed-at", JSON.stringify(lastViewedAt));
  const arrivals = new ThreadArrivals(db);
  const journal = new Journal(db);
  // Set once everything Up Next reads from exists; it reads again on changes.
  let streamDeck: StreamDeck | null = null;
  const changes = new ChangeFeed((signal) => {
    bb.realtime.publish("changed", signal);
    streamDeck?.changed();
  });
  bb.onDispose(() => changes.dispose());
  const notify = changes.notify;
  const SNOOZES = { slices: ["snoozes"], threadIds: [] } as const;
  const ORDER = { slices: ["order"], threadIds: [] } as const;
  const TODOS = { slices: ["todos"], threadIds: [] } as const;
  const todoStore = new TodoStore(db, {
    now: Date.now,
    onChange: () => notify(TODOS),
  });
  const snoozes = new ThreadSnoozes(db);
  const service = new WorkstreamService(
    () => bb.sdk,
    db,
    journal,
    notify,
    Date.now,
    () => loadPrefs(db).threads.autoTitle,
    () => triggerOrganizer(10),
  );
  const markUnread = async (threadIds: readonly string[]) => {
    for (const threadId of threadIds)
      await bb.sdk.threads
        .markUnread({ threadId })
        .catch((error: unknown) =>
          bb.log.warn(`Marking ${threadId} unread failed: ${String(error)}`),
        );
  };
  const resolveThreadTitle = (id: string): string | null =>
    service.threads().find((t) => t.id === id)?.title ??
    analyzer.get(id)?.title ??
    null;
  const attemptedAutomationLookups = new Set<string>();
  const enrichAutomationOrigin = (
    threadId: string,
    projectId: string | null | undefined,
  ) => {
    if (attemptedAutomationLookups.has(threadId)) return;
    attemptedAutomationLookups.add(threadId);
    void resolveAutomationName(bb.sdk, { threadId, projectId })
      .then((name) => {
        if (!name) return;
        if (
          arrivals.enrichUnseenOrigin(threadId, { kind: "automation", name })
        ) {
          notify({ slices: ["arrivals"], threadIds: [threadId] });
        }
      })
      .catch(() => {});
  };
  const enrichUnseenOriginFromEvents = (threadId: string) => {
    void bb.sdk.threads.events
      .list({
        threadId,
        types: ["client/turn/requested"],
        order: "asc",
        limit: "4",
      })
      .then((events) => {
        const senderId = senderOfStart(events);
        if (!senderId) return;
        const origin = deriveUnseenOrigin({
          senderThreadId: senderId,
          resolveThreadTitle,
        });
        if (arrivals.enrichUnseenOrigin(threadId, origin)) {
          notify({ slices: ["arrivals"], threadIds: [threadId] });
        }
      })
      .catch(() => {});
  };
  /** Ends snoozes a wake event ended; the threads return marked unread. */
  const wakeOnEvent = async (
    set: { id: string; at: number }[],
    event: WakeEvent,
  ) => {
    const before = snoozes.all();
    const woke = snoozes.clearSet(set);
    if (!woke.length) return;
    bb.log.info(`Woke ${woke.length} snoozed thread(s): ${event}`);
    const now = Date.now();
    const arrivalChanged: string[] = [];
    if (isArrivalEnabled(currentPrefs(), "unsnoozed")) {
      for (const id of woke) {
        const prior = before[id];
        if (prior && arrivals.recordUnsnoozed(id, prior, "event", now)) {
          arrivalChanged.push(id);
        }
      }
    }
    notify(SNOOZES);
    if (arrivalChanged.length) {
      notify({ slices: ["arrivals"], threadIds: arrivalChanged });
    }
    await markUnread(woke);
  };
  // Set below, once analysis and recaps exist.
  let waker: SnoozeWaker | null = null;
  const checkWakeEvents = () =>
    waker
      ?.check()
      .catch((error: unknown) =>
        bb.log.warn(`Checking snooze wake events failed: ${String(error)}`),
      );
  /**
   * Drops snoozes that ended, against the reconciler's fresh thread list,
   * then checks wake events. A thread whose wake time came returns marked
   * unread.
   */
  const sweepSnoozes = async () => {
    // Before the first reconcile there's no inventory to judge against, and
    // every snooze would look like one on a thread that's gone.
    if (service.reconciledAt() === null) return;
    const now = Date.now();
    const before = snoozes.all();
    const { ended, timed } = snoozes.sweep(service.threads(), now);
    if (ended.length) {
      const arrivalChanged: string[] = [];
      if (isArrivalEnabled(currentPrefs(), "unsnoozed")) {
        for (const id of timed) {
          const prior = before[id];
          if (prior && arrivals.recordUnsnoozed(id, prior, "timer", now)) {
            arrivalChanged.push(id);
          }
        }
      }
      notify(SNOOZES);
      if (arrivalChanged.length) {
        notify({ slices: ["arrivals"], threadIds: arrivalChanged });
      }
      await markUnread(timed);
    }
    await checkWakeEvents();
  };
  /** Whether any snooze waits on wake events, so turn ends are worth a look. */
  const awaitingEvents = () => Object.values(snoozes.all()).some(wakesOnEvents);
  const snoozeControl = createSnoozeController({
    db,
    snoozes,
    getThread: (threadId) => bb.sdk.threads.get({ threadId }).catch(() => null),
    notify: () => notify(SNOOZES),
    checkWakeEvents: () => {
      void checkWakeEvents();
    },
    markUnread,
    now: Date.now,
  });

  // Set once the organizer exists; earlier triggers have nothing to start.
  let organizer: Organizer | null = null;
  const triggerOrganizer = (debounceMs = 50, inventorySince?: number) => {
    organizer?.trigger(debounceMs, inventorySince);
  };

  const currentPrefs = () => loadPrefs(db);
  const hostRpc = bb.hosts.experimental_client({ contract: hostContract });
  const analysisHost = async (): Promise<string> => {
    const connected = (await bb.sdk.hosts.list()).filter(
      (host) => host.status === "connected",
    );
    const { hostId } = currentPrefs().advanced;
    const host = hostId.trim()
      ? connected.find((h) => h.id === hostId.trim())
      : connected.length === 1
        ? connected[0]
        : undefined;
    if (!host)
      throw new Error(
        "No analysis machine: set Workstreams' Analysis machine to a connected machine with Pi and AI Gateway.",
      );
    return host.id;
  };
  /**
   * Picks a connected, active machine to run `gh` on for new-thread GitHub
   * context lookups, without ever waking a suspended machine.
   */
  const githubContextHost = async (
    preferredHostId?: string | null,
  ): Promise<string | null> => {
    const active = (await bb.sdk.hosts.list()).filter(
      (host) =>
        host.status === "connected" && host.lifecycle.phase === "active",
    );
    const configured = currentPrefs().advanced.hostId.trim();
    if (configured) {
      const match = active.find((host) => host.id === configured);
      if (match) return match.id;
    }
    if (preferredHostId) {
      const match = active.find((host) => host.id === preferredHostId);
      if (match) return match.id;
    }
    if (active.length === 1) return active[0]!.id;
    const persistent = active.filter((host) => host.type === "persistent");
    if (persistent.length === 1) return persistent[0]!.id;
    return null;
  };
  const githubCommitCache = new Map<
    string,
    { commit: CommitMetadata | null; expiresAt: number }
  >();
  const GITHUB_COMMIT_CACHE_TTL_MS = 10 * 60_000;
  const GITHUB_COMMIT_CACHE_MAX = 100;

  const githubContext = new GitHubContextFetcher({
    host: githubContextHost,
    read: async (hostId, request, signal) =>
      (
        await hostRpc.call("readGitHubContext", request, {
          hostId,
          timeoutMs: 12_000,
          signal,
        })
      ).results,
    log: (message) => bb.log.warn(message),
  });
  bb.onDispose(() => githubContext.dispose());
  const completeWorker = async (
    prompt: string,
    choice: ModelChoice,
    signal?: AbortSignal,
    context?: { threadId?: string },
  ) => {
    let projectId: string | undefined;
    let environmentId: string | undefined;
    if (context?.threadId) {
      const subject = await bb.sdk.threads.get({
        threadId: context.threadId,
        signal,
      });
      projectId = subject.projectId;
      environmentId = subject.environmentId ?? undefined;
    }
    if (!projectId) {
      const workerProjectId = currentPrefs().advanced.workerProjectId;
      const projects = await bb.sdk.projects.list();
      projectId =
        (workerProjectId &&
        projects.some((project) => project.id === workerProjectId)
          ? workerProjectId
          : undefined) ?? projects[0]?.id;
    }
    if (!projectId)
      throw new Error("No project is available for a Workstreams worker.");
    return completeWithWorker(
      bb.sdk,
      prompt,
      choice,
      projectId,
      environmentId,
      signal,
    );
  };
  const traces = new TraceStore(db);
  // Every attempt that may spend provider money asks the guard first and
  // reports to the ledger after, through this one gate.
  const usageLedger = new UsageLedger(db);
  usageLedger.prune({ force: true });
  const spendGuard = new SpendGuard({
    db,
    ledger: usageLedger,
    prefs: () => currentPrefs().usage,
    onChange: (state) => bb.realtime.publish("usage", { state }),
    log: (message) => bb.log.warn(message),
  });
  bb.onDispose(() => spendGuard.dispose());
  const usageMonitor = new UsageMonitor({
    ledger: usageLedger,
    prefs: () => currentPrefs().usage,
  });
  const usageGate: UsageGate = {
    admit: (source) => spendGuard.admit(source),
    record: (entry) => {
      try {
        usageLedger.record(entry);
        usageLedger.prune();
        spendGuard.observe();
      } catch (error) {
        bb.log.warn(`Usage not recorded: ${String(error)}`);
      }
    },
  };
  const inference = new Inference({
    complete: async (prompt, choice, signal, maxTokens, context) => {
      const direct = gatewayModel(choice);
      if (direct !== null)
        return hostRpc.call(
          "complete",
          {
            prompt,
            model: direct,
            ...(maxTokens ? { maxTokens } : {}),
            ...(context?.outputSchema
              ? { outputSchema: context.outputSchema }
              : {}),
            ...(choice.reasoningLevel
              ? { reasoningLevel: choice.reasoningLevel }
              : {}),
            ...(choice.serviceTier ? { serviceTier: choice.serviceTier } : {}),
          },
          { hostId: await analysisHost(), timeoutMs: 95_000, signal },
        );
      return completeWorker(prompt, choice, signal, context);
    },
    traces,
    record: async () => currentPrefs().advanced.debugRecord,
    usage: usageGate,
    log: (message) => bb.log.warn(message),
  });
  // Retention also applies while recording is off and nothing new arrives.
  traces.prune({ force: true });
  /**
   * Gives a thread its settled title, when the retitle policy and the
   * `autoTitle` preference allow it (`service.retitle`), and records the
   * outcome on the call's trace.
   */
  const applyTitle = async (
    threadId: string,
    goal: string,
    revision: number,
    traceId: string | null | undefined,
    basis: RetitleBasis,
  ): Promise<void> => {
    try {
      const { entry, skipped } = await service.retitle(
        threadId,
        goal,
        revision,
        basis,
      );
      if (entry) inference.link(traceId, { kind: "entry", ref: entry.id });
      inference.annotate(traceId, {
        title: entry ? "applied" : `not applied: ${skipped}`,
      });
    } catch (error) {
      bb.log.warn(`Retitling ${threadId} failed: ${String(error)}`);
    }
  };
  const workstreamStore = new WorkstreamStore(db, {
    visibleThreads: () =>
      service.reconciledAt() !== null
        ? new Set(
            buildForest(service.threads())
              .threads.map((node) => node.thread)
              .filter((thread) => !thread.isHidden && !thread.isArchived)
              .map((thread) => thread.id),
          )
        : null,
    onPrefsChanged: (prefs) => bb.realtime.publish("prefs", { prefs }),
  });
  workstreamStore.reconcilePrefs();
  /** What the `usage` RPC and `bb workstreams usage` build their report from. */
  const usageReportDeps: UsageReportDeps = {
    ledger: usageLedger,
    guard: spendGuard,
    monitor: usageMonitor,
    workstreamOfThread: () => {
      const workstreams = workstreamStore.list();
      return (threadId) => {
        const { workstreamId } = workstreamStore.assignment(threadId);
        return workstreamId
          ? {
              key: workstreamId,
              label: workstreamPath(workstreamId, workstreams),
            }
          : null;
      };
    },
  };
  const workstreamColors = new WorkstreamColors(db);
  const unanimousProjectsOf = (workstreams: readonly Workstream[]) =>
    unanimousThreadProjects(
      workstreams,
      buildForest(service.threads()).threads.map(({ thread }) => ({
        workstreamId: workstreamStore.assignment(thread.id).workstreamId,
        projectId: thread.projectId ?? null,
      })),
    );
  const treeWithColors = () => {
    const tree = workstreamStore.state();
    return {
      ...tree,
      colors: workstreamColors.snapshot(tree.workstreams, tree.groups),
      unanimousProjects: unanimousProjectsOf(tree.workstreams),
    };
  };
  const workstreamMigration = new WorkstreamMigration({
    db,
    workstreamStore,
    journal,
  });
  const projectName = async (projectId: string): Promise<string | null> =>
    (await bb.sdk.projects.list()).find((p) => p.id === projectId)?.name ??
    null;
  const pluginVersion = (() => {
    try {
      const pkgPath = resolve(
        dirname(fileURLToPath(import.meta.url)),
        "../../package.json",
      );
      const parsed = JSON.parse(readFileSync(pkgPath, "utf8")) as {
        version?: unknown;
      };
      return typeof parsed.version === "string" ? parsed.version : "unknown";
    } catch {
      return "unknown";
    }
  })();

  type ListedProject = Awaited<ReturnType<typeof bb.sdk.projects.list>>[number];

  const isWorkstreamsPluginProject = (project: ListedProject): boolean => {
    if (project.name.trim().toLowerCase() === "bb-plugin-workstreams")
      return true;
    const sources = (
      project as { sources?: readonly { path?: string }[] | undefined }
    ).sources;
    return (
      sources?.some((source) =>
        /(?:^|[\\/])bb-plugin-workstreams(?:[\\/]main)?$/i.test(
          source.path?.trim() ?? "",
        ),
      ) ?? false
    );
  };

  /**
   * The project a debug thread starts in: the one chosen for debug threads,
   * else `bb-plugin-workstreams` when BB knows it, else the worker project,
   * else the only project there is.
   * The thread's agent reads the prompts and code the brief asks about, so a
   * project holding that source is the point of the setting.
   */
  const resolveDebugProject = async (): Promise<ListedProject> => {
    const projects = await bb.sdk.projects.list();
    const prefs = currentPrefs();
    const debugProjectId = prefs.advanced.debugProjectId.trim();
    if (debugProjectId) {
      const chosen = projects.find((project) => project.id === debugProjectId);
      if (chosen) return chosen;
    } else {
      const pluginProject = projects.find(isWorkstreamsPluginProject);
      if (pluginProject) return pluginProject;
    }
    const workerProjectId = prefs.advanced.workerProjectId.trim();
    if (workerProjectId) {
      const worker = projects.find((project) => project.id === workerProjectId);
      if (worker) return worker;
    }
    if (projects.length === 1 && projects[0]) return projects[0];
    throw new UserError(
      debugProjectId
        ? "That project isn't one BB knows. Choose another debug threads project in Settings → Workstreams → Advanced."
        : "Choose a debug threads project in Settings → Workstreams → Advanced, so a debug thread knows where to start.",
    );
  };

  /**
   * The leaf workstream a debug or feedback thread starts in: the explicit
   * setting, else a leaf workstream associated with the debug project, else a
   * leaf workstream named "Workstreams Plugin" or "Workstreams". Returns null
   * when the configured workstream, the project's linked workstream, or a
   * matching named workstream is a group so normal start classification picks
   * the right child workstream instead of falling through to unrelated leaves.
   */
  const resolveDebugWorkstream = (projectId: string): Workstream | null => {
    const all = workstreamStore.list();
    const configured = currentPrefs().advanced.debugWorkstreamId.trim();
    if (configured) {
      const explicit = all.find((ws) => ws.id === configured);
      if (explicit) return takesThreads(explicit.id, all) ? explicit : null;
    }
    const byProject = all.filter((ws) => ws.projectId === projectId);
    if (byProject.length > 0) {
      const projectLeaves = byProject.filter((ws) => takesThreads(ws.id, all));
      if (projectLeaves.length === 1 && projectLeaves[0]) {
        return projectLeaves[0];
      }
      if (projectLeaves.length > 1) {
        const matching = projectLeaves.find((ws) =>
          /workstreams/i.test(ws.name),
        );
        if (matching) return matching;
        return projectLeaves[0] ?? null;
      }
      return null;
    }
    const byName =
      all.find((ws) => /^workstreams\s+plugin$/i.test(ws.name.trim())) ??
      all.find((ws) => /^workstreams$/i.test(ws.name.trim()));
    return byName && takesThreads(byName.id, all) ? byName : null;
  };

  const sectionIdForWorkstream = (workstreamId: string): string | null => {
    for (const [sectionId, boundId] of workstreamStore.sectionBindings()) {
      if (boundId === workstreamId) return sectionId;
    }
    return null;
  };

  const spawnDebugThread = async (options: {
    project: ListedProject;
    title: string;
    prompt?: string;
    input?: Parameters<typeof bb.sdk.threads.spawn>[0]["input"];
    worktree?: boolean;
    workstream?: Workstream | null;
  }): Promise<string> => {
    usageGate.admit("debug-thread");
    const started = Date.now();
    let threadId: string | null = null;
    try {
      const sources = (
        options.project as {
          sources?: readonly { hostId?: string; isDefault?: boolean }[];
        }
      ).sources;
      const defaultSource =
        sources?.find((source) => source.isDefault) ?? sources?.[0];
      const environment: Parameters<
        typeof bb.sdk.threads.spawn
      >[0]["environment"] =
        options.worktree && defaultSource?.hostId
          ? {
              type: "host",
              hostId: defaultSource.hostId,
              workspace: {
                type: "managed-worktree",
                baseBranch: { kind: "default" },
              },
            }
          : { type: "project-default" };
      const sectionId = options.workstream
        ? sectionIdForWorkstream(options.workstream.id)
        : null;
      const spawnBase = {
        projectId: options.project.id,
        environment,
        title: options.title,
        ...(sectionId ? { sectionId } : {}),
      };
      const thread = await bb.sdk.threads.spawn(
        options.input !== undefined
          ? { ...spawnBase, input: options.input }
          : { ...spawnBase, prompt: options.prompt ?? "" },
      );
      threadId = thread.id;
      if (options.workstream) {
        workstreamStore.assign(threadId, options.workstream.id, {
          provenance: "manual",
        });
        triggerOrganizer(0);
        notify();
      }
      return threadId;
    } finally {
      usageGate.record(
        threadTurnUsage({
          at: started,
          source: "debug-thread",
          threadId,
          status: threadId === null ? "failed" : "ok",
          durationMs: Date.now() - started,
        }),
      );
    }
  };
  /**
   * A workstream one of the analyses chose, applied under the source priority;
   * the organizer then lists the thread under it.
   */
  const applyWorkstream = (
    threadId: string,
    answer: Parameters<WorkstreamStore["applyAnalysis"]>[1],
    basis: string | null,
    traceId: string | null,
  ) => {
    try {
      const revision = workstreamStore.revision();
      const changed = workstreamStore.applyAnalysis(threadId, answer, basis);
      inference.annotate(traceId, {
        workstream: changed
          ? "applied"
          : "not applied: the thread keeps its workstream",
      });
      if (changed || workstreamStore.revision() !== revision) {
        notify({ slices: ["tree"], threadIds: [threadId] });
        triggerOrganizer();
      }
    } catch (error) {
      bb.log.warn(
        `Moving ${threadId} to its workstream failed: ${String(error)}`,
      );
    }
  };
  const workstreamChoice = new WorkstreamChoice({
    sdk: () => bb.sdk,
    db,
    inference,
    model: async () => currentPrefs().analysis.model,
    workstreamStore,
    project: projectName,
    // Only a new request re-places a thread: workstream edits and model changes
    // leave settled workstreams alone.
    basisOf: (requests, project) => workstreamBasis({ requests, project }),
    log: (message) => bb.log.warn(message),
  });
  /**
   * Where a thread is listed, for naming it beside that: the workstream of the
   * thread at the top of its tree, as a path, and its parent's title when it is
   * a child.
   */
  const listingOf = (thread: {
    id: string;
    parentThreadId?: string | null;
  }): ThreadListing => {
    const byId = new Map(service.threads().map((t) => [t.id, t]));
    const parentId =
      thread.parentThreadId ?? byId.get(thread.id)?.parentThreadId ?? null;
    let topThread = thread.id;
    const seen = new Set([thread.id]);
    for (
      let at = parentId;
      at && !seen.has(at);
      at = byId.get(at)?.parentThreadId ?? null
    ) {
      seen.add(at);
      topThread = at;
    }
    const workstreamId = workstreamStore.assignment(topThread).workstreamId;
    const parent = parentId ? byId.get(parentId) : undefined;
    return {
      workstream: workstreamId
        ? workstreamPath(workstreamId, workstreamStore.list())
        : null,
      parent: parent ? displayTitle(parent) : null,
    };
  };
  const childrenOf = (threadId: string): string[] =>
    service
      .threads()
      .filter(
        (t) => t.parentThreadId === threadId && !t.isArchived && !t.isHidden,
      )
      .slice(0, 12)
      .map((t) => {
        const prs = (pullRequests?.forThread(t.id) ?? [])
          .slice(0, 3)
          .map((pr) => `${pr.repository}#${pr.number}`);
        const title = displayTitle(t);
        return prs.length > 0 ? `${title} (${prs.join(", ")})` : title;
      });
  const toKnownPullRequest = (pr: TrackedPullRequest) => ({
    url: pr.url,
    repository: pr.repository,
    number: pr.number,
    title: pr.title,
    state: (pr.status === "merged"
      ? "MERGED"
      : pr.status === "closed"
        ? "CLOSED"
        : "OPEN") as "OPEN" | "CLOSED" | "MERGED",
  });
  const fetchThreadGitHubContext = async (
    text: string,
    thread: { environmentId?: string | null },
    signal?: AbortSignal,
  ) => {
    const preferredHostId = thread.environmentId
      ? await bb.sdk.environments
          .get({ environmentId: thread.environmentId })
          .then((env) => env?.hostId ?? null)
          .catch(() => null)
      : null;
    return githubContext.fetchForText(text, {
      hostId: preferredHostId,
      signal,
    });
  };
  // Set below; the analyzer reads recaps, archives, and pending cards only once events start.
  let recaps: AgentRecaps;
  let archives: RecapArchive;
  let hasPendingCard = (_threadId: string) => false;
  let embeddings: ThreadEmbeddingService | null = null;
  const analyzer = new Analyzer({
    sdk: () => bb.sdk,
    db,
    model: async () => currentPrefs().analysis.model,
    inference,
    report: (threadId) => {
      const recap = recaps.get(threadId)?.recap;
      return recap
        ? {
            report: agentReport(recap),
            status: reportedStatus(recap),
            links:
              recap.state === "complete"
                ? recap.links.map((link) => link.location)
                : [],
          }
        : null;
    },
    workstreams: {
      workstreams: () => workstreamStore.list(),
      assignment: (threadId) => workstreamStore.assignment(threadId),
      project: projectName,
      apply: (threadId, answer, basis, traceId) =>
        applyWorkstream(threadId, answer, basis, traceId),
    },
    workstreamChoice,
    listing: listingOf,
    childThreads: childrenOf,
    linkedPullRequests: (threadId) =>
      (pullRequests?.forThread(threadId) ?? []).map(toKnownPullRequest),
    knownPullRequests: () =>
      (pullRequests?.list() ?? []).map(toKnownPullRequest),
    githubContext: (text, thread) => fetchThreadGitHubContext(text, thread),
    trackPullRequests: (threadId, urls) =>
      linkNamedPullRequests(threadId, urls, "prompt"),
    suggestNextEnabled: () => loadRecapPrefs(db).required,
    hasPendingCard: (threadId) => hasPendingCard(threadId),
    onChange: (threadId) => {
      notify({ slices: ["analysis"], threadIds: [threadId] });
      archives.onCompletionChange(threadId, { includeSelf: true });
    },
    onResult: (threadId, result) => {
      // A finished analysis can change whether the thread counts as done,
      // and settle how a snoozed thread's turn ended.
      triggerOrganizer();
      if (awaitingEvents()) void checkWakeEvents();
      if (result.title)
        void applyTitle(
          threadId,
          result.title,
          result.revision,
          result.traceId,
          "analysis",
        );
      embeddings?.onAnalysis(threadId);
    },
    log: (message) => bb.log.warn(message),
    info: (message) => bb.log.info(message),
  });
  const starts = new ThreadStart({
    sdk: () => bb.sdk,
    inference,
    model: async () => currentPrefs().analysis.model,
    titles: () => currentPrefs().threads.autoTitle,
    analyzed: (threadId) => analyzer.get(threadId) !== undefined,
    title: (threadId, title, revision, traceId) =>
      applyTitle(threadId, title, revision, traceId, "opening"),
    listing: listingOf,
    question: (thread, request) => workstreamChoice.question(thread, [request]),
    unsettled: (threadId) =>
      workstreamStore.assignment(threadId).provenance !== "manual" &&
      !workstreamStore.basis(threadId),
    applyWorkstream: (threadId, answer, basis, traceId) =>
      applyWorkstream(threadId, answer, basis, traceId),
    githubContext: (request, thread, signal) =>
      fetchThreadGitHubContext(request, thread, signal),
    linkedPullRequests: (threadId) =>
      new Set((pullRequests?.forThread(threadId) ?? []).map((pr) => pr.url)),
    knownPullRequests: () =>
      (pullRequests?.list() ?? []).map(toKnownPullRequest),
    trackPullRequests: (threadId, urls) =>
      linkNamedPullRequests(threadId, urls, "prompt"),
    log: (message) => bb.log.warn(message),
  });
  bb.onDispose(() => starts.dispose());
  bb.onDispose(() => analyzer.dispose());
  const upNextSignals = new UpNextSignalsRunner({
    sdk: () => bb.sdk,
    db,
    classify: async ({ model, state, questions, signal }) =>
      hostRpc.call(
        "classifySystemOne",
        { model, state, questions },
        { hostId: await analysisHost(), timeoutMs: 20_000, signal },
      ),
    usage: usageGate,
    traces,
    record: async () => currentPrefs().advanced.debugRecord,
    enabled: () => currentPrefs().upNext.protectWaiting,
    analysis: (threadId) => analyzer.get(threadId),
    workstream: (threadId) => {
      const id = workstreamStore.assignment(threadId).workstreamId;
      return id ? workstreamPath(id, workstreamStore.list()) : null;
    },
    report: (threadId) => {
      const recap = recaps.get(threadId)?.recap;
      return recap
        ? { report: agentReport(recap), state: reportedStatus(recap).state }
        : null;
    },
    pullRequests: (threadId) =>
      (pullRequests?.forThread(threadId) ?? []).map((pr) => {
        const link = pr.links.find((entry) => entry.threadId === threadId);
        const viewer = pr.viewerLogin?.toLowerCase() ?? null;
        const viewerRequested =
          viewer !== null &&
          pr.reviewRequests.some((login) => login.toLowerCase() === viewer);
        const approvedByOther = pr.reviews.some(
          (review) =>
            review.state === "APPROVED" &&
            (viewer === null || review.author?.toLowerCase() !== viewer),
        );
        return {
          repository: pr.repository,
          number: pr.number,
          role: link?.role ?? null,
          status: pr.status,
          reviewDecision: pr.reviewDecision,
          viewerRequested,
          approvedByOther,
          additions: pr.additions,
          deletions: pr.deletions,
          changedFiles: pr.changedFiles,
        };
      }),
    onChange: (threadId) => {
      notify({ slices: ["upNextSignals"], threadIds: [threadId] });
    },
    log: (message) => bb.log.warn(message),
  });
  bb.onDispose(() => upNextSignals.dispose());
  embeddings = new ThreadEmbeddingService({
    sdk: () => bb.sdk,
    db,
    embed: async ({ model, inputs, dimensions, signal }) =>
      hostRpc.call(
        "embed",
        { model, inputs: [...inputs], dimensions },
        {
          hostId: await analysisHost(),
          timeoutMs: 35_000,
          signal,
        },
      ),
    usage: usageGate,
    activeThreads: () => service.threads(),
    onChange: (threadIds) => {
      bb.realtime.publish("similarThreads", {
        ...(threadIds ? { threadIds: [...threadIds] } : {}),
      });
    },
    log: (message) => bb.log.warn(message),
  });
  bb.onDispose(() => embeddings.dispose());
  const reviewSessions = new PrReviewSessionStore(db, (channel, value) =>
    bb.realtime.publish(channel, value),
  );
  const triageSessions = new ReviewTriageSessionStore(db, (channel, value) =>
    bb.realtime.publish(channel, value),
  );
  const questions = new QuestionStore(
    db,
    bb,
    (threadId) => notify({ slices: ["questions"], threadIds: [threadId] }),
    reviewSessions,
    (threadId, turnId) => {
      recaps?.onQuestionOpened(threadId, turnId);
    },
    triageSessions,
  );
  hasPendingCard = (threadId) =>
    questions.pendingThreadIds().includes(threadId) ||
    reviewSessions.getActive(threadId) !== null ||
    triageSessions.getActive(threadId) !== null;
  void questions.reconcilePending();
  let pullRequests: PullRequestTracker | null = null;
  /**
   * What the server learned about threads that link pull requests: false once
   * archived, true once unarchived. A thread it knows nothing about counts as
   * active, so pull requests are read until it learns otherwise.
   */
  const threadActivity = new Map<string, boolean>();
  /** The machine a thread's environment runs on, or null when it has none. */
  const threadHostId = async (threadId: string): Promise<string | null> => {
    const thread = await bb.sdk.threads.get({ threadId }).catch(() => null);
    if (!thread) return null;
    threadActivity.set(threadId, thread.archivedAt === null);
    if (!thread.environmentId) return null;
    const environment = await bb.sdk.environments
      .get({ environmentId: thread.environmentId })
      .catch(() => null);
    return environment?.hostId ?? null;
  };
  /**
   * Links the pull requests a person's prompt or an update card names to the
   * thread, best effort: it never delays or fails what named them, a pull
   * request the thread already links is not read again, and one its machine
   * cannot read is skipped quietly.
   */
  const linkNamedPullRequests = (
    threadId: string,
    urls: readonly string[],
    source: "prompt" | "approval",
  ): void => {
    const tracker = pullRequests;
    if (!tracker || urls.length === 0) return;
    const linked = new Set(tracker.forThread(threadId).map((pr) => pr.url));
    const targets = urls.flatMap((url) => {
      const parsed = parsePullRequestUrl(url);
      return parsed.ok && !linked.has(parsed.target.url) ? [parsed.target] : [];
    });
    if (targets.length === 0) return;
    void (async () => {
      const hostId = await threadHostId(threadId);
      if (!hostId) return;
      for (const target of targets)
        await tracker
          .track({
            target,
            threadId,
            hostId,
            source,
            allowCachedFallback: false,
          })
          .catch(() => undefined);
    })().catch(() => undefined);
  };
  const waitingWatchdog = new WaitingWatchdog({
    sdk: () => bb.sdk,
    inference,
    model: async () => currentPrefs().analysis.model,
    pullRequests: () =>
      pullRequests ?? {
        list: () => [],
        refresh: async () => null,
      },
    log: (message) => bb.log.warn(message),
  });
  let presentationPrefs = loadPresentationPrefs(db);
  const author = () => responseMode(presentationPrefs);
  const threadResponses = new ThreadAgentResponses(
    () => author() === "thread",
    db,
  );
  recaps = new AgentRecaps({
    feedback: (threadId, recap) => threadResponses.feedback(threadId, recap),
    bb,
    db,
    prefs: () => loadRecapPrefs(db),
    usage: usageGate,
    watchdog: waitingWatchdog,
    pullRequests: () => pullRequests?.list() ?? [],
    onWaitingCancelled: (threadId) => watches.cancelForThread(threadId),
    onRecap: (threadId, turnId) => {
      void questions.onRecap(threadId, turnId);
    },
    onChange: (threadId) => {
      notify({ slices: ["recaps"], threadIds: [threadId] });
      archives.onCompletionChange(threadId);
      // A reported or cleared recap can change whether the thread is done.
      triggerOrganizer(200);
      if (awaitingEvents()) void checkWakeEvents();
    },
  });
  recaps.register();
  bb.onDispose(() => recaps.dispose());
  // Waiting checks a spend cap held back go out once calls resume.
  bb.onDispose(spendGuard.onLift(() => recaps.sendDeferred()));
  waker = new SnoozeWaker({
    db,
    snoozes,
    prefs: () => loadSnoozePrefs(db),
    threads: () => service.threads(),
    inventoryAt: () => service.reconciledAt(),
    workOf: (threadIds) => {
      const analyzed = analyzer.forThreads(threadIds);
      const reported = recaps.forThreads(threadIds);
      return (thread) => {
        const work = workView(thread, analyzed[thread.id], reported[thread.id]);
        return work.kind === "current" ? work.analysis.state : null;
      };
    },
    pullRequest: async (environmentId) => {
      try {
        const rows = await bb.sdk.plugins.callRpc({
          pluginId: "bb--github-pr-status",
          method: "pullRequests",
          input: { keys: [environmentId] },
          outputSchema: pullRequestRowsSchema,
        });
        const row = rows[environmentId];
        if (row?.outcome === "available") return row.pullRequest.attention;
        return row?.outcome === "absent" ? null : undefined;
      } catch {
        return undefined;
      }
    },
    wake: wakeOnEvent,
    now: Date.now,
  });
  archives = new RecapArchive({
    sdk: () => bb.sdk,
    recaps,
    analyzer,
    parentOf: (threadId) =>
      service.threads().find((t) => t.id === threadId)?.parentThreadId ?? null,
    recapEnabled: () => loadRecapPrefs(db).required,
    hasPendingCard: (threadId) => hasPendingCard(threadId),
    onEligibilityChange: (threadId) =>
      bb.realtime.publish(archiveChannel(threadId), {}),
  });
  bb.onDispose(() => archives.dispose());
  const readPullRequestsOnHost = async (
    hostId: string,
    request: { hostname: string; urls: string[] },
    timeoutMs: number,
    signal?: AbortSignal,
  ) =>
    (
      await hostRpc.call("readPullRequests", request, {
        hostId,
        timeoutMs,
        signal,
      })
    ).results;
  const pullRequestStore = new PullRequestStore(db);
  const prWatchStore = new PrWatchStore(db);
  let watchSummaries = prWatchStore.activeSummaries();
  /** The thread's machine when it is connected and active, with its checkout path if it has one. */
  const activeMachine = async (threadId: string) => {
    const thread = await bb.sdk.threads.get({ threadId });
    if (!thread.environmentId) return null;
    const env = await bb.sdk.environments.get({
      environmentId: thread.environmentId,
    });
    if (!env.hostId) return null;
    const machine = await bb.sdk.hosts.get({ hostId: env.hostId });
    return machine.status === "connected" &&
      machine.lifecycle.phase === "active"
      ? { hostId: env.hostId, path: env.path || null }
      : null;
  };
  const activeCheckout = async (threadId: string) => {
    const machine = await activeMachine(threadId);
    return machine?.path
      ? { hostId: machine.hostId, path: machine.path }
      : null;
  };
  registerQuestionTool(bb, questions);
  registerPrApprovalTool(
    bb,
    questions,
    async (pr, threadId, signal) => {
      const repoLower = pr.repository.toLowerCase();
      const targetUrl = existingPrUrl(pr);
      // 1. Fast path: already tracked in Workstreams' local PR store.
      const cached = pullRequestStore
        .all()
        .find(
          ({ item }) =>
            (targetUrl && item.url === targetUrl) ||
            (pr.number !== undefined &&
              item.repository.toLowerCase() === repoLower &&
              item.number === pr.number),
        );
      if (cached) {
        return {
          title: cached.item.title,
          body: cached.item.body,
          draft: cached.item.status === "draft",
        };
      }
      if (!targetUrl) return null;
      // 2. Bounded live read on an active machine so updates still show a real
      //    diff even when the PR wasn't tracked yet; never wakes a machine.
      let hostname = "github.com";
      try {
        hostname = new URL(targetUrl).hostname;
      } catch {
        return null;
      }
      let preferredHostId: string | null = null;
      try {
        const thread = await bb.sdk.threads.get({ threadId });
        if (thread.environmentId) {
          const environment = await bb.sdk.environments.get({
            environmentId: thread.environmentId,
          });
          preferredHostId = environment.hostId ?? null;
        }
      } catch {
        /* Fall back to any active configured host. */
      }
      const hostId = await githubContextHost(preferredHostId);
      if (!hostId) return null;
      const results = await readPullRequestsOnHost(
        hostId,
        { hostname, urls: [targetUrl] },
        3_500,
        signal,
      );
      const first = results[0];
      if (first?.outcome !== "found") return null;
      return {
        title: first.pullRequest.title,
        body: first.pullRequest.body,
        draft: first.pullRequest.isDraft,
      };
    },
    async (pr, threadId, signal) => {
      const environment = await activeCheckout(threadId);
      if (!environment) return null;
      const response = await hostRpc.call(
        "readBranchEvidence",
        {
          workspacePath: environment.path,
          base: pr.base,
          head: pr.head,
        },
        { hostId: environment.hostId, timeoutMs: 10_000, signal },
      );
      return response.evidence;
    },
    (threadId, urls) => linkNamedPullRequests(threadId, urls, "approval"),
  );
  const cachedReview = (pr: PrReviewTarget) =>
    pullRequestStore.findByUrl(reviewTarget(pr).url)?.item;
  /**
   * Reads a pull request's head and the reviewer's reviews on GitHub with the
   * gh login of the thread's machine; no checkout is needed. Without a
   * connected machine or a reachable GitHub, only the tracked head is known.
   */
  const readThreadReviewContext = async (
    pr: PrReviewTarget,
    threadId: string,
    signal?: AbortSignal,
  ): Promise<ReviewContext> => {
    try {
      const machine = await activeMachine(threadId);
      if (machine) {
        const live = await hostRpc.call(
          "readReviewContext",
          {
            repository: pr.repository,
            number: pr.number,
            ...(pr.url ? { url: pr.url } : {}),
          },
          { hostId: machine.hostId, timeoutMs: 5000, signal },
        );
        return { ...live, headSource: "github" };
      }
    } catch {
      /* Use the tracked head when GitHub is unavailable. */
    }
    return {
      currentHeadSha: cachedReview(pr)?.headRefOid || undefined,
      headSource: "cache",
    };
  };
  const readPrReviewCodeFromMachine = async (
    env: { hostId: string; path: string },
    input: {
      path: string;
      headSha: string;
      baseSha?: string;
      number: number;
      line?: number;
      side?: "LEFT" | "RIGHT";
      currentHeadSha?: string | null;
    },
    signal?: AbortSignal,
  ): Promise<PrReviewCode> =>
    hostRpc.call(
      "readPrReviewCode",
      { workspacePath: env.path, ...input },
      { hostId: env.hostId, timeoutMs: 12_000, signal },
    );
  const readThreadReviewCode = async (
    pr: PrReviewTarget,
    threadId: string,
    path: string,
    signal?: AbortSignal,
  ): Promise<PrReviewCode | null> => {
    try {
      const env = await activeCheckout(threadId);
      if (!env) return null;
      return await readPrReviewCodeFromMachine(
        env,
        {
          path,
          headSha: pr.headSha,
          ...(pr.baseSha ? { baseSha: pr.baseSha } : {}),
          number: pr.number,
        },
        signal,
      );
    } catch {
      return null;
    }
  };
  const readReviewTriageCodeFromMachine = async (
    env: { hostId: string; path: string },
    input: {
      path: string;
      line?: number;
      side?: "LEFT" | "RIGHT";
      headSha?: string;
      baseSha?: string;
      number?: number;
    },
    signal?: AbortSignal,
  ): Promise<PrReviewCode> =>
    hostRpc.call(
      "readReviewTriageCode",
      { workspacePath: env.path, ...input },
      { hostId: env.hostId, timeoutMs: 12_000, signal },
    );
  registerPrReviewTools({
    bb,
    store: questions,
    sessionStore: reviewSessions,
    lookupContext: readThreadReviewContext,
    lookupCode: readThreadReviewCode,
  });
  registerReviewTriageTool({
    bb,
    store: questions,
    sessionStore: triageSessions,
  });
  const presentations = new PresentationStore(db);
  registerEnhancedResponseImageRoute(bb, presentations);
  /**
   * Runs the bounded presentation loop on the analysis machine. While a spend
   * cap pauses calls the response gets no document and nothing is sent. A
   * composition that reached a model leaves one usage row for all its
   * requests; one the machine turned away first (no key) spent nothing and
   * leaves none.
   */
  const composePresentation: Compose = async ({
    threadId,
    response,
    title,
    goal,
    digest,
    recentRequests,
    priorEnhancedResponses,
    pullRequests: threadPullRequests,
    workstream,
    workspaceRoot,
    userPrompt,
    isFirstTurn,
    hasSlackTrigger,
    hasPullRequestTrigger,
    interactiveForm,
    recap,
    prefs,
    signal,
  }) => {
    const model = gatewayModel(prefs.model);
    if (model === null)
      return {
        kind: "failed",
        reason: "Enhanced responses need an AI Gateway model.",
      };
    try {
      usageGate.admit("presentation");
    } catch (error) {
      if (error instanceof SpendCapError)
        return { kind: "failed", reason: error.message };
      throw error;
    }
    const started = Date.now();
    // Until the machine answers, nothing says what the composition used: it
    // counts as one request with no reported tokens or cost.
    let spent: {
      status: UsageStatus;
      calls: number;
      usage: Usage | null;
    } | null = { status: "failed", calls: 1, usage: null };
    let traceId: string | null = null;
    const recordPresentationTrace = (fields: {
      status: "ok" | "invalid" | "failed";
      result?: {
        kind: "document" | "none" | "failed";
        document?: unknown;
        reason: string | null;
        modelCalls: number;
        usage: Usage;
        attempts?: readonly {
          call: number;
          durationMs: number;
          stopReason: string | null;
          usage: Usage;
          response: string;
          issue: string | null;
          validationIssues?: readonly { path: string; message: string }[];
        }[];
      };
      error?: string | null;
    }): string | null => {
      if (!currentPrefs().advanced.debugRecord || signal.aborted) return null;
      try {
        const attempts = fields.result?.attempts ?? [];
        const lastAttempt = attempts.at(-1) ?? null;
        const doc = fields.result?.document;
        const callsSuffix =
          (fields.result?.modelCalls ?? 0) > 1
            ? ` · ${fields.result!.modelCalls} calls`
            : "";
        let summary: string | null = null;
        if (fields.result?.kind === "document" && doc) {
          if (
            isEnhancedResponseDocument(
              doc as Parameters<typeof isEnhancedResponseDocument>[0],
            )
          ) {
            const mods = (doc as { modules: unknown[] }).modules.length;
            summary = `enhanced response · ${mods} ${mods === 1 ? "module" : "modules"}${callsSuffix}`;
          } else if (typeof doc === "object" && doc !== null && "plan" in doc) {
            const steps = (doc as { plan?: { steps?: unknown[] } }).plan?.steps
              ?.length;
            summary = `plan${steps ? ` · ${steps} ${steps === 1 ? "step" : "steps"}` : ""}${callsSuffix}`;
          } else {
            summary = `document${callsSuffix}`;
          }
        } else if (fields.result?.kind === "none") {
          summary = `none${callsSuffix}`;
        } else {
          summary = fields.error ?? fields.result?.reason ?? "failed";
        }
        const sharedInput = {
          title,
          goal: goal ?? null,
          digest: digest ?? null,
          ...(recentRequests?.length
            ? { recentRequests: [...recentRequests] }
            : {}),
          ...(priorEnhancedResponses?.length
            ? { priorEnhancedResponses: [...priorEnhancedResponses] }
            : {}),
          ...(threadPullRequests?.length
            ? { pullRequests: [...threadPullRequests] }
            : {}),
          workstream,
          workspaceRoot: workspaceRoot ?? null,
          userPrompt: userPrompt ?? null,
          ...(isFirstTurn ? { isFirstTurn: true } : {}),
          ...(hasSlackTrigger ? { hasSlackTrigger: true } : {}),
          ...(hasPullRequestTrigger ? { hasPullRequestTrigger: true } : {}),
          ...(interactiveForm ? { interactiveForm } : {}),
          recap: recap ?? null,
        };
        return traces.add(
          {
            at: started,
            kind: "presentation",
            status: fields.status,
            label: title || "Enhanced response",
            model,
            modelChoice: prefs.model,
            durationMs: Date.now() - started,
            replayOf: null,
            provider: PROVIDER,
            thinking: THINKING,
            system: PRESENTATION_SYSTEM_PROMPT,
            prompt: presentationRequest({ response, ...sharedInput }),
            input: boundedJson({
              ...sharedInput,
              responseChars: response.length,
            }),
            response: lastAttempt?.response ?? null,
            reasoning: null,
            stopReason: lastAttempt?.stopReason ?? null,
            usage: fields.result?.usage ?? null,
            parsed: doc === undefined ? null : boundedJson(doc),
            summary,
            outcome: boundedJson({
              kind: fields.result?.kind ?? "failed",
              reason: fields.result?.reason ?? fields.error ?? null,
              modelCalls: fields.result?.modelCalls ?? 0,
              responseChars: response.length,
              documentChars:
                doc === undefined ? null : JSON.stringify(doc).length,
              attempts,
            }),
            error:
              fields.status === "ok"
                ? null
                : (fields.error ?? fields.result?.reason ?? null),
          },
          [{ kind: "thread", ref: threadId }],
        );
      } catch (traceError) {
        bb.log.warn(
          `Presentation trace not recorded: ${traceError instanceof Error ? traceError.message : String(traceError)}`,
        );
        return null;
      }
    };
    try {
      const result = await hostRpc.call(
        "present",
        {
          model,
          response,
          title,
          goal: goal ?? null,
          digest: digest ?? null,
          ...(recentRequests?.length
            ? { recentRequests: [...recentRequests] }
            : {}),
          ...(priorEnhancedResponses?.length
            ? { priorEnhancedResponses: [...priorEnhancedResponses] }
            : {}),
          ...(threadPullRequests?.length
            ? { pullRequests: [...threadPullRequests] }
            : {}),
          workstream,
          workspaceRoot: workspaceRoot ?? null,
          userPrompt: userPrompt ?? null,
          ...(isFirstTurn ? { isFirstTurn: true } : {}),
          ...(hasSlackTrigger ? { hasSlackTrigger: true } : {}),
          ...(hasPullRequestTrigger ? { hasPullRequestTrigger: true } : {}),
          ...(interactiveForm ? { interactiveForm } : {}),
          recap: recap ?? null,
        },
        {
          hostId: await analysisHost(),
          timeoutMs: PRESENTATION_HOST_TIMEOUT_MS,
          signal,
        },
      );
      spent =
        result.modelCalls === 0
          ? null
          : {
              // An answer that arrives after the caller stopped waiting is
              // not used, so its row is `aborted` and keeps what the machine
              // reported. Otherwise, choosing to add no document is an
              // answer, like a document.
              status: signal.aborted
                ? "aborted"
                : result.kind !== "failed"
                  ? "ok"
                  : result.invalid
                    ? "invalid"
                    : "failed",
              calls: result.modelCalls,
              usage: result.usage,
            };
      if (result.modelCalls > 0) {
        traceId = recordPresentationTrace({
          status:
            result.kind !== "failed"
              ? "ok"
              : result.invalid
                ? "invalid"
                : "failed",
          result,
        });
      }
      bb.log.info(
        `Enhanced response composition: ${result.kind}, ${result.modelCalls} model calls, ${costText(result.usage.cost)}`,
      );
      return result.kind === "document"
        ? { kind: "document", document: result.document, traceId }
        : {
            kind: result.kind,
            reason: result.reason ?? "No reason given.",
            traceId,
          };
    } catch (error) {
      if (signal.aborted) spent = { status: "aborted", calls: 1, usage: null };
      else {
        traceId = recordPresentationTrace({
          status: "failed",
          error: error instanceof Error ? error.message : String(error),
        });
        if (traceId && error instanceof Error) {
          try {
            (error as Error & { traceId?: string }).traceId = traceId;
          } catch {
            // Frozen error; leave without traceId.
          }
        }
      }
      throw error;
    } finally {
      if (spent)
        usageGate.record({
          at: started,
          source: "presentation",
          path: "presentation",
          model,
          threadId,
          traceId,
          status: spent.status,
          calls: spent.calls,
          inputTokens: spent.usage?.input ?? null,
          outputTokens: spent.usage?.output ?? null,
          cost: spent.usage?.cost ?? null,
          promptHash: promptHash(response),
          promptChars: response.length,
          durationMs: Date.now() - started,
          replay: false,
        });
    }
  };
  const documentWorkstream = (threadId: string) => {
    const { workstreamId } = workstreamStore.assignment(threadId);
    if (!workstreamId) return null;
    const workstreams = workstreamStore.list();
    if (!workstreams.some((w) => w.id === workstreamId)) return null;
    const colors = workstreamColors.snapshot(
      workstreams,
      Object.fromEntries(workstreamStore.sectionBindings()),
    );
    return {
      name: workstreamPath(workstreamId, workstreams),
      color: colors[workstreamId] ?? null,
    };
  };
  const presenter = new PostTurnPresenter({
    sdk: () => bb.sdk,
    store: presentations,
    prefs: () => loadPresentationPrefs(db),
    compose: composePresentation,
    title: (threadId) => {
      const thread = service.threads().find((t) => t.id === threadId);
      return thread ? displayTitle(thread) : "";
    },
    goal: (threadId) => analyzer.get(threadId)?.goal ?? null,
    digest: (threadId) => analyzer.get(threadId)?.digest ?? null,
    pullRequests: (threadId) =>
      (pullRequests?.forThread(threadId) ?? []).map((pr) => {
        const link = pr.links.find((l) => l.threadId === threadId);
        const summary = pullRequestSummary(
          pr.body,
          PRESENTATION_LIMITS.pullRequestSummaryChars,
        );
        const cached = githubContext.peek(pr.url);
        const files = cached?.files?.slice(
          0,
          PRESENTATION_LIMITS.pullRequestFiles,
        );
        return {
          url: pr.url,
          ref: `${pr.repository}#${pr.number}`,
          title: pr.title,
          ...(summary ? { summary } : {}),
          status: pr.status,
          ...(pr.isDraft !== undefined ? { draft: pr.isDraft } : {}),
          ...(link?.role ? { role: link.role } : {}),
          ...(pr.author ? { author: pr.author } : {}),
          ...(pr.baseRefName ? { baseBranch: pr.baseRefName } : {}),
          ...(pr.headRefName ? { headBranch: pr.headRefName } : {}),
          ...(pr.additions > 0 || pr.deletions > 0 || pr.changedFiles > 0
            ? {
                additions: pr.additions,
                deletions: pr.deletions,
                changedFiles: pr.changedFiles,
              }
            : {}),
          ...(files?.length ? { files } : {}),
        };
      }),
    resolvePullRequestTriggers: async (threadId, refs, signal) => {
      const thread = service.threads().find((t) => t.id === threadId);
      const preferredHostId = thread?.environmentId
        ? await bb.sdk.environments
            .get({ environmentId: thread.environmentId })
            .then((env) => env?.hostId ?? null)
            .catch(() => null)
        : null;
      const items = await githubContext.fetchForText(
        refs.map((ref) => ref.url).join(" "),
        { hostId: preferredHostId, signal },
      );
      const tracked = refs
        .map((ref) => pullRequests?.forUrl(ref.url) ?? null)
        .filter((pr): pr is TrackedPullRequest => pr !== null);
      return buildPullRequestTriggerModules(refs, {
        githubContext: items,
        trackedPullRequests: tracked,
      });
    },
    workstream: documentWorkstream,
    workspaceRoot: (threadId) => workstreamChoice.checkoutOf(threadId),
    recap: (threadId) => recaps.get(threadId)?.recap ?? null,
    interactiveForm: (threadId, turnId) => questions.forTurn(threadId, turnId),
    changed: (threadId) => {
      bb.realtime.publish("presentations", { threadId });
      notify({ slices: ["recaps"], threadIds: [threadId] });
    },
    statusChanged: (threadId) => {
      bb.realtime.publish("presentations", { threadId });
    },
    log: bb.log,
  });
  bb.onDispose(() => presenter.dispose());
  const planOutcomes = new PlanOutcomes({
    sdk: () => bb.sdk,
    store: presentations,
    enabled: () => loadPresentationPrefs(db).enabled,
    changed: (threadId) => bb.realtime.publish("presentations", { threadId }),
  });

  const categories: Categories = new Categories({
    db,
    collections: () => {
      const workstreams = workstreamStore.list();
      const analysis = analyzer.all();
      const snoozed = snoozes.all();
      const now = Date.now();
      const topThreads = buildForest(service.threads())
        .threads.map((node) => node.thread)
        .filter(
          (thread) =>
            !thread.isHidden &&
            !thread.isArchived &&
            !isSnoozed(snoozed[thread.id], now),
        );
      const assignments = workstreamStore.assignmentsOf(
        topThreads.map((thread) => thread.id),
      );
      return workstreams
        .filter(
          (workstream) =>
            takesThreads(workstream.id, workstreams) &&
            workstreamAncestors(workstream.id, workstreams).length <= 2,
        )
        .map((workstream) => ({
          workstreamId: workstream.id,
          label: workstreamPath(workstream.id, workstreams),
          threads: topThreads
            .filter(
              (thread) =>
                assignments.get(thread.id)?.workstreamId === workstream.id,
            )
            .map((thread) => {
              const goal =
                analysis[thread.id]?.goal?.replace(/\s+/g, " ").trim() ?? "";
              return {
                id: thread.id,
                title: thread.title,
                work: goal,
                workKey: goal,
              };
            }),
        }));
    },
    classify: async (input, signal) => {
      // Asked first, so a paused call gathers no evidence.
      usageGate.admit("categories");
      return (
        await inference.run(
          "categories",
          await categoryEvidence(bb.sdk, input, signal),
          {
            model: currentPrefs().organize.model,
            label: input.label,
            signal,
            links: input.threads.map((thread) => ({
              kind: "thread" as const,
              ref: thread.id,
            })),
          },
        )
      ).value;
    },
    // A cheap check before a whole rearrangement: whether threads that
    // arrived or changed fit the current categories.
    fit: async (input, signal) => {
      usageGate.admit("category-fit");
      return (
        await inference.run(
          "category-fit",
          await categoryEvidence(bb.sdk, input, signal, new Set(input.changed)),
          {
            model: currentPrefs().analysis.model,
            label: input.label,
            signal,
            links: input.changed.map((id) => ({
              kind: "thread" as const,
              ref: id,
            })),
          },
        )
      ).value;
    },
    changed: (workstreamId, reason) => {
      const label = workstreamStore.getById(workstreamId)
        ? workstreamPath(workstreamId, workstreamStore.list())
        : workstreamId;
      const current = categories.generations()[workstreamId];
      const titles = new Map(
        service.threads().map((thread) => [thread.id, thread.title]),
      );
      journal.add({
        action: "categories-updated",
        source: "workstreams",
        rationale: reason,
        threads: [],
        workstreams: [...workstreamStore.sectionBindings()]
          .filter(([, id]) => id === workstreamId)
          .map(([id]) => ({ id, name: label })),
        undo: null,
        detail: `${label}\n${current ? current.categories.map((category) => `${category.name}: ${category.threadIds.map((id) => titles.get(id) ?? id).join(", ")}`).join("\n") : "No active categories"}`,
      });
      notify({ slices: ["tree"] });
    },
    log: (message) => bb.log.warn(message),
  });
  bb.onDispose(() => categories.dispose());
  const organizerInstance = new Organizer({
    sdk: () => bb.sdk,
    db,
    service,
    workstreamStore,
    analyzer,
    reportedRecaps: (ids) => recaps.forThreads(ids, "reported"),
    hasActiveMembers: (sectionId) => hasActiveSectionMembers(bb.sdk, sectionId),
    journal,
    // A pass writes its layout and status; the organization view re-reads its
    // own state for a change that names no threads.
    onChange: () => notify({ slices: ["tree"] }),
    onPass: (rebuild) => {
      void categories
        .reconcile(rebuild)
        .catch((error) =>
          bb.log.warn(`Categorizing collections failed: ${String(error)}`),
        );
      if (rebuild) suggestions.check();
      else suggestions.checkIfChanged();
    },
  });
  organizer = organizerInstance;
  bb.onDispose(() => organizerInstance.dispose());
  const suggestions = new Suggestions({
    db,
    inference,
    workstreamStore,
    journal,
    model: async () => currentPrefs().organize.model,
    enabled: () => currentPrefs().organize.suggestions,
    threads: () =>
      buildForest(service.threads())
        .threads.map((node) => node.thread)
        .filter((thread) => !thread.isHidden && !thread.isArchived),
    threadsReady: () => service.reconciledAt() !== null,
    checkout: (threadId) => workstreamChoice.checkoutOf(threadId),
    coordination: () => workstreamChoice.coordinationWorkspaces(),
    routeArrival: async ({ threadId, workstreamId, proposed }) => {
      const thread = await bb.sdk.threads.get({ threadId });
      const rawRequests = await requestEvidence(bb.sdk, threadId);
      const stored = analyzer.get(threadId);
      const question = await workstreamChoice.question(
        {
          id: thread.id,
          title: stored?.title ?? thread.title ?? null,
          projectId: thread.projectId,
          environmentId: thread.environmentId,
          sourceThreadId: thread.sourceThreadId,
          parentThreadId: thread.parentThreadId,
        },
        rawRequests,
        { force: true, within: workstreamId, digest: stored?.digest ?? null },
      );
      if (!question) return null;
      const key = (name: string) => name.trim().toLowerCase();
      const existingNames = new Set(
        question.input.workstreams
          .filter((w) => w.parentId === workstreamId)
          .map((w) => key(w.name)),
      );
      const synthetic = proposed
        .filter((g) => !existingNames.has(key(g.name)))
        .map((g) => ({
          id: `proposed:${key(g.name)}`,
          name: g.name,
          description: g.description,
          parentId: workstreamId,
          aliases: [],
        }));
      const withProposed = {
        ...question,
        settled: undefined,
        input: {
          ...question.input,
          workstreams: [...question.input.workstreams, ...synthetic],
        },
      };
      const { answer } = await workstreamChoice.ask(threadId, withProposed, {
        label: thread.title ?? threadId,
      });
      const chosen = withProposed.input.workstreams.find(
        (w) => w.id === answer.workstreamId,
      );
      return chosen?.name ?? null;
    },
    // Suggestion views re-read their lists for a change that names no threads.
    onChange: (workstreamsChanged) => {
      notify({
        slices: workstreamsChanged ? ["suggestions", "tree"] : ["suggestions"],
      });
      if (workstreamsChanged) triggerOrganizer(10);
    },
    log: (message) => bb.log.warn(message),
  });
  bb.onDispose(() => suggestions.dispose());
  // A spend pause ended: what it deferred is taken up again. Each of these
  // asks only for what is still due, and the organizer's pass brings the
  // category checks and arrangements with it.
  bb.onDispose(
    spendGuard.onLift(() => {
      analyzer.runDeferred();
      upNextSignals.runDeferred();
      embeddings.runDeferred();
      starts.runDeferred(service.threads());
      suggestions.check();
      triggerOrganizer(0);
    }),
  );
  const repair = new Repair({
    db,
    sdk: () => bb.sdk,
    workstreamStore,
    analyzer,
    onChange: (row) => {
      try {
        journal.add({
          action: "thread-moved",
          source: "you",
          rationale: "Applied a preview of automatic moves",
          threads: [{ id: row.threadId, name: row.title }],
          workstreams: [],
          undo: null,
          detail: `${row.from ?? "No workstream"} → ${row.to ?? "No workstream"}`,
        });
        inference.annotate(row.traceId, {
          workstream: "applied from reviewed preview",
        });
      } finally {
        notify();
        triggerOrganizer();
      }
    },
  });
  const previewer = new ComposerPreview({
    sdk: () => bb.sdk,
    workstreamStore,
    workstreamChoice,
    inference,
    githubContext,
    knownPullRequests: () =>
      (pullRequests?.list() ?? []).map(toKnownPullRequest),
    model: async () => currentPrefs().analysis.model,
  });
  // The workstream the New thread composer showed, for threads a plain Enter
  // creates without the composer's submit data.
  const drafts = new ComposedDrafts();
  const journaledStarts = new Set<string>();
  /**
   * Gives a composed thread the workstream its composer showed: one you picked,
   * the workstream whose ＋ opened the composer, or a settled preview answer
   * from the unified start model. Returns the title applied from a settled
   * preview, if any, so `ThreadStart` skips running a duplicate start call.
   */
  const fileComposedIdentity = async (
    thread: OpeningThread,
    identity: ComposedIdentity,
    request: string,
  ): Promise<string | null> => {
    if (!identity) return null;
    const threadId = thread.id;
    if (identity.provenance === "inherited") {
      const workstreamId = identity.sectionId
        ? workstreamStore.sectionBindings().get(identity.sectionId)
        : identity.workstreamId;
      if (
        workstreamId &&
        workstreamStore.inheritWorkstream(threadId, workstreamId)
      ) {
        notify({ slices: ["tree"], threadIds: [threadId] });
        triggerOrganizer(10);
      } else if (workstreamId)
        workstreamChoice.hintStart(threadId, workstreamId, "workstream");
      return null;
    }
    if (identity.provenance === "manual") {
      const workstream = identity.proposal
        ? workstreamStore.rememberProposal(identity.proposal)
        : identity.workstreamId
          ? workstreamStore.getById(identity.workstreamId)
          : null;
      // A picked workstream merged or deleted since, or one that became a
      // group, leaves the thread to the workstream choice rather than failing.
      if (identity.workstreamId && !workstream) {
        bb.log.warn(`Composed thread ${threadId} names an unknown workstream.`);
        return null;
      }
      try {
        workstreamStore.assign(threadId, workstream?.id ?? null, {
          provenance: "manual",
        });
      } catch (error) {
        bb.log.warn(`Composed thread ${threadId}: ${String(error)}`);
        if (workstream)
          workstreamChoice.hintStart(threadId, workstream.id, "picked");
        return null;
      }
      notify({ slices: ["tree"], threadIds: [threadId] });
      triggerOrganizer(10);
      return null;
    }
    if (identity.provenance !== "automatic") return null;
    const traceId = identity.traceId ?? null;
    if (traceId) inference.link(traceId, { kind: "thread", ref: threadId });
    if (identity.settled) {
      const project = await projectName(thread.projectId);
      const basis = workstreamBasis({ requests: [request], project });
      applyWorkstream(
        threadId,
        {
          workstreamId: identity.workstreamId ?? null,
          proposed: identity.proposal ?? null,
        },
        basis,
        traceId,
      );
      if (identity.trackPullRequests && identity.trackPullRequests.length > 0)
        linkNamedPullRequests(threadId, identity.trackPullRequests, "prompt");
      if (
        identity.title &&
        currentPrefs().threads.autoTitle &&
        thread.title === null
      ) {
        await applyTitle(
          threadId,
          identity.title,
          thread.latestAttentionAt ?? thread.updatedAt,
          traceId,
          "opening",
        );
        return identity.title;
      }
      return null;
    }
    if (identity.workstreamId || identity.proposal)
      applyWorkstream(
        threadId,
        {
          workstreamId: identity.workstreamId ?? null,
          proposed: identity.proposal ?? null,
        },
        null,
        traceId,
      );
    return null;
  };
  /** The thread a new top-level thread was started from, when it was. */
  const startedFrom = (ctx: {
    thread: { sourceThreadId?: string | null };
    senderThreadId: string | null;
  }): string | null => ctx.thread.sourceThreadId ?? ctx.senderThreadId ?? null;
  // A new top-level thread gets its first workstream here: inherited from the
  // thread or workstream it was started from, the one its composer showed, or
  // the one the start call picks from its first request. The hook itself
  // always proceeds.
  bb.experimental_hooks.on("message.dispatch", async (ctx) => {
    const ours = ctx.experimental_submission?.pluginId === bb.pluginId;
    const privateInput = isPrivateWorkstreamsInput(ctx);
    if (
      ctx.initiator === "user" &&
      ctx.senderThreadId === null &&
      !ours &&
      !privateInput
    ) {
      watches.onUserMessage(ctx.thread.id);
    }
    // A wake queued behind a running turn reaches the agent later; the user
    // may have taken the thread elsewhere by then.
    const wake = prWatchWake(ctx, bb.pluginId);
    if (wake !== null && !watches.wakeWanted(wake.id, ctx.thread.id, wake.seq))
      return {
        action: "reject",
        message:
          "Pull request watch wake cancelled because the conversation changed.",
      };
    const waitingCheck = await recaps.onDispatch(ctx);
    if (waitingCheck) return waitingCheck;
    if (privateInput || wake !== null) return { action: "proceed" };
    await questions.onDispatch(ctx);
    // Sending a snoozed thread a message means you're back on it.
    if (
      ctx.initiator === "user" &&
      ctx.senderThreadId === null &&
      ctx.queuedMessages.length === 0 &&
      snoozes.clear(ctx.thread.id)
    )
      notify(SNOOZES);
    // A thread's first message has an origin; follow-ups, steers, and retries
    // don't. Queued re-attempts of a first message still count.
    const fresh =
      ctx.origin !== null &&
      ctx.attempt === "start-turn" &&
      Date.now() - ctx.thread.createdAt < 10 * 60_000;
    if (!fresh) {
      // A newer request needs the turn's end, with its complete context.
      const substantive =
        isSubstantiveRequest(ctx.input.text) &&
        (
          await withoutSubagentDeliveries(bb.sdk, ctx.thread.id, [
            ctx.input.text,
          ])
        ).length > 0;
      if (substantive) starts.cancel(ctx.thread.id);
      return { action: "proceed" };
    }
    const data = ours
      ? (ctx.experimental_submission!.data as {
          identity?: ComposedIdentity;
          draftKey?: unknown;
        } | null)
      : null;
    // Started by a person in BB's New thread view.
    const composed =
      ctx.origin === "app" &&
      ctx.initiator === "user" &&
      ctx.senderThreadId === null &&
      !ctx.parentThreadId;
    let identity: ComposedIdentity | undefined;
    if (ours) {
      drafts.consume(ctx.input.text);
      identity = data?.identity;
    } else if (composed) {
      const draft = drafts.claim(ctx.thread.id, ctx.input.text);
      identity = draft?.identity;
    }
    // Passes re-run on drains, restarts and retries; journal a start once.
    const journal = composed && !journaledStarts.has(ctx.thread.id);
    if (journal) {
      journaledStarts.add(ctx.thread.id);
      if (journaledStarts.size > 200)
        journaledStarts.delete(journaledStarts.values().next().value!);
    }
    const from = ctx.parentThreadId ? null : startedFrom(ctx);
    setTimeout(() => {
      void (async () => {
        try {
          if (journal)
            service.recordCreated(ctx.thread.id, null, "you", {
              title: ctx.thread.title || "New thread",
              rationale: "Started from New thread",
            });
          else
            service.seeThread(ctx.thread.id, null, ctx.parentThreadId ?? null);
          let appliedTitle: string | null = null;
          // Hidden threads (workflow and subagent workers) are never listed,
          // so they get no workstream and cost no model call.
          if (!ctx.parentThreadId && ctx.thread.visibility !== "hidden") {
            if (from && workstreamStore.inherit(ctx.thread.id, from))
              notify({ slices: ["tree"], threadIds: [ctx.thread.id] });
            else if (from) {
              const source = workstreamStore.assignment(from).workstreamId;
              if (source)
                workstreamChoice.hintStart(ctx.thread.id, source, "thread");
            }
            if (identity)
              appliedTitle = await fileComposedIdentity(
                ctx.thread,
                identity,
                ctx.input.text,
              );
          }
          const startCtx =
            appliedTitle && ctx.thread.title === null
              ? { ...ctx, thread: { ...ctx.thread, title: appliedTitle } }
              : ctx;
          void starts.onFirstRequest(startCtx);
          triggerOrganizer(10);
        } catch (error: unknown) {
          bb.log.warn(`Filing a new thread failed: ${String(error)}`);
        }
      })();
    }, 0);
    return { action: "proceed" };
  });
  let timer: ReturnType<typeof setTimeout> | null = null;
  const reconcileSoon = (delay = RECONCILE_DEBOUNCE_MS) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      const since = organizer?.revision();
      const reconcileStarted = Date.now();
      service
        .reconcile()
        .then(() => {
          analyzer.catchUp(service.threads());
          upNextSignals.catchUp(service.threads());
          embeddings.scheduleBackfill();
          starts.sweep(service.threads());
          presenter.resumePending(service.threads(), {
            reconciledAt: reconcileStarted,
          });
          const arrivalChanged = arrivals.reconcileInventory(
            service.threads(),
            lastViewedAt,
            resolveThreadTitle,
          );
          if (arrivalChanged.length) {
            notify({ slices: ["arrivals"], threadIds: arrivalChanged });
          }
          for (const thread of service.threads()) {
            const current = arrivals.get(thread.id);
            if (
              current?.kind === "unseen" &&
              current.origin.kind === "automation" &&
              !current.origin.name
            ) {
              enrichAutomationOrigin(thread.id, thread.projectId);
            }
          }
          void sweepSnoozes();
          triggerOrganizer(50, since);
        })
        .catch((error: unknown) =>
          bb.log.warn(`Reconcile failed: ${String(error)}`),
        );
    }, delay);
  };
  const interval = setInterval(() => {
    reconcileSoon(0);
    traces.prune();
  }, RECONCILE_EVERY_MS);
  bb.onDispose(() => {
    clearInterval(interval);
    if (timer) clearTimeout(timer);
  });
  reconcileSoon(0);

  for (const event of [
    "thread.created",
    "thread.archived",
    "thread.unarchived",
    "thread.deleted",
  ] as const)
    bb.events.on(event, ({ thread }) => {
      archives.onThread(thread, {
        removed: event === "thread.archived" || event === "thread.deleted",
      });
      // Hidden threads are never seen, organized, or in the client snapshot,
      // and subagent runs create and archive them constantly.
      if (thread.visibility === "hidden") return;
      if (event === "thread.archived") {
        service.archived(thread.id);
        presenter.cancelPending(thread.id);
      }
      // The thread joins or leaves the seen threads that scope these slices.
      notify({
        slices: ["analysis", "recaps", "tree"],
        threadIds: [thread.id],
      });
      reconcileSoon();
      triggerOrganizer();
    });
  bb.events.on("thread.created", ({ thread }) => {
    if (thread.visibility === "hidden" || thread.archivedAt !== null) return;
    service.seeThread(
      thread.id,
      thread.sectionId ?? null,
      thread.parentThreadId ?? null,
      thread.title ?? thread.titleFallback ?? undefined,
      true,
    );
    const createdMeta = thread as typeof thread & {
      originKind?: string | null;
      originPluginId?: string | null;
    };
    if (
      arrivals.onThreadCreated(
        {
          id: thread.id,
          createdAt: thread.createdAt,
          latestAttentionAt: thread.latestAttentionAt ?? null,
          lastReadAt: thread.lastReadAt ?? null,
          originKind: createdMeta.originKind ?? null,
          originPluginId: createdMeta.originPluginId ?? null,
          parentThreadId: thread.parentThreadId ?? null,
          sourceThreadId: thread.sourceThreadId ?? null,
        },
        { resolveThreadTitle },
      )
    ) {
      notify({ slices: ["arrivals"], threadIds: [thread.id] });
      if (createdMeta.originPluginId === "automations") {
        enrichAutomationOrigin(thread.id, thread.projectId);
      } else if (
        !createdMeta.originPluginId &&
        !createdMeta.originKind &&
        !thread.parentThreadId &&
        !thread.sourceThreadId
      ) {
        enrichUnseenOriginFromEvents(thread.id);
      }
    }
    // A fork starts with the workstream of the thread it was forked from, even
    // before it is sent a message.
    if (
      !thread.parentThreadId &&
      thread.sourceThreadId &&
      workstreamStore.inherit(thread.id, thread.sourceThreadId)
    ) {
      notify({ slices: ["tree"], threadIds: [thread.id] });
      triggerOrganizer();
    }
  });
  bb.events.on("thread.archived", ({ thread }) => {
    threadResponses.configure(thread.id, false);
    recaps.onArchived(thread.id);
    if (thread.pinnedAt !== null)
      void bb.sdk.threads
        .unpin({ threadId: thread.id })
        .catch((error: unknown) =>
          bb.log.warn(`Unpinning archived thread failed: ${String(error)}`),
        );
    if (snoozes.clear(thread.id)) notify(SNOOZES);
    if (arrivals.forget(thread.id)) {
      notify({ slices: ["arrivals"], threadIds: [thread.id] });
    }
    attemptedAutomationLookups.delete(thread.id);
  });
  bb.events.on("interaction.pending", ({ thread, interaction }) => {
    archives.onThread(thread, {
      includeSelf: true,
      silent: thread.visibility === "hidden",
    });
    void waker
      ?.onInteraction({
        id: thread.id,
        parentThreadId: thread.parentThreadId ?? null,
      })
      .catch((error: unknown) =>
        bb.log.warn(`Waking on a question failed: ${String(error)}`),
      );
    if (
      interaction.origin?.kind === "plugin" &&
      interaction.origin.pluginId === bb.pluginId &&
      (interaction.origin.rendererId === ASK_USER_QUESTION_RENDERER_ID ||
        interaction.origin.rendererId === PR_APPROVAL_RENDERER_ID ||
        interaction.origin.rendererId === PR_REVIEW_RENDERER_ID ||
        interaction.origin.rendererId === REVIEW_TRIAGE_RENDERER_ID)
    ) {
      const durableId =
        interaction.payload.kind === "plugin" &&
        interaction.payload.data !== null &&
        typeof interaction.payload.data === "object" &&
        !Array.isArray(interaction.payload.data) &&
        typeof interaction.payload.data.durableId === "string"
          ? interaction.payload.data.durableId
          : undefined;
      questions.attach(thread.id, interaction.id, {
        id: durableId,
        turnId: interaction.turnId ?? null,
      });
    }
  });
  bb.events.on("thread.deleted", ({ thread }) => {
    snoozes.clear(thread.id);
    analyzer.forget(thread.id);
    upNextSignals.forget(thread.id);
    if (Object.hasOwn(lastViewedAt, thread.id)) {
      lastViewedAt = { ...lastViewedAt };
      delete lastViewedAt[thread.id];
      saveViews();
      notify({ slices: ["lastViewedAt"], threadIds: [thread.id] });
    }
    if (arrivals.forget(thread.id)) {
      notify({ slices: ["arrivals"], threadIds: [thread.id] });
    }
    embeddings.forget(thread.id);
    starts.forget(thread.id);
    workstreamChoice.forget(thread.id);
    threadResponses.configure(thread.id, false);
    recaps.forget(thread.id);
    questions.forget(thread.id);
    reviewSessions.deleteByThread(thread.id);
    triageSessions.deleteByThread(thread.id);
    service.forget(thread.id);
    workstreamStore.forget(thread.id);
    presenter.forget(thread.id);
  });
  bb.events.on("thread.failed", ({ thread }) => {
    archives.onThread(thread, {
      includeSelf: true,
      silent: thread.visibility === "hidden",
    });
    waker?.onFailed(thread.id);
    if (thread.visibility !== "hidden")
      void recaps
        .onFailed(thread.id)
        .catch((error: unknown) =>
          bb.log.warn(`Ending a failed turn's wait failed: ${String(error)}`),
        );
    if (awaitingEvents()) reconcileSoon();
  });
  /**
   * Whether a thread's status can change a pass: only the organizer's top-level
   * threads count, and a thread whose parent is hidden or archived is one.
   */
  const organizedThread = (thread: {
    visibility: string;
    parentThreadId?: string | null;
  }) =>
    thread.visibility !== "hidden" &&
    (!thread.parentThreadId ||
      !service.threads().some((t) => t.id === thread.parentThreadId));
  bb.events.on("thread.idle", ({ thread, lastAssistantText }) => {
    archives.onThread(thread, {
      includeSelf: true,
      silent: thread.visibility === "hidden",
    });
    waker?.onIdle(thread);
    if (awaitingEvents()) reconcileSoon();
    if (thread.visibility === "hidden") return;
    const arrivalPrefs = currentPrefs();
    const recordStale = isArrivalEnabled(arrivalPrefs, "stale-active");
    if (
      (arrivals.get(thread.id)?.kind === "unseen" || recordStale) &&
      arrivals.onThreadActivity(thread.id, {
        now: thread.latestAttentionAt ?? Date.now(),
        lastViewedAt: lastViewedAt[thread.id],
        lastReadAt: thread.lastReadAt ?? null,
        isCurrentlyViewing: currentViewingThreadId === thread.id,
        staleMs: arrivalPrefs.arrivals.staleHours * 60 * 60_000,
      })
    ) {
      notify({ slices: ["arrivals"], threadIds: [thread.id] });
    }
    analyzer.onIdle(thread, lastAssistantText);
    upNextSignals.onIdle(thread, lastAssistantText);
    if (!threadResponses.finish(thread.id))
      presenter.onIdle(thread, lastAssistantText);
    if (organizedThread(thread)) triggerOrganizer(200);
    return recaps.onIdle(thread.id);
  });
  bb.events.on("thread.active", ({ thread }) => {
    archives.onThread(thread, {
      includeSelf: true,
      silent: thread.visibility === "hidden",
    });
    void planOutcomes.onActive(thread.id);
    void questions.onActive(thread.id);
    waker?.onActive(thread.id);
    analyzer.onActive(thread.id);
    upNextSignals.onActive(thread.id);
    if (organizedThread(thread)) triggerOrganizer(200);
    // Covers a thread whose first request this run didn't see dispatched.
    void starts.onRunning(thread);
  });

  const userFacing = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      if (error instanceof UserError)
        throw new Error(error.message, { cause: error });
      throw error;
    }
  };

  // One routing preview per composer draft: a newer request aborts the one
  // before it, except an identical one, which shares the in-flight result —
  // several composer views can show the same draft and ask together.
  const previews = new Map<
    string,
    {
      prompt: string;
      pickedProjectId: string | null | undefined;
      controller: AbortController;
      result: Promise<Preview>;
    }
  >();
  const cancelPreview = (draftKey: string) => {
    const running = previews.get(draftKey);
    previews.delete(draftKey);
    running?.controller.abort(new UserError("Canceled: the draft changed."));
    return running !== undefined;
  };

  /**
   * Hands a thread's workstream back to Workstreams ("Automatic") and settles it
   * now with the turn-end call.
   */
  const chooseAutomatically = async (input: {
    threadId: string;
  }): Promise<{ assignment: WorkstreamAssignment }> => {
    // Settling it takes a model call, so a pause refuses the handover whole
    // and the workstream stays the one you chose. A pause that begins after
    // this check refuses the run below instead, which then settles the
    // workstream when the pause lifts (see `Analyzer.run`).
    usageGate.admit("turn-end");
    await service.reconcile();
    const rootId = workstreamStore.topThreadOf(input.threadId);
    const current = workstreamStore.assignment(rootId);
    // Whatever it is now becomes Workstreams' own, to settle afresh.
    workstreamStore.assign(rootId, current.workstreamId, {
      provenance: "automatic",
      evidence: null,
    });
    notify();
    await analyzer.analyzeNow(rootId);
    triggerOrganizer();
    return { assignment: workstreamStore.assignment(input.threadId) };
  };

  /** The slices of the client snapshot (`state`), each read on its own. */
  const readSlice = {
    analysis: () => ({ analysis: analyzer.all() }),
    upNextSignals: () => ({ upNextSignals: upNextSignals.all() }),
    lastViewedAt: () => ({ lastViewedAt }),
    arrivals: () => ({ arrivals: arrivals.all() }),
    recaps: () => {
      const visible = recaps.visible();
      const enhancedResponseRecaps: string[] = [];
      if (presentationPrefs.enabled) {
        const keys = presentations.enhancedResponseTurnKeys();
        for (const [threadId, recap] of Object.entries(visible)) {
          if (threadResponses.isLive(threadId, recap)) recap.live = true;
          if (keys.has(`${threadId}:${recap.turnId}`))
            enhancedResponseRecaps.push(recap.id);
        }
      }
      return {
        recaps: visible,
        pullRequestWatches: watchSummaries.map((watch) => ({
          ...watch,
          readError: pullRequests?.get(watch.prId)?.error ?? null,
          pausesStatusCheck: recaps.watchesCover(watch.threadId),
        })),
        dismissedRecaps: recaps.visibleDismissedIds(),
        enhancedResponseRecaps,
      };
    },
    questions: () => ({
      pendingQuestions: questions.pendingThreadIds(),
      pendingQuestionKinds: questions.pendingKinds(),
      pendingQuestionPrompts: questions.pendingPrompts(),
    }),
    order: () => ({ order: loadOrder(db) }),
    snoozes: () => ({
      snoozes: publicSnoozes(snoozes.all()),
      snoozePrefs: loadSnoozePrefs(db),
    }),
    tree: () => {
      const workstreams = workstreamStore.list();
      const groups = Object.fromEntries(workstreamStore.sectionBindings());
      return {
        tree: {
          workstreams,
          groups,
          assignments: workstreamStore.visibleAssignments(),
          revision: workstreamStore.revision(),
          colors: workstreamColors.snapshot(workstreams, groups),
          layout: organizerInstance.layout(),
          categories: categories.generations(),
          unanimousProjects: unanimousProjectsOf(workstreams),
        },
      };
    },
    suggestions: () => ({ pendingSuggestions: suggestions.pendingCount() }),
    todos: () => ({
      todos: currentPrefs().todos.enabled ? todoStore.allForState() : [],
    }),
  } satisfies Record<StateSlice, () => object>;

  pullRequests = new PullRequestTracker({
    store: pullRequestStore,
    now: () => Date.now(),
    onSnapshot: (pr) => {
      void watches.onSnapshot(pr).catch(logWatchError);
    },
    onPullRequestChanged: (before, after) => {
      recaps.onPullRequestChanged(before, after);
      // Watch rows show their pull request's latest read failure.
      if (
        before?.error !== after.error &&
        watchSummaries.some((watch) => watch.prId === after.id)
      )
        notify({ slices: ["recaps"], threadIds: [] });
    },
    onUnlink: (prId, threadId) => {
      for (const watch of watches.list(threadId)) {
        if (watch.prId === prId) watches.cancel(watch.id);
      }
    },
    pollOverrideMs: (pr): number | null => watches.pollOverrideMs(pr),
    // Reading a machine's `gh` must never start the machine: only a connected,
    // active one is asked.
    machine: async (hostId) => {
      try {
        const machine = await bb.sdk.hosts.get({ hostId });
        return machine.status === "connected" &&
          machine.lifecycle.phase === "active"
          ? { ok: true, name: machine.name }
          : {
              ok: false,
              message: `${machine.name} is not connected, so this was not refreshed.`,
            };
      } catch {
        return {
          ok: false,
          message: "The machine that reads this pull request is not available.",
        };
      }
    },
    read: (hostId, request, signal) =>
      readPullRequestsOnHost(hostId, request, 90_000, signal),
    isThreadActive: (threadId) => threadActivity.get(threadId) ?? true,
    changed: () => {
      bb.realtime.publish("pull-requests-changed", {});
      bb.realtime.publish("similarThreads", {});
      streamDeck?.changed();
      // A link added or removed changes which pull requests a Waiting recap
      // waits on, and so whether watches still cover it.
      recaps.onPrWatchesChanged();
      if (watchSummaries.length) notify({ slices: ["recaps"], threadIds: [] });
    },
    log: (message) => bb.log.warn(message),
  });
  const tracker: PullRequestTracker = pullRequests;
  bb.onDispose(() => tracker.dispose());
  // Archiving a thread pauses reading the pull requests only archived threads
  // link; unarchiving reads them at once. A deleted thread's links go. These
  // listen before the startup lookups below, whose older answers never
  // replace what an event said.
  const heardFrom = new Set<string>();
  bb.events.on("thread.archived", ({ thread }) => {
    heardFrom.add(thread.id);
    threadActivity.set(thread.id, false);
    watches.cancelForThread(thread.id);
    tracker.onThreadActivityChanged(thread.id);
  });
  bb.events.on("thread.unarchived", ({ thread }) => {
    heardFrom.add(thread.id);
    threadActivity.set(thread.id, true);
    tracker.onThreadActivityChanged(thread.id);
  });
  bb.events.on("thread.deleted", ({ thread }) => {
    heardFrom.add(thread.id);
    threadActivity.delete(thread.id);
    watches.cancelForThread(thread.id);
    tracker.forgetThread(thread.id);
  });
  // Every linked thread, ended pull requests' included, is looked up once:
  // archived ones pause their pull requests and ones deleted while the plugin
  // was off lose their links. A lookup that fails for another reason leaves
  // the thread counted as active. The first poll waits for this.
  const reconciled = (async () => {
    const ids = tracker.linkedThreadIds();
    for (let i = 0; i < ids.length; i += 10)
      await Promise.all(
        ids.slice(i, i + 10).map(async (threadId) => {
          try {
            const thread = await bb.sdk.threads.get({ threadId });
            if (!heardFrom.has(threadId)) {
              threadActivity.set(threadId, thread.archivedAt === null);
              if (thread.archivedAt !== null) watches.cancelForThread(threadId);
            }
          } catch (error) {
            if (
              !heardFrom.has(threadId) &&
              (error as { status?: unknown } | null)?.status === 404
            ) {
              watches.cancelForThread(threadId);
              tracker.forgetThread(threadId);
            }
          }
        }),
      );
  })().catch((error: unknown) =>
    bb.log.warn(`Reading linked threads failed: ${String(error)}`),
  );

  /** A tracker failure as an error the app shows as written. */
  const trackerFacing = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      if (error instanceof PullRequestError)
        throw new Error(error.message, { cause: error });
      throw error;
    }
  };
  /** The machine that reads a thread's pull requests, or why there is none. */
  const hostOf = async (threadId: string): Promise<string> => {
    const thread = await bb.sdk.threads.get({ threadId }).catch(() => null);
    if (!thread)
      throw new PullRequestError(`Unknown thread: ${threadId}`, "no_thread");
    const hostId = await threadHostId(threadId);
    if (!hostId)
      throw new PullRequestError(
        "This thread has no machine to read GitHub from.",
        "no_machine",
        "Run it from a thread with an environment, or pass --thread for one that has one.",
      );
    return hostId;
  };

  const watches: PrWatchService = new PrWatchService({
    store: prWatchStore,
    isThreadActive: (threadId) => threadActivity.get(threadId) ?? true,
    hasPendingInteraction: (threadId) =>
      questions.pendingThreadIds().includes(threadId),
    onThreadArchived: (event) => {
      const targetLabel = (url: string) => {
        const parsed = parsePullRequestUrl(url);
        return parsed.ok
          ? `${parsed.target.repository}#${parsed.target.number}`
          : url;
      };
      const targets = event.watches.map((watch) => targetLabel(watch.url));
      const rationale =
        event.reason === "merged"
          ? `Archived after ${targets[0] ?? "pull request"} merged`
          : event.reason === "closed"
            ? `Archived after ${targets[0] ?? "pull request"} closed`
            : targets.length === 1
              ? `Archived after pull request watch on ${targets[0]} timed out`
              : `Archived after ${targets.length} pull request watches timed out (${targets.join(", ")})`;
      const threadName =
        event.threadTitle ??
        analyzer.get(event.threadId)?.title ??
        event.threadId;
      const assignment = workstreamStore.assignment(event.threadId);
      const workstreams =
        assignment.workstreamId && assignment.label
          ? [...workstreamStore.sectionBindings()]
              .filter(([, id]) => id === assignment.workstreamId)
              .map(([id]) => ({ id, name: assignment.label! }))
          : [];
      const detail = event.watches
        .map((watch) => `${targetLabel(watch.url)} (${watch.url})`)
        .join("\n");
      journal.add({
        action: "thread-archived",
        source: "workstreams",
        rationale,
        threads: [{ id: event.threadId, name: threadName }],
        workstreams,
        undo: { kind: "unarchive", threadId: event.threadId },
        detail: detail || null,
      });
      notify();
    },
    tracker,
    hostOf,
    bb,
    usage: usageGate,
    now: () => Date.now(),
    onWake: (threadId, summary, at) => {
      arrivals.recordWakeSummary(threadId, summary, at);
    },
    changed: () => {
      watchSummaries = prWatchStore.activeSummaries();
      recaps.onPrWatchesChanged();
      notify({ slices: ["recaps"], threadIds: [] });
    },
    log: (message) => bb.log.warn(message),
  });
  const logWatchError = (error: unknown) =>
    bb.log.warn(`Pull request watch failed: ${String(error)}`);
  const todosEnabled = () => currentPrefs().todos.enabled;
  const assertTodosEnabled = () => {
    if (!todosEnabled()) throw new UserError(TODOS_DISABLED_MESSAGE);
  };
  registerAgentInstructions(
    bb,
    recaps,
    { mode: author, thread: threadResponses },
    watches,
    () => loadPrefs(db).pullRequests.watchByDefault,
    {
      store: todoStore,
      workstreams: workstreamStore,
      enabled: todosEnabled,
    },
  );
  tracker.start(reconciled);
  void reconciled.then(() => watches.start()).catch(logWatchError);
  bb.onDispose(
    spendGuard.onLift(() => {
      void reconciled.then(() => watches.sendDeferred()).catch(logWatchError);
    }),
  );
  bb.onDispose(() => watches.dispose());

  bb.rpc.register(rpcContract, {
    preview: ({ prompt, pickedProjectId, draftKey }) =>
      userFacing(async () => {
        const routed = async (signal?: AbortSignal): Promise<Preview> => {
          const prefs = currentPrefs();
          if (!prefs.newWork.organizeAsYouWrite)
            return {
              id: randomUUID(),
              confidence: "low",
              reason: "Name and organize as you write is off.",
              subject: null,
              traceId: null,
            };
          const debug = prefs.advanced.debugUi && prefs.advanced.debugComposer;
          const notes: string[] = [];
          const started = Date.now();
          const decision = await previewer.preview(prompt, {
            pickedProjectId,
            signal,
            ...(debug ? { explain: (note: string) => notes.push(note) } : {}),
          });
          return debug
            ? {
                ...decision,
                explanation: { notes, durationMs: Date.now() - started },
              }
            : decision;
        };
        if (!draftKey) return routed();
        const running = previews.get(draftKey);
        if (
          running &&
          running.prompt === prompt &&
          running.pickedProjectId === pickedProjectId
        )
          return running.result;
        cancelPreview(draftKey);
        const controller = new AbortController();
        const result = routed(controller.signal).finally(() => {
          if (previews.get(draftKey)?.controller === controller)
            previews.delete(draftKey);
        });
        previews.set(draftKey, { prompt, pickedProjectId, controller, result });
        return result;
      }),
    previewCancel: async ({ draftKey }) => ({
      canceled: cancelPreview(draftKey),
    }),
    draftIdentity: async ({ draftKey, text, identity }) => {
      const started = drafts.report(draftKey, text, identity);
      if (!started) return { filed: false };
      try {
        const thread = await bb.sdk.threads.get({ threadId: started.threadId });
        if (!thread.parentThreadId)
          await fileComposedIdentity(thread, identity, text);
        triggerOrganizer(10);
      } catch (error: unknown) {
        bb.log.warn(`Filing a composed thread failed: ${String(error)}`);
      }
      return { filed: true };
    },
    recap_get: async ({ threadId }) => {
      const thread = await bb.sdk.threads.get({ threadId });
      // The seen-thread index omits archived threads, so resolve their parent
      // chain through BB when the index cannot take us any farther.
      let topThreadId: string | undefined;
      let parentId = thread.parentThreadId;
      const seen = new Set([threadId]);
      while (parentId && !seen.has(parentId)) {
        const indexedTop = workstreamStore.topThreadOf(parentId);
        if (seen.has(indexedTop)) break;
        seen.add(parentId);
        seen.add(indexedTop);
        topThreadId = indexedTop;
        const parent = await bb.sdk.threads
          .get({ threadId: indexedTop })
          .catch(() => null);
        parentId = parent?.parentThreadId ?? null;
      }
      const stored = recaps.get(threadId);
      const recap = stored?.recap ?? null;
      // Inline Markdown can contain file links even without artifact links.
      // Visible recaps need the workspace root to resolve those destinations.
      const environment =
        recap && !stored?.dismissed && thread.environmentId
          ? await bb.sdk.environments
              .get({ environmentId: thread.environmentId })
              .catch(() => null)
          : null;
      return {
        recap,
        dismissed: stored?.dismissed ?? false,
        waitingCancelled: stored?.waitingCancelled ?? false,
        hasEnhancedResponse: Boolean(
          recap &&
          loadPresentationPrefs(db).enabled &&
          presentations.hasEnhancedResponseForTurn(threadId, recap.turnId),
        ),
        assignment: workstreamStore.assignment(threadId, topThreadId),
        files: thread.environmentId
          ? {
              environmentId: thread.environmentId,
              root: environment?.path ?? null,
              hostId: environment?.hostId ?? null,
            }
          : null,
      };
    },
    pr_review_active: ({ threadId }) => reviewSessions.getActive(threadId),
    pr_review_session: ({ threadId, session }) =>
      reviewSessions.get(threadId, session),
    pr_review_save_draft: (input) => ({
      ok: true as const,
      session: reviewSessions.saveDraft(input),
    }),
    pr_review_code: async ({
      threadId,
      session,
      findingId,
      path: override,
    }) => {
      const s = reviewSessions.require(threadId, session);
      const f = s.findings.find((f) => f.id === findingId);
      if (!f) throw new Error("Unknown finding");
      const draftTarget = s.decisions[findingId]?.comment?.target;
      const target =
        draftTarget?.kind === "line"
          ? draftTarget
          : f.comment.target.kind === "line"
            ? f.comment.target
            : f.orientation;
      const path = override ?? target.path;
      const message =
        "Connect the machine with the review checkout and try again.";
      let code: PrReviewCode = {
        path,
        patch: null,
        files: { old: null, new: null },
        threads: [],
        commentable: { LEFT: [], RIGHT: [] },
        anchor: { status: "unavailable", message },
        error: message,
      };
      let cached: ReturnType<typeof cachedReview>;
      try {
        cached = cachedReview(s.pullRequest);
      } catch {
        /* A missing cached PR does not prevent local inspection. */
      }
      try {
        const env = await activeCheckout(threadId);
        if (env)
          code = await readPrReviewCodeFromMachine(env, {
            path,
            ...(path === target.path
              ? { side: target.side, line: target.line }
              : {}),
            headSha: s.pullRequest.headSha,
            ...(s.pullRequest.baseSha
              ? { baseSha: s.pullRequest.baseSha }
              : {}),
            number: s.pullRequest.number,
            currentHeadSha:
              cached?.headRefOid && cached.lastSuccessAt > s.updatedAt
                ? cached.headRefOid
                : s.currentHeadSha || cached?.headRefOid || null,
          });
      } catch {
        /* Return an unavailable anchor if the host disconnected. */
      }
      code.threads = (cached?.reviewThreads ?? [])
        .filter((t) => t.path === path)
        .flatMap((t) =>
          t.comments.map((c) => ({
            id: c.id,
            author: c.author ?? "Unknown",
            body: c.body,
            createdAt: c.createdAt ?? "",
            line: t.line,
            side: null,
            resolved: t.isResolved,
          })),
        );
      return code;
    },
    review_triage_active: ({ threadId }) => triageSessions.getActive(threadId),
    review_triage_session: ({ threadId, session }) =>
      triageSessions.get(threadId, session),
    review_triage_save_draft: (input) => ({
      ok: true as const,
      session: triageSessions.saveDraft(input),
    }),
    review_triage_code: async ({
      threadId,
      session,
      itemId,
      path: override,
    }) => {
      const s = triageSessions.require(threadId, session);
      const item = s.items.find((entry) => entry.id === itemId);
      if (!item) throw new Error("Unknown triage item");
      const path = override ?? item.location?.path;
      if (!path) throw new Error("This triage item has no file location");
      const message = "Connect the machine with the checkout and try again.";
      let code: PrReviewCode = {
        path,
        patch: null,
        files: { old: null, new: null },
        threads: [],
        commentable: { LEFT: [], RIGHT: [] },
        anchor: { status: "unavailable", message },
        error: message,
      };
      try {
        const env = await activeCheckout(threadId);
        if (env) {
          code = await readReviewTriageCodeFromMachine(env, {
            path,
            ...(path === item.location?.path && item.location.line !== undefined
              ? { side: item.location.side, line: item.location.line }
              : {}),
            ...(s.pullRequest?.headSha
              ? { headSha: s.pullRequest.headSha }
              : {}),
            ...(s.pullRequest?.baseSha
              ? { baseSha: s.pullRequest.baseSha }
              : {}),
            ...(s.pullRequest?.number !== undefined
              ? { number: s.pullRequest.number }
              : {}),
          });
        }
      } catch {
        /* Return an unavailable anchor if the host disconnected. */
      }
      return code;
    },
    question_at: ({ threadId, interactionId }) =>
      questions.atInteraction(threadId, interactionId),
    question_record: ({ id }) => questions.recordById(id),
    question_pending: ({ threadId }) => questions.pending(threadId),
    question_answer: ({ threadId, id, value }) =>
      userFacing(async () => {
        await questions.answer(threadId, id, value);
        return { ok: true as const };
      }),
    question_hide: ({ threadId, id, hidden }) =>
      userFacing(async () => {
        await questions.setHidden(threadId, id, hidden);
        return { ok: true as const };
      }),
    question_recover: ({ threadId, id, value, dismiss }) =>
      userFacing(async () => {
        await questions.recover(threadId, id, value, dismiss);
        return { ok: true as const };
      }),
    recap_dismiss: ({ threadId, recapId }) =>
      userFacing(async () => {
        recaps.dismiss(threadId, recapId);
        return { ok: true as const };
      }),
    recap_restore: ({ threadId, recapId }) =>
      userFacing(async () => {
        recaps.restore(threadId, recapId);
        return { ok: true as const };
      }),
    recap_send: ({ threadId, recapId, action }) =>
      userFacing(async () => {
        await recaps.sendNext(threadId, recapId, action);
        return { ok: true as const };
      }),
    analysis_send_next: ({ threadId, revision, action }) =>
      userFacing(async () => {
        await analyzer.sendNext(threadId, revision, action);
        return { ok: true as const };
      }),
    analysis_dismiss_next: ({ threadId, revision }) =>
      userFacing(async () => {
        analyzer.dismissNext(threadId, revision);
        return { ok: true as const };
      }),
    recap_agents: async ({ threadIds }) => {
      const threads = await Promise.all(
        threadIds.map((threadId) =>
          bb.sdk.threads.get({ threadId }).catch(() => null),
        ),
      );
      return {
        agents: threads.flatMap((thread) =>
          thread
            ? [
                {
                  threadId: thread.id,
                  projectId: thread.projectId,
                  title:
                    thread.title ??
                    thread.titleFallback ??
                    `Thread ${thread.id.slice(-6)}`,
                  status: thread.status,
                  runtimeStatus: thread.runtime?.displayStatus ?? thread.status,
                  hasPendingInteraction: Boolean(
                    (thread as { hasPendingInteraction?: boolean })
                      .hasPendingInteraction,
                  ),
                  isArchived: thread.archivedAt !== null,
                },
              ]
            : [],
        ),
      };
    },
    repairPreview: async ({ threadIds }) => repair.preview(threadIds),
    repairApply: async ({ planId }) => repair.apply(planId),
    tree: async () => ({
      ...treeWithColors(),
      categories: categories.generations(),
      layout: organizerInstance.layout(),
    }),
    workstreamCreate: ({ name, description, parentId, aliases }) =>
      userFacing(async () => {
        const workstream = workstreamStore.create(
          name,
          description ?? "",
          parentId ?? null,
          aliases ?? [],
        );
        organizerInstance.trigger();
        notify();
        return { workstream };
      }),
    workstreamRename: ({ workstreamId, name }) =>
      userFacing(async () => {
        const workstream = workstreamStore.rename(workstreamId, name);
        organizerInstance.trigger();
        notify();
        return { workstream };
      }),
    workstreamMove: ({ workstreamId, parentId }) =>
      userFacing(async () => {
        const workstream = workstreamStore.move(workstreamId, parentId);
        organizerInstance.trigger();
        notify();
        return { workstream };
      }),
    workstreamUpdate: ({
      workstreamId,
      description,
      aliases,
      projectId,
      projectAutomatic,
    }) =>
      userFacing(async () => {
        if (projectId) {
          const projects = await bb.sdk.projects.list({});
          if (!projects.some((project) => project.id === projectId))
            throw new Error("Choose an existing BB project.");
        }
        const workstream = workstreamStore.updateMetadata(workstreamId, {
          description,
          aliases,
          projectId,
          projectAutomatic,
        });
        organizerInstance.trigger();
        notify();
        return { workstream };
      }),
    workstreamMerge: ({ sourceWorkstreamId, targetWorkstreamId }) =>
      userFacing(async () => {
        const target = workstreamStore.merge(
          sourceWorkstreamId,
          targetWorkstreamId,
        );
        todoStore.remapWorkstream(sourceWorkstreamId, target.id);
        organizerInstance.trigger();
        notify();
        return { target };
      }),
    threadMoveToGroup: ({ threadId, workstreamId }) =>
      userFacing(async () => {
        await service.reconcile();
        if (workstreamStore.topThreadOf(threadId) !== threadId)
          throw new Error(
            "Move its parent thread; child threads go wherever their parent goes.",
          );
        const definition = workstreamStore.definitionKey();
        const preview = await analyzer.previewWorkstream(threadId, {
          within: workstreamId,
        });
        const live = await bb.sdk.threads.get({ threadId });
        const project = await projectName(live.projectId);
        if (
          definition !== workstreamStore.definitionKey() ||
          threadEvidence(live) !== preview.evidence ||
          assignmentEvidence(workstreamStore.assignment(threadId)) !==
            preview.assignmentKey ||
          project !== preview.projectHint
        )
          throw new Error(
            "The thread or its workstreams changed while choosing its workstream. Drop it again.",
          );
        const chosen = preview.answer.workstreamId;
        const workstreams = workstreamStore.list();
        if (
          !chosen ||
          !takesThreads(chosen, workstreams) ||
          !workstreamAncestors(chosen, workstreams).includes(workstreamId)
        )
          throw new Error(
            "No workstream was chosen in that group. The thread has not moved.",
          );
        const assignment = workstreamStore.assign(threadId, chosen, {
          provenance: "manual",
        });
        journal.add({
          action: "thread-moved",
          source: "you",
          rationale: "Moved thread to chosen workstream",
          threads: [{ id: threadId, name: preview.title }],
          workstreams: [],
          undo: null,
          detail: `${preview.from ?? "No workstream"} → ${assignment.label}`,
        });
        inference.annotate(preview.traceId, {
          workstream: "applied within the user's destination group",
          application: "applied",
        });
        organizerInstance.trigger();
        notify();
        return { assignment };
      }),
    threadMove: ({ threadId, workstreamId }) =>
      userFacing(async () => {
        await service.reconcile();
        const assignment = workstreamStore.assign(threadId, workstreamId, {
          provenance: "manual",
        });
        organizerInstance.trigger();
        notify();
        return { assignment };
      }),
    threadAutomatic: ({ threadId }) =>
      userFacing(async () => chooseAutomatically({ threadId })),
    state: async () => ({
      changes: changes.stamp(),
      ...readSlice.analysis(),
      ...readSlice.upNextSignals(),
      ...readSlice.lastViewedAt(),
      ...readSlice.arrivals(),
      ...readSlice.recaps(),
      ...readSlice.questions(),
      ...readSlice.order(),
      ...readSlice.snoozes(),
      ...readSlice.tree(),
      ...readSlice.suggestions(),
      ...readSlice.todos(),
    }),
    stateSlices: async ({ slices }) =>
      Object.assign(
        { changes: changes.stamp() },
        ...[...new Set(slices)].map((slice) => readSlice[slice]()),
      ),
    setSnoozePrefs: ({ patch }) =>
      userFacing(async () => {
        const prefs = saveSnoozePrefs(db, patch);
        notify(SNOOZES);
        return { prefs };
      }),
    snooze: ({ threadIds, until, events, reason }) =>
      userFacing(async () => ({
        snoozes: publicSnoozes(
          await snoozeControl.snooze({ threadIds, until, events, reason }),
        ),
      })),
    unsnooze: async ({ threadIds }) => ({
      woke: await snoozeControl.unsnooze(threadIds),
    }),
    dismissUpNextProtection: async ({ threadId, revision }) => ({
      ok: upNextSignals.dismiss(threadId, revision),
    }),
    similarThreads: async ({ threadId }) => {
      const now = Date.now();
      const snoozedIds = new Set<string>();
      for (const [id, snooze] of Object.entries(snoozes.all())) {
        if (isSnoozed(snooze, now)) snoozedIds.add(id);
      }
      const items = await embeddings.similarThreads(threadId, { snoozedIds });
      return { items };
    },
    similarThreadsDebug: async ({ threadId }) => {
      const now = Date.now();
      const snoozedIds = new Set<string>();
      for (const [id, snooze] of Object.entries(snoozes.all())) {
        if (isSnoozed(snooze, now)) snoozedIds.add(id);
      }
      return await embeddings.debugSnapshot(threadId, { snoozedIds });
    },
    searchThreads: async ({ query, scope, workstreamId, limit }) =>
      embeddings.hybridSearch(query, {
        ...(scope !== undefined ? { scope } : {}),
        ...(workstreamId !== undefined ? { workstreamId } : {}),
        ...(limit !== undefined ? { limit } : {}),
      }),
    reorder: async (change) => {
      const order = saveOrder(db, change);
      notify(ORDER);
      return { order };
    },
    prefs: async () => ({ prefs: currentPrefs() }),
    setPrefs: async ({ patch }) => {
      const prefs = savePrefs(db, patch);
      if (patch.organize) triggerOrganizer(0);
      if (patch.usage) spendGuard.observe();
      bb.realtime.publish("prefs", { prefs });
      notify();
      return { prefs };
    },
    machines: async () => ({
      machines: (await bb.sdk.hosts.list())
        .filter((host) => host.status === "connected")
        .map(({ id, name }) => ({ id, name })),
    }),
    presentationPrefs: async () => ({ prefs: loadPresentationPrefs(db) }),
    setPresentationPrefs: async ({ patch }) => {
      const prefs = savePresentationPrefs(db, patch);
      presentationPrefs = prefs;
      if (author() !== "presenter") presenter.stopComposing();
      bb.realtime.publish("presentationPrefs", { prefs });
      notify({ slices: ["recaps"] });
      return { prefs };
    },
    presentations: async ({ threadId }) => {
      if (!loadPresentationPrefs(db).enabled)
        return { enabled: false, items: [] };
      const thread = service.threads().find((t) => t.id === threadId);
      const eligible = thread
        ? !thread.parentThreadId && !thread.isHidden
        : true;
      const outcomes = presentations.outcomes(threadId);
      const liveWorkstream = documentWorkstream(threadId);
      return {
        enabled: true,
        eligible: eligible && author() === "presenter",
        items: presentations
          .list(threadId)
          .map(
            ({
              messageId,
              workstream,
              document,
              createdAt,
              absorbedMessageIds,
            }) => ({
              messageId,
              workstream: liveWorkstream ?? workstream,
              document,
              outcome: outcomes.get(messageId) ?? null,
              createdAt,
              ...(absorbedMessageIds?.length
                ? { absorbedMessageIds: [...absorbedMessageIds] }
                : {}),
            }),
          ),
        pendingTurns: presentations.pendingTurnsForThread(threadId),
        checking: presenter.isChecking(threadId),
        issues: presentations.listIssues(threadId),
      };
    },
    presentation_generate: ({ threadId, turnId }) =>
      userFacing(async () => {
        if (!presenter.enabled()) {
          return {
            outcome: {
              kind: "skipped" as const,
              reason: presenter.disabledReason(),
            },
          };
        }
        const outcome = await presenter.present(threadId, null, {
          ...(turnId ? { turnId } : {}),
          force: true,
        });
        return { outcome };
      }),
    presentation_answer: ({ threadId, messageId, answer }) =>
      userFacing(async () => ({
        outcome: await planOutcomes.answer(threadId, messageId, answer),
      })),
    recapPrefs: async () => ({ prefs: loadRecapPrefs(db) }),
    commitMetadata: async ({ environmentId, sha, url }) => {
      let localCommit: CommitMetadata | null = null;
      let preferredHostId: string | null = null;
      if (environmentId) {
        try {
          const environment = await bb.sdk.environments.get({ environmentId });
          if (environment.hostId && environment.path) {
            preferredHostId = environment.hostId;
            const machine = await bb.sdk.hosts.get({
              hostId: environment.hostId,
            });
            if (
              machine.status === "connected" &&
              machine.lifecycle.phase === "active"
            ) {
              const res = await hostRpc.call(
                "readCommitMetadata",
                { workspacePath: environment.path, sha },
                { hostId: environment.hostId, timeoutMs: 10_000 },
              );
              localCommit = res.commit;
              if (localCommit?.found) return { commit: localCommit };
            }
          }
        } catch {
          // Fall through to optional GitHub fallback.
        }
      }

      const parsedUrl = url ? parseGitHubCommitUrl(url) : null;
      if (parsedUrl) {
        const cacheKey = parsedUrl.url.toLowerCase();
        const now = Date.now();
        const cached = githubCommitCache.get(cacheKey);
        if (cached && cached.expiresAt > now) {
          if (cached.commit) return { commit: cached.commit };
          return { commit: localCommit };
        }
        try {
          const hostId = await githubContextHost(preferredHostId);
          if (hostId) {
            const hostname = new URL(parsedUrl.url).hostname.toLowerCase();
            const res = await hostRpc.call(
              "readGitHubCommit",
              { hostname, url: parsedUrl.url },
              { hostId, timeoutMs: 10_000 },
            );
            if (githubCommitCache.size >= GITHUB_COMMIT_CACHE_MAX) {
              const oldest = githubCommitCache.keys().next().value;
              if (oldest !== undefined) githubCommitCache.delete(oldest);
            }
            githubCommitCache.set(cacheKey, {
              commit: res.commit,
              expiresAt: now + GITHUB_COMMIT_CACHE_TTL_MS,
            });
            if (res.commit?.found) return { commit: res.commit };
          }
        } catch {
          // Fall back to local result (or null) when GitHub lookup fails.
        }
      }

      return { commit: localCommit };
    },
    setRecapPrefs: async ({ patch }) => {
      const prefs = saveRecapPrefs(db, patch);
      recaps.prefsChanged();
      bb.realtime.publish("recapPrefs", { prefs });
      // Corrections and the card follow at once; the tool follows each
      // session's next start.
      notify();
      return { prefs };
    },
    spinner: async () => ({ spinner: loadSpinner(db) }),
    setSpinner: async ({ spinner }) => {
      const saved = saveSpinner(db, spinner);
      bb.realtime.publish("spinner", { spinner: saved });
      return { spinner: saved };
    },
    archiveStatus: ({ threadId }) => archives.status(threadId),
    archive: ({ threadId, recapId }) =>
      userFacing(() => archives.archive(threadId, recapId)),
    threadSend: async ({ threadId, text }) => {
      await bb.sdk.threads.send({
        threadId,
        mode: "queue-if-active",
        input: [{ type: "text", text, mentions: [] }],
      });
      return { ok: true as const };
    },
    threadArchive: async ({ threadId }) => {
      await bb.sdk.threads.archive({ threadId });
      return { ok: true as const };
    },
    threadUnarchive: async ({ threadId }) => {
      await bb.sdk.threads.unarchive({ threadId });
      return { ok: true as const };
    },
    streamDeckViewing: async ({ threadId }) => {
      currentViewingThreadId = threadId;
      if (threadId) {
        lastViewedAt = { ...lastViewedAt, [threadId]: Date.now() };
        saveViews();
        notify({ slices: ["lastViewedAt"], threadIds: [threadId] });
      }
      streamDeck?.view(threadId);
      return { ok: true as const };
    },
    clearArrival: async ({ threadId }) => {
      if (arrivals.clear(threadId)) {
        notify({ slices: ["arrivals"], threadIds: [threadId] });
      }
      return { ok: true as const };
    },
    noteNewThreadSubmit: async () => {
      arrivals.noteUserNewThreadSubmit();
      return { ok: true as const };
    },
    markThreadUserStarted: async ({ threadId }) => {
      if (arrivals.markUserStarted(threadId)) {
        notify({ slices: ["arrivals"], threadIds: [threadId] });
      }
      return { ok: true as const };
    },
    suggestions: async () => ({ state: suggestions.state() }),
    suggestionsRun: () =>
      userFacing(async () => {
        await suggestions.run({ manual: true });
        return { state: suggestions.state() };
      }),
    suggestionsDecide: ({ ids, decision }) =>
      userFacing(async () => {
        const result = await suggestions.decide(ids, decision);
        return { ...result, state: suggestions.state() };
      }),
    suggestionsReopen: ({ id, entryId }) =>
      userFacing(async () => {
        if (entryId) await service.undo(entryId);
        suggestions.reopen(id);
        return { state: suggestions.state() };
      }),
    suggestionsReviewing: async ({ id, active }) => {
      suggestions.setReviewing(id, active);
      return {};
    },
    organizeStatus: async (input) => {
      if (input?.action === "rebuild") {
        const state = await organizerInstance.rebuild();
        return { state };
      }
      return { state: organizerInstance.state() };
    },
    threadActivity: async ({ threadId }) => {
      const entries = journal.list({
        threadId,
        external: true,
        limit: 200,
      });
      return {
        entries,
        traces: traces.list({
          link: { kind: "thread", ref: threadId },
          kinds: ["start", "turn-end", "workstream-choice", "category-fit"],
          limit: 200,
        }),
      };
    },
    journal: async (input) => {
      const entries = journal.list({
        limit: input?.limit,
        before: input?.before,
        external: input?.external,
      });
      const linked = traces.idsFor(
        "entry",
        entries.map((e) => e.id),
      );
      return {
        entries: entries.map((e) => ({
          ...e,
          traceIds: linked.get(e.id) ?? [],
        })),
      };
    },
    undo: ({ entryId }) =>
      userFacing(async () => {
        const entry = await service.undo(entryId);
        return { entry };
      }),
    refresh: async () => {
      const reconcileStarted = Date.now();
      const changed = await service.reconcile();
      presenter.resumePending(service.threads(), {
        reconciledAt: reconcileStarted,
      });
      await sweepSnoozes();
      return { changed };
    },
    traces: async (input) => ({ traces: traces.list(input) }),
    trace: async ({ id }) => ({ trace: traces.get(id) }),
    traceReplay: ({ id }) =>
      userFacing(async () => ({ trace: await inference.replay(id) })),
    traceClear: async () => ({ removed: traces.clear() }),
    pullRequestWatchCancel: async ({ id }) => {
      const watch = watchSummaries.find((w) => w.id === id);
      // Cancelling the last watch that stood in for the Waiting recap's
      // status check cancels that check too.
      const covered = watch ? recaps.watchesCover(watch.threadId) : false;
      const cancelled = watches.cancel(id);
      if (
        cancelled &&
        watch &&
        covered &&
        !watchSummaries.some((w) => w.threadId === watch.threadId)
      ) {
        recaps.cancelCurrentWaiting(watch.threadId);
      }
      return { cancelled };
    },
    pullRequestWatchCheckNow: async ({ id }) => {
      const watch = await watches.checkNow(id);
      if (!watch) return { watch: null };
      const { baseline: _baseline, ...summary } = watch;
      return {
        watch:
          watchSummaries.find(
            (w) => w.id === id && watch.status === "active",
          ) ?? summary,
      };
    },
    pullRequests: async () => ({ items: tracker.list() }),
    pullRequestDebug: () =>
      collectPullRequestDebugSnapshot({
        now: () => Date.now(),
        prefs: currentPrefs,
        snoozePrefs: () => loadSnoozePrefs(db),
        spendPaused: () => spendGuard.status().level === "capped",
        hosts: () => bb.sdk.hosts.list(),
        tracker,
        watches,
        reviewSessions,
        questions,
        githubContext,
        waker,
        recaps,
      }),
    pullRequestDebugRefresh: ({ id }) =>
      trackerFacing(async () => ({ item: await tracker.refresh(id) })),
    pullRequestTrack: ({ url, threadId, role }) =>
      trackerFacing(async () => {
        const parsed = parsePullRequestUrl(url);
        if (!parsed.ok) throw new Error(parsed.message);
        return tracker.track({
          target: parsed.target,
          threadId,
          hostId: await hostOf(threadId),
          source: "explicit",
          role: role ?? null,
        });
      }),
    /**
     * Starts the thread a debug brief was written for. It runs in Workstreams'
     * own project, where its agent can read the prompts and code the brief is
     * about, and starts a turn at once: the brief is the request.
     */
    debugThread: ({ title, message }) =>
      userFacing(async () => {
        const project = await resolveDebugProject();
        const threadId = await spawnDebugThread({
          project,
          title,
          prompt: message,
        });
        return { threadId };
      }),
    debugFeedbackTarget: async () => {
      try {
        const project = await resolveDebugProject();
        const workstream = resolveDebugWorkstream(project.id);
        const all = workstreamStore.list();
        return {
          projectId: project.id,
          projectName: project.name,
          workstreamId: workstream?.id ?? null,
          workstreamName: workstream
            ? workstreamPath(workstream.id, all)
            : null,
          error: null,
        };
      } catch (error) {
        return {
          projectId: null,
          projectName: null,
          workstreamId: null,
          workstreamName: null,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
    debugFeedback: ({
      threadId,
      includeThreadContext,
      message,
      screenshots,
      clientContext,
    }) =>
      userFacing(async () => {
        const project = await resolveDebugProject();
        const targetWorkstream = resolveDebugWorkstream(project.id);
        const allWorkstreams = workstreamStore.list();
        const threadContextOmitted = includeThreadContext === false;
        const sourceThreadId = threadContextOmitted ? null : (threadId ?? null);
        const liveThread = sourceThreadId
          ? await bb.sdk.threads
              .get({ threadId: sourceThreadId })
              .catch(() => null)
          : null;
        const sourceProjectName = liveThread?.projectId
          ? await projectName(liveThread.projectId)
          : null;
        const assignment = sourceThreadId
          ? workstreamStore.assignment(
              sourceThreadId,
              liveThread?.parentThreadId ?? undefined,
            )
          : null;
        const assignedWsPath = assignment?.workstreamId
          ? workstreamPath(assignment.workstreamId, allWorkstreams)
          : null;
        const assignedSectionId = assignment?.workstreamId
          ? sectionIdForWorkstream(assignment.workstreamId)
          : (liveThread?.sectionId ?? null);
        const analysis = sourceThreadId
          ? (analyzer.get(sourceThreadId) ?? null)
          : null;
        const storedRecap = sourceThreadId ? recaps.get(sourceThreadId) : null;
        const snoozeRow = sourceThreadId ? snoozes.all()[sourceThreadId] : null;
        const linkedPrs = sourceThreadId
          ? tracker
              .list()
              .filter((pr) =>
                pr.links.some((link) => link.threadId === sourceThreadId),
              )
          : [];
        const activeWatches = sourceThreadId
          ? prWatchStore.activeSummaries(sourceThreadId)
          : [];
        const pendingInteractions: string[] = [];
        if (sourceThreadId) {
          const pendingCard = questions.pending(sourceThreadId);
          if (pendingCard) {
            const kind =
              "kind" in pendingCard.payload
                ? pendingCard.payload.kind === "pull-request-approval"
                  ? "RequestPullRequestApproval"
                  : pendingCard.payload.kind === "review-triage"
                    ? "RequestReviewTriage"
                    : "RequestPullRequestReviewApproval"
                : "AskUserQuestion";
            pendingInteractions.push(
              `${kind} pending${pendingCard.recoverable ? " (recoverable)" : ""}`,
            );
          }
          const activeReview = reviewSessions.getActive(sourceThreadId);
          if (activeReview && !pendingCard) {
            pendingInteractions.push(
              `RequestPullRequestReviewApproval (${activeReview.status})`,
            );
          }
          if (
            (liveThread as { hasPendingInteraction?: boolean } | null)
              ?.hasPendingInteraction &&
            pendingInteractions.length === 0
          ) {
            pendingInteractions.push("Native BB interaction pending");
          }
        }
        const recentEntries = threadContextOmitted
          ? []
          : journal
              .list({
                ...(sourceThreadId ? { threadId: sourceThreadId } : {}),
                external: true,
                limit: 8,
              })
              .map((entry) => ({
                id: entry.id,
                at: entry.at,
                action: entry.action,
                source: entry.source,
                status: entry.status,
                rationale: entry.rationale,
                detail: entry.detail ?? null,
              }));
        const recentTraces = threadContextOmitted
          ? []
          : traces.list({
              ...(sourceThreadId
                ? { link: { kind: "thread", ref: sourceThreadId } }
                : {}),
              limit: 10,
            });
        const prefs = currentPrefs();
        const recapPrefs = loadRecapPrefs(db);
        const prefsSummary = [
          {
            label: "Auto-title / suggestions",
            value: `${prefs.threads.autoTitle ? "on" : "off"} / ${prefs.organize.suggestions ? "on" : "off"}`,
          },
          {
            label: "Recap",
            value: `required=${recapPrefs.required ? "on" : "off"}, layout=${recapPrefs.layout}`,
          },
          {
            label: "Debug recording / UI",
            value: `${prefs.advanced.debugRecord ? "on" : "off"} / ${prefs.advanced.debugUi ? "on" : "off"}`,
          },
          {
            label: "Workstreams models (thread / organize)",
            value: `${prefs.analysis.model.model} / ${prefs.organize.model.model}`,
          },
        ];
        const envRecord = liveThread?.environmentId
          ? await bb.sdk.environments
              .get({ environmentId: liveThread.environmentId })
              .catch(() => null)
          : null;
        const shots: readonly FeedbackScreenshot[] = screenshots ?? [];
        const snapshot: FeedbackDiagnosticSnapshot = {
          capturedAt: Date.now(),
          pluginVersion,
          ...(threadContextOmitted ? { threadContextOmitted: true } : {}),
          thread: sourceThreadId
            ? {
                id: sourceThreadId,
                title: liveThread ? displayTitle(liveThread) : null,
                projectId: liveThread?.projectId ?? null,
                projectName: sourceProjectName,
                parentThreadId: liveThread?.parentThreadId ?? null,
                status: liveThread?.status ?? null,
                pinned: liveThread ? liveThread.pinnedAt !== null : null,
                archived: liveThread ? liveThread.archivedAt !== null : null,
                branchName: envRecord?.branchName ?? null,
                environmentPath: envRecord?.path ?? null,
              }
            : null,
          assignment,
          workstreamPath: assignedWsPath,
          sectionId: assignedSectionId,
          analysis,
          recap: storedRecap
            ? {
                recap: storedRecap.recap,
                source: "reported",
                at: storedRecap.recap.at,
                dismissed: storedRecap.dismissed,
                waitingCancelled: storedRecap.waitingCancelled,
              }
            : null,
          snooze: snoozeRow
            ? {
                until: snoozeRow.until,
                label: snoozeRow.until === null ? "Indefinitely" : "Until time",
                reason:
                  snoozeRow.reason ??
                  (snoozeRow.pr ? `PR ${snoozeRow.pr}` : null),
              }
            : null,
          pendingInteractions,
          pullRequests: linkedPrs.map((pr) => ({
            label: `${pr.repository}#${pr.number}`,
            title: pr.title || `PR #${pr.number}`,
            status: pr.status,
            url: pr.url,
          })),
          watches: activeWatches.map((watch) => ({
            prLabel: watch.url,
            events: watch.events,
            note: watch.note,
          })),
          recentEntries,
          recentTraces,
          prefsSummary,
          client: threadContextOmitted
            ? omitThreadClientContext(clientContext)
            : (clientContext ?? null),
          screenshots: shots,
        };

        const title = debugFeedbackTitle(message, snapshot.thread?.title);
        const promptText = debugFeedbackMessage(message, snapshot);
        const input: Parameters<typeof bb.sdk.threads.spawn>[0]["input"] = [
          { type: "text", text: promptText, mentions: [] },
          ...shots.map((shot) => ({
            type: "localImage" as const,
            path: shot.path,
            ...(shot.sourceProjectId && shot.sourceProjectId !== project.id
              ? { sourceProjectId: shot.sourceProjectId }
              : {}),
          })),
        ];

        const createdThreadId = await spawnDebugThread({
          project,
          title,
          input,
          worktree: true,
          workstream: targetWorkstream,
        });
        return {
          threadId: createdThreadId,
          projectId: project.id,
          workstreamId: targetWorkstream?.id ?? null,
        };
      }),
    usage: async ({ range }) =>
      buildUsageReport(usageReportDeps, range, Date.now()),
    usageStatus: async () => ({
      level: spendGuard.status().level,
      flags: usageMonitor.flags().length,
    }),
    usageResume: async () => ({ state: spendGuard.resume() }),
    todo_create: (input) =>
      userFacing(async () => {
        assertTodosEnabled();
        try {
          return { todo: todoStore.create({ ...input, source: "user" }) };
        } catch (error) {
          if (error instanceof TodoError) throw new UserError(error.message);
          throw error;
        }
      }),
    todo_update: ({ id, ...patch }) =>
      userFacing(async () => {
        assertTodosEnabled();
        try {
          return { todo: todoStore.update(id, patch) };
        } catch (error) {
          if (error instanceof TodoError) throw new UserError(error.message);
          throw error;
        }
      }),
    todo_complete: ({ id }) =>
      userFacing(async () => {
        assertTodosEnabled();
        try {
          return { todo: todoStore.complete(id) };
        } catch (error) {
          if (error instanceof TodoError) throw new UserError(error.message);
          throw error;
        }
      }),
    todo_reopen: ({ id }) =>
      userFacing(async () => {
        assertTodosEnabled();
        try {
          return { todo: todoStore.reopen(id) };
        } catch (error) {
          if (error instanceof TodoError) throw new UserError(error.message);
          throw error;
        }
      }),
    todo_snooze: ({ id, until }) =>
      userFacing(async () => {
        assertTodosEnabled();
        const now = Date.now();
        if (until !== null && until <= now)
          throw new UserError("Pick a time in the future.");
        if (until !== null && until > now + MAX_SNOOZE_MS)
          throw new UserError("Pick a time in the next year.");
        try {
          return { todo: todoStore.snooze(id, until) };
        } catch (error) {
          if (error instanceof TodoError) throw new UserError(error.message);
          throw error;
        }
      }),
    todo_delete: ({ id }) =>
      userFacing(async () => {
        assertTodosEnabled();
        return { deleted: todoStore.remove(id) };
      }),
  });

  streamDeck = registerStreamDeck(
    bb,
    async () => {
      const [threads, sections] = await Promise.all([
        listActiveThreads(bb.sdk),
        listSections(bb.sdk),
      ]);
      const groups = Object.fromEntries(workstreamStore.sectionBindings());
      const workstreams = workstreamStore.list();
      return {
        threads,
        sections,
        analysis: analyzer.all(),
        upNextSignals: upNextSignals.all(),
        lastViewedAt,
        recaps: recaps.forThreads(threads.map((thread) => thread.id)),
        pendingQuestions: questions.pendingThreadIds(),
        pendingQuestionKinds: questions.pendingKinds(),
        order: loadOrder(db),
        snoozes: snoozes.all(),
        snoozePrefs: snoozeControl.prefs(),
        upNext: currentPrefs().upNext,
        groups,
        workstreams: { workstreams, layout: organizerInstance.layout() },
        colors: workstreamColors.snapshot(workstreams, groups),
        pullRequests: tracker.list(),
        now: Date.now(),
      };
    },
    {
      snooze: async ({ threadId, presetId, events }) => {
        const prefs = snoozeControl.prefs();
        const preset = presetId
          ? prefs.presets.find((item) => item.id === presetId)
          : defaultPreset(prefs);
        if (!preset)
          throw new UserError("That snooze preset no longer exists.");
        const now = Date.now();
        const when = presetWhen(preset, now);
        const effectiveEvents =
          when.until === null
            ? true
            : events !== undefined
              ? events
              : when.events;
        await snoozeControl.snooze({
          threadIds: [threadId],
          until: when.until,
          events: effectiveEvents,
        });
        return {
          label: presetLabel(preset),
          until: when.until,
          events: effectiveEvents,
        };
      },
      unsnooze: async (threadId) => {
        const woke = await snoozeControl.unsnooze([threadId]);
        return { woke: woke.includes(threadId) };
      },
      setAutoAdvance: async (enabled) => {
        const current = currentPrefs().upNext;
        const currentlyActive = Boolean(
          current.showAdvanceToggle && current.advanceOnSend,
        );
        const next = enabled ?? !currentlyActive;
        const prefs = savePrefs(db, {
          upNext: {
            advanceOnSend: next,
            ...(next ? { showAdvanceToggle: true } : {}),
          },
        });
        bb.realtime.publish("prefs", { prefs });
        notify();
        return {
          enabled: Boolean(
            prefs.upNext.showAdvanceToggle && prefs.upNext.advanceOnSend,
          ),
        };
      },
      toggleFocus: async (workstreamId) => {
        const current = loadOrder(db);
        const ids =
          workstreamId === null
            ? []
            : current.focused.includes(workstreamId)
              ? current.focused.filter((id) => id !== workstreamId)
              : [...current.focused, workstreamId];
        const saved = saveOrder(db, { kind: "focused", ids });
        notify(ORDER);
        return {
          focused: saved.focused,
          isFocused:
            workstreamId !== null && saved.focused.includes(workstreamId),
        };
      },
    },
  );

  // Clients that stayed connected while the plugin restarted hold the old
  // process's snapshot; this signal's new epoch has them read all of it, and
  // open recap cards re-check archive eligibility against the new process.
  notify();
  bb.realtime.publish(ARCHIVE_REFRESH_CHANNEL, {});

  registerCli(bb, {
    pullRequests: {
      tracker,
      watches,
      hostOf,
      checkReview: async (threadId, session, approval) => {
        const superseded =
          "This is not the user's current approval of this review: the card is awaiting an answer, or was approved again since this plan. Post nothing; use the plan from the latest approval";
        const current = () => {
          const s = reviewSessions.require(threadId, session);
          return s.status === "submitted" && s.approval === approval ? s : null;
        };
        const before = current();
        if (!before) return { drift: superseded, plan: null };
        const context = await readThreadReviewContext(
          before.pullRequest,
          threadId,
        );
        // The card can reopen while GitHub is read, retiring this approval.
        const after = current();
        if (!after) return { drift: superseded, plan: null };
        const drift = reviewDrift(after, context);
        return { drift, plan: drift ? null : (after.githubPlan ?? null) };
      },
      triagePlan: (threadId, session, approval) => {
        const current = triageSessions.require(threadId, session);
        if (current.status !== "submitted" || current.approval !== approval) {
          throw new Error(
            "This is not the user's current approval of this triage session: the card is awaiting an answer, or was confirmed again since this plan. Post nothing; use the latest confirmation.",
          );
        }
        if (!current.githubPlan) {
          throw new Error(
            "No approved GitHub operations are stored for this triage session.",
          );
        }
        return current.githubPlan;
      },
    },
    workstreamMigration,
    arrangement: {
      load: () => loadOrder(db),
    },
    service,
    journal,
    analyzer,
    recaps,
    organizer: organizerInstance,
    repair,
    traces,
    workstreamStore,
    currentPrefs,
    snoozeControl,
    pendingQuestions: () => questions.pendingThreadIds(),
    notify,
    chooseAutomatically,
    suggestions,
    presenter,
    usage: usageReportDeps,
    todos: {
      store: todoStore,
      workstreams: workstreamStore,
      enabled: todosEnabled,
    },
    embeddings: {
      embeddings,
      workstreams: workstreamStore,
      reconcile: () => service.reconcile(),
    },
  });
}
