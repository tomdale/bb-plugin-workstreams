import { isDeepStrictEqual } from "node:util";
import { randomUUID } from "node:crypto";
import { reviewTriageChannel } from "../../domain/changes.ts";
import type { Database } from "../db.ts";
import {
  MAX_REVIEW_TRIAGE_ITEMS,
  reviewTriageSessionSchema,
  type ReviewTriageItemDecision,
  type ReviewTriageItemInput,
  type ReviewTriageResponse,
  type ReviewTriageSession,
  type ReviewTriageToolInput,
  type ReviewTriageToolResult,
} from "./contracts.ts";

function upsertItem(
  session: ReviewTriageSession,
  incoming: ReviewTriageItemInput,
) {
  const index = session.items.findIndex((item) => item.id === incoming.id);
  const previous = session.items[index];
  if (!previous && session.items.length >= MAX_REVIEW_TRIAGE_ITEMS) {
    throw new Error("Too many triage items");
  }
  const existingDecision = Object.hasOwn(session.decisions, incoming.id)
    ? session.decisions[incoming.id]
    : undefined;
  const revised =
    !previous ||
    previous.recommendedAction !== incoming.recommendedAction ||
    !isDeepStrictEqual(previous.reply, incoming.reply) ||
    previous.assessment.fixedInCommit !== incoming.assessment.fixedInCommit ||
    incoming.discussionReply !== undefined ||
    Boolean(previous.withdrawn) !== Boolean(incoming.withdrawn);
  const stored = {
    ...incoming,
    addedAt: previous?.addedAt ?? Date.now(),
    revision: (previous?.revision ?? 0) + Number(revised),
    previousReplyBody:
      previous?.reply?.body !== undefined &&
      previous.reply.body !== incoming.reply?.body
        ? previous.reply.body
        : previous?.previousReplyBody,
    lastUserNote:
      existingDecision?.decision === "discuss"
        ? existingDecision.feedback
        : previous?.lastUserNote,
  };
  if (previous) session.items[index] = stored;
  else session.items.push(stored);
  if (revised || !existingDecision) {
    session.decisions = {
      ...session.decisions,
      [incoming.id]: {
        itemId: incoming.id,
        revision: stored.revision,
        decision: incoming.withdrawn ? "skip" : "undecided",
      },
    };
  }
}

export class ReviewTriageSessionStore {
  constructor(
    private db: Database,
    private publish: (
      channel: string,
      payload: { session: string; updatedAt: number },
    ) => void,
  ) {}

  private decode(row: unknown): ReviewTriageSession | null {
    return row
      ? reviewTriageSessionSchema.parse(
          JSON.parse((row as { data_json: string }).data_json),
        )
      : null;
  }

  get(threadId: string, session: string): ReviewTriageSession | null {
    return this.decode(
      this.db
        .prepare(
          "SELECT data_json FROM ws_review_triage_session WHERE thread_id=? AND session=?",
        )
        .get(threadId, session),
    );
  }

  require(threadId: string, session: string): ReviewTriageSession {
    const found = this.get(threadId, session);
    if (!found)
      throw new Error("Review triage session not found on this thread");
    return found;
  }

  getActive(threadId: string): ReviewTriageSession | null {
    return this.decode(
      this.db
        .prepare(
          "SELECT data_json FROM ws_review_triage_session WHERE thread_id=? AND status='awaiting_review' ORDER BY updated_at DESC,rowid DESC LIMIT 1",
        )
        .get(threadId),
    );
  }

  orphaned(threadId: string): ReviewTriageSession[] {
    const rows = this.db
      .prepare(
        `SELECT data_json FROM ws_review_triage_session s
      WHERE thread_id=? AND status='awaiting_review' AND NOT EXISTS (
        SELECT 1 FROM ws_question q WHERE q.thread_id=s.thread_id AND q.status IN ('pending','sending')
        AND json_extract(q.payload,'$.session')=s.session)`,
      )
      .all(threadId);
    return rows.map((row) => this.decode(row)!);
  }

  dismissOrphaned(
    threadId: string,
    matches: (s: ReviewTriageSession) => boolean = () => true,
  ): boolean {
    const abandoned = this.orphaned(threadId).filter(matches);
    for (const s of abandoned) {
      this.persist({ ...s, status: "dismissed", hidden: false });
    }
    return abandoned.length > 0;
  }

  deleteByThread(threadId: string): void {
    this.db
      .prepare("DELETE FROM ws_review_triage_session WHERE thread_id=?")
      .run(threadId);
  }

  private persist(session: ReviewTriageSession): ReviewTriageSession {
    const next: ReviewTriageSession = { ...session, updatedAt: Date.now() };
    this.db
      .prepare(
        "INSERT INTO ws_review_triage_session(session,thread_id,status,data_json,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(session) DO UPDATE SET status=excluded.status,data_json=excluded.data_json,updated_at=excluded.updated_at",
      )
      .run(
        next.session,
        next.threadId,
        next.status,
        JSON.stringify(next),
        next.updatedAt,
      );
    this.publish(reviewTriageChannel(next.threadId), {
      session: next.session,
      updatedAt: next.updatedAt,
    });
    return next;
  }

