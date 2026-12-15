import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { isCurrent } from "../domain/analysis.ts";
import { analysisArchiveId } from "../domain/recap.ts";
import type { Analyzer } from "./analyzer.ts";
import type { AgentRecaps } from "./recap.ts";
import { UserError } from "./service.ts";

type Sdk = BbPluginApi["sdk"];
type Thread = Awaited<ReturnType<Sdk["threads"]["list"]>>[number];
type ThreadOwners = Pick<
  Thread,
  "id" | "parentThreadId" | "lifecycleOwnerThreadId"
>;

function archiveIdle(thread: Thread): boolean {
  return (
    thread.status === "idle" &&
    thread.runtime.displayStatus === "idle" &&
    thread.queuedWork === "none" &&
    !thread.hasPendingInteraction &&
    Object.values(thread.activity).every((count) => count === 0)
  );
}

/**
 * Archive from the recap card or fallback composer crown. A thread qualifies
 * when its latest turn has a complete agent recap — or, when no agent recap
 * was reported and recaps are enabled, a current turn-end analysis inferred
 * complete — and neither the thread nor any child or lifecycle dependent has
 * outstanding work. Workstreams never archives on its own.
 */
export class RecapArchive {
  /** Known owner links (`parentThreadId`, `lifecycleOwnerThreadId`) per thread. */
  private readonly owners = new Map<string, readonly string[]>();
  /** Ancestor thread IDs queued for one coalesced eligibility notice this tick. */
  private readonly pending = new Set<string>();
  private queued = false;
  private disposed = false;

  constructor(
    private readonly deps: {
      sdk: () => Sdk;
      recaps: AgentRecaps;
      analyzer: Analyzer;
      /** Fallback visible-thread parent lookup before an inventory read runs. */
      parentOf?: (threadId: string) => string | null;
      /** Whether recap UI is enabled in Settings (gates inferred-complete Archive). */
      recapEnabled?: () => boolean;
      /** Whether the thread currently has an open interactive Workstreams card. */
      hasPendingCard?: (threadId: string) => boolean;
      /** Called once per tick when a thread's archive eligibility may have changed. */
      onEligibilityChange?: (threadId: string) => void;
    },
  ) {}

  private recordOwners(thread: ThreadOwners): void {
    const links: string[] = [];
    if (thread.parentThreadId) links.push(thread.parentThreadId);
    if (
      thread.lifecycleOwnerThreadId &&
      thread.lifecycleOwnerThreadId !== thread.parentThreadId
    )
      links.push(thread.lifecycleOwnerThreadId);
    if (links.length) this.owners.set(thread.id, links);
    else this.owners.delete(thread.id);
  }

  private offerTarget(thread: Thread): string | null {
    const recap = this.deps.recaps.get(thread.id)?.recap;
    if (recap) return recap.state === "complete" ? recap.id : null;
    if (!(this.deps.recapEnabled?.() ?? true)) return null;
    const analysis = this.deps.analyzer.get(thread.id);
    if (
      isCurrent(analysis, thread) &&
      !analysis.reported &&
      analysis.state === "complete"
    )
      return analysisArchiveId(analysis.revision);
    return null;
  }

  private hasOfferableRecap(threadId: string): boolean {
    const recap = this.deps.recaps.get(threadId)?.recap;
    if (recap) return recap.state === "complete";
    if (!(this.deps.recapEnabled?.() ?? true)) return false;
    const analysis = this.deps.analyzer.get(threadId);
    return Boolean(
      analysis && !analysis.reported && analysis.state === "complete",
    );
  }

  private ancestorsOf(threadId: string): string[] {
    const ancestors: string[] = [];
    const seen = new Set([threadId]);
    const queue = [threadId];
    while (queue.length) {
      const id = queue.pop()!;
      const links = this.owners.get(id);
      const next =
        links ??
        (() => {
          const parent = this.deps.parentOf?.(id);
          return parent ? [parent] : [];
        })();
      for (const owner of next) {
        if (seen.has(owner)) continue;
        seen.add(owner);
        ancestors.push(owner);
        queue.push(owner);
      }
    }
    return ancestors;
  }

