/**
 * One finding in four beats: where it is (file, symbol, context, and code),
 * what happens (a numbered trace whose lines light up in the code), why it
 * matters (impact, evidence, verification, and fix), and the draft comment
 * with its Discuss note. At 44rem and wider the code stays put on the left
 * while the narrative and comment scroll on the right.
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
import { KeyValueList, KeyValueRow, Split } from "../layout/index.ts";
import {
  ThreadMentionMarkdown,
  ThreadMentionText,
} from "../thread/ThreadMentionMarkdown.tsx";
import {
  MAX_DISCUSS_FEEDBACK_LENGTH,
  type PrReviewCode,
  type PrReviewComment,
  type PrReviewExplanationStep,
  type PrReviewSession,
  type PrReviewStoredFinding,
  type PrReviewVerifierOutcome,
} from "../../server/prReview/contracts.ts";
import { CARD_DETAILS_CLASS, NoteComposer } from "../kits/cards/index.ts";
import { CommentEditor, type CommentView } from "./CommentEditor.tsx";
import {
  ExistingThreads,
  FindingCode,
  SplitFilePath,
  type CodeView,
} from "./FindingCode.tsx";
import {
  anchorRange,
  dispositionSentence,
  githubBlobUrl,
  isWithdrawn,
  lineRangeLabel,
  type FeedbackScope,
  type FindingDraft,
} from "./pr-review-state.ts";
import {
  KeyChip,
  SectionHeading,
  SegmentedControl,
} from "../primitives/index.ts";
import { hostProvides } from "../hostRuntime.ts";

const PROSE_CLASS =
  "text-[13px] leading-[1.5] text-foreground max-md:pointer-coarse:text-sm [text-wrap:pretty]";

const OUTCOME: Record<PrReviewVerifierOutcome, string> = {
  confirmed: "Confirmed",
  partly_confirmed: "Partly confirmed",
  refuted: "Refuted",
};

function InlineMarkdown({ content }: { content: string }) {
  return (
    <ThreadMentionMarkdown content={content} className={CARD_DETAILS_CLASS} />
  );
}

export interface Peek {
  path: string;
  line: number;
}

export interface NoteDrawerProps {
  open: boolean;
  feedback: string;
  /** Bumped only when feedback changes from outside the textarea (e.g. prefill). */
  feedbackVersion: number;
  scope: FeedbackScope;
  undecidedCount: number;
  canSendNow: boolean;
  noteRef: RefObject<HTMLTextAreaElement | null>;
  onFeedback: (value: string) => void;
  onScope: (scope: FeedbackScope) => void;
  onSave: () => void;
  onSend: () => void;
  onClose: () => void;
}

function NoteDrawer({
  feedback,
  feedbackVersion,
  scope,
  undecidedCount,
  canSendNow,
  noteRef,
  disabled,
  onFeedback,
  onScope,
  onSave,
  onSend,
  onClose,
}: NoteDrawerProps & { disabled: boolean }) {
  // Keep typing local so keystrokes only re-render this drawer rather than
  // the entire review card, code diff, and Markdown sections.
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
    <NoteComposer
      dataAttr="data-ws-pr-review-note"
      className="mt-3 rounded-md bg-background"
      headerClassName="flex-wrap bg-surface-recessed"
      footerClassName="justify-end bg-surface-recessed px-2"
      textareaRef={noteRef}
      ariaLabel="Note to the agent"
      rows={2}
      value={text}
      disabled={disabled}
      maxLength={MAX_DISCUSS_FEEDBACK_LENGTH}
      placeholder="Ask a question or say what to change"
      onChange={(next) => {
        setText(next);
        onFeedback(next);
      }}
      onKeyDown={onKeyDown}
      textareaClassName="text-[13.5px]"
      header={
        <>
          <span className="font-medium text-muted-foreground">
            Note to the agent
          </span>
          {undecidedCount > 1 ? (
            <SegmentedControl<FeedbackScope>
              label="Note applies to"
              variant="subtle"
              value={scope}
              disabled={disabled}
              onChange={onScope}
              options={[
                { value: "finding", label: "This finding" },
                { value: "undecided", label: "All undecided" },
              ]}
            />
          ) : null}
        </>
      }
      footer={
        <>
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
            <KeyChip variant="quiet">⌘↩</KeyChip>
          </Button>
          <Button
            type="button"
            size="sm"
            className="h-7 px-2.5 text-xs"
            disabled={disabled || empty}
            onClick={onSend}
          >
            {canSendNow ? "Send now" : "Send after the last finding"}
          </Button>
        </>
      }
    />
  );
}

