/**
 * Informational reading pane for one triage item (A2 layout):
 * 1. Item title and single concise status line (severity, 7-char commit link,
 *    resolved/outdated state, and recommendation).
 * 2. Reviewer's comment prompt band at readable prose measure (with 5-line
 *    clamp for long comments and collapsible earlier replies).
 * 3. Two-column evidence split: sticky diff/file viewer on the left (with
 *    file path, line range, View on GitHub, and Diff | File unified in its
 *    top bar) and Agent's assessment plus any prior Discuss Q&A on the right.
 *
 * Interactive response controls (Draft reply, Resolve thread, Discuss note,
 * and decision buttons) live in the docked response tray below this pane.
 */
import { memo, useMemo, useState, type ReactNode } from "react";
import {
  UrlLink,
  experimental_FileLink as FileLink,
} from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { DisclosureChevron } from "../Disclosure.tsx";
import { KeyValueList, KeyValueRow, Split } from "../layout/index.ts";
import {
  FindingCode,
  SplitFilePath,
  type CodeView,
} from "../prReview/FindingCode.tsx";
import { SectionHeading, TextButton } from "../primitives/index.ts";
import { hostProvides } from "../hostRuntime.ts";
import { CARD_DETAILS_CLASS } from "../kits/cards/index.ts";
import { safeExternalUrl } from "../pullRequests/model.ts";
import {
  ThreadMentionMarkdown,
  ThreadMentionText,
} from "../thread/ThreadMentionMarkdown.tsx";
import type { PrReviewCode } from "../../server/prReview/contracts.ts";
import type {
  ReviewTriageSession,
  ReviewTriageStoredItem,
} from "../../server/reviewTriage/contracts.ts";
import {
  isWithdrawn,
  lineRangeLabel,
  triageGithubBlobUrl,
  triageSubtitleParts,
  type TriageItemDraft,
} from "./review-triage-state.ts";

const PROSE_CLASS =
  "text-[13px] leading-[1.55] text-foreground max-md:pointer-coarse:text-sm [text-wrap:pretty]";

const LONG_COMMENT_CHARS = 340;
const LONG_COMMENT_LINES = 5;

function isLongComment(body: string): boolean {
  return (
    body.length > LONG_COMMENT_CHARS ||
    body.split("\n").length > LONG_COMMENT_LINES
  );
}

function InlineMarkdown({ content }: { content: string }) {
  return (
    <ThreadMentionMarkdown content={content} className={CARD_DETAILS_CLASS} />
  );
}

function Definition({ term, children }: { term: string; children: ReactNode }) {
  return (
    <KeyValueRow
      label={term}
      className="py-1"
      labelClassName="text-xs font-medium"
      valueClassName="text-[13px] leading-[1.5] [overflow-wrap:anywhere]"
    >
      {children}
    </KeyValueRow>
  );
}

