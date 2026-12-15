import { isDeepStrictEqual } from "node:util";
import { randomUUID } from "node:crypto";
import { reviewTarget } from "./target.ts";
import { prReviewChannel } from "../../domain/changes.ts";
import type { Database } from "../db.ts";
import {
  MAX_PR_REVIEW_FINDINGS,
  prReviewSessionSchema,
  type AddPrReviewFindingToolInput,
  type PrReviewApprovalToolInput,
  type PrReviewFindingInput,
  type PrReviewGithubPlan,
  type PrReviewSession,
  type PrReviewTarget,
  type PrReviewFindingDecision,
  type PrReviewEnvelopeDraft,
  type PrReviewResponse,
  type PrReviewToolResult,
} from "./contracts.ts";

type SessionKey = { threadId: string; session: string };
import type { ReviewContext } from "./pending-snapshot.ts";
function upsert(s: PrReviewSession, f: PrReviewFindingInput) {
  const i = s.findings.findIndex((old) => old.id === f.id);
  const old = s.findings[i];
  if (!old && s.findings.length >= MAX_PR_REVIEW_FINDINGS)
    throw new Error("Too many review findings");
  const d = Object.hasOwn(s.decisions, f.id) ? s.decisions[f.id] : undefined;
  const revised =
    !old ||
    old.comment.body !== f.comment.body ||
    !isDeepStrictEqual(old.comment.target, f.comment.target) ||
    f.reply !== undefined ||
    !!old.withdrawn !== !!f.withdrawn;
  const stored = {
    ...f,
    addedAt: old?.addedAt ?? Date.now(),
    revision: (old?.revision ?? 0) + Number(revised),
    previousBody:
      old && old.comment.body !== f.comment.body
        ? old.comment.body
        : old?.previousBody,
    lastUserNote: d?.decision === "discuss" ? d.feedback : old?.lastUserNote,
  };
  if (old) s.findings[i] = stored;
  else s.findings.push(stored);
  if (revised || !d)
    s.decisions = {
      ...s.decisions,
      [f.id]: {
        findingId: f.id,
        revision: stored.revision,
        decision: f.withdrawn ? "skip" : "undecided",
      },
    };
}

