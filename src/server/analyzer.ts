/**
 * Turn-end queue. A turn's end schedules a run after a short debounce, a new
 * turn cancels the pending run, and at most four runs are in flight, each at
 * most one model call (see `turnEnd.ts`). Results are keyed to the thread's
 * revision, so a result from an older turn renders as pending rather than
 * current.
 *
 * What a run asks depends on what changed:
 *
 * - After a new request from you, the call settles the title and goal,
 *   describes the turn when the agent didn't report, and for a thread with no
 *   parent chooses its workstream in the same answer. It keeps a title
 *   Workstreams wrote unless the goal changed, and never names over one you
 *   gave.
 * - A thread that only lacks a workstream (an earlier turn was analyzed before
 *   it had one) gets a workstream choice call alone (see `WorkstreamChoice`).
 * - After a turn with no new request (a waiting check, a bare "continue"),
 *   only the turn's status is new: with an agent report nothing is asked and
 *   the settled title carries forward; without one, only the status is asked.
 *
 * The title reaches BB only through `onResult` and the retitle policy; the
 * workstream only through `workstreams.apply`.
 *
 * A run whose model call a spend cap refused (`SpendCapError`) did not
 * happen: it stores nothing, counts no failed attempt, and its thread waits in
 * `deferred` until `runDeferred` queues it again when the pause lifts. A
 * refused `analyzeNow` also leaves its thread in `settleWorkstream`, so that
 * later run chooses the workstream even when the stored analysis is current.
 */
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { createHash } from "node:crypto";
import {
  isCurrent,
  type AgentReport,
  type DescriptionInput,
  type StoredAnalysis,
  type ThreadListing,
  type TitledBy,
} from "../domain/analysis.ts";
import type { WorkstreamChoiceOutput } from "../domain/workstreamChoice.ts";
import type { GitHubItemContext } from "../domain/githubContext.ts";
import type { TurnEndInput } from "../domain/turnEnd.ts";
import {
  pullRequestCandidatesFromText,
  type KnownPullRequest,
} from "../domain/promptPullRequests.ts";
import type { ChoiceQuestion, ChoiceThread } from "./workstreamChoice.ts";
import type { Workstream } from "../domain/classify.ts";
import type { WorkstreamAssignment } from "../domain/workstreams.ts";
import type { ModelChoice } from "../domain/prefs.ts";
import type { Database } from "./db.ts";
import { displayTitle, type InventoryThread } from "./inventory.ts";
import { modelLabel, type Inference } from "./model.ts";
import {
  inputText,
  isSubstantiveRequest,
  openingOf,
  senderOfStart,
} from "./requests.ts";
import {
  continuationThreadId,
  withoutSubagentDeliveries,
} from "./requestProvenance.ts";
import { observeThreadTitle } from "./titles.ts";
import { assignmentEvidence, threadEvidence } from "./evidence.ts";
import { SpendCapError } from "./spendGuard.ts";
import { UserError } from "./service.ts";

type Sdk = BbPluginApi["sdk"];

export const DEBOUNCE_MS = 5_000;
const CONCURRENCY = 4;
/** First retry after a failed call; doubles per failure at the same revision. */
const RETRY_AFTER_MS = 10 * 60_000;
const MAX_ATTEMPTS = 3;

export type { StoredAnalysis } from "../domain/analysis.ts";

function readResult(
  json: string,
  nextDismissedRevision?: number | null,
): StoredAnalysis | undefined {
  try {
    const parsed = JSON.parse(json) as Omit<StoredAnalysis, "state"> & {
      state?: string;
    };
    if (!parsed) return undefined;
    const base = (
      parsed.state === "review" ? { ...parsed, state: "complete" } : parsed
    ) as StoredAnalysis;
    const dismissed =
      nextDismissedRevision != null && nextDismissedRevision === base.revision;
    if (dismissed) return { ...base, nextDismissed: true };
    if (base.nextDismissed !== undefined) {
      const { nextDismissed: _, ...clean } = base;
      return clean;
    }
    return base;
  } catch {
    return undefined;
  }
}

export class Analyzer {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly waiting: string[] = [];
  /** In-flight runs per thread; a manual run can overlap a queued one. */
  private readonly running = new Map<string, number>();
  private inFlight = 0;
  /** A newer invocation supersedes a slower invocation at the same revision. */
  private readonly epochs = new Map<string, number>();
  /** Threads whose turn completed again while a run for them was in flight. */
  private readonly rerun = new Set<string>();
  private readonly failures = new Map<
    string,
    { revision: number; count: number; at: number }
  >();
  /** Deleted threads, so a run that was in flight doesn't write them back. */
  private readonly forgotten = new Set<string>();
  /** `lastAssistantText` from `thread.idle`, keyed by the turn it ended. */
  private readonly lastText = new Map<
    string,
    { revision: number; text: string | null }
  >();
  /** Threads with no workstream yet, queued to run despite a current result. */
  private readonly settleWorkstream = new Set<string>();
  /** Threads whose run a spend cap refused; see `runDeferred`. */
  private readonly deferred = new Set<string>();
  private disposed = false;
  lastError: string | null = null;