const ReviewerPromptBand = memo(function ReviewerPromptBand({
  item,
}: {
  item: ReviewTriageStoredItem;
}) {
  const { source, location } = item;
  const [expandedBody, setExpandedBody] = useState(false);
  const [expandedReplies, setExpandedReplies] = useState(false);
  if (!source) return null;

  const sourceUrl = source.url ? safeExternalUrl(source.url) : null;
  const lineText = location?.line
    ? lineRangeLabel(location.line, location.startLine).toLowerCase()
    : null;
  const clampable = isLongComment(source.body);
  const replies = source.replies ?? [];
  const earlierReplies = replies.length > 1 ? replies.slice(0, -1) : [];
  const latestReply = replies.length > 0 ? replies[replies.length - 1] : null;

  return (
    <section
      aria-labelledby={`ws-triage-source-${item.id}`}
      data-ws-expand-anchor=""
      className="mt-4 max-w-[var(--ws-measure-prose)] border-t border-border/60 pt-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4
          id={`ws-triage-source-${item.id}`}
          className="m-0 text-xs font-normal text-muted-foreground"
        >
          <span className="font-semibold text-foreground">{source.author}</span>{" "}
          commented{lineText ? ` on ${lineText}` : ""}
        </h4>
        {sourceUrl ? (
          <UrlLink
            href={sourceUrl}
            className="shrink-0 text-xs font-medium text-muted-foreground underline decoration-border underline-offset-2 hover:text-foreground hover:decoration-foreground"
          >
            View thread
          </UrlLink>
        ) : null}
      </div>

      <div
        className={cn(
          "mt-2",
          PROSE_CLASS,
          clampable && !expandedBody && "line-clamp-5",
        )}
      >
        <InlineMarkdown content={source.body} />
      </div>
      {clampable ? (
        <TextButton
          aria-expanded={expandedBody}
          data-ws-expand-anchor-toggle=""
          onClick={() => setExpandedBody((open) => !open)}
          className="-ml-1 mt-1"
        >
          {expandedBody ? "Show less" : "Show more"}
        </TextButton>
      ) : null}

      {earlierReplies.length > 0 ? (
        <div className="mt-2.5">
          <button
            type="button"
            aria-expanded={expandedReplies}
            onClick={() => setExpandedReplies((open) => !open)}
            className="flex cursor-pointer items-center gap-1 rounded text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <DisclosureChevron open={expandedReplies} className="size-3.5" />
            <span>
              {earlierReplies.length === 1
                ? "1 earlier reply"
                : `${earlierReplies.length} earlier replies`}
            </span>
          </button>
          {expandedReplies ? (
            <ul className="m-0 mt-2 list-none space-y-2.5 pl-4">
              {earlierReplies.map((reply, index) => (
                <li key={index} className={PROSE_CLASS}>
                  <span className="block text-xs text-muted-foreground">
                    <span className="font-semibold text-foreground">
                      {reply.author}
                    </span>{" "}
                    replied
                  </span>
                  <div className="mt-1">
                    <InlineMarkdown content={reply.body} />
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {latestReply ? (
        <div className={cn("mt-2.5 pl-3", PROSE_CLASS)}>
          <span className="block text-xs text-muted-foreground">
            <span className="font-semibold text-foreground">
              {latestReply.author}
            </span>{" "}
            replied
          </span>
          <div className="mt-1">
            <InlineMarkdown content={latestReply.body} />
          </div>
        </div>
      ) : null}
    </section>
  );
});

const AssessmentColumn = memo(function AssessmentColumn({
  item,
}: {
  item: ReviewTriageStoredItem;
}) {
  const { assessment } = item;
  return (
    <div className="min-w-0 space-y-6">
      <section aria-labelledby={`ws-triage-assessment-${item.id}`}>
        <SectionHeading variant="title" id={`ws-triage-assessment-${item.id}`}>
          Agent's assessment
        </SectionHeading>
        <div className={cn("mt-2", PROSE_CLASS)}>
          <InlineMarkdown content={assessment.summary} />
        </div>
        {assessment.rationale ? (
          <div className={cn("mt-2 text-muted-foreground", PROSE_CLASS)}>
            <InlineMarkdown content={assessment.rationale} />
          </div>
        ) : null}
        {assessment.proposedFix || assessment.effort ? (
          <KeyValueList divided={false} className="mt-3">
            {assessment.proposedFix ? (
              <Definition term="Proposed fix">
                <InlineMarkdown content={assessment.proposedFix} />
              </Definition>
            ) : null}
            {assessment.effort ? (
              <Definition term="Effort">
                <ThreadMentionText text={assessment.effort} />
              </Definition>
            ) : null}
          </KeyValueList>
        ) : null}
      </section>

      {item.discussionReply ? (
        <section
          aria-label="Discussion"
          data-ws-triage-discussion=""
          className="space-y-3 border-t border-border/60 pt-4"
        >
          {item.lastUserNote ? (
            <div>
              <SectionHeading variant="title">Your note</SectionHeading>
              <p className="m-0 mt-2 whitespace-pre-wrap text-[13px] leading-[1.55] text-muted-foreground [overflow-wrap:anywhere]">
                <ThreadMentionText text={item.lastUserNote} />
              </p>
            </div>
          ) : null}
          <div>
            <SectionHeading variant="title">Agent's reply</SectionHeading>
            <div className={cn("mt-2", PROSE_CLASS)}>
              <InlineMarkdown content={item.discussionReply} />
            </div>
          </div>
          {item.previousReplyBody !== undefined &&
          item.previousReplyBody !== item.reply?.body ? (
            <p className="m-0 text-xs text-(--ws-needs-input-text)">
              Revised the draft reply.
            </p>
          ) : null}
        </section>
      ) : null}
    </div>
  );
});

export interface TriageItemStepProps {
  session: ReviewTriageSession;
  item: ReviewTriageStoredItem;
  draft: TriageItemDraft;
  displayCode: PrReviewCode | null;
  codeLoading: boolean;
  onRetryCode?: () => void;
  codeView: CodeView;
  onCodeView: (view: CodeView) => void;
  onRestore: () => void;
  environmentId: string | null;
  disabled: boolean;
  tall: boolean;
  inline?: boolean;
}

export function TriageItemStep({
  session,
  item,
  draft,
  displayCode,
  codeLoading,
  onRetryCode,
  codeView,
  onCodeView,
  onRestore,
  environmentId,
  disabled,
  tall,
  inline = false,
}: TriageItemStepProps) {
  const { location } = item;
  const subtitle = triageSubtitleParts(item, session);
  const withdrawn = isWithdrawn(item, draft);
  const highlight = useMemo(() => {
    if (!location?.line) return null;
    const start = location.startLine ?? location.line;
    return {
      start: Math.min(start, location.line),
      end: Math.max(start, location.line),
    };
  }, [location?.line, location?.startLine]);

  const githubUrl = location
    ? triageGithubBlobUrl(
        session.pullRequest,
        location.path,
        location.line,
        location.startLine,
      )
    : null;

  const fileLink = useMemo(
    () =>
      location ? (
        environmentId && hostProvides("experimental_FileLink") ? (
          <FileLink
            target={{
              kind: "workspace",
              environmentId,
              path: location.path,
              ...(session.pullRequest?.headSha
                ? { experimental_ref: session.pullRequest.headSha }
                : {}),
            }}
            location={
              highlight
                ? {
                    kind: "range",
                    startLine: highlight.start,
                    endLine: highlight.end,
                  }
                : undefined
            }
            className="inline-flex min-w-0 max-w-full items-baseline underline decoration-border underline-offset-2 hover:decoration-foreground"
          >
            <SplitFilePath path={location.path} />
          </FileLink>
        ) : (
          <SplitFilePath path={location.path} />
        )
      ) : null,
    [environmentId, highlight, location, session.pullRequest?.headSha],
  );

  const headerActions = useMemo(
    () =>
      githubUrl ? (
        <UrlLink
          href={githubUrl}
          className="shrink-0 text-xs font-medium text-muted-foreground underline decoration-border underline-offset-2 hover:text-foreground hover:decoration-foreground"
        >
          View on GitHub
        </UrlLink>
      ) : null,
    [githubUrl],
  );

  return (
    <article
      aria-labelledby={`ws-triage-item-${item.id}`}
      data-ws-triage-item={item.id}
      className="@container/finding min-w-0"
    >
      <h3
        id={`ws-triage-item-${item.id}`}
        className="m-0 text-[17px] font-semibold leading-[1.3] tracking-[-0.015em] text-foreground max-md:pointer-coarse:text-[18px] [overflow-wrap:anywhere] [text-wrap:pretty]"
      >
        <ThreadMentionText text={item.title} />
      </h3>
      {/* slop-ok: 2 Subtitle leads with severity so the item pane stands alone when the rail collapses */}
      <p className="m-0 mt-1.5 text-[12.5px] leading-[1.45] text-muted-foreground">
        <span
          className={cn(
            "font-medium",
            subtitle.blockingUnfixed
              ? "text-(--ws-failed-text)"
              : "text-foreground",
          )}
        >
          {subtitle.severity}
        </span>
        {subtitle.fixedSha ? (
          <>
            {" "}
            Fixed in{" "}
            {subtitle.fixedUrl ? (
              <UrlLink
                href={subtitle.fixedUrl}
                className="font-mono text-[0.923em] text-foreground underline decoration-border underline-offset-2 hover:decoration-foreground"
              >
                {subtitle.fixedSha}
              </UrlLink>
            ) : (
              <code className="font-mono text-[0.923em] text-foreground">
                {subtitle.fixedSha}
              </code>
            )}
            .
          </>
        ) : null}
        {subtitle.statusNote ? <> {subtitle.statusNote}</> : null}{" "}
        {subtitle.recommended}
      </p>

      {withdrawn ? (
        <div
          role="status"
          className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px]"
        >
          <span className="text-muted-foreground">
            The agent withdrew this item
            {item.withdrawnReason ? (
              <>
                : <ThreadMentionText text={item.withdrawnReason} />
              </>
            ) : (
              "."
            )}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={onRestore}
            className="h-7 bg-background/60 text-xs"
          >
            Restore
          </Button>
        </div>
      ) : null}

      <ReviewerPromptBand key={`${item.id}:${item.revision}`} item={item} />

      {location ? (
        <Split ratio="60-40" stackAt="wide" gap="module" className="mt-5">
          <div
            className={cn(
              "min-w-0 @min-[44rem]/finding:sticky @min-[44rem]/finding:self-start",
              inline && !tall
                ? "@min-[44rem]/finding:top-[var(--ws-pr-review-sticky-top,0.75rem)]"
                : "@min-[44rem]/finding:top-0",
            )}
          >
            <FindingCode
              path={location.path}
              side={location.side}
              code={displayCode}
              loading={codeLoading}
              view={codeView}
              onViewChange={onCodeView}
              highlight={highlight}
              peek={null}
              tall={tall}
              inline={inline}
              onRetry={onRetryCode}
              headerLeading={fileLink}
              headerActions={headerActions}
            />
          </div>

          <AssessmentColumn item={item} />
        </Split>
      ) : (
        <div className="mt-6 max-w-[var(--ws-measure-prose)]">
          <AssessmentColumn item={item} />
        </div>
      )}
    </article>
  );
}
