/**
 * The draft GitHub comment for one finding: where it posts (a line or range,
 * the file, or the review body), its Markdown with a live preview that draws
 * GitHub suggestion blocks as real diffs against the anchored lines, the
 * reviewer's edits and the agent's revision as diffs, and guards for an
 * anchor the pull request's head has moved or changed, and for a line
 * GitHub can't take a comment on because it is outside the diff.
 */
import {
  memo,
  useLayoutEffect,
  useMemo,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { experimental_Diff as Diff } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import {
  MAX_COMMENT_BODY_LENGTH,
  type PrReviewCode,
  type PrReviewComment,
  type PrReviewCommentTarget,
  type PrReviewStoredFinding,
} from "../../server/prReview/contracts.ts";
import { PrDiffView } from "../prApproval/PrDiffView.tsx";
import { DraftTextarea } from "../DraftTextarea.tsx";
import { Hint } from "../Hint.tsx";
import { DETAILS_CLASS } from "../question/question-presentation.tsx";
import { ThreadMentionMarkdown } from "../thread/ThreadMentionMarkdown.tsx";
import { PLAIN_CODE_CLASS, parsePatch } from "./FindingCode.tsx";
import {
  anchoredLines,
  defaultLineTarget,
  insertSuggestion,
  isCommentEdited,
  isRevised,
  isTargetOutsideDiff,
  lineRangeLabel,
  moveAnchor,
  shortSha,
  splitSuggestions,
  suggestedInDiffTarget,
  suggestionPatch,
  type AnchorMove,
  type FindingDraft,
} from "./pr-review-state.ts";
import {
  KeyChip,
  SectionHeading,
  SegmentedControl,
  type SegmentedOption,
} from "../primitives/index.ts";
import { hostProvides } from "../hostRuntime.ts";

export type CommentView = "preview" | "markdown" | "edits" | "revision";

const FIELD_SIZING =
  typeof CSS !== "undefined" &&
  typeof CSS.supports === "function" &&
  CSS.supports("field-sizing", "content");

type LineTarget = Extract<PrReviewCommentTarget, { kind: "line" }>;

const STEP_BUTTON_CLASS =
  "inline-flex size-6 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent";

function SuggestionPreview({
  path,
  original,
  replacement,
  startLine,
}: {
  path: string;
  original: readonly string[] | null;
  replacement: string;
  startLine: number;
}) {
  if (!original) {
    return (
      <pre
        className={cn(PLAIN_CODE_CLASS, "my-2 min-w-0 overflow-x-auto px-3")}
      >
        {replacement}
      </pre>
    );
  }
  const patch = suggestionPatch(path, original, replacement, startLine);
  return (
    <div data-ws-pr-review-suggestion="" className="my-2 min-w-0">
      <p className="m-0 mb-1 text-xs font-medium text-muted-foreground">
        Suggested change
      </p>
      {hostProvides("experimental_Diff") ? (
        <Diff patch={patch} path={path} overflow="wrap" />
      ) : (
        <pre className={cn(PLAIN_CODE_CLASS, "min-w-0 overflow-x-auto")}>
          {parsePatch(patch)
            .filter((line) => line.kind !== "hunk")
            .map((line, index) => (
              <span
                key={index}
                className={cn(
                  "block px-3",
                  line.kind === "add" &&
                    "bg-[color-mix(in_oklab,var(--ws-complete)_12%,transparent)] text-(--ws-complete-text)",
                  line.kind === "remove" &&
                    "bg-[color-mix(in_oklab,var(--ws-failed)_12%,transparent)] text-(--ws-failed-text)",
                )}
              >
                {line.kind === "add"
                  ? "+ "
                  : line.kind === "remove"
                    ? "- "
                    : "  "}
                {line.text}
              </span>
            ))}
        </pre>
      )}
    </div>
  );
}

/** The comment body as GitHub will show it, suggestion blocks as diffs. */
export const CommentPreview = memo(function CommentPreview({
  comment,
  code,
}: {
  comment: PrReviewComment;
  code: PrReviewCode | null;
}) {
  const segments = useMemo(
    () => splitSuggestions(comment.body),
    [comment.body],
  );
  const target = comment.target;
  const source =
    target.kind === "line" && target.side === "RIGHT"
      ? (code?.files.new ?? null)
      : null;
  return (
    <div
      data-ws-pr-review-preview=""
      className="min-w-0 px-3 py-2.5 text-[13px] leading-[1.5] text-foreground"
    >
      {segments.length === 0 ? (
        <p className="m-0 text-[13px] text-muted-foreground">
          The comment is empty.
        </p>
      ) : (
        segments.map((segment, index) =>
          segment.kind === "markdown" ? (
            <ThreadMentionMarkdown
              key={index}
              content={segment.text}
              className={DETAILS_CLASS}
            />
          ) : (
            <SuggestionPreview
              key={index}
              path={target.kind === "review_body" ? "suggestion" : target.path}
              original={
                source && target.kind === "line"
                  ? anchoredLines(source, target.line, target.startLine)
                  : null
              }
              replacement={segment.text}
              startLine={
                target.kind === "line"
                  ? Math.min(target.startLine ?? target.line, target.line)
                  : 1
              }
            />
          ),
        )
      )}
    </div>
  );
});

const GUARD_ROW_CLASS =
  "mb-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12.5px] leading-[1.45]";
const GUARD_BUTTON_CLASS = "h-7 bg-background/60 text-xs";

function AnchorGuard({
  finding,
  target,
  code,
  currentHeadSha,
  disabled,
  onTarget,
  onRecheck,
}: {
  finding: PrReviewStoredFinding;
  target: PrReviewCommentTarget;
  code: PrReviewCode | null;
  currentHeadSha: string | null;
  disabled: boolean;
  onTarget: (target: PrReviewCommentTarget) => void;
  onRecheck: (note: string) => void;
}) {
  const anchor = code?.anchor;
  if (!code || !anchor) return null;

  if (target.kind === "file" && isTargetOutsideDiff(target, code)) {
    return (
      <div role="status" className={GUARD_ROW_CLASS}>
        <span className="text-(--ws-needs-input-text)">
          This file isn&apos;t in this pull request&apos;s diff, so GitHub
          can&apos;t take a file comment there.
        </span>
        <span className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled}
            className={GUARD_BUTTON_CLASS}
            onClick={() => onTarget({ kind: "review_body" })}
          >
            Add to review body
          </Button>
        </span>
      </div>
    );
  }

  if (target.kind !== "line") return null;
  const original = defaultLineTarget(finding);
  const onOriginal = target.line === original.line;
  const originalLabel = lineRangeLabel(original.line);
  const head = currentHeadSha ? shortSha(currentHeadSha) : null;

  // The head moved the anchored line. Commenting on the new line number
  // would post it against the reviewed commit, where that line is other
  // code, so the agent rechecks the finding instead.
  if (anchor.status === "moved" && onOriginal) {
    if (anchor.movedTo === undefined) return null;
    const where = head ? ` in ${head}` : " at the current head";
    return (
      <div role="status" className={GUARD_ROW_CLASS}>
        <span className="text-(--ws-needs-input-text)">
          {originalLabel} moved to line {anchor.movedTo}
          {head ? (
            <>
              {" "}
              in <code className="font-mono text-[11.5px]">{head}</code>
            </>
          ) : (
            " at the current head"
          )}
          .
        </span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled}
          className={GUARD_BUTTON_CLASS}
          onClick={() =>
            onRecheck(
              `${originalLabel} moved to line ${anchor.movedTo}${where}. Recheck this finding against the current head.`,
            )
          }
        >
          Ask agent to recheck
        </Button>
      </div>
    );
  }

  if (anchor.status === "changed" && onOriginal) {
    return (
      <div role="status" className={GUARD_ROW_CLASS}>
        <span className="text-(--ws-needs-input-text)">
          {originalLabel} changed
          {anchor.changedIn ? (
            <>
              {" "}
              in{" "}
              <code className="font-mono text-[11.5px]">
                {shortSha(anchor.changedIn)}
              </code>
            </>
          ) : (
            " after this review"
          )}
          .
        </span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled}
          className={GUARD_BUTTON_CLASS}
          onClick={() =>
            onRecheck(
              `${originalLabel} changed${anchor.changedIn ? ` in ${shortSha(anchor.changedIn)}` : ""}. Recheck this finding against the current head.`,
            )
          }
        >
          Ask agent to recheck
        </Button>
      </div>
    );
  }

  if (isTargetOutsideDiff(target, code)) {
    const suggested = suggestedInDiffTarget(target, code);
    const fileInDiff = code.patch === null || code.patch.trim().length > 0;
    return (
      <div role="status" className={GUARD_ROW_CLASS}>
        <span className="text-(--ws-needs-input-text)">
          {lineRangeLabel(target.line, target.startLine)}{" "}
          {target.startLine !== undefined && target.startLine !== target.line
            ? "aren't all in one diff hunk"
            : "isn't in this pull request's diff"}
          , so GitHub can&apos;t take a line comment there.
        </span>
        <span className="flex flex-wrap gap-2">
          {fileInDiff ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled}
              className={GUARD_BUTTON_CLASS}
              onClick={() => onTarget({ kind: "file", path: target.path })}
            >
              Comment on file
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled}
            className={GUARD_BUTTON_CLASS}
            onClick={() => onTarget({ kind: "review_body" })}
          >
            Add to review body
          </Button>
          {suggested !== null ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled}
              className={GUARD_BUTTON_CLASS}
              onClick={() => onTarget(suggested)}
            >
              Use{" "}
              {lineRangeLabel(
                suggested.line,
                suggested.startLine,
              ).toLowerCase()}
            </Button>
          ) : null}
        </span>
      </div>
    );
  }

  if (anchor.status === "unavailable" && anchor.message) {
    return (
      <p role="status" className={cn(GUARD_ROW_CLASS, "text-muted-foreground")}>
        {anchor.message}
      </p>
    );
  }
  return null;
}