  constructor(
    private readonly deps: {
      sdk: () => Sdk;
      db: Database;
      inference: Inference;
      model: () => Promise<ModelChoice>;
      /**
       * How the thread's agent reported its latest turn and the status that
       * reads as, or null when it didn't report.
       */
      report?: (threadId: string) => {
        report: AgentReport;
        status: Pick<StoredAnalysis, "recap" | "state" | "ask">;
        /** Artifact/PR URLs included on a completed recap. */
        links?: readonly string[];
      } | null;
      /** Workstreams, for settling a thread's workstream with its goal. */
      workstreams?: {
        workstreams(): Workstream[];
        assignment(threadId: string): WorkstreamAssignment;
        project(projectId: string): Promise<string | null>;
        apply(
          threadId: string,
          answer: WorkstreamChoiceOutput,
          basis: string,
          traceId: string | null,
        ): void;
      };
      /** Where the thread is listed, so its title needn't repeat it. */
      listing?: (thread: {
        id: string;
        parentThreadId?: string | null;
      }) => ThreadListing;
      /** Active child threads coordinated by this thread, for full-mode scope context. */
      childThreads?: (threadId: string) => readonly string[];
      /** Asks where a thread belongs (see `WorkstreamChoice`). */
      workstreamChoice?: {
        question(
          thread: ChoiceThread,
          requests: readonly string[],
          options?: { force?: boolean; digest?: string | null },
        ): Promise<ChoiceQuestion | null>;
        ask(
          threadId: string,
          question: ChoiceQuestion,
          options: { label: string },
        ): Promise<{ answer: WorkstreamChoiceOutput; traceId: string | null }>;
      };
      /** Pull requests already linked to the thread, skipped as candidates and supplied as title/goal context. */
      linkedPullRequests?: (threadId: string) => readonly KnownPullRequest[];
      /** Tracked pull requests across Workstreams, used to enrich candidates and resolve shorthand PR mentions. */
      knownPullRequests?: () => readonly KnownPullRequest[];
      /** Fetches GitHub metadata for candidate pull request URLs not already tracked. */
      githubContext?: (
        text: string,
        thread: { id: string; environmentId?: string | null },
      ) => Promise<GitHubItemContext[]>;
      /** Links pull requests that turn-end judged relevant to the thread's task. */
      trackPullRequests?: (threadId: string, urls: readonly string[]) => void;
      /** Whether fallback suggested next actions should be synthesized (recaps enabled). */
      suggestNextEnabled?: () => boolean;
      /** Whether the thread currently has an open interactive Workstreams card. */
      hasPendingCard?: (threadId: string) => boolean;
      /** A thread's stored analysis changed. */
      onChange: (threadId: string) => void;
      /** A new result was stored for the thread's current turn. */
      onResult?: (threadId: string, result: StoredAnalysis) => void;
      log: (message: string) => void;
      info?: (message: string) => void;
      now?: () => number;
    },
  ) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  dispose(): void {
    this.disposed = true;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.waiting.length = 0;
  }

  /**
   * Stored results for visible, non-archived threads. Archived threads keep
   * theirs available for subject lookup but aren't sent to clients.
   */
  all(): Record<string, StoredAnalysis> {
    return this
      .read(`SELECT a.thread_id, a.result, a.next_dismissed_revision FROM ws_seen_thread t
         CROSS JOIN ws_analysis a ON t.thread_id = a.thread_id`);
  }

  forThreads(threadIds: readonly string[]): Record<string, StoredAnalysis> {
    return this.read(
      `SELECT thread_id, result, next_dismissed_revision FROM ws_analysis WHERE thread_id IN (SELECT value FROM json_each(?))`,
      JSON.stringify(threadIds),
    );
  }

  private read(
    sql: string,
    ...params: string[]
  ): Record<string, StoredAnalysis> {
    const out: Record<string, StoredAnalysis> = {};
    for (const row of this.deps.db.prepare(sql).all(...params) as {
      thread_id: string;
      result: string;
      next_dismissed_revision?: number | null;
    }[]) {
      const parsed = readResult(row.result, row.next_dismissed_revision);
      if (parsed) out[row.thread_id] = parsed;
    }
    return out;
  }

