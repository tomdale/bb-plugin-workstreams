/**
 * The timeline receipt for a pull request review: which pull request, what
 * the reviewer sent (a submitted review or Discuss notes), and a count line.
 * Expanded, it shows the summary, the posted comments with their edits, the
 * skipped findings, and each Discuss note with the agent's reply.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  UrlLink,
  useRealtime,
  useRpc,
  type PluginTimelineRendererProps,
} from "@get-bb/plugin-sdk/app";
import { usePortalScopeProps } from "@/lib/portal-scope";
import { cn } from "@/lib/utils";
import { DisclosureChevron } from "../Disclosure.tsx";
import { useCollapsibleScrollAnchor } from "../collapsibleScrollAnchor.ts";
import {
  ThreadMentionMarkdown,
  ThreadMentionText,
} from "../thread/ThreadMentionMarkdown.tsx";
import type { RpcContract } from "../../server/contract.ts";
import { prReviewToolResultSchema } from "../../server/prReview/contracts.ts";
import {
  prReviewHistorySchema,
  prReviewResultRecord,
  type PrReviewHistory,
} from "../../server/prReview/history.ts";
import { isPrReviewHistory } from "../../server/questions/pending-contracts.ts";
import { questionChannel } from "../../domain/changes.ts";
import { safeExternalUrl } from "../pullRequests/model.ts";
import { PrDiffView } from "../prApproval/PrDiffView.tsx";
import { shareJson } from "../structuralSharing.ts";
import {
  historyCountLine,
  historyDisposition,
  historyLocation,
  historySignature,
  pullRequestLabel,
  pullRequestUrl,
} from "./pr-review-state.ts";

const CARD_CLASS =
  "relative mx-auto my-2 w-full min-w-0 max-w-4xl rounded-lg border border-border bg-card/50 px-4 py-3 text-foreground";

function dispositionTone(record: PrReviewHistory): string {
  if (record.status === "submitted") {
    return record.review?.event === "REQUEST_CHANGES"
      ? "text-(--ws-needs-input-text)"
      : "text-(--ws-complete-text)";
  }
  if (record.status === "discuss") return "text-(--ws-needs-input-text)";
  return "text-muted-foreground";
}

export function PrReviewHistoryCard({ record }: { record: PrReviewHistory }) {
  const scope = usePortalScopeProps();
  const cardRef = useRef<HTMLDivElement>(null);
  useCollapsibleScrollAnchor(cardRef);
  const [expanded, setExpanded] = useState(false);
  const [edits, setEdits] = useState<Record<string, boolean>>({});
  const posted = record.findings.filter((f) => f.decision === "post");
  const skipped = record.findings.filter((f) => f.decision === "skip");
  const discussed = record.findings.filter((f) => f.decision === "discuss");
  const summary = record.review?.body ?? record.summary ?? "";
  const prUrl = safeExternalUrl(pullRequestUrl(record.pullRequest));
  const pending = record.review?.event === "PENDING";

  return (
    <div
      ref={cardRef}
      data-bb-plugin-root=""
      data-bb-plugin={scope["data-bb-plugin"]}
      data-ws-pr-review-history=""
      data-ws-question-result={historySignature(record)}
      className={CARD_CLASS}
      role="region"
      aria-label="Pull request review record"
    >
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
        className="flex w-full cursor-pointer items-start gap-2 rounded text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <DisclosureChevron open={expanded} className="mt-0.5 size-4" />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-3 text-xs font-medium">
            <span className="min-w-0 text-muted-foreground [overflow-wrap:anywhere]">
              Review comments for {pullRequestLabel(record.pullRequest)}
            </span>
            <span className={cn("shrink-0", dispositionTone(record))}>
              {historyDisposition(record)}
            </span>
          </span>
          {record.pullRequest.title ? (
            <span className="mt-1 line-clamp-1 block text-sm font-medium text-foreground [overflow-wrap:anywhere]">
              {record.pullRequest.title}
            </span>
          ) : null}
          <span className="mt-0.5 block text-xs text-muted-foreground">
            {historyCountLine(record)}
          </span>
        </span>
      </button>

      {expanded ? (
        <div
          data-ws-pr-review-history-details=""
          className="mt-3 space-y-4 border-t border-border/60 pt-3"
        >
          {prUrl ? (
            <UrlLink
              href={prUrl}
              className="text-xs font-medium text-muted-foreground underline decoration-border underline-offset-2 hover:text-foreground"
            >
              Open pull request
            </UrlLink>
          ) : null}
          {summary.trim() ? (
            <section aria-label="Review summary" className="text-sm">
              <ThreadMentionMarkdown content={summary} />
            </section>
          ) : null}

          {posted.length > 0 ? (
            <section aria-labelledby={`${record.session}-posted`}>
              <h3
                id={`${record.session}-posted`}
                className="m-0 mb-1.5 text-xs font-semibold text-muted-foreground"
              >
                {pending ? "Saved" : "Posted"}
              </h3>
              <ul className="m-0 list-none space-y-3 p-0">
                {posted.map((finding) => {
                  const location = historyLocation(finding);
                  const canDiff =
                    finding.originalBody !== undefined &&
                    finding.commentBody !== undefined &&
                    finding.originalBody !== finding.commentBody;
                  const showing = canDiff && edits[finding.id] === true;
                  return (
                    <li key={finding.id} className="min-w-0">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                        <span className="min-w-0 text-[13px] font-medium text-foreground [overflow-wrap:anywhere]">
                          <ThreadMentionText text={finding.title} />
                        </span>
                        {canDiff ? (
                          <button
                            type="button"
                            aria-expanded={showing}
                            onClick={() =>
                              setEdits((prev) => ({
                                ...prev,
                                [finding.id]: !showing,
                              }))
                            }
                            className="shrink-0 cursor-pointer rounded text-xs font-medium text-muted-foreground underline decoration-border underline-offset-2 hover:text-foreground"
                          >
                            {showing ? "Show final" : "Show edits"}
                          </button>
                        ) : null}
                      </div>
                      <p className="m-0 text-xs text-muted-foreground">
                        {location ? (
                          <code className="font-mono text-[11.5px] [overflow-wrap:anywhere]">
                            {location}
                          </code>
                        ) : (
                          "Review body"
                        )}
                      </p>
                      <div className="mt-1 max-h-64 overflow-y-auto text-sm">
                        {showing ? (
                          <PrDiffView
                            beforeTitle=""
                            afterTitle=""
                            beforeBody={finding.originalBody!}
                            afterBody={finding.commentBody!}
                            fileLabel="Your edits"
                          />
                        ) : finding.commentBody ? (
                          <ThreadMentionMarkdown
                            content={finding.commentBody}
                          />
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}

          {discussed.length > 0 ? (
            <section aria-labelledby={`${record.session}-discussed`}>
              <h3
                id={`${record.session}-discussed`}
                className="m-0 mb-1.5 text-xs font-semibold text-muted-foreground"
              >
                Discussed
              </h3>
              <ul className="m-0 list-none space-y-3 p-0">
                {discussed.map((finding) => (
                  <li key={finding.id} className="min-w-0 text-[13px]">
                    <p className="m-0 font-medium text-foreground [overflow-wrap:anywhere]">
                      <ThreadMentionText text={finding.title} />
                    </p>
                    {finding.feedback ? (
                      <p className="m-0 mt-0.5 whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">
                        <ThreadMentionText text={finding.feedback} />
                      </p>
                    ) : null}
                    {finding.reply ? (
                      <div className="mt-1">
                        <p className="m-0 text-xs font-medium text-muted-foreground">
                          Agent's reply
                        </p>
                        <ThreadMentionMarkdown content={finding.reply} />
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {skipped.length > 0 ? (
            <section aria-labelledby={`${record.session}-skipped`}>
              <h3
                id={`${record.session}-skipped`}
                className="m-0 mb-1 text-xs font-semibold text-muted-foreground"
              >
                Skipped
              </h3>
              <ul className="m-0 list-none space-y-0.5 p-0 text-[13px] text-muted-foreground">
                {skipped.map((finding) => (
                  <li key={finding.id} className="[overflow-wrap:anywhere]">
                    {finding.title}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** A timeline row's payload as a receipt: a tool result or a stored record. */
