/**
 * Read-only timeline receipt for a completed review triage session.
 */
import { useMemo, useState } from "react";
import {
  UrlLink,
  type PluginTimelineRendererProps,
} from "@get-bb/plugin-sdk/app";
import {
  HistoryDisclosureCard,
  useTimelineHistoryLoader,
} from "../kits/cards/index.ts";
import { AnimatedHeight } from "../primitives/index.ts";
import {
  ThreadMentionMarkdown,
  ThreadMentionText,
} from "../thread/ThreadMentionMarkdown.tsx";
import { reviewTriageToolResultSchema } from "../../server/reviewTriage/contracts.ts";
import {
  reviewTriageHistorySchema,
  reviewTriageResultRecord,
  type ReviewTriageHistory,
} from "../../server/reviewTriage/history.ts";
import {
  isReviewTriageHistory,
  type PendingInteractionHistory,
} from "../../server/questions/pending-contracts.ts";
import { safeExternalUrl } from "../pullRequests/model.ts";
import { PrDiffView } from "../prApproval/PrDiffView.tsx";
import {
  DECISION_LABEL,
  historyCountLine,
  historyDisposition,
  historySignature,
  triagePrLabel,
  triagePrUrl,
} from "./review-triage-state.ts";

function dispositionTone(record: ReviewTriageHistory): string {
  if (record.status === "confirmed") return "text-(--ws-complete-text)";
  if (record.status === "discuss") return "text-(--ws-needs-input-text)";
  return "text-muted-foreground";
}

export function ReviewTriageHistoryCard({
  record,
}: {
  record: ReviewTriageHistory;
}) {
  const [edits, setEdits] = useState<Record<string, boolean>>({});
  const prUrl = record.pullRequest
    ? safeExternalUrl(triagePrUrl(record.pullRequest))
    : null;

  return (
    <HistoryDisclosureCard
      ariaLabel="Review triage record"
      cardDataAttr="data-ws-review-triage-history"
      detailsDataAttr="data-ws-review-triage-history-details"
      questionResultSignature={historySignature(record)}
      eyebrow={
        record.pullRequest
          ? `Review triage for ${triagePrLabel(record.pullRequest)}`
          : "Review triage"
      }
      status={historyDisposition(record)}
      statusClassName={dispositionTone(record)}
      title={<ThreadMentionText text={record.title} />}
      meta={historyCountLine(record)}
    >
      {prUrl ? (
        <UrlLink
          href={prUrl}
          className="text-xs font-medium text-muted-foreground underline decoration-border underline-offset-2 hover:text-foreground"
        >
          Open pull request
        </UrlLink>
      ) : null}
      {record.summary?.trim() ? (
        <div className="text-sm text-muted-foreground">
          <ThreadMentionMarkdown content={record.summary} />
        </div>
      ) : null}
      <ul className="m-0 list-none divide-y divide-border/60 p-0">
        {record.items.map((item) => {
          const showEdits = Boolean(edits[item.id]);
          return (
            <li
              key={item.id}
              className="space-y-1.5 py-2.5 first:pt-0 last:pb-0"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                <span className="text-xs font-medium text-foreground">
                  <ThreadMentionText text={item.title} />
                </span>
                <span className="text-xs text-muted-foreground">
                  {item.decision === "reply" && item.resolveThread
                    ? "Reply and resolve"
                    : DECISION_LABEL[item.decision]}
                </span>
              </div>
              {item.path ? (
                <div className="ws-t-code text-muted-foreground">
                  {item.path}
                  {item.line !== undefined ? `:${item.line}` : ""}
                </div>
              ) : null}
              {item.replyBody ? (
                <div className="space-y-1">
                  {item.edited && item.originalReplyBody !== undefined ? (
                    <button
                      type="button"
                      aria-expanded={showEdits}
                      onClick={() =>
                        setEdits((prev) => ({
                          ...prev,
                          [item.id]: !prev[item.id],
                        }))
                      }
                      className="cursor-pointer text-xs font-medium text-muted-foreground underline decoration-border underline-offset-2 hover:text-foreground"
                    >
                      {showEdits ? "Hide edits" : "Show edits"}
                    </button>
                  ) : null}
                  <AnimatedHeight watchKey={showEdits}>
                    {showEdits && item.originalReplyBody !== undefined ? (
                      <PrDiffView
                        beforeTitle=""
                        afterTitle=""
                        beforeBody={item.originalReplyBody}
                        afterBody={item.replyBody}
                        fileLabel="Reply.md"
                      />
                    ) : (
                      <div className="pt-0.5 text-xs text-muted-foreground">
                        <ThreadMentionMarkdown content={item.replyBody} />
                      </div>
                    )}
                  </AnimatedHeight>
                </div>
              ) : null}
              {item.feedback ? (
                <p className="m-0 whitespace-pre-wrap text-xs text-muted-foreground">
                  Note: <ThreadMentionText text={item.feedback} />
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
    </HistoryDisclosureCard>
  );
}

function recordFromTimeline(payload: unknown): ReviewTriageHistory | null {
  const direct = reviewTriageHistorySchema.safeParse(payload);
  if (direct.success) return direct.data;
  const result = reviewTriageToolResultSchema.safeParse(payload);
  if (result.success) return reviewTriageResultRecord(result.data, null);
  return null;
}

/** Timeline renderer for `workstreams/review-triage` rows. */
export function ReviewTriageHistoryInline({
  row,
  payload,
  Original,
}: PluginTimelineRendererProps) {
  const direct = useMemo(() => recordFromTimeline(payload), [payload]);
  const record = useTimelineHistoryLoader<ReviewTriageHistory>({
    row,
    direct,
    parse: (raw) =>
      raw && isReviewTriageHistory(raw as PendingInteractionHistory)
        ? (raw as ReviewTriageHistory)
        : null,
  });
  return record ? <ReviewTriageHistoryCard record={record} /> : <Original />;
}