  /**
   * How many visible threads' latest analyzed turns the agent reported
   * itself, of those analyzed since reports were recorded. Measures whether
   * agents report without being asked, which decides whether recap
   * corrections are still worth their extra turns.
   */
  coverage(): { reported: number; analyzed: number } {
    let reported = 0;
    let analyzed = 0;
    for (const result of Object.values(this.all())) {
      if (result.reported === undefined) continue;
      analyzed++;
      if (result.reported) reported++;
    }
    return { reported, analyzed };
  }

  get(threadId: string): StoredAnalysis | undefined {
    const row = this.deps.db
      .prepare(
        "SELECT result, next_dismissed_revision FROM ws_analysis WHERE thread_id = ?",
      )
      .get(threadId) as
      { result: string; next_dismissed_revision?: number | null } | undefined;
    return row
      ? readResult(row.result, row.next_dismissed_revision)
      : undefined;
  }

  /** Hides the fallback composer crown for this analysis revision on every client. */
  dismissNext(threadId: string, revision: number): void {
    const stored = this.get(threadId);
    if (!stored || stored.revision !== revision)
      throw new UserError("These suggested actions are no longer current.");
    this.deps.db
      .prepare(
        "UPDATE ws_analysis SET next_dismissed_revision = ? WHERE thread_id = ? AND revision = ?",
      )
      .run(revision, threadId, revision);
    this.deps.onChange(threadId);
  }

  /**
   * Sends one of the current analysis's fallback suggested next actions as the
   * user's message, after confirming the revision is still current and no
   * interactive card opened meanwhile.
   */
  async sendNext(
    threadId: string,
    revision: number,
    action: string,
  ): Promise<void> {
    const stored = this.get(threadId);
    if (!stored || stored.revision !== revision || stored.reported)
      throw new UserError("These suggested actions are no longer current.");
    const offered = stored.next ?? [];
    if (
      !offered.some((suggestion) =>
        typeof suggestion === "string"
          ? suggestion === action
          : suggestion.message === action,
      )
    )
      throw new UserError("This action is no longer offered.");
    const thread = await this.deps
      .sdk()
      .threads.get({ threadId })
      .catch(() => null);
    if (
      !thread ||
      !isCurrent(stored, thread) ||
      Boolean(
        (thread as { hasPendingInteraction?: boolean }).hasPendingInteraction,
      ) ||
      Boolean(this.deps.hasPendingCard?.(threadId))
    )
      throw new UserError("These suggested actions are no longer current.");
    await this.deps.sdk().threads.send({
      threadId,
      mode: "queue-if-active",
      input: [{ type: "text", text: action, mentions: [] }],
    });
  }

  /** Schedules analysis after a turn completes. */
  onIdle(
    thread: { id: string; latestAttentionAt: number },
    lastAssistantText: string | null,
  ): void {
    const threadId = thread.id;
    this.lastText.set(threadId, {
      revision: thread.latestAttentionAt,
      text: lastAssistantText,
    });
    this.schedule(threadId, DEBOUNCE_MS);
  }

  /** A new turn started: whatever was scheduled would describe the old one. */
  onActive(threadId: string): void {
    this.epochs.set(threadId, (this.epochs.get(threadId) ?? 0) + 1);
    const timer = this.timers.get(threadId);
    if (timer) clearTimeout(timer);
    this.timers.delete(threadId);
    this.lastText.delete(threadId);
  }

  forget(threadId: string): void {
    this.onActive(threadId);
    this.forgotten.add(threadId);
    this.rerun.delete(threadId);
    this.failures.delete(threadId);
    this.deferred.delete(threadId);
    this.deps.db
      .prepare("DELETE FROM ws_analysis WHERE thread_id = ?")
      .run(threadId);
  }

