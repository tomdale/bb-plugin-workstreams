import { randomUUID } from "node:crypto";
import type { PrWatch, PrWatchBaseline } from "../../domain/prWatch.ts";
import type { Database } from "../db.ts";

type Row = Omit<PrWatch, "events" | "baseline"> & {
  events: string;
  baseline: string;
};
const columns = `id, thread_id AS threadId, pr_id AS prId, url, events, note,
  status, expires_at AS expiresAt, created_at AS createdAt, triggered_at AS triggeredAt,
  trigger_summary AS triggerSummary`;
const SELECT = `SELECT ${columns}, baseline FROM ws_pr_watch`;
const decode = (r: Row): PrWatch => ({
  ...r,
  events: JSON.parse(r.events),
  baseline: JSON.parse(r.baseline),
});
export type PendingWake = { summary: string; wakeMessage: string };
export class PrWatchStore {
  constructor(private readonly db: Database) {}
  create(
    input: Omit<PrWatch, "id" | "status" | "triggerSummary" | "triggeredAt">,
  ): PrWatch {
    const id = `watch_${randomUUID()}`;
    this.db
      .prepare(
        `INSERT INTO ws_pr_watch (id,thread_id,pr_id,url,events,note,baseline,expires_at,created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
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
      events: JSON.parse(r.events) as PrWatch["events"],
      waitingForSpendCap: Boolean(r.waitingForSpendCap),
    }));
  }
  listActiveForPr(prId: string) {
    return this.active("AND pr_id=?", prId);
  }
  listUnmatchedForPr(prId: string) {
    return this.active("AND pr_id=? AND pending_wake IS NULL", prId);
  }
  listForThread(threadId: string) {
    return this.active("AND thread_id=?", threadId);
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
  markTriggered(id: string, summary: string, now: number) {
    return (
      this.db
        .prepare(
          `UPDATE ws_pr_watch SET status='triggered',triggered_at=?,trigger_summary=?,pending_wake=NULL WHERE id=? AND status='active' AND (pending_wake IS NOT NULL OR expires_at IS NULL OR expires_at>?)`,
        )
        .run(now, summary, id, now).changes > 0
    );
  }
  markFailed(id: string) {
    this.db
      .prepare(
        `UPDATE ws_pr_watch SET status='failed' WHERE id=? AND status='triggered'`,
      )
      .run(id);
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
  expireDue(now: number) {
    return this.db
      .prepare(
        `UPDATE ws_pr_watch SET status='expired',pending_wake=NULL WHERE status='active' AND pending_wake IS NULL AND expires_at<=?`,
      )
      .run(now).changes;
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
}
