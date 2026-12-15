/**
 * One triage item in rank order: title and recommendation, sticky code/diff
 * viewer on the left (when a file location is present), and the original
 * comment, assessment, editable reply (for PR items), and Discuss note drawer
 * on the right.
 */
import {
  memo,
  useMemo,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import {
  UrlLink,
  experimental_FileLink as FileLink,
} from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { DraftTextarea } from "../DraftTextarea.tsx";
import { KeyValueList, KeyValueRow, Split } from "../layout/index.ts";
import { FindingCode, type CodeView } from "../prReview/FindingCode.tsx";
import {
  Keys,
  SectionHeading,
  Segmented,
  hostProvides,
} from "../prReview/ui.tsx";
import { DETAILS_CLASS } from "../question/question-presentation.tsx";
import { safeExternalUrl } from "../pullRequests/model.ts";
import {
  ThreadMentionMarkdown,
  ThreadMentionText,
} from "../thread/ThreadMentionMarkdown.tsx";
import type { PrReviewCode } from "../../server/prReview/contracts.ts";
import {
  MAX_TRIAGE_DISCUSS_FEEDBACK_LENGTH,
  type ReviewTriageReplyDraft,
  type ReviewTriageSession,
  type ReviewTriageStoredItem,
} from "../../server/reviewTriage/contracts.ts";
import { ReplyEditor, type ReplyView } from "./ReplyEditor.tsx";
import {
  canReplyToItem,
  isWithdrawn,
  lineRangeLabel,
  triageGithubBlobUrl,
  triageSubtitleParts,
  type TriageFeedbackScope,
  type TriageItemDraft,
} from "./review-triage-state.ts";

const PROSE_CLASS =
  "text-[13px] leading-[1.5] text-foreground max-md:pointer-coarse:text-sm [text-wrap:pretty]";

function InlineMarkdown({ content }: { content: string }) {
  return <ThreadMentionMarkdown content={content} className={DETAILS_CLASS} />;
}

function Definition({ term, children }: { term: string; children: ReactNode }) {
  return (
    <KeyValueRow
      label={term}
      className="py-1"
      labelClassName="text-[12.5px] font-medium"
      valueClassName="text-[13px] leading-[1.5] [overflow-wrap:anywhere]"
    >
      {children}
    </KeyValueRow>
  );
}

export interface TriageNoteDrawerProps {
  open: boolean;
  feedback: string;
  feedbackVersion: number;
  scope: TriageFeedbackScope;
  undecidedCount: number;
  noteRef: RefObject<HTMLTextAreaElement | null>;
  onFeedback: (value: string) => void;
  onScope: (scope: TriageFeedbackScope) => void;
  onSave: () => void;
  onSend: () => void;
  onClose: () => void;
}

function NoteDrawer({
  feedback,
  feedbackVersion,
  scope,
  undecidedCount,
  noteRef,
  disabled,
  onFeedback,
  onScope,
  onSave,
  onSend,
  onClose,
}: TriageNoteDrawerProps & { disabled: boolean }) {
  const [text, setText] = useState(feedback);
  const [syncedVersion, setSyncedVersion] = useState(feedbackVersion);
  if (feedbackVersion !== syncedVersion) {
    setSyncedVersion(feedbackVersion);
    if (text !== feedback) setText(feedback);
  }
  const empty = text.trim().length === 0;
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (
      event.key === "Enter" &&
      (event.metaKey || event.ctrlKey) &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      event.stopPropagation();
      if (!empty) onSave();
    }
  };
  return (
    <div
      data-ws-triage-note=""
      className="mt-3 overflow-hidden rounded-md border border-border bg-background focus-within:border-ring/50 focus-within:ring-1 focus-within:ring-ring/30"
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-surface-recessed px-3 py-1.5 text-xs">
        <span className="font-medium text-muted-foreground">
          Note to the agent
        </span>
        {undecidedCount > 1 ? (
          <Segmented<TriageFeedbackScope>
            label="Note applies to"
            value={scope}
            disabled={disabled}
            onChange={onScope}
            options={[
              { value: "item", label: "This item" },
              { value: "undecided", label: "All undecided" },
            ]}
          />
        ) : null}
      </div>
      <DraftTextarea
        ref={noteRef}
        aria-label="Note to the agent"
        rows={2}
        value={text}
        disabled={disabled}
        maxLength={MAX_TRIAGE_DISCUSS_FEEDBACK_LENGTH}
        placeholder="Ask a question or say what to change"
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          onFeedback(next);
        }}
        onKeyDown={onKeyDown}
        className="block max-h-40 min-h-14 w-full resize-y bg-transparent px-3 py-2.5 text-[13.5px] leading-relaxed text-foreground outline-none placeholder:text-muted-foreground max-md:pointer-coarse:text-base"
      />
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border/70 bg-surface-recessed px-2 py-1.5">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-xs"
          disabled={disabled}
          onClick={onClose}
        >
          Cancel
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 bg-background/60 px-2.5 text-xs"
          disabled={disabled || empty}
          onClick={onSave}
          aria-keyshortcuts="Meta+Enter"
        >
          Save note
          <Keys>⌘↩</Keys>
        </Button>
        <Button
          type="button"
          size="sm"
          className="h-7 px-2.5 text-xs"
          disabled={disabled || empty}
          onClick={onSend}
        >
          Send now
        </Button>
      </div>
    </div>
  );
}