  /**
   * Queues every idle thread whose revision is newer than its stored result,
   * which covers turns that finished while the plugin was offline.
   */
  catchUp(threads: readonly InventoryThread[]): number {
    const idle = threads.filter((thread) => thread.status === "idle");
    // Only these threads' results are read; archived history stays unparsed.
    const stored = new Map(
      (
        this.deps.db
          .prepare(
            "SELECT thread_id, revision, result FROM ws_analysis WHERE thread_id IN (SELECT value FROM json_each(?))",
          )
          .all(JSON.stringify(idle.map((thread) => thread.id))) as {
          thread_id: string;
          revision: number;
          result: string;
        }[]
      ).map((row) => {
        const result = readResult(row.result);
        return [
          row.thread_id,
          {
            revision: row.revision,
            needsWorkstreamRetry: Boolean(result?.workstreamError),
            needsGoal: result?.goal === undefined,
          },
        ] as const;
      }),
    );
    const now = this.now();
    let queued = 0;
    for (const thread of idle) {
      const previous = stored.get(thread.id);
      // A thread that never had a workstream is settled even when its latest
      // turn was analyzed, for example after the plugin first loads.
      const unworkstreamed =
        this.deps.workstreams !== undefined &&
        thread.parentThreadId === null &&
        this.deps.workstreams.assignment(thread.id).provenance === null;
      if (
        previous &&
        previous.revision >= thread.latestAttentionAt &&
        !previous.needsWorkstreamRetry &&
        !previous.needsGoal &&
        !unworkstreamed
      )
        continue;
      const failed = this.failures.get(thread.id);
      if (
        failed &&
        failed.revision === thread.latestAttentionAt &&
        (failed.count >= MAX_ATTEMPTS ||
          now - failed.at < RETRY_AFTER_MS * 2 ** (failed.count - 1))
      )
        continue;
      if (this.timers.has(thread.id) || this.running.has(thread.id)) continue;
      if (this.waiting.includes(thread.id)) continue;
      // Its run would be refused again; the lift queues it.
      if (this.deferred.has(thread.id)) continue;
      if (unworkstreamed) this.settleWorkstream.add(thread.id);
      this.waiting.push(thread.id);
      queued++;
    }
    this.pump();
    return queued;
  }

  /**
   * A spend pause lifted: queues the threads whose runs it refused. Each run
   * decides afresh what its thread needs, so one that needs nothing by now
   * asks nothing.
   */
  runDeferred(): number {
    const threads = [...this.deferred];
    this.deferred.clear();
    let queued = 0;
    for (const threadId of threads) {
      if (this.timers.has(threadId) || this.waiting.includes(threadId))
        continue;
      this.waiting.push(threadId);
      queued++;
    }
    this.pump();
    return queued;
  }

  /**
   * Settles one thread now with a full run, regardless of its stored
   * revision: `bb workstreams analyze`, and handing a workstream back to
   * Workstreams ("Automatic").
   */
  async analyzeNow(threadId: string): Promise<StoredAnalysis | null> {
    return this.run(threadId, true);
  }

  /**
   * A workstream choice preview shares production evidence and parsing but
   * writes no facts.
   */
  async previewWorkstream(threadId: string, options: { within?: string } = {}) {
    const sdk = this.deps.sdk();
    const thread = await sdk.threads.get({ threadId });
    const workstreams = this.deps.workstreams;
    const placement = this.deps.workstreamChoice;
    if (
      !workstreams ||
      !placement ||
      thread.archivedAt !== null ||
      thread.visibility === "hidden"
    )
      throw new Error("That thread is unavailable for classification.");
    const evidence = threadEvidence(thread);
    const assignment = workstreams.assignment(threadId);
    if (assignment.provenance === "manual" && !options.within)
      throw new Error("A workstream you chose stays.");
    const assignmentKey = assignmentEvidence(assignment);
    const context = await this.context(thread);
    const question = await placement.question(
      { ...thread, sourceThreadId: context.sourceThreadId },
      context.requests.map((r) => r.text),
      { digest: this.get(threadId)?.digest ?? null, force: true, ...options },
    );
    if (!question) throw new Error("The thread has no request to place.");
    const title = displayTitle(thread);
    const { answer, traceId } = await placement.ask(threadId, question, {
      label: `Workstream choice: ${title}`,
    });
    this.deps.inference.annotate(traceId, {
      application: "preview only: no facts changed",
    });
    return {
      threadId,
      title,
      from: assignment.label,
      evidence,
      assignmentKey,
      traceId,
      projectHint: question.input.project,
      basis: question.basis,
      answer,
    };
  }

  private schedule(threadId: string, delay: number): void {
    if (this.disposed) return;
    const existing = this.timers.get(threadId);
    if (existing) clearTimeout(existing);
    this.timers.set(
      threadId,
      setTimeout(() => {
        this.timers.delete(threadId);
        if (!this.waiting.includes(threadId)) this.waiting.unshift(threadId);
        this.pump();
      }, delay),
    );
  }

  private pump(): void {
    while (
      !this.disposed &&
      this.inFlight < CONCURRENCY &&
      this.waiting.length > 0
    ) {
      const threadId = this.waiting.shift()!;
      // Run again once the in-flight run finishes; it read the older turn.
      if (this.running.has(threadId)) {
        this.rerun.add(threadId);
        continue;
      }
      void this.run(threadId, false).finally(() => {
        if (this.rerun.delete(threadId) && !this.waiting.includes(threadId))
          this.waiting.unshift(threadId);
        this.pump();
      });
    }
  }