export interface CommentEditorProps {
  /** Labels the section; the heading row also holds the view switch. */
  headingId: string;
  finding: PrReviewStoredFinding;
  draft: FindingDraft;
  code: PrReviewCode | null;
  /** The pull request's head when it has moved past the reviewed commit. */
  currentHeadSha: string | null;
  disabled: boolean;
  view: CommentView;
  onViewChange: (view: CommentView) => void;
  onChange: (comment: PrReviewComment) => void;
  /** Optional keystroke-only handler so body typing avoids parent re-renders. */
  onBodyChange?: (body: string) => void;
  onRecheck: (note: string) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  tall: boolean;
  inline?: boolean;
}

export function CommentEditor({
  headingId,
  finding,
  draft,
  code,
  currentHeadSha,
  disabled,
  view,
  onViewChange,
  onChange,
  onBodyChange,
  onRecheck,
  textareaRef,
  tall,
  inline = false,
}: CommentEditorProps) {
  const comment = draft.comment;
  const target = comment.target;
  const edited = isCommentEdited(finding, draft);
  const revised = isRevised(finding);
  const activeView: CommentView =
    (view === "edits" && !edited) || (view === "revision" && !revised)
      ? "preview"
      : view;

  useLayoutEffect(() => {
    const node = textareaRef.current;
    if (FIELD_SIZING || !node || activeView !== "markdown") return;
    node.style.height = "auto";
    node.style.height = `${node.scrollHeight}px`;
  }, [comment.body, activeView, textareaRef]);

  const setTarget = (next: PrReviewCommentTarget) =>
    onChange({ ...comment, target: next });
  const lineTarget: LineTarget =
    target.kind === "line" ? target : defaultLineTarget(finding);
  const commentable =
    target.kind === "line" ? (code?.commentable[target.side] ?? []) : [];
  const move = (direction: AnchorMove) => {
    if (target.kind !== "line") return;
    const next = moveAnchor(target, commentable, direction);
    if (next !== target) setTarget(next);
  };
  const canMove = (direction: AnchorMove) =>
    target.kind === "line" &&
    moveAnchor(target, commentable, direction) !== target;

  const source =
    target.kind === "line" && target.side === "RIGHT"
      ? (code?.files.new ?? null)
      : null;
  const suggestReason =
    target.kind !== "line"
      ? "Choose a line target to suggest a change."
      : target.side === "LEFT"
        ? "Suggestions apply to new code. This comment is on a removed line."
        : !source
          ? "The file's contents aren't loaded yet."
          : null;
  const suggest = () => {
    if (suggestReason || !source || target.kind !== "line") return;
    const lines = anchoredLines(source, target.line, target.startLine);
    const currentBody =
      activeView === "markdown" && textareaRef.current
        ? textareaRef.current.value
        : comment.body;
    const { body, caret } = insertSuggestion(currentBody, lines);
    onChange({ ...comment, body });
    onViewChange("markdown");
    requestAnimationFrame(() => {
      const node = textareaRef.current;
      if (!node) return;
      node.focus();
      node.setSelectionRange(caret, caret);
    });
  };

  const viewOptions: SegmentedOption<CommentView>[] = [
    {
      value: "markdown",
      label: "Write",
      hint: (
        <>
          Edit the Markdown<KeyChip variant="quiet">E</KeyChip>
        </>
      ),
    },
    {
      value: "preview",
      label: "Preview",
      hint: (
        <>
          Preview<KeyChip variant="quiet">P</KeyChip>
        </>
      ),
    },
    ...(revised ? [{ value: "revision" as const, label: "Show changes" }] : []),
    ...(edited ? [{ value: "edits" as const, label: "Your edits" }] : []),
  ];

  const blank = comment.body.trim().length === 0;

  // Escape leaves the Markdown for the preview. It stops here so the
  // expanded dialog stays open.
  const handleTextareaKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.blur();
      onViewChange("preview");
    }
  };

  return (
    <div data-ws-pr-review-comment="">
      <div className="mb-1.5 flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <SectionHeading variant="title" id={headingId}>
          Comment
        </SectionHeading>
        <SegmentedControl<CommentView>
          label="Comment view"
          variant="subtle"
          value={activeView}
          disabled={disabled}
          onChange={(next) => {
            onViewChange(next);
            if (next === "markdown")
              requestAnimationFrame(() => textareaRef.current?.focus());
          }}
          options={viewOptions}
        />
      </div>
      <AnchorGuard
        finding={finding}
        target={target}
        code={code}
        currentHeadSha={currentHeadSha}
        disabled={disabled}
        onTarget={setTarget}
        onRecheck={onRecheck}
      />
      <section
        aria-label="Draft comment"
        className="min-w-0 overflow-hidden rounded-md border border-border bg-background focus-within:border-ring/50"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 border-b border-border/70 bg-surface-recessed py-1.5 pl-1.5 pr-1.5 text-xs">
          <SegmentedControl<PrReviewCommentTarget["kind"]>
            label="Comment on"
            variant="subtle"
            value={target.kind}
            disabled={disabled}
            onChange={(kind) => {
              if (kind === target.kind) return;
              setTarget(
                kind === "line"
                  ? lineTarget
                  : kind === "file"
                    ? { kind: "file", path: lineTarget.path }
                    : { kind: "review_body" },
              );
            }}
            options={[
              { value: "line", label: "Line" },
              { value: "file", label: "File" },
              { value: "review_body", label: "Review body" },
            ]}
          />
          {target.kind === "line" ? (
            <span className="flex items-center gap-0.5">
              <Hint
                label={
                  <>
                    Earlier line<KeyChip variant="quiet">[</KeyChip>
                    <KeyChip variant="quiet">Shift [ extends</KeyChip>
                  </>
                }
              >
                <button
                  type="button"
                  aria-label="Move comment to the earlier line"
                  aria-keyshortcuts="["
                  disabled={disabled || !canMove("up")}
                  onClick={() => move("up")}
                  className={STEP_BUTTON_CLASS}
                >
                  <Icon name="ChevronLeft" className="size-3.5" aria-hidden />
                </button>
              </Hint>
              <span
                aria-live="polite"
                className="min-w-[4.5rem] text-center font-medium tabular-nums text-foreground"
              >
                {lineRangeLabel(target.line, target.startLine)}
              </span>
              <Hint
                label={
                  <>
                    Later line<KeyChip variant="quiet">]</KeyChip>
                    <KeyChip variant="quiet">Shift ] extends</KeyChip>
                  </>
                }
              >
                <button
                  type="button"
                  aria-label="Move comment to the later line"
                  aria-keyshortcuts="]"
                  disabled={disabled || !canMove("down")}
                  onClick={() => move("down")}
                  className={STEP_BUTTON_CLASS}
                >
                  <Icon name="ChevronRight" className="size-3.5" aria-hidden />
                </button>
              </Hint>
            </span>
          ) : null}
        </div>

        <div
          className={cn(
            "min-w-0 overflow-y-auto",
            tall
              ? "max-h-[min(50dvh,32rem)]"
              : inline
                ? "max-h-[min(32rem,55dvh)]"
                : "max-h-[min(22rem,40dvh)]",
          )}
        >
          {activeView === "markdown" ? (
            <DraftTextarea
              key={finding.id}
              ref={textareaRef}
              aria-label="Comment markdown"
              value={comment.body}
              disabled={disabled}
              maxLength={MAX_COMMENT_BODY_LENGTH}
              onKeyDown={handleTextareaKey}
              onChange={(event) => {
                const node = event.currentTarget;
                if (!FIELD_SIZING) {
                  node.style.height = "auto";
                  node.style.height = `${node.scrollHeight}px`;
                }
                if (onBodyChange) onBodyChange(node.value);
                else onChange({ ...comment, body: node.value });
              }}
              className="block min-h-24 w-full resize-none bg-transparent px-3 py-2.5 font-mono text-[12.5px] leading-relaxed text-foreground outline-none field-sizing-content placeholder:text-muted-foreground max-md:pointer-coarse:text-base" // slop-ok: 2 Matches the PR approval card's Markdown body editor
            />
          ) : activeView === "edits" ? (
            <PrDiffView
              beforeTitle=""
              afterTitle=""
              beforeBody={finding.comment.body}
              afterBody={comment.body}
              fileLabel="Your edits"
            />
          ) : activeView === "revision" ? (
            <PrDiffView
              beforeTitle=""
              afterTitle=""
              beforeBody={finding.previousBody ?? ""}
              afterBody={finding.comment.body}
              fileLabel="Revised comment"
            />
          ) : (
            // Clicking the preview surface switches directly to Write mode unless clicking a link or selecting text.
            // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
            <div
              onClick={(event) => {
                if (disabled) return;
                if (
                  event.target instanceof Element &&
                  event.target.closest("a, button")
                ) {
                  return;
                }
                if (window.getSelection()?.toString()) return;
                onViewChange("markdown");
                requestAnimationFrame(() => textareaRef.current?.focus());
              }}
              className={cn(!disabled && "cursor-text")}
            >
              <CommentPreview comment={comment} code={code} />
            </div>
          )}
        </div>
      </section>
      {blank ? (
        <p
          role="status"
          className="m-0 mt-1.5 text-[12.5px] text-(--ws-needs-input-text)"
        >
          Write a comment before approving, or skip this finding.
        </p>
      ) : null}
      <div className="mt-1.5 flex flex-wrap items-center gap-x-1 gap-y-1">
        <Hint
          label={
            suggestReason ??
            "Insert a GitHub suggestion with the anchored lines"
          }
        >
          <span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={disabled || suggestReason !== null}
              onClick={suggest}
              className="-ml-2 h-7 px-2 text-xs"
            >
              Suggest change
            </Button>
          </span>
        </Hint>
        {edited ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={disabled}
            onClick={() => {
              onChange(finding.comment);
              if (activeView === "edits") onViewChange("preview");
            }}
            className="h-7 px-2 text-xs"
          >
            Reset
          </Button>
        ) : null}
        {edited && target.kind !== finding.comment.target.kind ? (
          <span className="text-xs text-muted-foreground">
            Moved from {targetDescription(finding.comment.target)}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function targetDescription(target: PrReviewCommentTarget): string {
  switch (target.kind) {
    case "line":
      return lineRangeLabel(target.line, target.startLine).toLowerCase();
    case "file":
      return "the file";
    case "review_body":
      return "the review body";
  }
}
