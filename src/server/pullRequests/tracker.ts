/**
 * Keeps tracked pull requests current. Tracking is a durable link between a
 * thread and a pull request: an open pull request is read on its own schedule
 * whether or not anyone has the sidebar open, and survives restarts. A pull
 * request is read only while at least one thread that links it is active (not
 * archived or deleted; a snoozed thread is active), and is read again as soon
 * as one becomes active. A merged or closed one stops being read and keeps its
 * snapshot and links.
 *
 * Each row names one machine, the one whose thread last read it successfully,
 * and is read only through that machine's `gh` login. A machine that is not
 * connected and active is never asked, and never woken: the row keeps its last
 * snapshot with the reason it is stale. A failed read changes only `error`; a
 * pull request counts as ended only when GitHub says it is merged or closed.
 */
import {
  PULL_REQUEST_BATCH_SIZE,
  compareTrackedPullRequests,
  pullRequestsForThread,
  PULL_REQUEST_FAST_POLL_MS,
  PULL_REQUEST_OFFLINE_RECHECK_MS,
  isTerminalStatus,
  pullRequestPollDelayMs,
  pullRequestRetryDelayMs,
  sameTrackedContent,
  sortTrackedPullRequests,
  trackedFromRead,
  type PullRequestLinkRole,
  type PullRequestLinkSource,
  type PullRequestLookup,
  type PullRequestTarget,
  type TrackedPullRequest,
} from "../../domain/pullRequests.ts";
import type { PullRequestStore, StoredPullRequest } from "./store.ts";

/** A failure the caller can show as written; `code` is stable for scripts. */
export class PullRequestError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly hint?: string,
  ) {
    super(message);
  }
}

export type MachineState =
  { ok: true; name: string } | { ok: false; message: string };

export type TrackerDeps = {
  store: PullRequestStore;
  now(): number;
  /** Whether a machine is connected and active. It must not start one. */
  machine(hostId: string): Promise<MachineState>;
  /** Reads pull requests on one hostname through one machine's `gh`. */
  read(
    hostId: string,
    request: { hostname: string; urls: string[] },
    signal: AbortSignal,
  ): Promise<PullRequestLookup[]>;
  /**
   * Whether a thread is active: neither archived nor deleted. A thread the
   * caller knows nothing about counts as active. Call
   * `onThreadActivityChanged` when an answer changes.
   */
  isThreadActive(threadId: string): boolean;
  onSnapshot?(pr: TrackedPullRequest): void;
  /**
   * One pull request's read changed what Workstreams knows of it: its
   * content, or whether the read failed. `before` is null for a new row.
   */
  onPullRequestChanged?(
    before: TrackedPullRequest | null,
    after: TrackedPullRequest,
  ): void;
  onUnlink?(prId: string, threadId: string): void;
  pollOverrideMs?(pr: TrackedPullRequest): number | null;
  /** The set of tracked pull requests changed. */
  changed(): void;
  log(message: string): void;
};

/**
 * What `track` did: started tracking the URL, linked a pull request already
 * tracked for another thread, changed this thread's link or the machine that
 * reads it, or nothing. `readError` says why this thread's machine could not
 * read a pull request that was linked from its last snapshot anyway.
 */
export type TrackOutcome = {
  outcome: "tracked" | "linked" | "updated" | "unchanged";
  item: TrackedPullRequest;
  readError: string | null;
};

/** Waits before the first poll after a restart, so machines can reconnect. */
const STARTUP_GRACE_MS = 3_000;
/** The longest the first poll waits for the caller to learn which threads are active. */
const STARTUP_READY_TIMEOUT_MS = 30_000;
/** The longest a timer is set for; setTimeout cannot hold much more. */
const MAX_TIMER_MS = 24 * 60 * 60_000;

const FAILURE_CODE = {
  gh_missing: "gh_missing",
  auth: "auth_failed",
  not_found: "not_found",
  rate_limit: "rate_limited",
  unavailable: "unavailable",
} as const;

