import { Fragment, memo, type KeyboardEvent, type MouseEvent } from "react";
import { Markdown } from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import {
  hasThreadMention,
  splitInlineThreadMentions,
} from "../../domain/threadMentions.ts";
import { ThreadChip } from "../thread/ThreadChip.tsx";
import type { QuestionShortcut } from "./question-form-host.tsx";
import {
  formatQuestionText,
  parseQuestionDetailsBlocks,
} from "./question-markdown.ts";

export const QUESTION_CARD_CLASS =
  "@container/question relative mx-auto mb-3 w-full min-w-0 max-w-4xl rounded-lg border border-[color-mix(in_oklab,var(--ws-needs-input)_28%,var(--border))] bg-[color-mix(in_oklab,var(--foreground)_2.5%,var(--background))] px-4 py-3 text-foreground";

// The card's type scale, largest to smallest: the question in foreground text
// (15px semibold; amber stays on the border tint, active tab underline, and
// selected indicators), option labels, optional one-line details, then optional
// option descriptions. On a phone (a viewport under 768px with a coarse
// pointer) the text follows BB's own rule and takes the next token up: the
// question is 17px, labels `text-base`, and the rest `text-sm`. The answer
// field must be at least 16px or iOS zooms the page when it takes focus.
export const PROMPT_CLASS =
  "text-[15px] leading-[1.4] font-semibold tracking-[-0.008em] text-foreground max-md:pointer-coarse:text-[17px] [text-wrap:pretty]";
// The renderer's root sets its own size and color, so the root takes the
// prompt's here, and code chips stay in the foreground color for legibility.
export const MARKDOWN_CLASS =
  "!text-inherit !text-[length:inherit] !leading-[inherit] [&_*]:!text-inherit [&_*]:!text-[length:inherit] [&_*]:!leading-[inherit] [&_p]:!m-0 [&_code]:!rounded [&_code]:!px-1 [&_code]:!py-px [&_code]:!text-[0.923em] [&_code]:!text-foreground";
// The host renderer gives every element its own color, size, and margins, as
// it does for chat messages. Details inherit their container's color (muted in
// question cards, foreground in PR review steps) while keeping links and inline
// code legible. Top-level list text lines up with the option labels (see
// OPTION_TEXT_INDENT), bold stays below the question's weight, and headings sit
// tight to their paragraphs.
export const DETAILS_CLASS =
  "!text-inherit !text-[length:inherit] !leading-[inherit] [&_p]:!text-inherit [&_li]:!text-inherit [&_ul]:!text-inherit [&_ol]:!text-inherit [&_strong]:!text-inherit [&_:is(h1,h2,h3,h4,h5,h6)]:!text-inherit [&_*]:!text-[length:inherit] [&_*]:!leading-[inherit] [&_p]:!mb-1.5 [&_ul]:!mb-1.5 [&_ol]:!mb-1.5 [&_li]:!mb-0.5 [&_ul]:!pl-6 [&_ol]:!pl-6 [&_li_ul]:!pl-5 [&_li_ol]:!pl-5 [&_strong]:!font-semibold [&_:is(h1,h2,h3,h4,h5,h6)]:!mt-2 [&_:is(h1,h2,h3,h4,h5,h6)]:!mb-1 [&_:last-child]:!mb-0 [&_code]:!rounded [&_code]:!px-1 [&_code]:!py-px [&_code]:!text-[0.923em] [&_code]:!text-foreground";
// Inline Markdown inside split details blocks preserves link color, bold
// weight, and foreground inline code while collapsing paragraph margins.
const DETAILS_INLINE_CLASS =
  "!text-inherit !text-[length:inherit] !leading-[inherit] [&_p]:!text-inherit [&_p]:!m-0 [&_strong]:!text-inherit [&_strong]:!font-semibold [&_*]:!text-[length:inherit] [&_*]:!leading-[inherit] [&_code]:!rounded [&_code]:!px-1 [&_code]:!py-px [&_code]:!text-[0.923em] [&_code]:!text-foreground";
// Agents put paths and URLs in option text; wrap them rather than overflow.
export const LABEL_CLASS =
  "text-[13.5px] leading-[1.38] max-md:pointer-coarse:text-base [overflow-wrap:anywhere]";
const DESCRIPTION_CLASS =
  "text-[12px] leading-[1.4] max-md:pointer-coarse:text-sm [text-wrap:pretty] [overflow-wrap:anywhere]";
