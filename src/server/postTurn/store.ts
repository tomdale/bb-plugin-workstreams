/**
 * Accepted enhanced documents, one per assistant message, plus the durable
 * pending queue for compositions in progress or waiting on a concurrency slot.
 * A document row is written once, after it passes validation, and is read back
 * unchanged on every later view, so a reload or a scroll never calls a model
 * again. A plan document's outcome is kept beside it. Rows leave with their
 * thread.
 */
import {
  isEnhancedResponseDocument,
  validateDocument,
} from "../../domain/postTurn/document.ts";
import {
  documentWorkstreamSchema,
  planOutcomeSchema,
  presentationIssueSchema,
  type DocumentWorkstream,
  type PlanOutcome,
  type PresentationIssue,
  type PresentationIssueKind,
  type StoredPresentation,
} from "../../domain/postTurn/message.ts";
import type { Database } from "../db.ts";

type Row = {
  message_id: string;
  thread_id: string;
  turn_id: string;
  workstream: string | null;
  document: string;
  created_at: number;
  absorbed_message_ids: string | null;
};

type OutcomeRow = {
  message_id: string;
  kind: string;
  message: string | null;
};

type PendingRow = {
  message_id: string;
  thread_id: string;
  turn_id: string;
  attempts: number;
  created_at: number;
};

type IssueRow = {
  message_id: string;
  thread_id: string;
  turn_id: string;
  kind: string;
  reason: string;
  trace_id: string | null;
  updated_at: number;
};

const ISSUE_REASON_MAX = 600;

export type PendingPresentation = {
  messageId: string;
  threadId: string;
  turnId: string;
  attempts: number;
  createdAt: number;
};

const outcomeOf = (row: OutcomeRow): PlanOutcome | null => {
  const parsed = planOutcomeSchema.safeParse(
    row.kind === "replied"
      ? { kind: row.kind, message: row.message }
      : { kind: row.kind },
  );
  return parsed.success ? parsed.data : null;
};

/** At most this many documents are read for one thread view. */
const THREAD_LIMIT = 200;

/**
 * Strips retired keys from stored `ws_post_turn_document` JSON before
 * re-validation so harmless field removals (such as removing `finding.id`)
 * do not orphan recent briefs while keeping `validateDocument` strict on fresh
 * model output.
 */
function migrateStoredDocument(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const doc = raw as Record<string, unknown>;
  if (doc.kind !== "brief" || !Array.isArray(doc.modules)) return raw;
  let changed = false;
  const stripItemId = (item: unknown): unknown => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return item;
    if (!("id" in item)) return item;
    changed = true;
    const { id: _retired, ...rest } = item as Record<string, unknown>;
    return rest;
  };
  const modules = doc.modules.map((mod) => {
    if (!mod || typeof mod !== "object" || Array.isArray(mod)) return mod;
    const record = mod as Record<string, unknown>;
    if (record.type !== "findings" || !Array.isArray(record.sections))
      return mod;
    let modChanged = false;
    const sections = record.sections.map((sec) => {
      if (!sec || typeof sec !== "object" || Array.isArray(sec)) return sec;
      const section = sec as Record<string, unknown>;
      let secChanged = false;
      const next: Record<string, unknown> = { ...section };
      if (Array.isArray(section.items)) {
        const items = section.items.map((item) => {
          const cleaned = stripItemId(item);
          if (cleaned !== item) secChanged = true;
          return cleaned;
        });
        if (secChanged) next.items = items;
      }
      if (Array.isArray(section.groups)) {
        let groupsChanged = false;
        const groups = section.groups.map((grp) => {
          if (!grp || typeof grp !== "object" || Array.isArray(grp)) return grp;
          const group = grp as Record<string, unknown>;
          if (!Array.isArray(group.items)) return grp;
          let groupItemsChanged = false;
          const items = group.items.map((item) => {
            const cleaned = stripItemId(item);
            if (cleaned !== item) groupItemsChanged = true;
            return cleaned;
          });
          if (!groupItemsChanged) return grp;
          groupsChanged = true;
          return { ...group, items };
        });
        if (groupsChanged) {
          secChanged = true;
          next.groups = groups;
        }
      }
      if (!secChanged) return sec;
      modChanged = true;
      return next;
    });
    return modChanged ? { ...record, sections } : mod;
  });
  return changed ? { ...doc, modules } : raw;
}

export class PresentationStore {
  /** In-memory index of `${threadId}:${turnId}` keys for valid stored enhanced responses. */
  private readonly enhancedResponseTurns: Set<string>;