  private scheduleNotice(threadId: string): void {
    if (this.disposed || !this.deps.onEligibilityChange) return;
    if (!this.hasOfferableRecap(threadId)) return;
    this.pending.add(threadId);
    if (this.queued) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      if (this.disposed) return;
      const ids = [...this.pending];
      this.pending.clear();
      for (const id of ids) this.deps.onEligibilityChange?.(id);
    });
  }

  /**
   * Observes a thread lifecycle or state event, keeping owner links current
   * and notifying ancestors whose offerable recap may have gained or lost
   * Archive eligibility.
   */
  onThread(
    thread: ThreadOwners,
    options?: {
      /** Drop cached owner links after notifying ancestors (archived/deleted). */
      removed?: boolean;
      /** Also notify the thread itself (for its own idle/active/interaction changes). */
      includeSelf?: boolean;
      /** Record owner links without publishing (e.g. a hidden dependent going idle). */
      silent?: boolean;
    },
  ): void {
    this.recordOwners(thread);
    if (!options?.silent) {
      for (const ancestor of this.ancestorsOf(thread.id))
        this.scheduleNotice(ancestor);
      if (options?.includeSelf) this.scheduleNotice(thread.id);
    }
    if (options?.removed) this.owners.delete(thread.id);
  }

  /** Notifies ancestors (and optionally the thread itself) when a recap or analysis changes. */
  onCompletionChange(
    threadId: string,
    options?: { includeSelf?: boolean },
  ): void {
    for (const ancestor of this.ancestorsOf(threadId))
      this.scheduleNotice(ancestor);
    if (options?.includeSelf) this.scheduleNotice(threadId);
  }

  dispose(): void {
    this.disposed = true;
    this.pending.clear();
  }

  private async inventory(): Promise<Thread[]> {
    const threads: Thread[] = [];
    for (let offset = 0; ; offset += 100) {
      const page = await this.deps.sdk().threads.list({
        archived: false,
        includeHidden: true,
        limit: 100,
        offset,
      });
      threads.push(...page);
      if (page.length < 100) {
        for (const thread of threads) this.recordOwners(thread);
        return threads;
      }
    }
  }

  /** A dependent is finished by its own recap, or else its current analysis. */
  private finished(thread: Thread): boolean {
    const recap = this.deps.recaps.get(thread.id)?.recap;
    if (recap) return recap.state === "complete";
    const analysis = this.deps.analyzer.get(thread.id);
    return isCurrent(analysis, thread) && analysis.state === "complete";
  }

  private async eligible(
    thread: Thread,
    threads: Thread[],
    recapId: string,
  ): Promise<boolean> {
    if (
      this.offerTarget(thread) !== recapId ||
      thread.archivedAt !== null ||
      thread.visibility === "hidden" ||
      !archiveIdle(thread) ||
      Boolean(this.deps.hasPendingCard?.(thread.id))
    )
      return false;

    const family = new Set([thread.id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const child of threads) {
        if (
          !family.has(child.id) &&
          ((child.parentThreadId && family.has(child.parentThreadId)) ||
            (child.lifecycleOwnerThreadId &&
              family.has(child.lifecycleOwnerThreadId)))
        ) {
          family.add(child.id);
          changed = true;
        }
      }
    }
    for (const member of threads.filter((t) => family.has(t.id))) {
      if (!archiveIdle(member)) return false;
      // Archiving cascades, so dependents need completion evidence. Hidden
      // workers have none.
      if (
        member.id !== thread.id &&
        (member.visibility === "hidden" || !this.finished(member))
      )
        return false;
      const timeline = await this.deps.sdk().threads.timeline({
        threadId: member.id,
        segmentLimit: "1",
        deferContent: "true",
      });
      const goal = timeline.extensionStates?.["provider-codex/goal"];
      if (
        (goal != null &&
          !(
            typeof goal === "object" &&
            "status" in goal &&
            goal.status === "complete"
          )) ||
        timeline.pendingTodos?.items.some((item) => item.status !== "completed")
      )
        return false;
    }
    return true;
  }

  async status(threadId: string): Promise<{ recapId: string | null }> {
    if (!this.hasOfferableRecap(threadId)) return { recapId: null };
    try {
      const threads = await this.inventory();
      const thread = threads.find((t) => t.id === threadId);
      const targetId = thread ? this.offerTarget(thread) : null;
      return {
        recapId:
          thread && targetId && (await this.eligible(thread, threads, targetId))
            ? targetId
            : null,
      };
    } catch {
      // Unknown outstanding work hides Archive, not the rest of the card.
      return { recapId: null };
    }
  }

  async archive(threadId: string, recapId: string) {
    const stale = () =>
      new UserError(
        "This thread has outstanding work, or its recap is no longer current.",
      );
    // Two passes: work can start while the first one reads timelines.
    const threads = await this.inventory();
    const thread = threads.find((t) => t.id === threadId);
    if (!thread || !(await this.eligible(thread, threads, recapId)))
      throw stale();
    const fresh = await this.inventory();
    const current = fresh.find((t) => t.id === threadId);
    if (!current || !(await this.eligible(current, fresh, recapId)))
      throw stale();
    const latest = await this.deps.sdk().threads.get({ threadId });
    if (
      latest.archivedAt !== null ||
      latest.status !== "idle" ||
      latest.runtime.displayStatus !== "idle" ||
      latest.latestAttentionAt !== thread.latestAttentionAt ||
      latest.queuedMessageCount > 0 ||
      latest.activeBackgroundAgentCount > 0
    )
      throw stale();
    await this.deps.sdk().threads.archive({ threadId });
    return { ok: true as const };
  }
}
