/**
 * Tracked pull requests in the plugin database: one row per URL holding the
 * latest snapshot and the polling state beside it, and one link row per
 * thread that links it (`ws_thread_pull_request`). Rows are kept after a pull
 * request merges or closes, so a thread keeps its pull request history; a row
 * goes only when no thread links it any more.
 *
 * Links are deleted here explicitly rather than through the table's
 * `ON DELETE CASCADE`, which SQLite enforces only with `foreign_keys` on.
 */
import { randomUUID } from "node:crypto";
import {
  markMissingDetails,
  pullRequestSnapshotSchema,
  type PullRequestLinkRole,
  type PullRequestLinkSource,
  type PullRequestThreadLink,
  type TrackedPullRequest,
} from "../../domain/pullRequests.ts";
import type { Database } from "../db.ts";

export type StoredPullRequest = {
  item: TrackedPullRequest;
  /** When the next read is due; null once the pull request ended. */
  nextPollAt: number | null;
  /** Reads in a row that failed. */
  failures: number;
};

type Row = {
  id: string;
  data: string;
  next_poll_at: number | null;
  failures: number;
};

type LinkRow = {
  thread_id: string;
  pr_id: string;
  source: string;
  role: string | null;
  position: number;
  created_at: number;
};

const SOURCES: readonly PullRequestLinkSource[] = [
  "prompt",
  "approval",
  "explicit",
];
/** A stronger source replaces a weaker one: a person's `pr track` beats a prompt mention. */
const strength = (source: PullRequestLinkSource) => SOURCES.indexOf(source);

const ROLES = new Set<string>(["author", "review", "related"]);

function toLink(row: LinkRow): PullRequestThreadLink {
  return {
    threadId: row.thread_id,
    source: (SOURCES as readonly string[]).includes(row.source)
      ? (row.source as PullRequestLinkSource)
      : "explicit",
    role:
      row.role !== null && ROLES.has(row.role)
        ? (row.role as PullRequestLinkRole)
        : null,
    position: row.position,
    createdAt: row.created_at,
  };
}

function decode(
  row: Row,
  links: readonly PullRequestThreadLink[],
): StoredPullRequest | null {
  try {
    const parsed = pullRequestSnapshotSchema.safeParse(
      markMissingDetails(JSON.parse(row.data)),
    );
    return parsed.success
      ? {
          item: { ...parsed.data, id: row.id, links: [...links] },
          nextPollAt: row.next_poll_at,
          failures: row.failures,
        }
      : null;
  } catch {
    return null;
  }
}

const SELECT = "SELECT id, data, next_poll_at, failures FROM ws_pull_request";
const LINKS =
  "SELECT thread_id, pr_id, source, role, position, created_at FROM ws_thread_pull_request";
const LINK_ORDER = "ORDER BY created_at, thread_id";

export type LinkChange = "added" | "updated" | "unchanged";

export class PullRequestStore {
  constructor(private readonly db: Database) {}

  /** Every stored row with its links; one that no longer parses is dropped. */
  all(): StoredPullRequest[] {
    const rows = this.db
      .prepare(`${SELECT} ORDER BY created_at, id`)
      .all() as Row[];
    const links = new Map<string, PullRequestThreadLink[]>();
    for (const link of this.db
      .prepare(`${LINKS} ${LINK_ORDER}`)
      .all() as LinkRow[]) {
      const list = links.get(link.pr_id) ?? [];
      list.push(toLink(link));
      links.set(link.pr_id, list);
    }
    const out: StoredPullRequest[] = [];
    for (const row of rows) {
      const stored = decode(row, links.get(row.id) ?? []);
      if (stored) out.push(stored);
      else this.remove(row.id);
    }
    return out;
  }

  get(id: string): StoredPullRequest | null {
    const row = this.db.prepare(`${SELECT} WHERE id = ?`).get(id) as
      Row | undefined;
    return row ? decode(row, this.linksOf(row.id)) : null;
  }

  findByUrl(url: string): StoredPullRequest | null {
    const row = this.db.prepare(`${SELECT} WHERE url = ?`).get(url) as
      Row | undefined;
    return row ? decode(row, this.linksOf(row.id)) : null;
  }

  linksOf(prId: string): PullRequestThreadLink[] {
    return (
      this.db
        .prepare(`${LINKS} WHERE pr_id = ? ${LINK_ORDER}`)
        .all(prId) as LinkRow[]
    ).map(toLink);
  }