  prepare(
    input: ReviewTriageToolInput & { threadId: string },
  ): ReviewTriageSession {
    const existing = input.session
      ? this.require(input.threadId, input.session)
      : null;
    if (!existing) {
      if (!input.title)
        throw new Error("Provide a title for a new triage session");
      if (!input.items?.length) {
        throw new Error("Provide at least one item for a new triage session");
      }
    }
    const base: ReviewTriageSession = existing
      ? {
          ...existing,
          title: input.title ?? existing.title,
          summary: input.summary ?? existing.summary,
          pullRequest: input.pullRequest ?? existing.pullRequest,
          status: "awaiting_review",
          items: existing.items.map((item) => ({ ...item })),
          decisions: { ...existing.decisions },
          hidden: false,
          ...(input.submissionError
            ? { submissionError: input.submissionError }
            : {}),
        }
      : {
          session: `triage_${randomUUID().slice(0, 12)}`,
          threadId: input.threadId,
          title: input.title!,
          ...(input.summary ? { summary: input.summary } : {}),
          ...(input.pullRequest ? { pullRequest: input.pullRequest } : {}),
          status: "awaiting_review",
          items: [],
          decisions: {},
          hidden: false,
          ...(input.submissionError
            ? { submissionError: input.submissionError }
            : {}),
          updatedAt: Date.now(),
        };

    if (!input.submissionError) delete base.submissionError;
    delete base.approval;
    delete base.githubPlan;

    // Validate duplicate IDs inside one call so an agent cannot accidentally
    // overwrite its own item inside the same batch.
    if (input.items) {
      const seen = new Set<string>();
      for (const item of input.items) {
        if (seen.has(item.id)) {
          throw new Error(`Duplicate triage item id "${item.id}"`);
        }
        seen.add(item.id);
        upsertItem(base, item);
      }
    }

    if (base.items.length === 0) {
      throw new Error("Triage session has no items");
    }

    // Items that only had a reply action recommended without a PR target are
    // rejected early with a clear error.
    if (!base.pullRequest) {
      const bad = base.items.find(
        (item) => item.recommendedAction === "reply" && !item.withdrawn,
      );
      if (bad) {
        throw new Error(
          `Item "${bad.id}" recommends "reply" without pullRequest context`,
        );
      }
    }

    return this.persist(base);
  }

  saveDraft({
    threadId,
    session,
    decision,
    hidden,
  }: {
    threadId: string;
    session: string;
    decision?: ReviewTriageItemDecision;
    hidden?: boolean;
  }): ReviewTriageSession {
    const current = this.require(threadId, session);
    if (current.status !== "awaiting_review") return current;
    const next: ReviewTriageSession = {
      ...current,
      decisions: { ...current.decisions },
    };
    if (decision) {
      const stored = current.items.find((item) => item.id === decision.itemId);
      if (!stored) throw new Error("Unknown triage item");
      // Ignore stale debounced saves from an earlier item revision so a late
      // request cannot clobber decisions recorded against the current revision.
      if (
        decision.revision !== undefined &&
        decision.revision !== stored.revision
      ) {
        return current;
      }
      next.decisions[decision.itemId] = {
        ...decision,
        revision: stored.revision,
        updatedAt: Date.now(),
      };
    }
    if (hidden !== undefined) next.hidden = hidden;
    return this.persist(next);
  }

  finish(
    threadId: string,
    session: string,
    result: ReviewTriageToolResult,
    response?: ReviewTriageResponse,
  ): ReviewTriageSession {
    const current = this.require(threadId, session);
    const decisions = { ...current.decisions };
    if (response) {
      for (const item of response.items) {
        const stored = current.items.find((entry) => entry.id === item.id);
        if (!stored) continue;
        decisions[item.id] = {
          itemId: item.id,
          decision: item.decision,
          revision: stored.revision,
          ...(current.decisions[item.id]?.restored ? { restored: true } : {}),
          ...(item.reply ? { reply: item.reply } : {}),
          ...(item.feedback ? { feedback: item.feedback } : {}),
          ...(item.feedbackScope ? { feedbackScope: item.feedbackScope } : {}),
          updatedAt: Date.now(),
        };
      }
    }
    const status: ReviewTriageSession["status"] =
      result.outcome === "confirm"
        ? "submitted"
        : result.outcome === "discuss"
          ? "awaiting_review"
          : "dismissed";
    const next: ReviewTriageSession = {
      ...current,
      status,
      decisions,
      hidden: false,
    };
    if (result.outcome === "confirm" && result.approval && result.github) {
      next.approval = result.approval;
      next.githubPlan = result.github;
    } else {
      delete next.approval;
      delete next.githubPlan;
    }
    return this.persist(next);
  }

  close(
    threadId: string,
    session: string,
    status: "dismissed" | "submitted" = "dismissed",
  ): void {
    const current = this.get(threadId, session);
    if (!current || current.status !== "awaiting_review") return;
    this.persist({ ...current, status, hidden: false });
  }
}