  private async run(
    threadId: string,
    force: boolean,
  ): Promise<StoredAnalysis | null> {
    this.running.set(threadId, (this.running.get(threadId) ?? 0) + 1);
    this.inFlight++;
    let revision = -1;
    const epoch = (this.epochs.get(threadId) ?? 0) + 1;
    this.epochs.set(threadId, epoch);
    this.deferred.delete(threadId);
    /** Whether this run took the thread's place in `settleWorkstream`. */
    let settling = false;
    try {
      const sdk = this.deps.sdk();
      const thread = await sdk.threads.get({ threadId });
      if (
        thread.archivedAt !== null ||
        thread.visibility === "hidden" ||
        (!force && thread.status !== "idle")
      )
        return null;
      revision = thread.latestAttentionAt ?? thread.updatedAt;
      const evidence = threadEvidence(thread);
      const assignment = this.deps.workstreams
        ? assignmentEvidence(this.deps.workstreams.assignment(threadId))
        : null;
      const tree = this.deps.workstreams
        ? JSON.stringify(this.deps.workstreams.workstreams())
        : null;
      const previous = this.get(threadId);
      if (
        !force &&
        previous &&
        previous.revision >= revision &&
        !previous.workstreamError &&
        previous.goal !== undefined &&
        !this.settleWorkstream.has(threadId)
      )
        return previous;
      // A run only to give an already-analyzed thread its first workstream
      // leaves the turn's goal and status as they were.
      settling = this.settleWorkstream.delete(threadId);
      const workstreamOnly =
        settling &&
        !force &&
        previous !== undefined &&
        previous.goal !== undefined &&
        previous.revision >= revision;

      const started = this.now();
      if (this.disposed || this.forgotten.has(threadId)) return null;
      const context = await this.context(thread);
      const reported = this.deps.report?.(threadId) ?? null;
      // Requests already titled from need no second look at the title.
      const settled = previous?.requestsKey === context.requestsKey;
      const placing =
        this.deps.workstreamChoice && this.placement(thread.id).isTask
          ? await this.deps.workstreamChoice.question(
              { ...thread, sourceThreadId: context.sourceThreadId },
              context.requests.map((r) => r.text),
              { digest: previous?.digest ?? null },
            )
          : null;
      const full = force || !settled || previous?.goal === undefined;
      // Whether the turn needs describing, or only its workstream (a thread's
      // first workstream after an earlier analysis), or nothing new at all.
      const describe =
        !(workstreamOnly && previous) && !(!full && reported && previous);
      // One call per turn: the description settles the workstream with it. Only a
      // turn that needs no description asks the workstream on its own.
      const joint = describe && placing && !placing.settled ? placing : null;
      const placed =
        placing && !joint
          ? this.deps
              .workstreamChoice!.ask(threadId, placing, {
                label: displayTitle(thread),
              })
              .then(
                (value) => ({ ok: true as const, ...value }),
                (error: unknown) => ({
                  ok: false as const,
                  error: error instanceof Error ? error.message : String(error),
                  refused: error instanceof SpendCapError ? error : null,
                }),
              )
          : null;
      let result: StoredAnalysis;
      /** Why this run's own answer gave no usable workstream, when it didn't. */
      let invalidWorkstream: string | undefined;
      let workstreamAnswer: WorkstreamChoiceOutput | null = null;
      let workstreamTraceId: string | null = null;
      let trackedPullRequests: readonly string[] = [];
      if (!describe && workstreamOnly && previous) {
        // Only the workstream was missing; the turn's goal and status stand.
        const { nextDismissed: _, ...carried } = previous;
        result = carried;
      } else if (!describe && previous && reported) {
        // Nothing new to settle, and the agent said how the turn ended.
        // Keep `carried.at` tied to `carried.model`'s last real run so debug
        // state does not report a skipped turn as a fresh model analysis.
        const { next: _oldNext, nextDismissed: _, ...carried } = previous;
        result = {
          ...carried,
          ...reported.status,
          reported: true,
          revision,
          traceId: null,
        };
      } else {
        const titledBy = this.titledBy(thread);
        const linkedItems = this.deps.linkedPullRequests?.(threadId) ?? [];
        const linkedUrls = new Set(linkedItems.map((pr) => pr.url));
        const knownPullRequests = this.deps.knownPullRequests?.() ?? [];
        const isNewTurn =
          previous === undefined || revision > previous.revision;
        const candidateTexts: string[] = [];
        if (this.deps.trackPullRequests) {
          if (full && (!settled || force) && context.requests.length > 0) {
            if (previous === undefined)
              candidateTexts.push(...context.requests.map((r) => r.text));
            else candidateTexts.push(context.requests.at(-1)!.text);
          }
          if (isNewTurn || force) {
            if (reported?.links?.length) candidateTexts.push(...reported.links);
            if (context.lastAssistantText)
              candidateTexts.push(context.lastAssistantText);
          }
        }
        let pullRequests =
          candidateTexts.length > 0
            ? pullRequestCandidatesFromText(candidateTexts, {
                linked: linkedUrls,
                knownPullRequests,
              })
            : [];
        const unenrichedUrls = pullRequests
          .filter((pr) => !pr.title)
          .map((pr) => pr.url);
        if (unenrichedUrls.length > 0 && this.deps.githubContext) {
          const fetched = await this.deps
            .githubContext(unenrichedUrls.join(" "), thread)
            .catch(() => []);
          if (this.disposed || this.forgotten.has(threadId)) return null;
          if (fetched.length > 0)
            pullRequests = pullRequestCandidatesFromText(candidateTexts, {
              linked: linkedUrls,
              knownPullRequests,
              githubContext: fetched,
            });
        }
        const hasPendingCard =
          Boolean(
            (thread as { hasPendingInteraction?: boolean })
              .hasPendingInteraction,
          ) || Boolean(this.deps.hasPendingCard?.(threadId));
        const suggestNext =
          reported === null &&
          !hasPendingCard &&
          Boolean(context.lastAssistantText?.trim()) &&
          (this.deps.suggestNextEnabled?.() ?? false);
        const children = full ? (this.deps.childThreads?.(threadId) ?? []) : [];
        const input: TurnEndInput = {
          title: displayTitle(thread),
          titledBy,
          preserveTitle:
            !force &&
            (settled ||
              (previous !== undefined && previous.revision >= revision)),
          goal: previous?.goal ?? null,
          digest: previous?.digest ?? null,
          continuation: full
            ? await this.continuation(
                thread.id,
                context.sourceThreadId,
                context.requests,
              )
            : null,
          listing: full ? (this.deps.listing?.(thread) ?? null) : null,
          ...(children.length > 0 ? { children } : {}),
          requests: context.requests,
          lastAssistantText: context.lastAssistantText,
          report: reported?.report ?? null,
          ...(suggestNext ? { suggestNext: true } : {}),
          mode: full ? "full" : "status",
          choice: joint?.input ?? null,
          ...(full && linkedItems.length > 0
            ? { linkedPullRequests: linkedItems }
            : {}),
          ...(pullRequests.length > 0 ? { pullRequests } : {}),
        };
        const model = await this.deps.model();
        const asked = this.now();
        const { value: output, traceId } = await this.deps.inference.run(
          "turn-end",
          input,
          {
            model,
            threadId,
            label: input.title,
            links: [{ kind: "thread", ref: threadId }],
          },
        );
        this.deps.info?.(
          `Analyzed ${threadId}: context ${asked - started} ms, model ${this.now() - asked} ms`,
        );
        const status = reported?.status ?? output.status!;
        // Without a new title the thread keeps its own: one Workstreams wrote
        // or you gave it, or else the title last settled for it, which a turn
        // that started meanwhile kept from being applied.
        const kept =
          input.preserveTitle ||
          titledBy === "workstreams" ||
          titledBy === "you"
            ? input.title
            : (previous?.title ?? null);
        result = {
          ...status,
          title: full ? (output.title ?? kept) : (previous?.title ?? null),
          goal: full
            ? (output.goal ?? previous?.goal ?? null)
            : (previous?.goal ?? null),
          digest: full
            ? (output.digest ?? previous?.digest ?? null)
            : (previous?.digest ?? null),
          reported: reported !== null,
          requestsKey: full
            ? context.requestsKey
            : (previous?.requestsKey ?? null),
          ...(output.next && output.next.length > 0
            ? { next: output.next }
            : {}),
          revision,
          at: this.now(),
          model: modelLabel(model),
          traceId,
        };
        invalidWorkstream = output.workstreamError;
        if (joint && output.workstream) {
          workstreamAnswer = output.workstream;
          workstreamTraceId = traceId;
        }
        if (output.trackPullRequests && output.trackPullRequests.length > 0)
          trackedPullRequests = output.trackPullRequests;
      }
      const workstreamChoice = await placed;
      // A refused choice is no failed one: the whole run waits for the lift.
      if (workstreamChoice && !workstreamChoice.ok && workstreamChoice.refused)
        throw workstreamChoice.refused;
      // A failed or invalid workstream is retried with backoff; a result carried
      // over keeps no older failure.
      const { workstreamError: _carried, ...current } = result;
      const workstreamError =
        workstreamChoice && !workstreamChoice.ok
          ? workstreamChoice.error
          : invalidWorkstream;
      result = workstreamError ? { ...current, workstreamError } : current;
      if (workstreamChoice?.ok) {
        workstreamAnswer = workstreamChoice.answer;
        workstreamTraceId = workstreamChoice.traceId;
      }
      if (this.disposed || this.forgotten.has(threadId)) return null;
      const projectIsCurrent =
        !placing ||
        !this.deps.workstreams ||
        (await this.deps.workstreams.project(thread.projectId)) ===
          placing.input.project;
      const live = await sdk.threads.get({ threadId }).catch(() => null);
      if (
        !live ||
        !projectIsCurrent ||
        this.disposed ||
        this.forgotten.has(threadId) ||
        this.epochs.get(threadId) !== epoch ||
        threadEvidence(live) !== evidence ||
        (this.deps.workstreams &&
          (assignmentEvidence(this.deps.workstreams.assignment(threadId)) !==
            assignment ||
            JSON.stringify(this.deps.workstreams.workstreams()) !== tree))
      ) {
        for (const id of [result.traceId, workstreamTraceId])
          this.deps.inference.annotate(id, {
            application:
              "discarded: thread, assignment, or catalog evidence changed",
            evidenceRevision: revision,
          });
        if (
          live?.status === "idle" &&
          !this.disposed &&
          !this.forgotten.has(threadId)
        )
          this.schedule(threadId, DEBOUNCE_MS);
        return null;
      }
      // Application is synchronous after the live check: no newer correction
      // can interleave with these writes on the event loop.
      // Never let a slower run for an older turn replace a newer result.
      const stored = this.deps.db
        .prepare(
          `INSERT INTO ws_analysis (thread_id, revision, at, result, next_dismissed_revision) VALUES (?, ?, ?, ?, NULL)
           ON CONFLICT(thread_id) DO UPDATE SET
             revision = excluded.revision,
             at = excluded.at,
             result = excluded.result,
             next_dismissed_revision = CASE
               WHEN excluded.revision > ws_analysis.revision THEN NULL
               ELSE ws_analysis.next_dismissed_revision
             END
           WHERE excluded.revision >= ws_analysis.revision`,
        )
        .run(threadId, revision, result.at, JSON.stringify(result));
      this.deps.inference.annotate(
        result.traceId,
        stored.changes > 0
          ? { storedForRevision: revision, evidenceRevision: revision }
          : { stored: "no: a newer turn's analysis was already stored" },
      );
      if (stored.changes > 0 && workstreamAnswer && placing)
        // Settling the workstream from these requests records them as its basis,
        // so a later turn without a new request doesn't ask again.
        this.deps.workstreams?.apply(
          threadId,
          workstreamAnswer,
          placing.basis,
          workstreamTraceId,
        );
      if (stored.changes > 0 && trackedPullRequests.length > 0)
        this.deps.trackPullRequests?.(threadId, trackedPullRequests);
      if (result.workstreamError) {
        const failed = this.failures.get(threadId);
        const count = failed?.revision === revision ? failed.count + 1 : 1;
        this.failures.set(threadId, { revision, count, at: this.now() });
        this.deps.inference.annotate(result.traceId, {
          workstream: "not settled: placement failed; bounded backoff retry",
        });
        if (count < MAX_ATTEMPTS)
          this.schedule(threadId, RETRY_AFTER_MS * 2 ** (count - 1));
      } else this.failures.delete(threadId);
      if ((this.lastText.get(threadId)?.revision ?? Infinity) <= revision)
        this.lastText.delete(threadId);
      this.lastError = null;
      this.deps.onChange(threadId);
      if (stored.changes > 0 && !workstreamOnly)
        this.deps.onResult?.(threadId, result);
      return result;
    } catch (error) {
      if (error instanceof SpendCapError) {
        // The run the lift queues is not forced, and would return a stored
        // result that is current without asking. A forced run was asked to
        // settle the thread now (its workstream was just handed back), so
        // that run settles the workstream too.
        if (settling || force) this.settleWorkstream.add(threadId);
        if (!this.disposed && !this.forgotten.has(threadId))
          this.deferred.add(threadId);
        if (force) throw error;
        return null;
      }
      const previous = this.failures.get(threadId);
      this.failures.set(threadId, {
        revision,
        count: previous?.revision === revision ? previous.count + 1 : 1,
        at: this.now(),
      });
      this.lastError = error instanceof Error ? error.message : String(error);
      this.deps.log(`Analysis failed for ${threadId}: ${this.lastError}`);
      if (force) throw error;
      return null;
    } finally {
      this.inFlight--;
      const left = (this.running.get(threadId) ?? 1) - 1;
      if (left > 0) this.running.set(threadId, left);
      else this.running.delete(threadId);
    }
  }