  constructor(private readonly db: Database) {
    this.enhancedResponseTurns = new Set<string>();
    const rows = this.db
      .prepare(
        `SELECT * FROM ws_post_turn_document
         WHERE json_extract(document, '$.kind') = 'brief'`,
      )
      .all() as Row[];
    for (const row of rows) {
      if (this.parse(row) !== null) {
        this.enhancedResponseTurns.add(`${row.thread_id}:${row.turn_id}`);
      }
    }
  }

  /** True when a valid document is stored for `messageId`. */
  has(messageId: string): boolean {
    return this.get(messageId) !== null;
  }

  /**
   * Stores a document unless a valid one is already stored; replaces any
   * existing row that no longer validates under the current schema. True when
   * this call stored it.
   */
  save(entry: StoredPresentation): boolean {
    const existing = this.db
      .prepare("SELECT * FROM ws_post_turn_document WHERE message_id = ?")
      .get(entry.messageId) as Row | undefined;
    if (existing && this.parse(existing) !== null) {
      this.clearPending(entry.messageId);
      this.clearIssue(entry.messageId);
      return false;
    }
    const workstream = entry.workstream
      ? JSON.stringify(entry.workstream)
      : null;
    const document = JSON.stringify(entry.document);
    const absorbed = entry.absorbedMessageIds?.length
      ? JSON.stringify(entry.absorbedMessageIds)
      : null;
    const result = existing
      ? this.db
          .prepare(
            `UPDATE ws_post_turn_document
             SET thread_id = ?, turn_id = ?, workstream = ?, document = ?, created_at = ?, absorbed_message_ids = ?
             WHERE message_id = ?`,
          )
          .run(
            entry.threadId,
            entry.turnId,
            workstream,
            document,
            entry.createdAt,
            absorbed,
            entry.messageId,
          )
      : this.db
          .prepare(
            `INSERT INTO ws_post_turn_document (message_id, thread_id, turn_id, workstream, document, created_at, absorbed_message_ids)
             VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(message_id) DO NOTHING`,
          )
          .run(
            entry.messageId,
            entry.threadId,
            entry.turnId,
            workstream,
            document,
            entry.createdAt,
            absorbed,
          );
    if (result.changes > 0 && isEnhancedResponseDocument(entry.document)) {
      this.enhancedResponseTurns.add(`${entry.threadId}:${entry.turnId}`);
    }
    this.clearPending(entry.messageId);
    this.clearIssue(entry.messageId);
    return result.changes > 0;
  }

  /**
   * Records why an assistant message did not produce a stored document
   * (failed, skipped, or model returned `none`), replacing any older issue for
   * the same message.
   */
  recordIssue(entry: {
    messageId: string;
    threadId: string;
    turnId: string;
    kind: PresentationIssueKind;
    reason: string;
    traceId?: string | null;
    updatedAt?: number;
  }): void {
    const trimmed = entry.reason.trim();
    const reason =
      trimmed.length > ISSUE_REASON_MAX
        ? `${trimmed.slice(0, ISSUE_REASON_MAX - 1).trimEnd()}…`
        : trimmed || "Unknown error.";
    this.db
      .prepare(
        `INSERT INTO ws_post_turn_issue (message_id, thread_id, turn_id, kind, reason, trace_id, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(message_id) DO UPDATE SET
           thread_id = excluded.thread_id,
           turn_id = excluded.turn_id,
           kind = excluded.kind,
           reason = excluded.reason,
           trace_id = excluded.trace_id,
           updated_at = excluded.updated_at`,
      )
      .run(
        entry.messageId,
        entry.threadId,
        entry.turnId,
        entry.kind,
        reason,
        entry.traceId ?? null,
        entry.updatedAt ?? Date.now(),
      );
  }

  /** True when an issue is already recorded for `messageId`. */
  hasIssue(messageId: string): boolean {
    return !!this.db
      .prepare("SELECT 1 FROM ws_post_turn_issue WHERE message_id = ?")
      .get(messageId);
  }

  /** Removes a recorded issue for one assistant message. */
  clearIssue(messageId: string): void {
    this.db
      .prepare("DELETE FROM ws_post_turn_issue WHERE message_id = ?")
      .run(messageId);
  }

  /** Recorded issues for one thread, newest first. */
  listIssues(threadId: string): PresentationIssue[] {
    const rows = this.db
      .prepare(
        `SELECT message_id, thread_id, turn_id, kind, reason, trace_id, updated_at
         FROM ws_post_turn_issue
         WHERE thread_id = ?
         ORDER BY updated_at DESC
         LIMIT ?`,
      )
      .all(threadId, THREAD_LIMIT) as IssueRow[];
    const out: PresentationIssue[] = [];
    for (const row of rows) {
      const parsed = presentationIssueSchema.safeParse({
        messageId: row.message_id,
        turnId: row.turn_id,
        kind: row.kind,
        reason: row.reason,
        ...(row.trace_id ? { traceId: row.trace_id } : {}),
        updatedAt: row.updated_at,
      });
      if (parsed.success) out.push(parsed.data);
    }
    return out;
  }