// The radio (14px, 18px on a phone) plus its 10px gap: where option text
// starts. Details lists, option previews, and the answer field align to it.
export const OPTION_TEXT_INDENT = "ml-6 max-md:pointer-coarse:ml-7";

/**
 * Renders plain question text (option labels, descriptions, and saved answers)
 * with `@thread:<id>` mentions (including single-mention code spans) drawn as
 * Workstreams' interactive thread chips.
 */
export const QuestionMentionText = memo(function QuestionMentionText({
  text,
}: {
  text: string;
}) {
  const parts = splitInlineThreadMentions(text);
  if (parts.length === 1 && typeof parts[0] === "string") return <>{text}</>;
  return (
    <>
      {parts.map((part, index) =>
        typeof part === "string" ? (
          <Fragment key={index}>{part}</Fragment>
        ) : (
          <ThreadChip
            key={index}
            threadId={part.threadId}
            fallback={part.threadId}
            inline
          />
        ),
      )}
    </>
  );
});

/**
 * Renders a single line of Markdown (a question prompt or details line) while
 * keeping `@thread:<id>` mentions outside `<Markdown>` so they render as
 * Workstreams' status-tinted `ThreadChip` with its hover popover.
 */
export const QuestionInlineMarkdown = memo(function QuestionInlineMarkdown({
  content,
  className,
}: {
  content: string;
  className?: string;
}) {
  const parts = splitInlineThreadMentions(content);
  if (parts.length === 1 && typeof parts[0] === "string") {
    return <Markdown content={content} className={className} />;
  }
  return (
    <>
      {parts.map((part, index) => {
        if (typeof part !== "string") {
          return (
            <ThreadChip
              key={index}
              threadId={part.threadId}
              fallback={part.threadId}
              inline
            />
          );
        }
        // Markdown trims its source, so edge spaces are kept outside it.
        const body = part.trim();
        return (
          <Fragment key={index}>
            {/^\s/.test(part) ? " " : null}
            {body ? (
              <Markdown
                content={body}
                className={cn(
                  "!inline !text-[length:inherit] !leading-[inherit] [&_p]:!inline",
                  className,
                )}
              />
            ) : null}
            {/\s$/.test(part) && body ? " " : null}
          </Fragment>
        );
      })}
    </>
  );
});

/**
 * Renders multi-line question `details` Markdown, keeping fenced code blocks
 * literal while turning `@thread:<id>` mentions in paragraphs and flat lists
 * into `ThreadChip`s.
 */
export const QuestionDetailsMarkdown = memo(function QuestionDetailsMarkdown({
  content,
}: {
  content: string;
}) {
  const blocks = parseQuestionDetailsBlocks(content);
  if (!blocks) {
    return (
      <Markdown
        content={formatQuestionText(content)}
        className={DETAILS_CLASS}
      />
    );
  }
  return (
    <>
      {blocks.map((block, index) => {
        if (block.kind === "markdown") {
          return (
            <Markdown
              key={index}
              content={block.content}
              className={cn(DETAILS_CLASS, "mb-1.5 last:mb-0")}
            />
          );
        }
        if (block.kind === "paragraph") {
          return (
            <p key={index} className="mb-1.5 last:mb-0">
              {block.lines.map((line, lineIndex) => (
                <Fragment key={lineIndex}>
                  {lineIndex > 0 ? <br /> : null}
                  <QuestionInlineMarkdown
                    content={line}
                    className={DETAILS_INLINE_CLASS}
                  />
                </Fragment>
              ))}
            </p>
          );
        }
        const List = block.ordered ? "ol" : "ul";
        return (
          <List
            key={index}
            className={cn(
              "mb-1.5 pl-6 last:mb-0",
              block.ordered ? "list-decimal" : "list-disc",
            )}
          >
            {block.items.map((lines, itemIndex) => (
              <li key={itemIndex} className="mb-0.5 last:mb-0">
                {lines.map((line, lineIndex) => (
                  <Fragment key={lineIndex}>
                    {lineIndex > 0 ? <br /> : null}
                    <QuestionInlineMarkdown
                      content={line}
                      className={DETAILS_INLINE_CLASS}
                    />
                  </Fragment>
                ))}
              </li>
            ))}
          </List>
        );
      })}
    </>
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
        <kbd
          aria-hidden="true"
          className="mt-0.5 shrink-0 text-[11px] font-medium tabular-nums text-muted-foreground max-md:pointer-coarse:hidden"
        >
          {shortcut.label}
        </kbd>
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