const ItemNarrative = memo(function ItemNarrative({
  item,
}: {
  item: ReviewTriageStoredItem;
}) {
  const { source, assessment } = item;
  const sourceUrl = source?.url ? safeExternalUrl(source.url) : null;
  const statusNotes: string[] = [];
  if (source?.outdated) statusNotes.push("Outdated");
  if (source?.resolved) statusNotes.push("Already resolved");

  return (
    <>
      {source ? (
        <section aria-labelledby={`ws-triage-source-${item.id}`}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <SectionHeading id={`ws-triage-source-${item.id}`}>
              Comment from {source.author}
            </SectionHeading>
            <div className="flex items-baseline gap-2.5 text-xs">
              {statusNotes.length > 0 ? (
                <span className="text-muted-foreground">
                  {statusNotes.join(", ")}
                </span>
              ) : null}
              {sourceUrl ? (
                <UrlLink
                  href={sourceUrl}
                  className="font-medium text-muted-foreground underline decoration-border underline-offset-2 hover:text-foreground hover:decoration-foreground"
                >
                  View thread
                </UrlLink>
              ) : null}
            </div>
          </div>
          <div className={cn("mt-1", PROSE_CLASS)}>
            <InlineMarkdown content={source.body} />
          </div>
          {source.replies && source.replies.length > 0 ? (
            <ul className="m-0 mt-2 list-none space-y-2 pl-3">
              {source.replies.map((reply, index) => (
                <li key={index} className={PROSE_CLASS}>
                  <span className="block text-xs font-medium text-muted-foreground">
                    {reply.author}
                  </span>
                  <div className="mt-0.5">
                    <InlineMarkdown content={reply.body} />
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      <section aria-labelledby={`ws-triage-assessment-${item.id}`}>
        <SectionHeading id={`ws-triage-assessment-${item.id}`}>
          Assessment
        </SectionHeading>
        <div className={cn("mt-1", PROSE_CLASS)}>
          <InlineMarkdown content={assessment.summary} />
        </div>
        {assessment.rationale ? (
          <div className={cn("mt-1.5 text-muted-foreground", PROSE_CLASS)}>
            <InlineMarkdown content={assessment.rationale} />
          </div>
        ) : null}
        {assessment.effort ||
        assessment.proposedFix ||
        assessment.fixedInCommit ? (
          <KeyValueList divided={false} className="mt-2">
            {assessment.fixedInCommit ? (
              <Definition term="Fixed in">
                <code className="font-mono text-[12px] text-foreground">
                  {assessment.fixedInCommit.slice(0, 10)}
                </code>
              </Definition>
            ) : null}
            {assessment.effort ? (
              <Definition term="Effort">
                <ThreadMentionText text={assessment.effort} />
              </Definition>
            ) : null}
            {assessment.proposedFix ? (
              <Definition term="Proposed fix">
                <InlineMarkdown content={assessment.proposedFix} />
              </Definition>
            ) : null}
          </KeyValueList>
        ) : null}
      </section>

      {item.discussionReply ? (
        <section
          aria-label="Discussion"
          data-ws-triage-discussion=""
          className="space-y-2"
        >
          {item.lastUserNote ? (
            <div>
              <SectionHeading>Your note</SectionHeading>
              <p className="m-0 mt-0.5 whitespace-pre-wrap text-[13px] leading-[1.5] text-muted-foreground [overflow-wrap:anywhere]">
                <ThreadMentionText text={item.lastUserNote} />
              </p>
            </div>
          ) : null}
          <div>
            <SectionHeading>Agent's reply</SectionHeading>
            <div className={cn("mt-0.5", PROSE_CLASS)}>
              <InlineMarkdown content={item.discussionReply} />
            </div>
          </div>
          {item.previousReplyBody !== undefined &&
          item.previousReplyBody !== item.reply?.body ? (
            <p className="m-0 text-[12.5px] text-(--ws-needs-input-text)">
              Revised the draft reply.
            </p>
          ) : null}
        </section>
      ) : null}
    </>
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
  replyView: ReplyView;
  onReplyView: (view: ReplyView) => void;
  onReplyChange: (reply: ReviewTriageReplyDraft) => void;
  onReplyBodyChange: (body: string) => void;
  onRestore: () => void;
  note: TriageNoteDrawerProps;
  replyRef: RefObject<HTMLTextAreaElement | null>;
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
  replyView,
  onReplyView,
  onReplyChange,
  onReplyBodyChange,
  onRestore,
  note,
  replyRef,
  environmentId,
  disabled,
  tall,
  inline = false,
}: TriageItemStepProps) {
  const { location } = item;
  const subtitle = triageSubtitleParts(item, session);
  const withdrawn = isWithdrawn(item, draft);
  const showReply = canReplyToItem(session) && !withdrawn;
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

  const fileLink = location ? (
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
        className="min-w-0 font-mono text-[12px] text-foreground underline decoration-border underline-offset-2 hover:decoration-foreground [overflow-wrap:anywhere]"
      >
        {location.path}
      </FileLink>
    ) : (
      <code className="min-w-0 font-mono text-[12px] text-foreground [overflow-wrap:anywhere]">
        {location.path}
      </code>
    )
  ) : null;

  const rightColumn = (
    <div className="min-w-0 space-y-4">
      <ItemNarrative item={item} />

      {showReply ? (
        <section aria-labelledby={`ws-triage-reply-${item.id}`}>
          <ReplyEditor
            headingId={`ws-triage-reply-${item.id}`}
            session={session}
            item={item}
            draft={draft}
            view={replyView}
            onViewChange={onReplyView}
            onReplyChange={onReplyChange}
            onReplyBodyChange={onReplyBodyChange}
            textareaRef={replyRef}
            disabled={disabled}
          />
          {note.open ? (
            <NoteDrawer
              key={`${item.id}:${item.revision}`}
              {...note}
              disabled={disabled}
            />
          ) : null}
        </section>
      ) : !withdrawn && note.open ? (
        <NoteDrawer
          key={`${item.id}:${item.revision}`}
          {...note}
          disabled={disabled}
        />
      ) : null}
    </div>
  );

  return (
    <article
      aria-labelledby={`ws-triage-item-${item.id}`}
      data-ws-triage-item={item.id}
      className="@container/finding min-w-0"
    >
      <h3
        id={`ws-triage-item-${item.id}`}
        className="m-0 text-[16px] font-semibold leading-[1.35] tracking-[-0.005em] text-foreground max-md:pointer-coarse:text-[18px] [overflow-wrap:anywhere] [text-wrap:pretty]"
      >
        <ThreadMentionText text={item.title} />
      </h3>
      <p className="m-0 mt-0.5 text-[12.5px] text-muted-foreground">
        <span
          className={cn(
            "font-medium",
            item.severity === "blocking"
              ? "text-(--ws-failed-text)"
              : "text-foreground",
          )}
        >
          {subtitle.severity}
        </span>{" "}
        {subtitle.lead}
        {subtitle.fixedSha ? (
          <>
            {" "}
            Fixed in{" "}
            <code className="font-mono text-[11.5px] text-foreground">
              {subtitle.fixedSha}
            </code>
            .
          </>
        ) : null}{" "}
        {subtitle.recommended}
      </p>

      {withdrawn ? (
        <div
          role="status"
          className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px]"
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

      {location ? (
        <Split ratio="60-40" stackAt="wide" gap="module" className="mt-4">
          <div
            className={cn(
              "min-w-0 @min-[44rem]/finding:sticky @min-[44rem]/finding:self-start",
              inline && !tall
                ? "@min-[44rem]/finding:top-[var(--ws-pr-review-sticky-top,0.75rem)]"
                : "@min-[44rem]/finding:top-0",
            )}
          >
            <div className="mb-1.5 flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
              <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-xs text-muted-foreground">
                {fileLink}
                {location.line !== undefined ? (
                  <span>
                    {lineRangeLabel(location.line, location.startLine)}
                  </span>
                ) : null}
                {location.symbol ? (
                  <span>
                    in{" "}
                    <code className="font-mono text-[11.5px] text-foreground">
                      {location.symbol}
                    </code>
                  </span>
                ) : null}
              </span>
              {githubUrl ? (
                <UrlLink
                  href={githubUrl}
                  className="shrink-0 text-xs font-medium text-muted-foreground underline decoration-border underline-offset-2 hover:text-foreground hover:decoration-foreground"
                >
                  View on GitHub
                </UrlLink>
              ) : null}
            </div>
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
            />
          </div>

          {rightColumn}
        </Split>
      ) : (
        <div className="mt-4 max-w-[var(--ws-measure-prose)]">
          {rightColumn}
        </div>
      )}
    </article>
  );
}
