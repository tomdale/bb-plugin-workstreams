/**
 * PR review sessions (`AddPullRequestReviewFinding` /
 * `RequestPullRequestReviewApproval`) and PR approval cards
 * (`RequestPullRequestApproval`) section of the GitHub debug view.
 */
import { useMemo, useState } from "react";
import {
  approvalCardStatusLabel,
  approvalCardStatusTone,
  reviewSessionStatusLabel,
  reviewSessionStatusTone,
  type PullRequestDebugApprovalCard,
  type PullRequestDebugReviewSession,
} from "../../../domain/pullRequestDebug.ts";
import { relativeAge } from "../../../domain/presentation.ts";
import { DisclosureChevron } from "../../Disclosure.tsx";
import { KeyValueList, KeyValueRow } from "../../layout/KeyValueList.tsx";
import {
  DebugToneBadge,
  ExternalPrLink,
  JsonDisclosure,
  ThreadLinkButton,
  TimeHint,
} from "./shared.tsx";

export function ReviewApprovalSection({
  reviewSessions,
  approvalCards,
  query,
  now,
}: {
  reviewSessions: readonly PullRequestDebugReviewSession[];
  approvalCards: readonly PullRequestDebugApprovalCard[];
  query: string;
  now: number;
}) {
  const [expandedReviews, setExpandedReviews] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [expandedApprovals, setExpandedApprovals] = useState<
    ReadonlySet<string>
  >(() => new Set());

  const needle = query.trim().toLowerCase();
  const visibleReviews = useMemo(
    () =>
      reviewSessions.filter((s) => {
        if (!needle) return true;
        return (
          s.session.toLowerCase().includes(needle) ||
          s.threadId.toLowerCase().includes(needle) ||
          s.pullRequest.repository.toLowerCase().includes(needle) ||
          `#${s.pullRequest.number}`.includes(needle) ||
          (s.pullRequest.title ?? "").toLowerCase().includes(needle) ||
          s.status.toLowerCase().includes(needle)
        );
      }),
    [reviewSessions, needle],
  );
  const visibleApprovals = useMemo(
    () =>
      approvalCards.filter((card) => {
        if (!needle) return true;
        return (
          card.id.toLowerCase().includes(needle) ||
          card.threadId.toLowerCase().includes(needle) ||
          card.status.toLowerCase().includes(needle) ||
          card.pullRequests.some(
            (pr) =>
              pr.repository.toLowerCase().includes(needle) ||
              pr.title.toLowerCase().includes(needle) ||
              pr.head.toLowerCase().includes(needle) ||
              pr.base.toLowerCase().includes(needle),
          )
        );
      }),
    [approvalCards, needle],
  );

  const toggleReview = (session: string) => {
    setExpandedReviews((prev) => {
      const next = new Set(prev);
      if (next.has(session)) next.delete(session);
      else next.add(session);
      return next;
    });
  };
  const toggleApproval = (id: string) => {
    setExpandedApprovals((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div
      className="flex min-w-0 flex-col gap-6"
      data-ws-github-review-approval=""
    >
      <section className="flex min-w-0 flex-col gap-2.5">
        <h2 className="m-0 text-[13px] font-medium text-foreground">
          Pull request review sessions
        </h2>
        {visibleReviews.length === 0 ? (
          <p className="py-5 text-xs text-muted-foreground">
            {reviewSessions.length === 0
              ? "No pull request review sessions recorded."
              : "No review sessions match this filter."}
          </p>
        ) : (
          <ul
            role="list"
            className="m-0 flex list-none flex-col divide-y divide-border/60 rounded-lg border border-border/70 p-0"
          >
            {visibleReviews.map((session) => (
              <ReviewSessionRow
                key={session.session}
                session={session}
                now={now}
                expanded={expandedReviews.has(session.session)}
                onToggle={() => toggleReview(session.session)}
              />
            ))}
          </ul>
        )}
      </section>

      <section className="flex min-w-0 flex-col gap-2.5">
        <h2 className="m-0 text-[13px] font-medium text-foreground">
          Pull request approval cards
        </h2>
        {visibleApprovals.length === 0 ? (
          <p className="py-5 text-xs text-muted-foreground">
            {approvalCards.length === 0
              ? "No pull request approval cards recorded."
              : "No approval cards match this filter."}
          </p>
        ) : (
          <ul
            role="list"
            className="m-0 flex list-none flex-col divide-y divide-border/60 rounded-lg border border-border/70 p-0"
          >
            {visibleApprovals.map((card) => (
              <ApprovalCardRow
                key={card.id}
                card={card}
                now={now}
                expanded={expandedApprovals.has(card.id)}
                onToggle={() => toggleApproval(card.id)}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function ReviewSessionRow({
  session,
  now,
  expanded,
  onToggle,
}: {
  session: PullRequestDebugReviewSession;
  now: number;
  expanded: boolean;
  onToggle: () => void;
}) {
  const prLabel = `${session.pullRequest.repository}#${session.pullRequest.number}`;
  const findingsCountText =
    session.expectedCount !== null
      ? `${session.findingsTotal} of ${session.expectedCount} findings`
      : `${session.findingsTotal} ${session.findingsTotal === 1 ? "finding" : "findings"}`;

  return (
    <li
      className="flex min-w-0 flex-col"
      data-ws-github-review-row={session.session}
    >
      <div className="flex min-w-0 items-start gap-2.5 px-3 py-2.5 hover:bg-state-hover">
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={
            expanded
              ? `Hide review session details for ${prLabel}`
              : `Show review session details for ${prLabel}`
          }
          onClick={onToggle}
          className="mt-0.5 flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <DisclosureChevron open={expanded} className="text-current" />
        </button>

        <div className="w-28 shrink-0 pt-0.5">
          <DebugToneBadge tone={reviewSessionStatusTone(session)}>
            {reviewSessionStatusLabel(session)}
          </DebugToneBadge>
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="truncate text-[13px] font-medium leading-[18px] text-foreground">
              {prLabel}
            </span>
            {session.pullRequest.title ? (
              <span className="min-w-0 truncate text-xs text-muted-foreground">
                {session.pullRequest.title}
              </span>
            ) : null}
          </div>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-[11px] leading-4 text-muted-foreground">
            <ThreadLinkButton
              threadId={session.threadId}
              className="max-w-56 text-[11px] text-muted-foreground"
            />
            <span>{findingsCountText}</span>
            <span>
              Event: {session.envelopeEvent}
              {session.envelopeEvent !== session.proposedEvent
                ? ` (proposed ${session.proposedEvent})`
                : ""}
            </span>
            {session.headMoved ? (
              <span className="text-(--ws-needs-input-text)">Head moved</span>
            ) : null}
            {session.submissionError ? (
              <span className="text-(--ws-failed-text)">Submission error</span>
            ) : null}
            {session.hidden ? <span>Card hidden</span> : null}
          </div>
        </div>

        <div className="hidden w-24 shrink-0 flex-col items-end gap-0.5 pt-0.5 text-right text-[11px] leading-4 text-muted-foreground sm:flex">
          <span className="font-mono">
            {session.pullRequest.headSha.slice(0, 7)}
          </span>
          <TimeHint
            at={session.updatedAt}
            text={relativeAge(session.updatedAt, now)}
          />
        </div>

        <ExternalPrLink
          url={session.pullRequest.url}
          label={`Open ${prLabel} on GitHub`}
        />
      </div>

      {expanded ? (
        <div className="flex flex-col gap-3 border-t border-border/60 bg-muted/25 px-10 py-3 text-xs">
          {session.submissionError ? (
            <p
              role="alert"
              className="m-0 text-xs leading-4 text-(--ws-failed-text)"
            >
              Submission error: {session.submissionError}
            </p>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <KeyValueList labelWidth="wide">
              <KeyValueRow label="Session ID">
                <span className="break-all text-foreground">
                  {session.session}
                </span>
              </KeyValueRow>
              <KeyValueRow label="Thread">
                <ThreadLinkButton
                  threadId={session.threadId}
                  className="font-medium"
                />
              </KeyValueRow>
              <KeyValueRow label="Reviewed SHA">
                <span className="font-mono text-[11px]">
                  {session.pullRequest.headSha}
                </span>
              </KeyValueRow>
              <KeyValueRow label="Current head">
                {session.currentHeadSha ? (
                  <span
                    className={
                      session.headMoved
                        ? "font-mono text-[11px] text-(--ws-needs-input-text)"
                        : "font-mono text-[11px]"
                    }
                  >
                    {session.currentHeadSha}
                    {session.headMoved ? " (moved)" : " (matches)"}
                  </span>
                ) : (
                  "Not checked"
                )}
              </KeyValueRow>
              {session.pullRequest.baseSha ? (
                <KeyValueRow label="Base SHA">
                  <span className="font-mono text-[11px]">
                    {session.pullRequest.baseSha}
                  </span>
                </KeyValueRow>
              ) : null}
              <KeyValueRow label="Reviewer">
                {session.reviewerLogin ?? "Unknown"}
              </KeyValueRow>
            </KeyValueList>

            <KeyValueList labelWidth="wide">
              <KeyValueRow label="Dispositions">
                {session.dispositions.blocking} blocking,{" "}
                {session.dispositions.nonBlocking} non-blocking,{" "}
                {session.dispositions.question} questions
              </KeyValueRow>
              <KeyValueRow label="Decisions">
                {session.decisions.post} post, {session.decisions.skip} skip,{" "}
                {session.decisions.discuss} discuss,{" "}
                {session.decisions.undecided} undecided
              </KeyValueRow>
              <KeyValueRow label="Pending draft">
                {session.existingPendingReview
                  ? `${session.existingPendingReview.commentCount} comments (${session.pendingReviewStrategy ?? "none"})`
                  : "None on GitHub"}
              </KeyValueRow>
              <KeyValueRow label="Prior review">
                {session.priorReview
                  ? `${session.priorReview.state ?? "submitted"} on ${session.priorReview.commitOid?.slice(0, 7) ?? "unknown"}`
                  : "None"}
              </KeyValueRow>
              <KeyValueRow label="Approval token">
                {session.approval ? (
                  <span className="break-all text-foreground">
                    {session.approval}
                  </span>
                ) : (
                  "Not approved"
                )}
              </KeyValueRow>
              <KeyValueRow label="Flags">
                {session.orphaned ? "Orphaned" : "Linked"}
                {session.hidden ? ", card hidden" : ""}
              </KeyValueRow>
            </KeyValueList>
          </div>

          <JsonDisclosure label="Raw review session JSON" value={session} />
        </div>
      ) : null}
    </li>
  );
}

function ApprovalCardRow({
  card,
  now,
  expanded,
  onToggle,
}: {
  card: PullRequestDebugApprovalCard;
  now: number;
  expanded: boolean;
  onToggle: () => void;
}) {
  const first = card.pullRequests[0];
  const primaryTitle = first
    ? `${first.action === "update" ? "Update" : "Create"} ${first.repository}${first.number !== null ? `#${first.number}` : ""}: ${first.title}`
    : card.id;
  const extraCount = Math.max(0, card.pullRequests.length - 1);

  return (
    <li className="flex min-w-0 flex-col" data-ws-github-approval-row={card.id}>
      <div className="flex min-w-0 items-start gap-2.5 px-3 py-2.5 hover:bg-state-hover">
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={
            expanded
              ? `Hide approval card details for ${primaryTitle}`
              : `Show approval card details for ${primaryTitle}`
          }
          onClick={onToggle}
          className="mt-0.5 flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <DisclosureChevron open={expanded} className="text-current" />
        </button>

        <div className="w-28 shrink-0 pt-0.5">
          <DebugToneBadge tone={approvalCardStatusTone(card)}>
            {approvalCardStatusLabel(card)}
          </DebugToneBadge>
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex min-w-0 items-baseline gap-2">
            <span className="min-w-0 truncate text-[13px] font-medium leading-[18px] text-foreground">
              {primaryTitle}
            </span>
            {extraCount > 0 ? (
              <span className="shrink-0 text-[11px] text-muted-foreground">
                +{extraCount} more
              </span>
            ) : null}
          </div>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-[11px] leading-4 text-muted-foreground">
            <ThreadLinkButton
              threadId={card.threadId}
              className="max-w-56 text-[11px] text-muted-foreground"
            />
            {first ? (
              <span>
                {first.head} {"->"} {first.base}
              </span>
            ) : null}
            {card.recoverable ? <span>Recoverable</span> : null}
            {card.hidden ? <span>Card hidden</span> : null}
          </div>
        </div>

        <div className="hidden w-24 shrink-0 text-right text-[11px] leading-4 text-muted-foreground sm:block">
          {card.createdAt !== null ? (
            <TimeHint
              at={card.createdAt}
              text={relativeAge(card.createdAt, now)}
            />
          ) : (
            "Unknown"
          )}
        </div>
      </div>

      {expanded ? (
        <div className="flex flex-col gap-3 border-t border-border/60 bg-muted/25 px-10 py-3 text-xs">
          <KeyValueList labelWidth="wide">
            <KeyValueRow label="Card ID">
              <span className="break-all text-foreground">{card.id}</span>
            </KeyValueRow>
            <KeyValueRow label="Thread">
              <ThreadLinkButton
                threadId={card.threadId}
                className="font-medium"
              />
            </KeyValueRow>
            <KeyValueRow label="Turn ID">{card.turnId ?? "None"}</KeyValueRow>
            <KeyValueRow label="Lifecycle">
              {card.status}
              {card.outcome ? `, outcome: ${card.outcome}` : ""}
              {card.recoverable ? ", recoverable" : ""}
              {card.hidden ? ", hidden" : ""}
            </KeyValueRow>
            {card.feedback ? (
              <KeyValueRow label="Feedback">{card.feedback}</KeyValueRow>
            ) : null}
          </KeyValueList>

          <div className="flex min-w-0 flex-col gap-1.5 border-t border-border/50 pt-2.5">
            <h3 className="m-0 text-xs font-medium text-foreground">
              Pull requests in card
            </h3>
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-[11px]">
              {card.pullRequests.map((pr, index) => (
                <li
                  key={`${pr.repository}:${pr.head}:${index}`}
                  className="flex min-w-0 flex-wrap items-baseline justify-between gap-2"
                >
                  <div className="flex min-w-0 flex-wrap items-baseline gap-2">
                    <span className="font-medium text-foreground">
                      {pr.action} {pr.repository}
                      {pr.number !== null ? `#${pr.number}` : ""}
                    </span>
                    <span className="text-muted-foreground">
                      {pr.head} {"->"} {pr.base}
                    </span>
                    <span className="min-w-0 truncate text-muted-foreground">
                      {pr.title}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2 text-muted-foreground">
                    {pr.draft === true ? <span>Draft</span> : null}
                    {pr.pushed !== null ? (
                      <span>{pr.pushed ? "Pushed" : "Not pushed"}</span>
                    ) : null}
                    {pr.editedFields.length > 0 ? (
                      <span>Edited: {pr.editedFields.join(", ")}</span>
                    ) : null}
                    <ExternalPrLink
                      url={pr.url}
                      label={`Open ${pr.repository} PR on GitHub`}
                    />
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <JsonDisclosure label="Raw approval card JSON" value={card} />
        </div>
      ) : null}
    </li>
  );
}