export function prReviewRecordFrom(payload: unknown): PrReviewHistory | null {
  const history = prReviewHistorySchema.safeParse(payload);
  if (history.success) return history.data;
  const result = prReviewToolResultSchema.safeParse(payload);
  if (result.success) return prReviewResultRecord(result.data, null);
  return null;
}

const MISSING_READS = 3;

/** Timeline renderer for `workstreams/pull-request-review` rows. */
export function PrReviewHistoryInline({
  row,
  payload,
  Original,
}: PluginTimelineRendererProps) {
  const rpc = useRpc<RpcContract>();
  const direct = useMemo(() => prReviewRecordFrom(payload), [payload]);
  const [loaded, setLoaded] = useState<{
    rowId: string;
    record: PrReviewHistory | null;
    misses: number;
  } | null>(null);
  const prefix = `${row.threadId}:form:`;
  const stored = row.id.startsWith(prefix);
  const load = useCallback(async () => {
    if (direct || !stored) return;
    const raw = await rpc
      .call("question_at", {
        threadId: row.threadId,
        interactionId: row.id.slice(prefix.length),
      })
      .catch(() => null);
    const value = raw && isPrReviewHistory(raw) ? raw : null;
    setLoaded((previous) => {
      const base = previous?.rowId === row.id ? previous : null;
      const record = shareJson(base?.record ?? null, value);
      const misses = value ? 0 : (base?.misses ?? 0) + 1;
      return base && base.record === record && base.misses === misses
        ? base
        : { rowId: row.id, record, misses };
    });
  }, [rpc, row.id, row.threadId, stored, prefix, direct]);
  useEffect(() => {
    void Promise.resolve().then(() => load());
  }, [load]);
  useRealtime(questionChannel(row.threadId), () => {
    if ((loaded?.misses ?? 0) < MISSING_READS) void load();
  });
  const record = direct ?? (loaded?.rowId === row.id ? loaded.record : null);
  return record ? <PrReviewHistoryCard record={record} /> : <Original />;
}
