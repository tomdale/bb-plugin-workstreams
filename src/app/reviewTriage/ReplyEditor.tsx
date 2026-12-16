/**
 * Editable GitHub thread reply with Write, Preview (click-to-edit), and Your
 * edits views plus an accessible neutral Resolve thread checkbox when a
 * GraphQL thread ID is known. Keystrokes stay in local state so editing never
 * re-renders the code diff or sibling sections on every character.
 */
import { useState, type RefObject } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { DraftTextarea } from "../DraftTextarea.tsx";
import { PrDiffView } from "../prApproval/PrDiffView.tsx";
import {
  SectionHeading,
  SegmentedControl,
  TextButton,
} from "../primitives/index.ts";
import { ThreadMentionMarkdown } from "../thread/ThreadMentionMarkdown.tsx";
import { DETAILS_CLASS } from "../question/question-presentation.tsx";
import {
  MAX_TRIAGE_REPLY_BODY_LENGTH,
  type ReviewTriageReplyDraft,
  type ReviewTriageSession,
  type ReviewTriageStoredItem,
} from "../../server/reviewTriage/contracts.ts";
import {
  canResolveItem,
  isReplyEdited,
  normalizedReply,
  replyBlockedReason,
  type TriageItemDraft,
} from "./review-triage-state.ts";

export type ReplyView = "preview" | "markdown" | "edits";

export interface ReplyEditorProps {
  headingId: string;
  session: ReviewTriageSession;
  item: ReviewTriageStoredItem;
  draft: TriageItemDraft;
  view: ReplyView;
  onViewChange: (view: ReplyView) => void;
  onReplyChange: (reply: ReviewTriageReplyDraft) => void;
  onReplyBodyChange: (body: string) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  disabled: boolean;
  /** Compact height when mounted inside the docked bottom response tray. */
  docked?: boolean;
}

export function ReplyEditor({
  headingId,
  session,
  item,
  draft,
  view,
  onViewChange,
  onReplyChange,
  onReplyBodyChange,
  textareaRef,
  disabled,
  docked = false,
}: ReplyEditorProps) {
  const allowResolve = canResolveItem(session, item);
  const original = normalizedReply(item.reply, allowResolve);
  const [text, setText] = useState(draft.reply.body);
  const [syncKey, setSyncKey] = useState(`${item.id}:${item.revision}`);
  const nextSyncKey = `${item.id}:${item.revision}`;
  if (nextSyncKey !== syncKey) {
    setSyncKey(nextSyncKey);
    if (text !== draft.reply.body) setText(draft.reply.body);
  }

  const bodyEdited = text !== original.body;
  const edited =
    bodyEdited ||
    isReplyEdited(session, item, {
      ...draft,
      reply: { ...draft.reply, body: text },
    });
  const activeView: ReplyView =
    view === "edits" && !bodyEdited ? "preview" : view;
  const blocked = replyBlockedReason(session, item, {
    ...draft,
    reply: { ...draft.reply, body: text },
  });

  const handleReset = () => {
    setText(original.body);
    onReplyChange(original);
    if (view === "edits") onViewChange("preview");
  };

  const enterWrite = () => {
    if (disabled) return;
    onViewChange("markdown");
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  return (
    <div data-ws-triage-reply-editor="">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <SectionHeading variant="title" id={headingId}>
            Draft reply
          </SectionHeading>
          {edited ? (
            <TextButton disabled={disabled} onClick={handleReset}>
              Reset
            </TextButton>
          ) : null}
        </div>
        <SegmentedControl<ReplyView>
          label="Reply view"
          variant="subtle"
          value={activeView}
          disabled={disabled}
          onChange={(next) => {
            onViewChange(next);
            if (next === "markdown") {
              requestAnimationFrame(() => textareaRef.current?.focus());
            }
          }}
          options={[
            { value: "markdown", label: "Write" },
            { value: "preview", label: "Preview" },
            ...(bodyEdited
              ? [{ value: "edits" as const, label: "Your edits" }]
              : []),
          ]}
        />
      </div>

      <div className="mt-2 overflow-hidden rounded-md border border-border bg-background focus-within:border-ring/50 focus-within:ring-1 focus-within:ring-ring/30">
        {activeView === "markdown" ? (
          <DraftTextarea
            ref={textareaRef}
            aria-labelledby={headingId}
            rows={docked ? 3 : 4}
            value={text}
            disabled={disabled}
            maxLength={MAX_TRIAGE_REPLY_BODY_LENGTH}
            placeholder="Write the reply to post on GitHub"
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                event.currentTarget.blur();
                onViewChange("preview");
              }
            }}
            onChange={(event) => {
              const next = event.target.value;
              setText(next);
              onReplyBodyChange(next);
            }}
            className={cn(
              "block w-full resize-y bg-transparent px-3 py-2 text-[13px] leading-[1.5] text-foreground outline-none placeholder:text-muted-foreground max-md:pointer-coarse:text-base",
              docked ? "max-h-40 min-h-16" : "max-h-64 min-h-24",
            )}
          />
        ) : activeView === "edits" ? (
          <div className="max-h-40 overflow-y-auto px-3 py-2">
            <PrDiffView
              beforeTitle=""
              afterTitle=""
              beforeBody={original.body}
              afterBody={text}
              fileLabel="Reply.md"
            />
          </div>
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
              enterWrite();
            }}
            className={cn(
              "overflow-y-auto px-3 py-2 text-[13px] leading-[1.5]",
              docked ? "max-h-28 min-h-10" : "min-h-14",
              !disabled && "cursor-text",
            )}
          >
            {text.trim().length > 0 ? (
              <ThreadMentionMarkdown content={text} className={DETAILS_CLASS} />
            ) : (
              <p className="m-0 text-muted-foreground">No reply drafted.</p>
            )}
          </div>
        )}

        {allowResolve ? (
          <div className="flex items-center justify-between gap-2 border-t border-border/70 bg-surface-recessed px-3 py-1.5">
            <button
              type="button"
              role="checkbox"
              aria-checked={draft.reply.resolveThread}
              disabled={disabled}
              onClick={() =>
                onReplyChange({
                  body: text,
                  resolveThread: !draft.reply.resolveThread,
                })
              }
              className="flex cursor-pointer items-center gap-2 text-left text-xs font-medium text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-default disabled:opacity-55"
            >
              <span
                aria-hidden="true"
                className={cn(
                  "flex size-3.5 shrink-0 items-center justify-center rounded border transition-colors duration-100",
                  draft.reply.resolveThread
                    ? "border-foreground bg-foreground text-background"
                    : "border-foreground/50 bg-background",
                )}
              >
                {draft.reply.resolveThread ? (
                  <Icon name="Check" className="size-2.5" aria-hidden />
                ) : null}
              </span>
              <span>Resolve thread after posting</span>
            </button>
          </div>
        ) : null}
      </div>

      {blocked && draft.decision === "reply" ? (
        <p role="alert" className="m-0 mt-1 text-xs text-(--ws-failed-text)">
          {blocked}
        </p>
      ) : null}
    </div>
  );
}