  /** The requests and the agent's last reply, bounded for the prompt. */
  private async context(
    thread: Awaited<ReturnType<Sdk["threads"]["get"]>>,
  ): Promise<{
    requests: DescriptionInput["requests"];
    requestsKey: string;
    sourceThreadId: string | null;
    lastAssistantText: string | null;
  }> {
    const sdk = this.deps.sdk();
    const [history, first] = await Promise.all([
      sdk.threads.promptHistory({ threadId: thread.id, limit: "50" }),
      sdk.threads.events.list({
        threadId: thread.id,
        types: ["client/turn/requested"],
        order: "asc",
        limit: "4",
      }),
    ]);
    const firstRequest = openingOf(first) ?? "";
    const [clean, cleanFirst] = await Promise.all([
      withoutSubagentDeliveries(
        sdk,
        thread.id,
        history.map((prompt) => inputText(prompt.input)),
      ),
      withoutSubagentDeliveries(sdk, thread.id, [firstRequest]),
    ]);
    const opening = cleanFirst[0] ?? "";
    const recent = clean.filter(isSubstantiveRequest).slice(0, 6).reverse();
    const substantiveOpening = isSubstantiveRequest(opening) ? opening : "";
    const requests = [
      ...(substantiveOpening && !recent.includes(substantiveOpening)
        ? [{ text: substantiveOpening, initial: true }]
        : []),
      ...recent.map((text) => ({ text, initial: text === substantiveOpening })),
    ];
    // The idle event's text describes its own turn only; otherwise read the
    // latest output.
    const cached = this.lastText.get(thread.id);
    let lastAssistantText =
      cached && cached.revision === thread.latestAttentionAt
        ? cached.text
        : null;
    if (lastAssistantText === null)
      lastAssistantText = (await sdk.threads.output({ threadId: thread.id }))
        .output;
    return {
      requests,
      requestsKey: createHash("sha256")
        .update(JSON.stringify(requests.map((r) => r.text)))
        .digest("hex"),
      sourceThreadId: thread.sourceThreadId ?? senderOfStart(first),
      lastAssistantText,
    };
  }