  /**
   * Records a message waiting for or running enhanced-response composition so a
   * plugin reload can resume it. Keeps the original timestamp and attempt count
   * if the message is already queued.
   */
  enqueuePending(entry: {
    messageId: string;
    threadId: string;
    turnId: string;
    createdAt?: number;
  }): void {
    this.db
      .prepare(
        `INSERT INTO ws_post_turn_pending (message_id, thread_id, turn_id, attempts, created_at)
         VALUES (?, ?, ?, 0, ?) ON CONFLICT(message_id) DO NOTHING`,
      )
      .run(
        entry.messageId,
        entry.threadId,
        entry.turnId,
        entry.createdAt ?? Date.now(),
      );
  }

  /** Increments and returns the recorded attempt count for a pending message. */
  recordPendingAttempt(messageId: string): number {
    this.db
      .prepare(
        "UPDATE ws_post_turn_pending SET attempts = attempts + 1 WHERE message_id = ?",
      )
      .run(messageId);
    const row = this.db
      .prepare("SELECT attempts FROM ws_post_turn_pending WHERE message_id = ?")
      .get(messageId) as { attempts: number } | undefined;
    return row?.attempts ?? 0;
  }

  /** Removes one message from the pending queue. */
  clearPending(messageId: string): void {
    this.db
      .prepare("DELETE FROM ws_post_turn_pending WHERE message_id = ?")
      .run(messageId);
  }

  /** Removes every pending composition for a thread without touching stored documents. */
  clearPendingForThread(threadId: string): number {
    return this.db
      .prepare("DELETE FROM ws_post_turn_pending WHERE thread_id = ?")
      .run(threadId).changes;
  }

  /** Pending compositions in FIFO order. */
  listPending(): PendingPresentation[] {
    const rows = this.db
      .prepare(
        `SELECT message_id, thread_id, turn_id, attempts, created_at
         FROM ws_post_turn_pending
         ORDER BY created_at ASC, rowid ASC`,
      )
      .all() as PendingRow[];
    return rows.map((row) => ({
      messageId: row.message_id,
      threadId: row.thread_id,
      turnId: row.turn_id,
      attempts: row.attempts,
      createdAt: row.created_at,
    }));
  }