const chunk = <T>(items: readonly T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size)
    out.push(items.slice(i, i + size));
  return out;
};

export class PullRequestTracker {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private ticking: Promise<void> | null = null;
  private disposed = false;
  private notBefore = 0;
  /** Until the caller says which linked threads are active, nothing is polled. */
  private starting = false;
  /**
   * Threads deleted since the tracker started. A `track` that was reading
   * GitHub when its thread was deleted writes nothing; BB never reuses an id.
   */
  private readonly deleted = new Set<string>();
  private readonly controller = new AbortController();
  /** Reads under way, so a second asker joins the first. */
  private readonly inFlight = new Map<string, Promise<PullRequestLookup>>();

  constructor(private readonly deps: TrackerDeps) {}

  /** Drops rows no thread links and clears any stale poll times on ended rows, then starts the schedule. */
  start(ready?: Promise<unknown>, timeoutMs = STARTUP_READY_TIMEOUT_MS): void {
    const now = this.deps.now();
    this.notBefore = now + STARTUP_GRACE_MS;
    if (this.deps.store.pruneUnlinked() > 0) this.deps.changed();
    for (const stored of this.deps.store.all())
      if (isTerminalStatus(stored.item.status) && stored.nextPollAt !== null)
        this.deps.store.put({ ...stored, nextPollAt: null }, now);
    if (!ready) return this.schedule();
    this.starting = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
      timer.unref?.();
    });
    void Promise.race([ready.catch(() => undefined), timeout]).then(() => {
      clearTimeout(timer);
      this.starting = false;
      this.schedule();
    });
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.controller.abort(new Error("Pull request tracking stopped."));
  }

  /**
   * A thread became active or inactive (archived, unarchived, deleted).
   * Pull requests waiting on an active thread are read now; the timer is
   * re-armed either way, since what counts as due changed.
   */
  onThreadActivityChanged(threadId?: string): void {
    if (this.disposed) return;
    if (threadId !== undefined && this.deps.isThreadActive(threadId)) {
      const now = this.deps.now();
      for (const id of this.deps.store.idsForThread(threadId)) {
        const stored = this.deps.store.get(id);
        if (
          stored &&
          !isTerminalStatus(stored.item.status) &&
          stored.nextPollAt !== null &&
          stored.nextPollAt > now
        )
          this.deps.store.put({ ...stored, nextPollAt: now }, now);
      }
    }
    this.schedule();
  }

  /** Every thread that links a pull request, ended ones included. */
  linkedThreadIds(): string[] {
    const ids = new Set<string>();
    for (const { item } of this.deps.store.all())
      for (const link of item.links) ids.add(link.threadId);
    return [...ids];
  }

  /** Every tracked pull request, ended ones included, ready first. */
  list(): TrackedPullRequest[] {
    return sortTrackedPullRequests(this.deps.store.all().map((s) => s.item));
  }

  get(id: string): TrackedPullRequest | null {
    return this.deps.store.get(id)?.item ?? null;
  }

  /** The pull request tracked at this URL, if any. */
  forUrl(url: string): TrackedPullRequest | null {
    return this.deps.store.findByUrl(url)?.item ?? null;
  }

  /** The pull requests a thread links, in the order it linked them. */
  forThread(threadId: string): TrackedPullRequest[] {
    return pullRequestsForThread(
      this.deps.store.all().map((s) => s.item),
      threadId,
    );
  }

  /**
   * Read-only diagnostic view of the tracker's scheduler, in-flight reads,
   * and every stored pull request's polling state and link activity.
   */
  debugSnapshot(): {
    starting: boolean;
    ticking: boolean;
    notBefore: number;
    nextTimerAt: number | null;
    inFlightUrls: string[];
    rows: {
      stored: StoredPullRequest;
      inFlight: boolean;
      hasActiveLink: boolean;
      watchPollOverrideMs: number | null;
      links: {
        threadId: string;
        source: PullRequestLinkSource;
        role: PullRequestLinkRole | null;
        position: number;
        createdAt: number;
        threadActive: boolean;
      }[];
    }[];
  } {
    const all = this.deps.store.all();
    const inFlightUrlSet = new Set<string>();
    for (const key of this.inFlight.keys()) {
      const url = key.split("\n")[2];
      if (url) inFlightUrlSet.add(url);
    }
    let nextTimerAt: number | null = null;
    const rows = all.map((stored) => {
      if (
        this.polled(stored) &&
        (nextTimerAt === null || stored.nextPollAt! < nextTimerAt)
      ) {
        nextTimerAt = stored.nextPollAt;
      }
      const links = stored.item.links.map((link) => ({
        ...link,
        threadActive: this.deps.isThreadActive(link.threadId),
      }));
      const inFlight = this.inFlight.has(
        `${stored.item.hostId}\n${stored.item.hostname}\n${stored.item.url}`,
      );
      return {
        stored,
        inFlight,
        hasActiveLink: links.some((link) => link.threadActive),
        watchPollOverrideMs: this.deps.pollOverrideMs?.(stored.item) ?? null,
        links,
      };
    });
    rows.sort((a, b) =>
      compareTrackedPullRequests(a.stored.item, b.stored.item),
    );
    return {
      starting: this.starting,
      ticking: this.ticking !== null,
      notBefore: this.notBefore,
      nextTimerAt:
        nextTimerAt === null ? null : Math.max(nextTimerAt, this.notBefore),
      inFlightUrls: [...inFlightUrlSet],
      rows,
    };
  }

  // --- Commands --------------------------------------------------------------

  /**
   * Links a pull request to a thread and reads it now through the thread's
   * machine. One URL is one row whichever threads link it: linking it again
   * keeps the row and every other thread's link. A merged or closed pull
   * request is linked too, and is not read again on a schedule. When the
   * machine cannot read a pull request that is already tracked, the thread is
   * linked to the last snapshot and the machine that read it keeps reading it.
   */
  async track(input: {
    target: PullRequestTarget;
    threadId: string;
    hostId: string;
    source?: PullRequestLinkSource;
    role?: PullRequestLinkRole | null;
    /**
     * Whether a pull request already tracked is linked from its last snapshot
     * when this machine cannot read it. Only for explicit tracking by
     * default: an automatic link must be read by the thread's own machine.
     */
    allowCachedFallback?: boolean;
  }): Promise<TrackOutcome> {
    const { target, threadId, hostId } = input;
    const source = input.source ?? "explicit";
    const allowCachedFallback =
      input.allowCachedFallback ?? source === "explicit";
    this.assertThreadKept(threadId);
    const machine = await this.deps
      .machine(hostId)
      .catch((error: unknown): MachineState => ({
        ok: false,
        message: error instanceof Error ? error.message : String(error),
      }));
    const lookup = machine.ok
      ? (await this.fetchMany(hostId, target.hostname, [target.url]))[0]
      : undefined;
    // Nothing awaits between here and the writes, so a second tracker of the
    // same pull request finds this row rather than adding another.
    if (this.disposed)
      throw new PullRequestError(
        "Pull request tracking has stopped.",
        "unavailable",
      );
    // The thread may have been deleted while GitHub was read.
    this.assertThreadKept(threadId);
    const now = this.deps.now();
    const existing = this.deps.store.findByUrl(target.url);
    let id: string;
    let readError: string | null = null;
    let contentChanged = false;
    let hostChanged = false;
    if (lookup?.outcome === "found") {
      id = existing?.item.id ?? this.deps.store.newId();
      const item = trackedFromRead(
        {
          id,
          url: target.url,
          hostname: target.hostname,
          repository: target.repository,
          number: target.number,
          hostId,
          links: existing?.item.links ?? [],
        },
        lookup.pullRequest,
        now,
      );
      this.deps.store.put(
        {
          item,
          nextPollAt: this.nextPoll(item, now),
          failures: 0,
        },
        now,
      );
      contentChanged = !existing || !sameTrackedContent(existing.item, item);
      hostChanged = existing !== null && existing.item.hostId !== hostId;
      if (contentChanged)
        this.deps.onPullRequestChanged?.(existing?.item ?? null, item);
    } else if (existing && allowCachedFallback) {
      id = existing.item.id;
      readError = machine.ok
        ? (lookup?.message ?? "The machine returned no answer.")
        : machine.message;
    } else if (!machine.ok) {
      throw new PullRequestError(machine.message, "machine_unavailable");
    } else {
      throw this.failureError(lookup, target, hostId);
    }
    const link = this.deps.store.link(
      id,
      { threadId, source, role: input.role ?? null },
      now,
    );
    const item = this.deps.store.get(id)!.item;
    if (lookup?.outcome === "found") this.deps.onSnapshot?.(item);
    if (contentChanged || link !== "unchanged") this.deps.changed();
    this.schedule();
    const outcome = !existing
      ? "tracked"
      : link === "added"
        ? "linked"
        : link === "updated" || hostChanged
          ? "updated"
          : "unchanged";
    return { outcome, item, readError };
  }

  /**
   * Removes one thread's link. A pull request no thread links any more is no
   * longer tracked.
   */
  unlink(
    prId: string,
    threadId: string,
  ): { unlinked: boolean; removed: boolean } {
    const unlinked = this.deps.store.unlink(prId, threadId);
    const removed = unlinked && this.deps.store.removeIfUnlinked(prId);
    if (unlinked) {
      this.deps.onUnlink?.(prId, threadId);
      this.deps.changed();
      this.schedule();
    }
    return { unlinked, removed };
  }

  /** Stops tracking a pull request for every thread. */
  untrack(id: string): boolean {
    const links = this.deps.store.linksOf(id);
    const removed = this.deps.store.remove(id);
    if (removed) {
      for (const { threadId } of links) this.deps.onUnlink?.(id, threadId);
      this.deps.changed();
      this.schedule();
    }
    return removed;
  }

  /**
   * A deleted thread's links go, and with them pull requests only it linked.
   * A `track` for it still reading GitHub writes nothing.
   */
  forgetThread(threadId: string): void {
    this.deleted.add(threadId);
    let changed = false;
    for (const id of this.deps.store.idsForThread(threadId)) {
      changed = this.deps.store.unlink(id, threadId) || changed;
      this.deps.store.removeIfUnlinked(id);
    }
    if (changed) {
      this.deps.changed();
      this.schedule();
    }
  }

  /** Reads one row now, for a person who asked, whatever its threads' state. */
  async refresh(id: string): Promise<TrackedPullRequest | null> {
    const stored = this.deps.store.get(id);
    if (!stored) return null;
    if (await this.readRows([stored])) this.deps.changed();
    this.schedule();
    return this.deps.store.get(id)?.item ?? null;
  }

  // --- Schedule ---------------------------------------------------------------

  /**
   * Whether a row is read on the schedule: it is open, and a thread that
   * links it is active. A row that waits keeps its due time, so it is read as
   * soon as one of its threads is active again.
   */
  private polled(stored: StoredPullRequest): boolean {
    return (
      stored.nextPollAt !== null &&
      !isTerminalStatus(stored.item.status) &&
      stored.item.links.some((link) => this.deps.isThreadActive(link.threadId))
    );
  }

  /** Arms one timer for the soonest read. */
  private schedule(): void {
    if (this.disposed || this.starting) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    let at: number | null = null;
    for (const stored of this.deps.store.all())
      if (this.polled(stored) && (at === null || stored.nextPollAt! < at))
        at = stored.nextPollAt;
    if (at === null) return;
    const delay = Math.min(
      Math.max(at, this.notBefore) - this.deps.now(),
      MAX_TIMER_MS,
    );
    this.timer = setTimeout(() => void this.tick(), Math.max(0, delay));
    this.timer.unref?.();
  }

  /** One pass: read what is due. */
  tick(): Promise<void> {
    this.ticking ??= this.pass().finally(() => {
      this.ticking = null;
      this.schedule();
    });
    return this.ticking;
  }

  private async pass(): Promise<void> {
    if (this.disposed) return;
    const now = this.deps.now();
    const due = this.deps.store
      .all()
      .filter((s) => this.polled(s) && s.nextPollAt! <= now);
    let changed = false;
    try {
      changed = await this.readRows(due);
    } catch (error) {
      this.deps.log(`Reading tracked pull requests failed: ${String(error)}`);
      // Without a later time these rows stay due and the timer spins. The
      // rows are read again: some may have been rewritten, or untracked, while
      // the reads were out, and none may be written once stopped.
      if (this.disposed) return;
      for (const row of due) {
        const current = this.deps.store.get(row.item.id);
        if (current && !isTerminalStatus(current.item.status))
          this.deps.store.put(
            { ...current, nextPollAt: now + PULL_REQUEST_FAST_POLL_MS },
            now,
          );
      }
    }
    if (changed) this.deps.changed();
  }

  // --- Reading ----------------------------------------------------------------

  /** Reads the rows through their machines; returns whether any row changed. */
  private async readRows(rows: readonly StoredPullRequest[]): Promise<boolean> {
    const byMachine = new Map<string, StoredPullRequest[]>();
    for (const row of rows) {
      const group = byMachine.get(row.item.hostId) ?? [];
      group.push(row);
      byMachine.set(row.item.hostId, group);
    }
    const changes = await Promise.all(
      [...byMachine].map(async ([hostId, group]) => {
        const machine = await this.deps
          .machine(hostId)
          .catch((error: unknown): MachineState => ({
            ok: false,
            message: error instanceof Error ? error.message : String(error),
          }));
        if (!machine.ok)
          return this.apply(group, hostId, () => ({
            outcome: "failed",
            url: "",
            failure: "unavailable",
            message: machine.message,
            retryAfterMs: null,
            offline: true,
          }));
        const byHostname = new Map<string, StoredPullRequest[]>();
        for (const row of group) {
          const same = byHostname.get(row.item.hostname) ?? [];
          same.push(row);
          byHostname.set(row.item.hostname, same);
        }
        let any = false;
        for (const [hostname, same] of byHostname) {
          const urls = [...new Set(same.map((s) => s.item.url))];
          const lookups = new Map(
            (await this.fetchMany(hostId, hostname, urls)).map((l) => [
              l.url,
              l,
            ]),
          );
          any =
            this.apply(same, hostId, (url) => lookups.get(url) ?? null) || any;
        }
        return any;
      }),
    );
    return changes.some(Boolean);
  }

  /**
   * Writes what a read found into each row still there and still read through
   * that machine. A row whose machine was unavailable (`offline`) is retried
   * soon and quietly.
   */
  private apply(
    rows: readonly StoredPullRequest[],
    hostId: string,
    lookupOf: (
      url: string,
    ) => (PullRequestLookup & { offline?: boolean }) | null,
  ): boolean {
    if (this.disposed) return false;
    const now = this.deps.now();
    let changed = false;
    for (const row of rows) {
      const current = this.deps.store.get(row.item.id);
      // Untracked, or moved to another machine, while the read was out.
      if (!current || current.item.hostId !== hostId) continue;
      const lookup = lookupOf(current.item.url) ?? {
        outcome: "failed" as const,
        url: current.item.url,
        failure: "unavailable" as const,
        message: "GitHub returned no answer for this pull request.",
        retryAfterMs: null,
      };
      if (lookup.outcome === "found") {
        const item = trackedFromRead(current.item, lookup.pullRequest, now);
        this.deps.store.put(
          {
            item,
            nextPollAt: this.nextPoll(item, now),
            failures: 0,
          },
          now,
        );
        this.deps.onSnapshot?.(item);
        if (!sameTrackedContent(current.item, item)) {
          changed = true;
          this.deps.onPullRequestChanged?.(current.item, item);
        }
        continue;
      }
      const offline = "offline" in lookup && lookup.offline === true;
      const failures = offline ? current.failures : current.failures + 1;
      const item = { ...current.item, error: lookup.message };
      this.deps.store.put(
        {
          item,
          // An ended pull request is read again only when someone asks.
          nextPollAt: isTerminalStatus(item.status)
            ? null
            : now +
              (offline
                ? PULL_REQUEST_OFFLINE_RECHECK_MS
                : pullRequestRetryDelayMs(failures, lookup.retryAfterMs)),
          failures,
        },
        now,
      );
      if (current.item.error !== item.error) {
        changed = true;
        this.deps.onPullRequestChanged?.(current.item, item);
      }
    }
    return changed;
  }

  /** One read per URL on a machine and hostname, shared by everyone asking. */
  private fetchMany(
    hostId: string,
    hostname: string,
    urls: readonly string[],
  ): Promise<PullRequestLookup[]> {
    const key = (url: string) => `${hostId}\n${hostname}\n${url}`;
    const waits = new Map<string, Promise<PullRequestLookup>>();
    const fresh: string[] = [];
    for (const url of new Set(urls)) {
      const running = this.inFlight.get(key(url));
      if (running) waits.set(url, running);
      else fresh.push(url);
    }
    for (const batch of chunk(fresh, PULL_REQUEST_BATCH_SIZE)) {
      const call = this.deps
        .read(hostId, { hostname, urls: batch }, this.controller.signal)
        .catch((error: unknown): PullRequestLookup[] =>
          batch.map((url) => ({
            outcome: "failed",
            url,
            failure: "unavailable",
            message: (error instanceof Error ? error.message : String(error))
              .replace(/\s+/g, " ")
              .slice(0, 300),
            retryAfterMs: null,
          })),
        );
      const settled = call.finally(() => {
        for (const url of batch) this.inFlight.delete(key(url));
      });
      for (const url of batch) {
        const own = settled.then(
          (lookups) =>
            lookups.find((l) => l.url === url) ??
            ({
              outcome: "failed",
              url,
              failure: "unavailable",
              message: "The machine returned no answer for this pull request.",
              retryAfterMs: null,
            } satisfies PullRequestLookup),
        );
        this.inFlight.set(key(url), own);
        waits.set(url, own);
      }
    }
    return Promise.all(urls.map((url) => waits.get(url)!));
  }

  private assertThreadKept(threadId: string): void {
    if (this.deleted.has(threadId))
      throw new PullRequestError(
        "That thread was deleted, so nothing was linked.",
        "no_thread",
      );
  }

  reschedulePr(prId: string): void {
    const row = this.deps.store.get(prId);
    if (
      !row ||
      isTerminalStatus(row.item.status) ||
      row.nextPollAt === null ||
      row.item.error
    )
      return;
    const next = this.nextPoll(row.item, row.item.lastSuccessAt);
    if (next !== null && next < row.nextPollAt) {
      this.deps.store.put({ ...row, nextPollAt: next }, this.deps.now());
      this.schedule();
    }
  }

  private nextPoll(pr: TrackedPullRequest, now: number): number | null {
    if (isTerminalStatus(pr.status)) return null;
    const delay = pullRequestPollDelayMs({ ...pr, state: "OPEN" })!;
    return now + Math.min(delay, this.deps.pollOverrideMs?.(pr) ?? delay);
  }

  private failureError(
    lookup: PullRequestLookup | undefined,
    target: PullRequestTarget,
    hostId: string,
  ): PullRequestError {
    if (!lookup || lookup.outcome !== "failed")
      return new PullRequestError(
        "The machine returned no answer for this pull request.",
        "unavailable",
      );
    const hint =
      lookup.failure === "auth"
        ? `Run gh auth login --hostname ${target.hostname} on the thread's machine (${hostId}).`
        : lookup.failure === "gh_missing"
          ? "Install the GitHub CLI (gh) on the thread's machine."
          : undefined;
    return new PullRequestError(
      lookup.message,
      FAILURE_CODE[lookup.failure],
      hint,
    );
  }
}
