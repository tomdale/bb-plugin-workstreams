/**
 * Read-only timeline receipt for a completed review triage session.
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
import { reviewTriageToolResultSchema } from "../../server/reviewTriage/contracts.ts";
import {
  reviewTriageHistorySchema,
  reviewTriageResultRecord,
  type ReviewTriageHistory,
} from "../../server/reviewTriage/history.ts";
import { isReviewTriageHistory } from "../../server/questions/pending-contracts.ts";
import { questionChannel } from "../../domain/changes.ts";
import { safeExternalUrl } from "../pullRequests/model.ts";
import { PrDiffView } from "../prApproval/PrDiffView.tsx";
import { shareJson } from "../structuralSharing.ts";
import {
  DECISION_LABEL,
  historyCountLine,
  historyDisposition,
  historySignature,
  triagePrLabel,
  triagePrUrl,
} from "./review-triage-state.ts";

const CARD_CLASS =
  "relative mx-auto my-2 w-full min-w-0 max-w-4xl rounded-lg border border-border bg-card/50 px-4 py-3 text-foreground";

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
  const scope = usePortalScopeProps();
  const cardRef = useRef<HTMLDivElement>(null);
  useCollapsibleScrollAnchor(cardRef);
  const [expanded, setExpanded] = useState(false);
  const [edits, setEdits] = useState<Record<string, boolean>>({});
  const prUrl = record.pullRequest
    ? safeExternalUrl(triagePrUrl(record.pullRequest))
    : null;

  return (
    <div
      ref={cardRef}
      data-bb-plugin-root=""
      data-bb-plugin={scope["data-bb-plugin"]}
      data-ws-review-triage-history=""
      data-ws-question-result={historySignature(record)}
      className={CARD_CLASS}
      role="region"
      aria-label="Review triage record"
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
              {record.pullRequest
                ? `Review triage for ${triagePrLabel(record.pullRequest)}`
                : "Review triage"}
            </span>
            <span className={cn("shrink-0", dispositionTone(record))}>
              {historyDisposition(record)}
            </span>
          </span>
          <span className="mt-1 line-clamp-1 block text-sm font-medium text-foreground [overflow-wrap:anywhere]">
            <ThreadMentionText text={record.title} />
          </span>
          <span className="mt-0.5 block text-xs text-muted-foreground">
            {historyCountLine(record)}
          </span>
        </span>
      </button>

      {expanded ? (
        <div
          data-ws-review-triage-history-details=""
          className="mt-3 space-y-3 border-t border-border/60 pt-3"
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
                    <div className="font-mono text-[11.5px] text-muted-foreground">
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
        </div>
      ) : null}
    </div>
  );
}

function recordFromTimeline(payload: unknown): ReviewTriageHistory | null {
  const direct = reviewTriageHistorySchema.safeParse(payload);
  if (direct.success) return direct.data;
  const result = reviewTriageToolResultSchema.safeParse(payload);
  if (result.success) return reviewTriageResultRecord(result.data, null);
  return null;
}

const MISSING_READS = 3;

/** Timeline renderer for `workstreams/review-triage` rows. */
export function ReviewTriageHistoryInline({
  row,
  payload,
  Original,
}: PluginTimelineRendererProps) {
  const rpc = useRpc<RpcContract>();
  const direct = useMemo(() => recordFromTimeline(payload), [payload]);
  const [loaded, setLoaded] = useState<{
    rowId: string;
    record: ReviewTriageHistory | null;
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
    const value = raw && isReviewTriageHistory(raw) ? raw : null;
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
  return record ? <ReviewTriageHistoryCard record={record} /> : <Original />;
}
