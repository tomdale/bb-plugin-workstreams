import { useCallback, useEffect, useRef, useState } from "react";
import {
  UrlLink,
  useRealtime,
  useRpc,
  useSdk,
  type PluginTimelineRendererProps,
} from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { usePortalScopeProps } from "@/lib/portal-scope";
import { cn } from "@/lib/utils";
import { DisclosureChevron } from "../Disclosure.tsx";
import { useCollapsibleScrollAnchor } from "../collapsibleScrollAnchor.ts";
import {
  ThreadMentionMarkdown,
  ThreadMentionText,
} from "../thread/ThreadMentionMarkdown.tsx";
import { MentionText } from "../sidebar/MentionText.tsx";
import type { RpcContract } from "../../server/contract.ts";
import {
  prApprovalResultRecord,
  type PrApprovalHistory,
} from "../../server/prApproval/history.ts";
import { isPrApprovalHistory } from "../../server/questions/pending-contracts.ts";
import { questionChannel } from "../../domain/changes.ts";
import { shareJson } from "../structuralSharing.ts";
import { safeExternalUrl } from "../pullRequests/model.ts";
import { PULL_REQUEST_ICON } from "../workstream-icon.ts";
import { QUESTION_CARD_CLASS } from "../question/question-presentation.tsx";
import { QuestionAttachment } from "../question/QuestionAttachment.tsx";
import { PrDiffView } from "./PrDiffView.tsx";
import { formatEditedFieldLabel } from "./pr-approval-state.ts";

const COLLAPSED_STACK_LIMIT = 2;

const RESOLVED_HISTORY_CARD_CLASS =
  "relative mx-auto my-2 w-full min-w-0 max-w-4xl rounded-lg border border-border bg-card/50 px-4 py-3 text-foreground";

function statusLabel(record: PrApprovalHistory): string {
  if (record.result) {
    if (record.result.decision === "changes_requested")
      return "Changes requested";
    return record.result.edited ? "Approved with edits" : "Approved";
  }
  switch (record.status) {
    case "dismissed":
      return "Dismissed";
    case "superseded":
      return "Superseded";
    case "pending":
      return "Awaiting approval";
    default:
      return "Unavailable";
  }
}

function statusTone(record: PrApprovalHistory): string {
  if (record.result?.decision === "approved")
    return "text-(--ws-complete-text)";
  if (record.result?.decision === "changes_requested")
    return "text-(--ws-needs-input-text)";
  return "text-muted-foreground";
}

