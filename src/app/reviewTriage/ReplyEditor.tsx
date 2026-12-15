/**
 * Editable GitHub thread reply with Preview, Markdown, and Your edits views
 * plus an accessible Resolve thread toggle when a GraphQL thread ID is known.
 * Keystrokes stay in local state so editing never re-renders the code diff or
 * sibling sections on every character.
 */
import { useState, type RefObject } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { DraftTextarea } from "../DraftTextarea.tsx";
import { PrDiffView } from "../prApproval/PrDiffView.tsx";
import { SectionHeading, Segmented, TextButton } from "../prReview/ui.tsx";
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

  return (
    <div data-ws-triage-reply-editor="">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <SectionHeading id={headingId}>Draft reply</SectionHeading>
          {edited ? (
            <TextButton disabled={disabled} onClick={handleReset}>
              Reset
            </TextButton>
          ) : null}
        </div>
        <Segmented<ReplyView>
          label="Reply view"
          value={activeView}
          disabled={disabled}
          onChange={onViewChange}
          options={[
            { value: "preview", label: "Preview" },
            { value: "markdown", label: "Markdown" },
            ...(bodyEdited
              ? [{ value: "edits" as const, label: "Your edits" }]
              : []),
          ]}
        />
      </div>

      <div className="mt-1.5 overflow-hidden rounded-md border border-border bg-background focus-within:border-ring/50 focus-within:ring-1 focus-within:ring-ring/30">
        {activeView === "markdown" ? (
          <DraftTextarea
            ref={textareaRef}
            aria-labelledby={headingId}
            rows={4}
            value={text}
            disabled={disabled}
            maxLength={MAX_TRIAGE_REPLY_BODY_LENGTH}
            placeholder="Write the reply to post on GitHub"
            onChange={(event) => {
              const next = event.target.value;
              setText(next);
              onReplyBodyChange(next);
            }}
            className="block max-h-64 min-h-24 w-full resize-y bg-transparent px-3 py-2.5 text-[13px] leading-relaxed text-foreground outline-none placeholder:text-muted-foreground max-md:pointer-coarse:text-base"
          />
        ) : activeView === "edits" ? (
          <div className="px-3 py-2.5">
            <PrDiffView
              beforeTitle=""
              afterTitle=""
              beforeBody={original.body}
              afterBody={text}
              fileLabel="Reply.md"
            />
          </div>
        ) : (
          <div className="min-h-14 px-3 py-2.5 text-[13px] leading-[1.5]">
            {text.trim().length > 0 ? (
              <ThreadMentionMarkdown content={text} className={DETAILS_CLASS} />
            ) : (
              <p className="m-0 text-muted-foreground">No reply drafted.</p>
            )}
          </div>
        )}

        {allowResolve ? (
          <div className="flex items-center justify-between gap-2 border-t border-border/70 bg-surface-recessed px-3 py-2">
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
                    ? "border-(--ws-needs-input-strong) bg-(--ws-needs-input-strong) text-(--ws-needs-input-on-strong)"
                    : "border-foreground/50 bg-background",
                )}
              >
                {draft.reply.resolveThread ? (
                  <Icon name="Check" className="size-2.5" aria-hidden />
                ) : null}
              </span>
              <span>Resolve review thread after posting</span>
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
