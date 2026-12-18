/**
 * The timeline receipt for a pull request review: which pull request, what
 * the reviewer sent (a submitted review or Discuss notes), and a count line.
 * Expanded, it shows the summary, the posted comments with their edits, the
 * skipped findings, and each Discuss note with the agent's reply.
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
import { prReviewToolResultSchema } from "../../server/prReview/contracts.ts";
import {
  prReviewHistorySchema,
  prReviewResultRecord,
  type PrReviewHistory,
} from "../../server/prReview/history.ts";
import {
  isPrReviewHistory,
  type PendingInteractionHistory,
} from "../../server/questions/pending-contracts.ts";
import { safeExternalUrl } from "../pullRequests/model.ts";
import { PrDiffView } from "../prApproval/PrDiffView.tsx";
import {
  historyCountLine,
  historyDisposition,
  historyLocation,
  historySignature,
  pullRequestLabel,
  pullRequestUrl,
} from "./pr-review-state.ts";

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
  const [edits, setEdits] = useState<Record<string, boolean>>({});
  const posted = record.findings.filter((f) => f.decision === "post");
  const skipped = record.findings.filter((f) => f.decision === "skip");
  const discussed = record.findings.filter((f) => f.decision === "discuss");
  const summary = record.review?.body ?? record.summary ?? "";
  const prUrl = safeExternalUrl(pullRequestUrl(record.pullRequest));
  const pending = record.review?.event === "PENDING";

  return (
    <HistoryDisclosureCard
      ariaLabel="Pull request review record"
      eyebrow={`Review comments for ${pullRequestLabel(record.pullRequest)}`}
      status={historyDisposition(record)}
      statusClassName={dispositionTone(record)}
      title={record.pullRequest.title}
      meta={historyCountLine(record)}
      cardDataAttr="data-ws-pr-review-history"
      detailsDataAttr="data-ws-pr-review-history-details"
      questionResultSignature={historySignature(record)}
      detailsClassName="space-y-4"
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
                      <code className="ws-t-code [overflow-wrap:anywhere]">
                        {location}
                      </code>
                    ) : (
                      "Review body"
                    )}
                  </p>
                  <AnimatedHeight
                    watchKey={showing}
                    className="mt-1 max-h-64 overflow-y-auto text-sm"
                  >
                    {showing ? (
                      <PrDiffView
                        beforeTitle=""
                        afterTitle=""
                        beforeBody={finding.originalBody!}
                        afterBody={finding.commentBody!}
                        fileLabel="Your edits"
                      />
                    ) : finding.commentBody ? (
                      <ThreadMentionMarkdown content={finding.commentBody} />
                    ) : null}
                  </AnimatedHeight>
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
    </HistoryDisclosureCard>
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

/** Timeline renderer for `workstreams/pull-request-review` rows. */
export function PrReviewHistoryInline({
  row,
  payload,
  Original,
}: PluginTimelineRendererProps) {
  const direct = useMemo(() => prReviewRecordFrom(payload), [payload]);
  const record = useTimelineHistoryLoader<PrReviewHistory>({
    row,
    direct,
    parse: (raw) => {
      const candidate = raw as PendingInteractionHistory | null;
      return candidate && isPrReviewHistory(candidate) ? candidate : null;
    },
  });
  return record ? <PrReviewHistoryCard record={record} /> : <Original />;
}