function TraceStep({
  step,
  index,
  path,
  onPeek,
}: {
  step: PrReviewExplanationStep;
  index: number;
  path: string;
  onPeek: (peek: Peek | null) => void;
}) {
  const stepPath = step.path ?? path;
  const linked = step.line !== undefined;
  const peek = linked ? { path: stepPath, line: step.line! } : null;
  return (
    // Linked trace steps hover/focus to peek code while keeping InlineMarkdown links valid inside <li>.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <li
      data-ws-pr-review-trace-step={linked ? "" : undefined}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={linked ? 0 : undefined}
      onMouseEnter={peek ? () => onPeek(peek) : undefined}
      onMouseLeave={peek ? () => onPeek(null) : undefined}
      onFocus={peek ? () => onPeek(peek) : undefined}
      onBlur={peek ? () => onPeek(null) : undefined}
      className={cn(
        "relative -mx-1.5 flex gap-2 rounded-md px-1.5 py-1",
        linked &&
          "cursor-default transition-colors duration-100 hover:bg-state-hover focus-visible:bg-state-hover focus-visible:outline-none",
      )}
    >
      <span
        aria-hidden="true"
        className="w-4 shrink-0 text-right tabular-nums text-muted-foreground"
      >
        {index + 1}.
      </span>
      <span className="min-w-0 flex-1">
        <InlineMarkdown content={step.text} />
        {linked ? (
          <span className="mt-0.5 block min-w-0 text-xs text-muted-foreground">
            {stepPath !== path ? (
              <code className="inline font-mono text-[11.5px] [overflow-wrap:anywhere]">
                {stepPath}:{step.line}
              </code>
            ) : (
              lineRangeLabel(step.line!)
            )}
          </span>
        ) : null}
      </span>
    </li>
  );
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

export interface FindingStepProps {
  session: PrReviewSession;
  finding: PrReviewStoredFinding;
  draft: FindingDraft;
  /** Code loaded for this finding's revision. */
  code: PrReviewCode | null;
  /** What the viewer shows: this finding's code, or the same file's last code while it loads. */
  displayCode: PrReviewCode | null;
  codeLoading: boolean;
  /** Loads this finding's code again after a failed load. */
  onRetryCode?: () => void;
  codeView: CodeView;
  onCodeView: (view: CodeView) => void;
  peek: Peek | null;
  peekCode: PrReviewCode | null;
  onPeek: (peek: Peek | null) => void;
  commentView: CommentView;
  onCommentView: (view: CommentView) => void;
  onComment: (comment: PrReviewComment) => void;
  onCommentBody?: (body: string) => void;
  onRecheck: (note: string) => void;
  onRestore: () => void;
  note: NoteDrawerProps;
  commentRef: RefObject<HTMLTextAreaElement | null>;
  environmentId: string | null;
  disabled: boolean;
  tall: boolean;
  inline?: boolean;
}

const FindingNarrative = memo(function FindingNarrative({
  finding,
  onPeek,
}: {
  finding: PrReviewStoredFinding;
  onPeek: (peek: Peek | null) => void;
}) {
  const { orientation, assessment, explanation } = finding;
  const verification = assessment.verification;
  return (
    <>
      <section aria-labelledby={`ws-pr-review-trace-${finding.id}`}>
        <SectionHeading variant="title" id={`ws-pr-review-trace-${finding.id}`}>
          What happens
        </SectionHeading>
        <ol className={cn("m-0 mt-1 list-none space-y-0.5 p-0", PROSE_CLASS)}>
          {explanation.steps.map((step, index) => (
            <TraceStep
              key={index}
              step={step}
              index={index}
              path={orientation.path}
              onPeek={onPeek}
            />
          ))}
        </ol>
      </section>

      <section
        aria-labelledby={`ws-pr-review-why-${finding.id}`}
        className="border-t border-border/60 pt-4"
      >
        <SectionHeading variant="title" id={`ws-pr-review-why-${finding.id}`}>
          Why it matters
        </SectionHeading>
        <div className={cn("mt-1.5", PROSE_CLASS)}>
          <InlineMarkdown content={assessment.impact} />
        </div>
        <KeyValueList divided={false} className="mt-2.5">
          <Definition term="Evidence">
            {verification.command ? (
              <code className="block font-mono text-[12px] text-foreground [overflow-wrap:anywhere]">
                {verification.command}
              </code>
            ) : null}
            {verification.result ? (
              <div className="block">
                <InlineMarkdown content={verification.result} />
              </div>
            ) : !verification.command ? (
              <span className="block text-muted-foreground">
                {verification.method === "executed"
                  ? "Checked by running the code."
                  : "Checked by reading the code."}
              </span>
            ) : null}
          </Definition>
          <Definition term="Verified">
            {verification.verifierOutcome ? (
              <>
                {OUTCOME[verification.verifierOutcome]}
                {verification.verifierModel
                  ? ` by ${verification.verifierModel}`
                  : ""}
                . Found by {verification.finderModel}.
              </>
            ) : (
              <span className="text-muted-foreground">
                Not independently verified. Found by {verification.finderModel}.
              </span>
            )}
          </Definition>
          {assessment.fix ? (
            <Definition term="Fix">
              <InlineMarkdown content={assessment.fix} />
            </Definition>
          ) : null}
        </KeyValueList>
      </section>

      {finding.reply ? (
        <section
          aria-label="Discussion"
          data-ws-pr-review-reply=""
          className="space-y-3 border-t border-border/60 pt-4"
        >
          {finding.lastUserNote ? (
            <div>
              <SectionHeading variant="title">Your note</SectionHeading>
              <p className="m-0 mt-0.5 whitespace-pre-wrap text-[13px] leading-[1.5] text-muted-foreground [overflow-wrap:anywhere]">
                <ThreadMentionText text={finding.lastUserNote} />
              </p>
            </div>
          ) : null}
          <div>
            <SectionHeading variant="title">Agent's reply</SectionHeading>
            <div className={cn("mt-0.5", PROSE_CLASS)}>
              <InlineMarkdown content={finding.reply} />
            </div>
          </div>
          {finding.previousBody !== undefined &&
          finding.previousBody !== finding.comment.body ? (
            <p className="m-0 text-[12.5px] text-(--ws-needs-input-text)">
              Revised the comment.
            </p>
          ) : null}
        </section>
      ) : null}
    </>
  );
});

export function FindingStep({
  session,
  finding,
  draft,
  code,
  displayCode,
  codeLoading,
  onRetryCode,
  codeView,
  onCodeView,
  peek,
  peekCode,
  onPeek,
  commentView,
  onCommentView,
  onComment,
  onCommentBody,
  onRecheck,
  onRestore,
  note,
  commentRef,
  environmentId,
  disabled,
  tall,
  inline = false,
}: FindingStepProps) {
  const { orientation } = finding;
  const disposition = dispositionSentence(finding);
  const { start, end } = anchorRange(finding, draft);
  const highlight = useMemo(() => ({ start, end }), [start, end]);
  const codePeek = useMemo(
    () => (peek ? { ...peek, code: peekCode } : null),
    [peek, peekCode],
  );
  const githubUrl = githubBlobUrl(
    session.pullRequest,
    orientation.path,
    highlight.end,
    highlight.start,
    orientation.side,
  );
  const withdrawn = isWithdrawn(finding, draft);
  const headerLeading = useMemo(() => {
    if (environmentId && hostProvides("experimental_FileLink")) {
      return (
        <FileLink
          target={{
            kind: "workspace",
            environmentId,
            path: orientation.path,
            experimental_ref: session.pullRequest.headSha,
          }}
          location={{
            kind: "range",
            startLine: highlight.start,
            endLine: highlight.end,
          }}
          className="inline-flex min-w-0 max-w-full items-baseline underline decoration-border underline-offset-2 hover:decoration-foreground"
        >
          <SplitFilePath path={orientation.path} />
        </FileLink>
      );
    }
    return <SplitFilePath path={orientation.path} />;
  }, [
    environmentId,
    highlight.end,
    highlight.start,
    orientation.path,
    session.pullRequest.headSha,
  ]);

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
      aria-labelledby={`ws-pr-review-finding-${finding.id}`}
      data-ws-pr-review-finding={finding.id}
      className="@container/finding min-w-0"
    >
      <h3
        id={`ws-pr-review-finding-${finding.id}`}
        className="m-0 text-[17px] font-semibold leading-[1.3] tracking-[-0.015em] text-foreground max-md:pointer-coarse:text-[18px] [overflow-wrap:anywhere] [text-wrap:pretty]"
      >
        <ThreadMentionText text={finding.title} />
      </h3>
      <p className="m-0 mt-1.5 text-[12.5px] leading-[1.45] text-muted-foreground">
        <span
          className={cn(
            "font-medium",
            finding.disposition === "blocking"
              ? "text-(--ws-failed-text)"
              : "text-foreground",
          )}
        >
          {disposition.severity}
        </span>
        {disposition.origin ? (
          <>
            {" "}
            {disposition.origin}
            {disposition.sha ? (
              <>
                {" "}
                <code className="inline font-mono text-[11.5px] text-foreground">
                  {disposition.sha}
                </code>
                .
              </>
            ) : null}
          </>
        ) : null}
        {orientation.symbol ? (
          <>
            {" "}
            In{" "}
            <code className="inline font-mono text-[11.5px] text-foreground">
              {orientation.symbol}
            </code>
            .
          </>
        ) : null}
      </p>

      {withdrawn ? (
        <div
          role="status"
          className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px]"
        >
          <span className="text-muted-foreground">
            The agent withdrew this finding
            {finding.withdrawnReason ? (
              <>
                : <ThreadMentionText text={finding.withdrawnReason} />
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

      <div
        className={cn(
          "mt-3 max-w-[var(--ws-measure-prose)] text-[13.5px] leading-[1.55] text-foreground/90 max-md:pointer-coarse:text-sm [text-wrap:pretty]",
        )}
      >
        <InlineMarkdown content={orientation.context} />
      </div>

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
            path={orientation.path}
            side={orientation.side}
            code={displayCode}
            loading={codeLoading}
            view={codeView}
            onViewChange={onCodeView}
            highlight={highlight}
            peek={codePeek}
            tall={tall}
            inline={inline}
            onRetry={onRetryCode}
            headerLeading={headerLeading}
            headerActions={headerActions}
          />
          {displayCode ? (
            <ExistingThreads threads={displayCode.threads} />
          ) : null}
        </div>

        <div className="min-w-0 space-y-5">
          <FindingNarrative finding={finding} onPeek={onPeek} />

          {withdrawn ? null : (
            <section
              aria-labelledby={`ws-pr-review-comment-${finding.id}`}
              className="border-t border-border/60 pt-4"
            >
              <CommentEditor
                headingId={`ws-pr-review-comment-${finding.id}`}
                finding={finding}
                draft={draft}
                code={code}
                currentHeadSha={
                  session.currentHeadSha &&
                  session.currentHeadSha !== session.pullRequest.headSha
                    ? session.currentHeadSha
                    : null
                }
                disabled={disabled}
                view={commentView}
                onViewChange={onCommentView}
                onChange={onComment}
                onBodyChange={onCommentBody}
                onRecheck={onRecheck}
                textareaRef={commentRef}
                tall={tall}
                inline={inline}
              />
              {note.open ? (
                <NoteDrawer
                  key={`${finding.id}:${finding.revision}`}
                  {...note}
                  disabled={disabled}
                />
              ) : null}
            </section>
          )}
        </div>
      </Split>
    </article>
  );
}