export class PrReviewSessionStore {
  constructor(
    private db: Database,
    private publish: (
      channel: string,
      payload: { session: string; updatedAt: number },
    ) => void,
  ) {}
  private decode(row: unknown): PrReviewSession | null {
    return row
      ? prReviewSessionSchema.parse(
          JSON.parse((row as { data_json: string }).data_json),
        )
      : null;
  }
  get(threadId: string, session: string) {
    return this.decode(
      this.db
        .prepare(
          "SELECT data_json FROM ws_pr_review_session WHERE thread_id=? AND session=?",
        )
        .get(threadId, session),
    );
  }
  require(threadId: string, session: string) {
    const s = this.get(threadId, session);
    if (!s) throw new Error("Review session not found on this thread");
    return s;
  }
  getActive(threadId: string) {
    return this.decode(
      this.db
        .prepare(
          "SELECT data_json FROM ws_pr_review_session WHERE thread_id=? AND status IN ('streaming','awaiting_review') ORDER BY updated_at DESC,rowid DESC LIMIT 1",
        )
        .get(threadId),
    );
  }
  orphaned(threadId: string) {
    const rows = this.db
      .prepare(
        `SELECT data_json FROM ws_pr_review_session s
      WHERE thread_id=? AND (status='streaming' OR (status='awaiting_review' AND NOT EXISTS (
        SELECT 1 FROM ws_question q WHERE q.thread_id=s.thread_id AND q.status IN ('pending','sending')
        AND json_extract(q.payload,'$.session')=s.session)))`,
      )
      .all(threadId);
    return rows.map((row) => this.decode(row)!);
  }
  dismissOrphaned(
    threadId: string,
    matches: (s: PrReviewSession) => boolean = () => true,
  ) {
    const abandoned = this.orphaned(threadId).filter(matches);
    for (const s of abandoned) this.persist({ ...s, status: "dismissed" });
    return abandoned.length > 0;
  }
  deleteByThread(threadId: string) {
    this.db
      .prepare("DELETE FROM ws_pr_review_session WHERE thread_id=?")
      .run(threadId);
  }
  /**
   * All active (streaming / awaiting_review) sessions plus up to `recentLimit`
   * recent closed sessions, annotated with whether an active session is
   * orphaned (no pending question row).
   */
  debugList(
    recentLimit = 30,
  ): { session: PrReviewSession; orphaned: boolean }[] {
    type Row = { data_json: string; orphaned: number };
    const select = (where: string, limit?: number) => {
      const sql = `SELECT s.data_json,
        CASE WHEN s.status='streaming' OR (s.status='awaiting_review' AND NOT EXISTS (
          SELECT 1 FROM ws_question q WHERE q.thread_id=s.thread_id
            AND q.status IN ('pending','sending')
            AND json_extract(q.payload,'$.session')=s.session
        )) THEN 1 ELSE 0 END AS orphaned
        FROM ws_pr_review_session s
        WHERE ${where}
        ORDER BY s.updated_at DESC, s.rowid DESC${limit !== undefined ? " LIMIT ?" : ""}`;
      const rows = (
        limit !== undefined
          ? this.db.prepare(sql).all(limit)
          : this.db.prepare(sql).all()
      ) as Row[];
      const out: { session: PrReviewSession; orphaned: boolean }[] = [];
      for (const row of rows) {
        try {
          const session = this.decode(row);
          if (session) out.push({ session, orphaned: row.orphaned === 1 });
        } catch {
          // Skip malformed legacy rows in debug snapshots.
        }
      }
      return out;
    };
    const active = select("s.status IN ('streaming','awaiting_review')");
    const closed = select(
      "s.status NOT IN ('streaming','awaiting_review')",
      recentLimit,
    );
    return [...active, ...closed];
  }
  private persist(s: PrReviewSession) {
    s.updatedAt = Date.now();
    this.db
      .prepare(
        "INSERT INTO ws_pr_review_session(session,thread_id,status,data_json,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(session) DO UPDATE SET status=excluded.status,data_json=excluded.data_json,updated_at=excluded.updated_at",
      )
      .run(s.session, s.threadId, s.status, JSON.stringify(s), s.updatedAt);
    this.publish(prReviewChannel(s.threadId), {
      session: s.session,
      updatedAt: s.updatedAt,
    });
    return s;
  }
  private open(
    threadId: string,
    pullRequest: PrReviewTarget,
    session?: string,
    options: { retry?: boolean; reopenDismissed?: boolean } = {},
  ): PrReviewSession {
    const { retry = false, reopenDismissed = false } = options;
    const target = reviewTarget(pullRequest);
    if (session) {
      const s = this.require(threadId, session);
      if (
        s.pullRequest.repository.toLowerCase() !==
          pullRequest.repository.toLowerCase() ||
        reviewTarget(s.pullRequest).hostname !== target.hostname ||
        s.pullRequest.number !== pullRequest.number ||
        s.pullRequest.headSha !== pullRequest.headSha ||
        s.pullRequest.baseSha !== pullRequest.baseSha
      )
        throw new Error("PR or reviewed commit does not match session");
      if (
        (s.status === "dismissed" && !reopenDismissed) ||
        (s.status === "submitted" && !retry)
      )
        throw new Error("Review session is closed");
      return s;
    }
    const prior = this.decode(
      this.db
        .prepare(
          "SELECT data_json FROM ws_pr_review_session WHERE thread_id=? AND status='streaming'",
        )
        .get(threadId),
    );
    if (prior) this.persist({ ...prior, status: "dismissed" });
    return {
      threadId,
      session: randomUUID(),
      pullRequest,
      status: "streaming",
      summary: "",
      proposedEvent: "COMMENT",
      envelope: { summary: "", event: "COMMENT" },
      decisions: {},
      findings: [],
      hidden: false,
      updatedAt: Date.now(),
    };
  }
  addFinding(input: AddPrReviewFindingToolInput & { threadId: string }) {
    const { threadId, pullRequest, session, finding, expectedCount } = input;
    const s = this.open(threadId, pullRequest, session);
    upsert(s, finding);
    s.status = "streaming";
    if (expectedCount !== undefined) s.expectedCount = expectedCount;
    this.persist(s);
    const decisions = Object.values(s.decisions);
    return {
      session: s.session,
      findingId: finding.id,
      findingCount: s.findings.length,
      expectedCount: s.expectedCount,
      decidedCount: decisions.filter(
        (d) => d.decision === "post" || d.decision === "skip",
      ).length,
      pendingDiscussCount: decisions.filter((d) => d.decision === "discuss")
        .length,
    };
  }
  prepareForApproval(
    input: PrReviewApprovalToolInput & { threadId: string } & ReviewContext,
  ) {
    if (!input.session && !input.findings)
      throw new Error("Provide a session or findings");
    const s = this.open(input.threadId, input.pullRequest, input.session, {
      retry: !!input.submissionError,
      reopenDismissed: true,
    });
    for (const f of input.findings ?? []) upsert(s, f);
    if (input.summary !== undefined) {
      if (s.envelope.summary === s.summary) s.envelope.summary = input.summary;
      s.summary = input.summary;
    }
    if (input.proposedEvent !== undefined) {
      if (s.envelope.event === s.proposedEvent)
        s.envelope.event = input.proposedEvent;
      s.proposedEvent = input.proposedEvent;
    }
    s.status = "awaiting_review";
    delete s.approval;
    delete s.githubPlan;
    s.hidden = false;
    s.submissionError = input.submissionError;
    if (input.currentHeadSha !== undefined)
      s.currentHeadSha = input.currentHeadSha;
    if (input.reviewer) s.reviewer = input.reviewer;
    if (input.latestSubmittedReview !== undefined) {
      s.priorReviewId = input.latestSubmittedReview?.id ?? null;
      s.priorReview = input.latestSubmittedReview ?? null;
    }
    if (input.existingPendingReview !== undefined) {
      s.existingPendingReview = input.existingPendingReview;
      if (input.existingPendingReview?.nodeId)
        s.envelope.pendingReviewStrategy ??= "append";
      else delete s.envelope.pendingReviewStrategy;
    }
    return this.persist(s);
  }
  saveDraft({
    threadId,
    session,
    decision,
    envelope,
    hidden,
  }: SessionKey & {
    decision?: PrReviewFindingDecision;
    envelope?: PrReviewEnvelopeDraft;
    hidden?: boolean;
  }) {
    const s = this.require(threadId, session);
    if (s.status === "submitted" || s.status === "dismissed")
      throw new Error("Review session is closed");
    if (decision) {
      const finding = s.findings.find((f) => f.id === decision.findingId);
      if (!finding) throw new Error("Unknown finding");
      if (
        decision.revision !== undefined &&
        decision.revision !== finding.revision
      )
        return s;
      s.decisions = {
        ...s.decisions,
        [decision.findingId]: {
          ...decision,
          revision: finding.revision,
          updatedAt: Date.now(),
        },
      };
    }
    if (envelope) s.envelope = envelope;
    if (hidden !== undefined) s.hidden = hidden;
    return this.persist(s);
  }
  markOutcome({
    threadId,
    session,
    outcome,
    response,
    approval,
    githubPlan,
  }: SessionKey & {
    outcome: PrReviewToolResult["outcome"];
    response?: PrReviewResponse | null;
    approval?: string;
    githubPlan?: PrReviewGithubPlan;
  }) {
    const s = this.require(threadId, session);
    if (response) {
      if (response.session !== session)
        throw new Error("Review session mismatch");
      for (const { id, edited: _, ...decision } of response.findings) {
        s.decisions = {
          ...s.decisions,
          [id]: {
            revision: s.findings.find((f) => f.id === id)?.revision,
            restored: s.decisions[id]?.restored,
            ...decision,
            comment: decision.comment ?? s.decisions[id]?.comment,
            findingId: id,
            updatedAt: Date.now(),
          },
        };
      }
      if (response.review)
        s.envelope = {
          event: response.review.event,
          summary: response.review.body,
          pendingReviewStrategy: response.review.pendingReviewStrategy,
        };
    }
    if (outcome === "submit" && approval) {
      s.approval = approval;
      if (githubPlan) s.githubPlan = githubPlan;
      else delete s.githubPlan;
    } else {
      delete s.approval;
      delete s.githubPlan;
    }
    s.status =
      outcome === "submit"
        ? "submitted"
        : outcome === "dismissed"
          ? "dismissed"
          : "awaiting_review";
    return this.persist(s);
  }
}