  /** Turn IDs currently queued or actively composing for one thread. */
  pendingTurnsForThread(threadId: string): string[] {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT turn_id FROM ws_post_turn_pending WHERE thread_id = ?`,
      )
      .all(threadId) as { turn_id: string }[];
    return rows.map((row) => row.turn_id);
  }

  /** Drops expired, exhausted, or already-stored valid pending entries. */
  prunePending(options: { olderThan: number; maxAttempts: number }): number {
    let removed = this.db
      .prepare(
        `DELETE FROM ws_post_turn_pending
         WHERE created_at < ? OR attempts >= ?`,
      )
      .run(options.olderThan, options.maxAttempts).changes;
    const overlapping = this.db
      .prepare(
        `SELECT d.*
         FROM ws_post_turn_document d
         INNER JOIN ws_post_turn_pending p ON p.message_id = d.message_id`,
      )
      .all() as Row[];
    const drop = this.db.prepare(
      "DELETE FROM ws_post_turn_pending WHERE message_id = ?",
    );
    for (const row of overlapping) {
      if (this.parse(row) !== null) {
        removed += drop.run(row.message_id).changes;
      }
    }
    return removed;
  }

  /** True when a valid `EnhancedResponseDocument` (`kind: "brief"`) is stored for this turn. */
  hasEnhancedResponseForTurn(threadId: string, turnId: string): boolean {
    if (!this.enhancedResponseTurns.has(`${threadId}:${turnId}`)) return false;
    const rows = this.db
      .prepare(
        `SELECT * FROM ws_post_turn_document
         WHERE thread_id = ? AND turn_id = ?
           AND json_extract(document, '$.kind') = 'brief'`,
      )
      .all(threadId, turnId) as Row[];
    return rows.some((row) => this.parse(row) !== null);
  }

  /**
   * `${threadId}:${turnId}` keys for stored `EnhancedResponseDocument` (`kind: "brief"`)
   * rows. Served from memory so `stateSlices(["recaps"])` adds no SQL queries.
   */
  enhancedResponseTurnKeys(): ReadonlySet<string> {
    return this.enhancedResponseTurns;
  }

  /** One message's document, validated like `list`. */
  get(messageId: string): StoredPresentation | null {
    const row = this.db
      .prepare("SELECT * FROM ws_post_turn_document WHERE message_id = ?")
      .get(messageId) as Row | undefined;
    return row ? (this.parse(row) ?? null) : null;
  }

  /**
   * A thread's documents. Each is validated again on the way out, so a row
   * written by an older or newer schema is skipped instead of drawn.
   */
  list(threadId: string): StoredPresentation[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM ws_post_turn_document WHERE thread_id = ? ORDER BY created_at DESC LIMIT ?",
      )
      .all(threadId, THREAD_LIMIT) as Row[];
    return rows.flatMap((row) => {
      const entry = this.parse(row);
      return entry ? [entry] : [];
    });
  }

  /** A thread's plan outcomes by message id. */
  outcomes(threadId: string): Map<string, PlanOutcome> {
    const rows = this.db
      .prepare(
        "SELECT message_id, kind, message FROM ws_plan_outcome WHERE thread_id = ?",
      )
      .all(threadId) as OutcomeRow[];
    const out = new Map<string, PlanOutcome>();
    for (const row of rows) {
      const outcome = outcomeOf(row);
      if (outcome) out.set(row.message_id, outcome);
    }
    return out;
  }

  /**
   * Records a plan's outcome unless it has one; true when this call recorded
   * it, so two clicks or two windows can never both send.
   */
  settle(threadId: string, messageId: string, outcome: PlanOutcome): boolean {
    return (
      this.db
        .prepare(
          `INSERT INTO ws_plan_outcome (message_id, thread_id, kind, message, created_at)
           VALUES (?, ?, ?, ?, ?) ON CONFLICT(message_id) DO NOTHING`,
        )
        .run(
          messageId,
          threadId,
          outcome.kind,
          outcome.kind === "replied" ? outcome.message : null,
          Date.now(),
        ).changes > 0
    );
  }

  /** Reopens a plan whose answer could not be sent. */
  unsettle(messageId: string): void {
    this.db
      .prepare("DELETE FROM ws_plan_outcome WHERE message_id = ?")
      .run(messageId);
  }

  /** The thread's plans that have no outcome yet, with the turn each ended. */
  openPlans(threadId: string): { messageId: string; turnId: string }[] {
    return (
      this.db
        .prepare(
          `SELECT d.message_id, d.turn_id FROM ws_post_turn_document d
           LEFT JOIN ws_plan_outcome o ON o.message_id = d.message_id
           WHERE d.thread_id = ? AND o.message_id IS NULL
             AND json_type(d.document, '$.plan') = 'object'`,
        )
        .all(threadId) as { message_id: string; turn_id: string }[]
    ).map((row) => ({ messageId: row.message_id, turnId: row.turn_id }));
  }

  private parse(row: Row): StoredPresentation | null {
    let raw: unknown;
    let workstream: DocumentWorkstream | null = null;
    let absorbedMessageIds: string[] | undefined;
    try {
      raw = JSON.parse(row.document);
      if (row.workstream) {
        const parsed = documentWorkstreamSchema.safeParse(
          JSON.parse(row.workstream),
        );
        workstream = parsed.success ? parsed.data : null;
      }
      if (row.absorbed_message_ids) {
        const parsed = JSON.parse(row.absorbed_message_ids);
        if (
          Array.isArray(parsed) &&
          parsed.every((id): id is string => typeof id === "string") &&
          parsed.length > 0
        ) {
          absorbedMessageIds = parsed;
        }
      }
    } catch {
      return null;
    }
    const valid = validateDocument(migrateStoredDocument(raw));
    if (!valid.ok) return null;
    return {
      messageId: row.message_id,
      threadId: row.thread_id,
      turnId: row.turn_id,
      workstream,
      document: valid.document,
      createdAt: row.created_at,
      ...(absorbedMessageIds ? { absorbedMessageIds } : {}),
    };
  }

  /** Removes a thread's documents, plan outcomes, and pending work; the documents removed. */
  forget(threadId: string): number {
    const prefix = `${threadId}:`;
    for (const key of [...this.enhancedResponseTurns]) {
      if (key.startsWith(prefix)) this.enhancedResponseTurns.delete(key);
    }
    this.db
      .prepare("DELETE FROM ws_post_turn_pending WHERE thread_id = ?")
      .run(threadId);
    this.db
      .prepare("DELETE FROM ws_post_turn_issue WHERE thread_id = ?")
      .run(threadId);
    this.db
      .prepare("DELETE FROM ws_plan_outcome WHERE thread_id = ?")
      .run(threadId);
    return this.db
      .prepare("DELETE FROM ws_post_turn_document WHERE thread_id = ?")
      .run(threadId).changes;
  }
}