  /** The ids of the pull requests a thread links. */
  idsForThread(threadId: string): string[] {
    return (
      this.db
        .prepare(
          "SELECT pr_id FROM ws_thread_pull_request WHERE thread_id = ? ORDER BY position, created_at, pr_id",
        )
        .all(threadId) as { pr_id: string }[]
    ).map((row) => row.pr_id);
  }

  /** A new id for a row that does not exist yet. */
  newId(): string {
    return `pr_${randomUUID()}`;
  }

  /**
   * Writes a row's snapshot and polling state, replacing the one with its id.
   * Its links are written only through `link` and `unlink`.
   */
  put(stored: StoredPullRequest, now: number): void {
    const { links: _links, ...snapshot } = stored.item;
    this.db
      .prepare(
        `INSERT INTO ws_pull_request
           (id, url, host_id, data, next_poll_at, failures, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           url = excluded.url, host_id = excluded.host_id, data = excluded.data,
           next_poll_at = excluded.next_poll_at, failures = excluded.failures,
           expires_at = excluded.expires_at`,
      )
      .run(
        snapshot.id,
        snapshot.url,
        snapshot.hostId,
        JSON.stringify(snapshot),
        stored.nextPollAt,
        stored.failures,
        snapshot.expiresAt,
        now,
      );
  }

  /**
   * Links a thread to a pull request, leaving every other thread's link
   * alone. Linking again keeps the link's place, takes a role when one is
   * given, and keeps the stronger of the two sources.
   */
  link(
    prId: string,
    input: {
      threadId: string;
      source: PullRequestLinkSource;
      role: PullRequestLinkRole | null;
    },
    now: number,
  ): LinkChange {
    return this.db.transaction((): LinkChange => {
      const existing = this.db
        .prepare(`${LINKS} WHERE thread_id = ? AND pr_id = ?`)
        .get(input.threadId, prId) as LinkRow | undefined;
      if (!existing) {
        const { next } = this.db
          .prepare(
            "SELECT COALESCE(MAX(position) + 1, 0) AS next FROM ws_thread_pull_request WHERE thread_id = ?",
          )
          .get(input.threadId) as { next: number };
        this.db
          .prepare(
            `INSERT INTO ws_thread_pull_request
               (thread_id, pr_id, source, role, position, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .run(input.threadId, prId, input.source, input.role, next, now);
        return "added";
      }
      const current = toLink(existing);
      const source =
        strength(input.source) > strength(current.source)
          ? input.source
          : current.source;
      const role = input.role ?? current.role;
      if (source === current.source && role === current.role)
        return "unchanged";
      this.db
        .prepare(
          "UPDATE ws_thread_pull_request SET source = ?, role = ? WHERE thread_id = ? AND pr_id = ?",
        )
        .run(source, role, input.threadId, prId);
      return "updated";
    })();
  }

  /** Removes one thread's link; whether it was there. */
  unlink(prId: string, threadId: string): boolean {
    return (
      this.db
        .prepare(
          "DELETE FROM ws_thread_pull_request WHERE thread_id = ? AND pr_id = ?",
        )
        .run(threadId, prId).changes > 0
    );
  }

  /** Removes a row and every link to it. */
  remove(id: string): boolean {
    return this.db.transaction(() => {
      this.db
        .prepare("DELETE FROM ws_thread_pull_request WHERE pr_id = ?")
        .run(id);
      return (
        this.db.prepare("DELETE FROM ws_pull_request WHERE id = ?").run(id)
          .changes > 0
      );
    })();
  }

  /** Removes a row when no thread links it; whether it went. */
  removeIfUnlinked(id: string): boolean {
    return (
      this.db
        .prepare(
          "DELETE FROM ws_pull_request WHERE id = ? AND NOT EXISTS (SELECT 1 FROM ws_thread_pull_request WHERE pr_id = ?)",
        )
        .run(id, id).changes > 0
    );
  }

  /** Drops rows no thread links, and links to rows that are gone; how many rows. */
  pruneUnlinked(): number {
    return this.db.transaction(() => {
      this.db
        .prepare(
          "DELETE FROM ws_thread_pull_request WHERE pr_id NOT IN (SELECT id FROM ws_pull_request)",
        )
        .run();
      return this.db
        .prepare(
          "DELETE FROM ws_pull_request WHERE id NOT IN (SELECT pr_id FROM ws_thread_pull_request)",
        )
        .run().changes;
    })();
  }
}