export function PrApprovalHistoryCard({
  record,
}: {
  record: PrApprovalHistory;
}) {
  const scope = usePortalScopeProps();
  const cardRef = useRef<HTMLDivElement>(null);
  useCollapsibleScrollAnchor(cardRef);
  const [expanded, setExpanded] = useState(false);
  const [diffOpenByKey, setDiffOpenByKey] = useState<Record<string, boolean>>(
    {},
  );

  const items = record.result
    ? record.result.pullRequests
    : record.payload.pullRequests.map((pr) => ({
        ...pr,
        editedFields: undefined,
        original: undefined,
      }));
  const count = items.length;
  const heading =
    count > 1
      ? expanded
        ? "Pull request stack"
        : `Pull request stack (${count})`
      : "Pull request review";
  const collapsedItems =
    count > COLLAPSED_STACK_LIMIT + 1
      ? items.slice(0, COLLAPSED_STACK_LIMIT)
      : items;
  const hiddenCount = items.length - collapsedItems.length;
  const cardClass =
    record.status === "pending"
      ? cn(QUESTION_CARD_CLASS, "my-2")
      : RESOLVED_HISTORY_CARD_CLASS;

  return (
    <div
      ref={cardRef}
      data-bb-plugin-root=""
      data-bb-plugin={scope["data-bb-plugin"]}
      data-ws-pr-approval-history=""
      data-ws-question-result={
        record.result ? JSON.stringify(record.result) : undefined
      }
      className={cardClass}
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
            <span className="text-muted-foreground">{heading}</span>
            <span className={cn("shrink-0", statusTone(record))}>
              {statusLabel(record)}
            </span>
          </span>
          {!expanded ? (
            <span className="mt-1.5 block space-y-1.5">
              {collapsedItems.map((pr, index) => (
                <span key={pr.id ?? index} className="block min-w-0 text-sm">
                  <span className="line-clamp-1 font-medium text-foreground [overflow-wrap:anywhere]">
                    {pr.title}
                  </span>
                  <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">
                    {pr.repository}
                    {pr.number !== undefined ? ` #${pr.number}` : ""}{" "}
                    {/* slop-ok: 2 branch names are code identifiers, set in mono as GitHub does */}
                    <code className="font-mono text-[11.5px]">{pr.head}</code>{" "}
                    into{" "}
                    {/* slop-ok: 2 branch names are code identifiers, set in mono as GitHub does */}
                    <code className="font-mono text-[11.5px]">{pr.base}</code>
                  </span>
                </span>
              ))}
              {hiddenCount > 0 ? (
                <span className="block text-xs text-muted-foreground">
                  +{hiddenCount} more pull{" "}
                  {hiddenCount === 1 ? "request" : "requests"}
                </span>
              ) : null}
              {record.result?.feedback ? (
                <span className="line-clamp-2 block text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  <MentionText text={record.result.feedback} />
                </span>
              ) : null}
            </span>
          ) : null}
        </span>
      </button>

      {expanded ? (
        <div
          data-ws-pr-approval-details=""
          className="mt-3 space-y-5 border-t border-border/60 pt-3"
        >
          {items.map((pr, index) => {
            const key = pr.id ?? String(index);
            const prUrl = pr.url ? safeExternalUrl(pr.url) : null;
            const isDraft = pr.draft === true;
            const hasBodyDiff = pr.original?.body !== undefined;
            const showingDiff = hasBodyDiff && diffOpenByKey[key] === true;
            const editedLabels = pr.editedFields?.map(formatEditedFieldLabel);
            return (
              <section key={key} className="min-w-0 space-y-2">
                <div>
                  <h3 className="m-0 text-[15px] font-semibold leading-[1.35] text-foreground [overflow-wrap:anywhere]">
                    {pr.title}
                  </h3>
                  {pr.original?.title ? (
                    <p className="m-0 mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                      Originally: {pr.original.title}
                    </p>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    {/* slop-ok: 2 matches RowPullRequestBadge PR icon and tone */}
                    <span
                      aria-hidden="true"
                      className={cn(
                        "flex size-3.5 shrink-0 items-center justify-center",
                        isDraft
                          ? "text-muted-foreground"
                          : "text-(--ws-complete-text)",
                      )}
                    >
                      <Icon
                        name={
                          isDraft
                            ? PULL_REQUEST_ICON.draft
                            : PULL_REQUEST_ICON.open
                        }
                        className="size-3.5"
                        aria-hidden
                      />
                    </span>
                    <span className="font-medium text-foreground">
                      {pr.repository}
                      {pr.number !== undefined ? (
                        <>
                          {" "}
                          {prUrl ? (
                            <UrlLink
                              href={prUrl}
                              className="tabular-nums underline underline-offset-2"
                            >
                              #{pr.number}
                            </UrlLink>
                          ) : (
                            <span className="tabular-nums">#{pr.number}</span>
                          )}
                        </>
                      ) : null}
                    </span>
                    <span>
                      {/* slop-ok: 2 branch names are code identifiers, set in mono as GitHub does */}
                      <code className="font-mono text-[11.5px] text-foreground">
                        {pr.head}
                      </code>{" "}
                      into{" "}
                      {/* slop-ok: 2 branch names are code identifiers, set in mono as GitHub does */}
                      <code className="font-mono text-[11.5px] text-foreground">
                        {pr.base}
                      </code>
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2.5">
                    {pr.draft !== undefined ? (
                      <span>{isDraft ? "Draft" : "Ready"}</span>
                    ) : null}
                    {editedLabels?.length ? (
                      <span>Edited {editedLabels.join(", ")}</span>
                    ) : null}
                    {hasBodyDiff ? (
                      <button
                        type="button"
                        aria-expanded={showingDiff}
                        onClick={() =>
                          setDiffOpenByKey((prev) => ({
                            ...prev,
                            [key]: !prev[key],
                          }))
                        }
                        className="cursor-pointer rounded px-1.5 py-0.5 font-medium text-foreground underline decoration-border underline-offset-2 hover:decoration-foreground"
                      >
                        {showingDiff ? "Show final" : "Show edits"}
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="max-h-72 overflow-y-auto pt-1">
                  {showingDiff ? (
                    <PrDiffView
                      beforeTitle={pr.original?.title ?? pr.title}
                      afterTitle={pr.title}
                      beforeBody={pr.original?.body ?? pr.body}
                      afterBody={pr.body}
                      beforeDraft={pr.original?.draft}
                      afterDraft={pr.draft}
                      fileLabel="Your edits"
                    />
                  ) : pr.body.trim().length > 0 ? (
                    <ThreadMentionMarkdown content={pr.body} />
                  ) : (
                    <p className="m-0 text-xs text-muted-foreground">
                      No description.
                    </p>
                  )}
                </div>
              </section>
            );
          })}

          {record.result?.feedback || record.result?.attachments?.length ? (
            <div className="space-y-1.5 border-t border-border/60 pt-3">
              <p className="m-0 text-xs font-medium text-muted-foreground">
                {record.result.feedbackTarget
                  ? `Requested changes on ${record.result.feedbackTarget.title}`
                  : "Requested changes"}
              </p>
              {record.result.feedback ? (
                <p className="m-0 whitespace-pre-wrap break-words text-sm text-foreground">
                  <ThreadMentionText text={record.result.feedback} />
                </p>
              ) : null}
              {record.result.attachments?.length ? (
                <ul
                  aria-label="Attached files"
                  className="flex flex-wrap gap-2"
                >
                  {record.result.attachments.map((attachment, index) => (
                    <QuestionAttachment
                      key={`${attachment.projectId}:${attachment.path}:${index}`}
                      attachment={attachment}
                    />
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

const MISSING_READS = 3;
const SETTLED_KEPT = 500;
const settledRows = new WeakMap<
  object,
  Map<string, PrApprovalHistory | null>
>();

function useSettledRows(): Map<string, PrApprovalHistory | null> {
  const sdk = useSdk();
  let rows = settledRows.get(sdk);
  if (!rows) {
    rows = new Map();
    settledRows.set(sdk, rows);
  }
  return rows;
}

const settles = (record: PrApprovalHistory) => record.status !== "pending";

export function PrApprovalHistoryInline({
  row,
  payload,
  Original,
}: PluginTimelineRendererProps) {
  const rpc = useRpc<RpcContract>();
  const settled = useSettledRows();
  const cacheKey = `${row.threadId}\n${row.id}`;
  const [loaded, setLoaded] = useState<{
    rowId: string;
    record: PrApprovalHistory | null;
    settled: boolean;
  } | null>(() =>
    settled.has(cacheKey)
      ? { rowId: row.id, record: settled.get(cacheKey)!, settled: true }
      : null,
  );
  const direct = prApprovalResultRecord(payload, row.id, row.startedAt);
  const directRef = useRef(direct);
  const isFinal =
    direct !== null || (loaded?.rowId === row.id && loaded.settled);
  const finalRef = useRef(isFinal);
  useEffect(() => {
    directRef.current = direct;
    finalRef.current = isFinal;
  });
  const scheduler = useRef({
    key: "",
    generation: 0,
    inFlight: false,
    trailing: false,
    missing: 0,
  });

  const load = useCallback(
    async (initial = false) => {
      const prefix = `${row.threadId}:form:`;
      if (!row.id.startsWith(prefix) || (!initial && finalRef.current)) return;
      const state = scheduler.current;
      const key = row.id;
      if (state.key !== key) {
        state.key = key;
        state.generation++;
        state.inFlight = false;
        state.trailing = false;
        state.missing = 0;
      }
      if (settled.has(cacheKey)) {
        const record = settled.get(cacheKey)!;
        setLoaded((previous) =>
          previous?.rowId === row.id && previous.settled
            ? previous
            : { rowId: row.id, record, settled: true },
        );
        return;
      }
      if (state.inFlight) {
        state.trailing = true;
        return;
      }
      state.inFlight = true;
      const generation = state.generation;
      try {
        do {
          state.trailing = false;
          const raw = await rpc
            .call("question_at", {
              threadId: row.threadId,
              interactionId: row.id.slice(prefix.length),
            })
            .catch(() => null);
          if (state.generation !== generation) return;
          const value = raw && isPrApprovalHistory(raw) ? raw : null;
          state.missing = value ? 0 : state.missing + 1;
          const done = value ? settles(value) : state.missing >= MISSING_READS;
          if (done) {
            settled.set(cacheKey, value);
            if (settled.size > SETTLED_KEPT)
              settled.delete(settled.keys().next().value!);
          }
          setLoaded((previous) => {
            if (previous?.rowId === row.id) {
              const record = shareJson(previous.record, value);
              return record === previous.record && previous.settled === done
                ? previous
                : { rowId: row.id, record, settled: done };
            }
            return { rowId: row.id, record: value, settled: done };
          });
          if (directRef.current || done) state.trailing = false;
        } while (state.trailing);
      } finally {
        if (state.generation === generation) state.inFlight = false;
      }
    },
    [rpc, row.id, row.threadId, settled, cacheKey],
  );

  useEffect(() => {
    const state = scheduler.current;
    state.generation++;
    state.inFlight = false;
    state.trailing = false;
    state.missing = 0;
    void Promise.resolve().then(() => load(true));
    return () => {
      state.generation++;
      state.inFlight = false;
      state.trailing = false;
    };
  }, [load]);

  useRealtime(questionChannel(row.threadId), () => void load());
  const record = loaded?.rowId === row.id ? loaded.record : null;
  const saved = record?.result ? record : (direct ?? record);
  return saved ? <PrApprovalHistoryCard record={saved} /> : <Original />;
}
