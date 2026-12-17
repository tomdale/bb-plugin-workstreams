import { memo, type KeyboardEvent, type MouseEvent } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { KeyChip } from "../primitives/index.ts";
import {
  CARD_DESCRIPTION_CLASS as DESCRIPTION_CLASS,
  CARD_DETAILS_CLASS as DETAILS_CLASS,
  CARD_DETAILS_INLINE_CLASS as DETAILS_INLINE_CLASS,
  CARD_LABEL_CLASS as LABEL_CLASS,
  CARD_MARKDOWN_CLASS as MARKDOWN_CLASS,
  CARD_PROMPT_CLASS as PROMPT_CLASS,
  OPTION_TEXT_INDENT,
  QUESTION_CARD_CLASS,
} from "../kits/cards/index.ts";
import { hasThreadMention } from "../../domain/threadMentions.ts";
import {
  ThreadMentionInlineMarkdown,
  ThreadMentionMarkdown,
  ThreadMentionText,
} from "../thread/ThreadMentionMarkdown.tsx";
import type { QuestionShortcut } from "./question-form-host.tsx";

// The card's type scale, largest to smallest: the question in foreground text
// (15px semibold; amber stays on the border tint, active tab underline, and
// selected indicators), option labels, optional one-line details, then optional
// option descriptions. On a phone (a viewport under 768px with a coarse
// pointer) the text follows BB's own rule and takes the next token up: the
// question is 17px, labels `text-base`, and the rest `text-sm`. The answer
// field must be at least 16px or iOS zooms the page when it takes focus.
// The classes live in the workflow card kit, the one source for every card.
export {
  QUESTION_CARD_CLASS,
  PROMPT_CLASS,
  MARKDOWN_CLASS,
  DETAILS_CLASS,
  DETAILS_INLINE_CLASS,
  LABEL_CLASS,
  DESCRIPTION_CLASS,
  OPTION_TEXT_INDENT,
};

/**
 * Renders plain question text (option labels, descriptions, and saved answers)
 * with `@thread:<id>` mentions and bare `thr_<id>` ids (including
 * single-mention code spans) drawn as Workstreams' interactive thread chips.
 */
export const QuestionMentionText = ThreadMentionText;

/**
 * Renders a single line of Markdown (a question prompt or details line) while
 * keeping thread mentions outside `<Markdown>` so they render as Workstreams'
 * status-tinted `ThreadChip` with its hover popover.
 */
export const QuestionInlineMarkdown = ThreadMentionInlineMarkdown;

/**
 * Renders multi-line question `details` Markdown, keeping fenced code blocks
 * literal while turning thread mentions in paragraphs, headings, blockquotes,
 * and flat lists into `ThreadChip`s.
 */
export const QuestionDetailsMarkdown = memo(function QuestionDetailsMarkdown({
  content,
}: {
  content: string;
}) {
  return (
    <ThreadMentionMarkdown
      content={content}
      className={DETAILS_CLASS}
      inlineClassName={DETAILS_INLINE_CLASS}
      preserveSoftBreaks
    />
  );
});

interface QuestionOptionRowProps {
  checked: boolean;
  label: string;
  description?: string;
  multiSelect: boolean;
  onSelect?: () => void;
  readOnly?: boolean;
  disabled?: boolean;
  shortcut?: QuestionShortcut;
  /** Single-select rows form a radio group with one tab stop. */
  tabStop?: boolean;
}

export function QuestionOptionRow({
  checked,
  readOnly = false,
  disabled = false,
  label,
  description,
  multiSelect,
  onSelect,
  shortcut,
  tabStop,
}: QuestionOptionRowProps) {
  // Interactive thread chips render anchor links, which cannot nest inside a
  // native <button>. When an option mentions a thread, use an ARIA radio or
  // checkbox <div> so clicking the chip navigates without selecting the option.
  const hasInteractiveMention =
    !readOnly &&
    (hasThreadMention(label) ||
      (description ? hasThreadMention(description) : false));
  const useButton = !readOnly && !hasInteractiveMention;
  const Row = useButton ? "button" : "div";
  const handleClick = (event: MouseEvent<HTMLElement>) => {
    if (readOnly || disabled) return;
    if (
      event.target instanceof Node &&
      !event.currentTarget.contains(event.target)
    )
      return;
    if (
      hasInteractiveMention &&
      (event.target as Element | null)?.closest("a")
    ) {
      return;
    }
    onSelect?.();
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (
      !hasInteractiveMention ||
      disabled ||
      event.target !== event.currentTarget
    ) {
      return;
    }
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      onSelect?.();
    }
  };
  return (
    <Row
      type={useButton ? "button" : undefined}
      role={readOnly ? undefined : multiSelect ? "checkbox" : "radio"}
      aria-checked={readOnly ? undefined : checked}
      aria-disabled={hasInteractiveMention && disabled ? true : undefined}
      aria-keyshortcuts={shortcut?.ariaKeyshortcuts}
      tabIndex={readOnly ? undefined : disabled ? -1 : tabStop ? 0 : -1}
      onClick={readOnly ? undefined : handleClick}
      onKeyDown={hasInteractiveMention ? handleKeyDown : undefined}
      // The row's padding extends its hover fill and focus outline 8px past
      // the content edge, while the radio and label stay on it. A phone row
      // reaches the 44px touch target.
      className={cn(
        readOnly || disabled
          ? "cursor-default"
          : "cursor-pointer hover:bg-state-hover hover:duration-0",
        "group -mx-2 flex w-[calc(100%+1rem)] items-start gap-2.5 rounded-md px-2 py-1 text-left transition-colors duration-150 disabled:cursor-default disabled:hover:bg-transparent focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring max-md:pointer-coarse:py-3",
      )}
    >
      <span
        className={cn(
          "mt-0.5 flex size-3.5 shrink-0 items-center justify-center border transition-colors duration-150 motion-reduce:transition-none max-md:pointer-coarse:size-[18px]",
          multiSelect ? "rounded" : "rounded-full",
          checked
            ? "border-(--ws-needs-input-strong) bg-(--ws-needs-input-strong) text-(--ws-needs-input-on-strong)"
            : readOnly || disabled
              ? "border-foreground/55"
              : "border-foreground/55 group-hover:border-foreground/80",
        )}
      >
        {checked ? (
          multiSelect ? (
            <Icon name="Check" className="size-2.5" aria-hidden />
          ) : (
            <span className="size-1.5 rounded-full bg-current" aria-hidden />
          )
        ) : null}
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn("block font-medium text-foreground", LABEL_CLASS)}>
          <QuestionMentionText text={label} />
          {readOnly && checked ? (
            <span className="sr-only"> (Selected)</span>
          ) : null}
        </span>
        {description ? (
          <span
            className={cn(
              "mt-px block text-muted-foreground",
              DESCRIPTION_CLASS,
            )}
          >
            <QuestionMentionText text={description} />
          </span>
        ) : null}
      </span>
      {shortcut ? (
        <KeyChip variant="quiet" className="mt-0.5 ml-0 shrink-0 tabular-nums">
          {shortcut.label}
        </KeyChip>
      ) : null}
    </Row>
  );
}

export const QuestionOptionPreview = memo(function QuestionOptionPreview({
  preview,
}: {
  preview: string;
}) {
  return (
    <pre
      className={cn(
        "mb-1 mt-1 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-background/60 px-2.5 py-2 font-mono text-[12.5px] leading-relaxed text-foreground max-md:pointer-coarse:text-xs",
        OPTION_TEXT_INDENT,
      )}
      style={{ maxHeight: "220px" }}
    >
      {preview}
    </pre>
  );
});