  /** Continuations retain bounded intent, not an entire foreign transcript. */
  private async continuation(
    threadId: string,
    sourceThreadId: string | null,
    requests: DescriptionInput["requests"],
  ): Promise<string | null> {
    const referenced = continuationThreadId(
      sourceThreadId,
      requests.map((request) => request.text),
    );
    if (!referenced || referenced === threadId) return null;
    const stored = this.get(referenced);
    try {
      const sdk = this.deps.sdk();
      const first = await sdk.threads.events.list({
        threadId: referenced,
        types: ["client/turn/requested"],
        order: "asc",
        limit: "4",
      });
      return openingOf(first)?.slice(0, 1800) ?? stored?.title ?? null;
    } catch {
      return stored?.title ?? null;
    }
  }

  /** Who gave the thread its current title (see `TitledBy`). */
  private titledBy(thread: { id: string; title: string | null }): TitledBy {
    if (thread.title === null) return "none";
    const record = observeThreadTitle(this.deps.db, thread.id, thread.title);
    if (record.locked) return "you";
    return record.written === thread.title ? "workstreams" : "other";
  }

  /**
   * The thread's workstream is the section of the thread at the top of its
   * tree, walked through the reconciler's snapshot of parent links.
   */
  private placement(threadId: string): {
    sectionId: string | null;
    isTask: boolean;
  } {
    const lookup = this.deps.db.prepare(
      "SELECT section_id, parent_thread_id FROM ws_seen_thread WHERE thread_id = ?",
    );
    let current = lookup.get(threadId) as
      | { section_id: string | null; parent_thread_id: string | null }
      | undefined;
    if (!current) return { sectionId: null, isTask: true };
    const isTask =
      current.parent_thread_id === null ||
      lookup.get(current.parent_thread_id) === undefined;
    const seen = new Set([threadId]);
    while (current.parent_thread_id && !seen.has(current.parent_thread_id)) {
      seen.add(current.parent_thread_id);
      const parent = lookup.get(current.parent_thread_id) as
        typeof current | undefined;
      if (!parent) break;
      current = parent;
    }
    return { sectionId: current.section_id, isTask };
  }
}
