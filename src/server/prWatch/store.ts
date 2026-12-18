import { randomUUID } from "node:crypto";
import type { PrWatch, PrWatchBaseline } from "../../domain/prWatch.ts";
import type { Database } from "../db.ts";

type Row = Omit<
  PrWatch,
  "events" | "baseline" | "archiveOnTimeout" | "archiveOnClose"
> & {
  events: string;
  baseline: string;
  archiveOnTimeout: number;
  archiveOnClose: number;
};
const columns = `id, thread_id AS threadId, pr_id AS prId, url, events, note,
  status, expires_at AS expiresAt, archive_on_timeout AS archiveOnTimeout,
  archive_on_close AS archiveOnClose,
  created_at AS createdAt, triggered_at AS triggeredAt,
  trigger_summary AS triggerSummary`;
const SELECT = `SELECT ${columns}, baseline FROM ws_pr_watch`;
const decode = (r: Row): PrWatch => ({
  ...r,
  archiveOnTimeout: Boolean(r.archiveOnTimeout),
  archiveOnClose: Boolean(r.archiveOnClose),
  events: JSON.parse(r.events),
  baseline: JSON.parse(r.baseline),
});
export type PendingWake = {
  wakeId?: string;
  summary: string;
  wakeMessage: string;
  baseline?: PrWatchBaseline;
  terminal?: boolean;
};
export class PrWatchStore {
  constructor(private readonly db: Database) {}
  create(
    input: Omit<PrWatch, "id" | "status" | "triggerSummary" | "triggeredAt">,
  ): PrWatch {
    const id = `watch_${randomUUID()}`;
    this.db
      .prepare(
        `INSERT INTO ws_pr_watch (id,thread_id,pr_id,url,events,note,baseline,expires_at,archive_on_timeout,archive_on_close,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        id,
        input.threadId,
        input.prId,
        input.url,
        JSON.stringify(input.events),
        input.note,
        JSON.stringify(input.baseline),
        input.expiresAt,
        Number(input.archiveOnTimeout),
        Number(input.archiveOnClose),
        input.createdAt,
      );
    return {
      ...input,
      id,
      status: "active",
      triggeredAt: null,
      triggerSummary: null,
    };
  }
  get(id: string) {
    const row = this.db.prepare(`${SELECT} WHERE id=?`).get(id) as
      Row | undefined;
    return row ? decode(row) : null;
  }
  private active(where = "", ...args: string[]) {
    return (
      this.db
        .prepare(
          `${SELECT} WHERE status='active' ${where} ORDER BY created_at,id`,
        )
        .all(...args) as Row[]
    ).map(decode);
  }
  listActive() {
    return this.active();
  }
  activeSummaries(threadId?: string) {
    const rows = this.db
      .prepare(
        `SELECT ${columns}, json_extract(pending_wake, '$.waitingForSpendCap') AS waitingForSpendCap FROM ws_pr_watch WHERE status='active' ${threadId === undefined ? "" : "AND thread_id=?"} ORDER BY created_at,id`,
      )
      .all(...(threadId === undefined ? [] : [threadId])) as (Omit<
      Row,
      "baseline"
    > & { waitingForSpendCap: number | null })[];
    return rows.map((r) => ({
      ...r,
      archiveOnTimeout: Boolean(r.archiveOnTimeout),
      archiveOnClose: Boolean(r.archiveOnClose),
      events: JSON.parse(r.events) as PrWatch["events"],
      waitingForSpendCap: Boolean(r.waitingForSpendCap),
    }));
  }
  listUnmatchedForPr(prId: string) {
    return this.active("AND pr_id=? AND pending_wake IS NULL", prId);
  }
  hasActiveForThread(threadId: string): boolean {
    return (
      this.db
        .prepare(
          "SELECT 1 FROM ws_pr_watch WHERE status='active' AND thread_id=? LIMIT 1",
        )
        .get(threadId) !== undefined
    );
  }
  /** The thread's active watch on a pull request, and whether it holds a wake. */
  activeFor(threadId: string, prId: string) {
    const row = this.db
      .prepare(
        `SELECT ${columns}, baseline, pending_wake IS NOT NULL AS matched FROM ws_pr_watch WHERE status='active' AND thread_id=? AND pr_id=?`,
      )
      .get(threadId, prId) as (Row & { matched: number }) | undefined;
    if (!row) return null;
    const { matched, ...watch } = row;
    return { watch: decode(watch), matched: matched === 1 };
  }
  /** Changes what an unmatched watch waits for; its baseline stays. */
  rearm(
    id: string,
    input: Pick<
      PrWatch,
      "events" | "note" | "expiresAt" | "archiveOnTimeout" | "archiveOnClose"
    >,
  ): boolean {
    return (
      this.db
        .prepare(
          `UPDATE ws_pr_watch SET events=?, note=?, expires_at=?, archive_on_timeout=?, archive_on_close=? WHERE id=? AND status='active' AND pending_wake IS NULL`,
        )
        .run(
          JSON.stringify(input.events),
          input.note,
          input.expiresAt,
          Number(input.archiveOnTimeout),
          Number(input.archiveOnClose),
          id,
        ).changes > 0
    );
  }
  isWatched(prId: string, now: number) {
    return !!this.db
      .prepare(
        `SELECT 1 FROM ws_pr_watch WHERE pr_id=? AND status='active' AND pending_wake IS NULL AND (expires_at IS NULL OR expires_at>?) LIMIT 1`,
      )
      .get(prId, now);
  }
  advance(id: string, baseline: PrWatchBaseline) {
    this.db
      .prepare(
        `UPDATE ws_pr_watch SET baseline=? WHERE id=? AND status='active' AND pending_wake IS NULL`,
      )
      .run(JSON.stringify(baseline), id);
  }
  remember(id: string, wake: PendingWake) {
    return (
      this.db
        .prepare(
          `UPDATE ws_pr_watch SET pending_wake = ?
       WHERE id = ? AND status = 'active' AND pending_wake IS NULL`,
        )
        .run(JSON.stringify(wake), id).changes > 0
    );
  }
  markDeferred(id: string) {
    return (
      this.db
        .prepare(
          `UPDATE ws_pr_watch SET pending_wake=json_set(pending_wake, '$.waitingForSpendCap', 1)
      WHERE id=? AND status='active' AND pending_wake IS NOT NULL AND json_extract(pending_wake, '$.waitingForSpendCap') IS NULL`,
        )
        .run(id).changes > 0
    );
  }
  pending() {
    return (
      this.db
        .prepare(
          `SELECT id, thread_id AS threadId, pending_wake AS wake
           FROM ws_pr_watch WHERE status = 'active' AND pending_wake IS NOT NULL`,
        )
        .all() as {
        id: string;
        threadId: string;
        wake: string;
      }[]
    ).map((r) => ({ ...r, wake: JSON.parse(r.wake) as PendingWake }));
  }
  /**
   * Atomically claims a pending wake before handing it to BB. On an open PR
   * whose deadline has not passed, the watch stays active with its baseline
   * advanced to the matched snapshot; on a terminal PR or after the deadline
   * (for a spend-cap-deferred wake), the watch ends as `triggered`.
   */
  claimWake(
    id: string,
    input: {
      wakeId?: string;
      summary: string;
      baseline?: PrWatchBaseline;
      terminal: boolean;
      now: number;
    },
  ): number | null {
    return this.db.transaction(() => {
      const row = this.db
        .prepare(
          `SELECT status, expires_at AS expiresAt, wake_count AS wakeCount, pending_wake AS pendingWake
           FROM ws_pr_watch WHERE id = ?`,
        )
        .get(id) as
        | {
            status: string;
            expiresAt: number | null;
            wakeCount: number;
            pendingWake: string | null;
          }
        | undefined;
      if (!row || row.status !== "active") return null;
      if (input.wakeId !== undefined) {
        if (!row.pendingWake) return null;
        try {
          const parsed = JSON.parse(row.pendingWake) as { wakeId?: unknown };
          if (parsed.wakeId !== input.wakeId) return null;
        } catch {
          return null;
        }
      } else if (
        row.pendingWake === null &&
        row.expiresAt !== null &&
        row.expiresAt <= input.now
      ) {
        return null;
      }
      const endAfterWake =
        input.terminal ||
        (row.expiresAt !== null && row.expiresAt <= input.now);
      const nextSeq = row.wakeCount + 1;
      const nextStatus = endAfterWake ? "triggered" : "active";
      const result =
        input.baseline !== undefined
          ? this.db
              .prepare(
                `UPDATE ws_pr_watch
                 SET status = ?, baseline = ?, triggered_at = ?, trigger_summary = ?,
                     wake_count = ?, superseded_at = NULL, pending_wake = NULL
                 WHERE id = ? AND status = 'active'`,
              )
              .run(
                nextStatus,
                JSON.stringify(input.baseline),
                input.now,
                input.summary,
                nextSeq,
                id,
              )
          : this.db
              .prepare(
                `UPDATE ws_pr_watch
                 SET status = ?, triggered_at = ?, trigger_summary = ?,
                     wake_count = ?, superseded_at = NULL, pending_wake = NULL
                 WHERE id = ? AND status = 'active'`,
              )
              .run(nextStatus, input.now, input.summary, nextSeq, id);
      return result.changes > 0 ? nextSeq : null;
    })();
  }
  markFailed(id: string, wakeSeq: number) {
    this.db
      .prepare(
        `UPDATE ws_pr_watch SET status='failed' WHERE id=? AND status IN ('active','triggered') AND wake_count=?`,
      )
      .run(id, wakeSeq);
  }
  cancel(id: string) {
    return (
      this.db
        .prepare(
          `UPDATE ws_pr_watch SET status='cancelled', pending_wake=NULL WHERE id=? AND status='active'`,
        )
        .run(id).changes > 0
    );
  }
  cancelForThread(threadId: string) {
    return this.db
      .prepare(
        `UPDATE ws_pr_watch SET status='cancelled',pending_wake=NULL WHERE thread_id=? AND status='active'`,
      )
      .run(threadId).changes;
  }
  /**
   * The user's own message reached the thread: every wake already sent to it
   * is superseded while active watches keep running. BB runs the dispatch hook
   * on each attempt, before it decides whether to queue, so an earlier attempt
   * that passed is no proof the wake reached the agent; a later attempt is
   * refused.
   */
  supersedeWakes(threadId: string, now: number) {
    return this.db
      .prepare(
        `UPDATE ws_pr_watch SET superseded_at=?, superseded_wake=wake_count
         WHERE thread_id=? AND wake_count > superseded_wake`,
      )
      .run(now, threadId).changes;
  }
  /**
   * Whether BB may hand this watch's wake to the thread's agent: the watch
   * sent this wake for this thread, was not cancelled/expired/failed, and no
   * message of the user's came after it.
   */
  wakeWanted(id: string, threadId: string, wakeSeq?: number | null) {
    const row = this.db
      .prepare(
        `SELECT thread_id, status, wake_count, superseded_wake FROM ws_pr_watch WHERE id=?`,
      )
      .get(id) as
      | {
          thread_id: string;
          status: string;
          wake_count: number;
          superseded_wake: number;
        }
      | undefined;
    if (!row || row.thread_id !== threadId) return false;
    if (row.status !== "active" && row.status !== "triggered") return false;
    if (row.wake_count <= 0) return false;
    if (wakeSeq != null)
      return wakeSeq <= row.wake_count && wakeSeq > row.superseded_wake;
    return row.wake_count > row.superseded_wake;
  }
  /**
   * Expires active unmatched watches whose deadline has passed, returning the
   * count expired and each thread eligible for timeout archiving (every watch
   * expiring for the thread in this sweep has `archiveOnTimeout` set and no
   * active watches remain on the thread afterward) along with its expired
   * watches.
   */
  expireDue(now: number): {
    expired: number;
    archiveThreads: {
      threadId: string;
      watches: { id: string; url: string }[];
    }[];
  } {
    return this.db.transaction(() => {
      const due = this.db
        .prepare(
          `SELECT id, url, thread_id AS threadId, archive_on_timeout AS archiveOnTimeout
           FROM ws_pr_watch
           WHERE status='active' AND pending_wake IS NULL AND expires_at<=?
           ORDER BY created_at, id`,
        )
        .all(now) as {
        id: string;
        url: string;
        threadId: string;
        archiveOnTimeout: number;
      }[];
      if (!due.length) return { expired: 0, archiveThreads: [] };

      const expired = this.db
        .prepare(
          `UPDATE ws_pr_watch SET status='expired',pending_wake=NULL WHERE status='active' AND pending_wake IS NULL AND expires_at<=?`,
        )
        .run(now).changes;

      const byThread = new Map<
        string,
        { allArchive: boolean; watches: { id: string; url: string }[] }
      >();
      for (const row of due) {
        const current = byThread.get(row.threadId) ?? {
          allArchive: true,
          watches: [],
        };
        current.allArchive =
          current.allArchive && Boolean(row.archiveOnTimeout);
        current.watches.push({ id: row.id, url: row.url });
        byThread.set(row.threadId, current);
      }

      const hasActive = this.db.prepare(
        `SELECT 1 FROM ws_pr_watch WHERE thread_id=? AND status='active' LIMIT 1`,
      );
      const archiveThreads: {
        threadId: string;
        watches: { id: string; url: string }[];
      }[] = [];
      for (const [threadId, entry] of byThread) {
        if (entry.allArchive && !hasActive.get(threadId)) {
          archiveThreads.push({ threadId, watches: entry.watches });
        }
      }
      return { expired, archiveThreads };
    })();
  }
  nextExpiry() {
    return (
      this.db
        .prepare(
          `SELECT MIN(expires_at) AS at FROM ws_pr_watch WHERE status='active' AND pending_wake IS NULL`,
        )
        .get() as { at: number | null }
    ).at;
  }
  pruneOld(before: number) {
    return this.db
      .prepare(
        `DELETE FROM ws_pr_watch WHERE status!='active' AND COALESCE(triggered_at,expires_at,created_at)<?`,
      )
      .run(before).changes;
  }
  /**
   * All active watches plus up to `recentLimit` recent non-active watches,
   * including baseline, pending-wake deferral, and user-supersession state.
   */
  debugList(recentLimit = 50): (PrWatch & {
    supersededAt: number | null;
    hasPendingWake: boolean;
    pendingWakeSummary: string | null;
    waitingForSpendCap: boolean;
  })[] {
    type DebugRow = Row & {
      supersededAt: number | null;
      pendingWake: string | null;
    };
    const parse = (row: DebugRow) => {
      let pendingWakeSummary: string | null = null;
      let waitingForSpendCap = false;
      if (row.pendingWake) {
        try {
          const parsed = JSON.parse(row.pendingWake) as {
            summary?: unknown;
            waitingForSpendCap?: unknown;
          };
          if (typeof parsed.summary === "string")
            pendingWakeSummary = parsed.summary;
          waitingForSpendCap = Boolean(parsed.waitingForSpendCap);
        } catch {
          // Malformed pending wake JSON stays null.
        }
      }
      const { supersededAt, pendingWake, ...rest } = row;
      return {
        ...decode(rest),
        supersededAt,
        hasPendingWake: pendingWake !== null,
        pendingWakeSummary,
        waitingForSpendCap,
      };
    };
    const active = this.db
      .prepare(
        `SELECT ${columns}, baseline, superseded_at AS supersededAt, pending_wake AS pendingWake
         FROM ws_pr_watch WHERE status='active' ORDER BY created_at DESC, id`,
      )
      .all() as DebugRow[];
    const recent = this.db
      .prepare(
        `SELECT ${columns}, baseline, superseded_at AS supersededAt, pending_wake AS pendingWake
         FROM ws_pr_watch WHERE status!='active'
         ORDER BY COALESCE(triggered_at, superseded_at, expires_at, created_at) DESC, id
         LIMIT ?`,
      )
      .all(recentLimit) as DebugRow[];
    return [...active.map(parse), ...recent.map(parse)];
  }
}
